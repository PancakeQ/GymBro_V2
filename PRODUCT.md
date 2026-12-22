# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Stack

Vite + Tailwind CSS (mobile-first PWA, pure client-side local storage; zero backend).

## Users

- **Primary**: Eric — personal strength-training lifter logging workouts, body metrics, and nutrition on the gym floor and at home.
- **Secondary (planned)**: Fellow lifters or coaching trainees if opened up for broader use later.

## Product Purpose

Personal weight training, body composition tracking, and nutrition management in a mobile-first PWA. GymBro-V2 exists to redesign the information architecture and interaction experience—resolving V1 usability pain points—while preserving pure local offline reliability with zero server maintenance.

## Positioning

An offline-first, zero-backend, mobile-first training companion built for fast gym-floor logging without account friction, subscriptions, or server maintenance.

## Operating Context

- **Gym floor**: One-handed mobile use between sets, often under time pressure and variable or absent network connectivity.
- **Daily check-ins**: Quick logging of body measurements and nutrition intake outside workouts.
- **Data portability**: Local-first persistence with user-controlled backup/export.

## Capabilities and Constraints

- **Pure local offline storage**: No backend, no cloud sync server, zero operational maintenance.
- **Mobile-first PWA**: Installable web app optimized for smartphone viewports and touch ergonomics.
- **Redesigned IA & UX**: Priority on rethinking navigation, workflows, and screen hierarchy over carrying over V1's layout.
- **Open / Undecided**:
  - Whether V1 backup JSON import (`../GymBro-V1/GymBro/Eric_GymBro_v2_Backup.json`) must be supported in V2.
  - Whether to strictly enforce all Traditional Chinese domain terms from `../GLOSSARY.md` (e.g., `訓練課表`, `動作`, `組`, `訓練容量`, `個人最佳紀錄 (PR)`, `訓練紀錄`, `體態紀錄`, `飲食紀錄`).

## Brand Commitments

- **Product name**: GymBro (V2)
- **Language**: Traditional Chinese (繁體中文)

## Evidence on Hand

- `../GLOSSARY.md` — Existing GymBro domain terminology in Traditional Chinese.
- `../GymBro-V1/GymBro/` — V1 PWA reference codebase (`package.json`, `src/`, `Eric_GymBro_v2_Backup.json`).
- No V2 source code, `DESIGN.md`, or UI comps exist yet in `GymBro-V2/`.

## Product Principles

1. **Offline-first, zero maintenance**: Every core workflow must work reliably on-device with no backend dependency.
2. **Frictionless gym-floor logging**: Minimize taps, scrolling, and cognitive load during active sets.
3. **Clarity over clutter**: Restructure information architecture so training, body, and nutrition flows feel focused and obvious.
4. **Own your data**: Keep user records local, transparent, and portable.
5. **Personal first, shareable later**: Optimize for Eric's daily workflow today without painting the UX into a corner for future trainees or peers.

## Accessibility & Inclusion

Mobile touch-target ergonomics and high-legibility gym-floor readability (specific WCAG target level not yet set).
