# Incident Template

## Header
- Incident ID:
- Start time (UTC):
- End time (UTC):
- Severity:
- Owner:
- Status page impact:

## Impact summary
- User-facing symptoms:
- Affected regions/nodes:
- Affected room codes:
- Estimated impacted sessions:

## Detection
- Detection source (alert/manual):
- Triggering signal(s):
  - SLO objective(s):
  - key metrics (`/api/debug/status`):
  - log events:

## Timeline
- `HH:MM` event:
- `HH:MM` action:
- `HH:MM` mitigation:

## Mitigation and recovery
- Immediate containment actions:
- Rollback/canary decision:
- Drain actions (`/api/debug/drain`):
- Verification checks:
  - `npm run smoke:socket`
  - `npm run smoke:multiplayer`
  - `npm run slo:check`

## Root cause
- Primary cause:
- Contributing factors:
- Why safeguards did/did not catch it:

## Follow-up actions
- [ ] Code fix:
- [ ] Alert/runbook update:
- [ ] Test/chaos scenario addition:
- [ ] Capacity/SLO adjustment:
- Owner and due date for each:

## Residual risk
- Open risks after mitigation:
- Next checkpoint date:
