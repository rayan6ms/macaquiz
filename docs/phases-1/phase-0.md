# Phase 0 Prompt: Canonical Content and Architecture Unification

## Prompt
You are implementing Phase 0 for the phases-1 track.

Read first:
- `docs/analysis-1.md`
- `docs/phases-1.md`
- `docs/legacy-notes.md`

Primary objective:
- eliminate content drift and architecture ambiguity by moving all quiz authoring and runtime reads to one canonical source.

## Scope
Implement all of the following:
1. Canonical quiz content contract
2. Legacy content migration and compatibility strategy
3. Builder/API path unification
4. Regression protection and documentation

## Required tasks
1. Canonical contract
- Keep one authoritative quiz tree for gameplay and management.
- Standardize schema and validation around `QuizV2` under canonical paths.
- Remove implicit dual-source behavior from runtime code paths.

2. Migration from legacy tree
- Add a deterministic migration command from:
  - `src/app/lib/data/games/*`
  - `public/images/games/*`
  to canonical:
  - `data/quizzes/*`
  - `public/images/quizzes/*`
- Include id collision handling and dry-run mode.
- Produce migration summary output (migrated/skipped/errors).

3. Unify builder and add flows
- Update `/api/quiz-builder` and `/add` so they read/write canonical content.
- Remove hard dependency on legacy content paths.
- If compatibility shims are needed, isolate and document them as temporary.

4. Guardrails and cleanup
- Add tests ensuring builder and runtime read the same content source.
- Add a startup or CI check that fails on diverged dual trees.
- Update docs with canonical content rules and migration usage.

## Constraints
- Do not expand gameplay features in this phase.
- Keep external API shape stable where practical; if changed, update affected clients/tests.
- Do not silently drop legacy content; migration must be explicit and auditable.

## Acceptance criteria
- A single canonical content source is used by runtime and builder workflows.
- Legacy content can be migrated with deterministic outputs.
- No active gameplay path reads from deprecated content trees.
- Tests cover source-of-truth behavior.
- `npm run lint`, `npm run test`, and `npm run build` pass.

## Verification commands
- `npm run lint`
- `npm run test`
- `npm run build`
- migration command in dry-run and real mode
- `npm run smoke`

## Deliverables
- Unified content architecture code changes.
- Migration script(s) and usage docs.
- Updated docs and short phase report with residual risks.
