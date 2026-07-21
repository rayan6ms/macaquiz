import { describe, expect, it } from "vitest";
import {
  hydrateRoom,
  safeJsonParse,
  serializeRoom,
  type InternalRoom,
  type PersistedRoom,
} from "../../src/lib/rooms/serialize";
import { createQuiz } from "../factories/quiz";

function createInternalRoom(): InternalRoom {
  return {
    code: "ABCD",
    hostId: "host-1",
    createdAt: 1_710_000_000_000,
    capacity: 12,
    emptySince: 1_710_000_010_000,
    players: new Map([
      [
        "host-1",
        {
          id: "host-1",
          token: "token-host",
          nickname: "Host",
          avatar: "macaw-red",
          role: "player",
          teamId: "A",
          joinedAt: 100,
          lastSeen: 200,
          connected: true,
          isHost: true,
          eligibleQuestionIndex: 2,
        },
      ],
      [
        "spectator-1",
        {
          id: "spectator-1",
          token: "token-spectator",
          nickname: "Spectator",
          avatar: "macaw-blue",
          role: "spectator",
          teamId: null,
          joinedAt: 101,
          lastSeen: 201,
          connected: false,
          isHost: false,
          eligibleQuestionIndex: 0,
        },
      ],
    ]),
    game: {
      phase: "question",
      phaseChangeId: 7,
      selectedTopicId: null,
      selectedQuestionCount: 10,
      selectedQuizId: "quiz-1",
      quiz: createQuiz({ id: "quiz-1", title: "Room Quiz" }),
      currentQuestionIndex: 1,
      answers: new Map([
        ["host-1", { optionId: "A", answeredAt: 1_710_000_001_000 }],
        ["spectator-1", { optionId: "B", answeredAt: 1_710_000_001_500 }],
      ]),
      scores: new Map([
        ["host-1", 1200],
        ["spectator-1", 800],
      ]),
      questionPlayers: new Set(["host-1", "spectator-1"]),
      scoredQuestionIndex: 1,
      phaseEndsAt: 1_710_000_020_000,
      questionEndsAt: 1_710_000_015_000,
      questionPauseRemainingMs: 4_000,
      phaseStartedAt: 1_710_000_000_500,
      paused: true,
      pauseRemainingMs: 3_500,
      questionDurationSec: 20,
      revealDurationSec: 5,
      leaderboardDurationSec: 8,
      countdownDurationSec: 3,
      lockDurationSec: 2,
      scoringMode: "speed",
      minPlayersToStart: 2,
      lateJoinPolicy: "spectator",
      roomPrivacy: "invite_only",
      inviteCode: "INVITE",
      hostApprovalRequired: true,
      pendingJoinRequests: new Map([
        [
          "pending-1",
          {
            playerId: "pending-1",
            token: "pending-token",
            nickname: "Waiting Player",
            avatar: "macaw-green",
            requestedAt: 1_710_000_002_000,
            requestedRole: "player",
          },
        ],
      ]),
      bannedPlayerIds: new Set(["banned-1"]),
      bannedTokens: new Set(["token-banned-1"]),
      teamModeEnabled: true,
      teamCount: 4,
      lastPoints: new Map([["host-1", 300]]),
      answeredCounts: new Map([["host-1", 5]]),
      correctCounts: new Map([["host-1", 4]]),
      rematchVotes: new Set(["host-1"]),
    },
  };
}

