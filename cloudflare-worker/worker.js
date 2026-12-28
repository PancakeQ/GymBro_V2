const GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token";
const GOOGLE_REVOKE_URL = "https://oauth2.googleapis.com/revoke";
const DEFAULT_ALLOWED_ORIGINS = "https://pancakeq.github.io";
const UPSTREAM_TIMEOUT_MS = 10000;

// 只允許前端 cloudDrive.js 要求的 scope；若日後新增 scope，兩邊需同步更新
const ALLOWED_SCOPES = new Set(["https://www.googleapis.com/auth/drive.appdata"]);

class UpstreamError extends Error {
  constructor(message) {
    super(message);
    this.name = "UpstreamError";
  }
}

// ---------- CORS / Response ----------

function parseAllowedOrigins(env) {
  const raw = (env?.ALLOWED_ORIGINS || DEFAULT_ALLOWED_ORIGINS).trim();
  return raw
    .split(",")
    .map((s) => s.trim().replace(/\/+$/, ""))
    .filter(Boolean);
}

function getCorsHeaders(request, env) {
  const origin = (request.headers.get("Origin") || "").trim().replace(/\/+$/, "");
  const allowed = parseAllowedOrigins(env);
  const isAllowed = Boolean(origin && allowed.includes(origin));
  const headers = {
    "Access-Control-Allow-Methods": "POST, GET, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    "Access-Control-Max-Age": "86400",
    Vary: "Origin"
  };
  if (isAllowed) {
    headers["Access-Control-Allow-Origin"] = origin;
  }
  return { headers, isAllowed };
}

function jsonResponse(data, status, corsHeaders) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      ...corsHeaders
    }
  });
}

// ---------- Base64URL ----------

function toBase64Url(bytes) {
  let bin = "";
  const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  for (let i = 0; i < arr.length; i++) {
    bin += String.fromCharCode(arr[i]);
  }
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function fromBase64Url(str) {
  const norm = String(str || "").replace(/-/g, "+").replace(/_/g, "/");
  const pad = norm.length % 4 === 0 ? "" : "=".repeat(4 - (norm.length % 4));
  const bin = atob(norm + pad);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    bytes[i] = bin.charCodeAt(i);
  }
  return bytes;
}

// ---------- Crypto ----------
// v1：舊格式（無 AAD），僅供解密相容
// v2：新格式，AAD 綁定 GOOGLE_CLIENT_ID

async function deriveAesKey(secretStr) {
  const enc = new TextEncoder();
  const digest = await crypto.subtle.digest("SHA-256", enc.encode(String(secretStr)));
  return crypto.subtle.importKey("raw", digest, { name: "AES-GCM" }, false, ["encrypt", "decrypt"]);
}

function getAad(env) {
  return new TextEncoder().encode(`gymbro-rt:${env.GOOGLE_CLIENT_ID}`);
}

async function encryptText(plainText, env) {
  const key = await deriveAesKey(env.TOKEN_ENC_KEY);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const cipherBuf = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv, additionalData: getAad(env) },
    key,
    new TextEncoder().encode(plainText)
  );
  return `v2.${toBase64Url(iv)}.${toBase64Url(new Uint8Array(cipherBuf))}`;
}

async function decryptText(tokenStr, env) {
  const parts = String(tokenStr || "").split(".");
  if (parts.length !== 3 || (parts[0] !== "v1" && parts[0] !== "v2")) {
    throw new Error("INVALID_TOKEN_FORMAT");
  }
  const params = { name: "AES-GCM", iv: fromBase64Url(parts[1]) };
  if (parts[0] === "v2") {
    params.additionalData = getAad(env);
  }
  const key = await deriveAesKey(env.TOKEN_ENC_KEY);
  const plainBuf = await crypto.subtle.decrypt(params, key, fromBase64Url(parts[2]));
  return new TextDecoder().decode(plainBuf);
}

// ---------- Helpers ----------

function isRelayConfigured(env) {
  return Boolean(env?.GOOGLE_CLIENT_ID && env?.GOOGLE_CLIENT_SECRET && env?.TOKEN_ENC_KEY);
}

async function readJsonBody(request) {
  try {
    return await request.json();
  } catch (_) {
    return null;
  }
}

async function postGoogle(url, params) {
  let res;
  try {
    res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams(params).toString(),
      signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS)
    });
  } catch (err) {
    throw new UpstreamError(err?.name || "FETCH_FAILED");
  }
  const data = await res.json().catch(() => ({}));
  return { res, data };
}

// 授權範圍必須「全部」落在 ALLOWED_SCOPES 內，缺 scope 欄位也視為不合格
function hasOnlyAllowedScopes(scopeStr) {
  const scopes = String(scopeStr || "").split(/\s+/).filter(Boolean);
  return scopes.length > 0 && scopes.every((s) => ALLOWED_SCOPES.has(s));
}

// 撤銷整個授權（失敗不影響回應）
async function revokeQuietly(token) {
  if (!token) return;
  try {
    await postGoogle(GOOGLE_REVOKE_URL, { token });
  } catch (_) {}
}

// 可選限流：有綁定 RATE_LIMITER 才啟用，沒綁定則略過
async function isRateLimited(request, env) {
  if (!env?.RATE_LIMITER) return false;
  const ip = request.headers.get("CF-Connecting-IP") || "unknown";
  try {
    const { success } = await env.RATE_LIMITER.limit({ key: ip });
    return !success;
  } catch (_) {
    return false;
  }
}

// ---------- Route handlers ----------

