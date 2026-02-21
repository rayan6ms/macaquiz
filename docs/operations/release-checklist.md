# Release Checklist

## Pre-deploy gates
1. `npm run lint`
2. `npm run test`
3. `npm run build`
4. `npm run smoke` against a running instance on `:31001`
5. Run perf gate against a running instance on `:31001`:
   - `LOAD_PROFILE=all LOAD_REPORT_PATH=/tmp/load-report.json npm run load:rooms`
   - `PERF_REPORT_PATH=/tmp/load-report.json npm run perf:gate`
6. Confirm required env vars are set for target environment:
   - `REDIS_URL`
   - `ADMIN_SESSION_SECRET`
   - (`ADMIN_VIEWER_TOKEN` / `ADMIN_EDITOR_TOKEN` / `ADMIN_ADMIN_TOKEN`) or fallback tokens
   - `OPS_ADMIN_TOKEN` / `QUIZ_BUILDER_ADMIN_TOKEN` / `DEBUG_ADMIN_TOKEN` (if used)
7. Quiz lifecycle sanity check in staging:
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
6. Confirm no immediate spike in:
   - reconnect failures
   - event error rates
   - tick/transition lag
   - backpressure drops (`metrics.backpressure.byReasonWindow`)
   - security signals (`socket_rate_limited`, `abuse_room_join_lockout`, `admin_quiz_mutation_rejected`)
7. Roll out remaining instances.

## Post-deploy verification
1. Run `npm run smoke:socket` against production URL.
2. Run `npm run smoke:multiplayer` against production URL.
3. Run reduced perf check against production URL:
   - `SOCKET_URL=<prod> LOAD_PROFILE=many-rooms LOAD_MANY_ROOMS=3 LOAD_MANY_PLAYERS_PER_ROOM=4 LOAD_REPORT_PATH=/tmp/load-report-prod.json npm run load:rooms`
   - `PERF_REPORT_PATH=/tmp/load-report-prod.json npm run perf:gate`
4. Confirm Redis remains connected in status endpoint.
5. Confirm no sustained alert threshold breaches for 15 minutes.

## Rollback criteria
Rollback if any of the following persist for >10 minutes:
- Redis connectivity failures
- `answer:submit` or `room:join` error rates above baseline
- severe tick/transition lag causing gameplay drift
- smoke checks failing after redeploy attempt

## Rollback steps
1. Revert to previous stable release artifact.
2. Re-run smoke checks.
3. Re-check `/api/debug/status` metrics and Redis state.
4. Publish incident note with root cause hypothesis.
