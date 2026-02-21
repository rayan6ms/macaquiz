# Phase 2 Prompt: Identity, Profiles, and Match Persistence

## Prompt
You are implementing Phase 2 for the phases-1 track.

Read first:
- `docs/analysis-1.md`
- `docs/phases-1.md`
- output from `docs/phases-1/phase-1.md`

Primary objective:
- add persistent player identity and baseline progression features without breaking existing guest multiplayer flows.

## Scope
Implement all of the following:
1. Identity model and authentication integration
2. Persistent player profiles and preferences
3. Match history and baseline stats persistence
4. Backward-compatible guest flow support

## Required tasks
1. Identity foundation
- Introduce a durable user model and session model.
- Support guest users and authenticated users.
- Provide safe migration path from current token-only local identity.

2. Profiles and preferences
- Add profile fields (display name, avatar choice, language preference at minimum).
- Add profile read/update APIs and UI entry points.
- Enforce ownership/authorization checks.

3. Match history and stats
- Persist completed game summaries per user.
- Track baseline stats (games played, average score, correct answer rate, streak metrics).
- Expose user-facing history/stats views and APIs.

4. Compatibility and migration
- Existing users without accounts can still join and play.
- Add mapping/upgrade path from guest identity to authenticated identity.
- Add tests for mixed guest/auth room scenarios.

## Constraints
- Keep room gameplay stable during identity rollout.
- Do not block anonymous party usage unless explicitly configured.

## Acceptance criteria
- Authenticated users can sign in and retain profile/history across sessions.
- Guests can still play with minimal friction.
- History/stats are persisted and visible.
- Tests cover auth + guest compatibility.
- `npm run lint`, `npm run test`, and `npm run build` pass.

## Verification commands
- `npm run lint`
- `npm run test`
- `npm run build`
- smoke test: guest room flow and authenticated room flow

## Deliverables
- Identity and persistence implementation.
- Migration/backward-compatibility notes.
- Short phase report with model decisions and tradeoffs.
