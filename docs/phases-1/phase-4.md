# Phase 4 Prompt: Quiz Lifecycle, Moderation, and Governance

## Prompt
You are implementing Phase 4 for the phases-1 track.

Read first:
- `docs/analysis-1.md`
- `docs/phases-1.md`
- output from `docs/phases-1/phase-3.md`

Primary objective:
- establish production-grade quiz governance: draft/review/publish lifecycle, versioning, rollback, and moderation workflows.

## Scope
Implement all of the following:
1. Quiz lifecycle states
2. Versioning and rollback
3. Moderation and review workflow
4. Auditability and policy enforcement

## Required tasks
1. Lifecycle states
- Introduce quiz states at minimum:
  - `draft`
  - `in_review`
  - `published`
  - `archived`
- Enforce state transitions with role checks.
- Ensure gameplay APIs only serve published content by default.

2. Versioning and rollback
- Persist immutable quiz versions with metadata.
- Add rollback operation to promote a previous version.
- Track who changed what and when.

3. Moderation/review
- Add review queue for editor/admin approval.
- Add validation + review comments model.
- Add basic flagging workflow for problematic content.

4. Governance UX and APIs
- Update builder/admin interfaces for lifecycle operations.
- Add APIs for list/filter by state, review actions, publish, archive, rollback.

5. Tests and docs
- Add tests for state transitions, permission checks, and publish-only runtime behavior.
- Document lifecycle and operational process.

## Constraints
- Preserve existing quiz runtime behavior for published quizzes.
- Do not allow unpublished content to leak to normal players.

## Acceptance criteria
- Quiz content is lifecycle-managed and versioned.
- Published-only serving is enforced in gameplay flows.
- Moderation/review operations are role-protected and auditable.
- Tests cover lifecycle transitions and rollback paths.
- `npm run lint`, `npm run test`, and `npm run build` pass.

## Verification commands
- `npm run lint`
- `npm run test`
- `npm run build`
- lifecycle smoke test across draft->review->publish->rollback

## Deliverables
- Lifecycle/versioning/moderation implementation.
- Updated builder/admin docs and runbook notes.
- Short phase report with governance guarantees.
