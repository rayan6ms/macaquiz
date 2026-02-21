# Phase 0 Report: Canonical Content and Architecture Unification

Date: 2026-02-21

## Scope delivered

- Unified quiz builder and add flows onto canonical content paths:
  - `data/quizzes/*`
  - `public/images/quizzes/*`
- Removed active read/write dependency on legacy content trees from `src/app/api/quiz-builder/route.ts`.
- Standardized builder persistence to `QuizV2` with server-side normalization and validation.
- Added deterministic migration collision handling and explicit migrated/skipped/errors summary in `scripts/migrate-quizzes.mjs`.
- Added CI drift guard for dual trees via `scripts/check-content-drift.mjs` and workflow/package wiring.
- Added regression tests proving builder/runtime source-of-truth consistency.
- Updated docs (`README.md`, `docs/legacy-notes.md`) with canonical rules and migration/check usage.

## Verification

Executed:

- `npm run lint`
- `npm run test`
- `npm run build`
- `npm run check:content-drift`
- `npm run migrate:quizzes -- --dry-run`
- `npm run migrate:quizzes`
- `npm run smoke`

## Residual risks

- Existing legacy trees are still present on disk for migration input; accidental edits there are blocked by `check:content-drift` but still require process discipline.
- Builder UX still submits a legacy-shaped JSON payload which is normalized server-side; long-term, a native `QuizV2` editor surface would reduce transformation complexity.
- Migration currently reports many missing legacy image references (legacy tree points to `/images/games/*` that are not fully present). Canonical gameplay images remain under `/images/quizzes/*`.
