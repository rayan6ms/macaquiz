# Test Expansion Roadmap

## Goal
Turn the test suite into a release gate for the core product, not just a regression net for a few subsystems.

## Current Snapshot
- Date: `2026-03-24`
- Baseline status: `npm test` passes with `64` tests total (`59` unit, `5` integration).
- Current tooling: Vitest only, default `node` environment, `jsdom` used only per-test, no explicit coverage script, no coverage thresholds, no browser E2E suite.
- Already protected well:
  - room engine state transitions and gameplay rules
  - socket integration happy-path and several abuse/edge flows
  - quiz cache, lifecycle, content drift, admin RBAC
  - drain, metrics, analytics, SLO helpers
  - locale persistence/sync helpers
  - dialog focus trap
- Main blind spots:
  - pure helpers and persistence boundaries not exercised directly
  - identity service edge cases and request resolution precedence
  - several API route contracts and negative paths
  - browser socket client, shared providers, and UI primitives
  - player-facing pages and the admin builder UI
  - no browser-level regression suite or enforced coverage budget

## Target End State
- Coverage is collected in CI and enforced.
- Core runtime code has high branch coverage, not just statement coverage.
- Every public route has success and failure-path tests.
- Shared client infrastructure is covered with deterministic component tests.
- Critical user journeys run in a real browser before release.

## Coverage Targets
- `src/lib/rooms`, `src/lib/identity`, `src/lib/quizzes`, `src/lib/security`, `src/pages/api/socket.ts`:
  - target `>= 90%` statements/functions
  - target `>= 80%` branches
- `src/app/api/*`:
  - target `>= 90%` statements/functions
  - target `>= 80%` branches
- shared client code and reusable components:
  - target `>= 85%` statements/functions
  - target `>= 75%` branches
- route/page shells:
  - target `>= 80%` statements/functions
  - target `>= 70%` branches

## Execution Rules
- Implement phases in order.
- Keep the existing suite green while expanding coverage.
- Prefer factories/helpers over large inline fixtures.
- Prefer direct assertions on state, payloads, and DOM behavior; avoid snapshot-heavy tests.
- Test exported route handlers directly for unit contract coverage.
- Use mocked socket/network/storage/browser primitives for unit/component tests; reserve real-server behavior for integration and E2E phases.
- If a phase requires new tooling, land that tooling before adding the dependent tests.

## Phase Index
1. [Phase 01 - Harness and Coverage Baseline](./phase-01-harness-and-coverage.md)
2. [Phase 02 - Core Domain and Persistence](./phase-02-core-domain-and-persistence.md)
3. [Phase 03 - Identity and Route Contracts](./phase-03-identity-and-route-contracts.md)
4. [Phase 04 - Client Infrastructure and Shared Components](./phase-04-client-infrastructure-and-shared-components.md)
5. [Phase 05 - Player Experience and Room UI](./phase-05-player-experience-and-room-ui.md)
6. [Phase 06 - Admin Builder and Governance UI](./phase-06-admin-builder-and-governance-ui.md)
7. [Phase 07 - E2E, Accessibility, and CI Gates](./phase-07-e2e-accessibility-and-ci-gates.md)
