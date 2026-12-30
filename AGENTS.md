# GymBro-V2 Agent Guide

- **Product & UX**: Read `PRODUCT.md` for feature scope and `DESIGN.md` for tokens, themes, and locked UX decisions.
- **Code Review**: Read `CODING_STANDARDS.md` during `/code-review` (judgement rules not enforced by tooling).

## Architecture & Hidden Dependencies

- **Workout module**: `src/features/workout.js` coordinates `src/features/workout/{helpers,timers,saveFlow,exerciseModal,routineModals,cardGestures}.js`. Keep `helpers.js` DOM-free so Node tests run directly.
- **Cloud OAuth relay**: `src/core/cloudDrive.js` ↔ `cloudflare-worker/worker.js` share the `/exchange` and `/refresh` protocol (`VITE_CLOUD_AUTH_URL` must start with `https://` with no trailing slash).
- **Storage immutability**: Never rename existing `gymbro_v2_app_*` keys in `src/core/storage.js` (`STORAGE_KEYS`), or returning PWA users lose local data.
- **PWA assets**: `public/sw-notify.js` is imported by Workbox (`vite.config.js`), and every file in `public/icons/` is precached. Keep only active icons there.

## Guardrails

- `npm.cmd run check` (runs in `.git/hooks/pre-commit` and CI): syntax, icon hygiene, modal a11y, DOM/listener contracts, and `node --test`.
- `npm.cmd run build`: Vite + Workbox production bundle.
- `npm.cmd run smoke:mobile`: headless mobile viewport (`320px` & `390px`) smoke test against `dist/`.
- `npm.cmd run check:worker -- <url>`: live Cloudflare Worker `/health` + CORS verification.
