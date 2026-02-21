# Phase 3 Prompt: Performance and Scale

## Prompt
You are implementing **Phase 3 (Performance and Scale)** for this repository.

Read first:
- `docs/analysis.md`
- `docs/phases.md`
- prior phase docs and outputs

Primary objective:
- make runtime behavior efficient under load and safe in multi-instance deployments.

## Scope
Implement all of the following:
1. Quiz metadata/data access optimization
2. Media optimization path
3. Realtime tick/phase scale hardening
4. Basic load/perf validation utilities

## Required tasks
1. Quiz metadata optimization
- Avoid repeated full disk scans/parses for quiz listing/preview endpoints.
- Add metadata caching strategy (memory + optional Redis-backed invalidation if suitable).
- Ensure cache invalidation is correct when quiz data changes.

2. Media optimization
- Improve quiz image delivery strategy:
  - optimized rendering path (`next/image` where practical or equivalent)
  - reasonable sizing/compression approach
  - explicit cache-control guidance
- Keep image UX stable while reducing transfer and LCP risk.

3. Realtime multi-instance hardening
- Ensure room ticking is coordinated:
  - one authoritative scheduler per room (distributed lock/leader model)
- Prevent duplicate transition emissions across nodes.
- Keep phase progression deterministic with idempotent transition handling.

4. Performance/load checks
- Add or update scripts to simulate multiple rooms/players.
- Capture and print key latency indicators:
  - join latency
  - answer->ack latency
  - phase transition lag

## Constraints
- Preserve phase correctness and gameplay semantics from Phase 1.
- Do not reduce reliability to optimize throughput.

## Acceptance criteria
- Quiz list/preview endpoints avoid repeated expensive file work.
- Multi-instance phase/tick duplication risk is materially reduced.
- Image handling is measurably improved or clearly documented with benchmarks.
- Load script(s) exist and provide actionable output.
- `npm run build` passes.

## Verification commands
- `npm run lint`
- `npm run test`
- `npm run build`
- run updated smoke/load scripts

## Deliverables
- Caching and scheduler hardening changes.
- Updated perf/load scripts.
- Documentation of performance approach and tradeoffs.
- Short phase report with measured before/after notes.

