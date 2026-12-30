import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const errors = [];

function walkFiles(dir, predicate) {
  const out = [];
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walkFiles(full, predicate));
    else if (!predicate || predicate(full)) out.push(full);
  }
  return out;
}

// 1. JS syntax check across src/, cloudflare-worker/worker.js, public/sw-notify.js
const jsFiles = [
  path.join(rootDir, "cloudflare-worker", "worker.js"),
  path.join(rootDir, "public", "sw-notify.js"),
  ...walkFiles(path.join(rootDir, "src"), (f) => f.endsWith(".js"))
];

for (const file of jsFiles) {
  const res = spawnSync(process.execPath, ["--check", file], { encoding: "utf8" });
  if (res.status !== 0) {
    errors.push(`Syntax check failed for ${path.relative(rootDir, file)}:\n${res.stderr || res.stdout}`);
  }
}

// 2. Asset hygiene: no public/dist, no missing icons, no orphan icons
if (fs.existsSync(path.join(rootDir, "public", "dist"))) {
  errors.push("Stale directory public/dist exists; remove it so Vite does not precache duplicate build artifacts.");
}

const iconDir = path.join(rootDir, "public", "icons");
const existingIcons = new Set(
  fs.existsSync(iconDir)
    ? fs.readdirSync(iconDir).filter((n) => !n.startsWith("."))
    : []
);

const scanFiles = [
  path.join(rootDir, "index.html"),
  path.join(rootDir, "vite.config.js"),
  path.join(rootDir, "public", "sw-notify.js"),
  ...walkFiles(path.join(rootDir, "src"), (f) => f.endsWith(".js") || f.endsWith(".css"))
];

const referencedIcons = new Set();
const iconRefRe = /icons\/([A-Za-z0-9._-]+\.(?:png|svg|jpg|jpeg|webp|ico))/g;
for (const file of scanFiles) {
  const text = fs.readFileSync(file, "utf8");
  let match;
  while ((match = iconRefRe.exec(text)) !== null) {
    referencedIcons.add(match[1]);
    if (!existingIcons.has(match[1])) {
      errors.push(`Missing icon public/icons/${match[1]} referenced in ${path.relative(rootDir, file)}`);
    }
  }
}

for (const icon of existingIcons) {
  if (!referencedIcons.has(icon)) {
    errors.push(`Unreferenced orphan icon in public/icons/: ${icon}`);
  }
}

// 3. HTML & DOM & listener contracts
const html = fs.readFileSync(path.join(rootDir, "index.html"), "utf8");

// Verify #toast is NOT nested inside #app-scroll
const appScrollIdx = html.indexOf('<div id="app-scroll"');
const toastIdx = html.indexOf('<div id="toast"');
if (appScrollIdx === -1 || toastIdx === -1) {
  errors.push("index.html must contain both #app-scroll and #toast.");
} else {
  let depth = 0;
  let pos = appScrollIdx;
  let appScrollEnd = -1;
  const tagRe = /<\/?div\b[^>]*>/gi;
  tagRe.lastIndex = appScrollIdx;
  let m;
  while ((m = tagRe.exec(html)) !== null) {
    if (m[0].startsWith("</")) {
      depth--;
      if (depth === 0) {
        appScrollEnd = m.index;
        break;
      }
    } else if (!m[0].endsWith("/>")) {
      depth++;
    }
    pos = m.index;
  }
  if (appScrollEnd === -1 || (toastIdx > appScrollIdx && toastIdx < appScrollEnd)) {
    errors.push("#toast must be outside #app-scroll (root <body>) so modals do not cover toasts.");
  }
}

// Verify every .modal-backdrop-anim has role="dialog"|"alertdialog", aria-modal="true", aria-labelledby="..."
const modalRe = /<div\b[^>]*\bmodal-backdrop-anim\b[^>]*>/g;
let modalMatch;
let modalCount = 0;
while ((modalMatch = modalRe.exec(html)) !== null) {
  modalCount++;
  const tag = modalMatch[0];
  if (!/role="(dialog|alertdialog)"/.test(tag) || !/aria-modal="true"/.test(tag) || !/aria-labelledby="[^"]+"/.test(tag)) {
    errors.push(`Modal missing role/aria-modal/aria-labelledby: ${tag.slice(0, 100)}...`);
  }
}
if (modalCount === 0) {
  errors.push("Expected at least one .modal-backdrop-anim in index.html.");
}

// Verify critical interactive selectors in src/features/workout.js have listener bindings
const workoutJs = fs.readFileSync(path.join(rootDir, "src", "features", "workout.js"), "utf8");
const requiredWorkoutSelectors = [
  ".today-set-done-btn",
  '.set-row-item[data-row-locked="true"]',
  ".today-set-add",
  ".today-set-remove",
  ".today-unit-toggle-btn",
  ".today-tier-toggle-btn",
  ".today-more-btn",
  ".swipe-del-btn"
];
for (const sel of requiredWorkoutSelectors) {
  if (!workoutJs.includes(sel)) {
    errors.push(`src/features/workout.js is missing interactive binding for ${sel}`);
  }
}

// 4. Run Node unit tests
const testFiles = walkFiles(path.join(rootDir, "tests"), (f) => f.endsWith(".test.mjs"));
if (testFiles.length === 0) {
  errors.push("No *.test.mjs files found in tests/.");
} else {
  const testRes = spawnSync(process.execPath, ["--test", ...testFiles], {
    cwd: rootDir,
    stdio: "inherit"
  });
  if (testRes.status !== 0) {
    errors.push("Unit tests failed.");
  }
}

if (errors.length > 0) {
  console.error("\n[GymBro check] FAILED:");
  for (const err of errors) console.error(" - " + err);
  process.exit(1);
}

console.log(`[GymBro check] PASSED (${jsFiles.length} JS files, ${referencedIcons.size} icons, ${modalCount} modals, ${testFiles.length} test suites).`);
