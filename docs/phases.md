# MacaQuiz Implementation Phases

This file defines an execution-ready phase plan from `docs/analysis.md`.

Use the phase prompts in order. Each phase has its own prompt file with:
- exact scope
- implementation tasks
- constraints
- verification commands
- definition of done

## Phase order
1. Phase 0: Safety and cleanup
2. Phase 1: Correctness foundation
3. Phase 2: UX and product polish
4. Phase 3: Performance and scale
5. Phase 4: Production excellence

## Prompt files
- `docs/phases/phase-0.md`
- `docs/phases/phase-1.md`
- `docs/phases/phase-2.md`
- `docs/phases/phase-3.md`
- `docs/phases/phase-4.md`

## Shared references
- `docs/legacy-notes.md` (Phase 0 legacy boundaries and canonical runtime map)

## How to use
1. Open one phase file.
2. Check `docs/legacy-notes.md` before touching architecture-sensitive paths.
3. Copy the prompt block into a new implementation session.
4. Complete all acceptance criteria for that phase.
5. Commit phase changes.
6. Move to the next phase only after passing verification.

## Coverage map (analysis -> phases)
- Security hardening:
  - Phase 0 (lock down admin/content endpoints)
  - Phase 4 (operational security and auditing)
- Legacy cleanup and architecture clarity:
  - Phase 0
- Tests and regression protection:
  - Phase 1 (test stack + core coverage)
  - Phase 4 (pipeline hardening and quality gates)
- Product flow completeness:
  - Phase 2
- UI/UX/accessibility/language consistency:
  - Phase 2
- Performance/media/caching:
  - Phase 3
- Realtime multi-instance hardening:
  - Phase 3
- Observability, SLOs, operations:
  - Phase 4
- Documentation and maintainability:
  - Phase 0 (architecture + README baseline)
  - Phase 4 (runbooks, release checklist, operations docs)

## Phase gates
- Gate A (after Phase 0): no unauthenticated write endpoints, stale smoke scripts replaced.
- Gate B (after Phase 1): deterministic engine tests exist and pass in CI.
- Gate C (after Phase 2): host/player UX flows are consistent and accessible.
- Gate D (after Phase 3): caching + scale behavior validated under concurrent load.
- Gate E (after Phase 4): production readiness checklist complete with monitoring/alerts.
