# Phase 03 - Identity and Route Contracts

## Goal
Close the server-side gaps around identity, sessions, and public API behavior.

## Scope
- `src/lib/identity/service.ts`
- `src/lib/identity/requestContext.ts`
- `src/lib/identity/sessionCookie.ts`
- `src/lib/identity/store.ts`
- `src/app/api/admin/session/route.ts`
- `src/app/api/player/session/route.ts`
- `src/app/api/player/profile/route.ts`
- `src/app/api/player/history/route.ts`
- `src/app/api/quizzes/route.ts`
- `src/app/api/quizzes/[id]/route.ts`
- `src/app/api/rooms/[code]/exists/route.ts`

## Suggested Test Files
- `tests/unit/identity-service.test.ts`
- `tests/unit/request-context.test.ts`
- `tests/unit/player-session-route.test.ts`
- `tests/unit/player-profile-route.test.ts`
- `tests/unit/player-history-route.test.ts`
- `tests/unit/admin-session-route.test.ts`
- `tests/unit/quiz-routes.test.ts`
- `tests/unit/room-exists-route.test.ts`

## Required Coverage

### Identity service
- registration:
  - invalid email
  - weak password
  - duplicate email
  - already-linked player identity
- login:
  - invalid credentials
  - guest-to-authenticated merge path
  - player-token remap to canonical player id
- session lifecycle:
  - create session
  - resolve session
  - stale session with missing user is deleted
- profile and stats:
  - display name, avatar, and language sanitization
  - `recordCompletedMatch` dedupes repeated match ids
  - stat recomputation for wins, streaks, average score, accuracy
  - history limit clamping

### Request and cookie helpers
- cookie helpers parse the correct cookie among multiple cookies.
- cookie builders add `Secure` only in production.
- request context precedence:
  - valid authenticated cookie wins
  - invalid cookie falls back to `x-player-token`
  - no cookie and no token returns `null`

### Route contracts
- `/api/player/session`
  - unauthenticated `GET`
  - authenticated `GET`
  - invalid JSON
  - missing mode/email/password/player token
  - register success
  - login success
  - logout clears cookie
- `/api/player/profile`
  - unauthorized access
  - authenticated guest-token access
  - invalid JSON on `PUT`
  - sanitized persisted update payload
- `/api/player/history`
  - unauthorized access
  - limit clamping
  - response shape stays stable
- `/api/admin/session`
  - `GET` with no session
  - `POST` invalid origin
  - `POST` invalid token
  - `POST` success
  - `DELETE` invalid origin and success path
- `/api/quizzes` and `/api/quizzes/[id]`
  - cache headers present
  - missing quiz returns `404`
  - unpublished quiz remains hidden
- `/api/rooms/[code]/exists`
  - room code normalization is applied before lookup

## Exit Criteria
- All non-socket server boundaries have explicit success and failure-path tests.
- Identity bugs can be caught without going through a full socket integration test.
