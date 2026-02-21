# Phase 4 Prompt: Production Excellence

## Prompt
You are implementing **Phase 4 (Production Excellence)** for this repository.

Read first:
- `docs/analysis.md`
- `docs/phases.md`
- prior phase docs and outputs

Primary objective:
- finalize operational readiness: observability, deployment hardening, release quality gates.

## Scope
Implement all of the following:
1. Observability baseline (logs + metrics surfaces)
2. Alerting/runbook-ready operational docs
3. CI/CD quality gates and release checklist
4. Security/operations hardening completion

## Required tasks
1. Structured logging and operational visibility
- Standardize structured logs for key events:
  - room lifecycle
  - phase transitions
  - reconnects
  - errors
- Include correlation identifiers where possible.
- Add safe redaction policy for sensitive fields.

2. Metrics and health surfaces
- Expand status/diagnostic endpoints or internal collectors for:
  - active rooms/players
  - reconnect rates
  - event error rates
  - tick lag / transition lag
- Ensure access control for debug/ops endpoints.

3. CI/CD hardening
- Enforce pipeline steps:
  - lint
  - tests
  - build
  - smoke checks
- Fail build on quality gate failures.
- Add release checklist doc for deploy, rollback, and post-deploy verification.

4. Security and operational posture
- Finalize secret/env var documentation.
- Add audit trail expectations for admin/content mutations.
- Document recommended production topology:
  - websocket-capable runtime
  - Redis requirement
  - horizontal scaling notes

## Constraints
- Avoid introducing new product features here; focus on production readiness.
- Keep all observability additions lightweight and safe by default.

## Acceptance criteria
- Operational logs are structured and useful for incident investigation.
- CI gates reliably block regressions.
- Deployment/runbook documentation exists and is actionable.
- Debug/admin endpoints are not publicly exposed without controls.
- `npm run build` passes.

## Verification commands
- `npm run lint`
- `npm run test`
- `npm run build`
- run smoke scripts
- validate status/debug endpoint protections

## Deliverables
- Logging/metrics/ops hardening changes.
- CI or workflow config updates.
- Production runbook + release checklist documentation.
- Final phase report with residual risks and next recommendations.

