# Phase 1 Prompt: Correctness Foundation

## Prompt
You are implementing **Phase 1 (Correctness Foundation)** for this repository.

Read first:
- `docs/analysis.md`
- `docs/phases.md`
- `docs/phases/phase-0.md`

Primary objective:
- add strong correctness guarantees for multiplayer state transitions and socket behavior.

## Scope
Implement all of the following:
1. Test infrastructure and baseline CI checks
2. Deterministic engine/state-machine tests
3. Socket integration tests for core room/game flows
4. Ack/error-path consistency hardening
5. Environment safety rule: Redis required outside dev

## Required tasks
1. Add test stack
- Introduce a test framework for unit/integration tests (Vitest or Jest is acceptable).
- Add scripts in `package.json`:
  - `test`
  - `test:unit`
  - `test:integration`
- Add a CI-friendly command that runs lint + tests.

2. Engine correctness tests (`src/lib/rooms/engine.ts`)
- Cover at least:
  - phase transitions order
  - scoring modes (`none`, `flat`, `speed`)
  - late answer rejection
  - reconnect behavior mid-question
  - pause/resume timing updates
  - host handover on disconnect timeout

3. Socket/API integration tests
- Validate event-level flow:
  - auth -> create/join -> select quiz -> start -> answer -> reveal/leaderboard -> finish
- Assert room snapshots and phase changes are coherent.
- Assert game errors/room errors on invalid actions.

4. Ack/error consistency fixes
- Ensure all socket handlers that accept `ack` always call it (including rate-limited and invalid paths).
- Standardize error code mapping in client-facing flows.
- Remove hanging-client scenarios caused by missing callbacks.

5. Redis policy for non-dev
- Enforce clear behavior:
  - dev may use memory fallback
  - non-dev requires `REDIS_URL` (explicit startup/runtime error if missing)
- Document this in README.

## Constraints
- Do not do UX redesign work in this phase.
- Keep protocol changes backward-compatible where possible, or update client + tests together.

## Acceptance criteria
- Unit and integration tests exist and pass.
- Core phase/scoring/reconnect regressions are covered by tests.
- Socket ack behavior is consistent across handlers.
- Non-dev runtime does not silently run on in-memory store.
- `npm run build` passes.

## Verification commands
- `npm run lint`
- `npm run test`
- `npm run build`

## Deliverables
- New test files and runner configuration.
- Engine/socket fixes needed for deterministic behavior.
- Updated docs/scripts in `package.json` and README.
- Short phase report with coverage summary and known gaps.

