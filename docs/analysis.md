# MacaQuiz Project Analysis

## Scope and goal
This document analyzes the current codebase and defines what is needed to reach a production-grade online multiplayer party quiz platform: reliable, fast, polished UX, and operationally robust.

## Current state snapshot

### What is already strong
- Real-time multiplayer foundation exists with Socket.IO (`src/pages/api/socket.ts`) and room/game engine (`src/lib/rooms/engine.ts`).
- Core host/player flows are implemented: create room, join room, select quiz, start game, answer, reveal, leaderboard, finish.
- Reconnect support exists (`auth:hello` + `reconnectSession`) with persistent player token.
- Redis-backed storage and adapter are implemented (`src/lib/rooms/store/redisStore.ts`, optional via `REDIS_URL`).
- Quiz APIs exist for listing and previewing quizzes (`src/app/api/quizzes/*`).
- Main player-facing UI routes are modernized (`/`, `/create`, `/join`, `/room/[code]`).
- Project builds successfully in production mode (`npm run build`).

### What is currently risky
- Significant legacy/dead code remains (older game model/components and duplicate realtime implementations), increasing maintenance and regression risk.
- Critical admin/content endpoints are unauthenticated and write to disk.
- Automated test coverage is effectively missing.
- Current “smoke tests” are stale and use outdated event names/protocol.
- Multi-instance realtime/ticker behavior is not production-hardened.

## Critical blockers (must fix first)

1. Secure admin/content mutation routes
- Problem: `/api/quiz-builder` allows unauthenticated file writes (JSON + images).
- Impact: high-severity security risk, unauthorized content tampering.
- Needed:
  - Require auth + role checks for all write operations.
  - Enforce strict upload limits (size, rate, MIME, max files).
  - Restrict route in production (admin-only, ideally private network or signed admin session).

2. Remove or isolate legacy architecture
- Problem: multiple stale systems coexist:
  - New room engine (`src/lib/rooms/*`) + current room UI (`src/app/room/[code]/page.tsx`)
  - Older app game model (`src/app/lib/types.ts`, `src/app/components/HostView.tsx`, `PlayerView.tsx`, etc.)
  - Duplicate realtime layer (`src/lib/realtime/rooms.ts`) not aligned with active protocol.
- Impact: confusion, accidental imports, hard-to-debug regressions.
- Needed:
  - Decide one canonical architecture.
  - Delete unused flow or move it to `/legacy` with clear exclusion from build/runtime.
  - Add an architecture README describing active modules.

3. Fix production validation/testing gap
- Problem: no meaningful automated unit/integration/e2e tests for gameplay correctness.
- Impact: every change risks breaking multiplayer phases/scoring/reconnect.
- Needed:
  - Unit tests for room engine transitions and scoring.
  - Integration tests for socket events and reconnect cases.
  - E2E tests for host + two players through full match lifecycle.
  - CI gate: lint + typecheck + tests.

4. Replace stale smoke scripts
- Problem: scripts in `scripts/smoke-*.mjs` use obsolete events (`game:setQuiz`, `game:answer`, `room:state`, `game:state`) and wrong API shape assumptions.
- Impact: false confidence and broken operational checks.
- Needed:
  - Rewrite smoke scripts against current events (`quiz:select`, `answer:submit`, `room:snapshot`, `game:phase`, etc.).
  - Add a “pre-deploy smoke” command that validates real protocol.

5. Harden multi-instance realtime behavior
- Problem: room ticking/emissions are not coordinated by a single scheduler; multi-node deployments can duplicate phase/tick events.
- Impact: noisy/duplicated events, increased load, inconsistent UX under scale.
- Needed:
  - Leader election or distributed lock for room ticking.
  - Single authoritative phase driver per room.
  - Idempotent event emission strategy with monotonic event IDs.

## Functional product improvements needed

1. Match flow completeness
- Add explicit ready-check mode (currently minimum players is effectively 1).
- Add spectator mode and late-join policy (spectate vs join next question) as explicit product behavior.
- Add host migration UX copy when host disconnects.

2. Game design depth
- Add configurable rulesets per room:
  - Answer change allowed/not allowed.
  - Randomized question order and option shuffling.
  - Team mode / co-op mode.
  - Tiebreaker round behavior.
- Add anti-cheat guardrails:
  - Server-enforced answer window (already partial, keep strict).
  - Per-question anti-spam and duplicate-answer handling telemetry.

3. Content quality controls
- Pre-publish quiz validation UI with explicit error list and “cannot publish until valid.”
- Versioned quiz schema with migration command and schema tests.
- Content moderation workflow for community-submitted quizzes.

## UI/UX improvements needed

1. Consistency
- Standardize language (currently mixed Portuguese/English across UI and errors).
- Standardize voice/tone for toasts, buttons, and phase labels.

2. Gameplay clarity
- Improve answer-state feedback:
  - Clear “submitted”, “locked”, “revealed”, “points earned”, “rank change” transitions.
- Improve reconnect UX:
  - Distinguish reconnecting vs rejoined successfully.
  - Show what state was restored.

