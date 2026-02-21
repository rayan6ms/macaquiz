# Phase 1 Report: Correctness Foundation

## Completed

- Added automated test stack with Vitest:
  - `npm run test`
  - `npm run test:unit`
  - `npm run test:integration`
  - `npm run test:ci`
- Added deterministic unit coverage for `src/lib/rooms/engine.ts`:
  - phase transition order
  - scoring modes (`none`, `flat`, `speed`)
  - late answer rejection
  - reconnect mid-question
  - pause/resume timing behavior
  - host handover after disconnect grace
- Added socket integration tests for core multiplayer flow:
  - `auth:hello -> room:create/join -> quiz:select -> game:start -> answer:submit -> reveal/leaderboard -> finished`
  - invalid-action game errors
  - ack behavior on rate-limited paths
- Hardened ack/error handling in `src/pages/api/socket.ts`:
  - all handlers with `ack` now respond in rate-limited/invalid branches
  - standardized room/game error emission + ack mapping helpers
  - removed auth side-effect emission to avoid inconsistent error channeling
- Enforced non-dev Redis policy:
  - `src/lib/rooms/store/index.ts` now throws when `NODE_ENV !== development` and `REDIS_URL` is missing
  - `src/pages/api/socket.ts` Redis adapter setup also throws in non-dev without `REDIS_URL`
- Updated docs:
  - `README.md` Redis policy + test verification command
  - `.env.example` Redis requirement clarifications

## Coverage summary

- Unit tests: engine/state-machine invariants and Redis policy behavior.
- Integration tests: end-to-end socket protocol flow and error/ack regressions.

## Known gaps

- Integration tests run with ticker disabled for determinism; auto-tick cadence under live intervals is still primarily covered by smoke scripts.
- Multi-instance/adaptor behavior with real Redis networking remains for later scale-focused phases.
