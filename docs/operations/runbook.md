# Operations Runbook

## Scope
This runbook covers runtime health checks, incident triage, and recovery steps for the production multiplayer stack.

## Required topology
- Node.js runtime with sticky websocket support
- Redis available and configured via `REDIS_URL`
- Horizontal scaling enabled only with Redis store + Socket.IO Redis adapter

## Required secrets
- `ADMIN_SESSION_SECRET` for signed admin session cookies (`/api/admin/session`)
- RBAC machine tokens (recommended):
  - `ADMIN_VIEWER_TOKEN`
  - `ADMIN_EDITOR_TOKEN`
  - `ADMIN_ADMIN_TOKEN`
- Fallback machine tokens:
  - `OPS_ADMIN_TOKEN` (ops read)
  - `QUIZ_BUILDER_ADMIN_TOKEN` (quiz read/mutate)
  - `DEBUG_ADMIN_TOKEN` (broad debug fallback)
- Redis credentials embedded in `REDIS_URL`

## Quiz lifecycle governance
- Governance state is persisted in `data/quizzes.sqlite`:
  - quiz catalog table
  - governance record table
  - immutable governance version table
- Runtime access uses `bun:sqlite` on Bun and `node:sqlite` on Node 24+.
- Lifecycle states:
  - `draft` -> `in_review` -> `published` -> `archived`
  - allowed rollback target: any previous immutable version
- Runtime gameplay APIs only serve quizzes in `published` state.
- Lifecycle actions are executed via `PATCH /api/quiz-builder` and are RBAC-protected:
  - `editor+`: submit review, request changes, publish, comment, flag
  - `admin`: archive, restore draft, rollback, resolve flag

## Health and diagnostics
- Endpoint: `GET /api/debug/status`
- Auth: `Authorization: Bearer <OPS_ADMIN_TOKEN>` or `x-admin-token`
- Returns:
  - active rooms and players
  - reconnect metrics
  - socket event error rates
  - tick lag and phase transition lag
  - backpressure drop metrics (`metrics.backpressure`)
  - product analytics aggregates (`analytics.*`)
  - SLO objective health (`slo.*`)
  - node drain state (`drain.*`)
  - store backend / Redis connection status

Example:
```bash
curl -sS \
  -H "Authorization: Bearer $OPS_ADMIN_TOKEN" \
  https://<host>/api/debug/status
```

Node drain endpoint:
- `GET /api/debug/drain` (read state)
- `PATCH /api/debug/drain` (admin role required, enable/disable drain)

Example:
```bash
curl -sS -X PATCH \
  -H "Authorization: Bearer $ADMIN_ADMIN_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"enabled":true,"reason":"deploy","graceMs":30000}' \
  https://<host>/api/debug/drain
```

## Alerting baseline
Create alerts from logs and `/api/debug/status` polling:
- Redis disconnected (`redis.connected = false`)
- reconnect restore rate drop (window rate below expected baseline)
- elevated socket event error rate (`socketEvents.byEvent[*].errorRateWindow`)
- sustained tick lag or transition lag spikes (`tickLagMs.p95`, `transitionLagMs.p95`)
- sustained backpressure drops (`backpressure.byReasonWindow`)
- abuse/security anomalies:
  - `socket_rate_limited`
  - `abuse_room_join_suspicious`
  - `abuse_room_join_lockout`
  - `admin_quiz_mutation_rejected`

Suggested initial thresholds:
- Redis disconnected for > 60s
- reconnect restore rate < 0.90 for 10 minutes
- any core event error rate > 0.05 for 10 minutes (`room:join`, `game:start`, `answer:submit`)
- tick lag p95 > 1000ms for 5 minutes
- phase transition lag p95 > 500ms for 5 minutes
- backpressure drops window > 200/minute, or `tick_overload_room` growth for 5+ minutes

SLO gate command:
```bash
OPS_ADMIN_TOKEN=<token> npm run slo:check
```

## Incident triage
1. Confirm deployment + build metadata from `/api/debug/status`.
2. Validate Redis connectivity and latency.
3. Inspect structured logs for:
   - `phase_transition`
   - `socket_game_error` / `socket_room_error`
   - `socket_handler_failed`
   - `admin_quiz_mutation_*`
