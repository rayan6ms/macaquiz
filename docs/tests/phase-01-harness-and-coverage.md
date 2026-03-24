# Phase 01 - Harness and Coverage Baseline

## Goal
Make test expansion cheap and repeatable by fixing the tooling gap first.

## Scope
- `package.json`
- `vitest.config.ts`
- `tests/setup.ts`
- new shared helpers under `tests/helpers/*` and `tests/factories/*`
- first pure-function tests for low-risk helpers

## Deliverables
- Add coverage tooling:
  - `@vitest/coverage-v8`
- Add DOM/component tooling:
  - `@testing-library/react`
  - `@testing-library/user-event`
  - `@testing-library/jest-dom`
- Add scripts:
  - `test:coverage`
  - optional `test:watch`
  - optional `test:component` if component tests get their own include pattern
- Extend `vitest.config.ts`:
  - coverage include/exclude rules
  - coverage reporters for local and CI use
  - optional project split for `node` and `jsdom` tests if that keeps setup cleaner
- Extend `tests/setup.ts`:
  - DOM matchers
  - cleanup hooks
  - `fetch` mock/reset strategy
  - stable `matchMedia`, `ResizeObserver`, `IntersectionObserver`, `scrollTo`, `URL.createObjectURL`, and audio stubs
- Create reusable helpers:
  - render helper with providers
  - localStorage/sessionStorage reset helper
  - Next navigation mocks
  - socket mock harness
  - quiz/room/identity factories

## Initial Tests To Add
- `tests/unit/slug.test.ts`
  - target: `src/app/lib/slug.ts`
- `tests/unit/quiz-validate.test.ts`
  - target: `src/lib/quizzes/validate.ts`

## Required Assertions
- `slugify` removes accents, trims separators, lowercases, and collapses repeated punctuation.
- `isSlug` accepts canonical slugs and rejects empty, uppercase, underscored, and leading/trailing dash values.
- `validateQuiz` rejects:
  - missing quiz id/title
  - wrong version
  - duplicate question ids
  - empty options
  - duplicate option ids
  - invalid `correctOptionId`
  - image paths outside `/images/quizzes/`
- `validateQuiz` accepts a minimal valid `QuizV2`.

## Exit Criteria
- `npm run test` stays green.
- `npm run test:coverage` runs successfully.
- The repo has one shared path for browser mocks instead of per-test ad hoc setup.
- An agent can add jsdom/component tests in later phases without first changing tooling.
