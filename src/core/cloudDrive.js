import { buildBackupPayload, recordLastBackupTimestamp } from "./storage.js";

const CLOUD_META_KEY = "gymbro_v2_app_cloud_meta";
const CLOUD_SESSION_KEY = "gymbro_v2_app_cloud_session";
const CLOUD_RT_KEY = "gymbro_v2_app_cloud_rt";
const DRIVE_SCOPE = "https://www.googleapis.com/auth/drive.appdata";
const BACKUP_FILENAME = "gymbro_v2_cloud_backup.json";
const GIS_SCRIPT_SRC = "https://accounts.google.com/gsi/client";

const DEFAULT_META = {
  connected: false,
  autoSync: true,
  lastSyncAt: null,
  pendingSync: false,
  fileId: null,
  lastError: ""
};

let accessToken = "";
let tokenExpiresAtMs = 0;
let gisLoadPromise = null;
let autoSyncTimer = null;

function restoreSessionToken() {
  try {
    const raw = localStorage.getItem(CLOUD_SESSION_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw);
    if (parsed?.accessToken && Number(parsed?.expiresAtMs) > Date.now() + 60_000) {
      accessToken = parsed.accessToken;
      tokenExpiresAtMs = Number(parsed.expiresAtMs);
    } else {
      localStorage.removeItem(CLOUD_SESSION_KEY);
    }
  } catch (_) {}
}

function saveSessionToken(token, expiresInSec = 3500) {
  accessToken = token;
  tokenExpiresAtMs = Date.now() + (Number(expiresInSec) || 3500) * 1000;
  try {
    localStorage.setItem(
      CLOUD_SESSION_KEY,
      JSON.stringify({ accessToken, expiresAtMs: tokenExpiresAtMs })
    );
  } catch (_) {}
}

function clearToken() {
  accessToken = "";
  tokenExpiresAtMs = 0;
  try {
    localStorage.removeItem(CLOUD_SESSION_KEY);
  } catch (_) {}
}

function loadEncryptedRt() {
  try {
    return (localStorage.getItem(CLOUD_RT_KEY) || "").trim();
  } catch (_) {
    return "";
  }
}

function saveEncryptedRt(rt) {
  const val = typeof rt === "string" ? rt.trim() : "";
  if (!val) return;
  try {
    localStorage.setItem(CLOUD_RT_KEY, val);
  } catch (_) {}
}

function clearEncryptedRt() {
  try {
    localStorage.removeItem(CLOUD_RT_KEY);
  } catch (_) {}
}

restoreSessionToken();

function getGoogleClientId() {
  return (import.meta.env.VITE_GOOGLE_CLIENT_ID || "").trim();
}

function getCloudAuthUrl() {
  return (import.meta.env.VITE_CLOUD_AUTH_URL || "").trim().replace(/\/+$/, "");
}

export function isCloudConfigured() {
  return Boolean(getGoogleClientId());
}

export function isPermanentAuthEnabled() {
  return Boolean(getGoogleClientId() && getCloudAuthUrl());
}

export function hasPermanentRefreshToken() {
  return Boolean(loadEncryptedRt());
}

export function getCloudMeta() {
  try {
    const raw = localStorage.getItem(CLOUD_META_KEY);
    if (!raw) return { ...DEFAULT_META };
    const parsed = JSON.parse(raw);
    return {
      ...DEFAULT_META,
      ...(parsed && typeof parsed === "object" ? parsed : {})
    };
  } catch (_) {
    return { ...DEFAULT_META };
  }
}

function saveCloudMeta(patch) {
  const next = {
    ...getCloudMeta(),
    ...(patch && typeof patch === "object" ? patch : {})
  };
  try {
    localStorage.setItem(CLOUD_META_KEY, JSON.stringify(next));
  } catch (_) {}
  return next;
}

export function hasValidSessionToken() {
  return Boolean(accessToken && Date.now() < tokenExpiresAtMs - 60_000);
}

export function setCloudAutoSync(enabled) {
  return saveCloudMeta({ autoSync: Boolean(enabled) });
}

