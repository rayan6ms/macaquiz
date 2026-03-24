# Phase 04 - Client Infrastructure and Shared Components

## Goal
Test the browser-only building blocks that most pages depend on.

## Scope
- `src/lib/socket/client.ts`
- `src/lib/socket/useRoomSocket.ts`
- `src/lib/i18n/provider.tsx`
- `src/lib/preferences/provider.tsx`
- `src/components/ToastProvider.tsx`
- `src/components/RoomCodeInput.tsx`
- `src/app/components/QuestionImage.tsx`
- `src/components/AppProviders.tsx`

## Suggested Test Files
- `tests/component/socket-client.test.ts`
- `tests/component/use-room-socket.test.tsx`
- `tests/component/i18n-provider.test.tsx`
- `tests/component/ui-preferences-provider.test.tsx`
- `tests/component/toast-provider.test.tsx`
- `tests/component/room-code-input.test.tsx`
- `tests/component/question-image.test.tsx`
- `tests/component/app-providers.test.tsx`

## Required Coverage

### `src/lib/socket/client.ts`
- stored token generation and persistence.
- stored nickname/room code getters and setters.
- `requestAuth` dedupes concurrent requests.
- `connectSocket` bootstraps `/api/socket` and waits for a connection.
- auth ack updates local storage correctly.
- `subscribe` and `subscribeConnectionStatus` attach and detach listeners cleanly.

### `src/lib/socket/useRoomSocket.ts`
- room existence probe:
  - missing room shows `ROOM_NOT_FOUND`
  - probe failure does not block websocket bootstrap
- snapshot handling:
  - phase changes clear answer and leaderboard state when intended
  - `yourAnswer` derives correctly from payload and prior state
- room/game error channels update the right error state
- action methods send the expected socket events and update local state on success
- reconnect path re-authenticates

### `src/lib/i18n/provider.tsx`
- stored locale hydrates after mount.
- locale writes update local storage, cookie, and `<html lang>`.
- profile/session hydration precedence is stable.
- `setLocale(..., { persistProfile: false })` does not send a profile write.
- interpolation works for missing and provided variables.

### `src/lib/preferences/provider.tsx`
- stored prefs are read safely, including corrupt JSON fallback.
- `document.documentElement.dataset.motion` tracks effective motion.
- system motion preference reacts to `matchMedia` changes.
- click SFX respects `audioEnabled`, `clickAudioEnabled`, and opt-out containers.
- `playSfx` no-ops safely when Web Audio APIs are unavailable.
- host/player tip dismissal persists.

### Shared components
- `ToastProvider`
  - pushes success/error/info toasts
  - auto-dismisses after timeout
  - manual dismiss clears timeout
- `RoomCodeInput`
  - normalization
  - auto-focus
  - backspace navigation
  - arrow navigation
  - paste spreading across slots
- `QuestionImage`
  - placeholder render with no `src`
  - fallback render after image error
- `AppProviders`
  - smoke render proving provider composition works

## Exit Criteria
- Shared client state and primitives are covered without spinning up the full app.
- Later page tests can mock fewer things because the underlying providers are already trusted.
