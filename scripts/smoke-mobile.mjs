import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const distDir = path.join(rootDir, "dist");
if (!fs.existsSync(distDir)) {
  console.error("dist/ not found. Run `npm run build` before `npm run smoke:mobile`.");
  process.exit(1);
}

const browserCandidates = [
  process.env.CHROME_BIN,
  "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
  "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe",
  "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe"
].filter(Boolean);

const browserPath = browserCandidates.find((p) => fs.existsSync(p));
if (!browserPath) {
  console.error("No headless Edge/Chrome binary found. Set CHROME_BIN to test.");
  process.exit(1);
}

const PREVIEW_PORT = 4179;
const CDP_PORT = 9229;
const GLOBAL_TIMEOUT_MS = 45_000;
const CDP_CALL_TIMEOUT_MS = 8_000;
const tmpProfile = fs.mkdtempSync(path.join(os.tmpdir(), "gymbro-smoke-"));

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let previewProc = null;
let browserProc = null;
let cdp = null;
let cleanedUp = false;

function killTree(proc) {
  if (!proc || !proc.pid) return;
  try {
    if (process.platform === "win32") {
      spawnSync("taskkill", ["/F", "/T", "/PID", String(proc.pid)], { stdio: "ignore" });
    } else {
      proc.kill("SIGKILL");
    }
  } catch (_) {}
}

function cleanup() {
  if (cleanedUp) return;
  cleanedUp = true;
  try { cdp?.close(); } catch (_) {}
  killTree(browserProc);
  killTree(previewProc);
  try { fs.rmSync(tmpProfile, { recursive: true, force: true }); } catch (_) {}
}

const watchdog = setTimeout(() => {
  console.error(`[smoke:mobile] Timed out after ${GLOBAL_TIMEOUT_MS}ms; aborting.`);
  cleanup();
  process.exit(1);
}, GLOBAL_TIMEOUT_MS);
watchdog.unref?.();

async function waitForHttp(url, timeoutMs = 10000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(url);
      if (res.ok) return res;
    } catch (_) {}
    await sleep(200);
  }
  throw new Error(`Timed out waiting for ${url}`);
}

function createCdpClient(wsUrl) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(wsUrl);
    let nextId = 1;
    const pending = new Map();
    const errors = [];

    const openTimer = setTimeout(() => {
      try { ws.close(); } catch (_) {}
      reject(new Error("Timed out opening CDP WebSocket"));
    }, CDP_CALL_TIMEOUT_MS);

    ws.addEventListener("open", () => {
      clearTimeout(openTimer);
      const send = (method, params = {}) =>
        new Promise((res, rej) => {
          const id = nextId++;
          const timer = setTimeout(() => {
            pending.delete(id);
            rej(new Error(`CDP call timed out (${CDP_CALL_TIMEOUT_MS}ms): ${method}`));
          }, CDP_CALL_TIMEOUT_MS);
          pending.set(id, { res, rej, method, timer });
          ws.send(JSON.stringify({ id, method, params }));
        });
      resolve({
        send,
        errors,
        close: () => {
          for (const { timer, rej, method } of pending.values()) {
            clearTimeout(timer);
            rej(new Error(`CDP closed while awaiting ${method}`));
          }
          pending.clear();
          ws.close();
        }
      });
    });

    ws.addEventListener("message", (ev) => {
      const msg = JSON.parse(String(ev.data));
      if (msg.id && pending.has(msg.id)) {
        const { res, rej, method, timer } = pending.get(msg.id);
        clearTimeout(timer);
        pending.delete(msg.id);
        if (msg.error) rej(new Error(`${method}: ${msg.error.message}`));
        else res(msg.result);
      } else if (msg.method === "Runtime.exceptionThrown") {
        const desc = msg.params?.exceptionDetails?.exception?.description || msg.params?.exceptionDetails?.text || "Runtime exception";
        errors.push(`RuntimeException: ${desc}`);
      } else if (msg.method === "Runtime.consoleAPICalled" && msg.params?.type === "error") {
        const args = (msg.params.args || []).map((a) => a.value ?? a.description ?? "").join(" ");
        errors.push(`console.error: ${args}`);
      }
    });

    ws.addEventListener("error", (err) => {
      clearTimeout(openTimer);
      reject(err);
    });
  });
}

let exitCode = 0;

