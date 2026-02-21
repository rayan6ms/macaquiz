# Phase 1 Prompt: Security Perimeter and Abuse Controls

## Prompt
You are implementing Phase 1 for the phases-1 track.

Read first:
- `docs/analysis-1.md`
- `docs/phases-1.md`
- output from `docs/phases-1/phase-0.md`

Primary objective:
- harden public-facing and admin-facing surfaces with distributed protections suitable for multi-instance deployments.

## Scope
Implement all of the following:
1. Distributed rate limiting and anti-abuse controls
2. Admin auth upgrade to role-based authorization
3. Room-code brute-force protections
4. Security tests and operational documentation

## Required tasks
1. Distributed rate limiting
- Implement Redis-backed rate limiting for critical paths:
  - `room:create`, `room:join`, `answer:submit`, `game:start`, admin mutation routes.
- Apply limits using multiple dimensions where relevant (IP, token, room code, endpoint).
- Return consistent, typed error responses with retry hints.

2. Admin auth and roles
- Replace token-only admin mutation model with role-based authorization.
- Introduce explicit roles at minimum: `viewer`, `editor`, `admin`.
- Add authenticated admin session flow for dashboard/mutation usage.
- Keep machine token fallback only if explicitly documented and scoped.

3. Brute-force and abuse defenses
- Add progressive delay or temporary lockout for repeated invalid room-code joins.
- Add suspicious-event logging for abuse patterns.
- Ensure protections are safe in multi-node setups.

4. Security quality gates
- Add tests for rate-limit behavior, lockout behavior, and role checks.
- Update operations docs with secret rotation and security incident steps.

## Constraints
- Do not ship broad gameplay changes in this phase.
- Avoid security-by-obscurity patterns.
- Preserve player experience for normal traffic while protecting hot paths.

## Acceptance criteria
- Critical endpoints/events are protected by distributed rate limits.
- Admin mutations require role-based authorization.
- Repeated invalid room code attempts are throttled/blocked.
- Security behavior is validated by automated tests.
- `npm run lint`, `npm run test`, and `npm run build` pass.

## Verification commands
- `npm run lint`
- `npm run test`
- `npm run build`
- targeted abuse/rate-limit smoke scenarios

## Deliverables
- Rate-limit and auth hardening implementation.
- Updated security/ops documentation.
- Short phase report with threat coverage and remaining gaps.
