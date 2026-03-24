# Phase 02 - Core Domain and Persistence

## Goal
Cover the logic that sits below routes and sockets but still decides correctness at runtime.

## Scope
- `src/lib/rooms/serialize.ts`
- `src/lib/rooms/store/memoryStore.ts`
- `src/lib/rooms/store/redisStore.ts`
- `src/lib/security/distributedControls.ts`
- `src/lib/quizzes/index.ts`
- `src/lib/quizzes/load.ts`
- optional env/config assertions for `src/lib/rooms/config.ts` where module-cache-safe

## Suggested Test Files
- `tests/unit/room-serialize.test.ts`
- `tests/unit/memory-store.test.ts`
- `tests/unit/redis-store.test.ts`
- `tests/unit/distributed-controls.test.ts`
- `tests/unit/quiz-read-contract.test.ts`

## Required Coverage

### `src/lib/rooms/serialize.ts`
- `serializeRoom` preserves:
  - player role/team/host flags
  - answers, scores, pending join requests, rematch votes
  - pause/timing fields
- `hydrateRoom` restores:
  - `Map` and `Set` fields correctly
  - fallback defaults for legacy/missing values
  - team count clamping to `2..4`
- `safeJsonParse` returns fallback on invalid JSON.

### `src/lib/rooms/store/memoryStore.ts`
- room TTL expiration removes stale rooms from both storage and index.
- token TTL expiration removes stale player token mappings.
- `updateRoom` supports:
  - create/update path
  - delete path via `room: null`
  - no-op updater path
- scheduler lease behavior:
  - first claimant wins
  - same owner can renew
  - different owner is rejected before expiry
  - release only clears active owner lease
- phase broadcast claims dedupe repeated claims until TTL expiry.

### `src/lib/rooms/store/redisStore.ts`
- mock the Redis client; do not require a real Redis instance in unit tests.
- cover:
  - lock acquisition success and timeout path
  - stale room index cleanup in `listRooms`
  - scheduler lease acquire/renew/release
  - phase broadcast claim semantics
  - token storage with and without TTL
- assert lock release is still attempted in `finally`.

### `src/lib/security/distributedControls.ts`
- memory fallback counters increment and expire correctly.
- `evaluateRateLimits` returns:
  - fully allowed decisions
  - blocked decisions with max retry-after across rules
- temporary locks can be set/read and expire correctly.
- Redis connect/read/write failures fall back to memory without throwing to callers.

### `src/lib/quizzes/index.ts` and `src/lib/quizzes/load.ts`
- published-only filtering is enforced by default.
- `includeUnpublished` bypasses lifecycle gating.
- list/preview/load/exists behavior stays coherent for:
  - published quiz
  - draft quiz
  - missing quiz

## Exit Criteria
- Persistence helpers can fail independently without silently breaking gameplay.
- Store implementations have direct tests for expiration, leases, and dedupe behavior.
- Quiz visibility rules are tested below the route level.
