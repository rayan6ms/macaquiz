# Phase 3 Report: Performance and Scale

## Completed

- Added shared quiz metadata/content cache for list/preview/load paths:
  - `src/lib/quizzes/cache.ts` now keeps in-memory quiz summaries/previews/full quiz objects
  - cache refresh uses file metadata checks and reparses only changed files
  - optional Redis-backed revision coordination is supported when `REDIS_URL` is present
- Updated quiz endpoints with explicit HTTP cache hints:
  - `/api/quizzes`
  - `/api/quizzes/[id]`
- Hardened multi-instance realtime scheduling:
  - room store now exposes distributed per-room scheduler leases
  - socket ticker now runs with a scheduler identity and per-room lease acquisition
  - timed phase transitions are ticker-driven for deterministic progression ownership
  - short distributed phase broadcast dedupe window reduces duplicate cross-node phase emissions
- Improved image delivery path:
  - removed `unoptimized` rendering in active gameplay image paths
  - enabled Next image format optimization (`avif`/`webp`) and cache TTL tuning in `next.config.ts`
  - added explicit cache-control headers for quiz and legacy game image paths
- Added performance validation tooling:
  - `scripts/load-rooms.mjs` for multi-room/player latency checks
  - `scripts/bench-quiz-api.mjs` for quiz metadata endpoint cold/warm timing

## Measured notes

- Quiz metadata endpoint timing (`npm run bench:quiz-api`, local dev, `REDIS_URL` unset):
  - `/api/quizzes`:
    - cold (initial cache population): `~369.9ms`
    - warm steady-state: mean `~7.2ms`, p95 `~13.1ms`
  - `/api/quizzes/:id`:
    - cold (initial compile/cache path): `~865.6ms`
    - warm steady-state: mean `~11.8ms`, p95 `~17.4ms`
- Multi-room load timing (`npm run load:rooms`, 4 rooms x 5 players):
  - join latency: mean `~3.7ms`, p95 `~6.8ms`
  - answer -> ack latency: mean `~22.6ms`, p95 `~39.0ms`
  - phase transition lag: mean `~122.4ms`, p95 `~401.0ms`
  - transition-specific lag:
    - `countdown->question`: mean `~397.0ms`
    - `question->locked`: mean `~34.5ms`
    - `locked->reveal`: mean `~28.3ms`
    - `reveal->leaderboard`: mean `~30.0ms`

### Before/after interpretation

- Before (cold path): quiz list/preview requests pay full startup and cache-miss work.
- After (warm path): steady-state quiz metadata calls are in low double/single-digit milliseconds locally.
- Load script confirms the runtime now exposes actionable latency metrics for joins, answer acks, and phase timing.

## Verification

- Passed:
  - `npm run lint`
  - `npm run test`
  - `npm run build`
  - `REDIS_URL= npm run smoke:socket`
  - `REDIS_URL= npm run smoke:multiplayer`
  - `REDIS_URL= npm run bench:quiz-api`
  - `REDIS_URL= npm run load:rooms`
