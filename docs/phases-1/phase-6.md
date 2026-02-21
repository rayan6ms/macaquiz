# Phase 6 Prompt: UX, Accessibility, Localization, and Onboarding

## Prompt
You are implementing Phase 6 for the phases-1 track.

Read first:
- `docs/analysis-1.md`
- `docs/phases-1.md`
- output from `docs/phases-1/phase-5.md`

Primary objective:
- reach a high-quality user experience bar across first-use onboarding, accessibility, localization, and cross-device polish.

## Scope
Implement all of the following:
1. UX consistency and onboarding
2. Localization framework and language consistency
3. WCAG-focused accessibility compliance work
4. Motion/audio preference controls and mobile quality

## Required tasks
1. Onboarding and UX consistency
- Add first-time host and first-time player onboarding guidance.
- Standardize visual and interaction patterns across landing, lobby, game, and admin surfaces.
- Improve recovery/error empty states for weak network conditions.

2. Localization
- Introduce i18n infrastructure for all user-facing copy.
- Extract hardcoded strings into translation resources.
- Ship at least two language packs (for example `en` and `pt`) with language switch support.

3. Accessibility
- Run a structured WCAG 2.2 AA pass.
- Fix keyboard traps, focus management, contrast issues, and dynamic announcements.
- Add automated accessibility checks in CI for critical routes/components.

4. Motion and audio controls
- Add user controls for motion intensity and gameplay audio/SFX.
- Respect reduced motion and user audio preferences consistently.

5. Mobile quality
- Validate and tune layouts for common mobile sizes.
- Improve touch ergonomics and prevent accidental repeated actions.

## Constraints
- Maintain gameplay correctness and phase clarity.
- Avoid broad visual rewrites that break established interaction patterns.

## Acceptance criteria
- UX flows are clearer for first-time users and degraded-network scenarios.
- Localization covers all core gameplay and lobby surfaces.
- Accessibility regressions are gated by automated checks.
- Motion/audio preferences are user-configurable and respected.
- `npm run lint`, `npm run test`, and `npm run build` pass.

## Verification commands
- `npm run lint`
- `npm run test`
- `npm run build`
- accessibility checks (added in this phase)
- manual cross-device smoke pass

## Deliverables
- UX/localization/accessibility improvements.
- New i18n and preference docs.
- Short phase report with compliance and usability summary.
