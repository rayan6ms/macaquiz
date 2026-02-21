# MacaQuiz Implementation Phases 1

This file defines the new execution plan derived from `docs/analysis-1.md`.

Use these phase prompts in order. Each phase file contains:
- exact scope
- required implementation tasks
- constraints
- acceptance criteria
- verification commands
- deliverables

## Phase order
1. Phase 0: Canonical Content and Architecture Unification
2. Phase 1: Security Perimeter and Abuse Controls
3. Phase 2: Identity, Profiles, and Match Persistence
4. Phase 3: Gameplay Expansion (Spectators, Teams, Room Policies)
5. Phase 4: Quiz Lifecycle, Moderation, and Governance
6. Phase 5: Realtime Performance and High-Scale Hardening
7. Phase 6: UX, Accessibility, Localization, and Onboarding
8. Phase 7: Reliability, SLOs, Release Safety, and Analytics

## Prompt files
- `docs/phases-1/phase-0.md`
- `docs/phases-1/phase-1.md`
- `docs/phases-1/phase-2.md`
- `docs/phases-1/phase-3.md`
- `docs/phases-1/phase-4.md`
- `docs/phases-1/phase-5.md`
- `docs/phases-1/phase-6.md`
- `docs/phases-1/phase-7.md`

## Shared references
- `docs/analysis-1.md`
- `docs/legacy-notes.md`
- existing baseline docs in `docs/phases/*` and `docs/operations/*`

## How to use
1. Open one phase prompt file.
2. Read `docs/analysis-1.md` and the previous phase output before editing code.
3. Execute only that phase scope.
4. Run the listed verification commands.
5. Produce a short phase report in `docs/phases-1/phase-X-report.md`.
6. Move to the next phase only after the current phase is fully green.

## Coverage map (analysis-1 -> phases-1)
- Content split and architecture drift:
  - Phase 0
- Security, abuse prevention, and admin auth hardening:
  - Phase 1
- Accounts, profiles, progression foundation:
  - Phase 2
- Product feature depth (spectator/team/rematch/privacy policies):
  - Phase 3
- Quiz workflow, versioning, moderation, and governance:
  - Phase 4
- Scale bottlenecks and realtime hot-path efficiency:
  - Phase 5
- UI/UX quality, accessibility compliance, and localization:
  - Phase 6
- Chaos readiness, SLOs, canary safety, and analytics loop:
  - Phase 7

## Phase gates
- Gate A (after Phase 0): one canonical quiz content source for runtime and builder.
- Gate B (after Phase 1): distributed rate limits and role-based admin auth are enforced.
- Gate C (after Phase 2): identity and persistent player history are functional.
- Gate D (after Phase 3): full multiplayer party features are available and tested.
- Gate E (after Phase 4): quiz content lifecycle is governed with versioning and rollback.
- Gate F (after Phase 5): realtime performance budgets and scale behavior are validated.
- Gate G (after Phase 6): UX/a11y/localization quality bars are met.
- Gate H (after Phase 7): release/operations are SLO-driven with safe rollout and analytics.
