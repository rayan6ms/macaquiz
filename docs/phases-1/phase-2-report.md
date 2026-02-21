# Phase 2 Report: Identity, Profiles, and Match Persistence

Date: 2026-02-21

## Scope delivered

- Added persistent identity domain with guest + authenticated support:
  - `src/lib/identity/store.ts`
  - `src/lib/identity/service.ts`
  - `src/lib/identity/sessionCookie.ts`
  - `src/lib/identity/requestContext.ts`
- Introduced durable account/session model:
  - user account records (`email`, password hash/salt, canonical `playerId`)
  - HTTP-only player session cookie (`mq_player_session`)
  - configurable session TTL (`PLAYER_SESSION_TTL_SECONDS`)
- Preserved guest-first gameplay compatibility:
  - token-based flow remains unchanged for anonymous users
  - profile/history APIs accept `x-player-token` when no authenticated session exists
  - account login can remap guest tokens to authenticated canonical identity

## Profile and preferences

- Added profile APIs:
  - `GET/PUT /api/player/profile`
- Added profile fields:
  - `displayName`
  - `avatar`
  - `language`
- Added UI entry points:
  - `/account` (register/login/logout)
  - `/profile` (edit profile/preferences, view stats/history)
- Ownership is enforced by request identity context:
  - authenticated via signed session cookie
  - or guest token owner via `x-player-token`

## Match history and baseline stats

- Extended room game state persistence with per-player answer/correct counters:
  - `answeredCounts`
  - `correctCounts`
- Persisted completed match summaries when rooms transition to `finished`.
- Added baseline progression stats updates per persisted match:
  - `gamesPlayed`
  - `averageScore`
  - `correctAnswerRate`
  - win + streak metrics (`wins`, `currentWinStreak`, `bestWinStreak`)
- Added history API:
  - `GET /api/player/history`

## Engine and compatibility notes

- Existing socket protocol and anonymous room flow remain compatible.
- Identity bootstrapping occurs from existing token-session flow (`ensureSession`) to provide migration from token-only local identity.
- Nickname changes in room flows now sync into persistent profile display name.

## Tests added/updated

- Added identity route coverage:
  - `tests/unit/player-identity-route.test.ts`
- Updated existing tests to isolate identity state:
  - `tests/unit/engine.test.ts`
  - `tests/integration/socket-flow.test.ts`
- Added mixed guest/auth room scenario assertion in socket integration tests.

## Documentation updates

- Updated `.env.example` with identity/session/history settings.
- Updated `README.md` with identity architecture, APIs, and env vars.

## Remaining gaps / tradeoffs

- Account auth is email+password only (no OAuth/SSO yet).
- Guest and authenticated histories are merged opportunistically on login remap; this is intentionally simple baseline behavior for Phase 2.
- Advanced social graph/ranking systems are intentionally deferred to later phases.
