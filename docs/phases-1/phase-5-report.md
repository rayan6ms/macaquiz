# Phase 5 Report: Realtime Performance and High-Scale Hardening

Date: 2026-02-21

## Scope delivered

- Optimized realtime emission hot paths to reduce redundant reads/work:
  - per-room broadcast coalescing (`snapshot` / `players` / `phase`)
  - single-read reveal payload assembly (`getRevealResults`) instead of per-socket snapshot fetches
  - leaderboard emission precomputation for per-player/team lookups
- Added tick backpressure protections:
  - tick coalescing and stale tick drop strategy
  - large-room overload throttling and `volatile` tick emits
  - backpressure counters exported in ops metrics (`metrics.backpressure`)
- Expanded load/perf tooling:
  - `many-rooms`, `fan-out`, and `reconnect-burst` profiles in `scripts/load-rooms.mjs`
  - p50/p95/p99 reporting for join ack, answer ack, and phase lag
  - JSON report output for automation (`LOAD_REPORT_PATH`)
- Added enforceable performance budget gate:
  - `scripts/perf-gate.mjs`
  - `npm run perf:gate` and `npm run perf:check`
  - CI smoke job now runs reduced perf profile + budget gate
- Documented capacity envelope and scaling assumptions in:
  - `README.md`
  - `docs/operations/runbook.md`
  - `docs/operations/release-checklist.md`

## Key implementation files

- Realtime/perf hardening:
  - `src/pages/api/socket.ts`
  - `src/lib/rooms/engine.ts`
  - `src/lib/ops/metrics.ts`
- Load and budget tooling:
  - `scripts/load-rooms.mjs`
  - `scripts/perf-gate.mjs`
  - `package.json`
  - `.github/workflows/ci.yml`
- Tests:
  - `tests/unit/engine.test.ts`
  - `tests/unit/ops-metrics.test.ts`
- Docs:
  - `README.md`
  - `docs/operations/runbook.md`
  - `docs/operations/release-checklist.md`

## Benchmark snapshot

### Before (baseline run)
Profile: many-room (`6 rooms x 6 players`, `question=4s`, `reveal=2s`)

- join ack latency p95: `10.0ms`
- answer ack latency p95: `68.2ms`
- phase lag p95: `94ms`

### After (phase-5 run)
Profile: many-room (`6 rooms x 6 players`, `question=4s`, `reveal=2s`)

- join ack latency p95: `7.0ms`
- answer ack latency p95: `75.9ms`
- phase lag p95: `174ms`

### Expanded profile run (all profiles)
Aggregate (`many-rooms` + `fan-out` + `reconnect-burst`):

- join ack latency p95/p99: `6.6ms / 7.9ms`
- answer ack latency p95/p99: `67.5ms / 74.3ms`
- phase lag p95/p99: `250ms / 251ms`
- reconnect auth ack latency p95 (reconnect profile): `16.2ms`

Notes:
- `countdown->question` transition lag is quantized by ticker cadence; default ticker is now `250ms` to keep transition skew within budget while preserving deterministic progression.
- Fan-out profile can hit room-join rate limits at burst edges; load tooling now retries with `retryAfterMs` awareness.

## Budget gate

Current default thresholds (`scripts/perf-gate.mjs`):

- join ack p95 <= `200ms`
- join ack p99 <= `300ms`
- answer ack p95 <= `150ms`
- answer ack p99 <= `250ms`
- phase lag p95 <= `500ms`
- phase lag p99 <= `650ms`

Latest gate result: `PASS`

## Capacity envelope and known limits

Recommended starting envelope per websocket node:

- up to `16` players per room
- up to `30` active rooms/node at ~`6` players/room average (`~180` concurrent players)

Known limits/assumptions:

- Requires Redis room store + Socket.IO Redis adapter and sticky websocket routing.
- Phase lag is bounded by scheduler cadence (`ROOM_TICK_INTERVAL_MS`), currently default `250ms`.
- For larger fan-out than `16` players/room, increase load tests first and tune `ROOM_TICK_OVERLOAD_*` and rate-limit thresholds.

## Verification

Passed:

- `npm run lint`
- `npm run test`
- `npm run build`
- `SOCKET_URL=http://127.0.0.1:31001 LOAD_PROFILE=all LOAD_REPORT_PATH=/tmp/phase5-all-report.json npm run load:rooms`
- `PERF_REPORT_PATH=/tmp/phase5-all-report.json npm run perf:gate`
