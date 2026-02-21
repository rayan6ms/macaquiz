# Phase 0 Prompt: Safety and Cleanup

## Prompt
You are implementing **Phase 0 (Safety and Cleanup)** for this repository.

Read first:
- `docs/analysis.md`
- `docs/phases.md`

Primary objective:
- remove high-risk exposure and reduce architecture confusion before any feature expansion.

## Scope
Implement all of the following:
1. Secure content/admin mutation APIs
2. Remove or isolate legacy runtime paths that are no longer canonical
3. Rewrite smoke scripts to current socket protocol
4. Replace boilerplate docs with an architecture-oriented README baseline

## Required tasks
1. Secure `/api/quiz-builder`
- Require authentication and authorization for `POST` and `PUT`.
- Use server-side secret or admin token guard (minimum) and fail closed.
- Add request payload hard limits:
  - max JSON size
  - max image size
  - max number of uploaded files
- Add explicit rate limiting for mutation requests (minimal in-app implementation is acceptable in this phase).
- Ensure unauthenticated/unauthorized requests return safe responses.

2. Isolate or remove legacy code paths
- Identify stale modules not used by current route flow (legacy app game model/components/realtime implementation).
- Either:
  - remove dead modules, or
  - move them to a clearly marked `legacy` area and prevent accidental runtime use.
- Ensure no active imports depend on stale architecture.

3. Rewrite smoke scripts to match current protocol
- Update `scripts/smoke-socket.mjs` and `scripts/smoke-multiplayer.mjs` to use current events:
  - `auth:hello`, `room:create`, `room:join`, `quiz:select`, `game:start`, `answer:submit`, `room:snapshot`, etc.
- Ensure scripts fail non-zero on protocol or flow breakage.
- Add clear console output for pass/fail states.

4. Documentation baseline
- Replace generic README content with project-specific setup and architecture summary:
  - local run instructions
  - required env vars
  - canonical module map (which paths are active)
  - how to run smoke checks

## Constraints
- Do not implement Phase 1+ features in this phase.
- Keep behavior changes minimal outside scope.
- Preserve existing working host/player flow.

## Acceptance criteria
- Unauthenticated write attempts to `/api/quiz-builder` are blocked.
- Stale architecture is either removed or clearly isolated from active runtime.
- Smoke scripts run against current socket event model and complete successfully.
- README is no longer default Next.js boilerplate.
- `npm run build` passes.
- `npm run lint` passes (warnings allowed only if pre-existing and documented).

## Verification commands
- `npm run lint`
- `npm run build`
- `node scripts/smoke-socket.mjs`
- `node scripts/smoke-multiplayer.mjs`

## Deliverables
- Code changes for security + cleanup + smoke scripts.
- Updated `README.md`.
- Short phase summary:
  - what changed
  - what was intentionally deferred
  - any residual risks

