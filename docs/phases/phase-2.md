# Phase 2 Prompt: UX and Product Polish

## Prompt
You are implementing **Phase 2 (UX and Product Polish)** for this repository.

Read first:
- `docs/analysis.md`
- `docs/phases.md`
- prior phase docs and outputs

Primary objective:
- make gameplay clearer, more complete, and more usable on real devices.

## Scope
Implement all of the following:
1. Product flow improvements (ready checks / join policy / host migration UX)
2. Language and UI consistency
3. Accessibility upgrades
4. Mobile interaction polish
5. Stronger gameplay feedback states

## Required tasks
1. Product flow behavior
- Implement explicit room readiness rules before start (host-configurable minimum player threshold).
- Add clear late-join behavior:
  - either spectator mode or “join next question” mode (pick one and document).
- Improve host migration UI messaging when host handover occurs.

2. Language consistency
- Normalize copy to a single language choice across:
  - toasts
  - buttons
  - error messages
  - phase labels
- Keep terminology consistent between host and player views.

3. Gameplay feedback clarity
- Improve per-phase user feedback:
  - submitted
  - locked
  - reveal
  - points earned
  - rank change
- Improve reconnect messaging:
  - reconnecting vs restored
  - clear state after recovery

4. Accessibility
- Keyboard navigation for primary controls.
- ARIA and live-region improvements for timer/phase updates.
- Respect reduced motion preferences for confetti/animation-heavy moments.
- Ensure contrast is acceptable for key text and controls.

5. Mobile polish
- Ensure answer buttons and host controls have robust touch targets.
- Prevent accidental duplicate submissions/taps.
- Validate layouts on small widths and common mobile viewport heights.

## Constraints
- Keep server-authoritative correctness from prior phases intact.
- Avoid introducing new protocol complexity unless required for UX clarity.

## Acceptance criteria
- Player can always understand current phase and required action.
- Late joiners see predictable, documented behavior.
- UI copy is consistent and not mixed-language.
- Accessibility improvements are observable in markup and interactions.
- Mobile interaction is smooth and reliable.
- `npm run build` passes.

## Verification commands
- `npm run lint`
- `npm run test`
- `npm run build`

## Deliverables
- UI and flow updates across relevant routes/components.
- Updated docs for join behavior and readiness/start rules.
- Short phase report with before/after UX behavior summary.

