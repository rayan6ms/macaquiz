# Legacy Notes (Phase 0 Baseline)

This document records what was intentionally kept, removed, and isolated during Phase 0.
Use it as the reference before implementing later phases.

## Canonical Runtime (Active)

- Realtime gateway: `src/pages/api/socket.ts`
- Room engine/state: `src/lib/rooms/*`
- Quiz read APIs: `src/app/api/quizzes/*`
- Active player/host UI flow:
  - `src/app/page.tsx`
  - `src/app/create/page.tsx`
  - `src/app/join/page.tsx`
  - `src/app/room/[code]/page.tsx`
- Active client socket layer: `src/lib/socket/*`
- Canonical quiz content source:
  - `data/quizzes/*`
  - `public/images/quizzes/*`

## Removed Legacy Runtime Modules

The following old app-game runtime modules were removed to prevent accidental use:

- `src/lib/realtime/rooms.ts`
- `src/app/components/ConfettiRain.tsx`
- `src/app/components/GamePicker.tsx`
- `src/app/components/HostView.tsx`
- `src/app/components/PlayerView.tsx`
- `src/app/components/Scoreboard.tsx`
- `src/app/components/TimerPill.tsx`
- `src/app/lib/events.ts`
- `src/app/lib/games.ts`
- `src/app/lib/icons.ts`
- `src/app/lib/scoring.ts`
- `src/app/lib/socket.ts`
- `src/app/lib/types.ts`
- `src/app/lib/utils.ts`
- `src/app/lib/uuid.ts`

## Legacy Compatibility Paths Still Present

These routes are kept only for URL compatibility and redirect to canonical routes:

- `src/app/room/new/page.tsx` -> `/create`
- `src/app/room/join/page.tsx` -> `/join`
- `src/app/room/[code]/play/page.tsx` -> `/room/[code]`

## Legacy Content Trees (Migration Input Only)

Deprecated content trees are no longer read by gameplay runtime or builder writes:

- `src/app/lib/data/games/*`
- `public/images/games/*`

They are retained only as migration input for canonical content.

Canonical write/read paths are:

- `data/quizzes/*`
- `public/images/quizzes/*`

Drift protection is enforced with:

- `npm run check:content-drift`

## Guidance for Future Phases

- Do not reintroduce imports from removed modules.
- Keep new multiplayer/gameplay logic inside `src/lib/rooms/*` and `src/lib/socket/*`.
- Any updates to legacy content must be followed by explicit migration (`npm run migrate:quizzes`) before release.
