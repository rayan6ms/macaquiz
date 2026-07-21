import { describe, expect, it } from "vitest";
import { describeRecoveredRoomState } from "../../src/lib/rooms/recovery";
import type { RoomState } from "../../src/lib/rooms/types";

function buildRoom(): RoomState {
  return {
    code: "ABCD",
    hostId: "player-1",
    capacity: 8,
    createdAt: 1,
    players: [
      {
        id: "player-1",
        nickname: "Player 1",
        avatar: "macaw-red",
        role: "player",
        teamId: null,
        isHost: true,
        connected: true,
        lastSeen: 1,
        joinedAt: 1,
      },
      {
        id: "player-2",
        nickname: "Player 2",
        avatar: "macaw-blue",
        role: "player",
        teamId: null,
        isHost: false,
        connected: true,
        lastSeen: 1,
        joinedAt: 1,
      },
      {
        id: "spectator-1",
        nickname: "Spectator",
        avatar: "macaw-green",
        role: "spectator",
        teamId: null,
        isHost: false,
        connected: true,
        lastSeen: 1,
        joinedAt: 1,
      },
    ],
    game: {
      phase: "lobby",
      phaseChangeId: 1,
      selectedTopicId: null,
      selectedQuestionCount: 10,
      selectedQuizId: null,
      quizId: null,
      currentQuestionIndex: 0,
      questionCount: 3,
      question: null,
      correctOptionId: null,
      answeredBy: [],
      scores: {},
      lastPoints: {},
      phaseEndsAt: null,
      paused: false,
      pauseRemainingMs: null,
      questionDurationSec: 20,
      revealDurationSec: 5,
      leaderboardDurationSec: 5,
      countdownDurationSec: 3,
      lockDurationSec: 2,
      scoringMode: "speed",
      minPlayersToStart: 2,
      lateJoinPolicy: "next_question",
      waitingForNextQuestionBy: [],
      roomPrivacy: "public",
      inviteCode: null,
      hostApprovalRequired: false,
      pendingJoinRequests: [],
      teamModeEnabled: false,
      teamCount: 2,
      teamStandings: [],
      rematchVotes: [],
      rematchVotesRequired: 1,
    },
  };
}

describe("describeRecoveredRoomState", () => {
  it("restores countdown timing context", () => {
    const room = buildRoom();
    room.game.phase = "countdown";

    expect(
      describeRecoveredRoomState({
        room,
        playerId: "player-2",
        timeRemainingMs: 2_100,
      })
    ).toEqual({
      key: "room.notice.recoveredCountdown",
      vars: { seconds: 3 },
    });
  });

  it("restores current question answer window when unanswered", () => {
    const room = buildRoom();
    room.game.phase = "question";

    expect(
      describeRecoveredRoomState({
        room,
        playerId: "player-2",
        timeRemainingMs: 4_100,
      })
    ).toEqual({
      key: "room.notice.recoveredAnswerWindow",
      vars: { seconds: 5 },
    });
  });

  it("restores saved answer context during a live question", () => {
    const room = buildRoom();
    room.game.phase = "question";
    room.game.answeredBy = ["player-2"];

    expect(
      describeRecoveredRoomState({
        room,
        playerId: "player-2",
        timeRemainingMs: 3_500,
      })
    ).toEqual({
      key: "room.notice.recoveredAnswerSaved",
      vars: { seconds: 4 },
    });
  });

  it("prioritizes wait-until-next-question state", () => {
    const room = buildRoom();
    room.game.phase = "question";
    room.game.waitingForNextQuestionBy = ["player-2"];

    expect(
      describeRecoveredRoomState({
        room,
        playerId: "player-2",
        timeRemainingMs: 6_200,
      })
    ).toEqual({
      key: "room.notice.recoveredWaitingNextQuestion",
    });
  });

  it("keeps spectator recovery distinct", () => {
    const room = buildRoom();
    room.game.phase = "question";

    expect(
      describeRecoveredRoomState({
        room,
        playerId: "spectator-1",
        timeRemainingMs: 6_200,
      })
    ).toEqual({
      key: "room.notice.recoveredSpectator",
    });
  });
});