function loadGisScript() {
  if (window.google?.accounts?.oauth2) {
    return Promise.resolve();
  }
  if (gisLoadPromise) return gisLoadPromise;

  gisLoadPromise = new Promise((resolve, reject) => {
    const existing = document.querySelector(`script[src="${GIS_SCRIPT_SRC}"]`);
    let settled = false;
    const timeoutId = setTimeout(() => {
      if (settled) return;
      settled = true;
      gisLoadPromise = null;
      reject(new Error("GIS_LOAD_TIMEOUT"));
    }, 10000);

    const onLoad = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timeoutId);
      if (window.google?.accounts?.oauth2) {
        resolve();
      } else {
        gisLoadPromise = null;
        reject(new Error("GIS_UNAVAILABLE"));
      }
    };

    const onError = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timeoutId);
      gisLoadPromise = null;
      reject(new Error("GIS_LOAD_FAILED"));
    };

    if (existing) {
      existing.addEventListener("load", onLoad, { once: true });
      existing.addEventListener("error", onError, { once: true });
      return;
    }

    const script = document.createElement("script");
    script.src = GIS_SCRIPT_SRC;
    script.async = true;
    script.defer = true;
    script.addEventListener("load", onLoad, { once: true });
    script.addEventListener("error", onError, { once: true });
    document.head.appendChild(script);
  });

  return gisLoadPromise;
}

async function requestAuthCodeViaGis() {
  const clientId = getGoogleClientId();
  await loadGisScript();

  return new Promise((resolve, reject) => {
    let settled = false;
    const codeClient = window.google.accounts.oauth2.initCodeClient({
      client_id: clientId,
      scope: DRIVE_SCOPE,
      ux_mode: "popup",
      select_account: true,
      include_granted_scopes: false,
      callback: (resp) => {
        if (settled) return;
        settled = true;
        if (resp?.error || !resp?.code) {
          reject(new Error(resp?.error || "AUTH_FAILED"));
          return;
        }
        resolve(resp.code);
      },
      error_callback: (err) => {
        if (settled) return;
        settled = true;
        reject(new Error(err?.type || err?.message || "AUTH_CANCELLED"));
      }
    });
    codeClient.requestCode();
  });
}

async function requestTokenViaGisPopup(promptMode = "select_account") {
  const clientId = getGoogleClientId();
  await loadGisScript();

  return new Promise((resolve, reject) => {
    let settled = false;
    const tokenClient = window.google.accounts.oauth2.initTokenClient({
      client_id: clientId,
      scope: DRIVE_SCOPE,
      callback: (resp) => {
        if (settled) return;
        settled = true;
        if (resp?.error || !resp?.access_token) {
          reject(new Error(resp?.error || "AUTH_FAILED"));
          return;
        }
        saveSessionToken(resp.access_token, resp.expires_in);
        resolve(accessToken);
      },
      error_callback: (err) => {
        if (settled) return;
        settled = true;
        reject(new Error(err?.type || err?.message || "AUTH_CANCELLED"));
      }
    });
    tokenClient.requestAccessToken({ prompt: promptMode });
  });
}

async function exchangeCodeWithWorker(code) {
  const authUrl = getCloudAuthUrl();
  if (!authUrl) throw new Error("WORKER_EXCHANGE_FAILED");

  const res = await fetch(`${authUrl}/exchange`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ code })
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data?.access_token) {
    const detail = `${res.status}:${data?.error || "NO_TOKEN"}`;
    throw new Error(`WORKER_EXCHANGE_FAILED:${detail}`);
  }
  saveSessionToken(data.access_token, data.expires_in);
  if (data.encrypted_rt) saveEncryptedRt(data.encrypted_rt);
  return accessToken;
}

async function refreshWithWorker() {
  const authUrl = getCloudAuthUrl();
  const encryptedRt = loadEncryptedRt();
  if (!authUrl || !encryptedRt) throw new Error("AUTH_REQUIRED");

  const res = await fetch(`${authUrl}/refresh`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ encrypted_rt: encryptedRt })
  });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401) {
    clearEncryptedRt();
    clearToken();
    throw new Error("AUTH_EXPIRED");
  }
  if (!res.ok || !data?.access_token) {
    const detail = `${res.status}:${data?.error || "NO_TOKEN"}`;
    throw new Error(`WORKER_REFRESH_FAILED:${detail}`);
  }
  saveSessionToken(data.access_token, data.expires_in);
  if (data.encrypted_rt) saveEncryptedRt(data.encrypted_rt);
  return accessToken;
}

