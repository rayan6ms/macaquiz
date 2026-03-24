# Phase 07 - E2E, Accessibility, and CI Gates

## Goal
Add the final release gates: real-browser regression coverage, accessibility checks, and enforced coverage budgets.

## Scope
- new browser test harness, preferably Playwright
- CI workflow changes
- existing accessibility script integration

## Deliverables
- Add Playwright as a dev dependency and create:
  - browser config
  - local web server boot command
  - stable test data/bootstrap helpers
- Add scripts:
  - `test:e2e`
  - optional `test:e2e:headed`
- Update CI:
  - run unit/component/integration coverage
  - run E2E suite
  - publish coverage artifact
  - fail on threshold regressions

## Required E2E Journeys
- guest multiplayer flow:
  - host creates room
  - player joins
  - quiz starts
  - both answer
  - leaderboard and finished state appear
- reconnect flow:
  - active player refreshes/reconnects and recovers state
- identity flow:
  - register or sign in
  - update profile
  - reload and confirm persisted state
- admin flow:
  - admin logs in
  - creates or updates a draft quiz
  - publishes it
  - gameplay UI can select the published quiz
- redirect flow:
  - legacy room routes land on canonical routes

## Accessibility Gate
- Keep `scripts/a11y-check.mjs`, but make it part of the release path.
- Minimum routes to check:
  - `/`
  - `/join`
  - `/create`
  - `/account`
  - `/profile`
  - `/add`
  - one canonical room route in a deterministic mock state

## Coverage Enforcement
- Start with report-only coverage in Phase 01.
- After Phases 02-06 are complete, enforce thresholds in CI using the targets from `docs/tests/README.md`.
- If one area consistently underperforms, set per-folder thresholds instead of lowering the global bar.

## Exit Criteria
- A production candidate cannot merge without:
  - green unit/component/integration tests
  - green browser tests
  - green accessibility gate
  - green coverage thresholds