async function handleExchange(request, env, cors) {
  const body = await readJsonBody(request);
  const code = typeof body?.code === "string" ? body.code.trim() : "";
  if (!code) {
    return jsonResponse({ error: "MISSING_CODE" }, 400, cors);
  }

  const { res, data } = await postGoogle(GOOGLE_TOKEN_URL, {
    code,
    client_id: env.GOOGLE_CLIENT_ID,
    client_secret: env.GOOGLE_CLIENT_SECRET,
    redirect_uri: "postmessage",
    grant_type: "authorization_code"
  });

  if (!res.ok || !data?.access_token) {
    const status = res.status >= 500 ? 502 : 400;
    return jsonResponse({ error: data?.error || "EXCHANGE_FAILED" }, status, cors);
  }

  if (!hasOnlyAllowedScopes(data.scope)) {
    await revokeQuietly(data.refresh_token || data.access_token);
    return jsonResponse({ error: "SCOPE_NOT_ALLOWED" }, 403, cors);
  }

  const out = {
    access_token: data.access_token,
    expires_in: Number(data.expires_in) || 3500
  };
  if (data.refresh_token) {
    out.encrypted_rt = await encryptText(data.refresh_token, env);
  }
  return jsonResponse(out, 200, cors);
}

async function handleRefresh(request, env, cors) {
  const body = await readJsonBody(request);
  const encryptedRt = typeof body?.encrypted_rt === "string" ? body.encrypted_rt.trim() : "";
  if (!encryptedRt) {
    return jsonResponse({ error: "MISSING_RT" }, 400, cors);
  }

  let refreshToken;
  try {
    refreshToken = await decryptText(encryptedRt, env);
  } catch (_) {
    return jsonResponse({ error: "INVALID_RT" }, 401, cors);
  }

  const { res, data } = await postGoogle(GOOGLE_TOKEN_URL, {
    refresh_token: refreshToken,
    client_id: env.GOOGLE_CLIENT_ID,
    client_secret: env.GOOGLE_CLIENT_SECRET,
    grant_type: "refresh_token"
  });

  if (!res.ok || !data?.access_token) {
    // 只有 invalid_grant 才代表使用者授權真的失效
    if (data?.error === "invalid_grant") {
      return jsonResponse({ error: "REVOKED_OR_EXPIRED" }, 401, cors);
    }
    // invalid_client 等設定錯誤、Google 5xx 都不該讓前端清掉 token
    const status = res.status >= 500 ? 502 : 400;
    return jsonResponse({ error: data?.error || "REFRESH_FAILED" }, status, cors);
  }

  // 同時涵蓋加入 scope 檢查前就已發出的舊 token；回 401 讓前端清除並重新授權
  if (!hasOnlyAllowedScopes(data.scope)) {
    await revokeQuietly(refreshToken);
    return jsonResponse({ error: "SCOPE_NOT_ALLOWED" }, 401, cors);
  }

  const out = {
    access_token: data.access_token,
    expires_in: Number(data.expires_in) || 3500
  };
  if (data.refresh_token) {
    out.encrypted_rt = await encryptText(data.refresh_token, env);
  } else if (encryptedRt.startsWith("v1.")) {
    // 舊格式自動升級為 v2
    out.encrypted_rt = await encryptText(refreshToken, env);
  }
  return jsonResponse(out, 200, cors);
}

async function handleRevoke(request, env, cors) {
  const body = await readJsonBody(request);
  const encryptedRt = typeof body?.encrypted_rt === "string" ? body.encrypted_rt.trim() : "";
  if (encryptedRt) {
    try {
      const refreshToken = await decryptText(encryptedRt, env);
      await revokeQuietly(refreshToken);
    } catch (_) {
      // 撤銷失敗不影響前端登出流程
    }
  }
  return jsonResponse({ ok: true }, 200, cors);
}

// ---------- Main ----------

async function handle(request, env, cors, isAllowed) {
  const url = new URL(request.url);
  const path = url.pathname.replace(/\/+$/, "") || "/";

  if (request.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: cors });
  }

  if (request.method === "GET" && (path === "/" || path === "/health")) {
    return jsonResponse(
      { ok: true, service: "gymbro-oauth-relay", configured: isRelayConfigured(env) },
      200,
      cors
    );
  }

  if (request.method !== "POST") {
    return jsonResponse({ error: "METHOD_NOT_ALLOWED" }, 405, cors);
  }

  if (!isAllowed) {
    return jsonResponse({ error: "ORIGIN_NOT_ALLOWED" }, 403, cors);
  }

  if (await isRateLimited(request, env)) {
    return jsonResponse({ error: "RATE_LIMITED" }, 429, cors);
  }

  if (!isRelayConfigured(env)) {
    return jsonResponse({ error: "RELAY_NOT_CONFIGURED" }, 500, cors);
  }

  if (path === "/exchange") return handleExchange(request, env, cors);
  if (path === "/refresh") return handleRefresh(request, env, cors);
  if (path === "/revoke") return handleRevoke(request, env, cors);

  return jsonResponse({ error: "NOT_FOUND" }, 404, cors);
}

export default {
  async fetch(request, env) {
    const { headers: cors, isAllowed } = getCorsHeaders(request, env);
    try {
      return await handle(request, env, cors, isAllowed);
    } catch (err) {
      if (err instanceof UpstreamError) {
        const isTimeout = err.message === "TimeoutError" || err.message === "AbortError";
        return jsonResponse(
          { error: isTimeout ? "UPSTREAM_TIMEOUT" : "UPSTREAM_UNAVAILABLE" },
          isTimeout ? 504 : 502,
          cors
        );
      }
      // 只記錄錯誤類型，不記錄任何 token
      console.error("Unhandled error:", err?.name, err?.message);
      return jsonResponse({ error: "INTERNAL_ERROR" }, 500, cors);
    }
  }
};