async function requestAccessToken({ interactive = false, promptMode = "" } = {}) {
  if (hasValidSessionToken()) return accessToken;

  const clientId = getGoogleClientId();
  if (!clientId) throw new Error("NO_CLIENT_ID");
  if (typeof navigator !== "undefined" && !navigator.onLine) throw new Error("OFFLINE");

  if (isPermanentAuthEnabled() && loadEncryptedRt()) {
    try {
      return await refreshWithWorker();
    } catch (err) {
      if (err?.message === "AUTH_EXPIRED") {
        if (!interactive) throw err;
      } else {
        throw err;
      }
    }
  }

  // Background auto-sync MUST NEVER trigger an interactive login popup
  if (!interactive) {
    throw new Error("AUTH_REQUIRED");
  }

  if (isPermanentAuthEnabled()) {
    const code = await requestAuthCodeViaGis();
    return exchangeCodeWithWorker(code);
  }

  return requestTokenViaGisPopup(promptMode || "select_account");
}

async function driveFetch(url, options = {}) {
  const res = await fetch(url, options);
  if (res.status === 401) {
    clearToken();
    throw new Error("AUTH_EXPIRED");
  }
  return res;
}

async function findBackupFile(token) {
  const q = encodeURIComponent(`name='${BACKUP_FILENAME}' and trashed=false`);
  const url = `https://www.googleapis.com/drive/v3/files?spaces=appDataFolder&q=${q}&fields=files(id,name,modifiedTime,size)&pageSize=1`;
  const res = await driveFetch(url, {
    headers: { Authorization: `Bearer ${token}` }
  });
  if (!res.ok) {
    throw new Error(`DRIVE_LIST_${res.status}`);
  }
  const data = await res.json();
  return Array.isArray(data?.files) && data.files.length ? data.files[0] : null;
}

function buildMultipartBody(metadata, jsonText, boundary) {
  return [
    `--${boundary}`,
    "Content-Type: application/json; charset=UTF-8",
    "",
    JSON.stringify(metadata),
    `--${boundary}`,
    "Content-Type: application/json; charset=UTF-8",
    "",
    jsonText,
    `--${boundary}--`
  ].join("\r\n");
}

async function uploadBackupFile(token, jsonText, existingFileId) {
  const boundary = `gymbro_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;

  const sendUpload = async (fileId) => {
    const isPatch = Boolean(fileId);
    const metadata = isPatch
      ? { name: BACKUP_FILENAME, mimeType: "application/json" }
      : { name: BACKUP_FILENAME, mimeType: "application/json", parents: ["appDataFolder"] };
    const url = isPatch
      ? `https://www.googleapis.com/upload/drive/v3/files/${encodeURIComponent(fileId)}?uploadType=multipart&fields=id,modifiedTime,size`
      : "https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,modifiedTime,size";
    const body = buildMultipartBody(metadata, jsonText, boundary);

    return driveFetch(url, {
      method: isPatch ? "PATCH" : "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": `multipart/related; boundary=${boundary}`
      },
      body
    });
  };

  let res = await sendUpload(existingFileId);
  if (res.status === 404 && existingFileId) {
    res = await sendUpload(null);
  }
  if (!res.ok) {
    throw new Error(`DRIVE_UPLOAD_${res.status}`);
  }
  return res.json();
}

async function downloadBackupFile(token, fileId) {
  const url = `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?alt=media`;
  const res = await driveFetch(url, {
    headers: { Authorization: `Bearer ${token}` }
  });
  if (!res.ok) {
    throw new Error(`DRIVE_DOWNLOAD_${res.status}`);
  }
  return res.text();
}