describe("room serialization", () => {
  it("serializes players, answers, scores, timing, and pending state", () => {
    const persisted = serializeRoom(createInternalRoom());

    expect(persisted.players).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: "host-1",
          role: "player",
          teamId: "A",
          isHost: true,
        }),
        expect.objectContaining({
          id: "spectator-1",
          role: "spectator",
          teamId: null,
          isHost: false,
        }),
      ])
    );
    expect(persisted.game.answers).toEqual({
      "host-1": { optionId: "A", answeredAt: 1_710_000_001_000 },
      "spectator-1": { optionId: "B", answeredAt: 1_710_000_001_500 },
    });
    expect(persisted.game.scores).toEqual({
      "host-1": 1200,
      "spectator-1": 800,
    });
    expect(persisted.game.pendingJoinRequests).toEqual({
      "pending-1": expect.objectContaining({
        playerId: "pending-1",
        nickname: "Waiting Player",
      }),
    });
    expect(persisted.game.rematchVotes).toEqual(["host-1"]);
    expect(persisted.game.paused).toBe(true);
    expect(persisted.game.pauseRemainingMs).toBe(3_500);
    expect(persisted.game.phaseEndsAt).toBe(1_710_000_020_000);
    expect(persisted.game.questionEndsAt).toBe(1_710_000_015_000);
  });

  it("hydrates map and set fields, restores defaults, and clamps team count", () => {
    const legacyRoom = {
      ...serializeRoom(createInternalRoom()),
      emptySince: undefined,
      players: [
        {
          id: "host-1",
          token: "token-host",
          nickname: "Host",
          avatar: "macaw-red",
          role: "player",
          teamId: "A",
          joinedAt: 100,
          lastSeen: 200,
          connected: true,
          isHost: true,
        },
      ],
      game: {
        ...serializeRoom(createInternalRoom()).game,
        phaseChangeId: undefined,
        scoredQuestionIndex: undefined,
        paused: undefined,
        pauseRemainingMs: undefined,
        leaderboardDurationSec: undefined,
        countdownDurationSec: undefined,
        lockDurationSec: undefined,
        minPlayersToStart: undefined,
        lateJoinPolicy: undefined,
        roomPrivacy: undefined,
        hostApprovalRequired: undefined,
        pendingJoinRequests: {
          "pending-1": {
            playerId: "pending-1",
            token: "pending-token",
            nickname: "Waiting Player",
            avatar: "macaw-green",
            requestedAt: 1_710_000_002_000,
          },
        },
        teamModeEnabled: undefined,
        teamCount: 1,
        lastPoints: { "host-1": "300" as unknown as number },
        answeredCounts: { "host-1": "5" as unknown as number },
        correctCounts: { "host-1": "4" as unknown as number },
        rematchVotes: undefined,
      },
    } as unknown as PersistedRoom;

    const hydrated = hydrateRoom(legacyRoom);

    expect(hydrated.emptySince).toBeNull();
    expect(hydrated.players).toBeInstanceOf(Map);
    expect(hydrated.players.get("host-1")?.eligibleQuestionIndex).toBe(0);
    expect(hydrated.game.answers).toBeInstanceOf(Map);
    expect(hydrated.game.questionPlayers).toBeInstanceOf(Set);
    expect(hydrated.game.pendingJoinRequests).toBeInstanceOf(Map);
    expect(hydrated.game.pendingJoinRequests.get("pending-1")?.requestedRole).toBe("player");
    expect(hydrated.game.phaseChangeId).toBe(0);
    expect(hydrated.game.paused).toBe(false);
    expect(hydrated.game.leaderboardDurationSec).toBe(5);
    expect(hydrated.game.countdownDurationSec).toBe(3);
    expect(hydrated.game.lockDurationSec).toBe(2);
    expect(hydrated.game.minPlayersToStart).toBe(2);
    expect(hydrated.game.lateJoinPolicy).toBe("next_question");
    expect(hydrated.game.roomPrivacy).toBe("public");
    expect(hydrated.game.hostApprovalRequired).toBe(false);
    expect(hydrated.game.teamModeEnabled).toBe(false);
    expect(hydrated.game.teamCount).toBe(2);
    expect(hydrated.game.lastPoints.get("host-1")).toBe(300);
    expect(hydrated.game.answeredCounts.get("host-1")).toBe(5);
    expect(hydrated.game.correctCounts.get("host-1")).toBe(4);
    expect(Array.from(hydrated.game.rematchVotes)).toEqual([]);
  });

  it("safeJsonParse returns the fallback on invalid input", () => {
    expect(safeJsonParse("{bad json", { ok: false })).toEqual({ ok: false });
    expect(safeJsonParse(null, ["fallback"])).toEqual(["fallback"]);
  });
});
