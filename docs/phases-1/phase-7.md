# Phase 7 Prompt: Reliability, SLOs, Release Safety, and Analytics

## Prompt
You are implementing Phase 7 for the phases-1 track.

Read first:
- `docs/analysis-1.md`
- `docs/phases-1.md`
- output from `docs/phases-1/phase-6.md`

Primary objective:
- complete production excellence with measurable reliability targets, safe release mechanics, and product analytics feedback loops.

## Scope
Implement all of the following:
1. SLO definitions, dashboards, and alerting
2. Canary and rollback automation
3. Chaos and resilience testing
4. Product analytics instrumentation

## Required tasks
1. SLO and alert model
- Define service-level objectives for critical gameplay metrics.
- Publish dashboards and alert thresholds tied to SLOs.
- Ensure status endpoints and telemetry expose needed signals.

2. Release safety automation
- Add canary rollout checks with automated promotion/rollback criteria.
- Add pre-deploy and post-deploy gates for websocket health and gameplay correctness.
- Add graceful node drain procedure for websocket deployments.

3. Chaos and resilience
- Add repeatable chaos scenarios (Redis degradation, disconnect storms, network jitter).
- Add soak tests for long-running sessions.
- Ensure incident playbooks map directly to observed telemetry.

4. Product analytics
- Instrument funnel metrics (`create -> join -> start -> complete`).
- Instrument session quality metrics (dropoff by phase, reconnect frequency, answer latency).
- Instrument content performance metrics (completion rates, per-question difficulty indicators).

5. Final ops and docs
- Update runbooks, release checklist, and incident templates with new workflows.
- Document residual risks and capacity caveats.

## Constraints
- Keep analytics privacy-aware and configurable.
- Do not block gameplay on analytics pipeline failures.

## Acceptance criteria
- SLOs are defined, measurable, and alert-backed.
- Canary/rollback procedure is tested and documented.
- Chaos and soak tests are runnable and actionable.
- Product analytics events are available for decision-making.
- `npm run lint`, `npm run test`, and `npm run build` pass.

## Verification commands
- `npm run lint`
- `npm run test`
- `npm run build`
- smoke/load/chaos suites added in this phase
- canary workflow dry-run in staging

## Deliverables
- SLO/alerting/release-safety implementation and docs.
- Chaos/soak test tooling and reports.
- Analytics instrumentation map.
- Final phase report with readiness score and next-step recommendations.
