# Phase 05 - Player Experience and Room UI

## Goal
Protect the main player-facing journeys and the room UI state machine at the component level.

## Scope
- `src/app/page.tsx`
- `src/app/create/page.tsx`
- `src/app/join/page.tsx`
- `src/app/account/page.tsx`
- `src/app/profile/page.tsx`
- `src/app/room/[code]/page.tsx`
- `src/app/room/new/page.tsx`
- `src/app/room/join/page.tsx`
- `src/app/room/[code]/play/page.tsx`

## Suggested Test Files
- `tests/component/home-page.test.tsx`
- `tests/component/create-page.test.tsx`
- `tests/component/join-page.test.tsx`
- `tests/component/account-page.test.tsx`
- `tests/component/profile-page.test.tsx`
- `tests/component/room-page.test.tsx`
- `tests/component/legacy-room-redirects.test.tsx`

## Required Coverage

### Home, create, and join
- localized CTAs and navigation links render.
- create page:
  - empty nickname validation
  - socket create success navigates to host room URL
  - socket create error surfaces toast + inline error
  - host tips dismissal persists
- join page:
  - invalid code blocks step advance
  - step transition to nickname entry works
  - join success navigates to room URL
  - join error surfaces toast + inline error
  - player tips dismissal persists

### Account and profile
- account page:
  - loads current session on mount
  - register success updates session state and stored nickname
  - login failure shows message
  - sign-out clears session state
- profile page:
  - loads profile + history together
  - failed profile fetch shows error
  - save flow updates local state and locale
  - recent matches render correctly for empty and non-empty history

### Room page
- use a mocked `useRoomSocket` and targeted payload factories; do not try to reproduce full engine logic here.
- cover:
  - auto-join behavior with stored nickname
  - join overlay validation
  - join-as-spectator toggle
  - host-change notice
  - reconnect/recovery notice
  - answer submission and clear actions
  - settings draft dirty/save behavior
  - leaderboard rendering
  - room/game error display
  - recovery description rendering from `describeRecoveredRoomState`

### Legacy redirects
- `/room/new` redirects to `/create`
- `/room/join` redirects to `/join`
- `/room/[code]/play` redirects to the canonical room page

## Exit Criteria
- Every player-facing page has at least one success path and one failure or edge-path test.
- Core room UI regressions can be caught without relying solely on socket integration tests.
