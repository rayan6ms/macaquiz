# Phase 5 Prompt: Realtime Performance and High-Scale Hardening

## Prompt
You are implementing Phase 5 for the phases-1 track.

Read first:
- `docs/analysis-1.md`
- `docs/phases-1.md`
- output from `docs/phases-1/phase-4.md`

Primary objective:
- remove realtime hot-path bottlenecks and validate stable behavior under meaningful multi-room load.

## Scope
Implement all of the following:
1. Hot-path optimization for socket emissions
2. Backpressure and large-room safety
3. Scale-oriented load tests and budget checks
4. Capacity envelope documentation

## Required tasks
1. Hot-path optimization
- Reduce duplicate per-socket state reads during phase/tick emissions.
- Cache or precompute per-room payload slices where safe.
- Minimize unnecessary broadcasts and emit only meaningful state deltas when possible.

2. Backpressure controls
- Add per-room/per-socket output safeguards (coalescing, drop strategy for stale ticks, etc).
- Prevent overloaded rooms from destabilizing the process.
- Ensure behavior remains deterministic under pressure.

3. Load and performance tooling
- Expand load scripts to cover:
  - many-room concurrency
  - high-player room fan-out
  - reconnect burst scenarios
- Report p50/p95/p99 for:
  - join ack latency
  - answer ack latency
  - phase skew/lag

4. Budget enforcement
- Define concrete performance budgets and fail thresholds.
- Add CI or pre-release gate for major performance regressions.

5. Capacity docs
- Document recommended capacity envelope (players/room, rooms/node) and scaling assumptions.

## Constraints
- Do not trade correctness for speed.
- Keep server authoritative behavior and anti-cheat guarantees intact.

## Acceptance criteria
- Measurable reduction in hot-path redundant work.
- Backpressure protections prevent runaway emission load.
- Load outputs include actionable percentile metrics.
- Performance budgets are documented and enforceable.
- `npm run lint`, `npm run test`, and `npm run build` pass.

## Verification commands
- `npm run lint`
- `npm run test`
- `npm run build`
- expanded load/perf scripts

## Deliverables
- Realtime/perf hardening code and scripts.
- Bench/load report with before/after metrics.
- Short phase report with known scale limits.
