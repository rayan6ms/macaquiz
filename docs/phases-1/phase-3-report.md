# Phase 3 Report: Gameplay Expansion (Spectators, Teams, Room Policies)

Date: 2026-02-21

## Scope delivered

- Added configurable late-join policies:
  - `spectator`
  - `next_question`
  - `blocked`
- Added explicit spectator role with server-enforced permissions.
- Added team mode:
  - host enable/disable
  - team count (2-4)
  - host team assignment
  - aggregated team standings in snapshots/leaderboards/finished payload
- Added room governance:
  - `roomPrivacy`: `public | private | invite_only`
  - invite code checks for invite-only rooms
  - optional host join approval flow with pending request queue and host review action
- Added end-of-match continuity:
  - rematch vote flow from `finished`
  - quick reset action preserving lobby settings

## Key implementation files

- Room model / engine:
  - `src/lib/rooms/types.ts`
  - `src/lib/rooms/serialize.ts`
  - `src/lib/rooms/engine.ts`
  - `src/lib/rooms/config.ts`
- Socket protocol / gateway:
  - `src/lib/realtime/events.ts`
  - `src/pages/api/socket.ts`
- Client integration / UI:
  - `src/lib/socket/useRoomSocket.ts`
  - `src/app/room/[code]/page.tsx`
- Tests and smoke:
  - `tests/unit/engine.test.ts`
  - `tests/integration/socket-flow.test.ts`
  - `scripts/smoke-multiplayer.mjs`

## Behavior matrix

| Scenario | Expected behavior | Delivered |
|---|---|---|
| Late join with `next_question` | Join room now, answer next question only | Yes |
| Late join with `spectator` | Join as spectator; no answer permission | Yes |
| Late join with `blocked` | Join denied with explicit error | Yes |
| Team mode scoring | Individual answers score normally and aggregate to team standings | Yes |
| Invite-only room | Join requires correct `inviteCode` | Yes |
| Host approval enabled | Join becomes pending until host approves/rejects | Yes |
| Finished rematch flow | Connected active players vote; match restarts automatically on consensus | Yes |
| Quick reset | Host returns room to lobby while preserving lobby configuration | Yes |

## Verification

- Passed:
  - `npm run lint`
  - `npm run test`
  - `npm run build`
- Expanded smoke mode coverage:
  - `scripts/smoke-multiplayer.mjs` now exercises invite-only + team assignment + spectator late-join behavior.

## Notes / tradeoffs

- Host approval + spectator late-join can be combined; in current flow, if host approval is enabled, approval is still required before any late join is admitted.
- Team scoring is intentionally aggregate-over-individual-scores for deterministic behavior and simpler auditability.
