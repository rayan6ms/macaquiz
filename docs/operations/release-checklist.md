# Release Checklist

## Pre-deploy gates
1. `npm run lint`
2. `npm run test`
3. `npm run build`
4. `npm run smoke` against a running instance on `:31001`
5. Run perf gate against a running instance on `:31001`:
   - `LOAD_PROFILE=all LOAD_REPORT_PATH=/tmp/load-report.json npm run load:rooms`
   - `PERF_REPORT_PATH=/tmp/load-report.json npm run perf:gate`
6. Run SLO gate (staging):
   - `OPS_ADMIN_TOKEN=<token> SLO_BASE_URL=<staging> npm run slo:check`
7. Run resilience gates (staging):
   - `OPS_ADMIN_TOKEN=<token> CANARY_BASE_URL=<staging> CANARY_REQUIRE_REDIS_CONNECTED=1 npm run canary:check`
   - `OPS_ADMIN_TOKEN=<token> CHAOS_BASE_URL=<staging> npm run chaos:run`
8. Confirm required env vars are set for target environment:
   - `REDIS_URL`
   - `ADMIN_SESSION_SECRET`
   - (`ADMIN_VIEWER_TOKEN` / `ADMIN_EDITOR_TOKEN` / `ADMIN_ADMIN_TOKEN`) or fallback tokens
   - `OPS_ADMIN_TOKEN` / `QUIZ_BUILDER_ADMIN_TOKEN` / `DEBUG_ADMIN_TOKEN` (if used)
   - `ANALYTICS_ENABLED` / `ANALYTICS_STRICT_PRIVACY`
   - SLO thresholds (`SLO_*`) and drain grace (`DRAIN_DEFAULT_GRACE_MS`)
9. Quiz lifecycle sanity check in staging:
   - create draft quiz (`POST /api/quiz-builder`)
   - submit review + publish (`PATCH /api/quiz-builder`)
   - verify it appears in `GET /api/quizzes`
   - archive and verify it disappears from `GET /api/quizzes`

## Deploy steps
1. Deploy one canary instance.
2. Validate websocket connect/join/start flow on canary.
3. Check `GET /api/debug/status` with admin token.
4. Check `/api/admin/session` login + `/api/quiz-builder` read/write with expected role.
5. Validate lifecycle role gates:
   - editor cannot archive/rollback
   - admin can archive/rollback
6. Run canary decision loop:
   - `OPS_ADMIN_TOKEN=<token> CANARY_BASE_URL=<canary-host> CANARY_DURATION_MS=120000 npm run canary:check`
7. Confirm no immediate spike in:
   - reconnect failures
   - event error rates
   - tick/transition lag
   - backpressure drops (`metrics.backpressure.byReasonWindow`)
   - SLO objective failures (`slo.objectives[*].status == fail`)
   - funnel/completion regressions (`analytics.funnel.window`, `analytics.contentPerformance.overallCompletionRateWindow`)
   - security signals (`socket_rate_limited`, `abuse_room_join_lockout`, `admin_quiz_mutation_rejected`)
8. Before replacing each websocket node, enable drain:
   - `PATCH /api/debug/drain` with `{"enabled":true,"reason":"deploy","graceMs":30000}`
   - wait until `drain.activeSockets` reaches target floor
9. Roll out remaining instances and disable drain on healthy nodes:
   - `PATCH /api/debug/drain` with `{"enabled":false}`

## Post-deploy verification
1. Run `npm run smoke:socket` against production URL.
2. Run `npm run smoke:multiplayer` against production URL.
3. Run reduced perf check against production URL:
   - `SOCKET_URL=<prod> LOAD_PROFILE=many-rooms LOAD_MANY_ROOMS=3 LOAD_MANY_PLAYERS_PER_ROOM=4 LOAD_REPORT_PATH=/tmp/load-report-prod.json npm run load:rooms`
   - `PERF_REPORT_PATH=/tmp/load-report-prod.json npm run perf:gate`
4. Run SLO gate against production:
   - `OPS_ADMIN_TOKEN=<token> SLO_BASE_URL=<prod> npm run slo:check`
5. Confirm Redis remains connected in status endpoint.
6. Confirm no sustained alert threshold breaches for 15 minutes.

## Rollback criteria
Rollback if any of the following persist for >10 minutes:
- Redis connectivity failures
- `answer:submit` or `room:join` error rates above baseline
- severe tick/transition lag causing gameplay drift
- canary gate recommends rollback (`decision=rollback`)
- one or more SLO objectives remain in `fail`
- smoke checks failing after redeploy attempt

## Rollback steps
1. Revert to previous stable release artifact.
2. Enable drain on unstable nodes to reduce reconnect churn during rollback.
3. Re-run canary gate and smoke checks.
4. Re-check `/api/debug/status` metrics, SLO health, and Redis state.
5. Publish incident note with root cause hypothesis using `docs/operations/incident-template.md`.
