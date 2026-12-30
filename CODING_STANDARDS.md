# GymBro-V2 Coding Standards

Standards enforced by `scripts/check.mjs` (syntax, icon hygiene, modal ARIA attributes, `#toast` root placement, workout listener bindings) are omitted here. Focus review on these judgement calls:

1. **Listener preservation on refactor**: When removing dead UI branches or editing `attach*Listeners()`, verify adjacent interactive listeners remain wired to live DOM selectors.
2. **Zero-clutter mobile UI**: Prefer icon or tactile feedback over explanatory prose. Preserve locked UX choices: cloud status label `已連結` (not `已連結（永久）`), `1.2s` logo-only `#app-splash` (no progress bar), pinch-zoom disabled, routine collapse on workout start, and existing wipe-all slide track copy.
3. **Local/cloud & destructive symmetry**: Any local wipe must revoke/clear cloud auth metadata (`clearAllCloudStorage`). Destructive deletes must confirm via `openConfirmDeleteModal` or provide a timed Undo toast.
4. **Modal lifecycle**: Any modal holding local module state (`editing*`, `modalTarget*`, `active*`) must register its reset function via `registerModalClose` so backdrop click, `Esc`, and swipe-down behave identically.
5. **Module size**: Keep feature modules under ~800 lines; split along cohesive seams when a module grows past that threshold.
