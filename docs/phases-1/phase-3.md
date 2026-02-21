# Phase 3 Prompt: Gameplay Expansion (Spectators, Teams, Room Policies)

## Prompt
You are implementing Phase 3 for the phases-1 track.

Read first:
- `docs/analysis-1.md`
- `docs/phases-1.md`
- output from `docs/phases-1/phase-2.md`

Primary objective:
- evolve from a basic quiz room into a full party-game ruleset with richer multiplayer modes.

## Scope
Implement all of the following:
1. Spectator mode and configurable late-join policy
2. Team mode gameplay
3. Room privacy and join governance
4. End-of-match continuity (rematch and quick reset)

## Required tasks
1. Spectators and late joins
- Add explicit late-join policy options:
  - `spectator`
  - `next_question`
  - `blocked`
- Add spectator role with dedicated UI behavior and socket permissions.

2. Team mode
- Allow host to enable team mode and assign players to teams.
- Implement team scoring and leaderboard views.
- Define answer policy clearly (individual contributes to team score).

3. Room governance
- Add room privacy controls (public/private/invite-only).
- Add optional host approval flow for joins.
- Ensure policy is server authoritative.

4. Match continuity
- Add rematch vote or host rematch flow from finished phase.
- Add quick reset options preserving lobby settings.

5. Test and protocol updates
- Extend engine and socket integration tests for new modes.
- Update smoke/load scripts to cover at least one expanded mode.

## Constraints
- Maintain deterministic phase/state transitions.
- Keep spectator/team policy enforcement on server side.

## Acceptance criteria
- Host can configure and run spectator and team-enabled matches.
- Privacy/join policies are enforceable and visible in UI.
- End-of-match rematch flow is functional.
- Automated tests cover new ruleset branches.
- `npm run lint`, `npm run test`, and `npm run build` pass.

## Verification commands
- `npm run lint`
- `npm run test`
- `npm run build`
- updated smoke scripts for expanded gameplay

## Deliverables
- Gameplay mode and policy implementation.
- Updated protocol/docs for new room settings.
- Short phase report with behavior matrix.