4. Check whether issues are isolated to one room code or global.
5. Run smoke scripts against the target environment.
6. Run load/perf gate against staging-equivalent topology:
   - `SOCKET_URL=<target> LOAD_PROFILE=all LOAD_REPORT_PATH=/tmp/load-report.json npm run load:rooms`
   - `PERF_REPORT_PATH=/tmp/load-report.json npm run perf:gate`
7. Run targeted resilience checks:
   - `OPS_ADMIN_TOKEN=<token> CANARY_BASE_URL=<target> npm run canary:check`
   - `OPS_ADMIN_TOKEN=<token> CHAOS_BASE_URL=<target> npm run chaos:run`

## Recovery actions
- Recycle unhealthy app instances if websocket event loops stall.
- Restore Redis connectivity before scaling app instances.
- Roll back to previous release if error rates stay elevated after config correction.
- For deploy stabilization, enable node drain before terminating old websocket nodes:
  1. `PATCH /api/debug/drain` with `{"enabled": true, ...}`
  2. wait for `drain.activeSockets` to drop to target level
  3. remove node from service and then terminate process
  4. disable drain on remaining nodes if accidentally enabled
- If a bad quiz revision was published:
  1. identify target `quizId` and rollback `versionId` from governance record.
  2. execute `PATCH /api/quiz-builder` with `{ action: \"rollback\", topicId, quizId, versionId }` using admin credentials.
  3. verify `GET /api/quizzes` and `GET /api/quizzes/<id>` reflect restored content.

## Secret rotation
1. Generate new values for `ADMIN_SESSION_SECRET` and any rotated machine tokens.
2. Deploy config to all instances with both old/new machine tokens available during overlap.
3. Validate `/api/admin/session` login and `/api/debug/status` auth with new credentials.
4. Remove old machine tokens and redeploy.
5. Rotate `ADMIN_SESSION_SECRET` last, then force admin re-login by clearing old sessions:
   - wait old `ADMIN_SESSION_TTL_SECONDS` window, or
   - invalidate sessions immediately by changing secret and restarting instances.

## Security incident steps
1. Identify scope:
   - affected room codes, source IPs, actor IDs from structured logs.
2. Contain:
   - rotate impacted admin tokens immediately.
   - rotate `ADMIN_SESSION_SECRET` if session theft is suspected.
3. Mitigate:
   - tighten `ROOM_JOIN_LOCK_*` and `ADMIN_MUTATION_RATE_*` settings temporarily.
   - block abusive IPs at edge/reverse-proxy where available.
4. Verify:
   - confirm lockout/rate-limit logs normalize.
   - run `npm run smoke:socket` and critical admin API checks.
5. Document:
   - timeline, indicators, actions, and residual risk in incident notes.

## Post-incident actions
- Capture impacted room codes and correlation IDs from logs.
- Record timeline, trigger, and mitigation in incident notes.
- Update thresholds or runbook steps if blind spots were discovered.
- Use `docs/operations/incident-template.md` for final incident write-up.

## Resilience drills
- Chaos suite:
  - `OPS_ADMIN_TOKEN=<token> CHAOS_BASE_URL=<target> npm run chaos:run`
- Soak suite:
  - `OPS_ADMIN_TOKEN=<token> SOAK_BASE_URL=<target> SOAK_DURATION_MS=1800000 npm run soak:rooms`
- Recommended cadence:
  - canary gate before each production promotion
  - chaos suite weekly in staging
  - soak suite at least once per release cycle

## Capacity envelope
- Starting envelope per websocket node:
  - up to `16` players per room
  - up to `30` active rooms per node at ~`6` players/room average (`~180` concurrent players)
- Assumptions:
  - Redis store + Socket.IO Redis adapter enabled
  - sticky websocket routing
  - ticker at default `ROOM_TICK_INTERVAL_MS=250`
- Scale-up rule:
  - increase room/player envelope only after `npm run perf:check` passes on production-like hardware.
