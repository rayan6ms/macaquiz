# i18n and Experience Preferences

This document describes the phase-6 localization and UX preference system.

## Scope

Implemented for core user surfaces:
- landing (`/`)
- join (`/join`)
- create (`/create`)
- room gameplay/lobby (`/room/[code]`)
- shared overlays/components used by those routes

## Localization model

Files:
- `src/lib/i18n/messages.ts`
- `src/lib/i18n/provider.tsx`

Behavior:
- Supported locales: `en`, `pt`
- Stored key: `mq_locale` (localStorage)
- Mirrored cookie: `mq_locale` (used for SSR-safe initial locale)
- Runtime translation function: `t(key, vars?)`
- Missing key fallback order: current locale -> `en` -> key name
- `html[lang]` is updated dynamically (`en-US` or `pt-BR`)

## Experience preferences

Files:
- `src/lib/preferences/provider.tsx`
- `src/components/preferences/PreferencesDock.tsx`

Stored key:
- `mq_ui_prefs_v1` (localStorage)

Saved fields:
- `motionPreference`: `system | full | reduced | off`
- `audioEnabled`: `boolean`
- `hostTipsDismissed`: `boolean`
- `playerTipsDismissed`: `boolean`

Runtime behavior:
- Applies `data-motion` on `<html>` for global CSS motion control
- Provides `playSfx()` helper for gameplay/toast sound feedback
- Exposes onboarding dismissal state for first-time host/player tips

## Accessibility and modal focus

Files:
- `src/lib/a11y/useDialogFocusTrap.ts`
- `src/components/QuizPicker.tsx`
- `src/app/room/[code]/page.tsx`

Improvements:
- Focus trap + focus restore for critical dialogs/overlays
- Skip link in root layout (`Skip to content`)
- More explicit status/alert roles for connection/error states

## Automated accessibility checks

File:
- `scripts/a11y-check.mjs`

Command:
- `npm run a11y:check`

Behavior:
- Fetches critical routes from a running app instance
- Runs `axe-core` checks (WCAG tags: `wcag2a`, `wcag2aa`, `wcag22aa`)
- Fails on violations

CI integration:
- Added to `.github/workflows/ci.yml` in smoke section
