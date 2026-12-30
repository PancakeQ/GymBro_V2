const rawUrl = process.argv[2] || process.env.VITE_CLOUD_AUTH_URL || "";

if (!rawUrl) {
  console.error("Usage: node scripts/check-worker.mjs <https://your-worker.workers.dev>");
  process.exit(1);
}

if (!rawUrl.startsWith("https://") || rawUrl.endsWith("/")) {
  console.error(`Worker URL must start with https:// and have no trailing slash. Got: ${rawUrl}`);
  process.exit(1);
}

const healthRes = await fetch(`${rawUrl}/health`);
if (healthRes.status !== 200) {
  console.error(`GET /health returned ${healthRes.status}`);
  process.exit(1);
}
const healthJson = await healthRes.json();
if (healthJson?.configured !== true) {
  console.error(`GET /health returned configured=${healthJson?.configured}; expected true`, healthJson);
  process.exit(1);
}

const preflightRes = await fetch(`${rawUrl}/exchange`, {
  method: "OPTIONS",
  headers: {
    Origin: "https://pancakeq.github.io",
    "Access-Control-Request-Method": "POST"
  }
});
if (preflightRes.status !== 204 && preflightRes.status !== 200) {
  console.error(`OPTIONS /exchange returned ${preflightRes.status}`);
  process.exit(1);
}
const allowOrigin = preflightRes.headers.get("access-control-allow-origin");
if (!allowOrigin) {
  console.error("OPTIONS /exchange missing access-control-allow-origin header");
  process.exit(1);
}

console.log(`[check:worker] OK (${rawUrl}, configured=true, CORS=${allowOrigin})`);
