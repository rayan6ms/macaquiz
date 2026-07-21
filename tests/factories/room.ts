import type { GameState, RoomPlayer, RoomState, TeamStanding } from "../../src/lib/rooms/types";

let playerSequence = 0;

export function createRoomPlayer(overrides?: Partial<RoomPlayer>): RoomPlayer {
  playerSequence += 1;

  return {
    id: `player-${playerSequence}`,
    nickname: `Player ${playerSequence}`,
    avatar: "macaw-red",
    role: "player",
    teamId: null,
    isHost: false,
    connected: true,
    lastSeen: Date.now(),
    joinedAt: Date.now(),
    ...overrides,
  };
}

export function createGameState(overrides?: Partial<GameState>): GameState {
  return {
    phase: "lobby",
    phaseChangeId: 1,
    selectedTopicId: null,
    selectedQuestionCount: 10,
    selectedQuizId: null,
    quizId: null,
    currentQuestionIndex: -1,
    questionCount: 0,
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
    leaderboardDurationSec: 8,
    countdownDurationSec: 3,
    lockDurationSec: 2,
    scoringMode: "speed",
    minPlayersToStart: 2,
    lateJoinPolicy: "spectator",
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
    ...overrides,
  };
}

export function createTeamStanding(
  overrides?: Partial<TeamStanding>
): TeamStanding {
  return {
    teamId: "A",
    teamName: "Team A",
    score: 0,
    memberIds: [],
    ...overrides,
  };
}

export function createRoomState(overrides?: Partial<RoomState>): RoomState {
  const host = createRoomPlayer({ id: "host-1", nickname: "Host", isHost: true });

  return {
    code: "ABCD",
    hostId: host.id,
    players: [host],
    capacity: 12,
    createdAt: Date.now(),
    game: createGameState(),
    ...overrides,
  };
}
