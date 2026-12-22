# GymBro-V2 Design System

## Visual Identity
- **Default Theme (`midnight` / Midnight Neon)**: Deep midnight (`#080B14`) canvas, slate (`#131826`) borderless cards, elevated (`#1C2336`) controls, electric cyan (`#22D3EE` with `#05131A` ink) primary accent, teal (`#2DD4BF` with `#041F1C` ink) done state, and WCAG AA-calibrated danger ink (`#25060C` on `#FB7185`).
- **Multi-Theme Support (`src/styles/tokens.css`)**: Includes `midnight`, `light` (`Studio Light`), `emerald` (`Midnight Emerald`), and `amber` (`Obsidian Amber`), selected via full-bleed blended gradient swatch cards in Settings (`src/features/settings.js`).
- **Geometry**: Borderless `24px` cards (`.gb-card`, `.gb-hero-card`), `16px` tiles (`.gb-tile`), `rounded-full` action pills and buttons, `rounded-2xl` form inputs, and `rounded-t-[28px] sm:rounded-3xl` bottom sheets (`rounded-b-[28px] sm:rounded-3xl` for top-anchored search sheets).

## Brand & Iconography
- **Header & Splash**: Uses `Banner_label_G2_white.png` wordmark (auto-inverted in `light` theme via `.brand-label-img`). Launches with a 2-second `#app-splash` progress intro before fading out.
- **Icons**: Phosphor Icons (`src/ui/icons.js`) paired with custom 7-part skeleton SVG muscle icons (`src/assets/icons/skeleton/`) mapped by `getPartIconName(cat)` on workout exercise cards.

## Typography
- **Font Stack**: `'Archivo', 'Noto Sans TC', system-ui, -apple-system, BlinkMacSystemFont, sans-serif`
- **Numerals**: `font-variant-numeric: tabular-nums` on all timers, weights, reps, volumes, 1RM, body metrics, and nutrition values.

## Layout & Interaction Patterns
- **4-Tab Navigation**: `訓練` / `體態` / `紀錄` / `營養` + Settings, preserving all V1 workflows while isolating V2 persistence under the `gymbro_v2_app_*` localStorage namespace.
- **Compact Hero & Routine Collapse**: `#workout-session-bar` pairs daily volume with a compact dot + clock capsule (`#session-timer-trigger`). Starting a session smoothly collapses `#today-routine-collapse` via CSS Grid `1fr -> 0fr` (`280ms`), and expanding an exercise card auto-scrolls it cleanly beneath the header banner.
- **Top-Anchored Search Sheets**: `#exercise-modal` and `#food-search-modal` slide down from the top (`modal-top-sheet`) so shrinking filtered results pull upward away from the mobile keyboard, with blur-first backdrop taps.
- **Inline Pure-Tier Weight Wheel**: `.wheel-drum` supports pointer inertia, `role="spinbutton"`, keyboard arrows (`ArrowUp/Down/PageUp/PageDown`), and `snapWeightToTier()` when switching step tiers (`±0.5`, `±1`, `±2.5`).
- **Thumb-Zone Feedback & Safety**: `#toast` sits above the bottom nav (auto-offsetting above `#rest-timer-bar` via `.toast-above-rest`). `#rest-done-overlay` flashes full-screen accent (`開始下一組`, `1150ms`). Destructive local wipe requires sliding `#settings-wipe-thumb` all the way across (or keyboard slider activation) to reveal the centered `#settings-wipe-all-btn`.