export async function connectCloudDrive() {
  const token = await requestAccessToken({ interactive: true, promptMode: "select_account" });
  const remoteFile = await findBackupFile(token);
  const meta = saveCloudMeta({
    connected: true,
    autoSync: true,
    fileId: remoteFile?.id || null,
    lastSyncAt: remoteFile?.modifiedTime || getCloudMeta().lastSyncAt,
    lastError: ""
  });
  return { meta, remoteFile, permanent: hasPermanentRefreshToken() };
}

export function disconnectCloudDrive() {
  const authUrl = getCloudAuthUrl();
  const encryptedRt = loadEncryptedRt();
  if (authUrl && encryptedRt) {
    try {
      fetch(`${authUrl}/revoke`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ encrypted_rt: encryptedRt })
      }).catch(() => {});
    } catch (_) {}
  }

  if (accessToken && window.google?.accounts?.oauth2?.revoke) {
    try {
      window.google.accounts.oauth2.revoke(accessToken, () => {});
    } catch (_) {}
  }

  clearToken();
  clearEncryptedRt();
  if (autoSyncTimer) {
    clearTimeout(autoSyncTimer);
    autoSyncTimer = null;
  }
  return saveCloudMeta({
    connected: false,
    pendingSync: false,
    fileId: null,
    lastError: ""
  });
}

export function clearAllCloudStorage() {
  disconnectCloudDrive();
  try {
    localStorage.removeItem(CLOUD_META_KEY);
    localStorage.removeItem(CLOUD_SESSION_KEY);
    localStorage.removeItem(CLOUD_RT_KEY);
  } catch (_) {}
}

export async function uploadCloudBackup(state, { interactive = false } = {}) {
  const payload = buildBackupPayload(state);
  const jsonText = JSON.stringify(payload, null, 2);

  try {
    if (interactive && isPermanentAuthEnabled() && !hasPermanentRefreshToken()) {
      clearToken();
    }
    const token = await requestAccessToken({ interactive, promptMode: "" });
    let fileId = getCloudMeta().fileId;
    if (!fileId) {
      const existing = await findBackupFile(token);
      fileId = existing?.id || null;
    }
    const uploaded = await uploadBackupFile(token, jsonText, fileId);
    const meta = saveCloudMeta({
      connected: true,
      fileId: uploaded?.id || fileId || null,
      lastSyncAt: uploaded?.modifiedTime || new Date().toISOString(),
      pendingSync: false,
      lastError: ""
    });
    recordLastBackupTimestamp();
    return { ok: true, meta, file: uploaded };
  } catch (err) {
    const msg = err?.message || "SYNC_PAUSED";
    if (!interactive) {
      saveCloudMeta({ pendingSync: true, lastError: msg });
      return { ok: false, silent: true, error: msg };
    }
    saveCloudMeta({ lastError: msg });
    throw err;
  }
}

export async function fetchCloudBackupRaw({ interactive = true } = {}) {
  const token = await requestAccessToken({ interactive, promptMode: "" });
  const file = await findBackupFile(token);
  if (!file?.id) return null;
  const rawText = await downloadBackupFile(token, file.id);
  saveCloudMeta({
    connected: true,
    fileId: file.id,
    lastSyncAt: file.modifiedTime || getCloudMeta().lastSyncAt,
    lastError: ""
  });
  return {
    rawText,
    modifiedTime: file.modifiedTime || null,
    size: file.size || null
  };
}

export function scheduleAutoCloudBackup(state, onStatusChange) {
  if (!isCloudConfigured()) return;
  const meta = getCloudMeta();
  if (!meta.connected || !meta.autoSync) return;

  if (autoSyncTimer) clearTimeout(autoSyncTimer);
  autoSyncTimer = setTimeout(async () => {
    autoSyncTimer = null;
    const latestMeta = getCloudMeta();
    if (!latestMeta.connected || !latestMeta.autoSync) return;
    if (typeof navigator !== "undefined" && !navigator.onLine) {
      saveCloudMeta({ pendingSync: true, lastError: "OFFLINE" });
      onStatusChange?.();
      return;
    }
    await uploadCloudBackup(state, { interactive: false });
    onStatusChange?.();
  }, 5000);
}
