import type { QuizV2 } from "../quizzes/types";
import { DEFAULT_AVATAR } from "../identity/avatars";
import type {
  LateJoinPolicy,
  PlayerRole,
  RoomPrivacy,
  RoomState,
  ScoringMode,
  TeamId,
} from "./types";

export type AnswerEntry = {
  optionId: string;
  answeredAt: number;
};

export type InternalPlayer = {
  id: string;
  token: string;
  nickname: string;
  avatar: string;
  role: PlayerRole;
  teamId: TeamId | null;
  joinedAt: number;
  lastSeen: number;
  connected: boolean;
  isHost: boolean;
  eligibleQuestionIndex: number;
};

export type PendingJoinRequestInternal = {
  playerId: string;
  token: string;
  nickname: string;
  avatar: string;
  requestedAt: number;
  requestedRole: PlayerRole;
};

export type InternalGame = {
  phase: RoomState["game"]["phase"];
  phaseChangeId: number;
  selectedTopicId: string | null;
  selectedQuestionCount: number;
  selectedQuizId: string | null;
  quiz: QuizV2 | null;
  currentQuestionIndex: number;
  answers: Map<string, AnswerEntry>;
  scores: Map<string, number>;
  questionPlayers: Set<string>;
  scoredQuestionIndex: number | null;
  phaseEndsAt: number | null;
  questionEndsAt: number | null;
  questionPauseRemainingMs: number | null;
  phaseStartedAt: number | null;
  paused: boolean;
  pauseRemainingMs: number | null;
  questionDurationSec: number;
  revealDurationSec: number;
  leaderboardDurationSec: number;
  countdownDurationSec: number;
  lockDurationSec: number;
  scoringMode: ScoringMode;
  minPlayersToStart: number;
  lateJoinPolicy: LateJoinPolicy;
  roomPrivacy: RoomPrivacy;
  inviteCode: string | null;
  hostApprovalRequired: boolean;
  pendingJoinRequests: Map<string, PendingJoinRequestInternal>;
  bannedPlayerIds: Set<string>;
  bannedTokens: Set<string>;
  teamModeEnabled: boolean;
  teamCount: number;
  lastPoints: Map<string, number>;
  answeredCounts: Map<string, number>;
  correctCounts: Map<string, number>;
  rematchVotes: Set<string>;
};

export type InternalRoom = {
  code: string;
  hostId: string;
  players: Map<string, InternalPlayer>;
  createdAt: number;
  capacity: number;
  game: InternalGame;
  emptySince: number | null;
};

export type PersistedGame = {
  phase: RoomState["game"]["phase"];
  phaseChangeId: number;
  selectedTopicId?: string | null;
  selectedQuestionCount?: number;
  selectedQuizId: string | null;
  quiz: QuizV2 | null;
  currentQuestionIndex: number;
  answers: Record<string, AnswerEntry>;
  scores: Record<string, number>;
  questionPlayers: string[];
  scoredQuestionIndex: number | null;
  phaseEndsAt: number | null;
  questionEndsAt: number | null;
  questionPauseRemainingMs: number | null;
  phaseStartedAt: number | null;
  paused: boolean;
  pauseRemainingMs: number | null;
  questionDurationSec: number;
  revealDurationSec: number;
  leaderboardDurationSec: number;
  countdownDurationSec: number;
  lockDurationSec: number;
  scoringMode: ScoringMode;
  minPlayersToStart: number;
  lateJoinPolicy: LateJoinPolicy;
  roomPrivacy: RoomPrivacy;
  inviteCode: string | null;
  hostApprovalRequired: boolean;
  pendingJoinRequests: Record<string, PendingJoinRequestInternal>;
  bannedPlayerIds: string[];
  bannedTokens: string[];
  teamModeEnabled: boolean;
  teamCount: number;
  lastPoints: Record<string, number>;
  answeredCounts: Record<string, number>;
  correctCounts: Record<string, number>;
  rematchVotes: string[];
};

export type PersistedPlayer = {
  id: string;
  token: string;
  nickname: string;
  avatar: string;
  role: PlayerRole;
  teamId: TeamId | null;
  joinedAt: number;
  lastSeen: number;
  connected: boolean;
  isHost: boolean;
  eligibleQuestionIndex: number;
};

export type PersistedRoom = {
  code: string;
  hostId: string;
  players: PersistedPlayer[];
  createdAt: number;
  capacity: number;
  game: PersistedGame;
  emptySince: number | null;
};

