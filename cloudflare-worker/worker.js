const GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token";
const GOOGLE_REVOKE_URL = "https://oauth2.googleapis.com/revoke";
const DEFAULT_ALLOWED_ORIGINS = "https://pancakeq.github.io";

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

async function deriveAesKey(secretStr) {
  const enc = new TextEncoder();
  const digest = await crypto.subtle.digest("SHA-256", enc.encode(String(secretStr)));
  return crypto.subtle.importKey("raw", digest, { name: "AES-GCM" }, false, ["encrypt", "decrypt"]);
}

async function encryptText(plainText, secretStr) {
  const key = await deriveAesKey(secretStr);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const enc = new TextEncoder();
  const cipherBuf = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, enc.encode(plainText));
  return `v1.${toBase64Url(iv)}.${toBase64Url(new Uint8Array(cipherBuf))}`;
}

async function decryptText(tokenStr, secretStr) {
  const parts = String(tokenStr || "").split(".");
  if (parts.length !== 3 || parts[0] !== "v1") {
    throw new Error("INVALID_TOKEN_FORMAT");
  }
  const iv = fromBase64Url(parts[1]);
  const cipherBytes = fromBase64Url(parts[2]);
  const key = await deriveAesKey(secretStr);
  const plainBuf = await crypto.subtle.decrypt({ name: "AES-GCM", iv }, key, cipherBytes);
  return new TextDecoder().decode(plainBuf);
}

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

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const path = url.pathname.replace(/\/+$/, "") || "/";
    const { headers: corsHeaders, isAllowed } = getCorsHeaders(request, env);

    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: corsHeaders });
    }

    if (request.method === "GET" && (path === "/" || path === "/health")) {
      return jsonResponse(
        {
          ok: true,
          service: "gymbro-oauth-relay",
          configured: isRelayConfigured(env)
        },
        200,
        corsHeaders
      );
    }

    if (request.method !== "POST") {
      return jsonResponse({ error: "METHOD_NOT_ALLOWED" }, 405, corsHeaders);
    }

    if (!isAllowed) {
      return jsonResponse({ error: "ORIGIN_NOT_ALLOWED" }, 403, corsHeaders);
    }

    if (!isRelayConfigured(env)) {
      return jsonResponse({ error: "RELAY_NOT_CONFIGURED" }, 500, corsHeaders);
    }

    if (path === "/exchange") {
      const body = await readJsonBody(request);
      const code = typeof body?.code === "string" ? body.code.trim() : "";
      if (!code) {
        return jsonResponse({ error: "MISSING_CODE" }, 400, corsHeaders);
      }

      const form = new URLSearchParams({
        code,
        client_id: env.GOOGLE_CLIENT_ID,
        client_secret: env.GOOGLE_CLIENT_SECRET,
        redirect_uri: "postmessage",
        grant_type: "authorization_code"
      });

      const googleRes = await fetch(GOOGLE_TOKEN_URL, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: form.toString()
      });
      const googleData = await googleRes.json().catch(() => ({}));

      if (!googleRes.ok || !googleData?.access_token) {
        return jsonResponse({ error: googleData?.error || "EXCHANGE_FAILED" }, 400, corsHeaders);
      }

      const out = {
        access_token: googleData.access_token,
        expires_in: Number(googleData.expires_in) || 3500
      };
      if (googleData.refresh_token) {
        out.encrypted_rt = await encryptText(googleData.refresh_token, env.TOKEN_ENC_KEY);
      }
      return jsonResponse(out, 200, corsHeaders);
    }

    if (path === "/refresh") {
      const body = await readJsonBody(request);
      const encryptedRt = typeof body?.encrypted_rt === "string" ? body.encrypted_rt.trim() : "";
      if (!encryptedRt) {
        return jsonResponse({ error: "MISSING_RT" }, 400, corsHeaders);
      }

      let refreshToken;
      try {
        refreshToken = await decryptText(encryptedRt, env.TOKEN_ENC_KEY);
      } catch (_) {
        return jsonResponse({ error: "INVALID_RT" }, 401, corsHeaders);
      }

      const form = new URLSearchParams({
        refresh_token: refreshToken,
        client_id: env.GOOGLE_CLIENT_ID,
        client_secret: env.GOOGLE_CLIENT_SECRET,
        grant_type: "refresh_token"
      });

      const googleRes = await fetch(GOOGLE_TOKEN_URL, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: form.toString()
      });
      const googleData = await googleRes.json().catch(() => ({}));

      if (!googleRes.ok || !googleData?.access_token) {
        const isRevoked =
          googleRes.status === 400 ||
          googleRes.status === 401 ||
          googleData?.error === "invalid_grant";
        return jsonResponse(
          { error: isRevoked ? "REVOKED_OR_EXPIRED" : googleData?.error || "REFRESH_FAILED" },
          isRevoked ? 401 : 400,
          corsHeaders
        );
      }

      const out = {
        access_token: googleData.access_token,
        expires_in: Number(googleData.expires_in) || 3500
      };
      if (googleData.refresh_token) {
        out.encrypted_rt = await encryptText(googleData.refresh_token, env.TOKEN_ENC_KEY);
      }
      return jsonResponse(out, 200, corsHeaders);
    }

    if (path === "/revoke") {
      const body = await readJsonBody(request);
      const encryptedRt = typeof body?.encrypted_rt === "string" ? body.encrypted_rt.trim() : "";
      if (encryptedRt) {
        try {
          const refreshToken = await decryptText(encryptedRt, env.TOKEN_ENC_KEY);
          await fetch(GOOGLE_REVOKE_URL, {
            method: "POST",
            headers: { "Content-Type": "application/x-www-form-urlencoded" },
            body: new URLSearchParams({ token: refreshToken }).toString()
          });
        } catch (_) {}
      }
      return jsonResponse({ ok: true }, 200, corsHeaders);
    }

    return jsonResponse({ error: "NOT_FOUND" }, 404, corsHeaders);
  }
};