3. Accessibility
- Full keyboard navigation for all interactive controls.
- Better ARIA labeling for dynamic phase updates and timers.
- Color-contrast verification on all gradients/cards.
- Reduced-motion behavior for confetti/animations/sound cues.

4. Mobile-first interaction polish
- Large touch targets for answer options and host controls.
- Prevent accidental double taps / duplicate submissions.
- Keep performance smooth on low-end devices.

## Performance and scalability improvements needed

1. Quiz data performance
- Cache quiz summaries/previews in memory/Redis instead of reading/parsing all files per request.
- Precompute metadata index at build/startup where appropriate.

2. Media performance
- Migrate key image rendering paths to optimized handling (`next/image` where suitable or equivalent optimization pipeline).
- Compress, resize, and pre-generate responsive quiz images.
- Cache-control headers for static assets and CDN strategy.

3. Realtime efficiency
- Reduce global polling/tick fan-out work.
- Emit only on state changes or per-room schedule.
- Add backpressure strategy for very large rooms.

## Reliability and correctness improvements needed

1. Deterministic state machine guarantees
- Add invariant tests for phase transitions:
  - `countdown -> question -> locked -> reveal -> leaderboard -> next|finished`
- Verify pause/resume timing correctness under reconnect and distributed timing jitter.

2. Robust error semantics
- Ensure all socket handlers always respond via ack on all paths (including rate-limited paths), so clients never hang waiting.
- Normalize room/game error codes and map them to deterministic client behavior.

3. Data durability policy
- Define persistence guarantees for in-progress matches.
- For production, require Redis (disable memory fallback unless explicitly dev mode).

## Security improvements needed

1. Authentication/authorization
- Admin routes must require authenticated admin identity.
- Separate public gameplay API and privileged content API.

2. Abuse prevention
- Add IP+token+room rate limiting at edge/reverse proxy and app levels.
- Add payload size limits and stricter validation for all user inputs.

3. Operational security
- Secret management policy (`DEBUG_ADMIN_TOKEN`, Redis credentials, environment hardening).
- Audit logging for admin/content changes.

## DevEx and maintainability improvements needed

1. Documentation
- Replace boilerplate `README.md` with:
  - Local dev setup
  - Architecture diagram
  - Realtime protocol summary
  - Deployment requirements
  - Incident/debug playbook

2. Code health
- Resolve current lint warnings and enforce zero-warning policy in CI.
- Prune dead files and outdated assets/scripts.
- Introduce module boundaries (engine, socket gateway, content services, UI state).

3. Type/schema discipline
- Centralize shared protocol types.
- Add runtime schema validation (e.g., zod) at network boundaries.

## Observability and operations requirements

1. Telemetry
- Structured logs with room code, phase, player ID (redacted where needed), request/event IDs.
- Metrics:
  - active rooms/players
  - reconnect rate
  - answer latency
  - phase transition durations
  - error rate per event

2. Alerting
- Alerts for:
  - socket disconnect spikes
  - Redis failures/latency
  - room tick lag
  - elevated game error events

3. Deployment model
- Use persistent Node runtime suitable for long-lived websockets.
- Redis required for horizontal scale.
- Explicit rollout strategy with canary and rollback.

## Data/content architecture cleanup needed

Current repo has duplicated quiz content/images in two trees:
- `data/quizzes` and `public/images/quizzes`
- `src/app/lib/data/games` and `public/images/games`

Needed:
- Choose one canonical content source for runtime gameplay.
- Remove duplicate tree or generate one from the other automatically.
- Add content sync/validation command to prevent divergence.

## Suggested execution roadmap

### Phase 0: Safety and cleanup (immediate)
- Lock down `/api/quiz-builder`.
- Remove/flag legacy runtime paths.
- Rewrite smoke tests for current protocol.
- Ship README architecture/update.

### Phase 1: Correctness foundation
- Engine unit tests + socket integration tests + minimal e2e.
- Fix ack consistency and critical error-path UX.
- Enforce Redis in non-dev environments.

### Phase 2: UX and product polish
- Unified language/content.
- Stronger phase feedback, reconnect UX, accessibility passes.
- Improved host controls and spectator/late-join behavior.

### Phase 3: Performance and scale
- Quiz metadata caching.
- Realtime scheduler hardening for multi-instance.
- Media optimization and CDN tuning.

### Phase 4: Production excellence
- Observability dashboards + alerts.
- Load testing and chaos/reconnect drills.
- Release checklist and SLO-driven operations.

## Definition of “flawless” (practical)
A realistic production bar should include:
- No critical security exposures on public endpoints.
- Deterministic match correctness under reconnects and host failover.
- Stable behavior under multi-room concurrent load.
- Fast joins and smooth gameplay on mobile networks.
- Clear UX for every phase/error case.
- CI-backed regression protection and operational monitoring.

## Current verification notes from this analysis
- `npm run build`: passes.
- `npm run lint`: passes with warnings (not yet clean).
- Existing smoke scripts are outdated and should not be treated as valid runtime verification.