export function safeJsonParse<T>(raw: string | null, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export function serializeRoom(room: InternalRoom): PersistedRoom {
  return {
    code: room.code,
    hostId: room.hostId,
    createdAt: room.createdAt,
    capacity: room.capacity,
    emptySince: room.emptySince,
    players: Array.from(room.players.values()).map((player) => ({
      id: player.id,
      token: player.token,
      nickname: player.nickname,
      avatar: player.avatar,
      role: player.role,
      teamId: player.teamId,
      joinedAt: player.joinedAt,
      lastSeen: player.lastSeen,
      connected: player.connected,
      isHost: player.isHost,
      eligibleQuestionIndex: player.eligibleQuestionIndex,
    })),
    game: {
      phase: room.game.phase,
      phaseChangeId: room.game.phaseChangeId,
      selectedTopicId: room.game.selectedTopicId,
      selectedQuestionCount: room.game.selectedQuestionCount,
      selectedQuizId: room.game.selectedQuizId,
      quiz: room.game.quiz,
      currentQuestionIndex: room.game.currentQuestionIndex,
      answers: Object.fromEntries(room.game.answers.entries()),
      scores: Object.fromEntries(room.game.scores.entries()),
      questionPlayers: Array.from(room.game.questionPlayers.values()),
      scoredQuestionIndex: room.game.scoredQuestionIndex,
      phaseEndsAt: room.game.phaseEndsAt,
      questionEndsAt: room.game.questionEndsAt,
      questionPauseRemainingMs: room.game.questionPauseRemainingMs,
      phaseStartedAt: room.game.phaseStartedAt,
      paused: room.game.paused,
      pauseRemainingMs: room.game.pauseRemainingMs,
      questionDurationSec: room.game.questionDurationSec,
      revealDurationSec: room.game.revealDurationSec,
      leaderboardDurationSec: room.game.leaderboardDurationSec,
      countdownDurationSec: room.game.countdownDurationSec,
      lockDurationSec: room.game.lockDurationSec,
      scoringMode: room.game.scoringMode,
      minPlayersToStart: room.game.minPlayersToStart,
      lateJoinPolicy: room.game.lateJoinPolicy,
      roomPrivacy: room.game.roomPrivacy,
      inviteCode: room.game.inviteCode,
      hostApprovalRequired: room.game.hostApprovalRequired,
      pendingJoinRequests: Object.fromEntries(room.game.pendingJoinRequests.entries()),
      bannedPlayerIds: Array.from(room.game.bannedPlayerIds.values()),
      bannedTokens: Array.from(room.game.bannedTokens.values()),
      teamModeEnabled: room.game.teamModeEnabled,
      teamCount: room.game.teamCount,
      lastPoints: Object.fromEntries(room.game.lastPoints.entries()),
      answeredCounts: Object.fromEntries(room.game.answeredCounts.entries()),
      correctCounts: Object.fromEntries(room.game.correctCounts.entries()),
      rematchVotes: Array.from(room.game.rematchVotes.values()),
    },
  };
}

export function hydrateRoom(data: PersistedRoom): InternalRoom {
  const players = new Map<string, InternalPlayer>();
  for (const player of data.players) {
    players.set(player.id, {
      id: player.id,
      token: player.token,
      nickname: player.nickname,
      avatar: player.avatar ?? DEFAULT_AVATAR,
      role: player.role ?? "player",
      teamId: player.teamId ?? null,
      joinedAt: player.joinedAt,
      lastSeen: player.lastSeen,
      connected: player.connected,
      isHost: player.isHost,
      eligibleQuestionIndex: player.eligibleQuestionIndex ?? 0,
    });
  }

  return {
    code: data.code,
    hostId: data.hostId,
    createdAt: data.createdAt,
    capacity: data.capacity,
    emptySince: data.emptySince ?? null,
    players,
    game: {
      phase: data.game.phase,
      phaseChangeId: data.game.phaseChangeId ?? 0,
      selectedTopicId: data.game.selectedTopicId ?? null,
      selectedQuestionCount: data.game.selectedQuestionCount ?? 10,
      selectedQuizId: data.game.selectedQuizId,
      quiz: data.game.quiz,
      currentQuestionIndex: data.game.currentQuestionIndex,
      answers: new Map(Object.entries(data.game.answers ?? {})) as Map<string, AnswerEntry>,
      scores: new Map(
        Object.entries(data.game.scores ?? {}).map(([id, score]) => [id, Number(score)])
      ),
      questionPlayers: new Set(data.game.questionPlayers ?? []),
      scoredQuestionIndex: data.game.scoredQuestionIndex ?? null,
      phaseEndsAt: data.game.phaseEndsAt ?? null,
      questionEndsAt: data.game.questionEndsAt ?? null,
      questionPauseRemainingMs: data.game.questionPauseRemainingMs ?? null,
      phaseStartedAt: data.game.phaseStartedAt ?? null,
      paused: data.game.paused ?? false,
      pauseRemainingMs: data.game.pauseRemainingMs ?? null,
      questionDurationSec: data.game.questionDurationSec,
      revealDurationSec: data.game.revealDurationSec,
      leaderboardDurationSec: data.game.leaderboardDurationSec ?? 5,
      countdownDurationSec: data.game.countdownDurationSec ?? 3,
      lockDurationSec: data.game.lockDurationSec ?? 2,
      scoringMode: data.game.scoringMode,
      minPlayersToStart: data.game.minPlayersToStart ?? 2,
      lateJoinPolicy: data.game.lateJoinPolicy ?? "next_question",
      roomPrivacy: data.game.roomPrivacy ?? "public",
      inviteCode: data.game.inviteCode ?? null,
      hostApprovalRequired: data.game.hostApprovalRequired ?? false,
      pendingJoinRequests: new Map(
        Object.entries(data.game.pendingJoinRequests ?? {}).map(([id, request]) => [
          id,
          {
            playerId: request.playerId,
            token: request.token,
            nickname: request.nickname,
            avatar: request.avatar ?? DEFAULT_AVATAR,
            requestedAt: request.requestedAt,
            requestedRole: request.requestedRole ?? "player",
          },
        ])
      ),
      bannedPlayerIds: new Set(data.game.bannedPlayerIds ?? []),
      bannedTokens: new Set(data.game.bannedTokens ?? []),
      teamModeEnabled: data.game.teamModeEnabled ?? false,
      teamCount: Math.min(4, Math.max(2, data.game.teamCount ?? 2)),
      lastPoints: new Map(
        Object.entries(data.game.lastPoints ?? {}).map(([id, score]) => [id, Number(score)])
      ),
      answeredCounts: new Map(
        Object.entries(data.game.answeredCounts ?? {}).map(([id, count]) => [id, Number(count)])
      ),
      correctCounts: new Map(
        Object.entries(data.game.correctCounts ?? {}).map(([id, count]) => [id, Number(count)])
      ),
      rematchVotes: new Set(data.game.rematchVotes ?? []),
    },
  };
}