try {
  const viteBin = path.join(rootDir, "node_modules", "vite", "bin", "vite.js");
  previewProc = spawn(
    process.execPath,
    [viteBin, "preview", "--host", "127.0.0.1", "--port", String(PREVIEW_PORT), "--strictPort"],
    {
      cwd: rootDir,
      stdio: ["ignore", "ignore", "pipe"]
    }
  );
  previewProc.stderr.on("data", (d) => process.stderr.write(d));

  await waitForHttp(`http://127.0.0.1:${PREVIEW_PORT}/`, 10000);

  let browserExitErr = null;
  browserProc = spawn(
    browserPath,
    [
      "--headless=new",
      "--disable-gpu",
      "--no-first-run",
      "--no-default-browser-check",
      `--remote-debugging-port=${CDP_PORT}`,
      `--user-data-dir=${tmpProfile}`,
      "about:blank"
    ],
    { stdio: ["ignore", "ignore", "pipe"] }
  );
  browserProc.stderr.on("data", (d) => process.stderr.write(d));
  browserProc.on("exit", (code, sig) => {
    browserExitErr = new Error(`Headless browser exited prematurely (code=${code}, signal=${sig})`);
  });

  const listRes = await waitForHttp(`http://127.0.0.1:${CDP_PORT}/json/list`, 10000);
  if (browserExitErr) throw browserExitErr;

  const targets = await listRes.json();
  const pageTarget = targets.find((t) => t.type === "page") || targets[0];
  if (!pageTarget?.webSocketDebuggerUrl) {
    throw new Error("Could not find CDP page target");
  }

  cdp = await createCdpClient(pageTarget.webSocketDebuggerUrl);
  await cdp.send("Page.enable");
  await cdp.send("Runtime.enable");
  await cdp.send("Emulation.setDeviceMetricsOverride", {
    width: 390,
    height: 844,
    deviceScaleFactor: 2,
    mobile: true
  });
  await cdp.send("Page.addScriptToEvaluateOnNewDocument", {
    source: `try { localStorage.setItem("gymbro_v2_app_onboarded", "true"); } catch (_) {}`
  });

  await cdp.send("Page.navigate", { url: `http://127.0.0.1:${PREVIEW_PORT}/` });

  const evalJs = async (expression) => {
    if (browserExitErr) throw browserExitErr;
    const out = await cdp.send("Runtime.evaluate", {
      expression,
      returnByValue: true,
      awaitPromise: true
    });
    if (out.exceptionDetails) {
      throw new Error(out.exceptionDetails.exception?.description || out.exceptionDetails.text || "Evaluate error");
    }
    return out.result?.value;
  };

  let splashDone = false;
  for (let i = 0; i < 25; i++) {
    splashDone = await evalJs(`(() => {
      const s = document.getElementById("app-splash");
      return !s || s.classList.contains("hidden");
    })()`);
    if (splashDone) break;
    await sleep(200);
  }
  if (!splashDone) {
    const diag = await evalJs(`({ url: location.href, splashCls: document.getElementById("app-splash")?.className || null })`);
    throw new Error(`#app-splash did not finish within 5s (${JSON.stringify(diag)}; errors=${JSON.stringify(cdp.errors)})`);
  }

  for (const width of [320, 390]) {
    await cdp.send("Emulation.setDeviceMetricsOverride", {
      width,
      height: width === 320 ? 568 : 844,
      deviceScaleFactor: 2,
      mobile: true
    });
    await sleep(100);
    for (const tab of ["today", "body", "records", "nutrition", "settings"]) {
      if (tab === "settings") {
        await evalJs(`document.getElementById("top-settings-btn")?.click()`);
      } else {
        await evalJs(`document.querySelector('.mob-tab-btn[data-mob-tab="${tab}"]')?.click()`);
      }
      await sleep(120);
      const ov = await evalJs(`({ scrollW: document.documentElement.scrollWidth, innerW: window.innerWidth })`);
      if (ov.scrollW > ov.innerW + 1) {
        throw new Error(`Horizontal overflow on tab "${tab}" at ${width}px: scrollWidth=${ov.scrollW} > innerWidth=${ov.innerW}`);
      }
    }
  }

  await evalJs(`document.querySelector('.mob-tab-btn[data-mob-tab="today"]')?.click()`);
  await sleep(120);

  await evalJs(`(() => {
    const el = document.querySelector(".swipe-card-front");
    if (!el) return;
    el.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, pointerId: 1, button: 0, clientX: 100, clientY: 200 }));
    el.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, pointerId: 1, button: 0, clientX: 100, clientY: 200 }));
  })()`);
  await sleep(150);
  const expanded = await evalJs(`!!document.querySelector('.today-ex-card[data-collapsed="false"]')`);
  if (!expanded) throw new Error("Failed to expand first exercise card");

  const beforeSets = await evalJs(`document.querySelectorAll('.today-ex-card[data-collapsed="false"] .set-row-item').length`);
  await evalJs(`document.querySelector('.today-ex-card[data-collapsed="false"] .today-set-add')?.click()`);
  await sleep(150);
  const afterSets = await evalJs(`document.querySelectorAll('.today-ex-card[data-collapsed="false"] .set-row-item').length`);
  if (afterSets !== beforeSets + 1) {
    throw new Error(`Expected set count to increase from ${beforeSets} to ${beforeSets + 1}, got ${afterSets}`);
  }

  await evalJs(`document.querySelector('.today-ex-card[data-collapsed="false"] .today-set-done-btn')?.click()`);
  await sleep(150);
  const checkState = await evalJs(`({
    locked: document.querySelector('.today-ex-card[data-collapsed="false"] .set-row-item')?.dataset.rowLocked === "true",
    restVisible: !document.getElementById("rest-timer-bar")?.classList.contains("hidden")
  })`);
  if (!checkState.locked || !checkState.restVisible) {
    throw new Error(`Expected set locked & rest timer visible after check-off, got ${JSON.stringify(checkState)}`);
  }

  await evalJs(`document.querySelector('.today-ex-card[data-collapsed="false"] .today-set-done-btn')?.click()`);
  await sleep(150);
  const toastState = await evalJs(`({
    visible: !document.getElementById("toast")?.classList.contains("hidden"),
    text: document.getElementById("toast-text")?.textContent || ""
  })`);
  if (!toastState.visible || !toastState.text.includes("長按此列可解鎖")) {
    throw new Error(`Expected F13 #1 unlock hint toast, got ${JSON.stringify(toastState)}`);
  }

  // Test 2: Long-press unlock + immediate synthetic click must stay unlocked
  await evalJs(`(() => {
    const row = document.querySelector('.today-ex-card[data-collapsed="false"] .set-row-item[data-row-locked="true"]');
    if (!row) return;
    row.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, pointerId: 2, button: 0, clientX: 80, clientY: 220 }));
  })()`);
  await sleep(460);
  await evalJs(`(() => {
    const row = document.querySelector('.today-ex-card[data-collapsed="false"] .set-row-item');
    const btn = row?.querySelector(".today-set-done-btn");
    if (btn) btn.click();
  })()`);
  await sleep(120);
  const afterUnlockState = await evalJs(`document.querySelector('.today-ex-card[data-collapsed="false"] .set-row-item')?.dataset.rowLocked`);
  if (afterUnlockState !== "false") {
    throw new Error(`Expected set to remain unlocked after long-press + immediate click, got rowLocked=${afterUnlockState}`);
  }

  // Re-check set, then edit exercise in Settings -> Exercise Library Manager and confirm checkmark survives
  await evalJs(`(() => {
    const btn = document.querySelector('.today-ex-card[data-collapsed="false"] .today-set-done-btn');
    if (btn) {
      btn.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, pointerId: 3, button: 0, clientX: 200, clientY: 220 }));
      btn.click();
    }
  })()`);
  await sleep(150);
  await evalJs(`document.getElementById("open-settings-btn")?.click()`);
  await sleep(120);
  await evalJs(`document.getElementById("open-exercise-manager-btn")?.click()`);
  await sleep(150);
  await evalJs(`document.querySelector(".ex-mgr-edit-btn")?.click()`);
  await sleep(120);
  await evalJs(`document.getElementById("ex-mgr-save-btn")?.click()`);
  await sleep(150);
  await evalJs(`document.getElementById("ex-mgr-close-btn")?.click()`);
  await sleep(120);
  await evalJs(`document.querySelector('.mob-tab-btn[data-mob-tab="today"]')?.click()`);
  await sleep(150);
  const survivedLock = await evalJs(`document.querySelector('.today-ex-card[data-collapsed="false"] .set-row-item')?.dataset.rowLocked`);
  if (survivedLock !== "true") {
    throw new Error(`Expected completed checkmark to survive Exercise Manager edit, got rowLocked=${survivedLock}`);
  }

  // Test 3-tab Records page zero overflow at 320px & 390px
  for (const width of [320, 390]) {
    await cdp.send("Emulation.setDeviceMetricsOverride", {
      width,
      height: width === 320 ? 568 : 844,
      deviceScaleFactor: 2,
      mobile: true
    });
    await evalJs(`document.querySelector('.mob-tab-btn[data-mob-tab="records"]')?.click()`);
    await sleep(120);
    for (const tabIdx of [0, 1, 2]) {
      await evalJs(`document.querySelector('#rec-seg-tabs [data-rec-tab="${tabIdx}"]')?.click()`);
      await sleep(150);
      const ov = await evalJs(`({ scrollW: document.documentElement.scrollWidth, innerW: window.innerWidth })`);
      if (ov.scrollW > ov.innerW + 1) {
        throw new Error(`Horizontal overflow on records tab ${tabIdx} at ${width}px: scrollWidth=${ov.scrollW} > innerWidth=${ov.innerW}`);
      }
    }
  }

  if (cdp.errors.length > 0) {
    throw new Error(`Browser errors detected:\n${cdp.errors.join("\n")}`);
  }

  console.log("[smoke:mobile] PASSED (320px & 390px, all tabs & 3-tab records zero overflow, long-press unlock, exercise-edit checkmark survival verified, 0 browser errors).");
} catch (err) {
  exitCode = 1;
  console.error("[smoke:mobile] FAILED:", err);
} finally {
  clearTimeout(watchdog);
  cleanup();
  process.exit(exitCode);
}
