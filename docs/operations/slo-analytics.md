# SLOs, Dashboards, and Product Analytics

## Scope
This document defines Phase 7 reliability objectives and the telemetry model used for release decisions and product feedback loops.

## Data sources
- `GET /api/debug/status` (RBAC-protected, `ops:read`)
- structured logs from `opsLogger`
- load/perf reports from `scripts/load-rooms.mjs`

## SLO objectives
Window: `OPS_METRICS_WINDOW_MS` (default 15 minutes) with sample minimum `SLO_MIN_SAMPLE_SIZE` (default 20).

1. `room_join_error_rate`
- target: `<= SLO_ROOM_JOIN_ERROR_RATE_MAX` (default `0.05`)
- source: `metrics.socketEvents.byEvent[event=room:join].errorRateWindow`

2. `answer_submit_error_rate`
- target: `<= SLO_ANSWER_ERROR_RATE_MAX` (default `0.05`)
- source: `metrics.socketEvents.byEvent[event=answer:submit].errorRateWindow`

3. `reconnect_restore_rate`
- target: `>= SLO_RECONNECT_RESTORE_RATE_MIN` (default `0.90`)
- source: `metrics.reconnects.restoreRateWindow`

4. `phase_transition_lag_p95`
- target: `<= SLO_TRANSITION_LAG_P95_MS_MAX` (default `500`)
- source: `metrics.transitionLagMs.p95`

5. `tick_lag_p95`
- target: `<= SLO_TICK_LAG_P95_MS_MAX` (default `1000`)
- source: `metrics.tickLagMs.p95`

6. `match_completion_rate`
- target: `>= SLO_COMPLETION_RATE_MIN` (default `0.70`)
- source: `analytics.contentPerformance.overallCompletionRateWindow`

SLO snapshot output is published in `status.slo`.

## Dashboard layout
Build one dashboard with these panels:
- SLO health summary:
  - `status.slo.health`
  - `status.slo.summary`
- gameplay correctness:
  - `room_join_error_rate`, `answer_submit_error_rate`
- realtime quality:
  - `metrics.tickLagMs.p95`
  - `metrics.transitionLagMs.p95`
  - `metrics.backpressure.byReasonWindow`
- reconnect stability:
  - `metrics.reconnects.restoreRateWindow`
- funnel + completion:
  - `analytics.funnel.window`
  - `analytics.funnel.conversionsWindow`
  - `analytics.contentPerformance.overallCompletionRateWindow`
- content quality:
  - `analytics.contentPerformance.quizzes[*]`
  - `analytics.contentPerformance.hardestQuestions[*]`

## Alert policy
- page/critical:
  - any `status.slo.objectives[*].status == fail` for 10 minutes
  - `redis.connected = false` for 5 minutes (when Redis is expected)
- ticket/non-paging:
  - `status.slo.health = degraded` for 30 minutes
  - sustained `metrics.backpressure.dropsWindow > 200/min`

## Product analytics event map
All events are aggregated in-memory and exposed through `status.analytics`.

- Funnel:
  - `recordAnalyticsRoomCreated` -> `create`
  - `recordAnalyticsRoomJoined` -> `join`
  - `recordAnalyticsGameStarted` -> `start`
  - `recordAnalyticsGameCompleted` -> `complete`
- Session quality:
  - `recordAnalyticsReconnect`
  - `recordAnalyticsDisconnect`
  - `recordAnalyticsAnswerLatency`
  - `recordAnalyticsPhaseTransition`
- Content performance:
  - `recordAnalyticsQuestionOutcome`
  - `recordAnalyticsGameCompleted(completedAllQuestions)`

## Privacy and failure behavior
- Analytics pipeline is fail-open: gameplay does not depend on analytics success.
- Privacy defaults:
  - `ANALYTICS_STRICT_PRIVACY=1` (actor hashing)
  - aggregated counters only in API output
- Disable analytics entirely with `ANALYTICS_ENABLED=0`.

## Gate scripts
- SLO gate:
  - `OPS_ADMIN_TOKEN=<token> npm run slo:check`
- Canary gate:
  - `OPS_ADMIN_TOKEN=<token> CANARY_REQUIRE_REDIS_CONNECTED=1 npm run canary:check`
