import { randomUUID } from "crypto";
import type { QuizV2 } from "../quizzes/types";
import type {
  LateJoinPolicy,
  PlayerRole,
  RoomAck,
  RoomCode,
  RoomError,
  RoomPlayer,
  RoomPrivacy,
  RoomState,
  ScoringMode,
  TeamId,
} from "./types";
import {
  ALL_ANSWERED_GRACE_MS,
  DEFAULT_COUNTDOWN_DURATION_SEC,
  DEFAULT_LEADERBOARD_DURATION_SEC,
  DEFAULT_LOCK_DURATION_SEC,
  DEFAULT_MIN_PLAYERS_TO_START,
  DEFAULT_QUESTION_DURATION_SEC,
  DEFAULT_REVEAL_DURATION_SEC,
  DEFAULT_SCORING_MODE,
  DISCONNECT_GRACE_MS,
  EMPTY_ROOM_TTL_MS,
  ROOM_CAPACITY,
  ROOM_CHARS,
  ROOM_CODE_LENGTH,
  ROOM_TTL_SECONDS,
  TOKEN_TTL_SECONDS,
} from "./config";
import { roomStore } from "./store";
import {
  hydrateRoom,
  serializeRoom,
  type InternalGame,
  type InternalPlayer,
  type InternalRoom,
} from "./serialize";
import { opsLogger } from "../ops/logger";
import { recordPhaseTransitionLag } from "../ops/metrics";
import { ensurePlayerIdentity, recordCompletedMatches, syncPlayerDisplayName } from "../identity/service";
import type { CompletedMatchInput } from "../identity/types";
import {
  recordAnalyticsAnswerLatency,
  recordAnalyticsGameAbandoned,
  recordAnalyticsGameCompleted,
  recordAnalyticsGameStarted,
  recordAnalyticsPhaseTransition,
  recordAnalyticsQuestionOutcome,
  recordAnalyticsRoomCreated,
  recordAnalyticsRoomJoined,
} from "../ops/analytics";

const DEFAULT_LATE_JOIN_POLICY: LateJoinPolicy = "next_question";
const DEFAULT_ROOM_PRIVACY: RoomPrivacy = "public";
const TEAM_IDS: TeamId[] = ["A", "B", "C", "D"];

function logEvent(room: InternalRoom, event: string, extra?: Record<string, unknown>) {
  opsLogger.info(event, {
    scope: "room",
    room: room.code,
    phase: room.game.phase,
    phaseChangeId: room.game.phaseChangeId,
    correlationId: `${room.code}:${room.game.phaseChangeId}`,
    ...extra,
  });
}

function logEngineError(event: string, err: unknown, context?: Record<string, unknown>) {
  opsLogger.error(event, {
    scope: "room",
    error: err,
    ...context,
  });
}

function normalizeCode(code: string) {
  return code.replace(/\s+/g, "").toUpperCase();
}

function generateCode() {
  let code = "";
  for (let i = 0; i < ROOM_CODE_LENGTH; i += 1) {
    code += ROOM_CHARS[Math.floor(Math.random() * ROOM_CHARS.length)];
  }
  return code;
}

async function uniqueCode() {
  for (let i = 0; i < 10_000; i += 1) {
    const code = generateCode();
    const existing = await roomStore.getRoom(code);
    if (!existing) return code;
  }
  throw new Error("Failed to generate unique room code");
}

function error(code: RoomError["code"], message: string, details?: string): RoomError {
  return { code, message, details };
}

async function ensureSession(token: string) {
  const existing = await roomStore.getPlayerByToken(token);
  if (existing) {
    await roomStore.setPlayerTokenIndex(token, existing, TOKEN_TTL_SECONDS);
    await ensurePlayerIdentity(existing.playerId);
    return existing;
  }
  const session = { playerId: randomUUID(), code: null as RoomCode | null };
  await roomStore.setPlayerTokenIndex(token, session, TOKEN_TTL_SECONDS);
  await ensurePlayerIdentity(session.playerId);
  return session;
}

function ensureNickname(room: InternalRoom, desired: string, playerId?: string) {
  const base = desired.trim() || "Player";
  const existing = new Set(
    Array.from(room.players.values())
      .filter((p) => p.id !== playerId)
      .map((p) => p.nickname.toLowerCase())
  );
  if (!existing.has(base.toLowerCase())) return base;

  let n = 2;
  while (existing.has(`${base} (${n})`.toLowerCase())) {
    n += 1;
  }
  return `${base} (${n})`;
}

function connectedPlayersCount(room: InternalRoom) {
  return Array.from(room.players.values()).filter((player) => player.connected).length;
}

function isActivePlayer(player: InternalPlayer) {
  return player.role === "player";
}

function connectedActivePlayers(room: InternalRoom) {
  return Array.from(room.players.values()).filter((player) => player.connected && isActivePlayer(player));
}

function rematchVoteRequirement(room: InternalRoom) {
  const eligible = connectedActivePlayers(room).length;
  return Math.max(1, eligible);
}

function teamName(teamId: TeamId) {
  return `Team ${teamId}`;
}

function teamStandings(room: InternalRoom) {
  if (!room.game.teamModeEnabled) return [];

  const byTeam = new Map<TeamId, { score: number; memberIds: string[] }>();
  for (const player of room.players.values()) {
    if (!isActivePlayer(player) || !player.teamId) continue;
    const current = byTeam.get(player.teamId) ?? { score: 0, memberIds: [] };
    current.score += room.game.scores.get(player.id) ?? 0;
    current.memberIds.push(player.id);
    byTeam.set(player.teamId, current);
  }

  return Array.from(byTeam.entries())
    .map(([teamId, value]) => ({
      teamId,
      teamName: teamName(teamId),
      score: value.score,
      memberIds: value.memberIds,
    }))
    .sort((a, b) => b.score - a.score);
}

function randomInviteCode() {
  return Math.random().toString(36).slice(2, 8).toUpperCase();
}

function requestedRole(asSpectator?: boolean): PlayerRole {
  return asSpectator ? "spectator" : "player";
}

function resolveJoinRole(room: InternalRoom, role: PlayerRole) {
  if (room.game.phase === "lobby") return role;
  if (role === "spectator") return "spectator" as const;
  if (room.game.lateJoinPolicy === "spectator") return "spectator" as const;
  if (room.game.lateJoinPolicy === "blocked") return null;
  return "player" as const;
}

function nextEligibleQuestionIndex(game: InternalGame) {
  if (game.phase === "lobby") return 0;
  if (game.phase === "finished") return Number.MAX_SAFE_INTEGER;
  return game.currentQuestionIndex + 1;
}

function waitingForNextQuestionPlayerIds(room: InternalRoom) {
  if (room.game.phase === "lobby" || room.game.phase === "finished") return [];
  return Array.from(room.players.values())
    .filter(
      (player) =>
        player.connected &&
        isActivePlayer(player) &&
        player.eligibleQuestionIndex > room.game.currentQuestionIndex
    )
    .map((player) => player.id);
}

function isBannedFromRoom(room: InternalRoom, playerId: string, token: string) {
  return room.game.bannedPlayerIds.has(playerId) || room.game.bannedTokens.has(token);
}

function createGameState(): InternalGame {
  return {
    phase: "lobby",
    phaseChangeId: 0,
    selectedTopicId: null,
    selectedQuestionCount: 10,
    selectedQuizId: null,
    quiz: null,
    currentQuestionIndex: 0,
    answers: new Map(),
    scores: new Map(),
    questionPlayers: new Set(),
    scoredQuestionIndex: null,
    phaseEndsAt: null,
    questionEndsAt: null,
    questionPauseRemainingMs: null,
    phaseStartedAt: null,
    paused: false,
    pauseRemainingMs: null,
    questionDurationSec: DEFAULT_QUESTION_DURATION_SEC,
    revealDurationSec: DEFAULT_REVEAL_DURATION_SEC,
    leaderboardDurationSec: DEFAULT_LEADERBOARD_DURATION_SEC,
    countdownDurationSec: DEFAULT_COUNTDOWN_DURATION_SEC,
    lockDurationSec: DEFAULT_LOCK_DURATION_SEC,
    scoringMode: DEFAULT_SCORING_MODE,
    minPlayersToStart: DEFAULT_MIN_PLAYERS_TO_START,
    lateJoinPolicy: DEFAULT_LATE_JOIN_POLICY,
    roomPrivacy: DEFAULT_ROOM_PRIVACY,
    inviteCode: null,
    hostApprovalRequired: false,
    pendingJoinRequests: new Map(),
    bannedPlayerIds: new Set(),
    bannedTokens: new Set(),
    teamModeEnabled: false,
    teamCount: 2,
    lastPoints: new Map(),
    answeredCounts: new Map(),
    correctCounts: new Map(),
    rematchVotes: new Set(),
  };
}

function normalizeTeamCount(value: number) {
  return Math.max(2, Math.min(4, Math.floor(value)));
}

function resetPerMatchState(room: InternalRoom) {
  room.game.currentQuestionIndex = 0;
  room.game.answers = new Map();
  room.game.scores = new Map();
  room.game.lastPoints = new Map();
  room.game.questionPlayers = new Set();
  room.game.scoredQuestionIndex = null;
  room.game.questionEndsAt = null;
  room.game.questionPauseRemainingMs = null;
  room.game.answeredCounts = new Map();
  room.game.correctCounts = new Map();
  room.game.rematchVotes = new Set();

  for (const player of room.players.values()) {
    player.eligibleQuestionIndex = isActivePlayer(player) ? 0 : Number.MAX_SAFE_INTEGER;
    if (!isActivePlayer(player)) continue;
    room.game.scores.set(player.id, 0);
    room.game.answeredCounts.set(player.id, 0);
    room.game.correctCounts.set(player.id, 0);
  }
}

function autoAssignTeams(room: InternalRoom) {
  if (!room.game.teamModeEnabled) {
    for (const player of room.players.values()) {
      player.teamId = null;
    }
    return;
  }

  const allowedTeams = TEAM_IDS.slice(0, normalizeTeamCount(room.game.teamCount));
  const activePlayers = Array.from(room.players.values()).filter((player) => isActivePlayer(player));
  const counts = new Map<TeamId, number>(allowedTeams.map((teamId) => [teamId, 0]));

  for (const player of activePlayers) {
    if (player.teamId && allowedTeams.includes(player.teamId)) {
      counts.set(player.teamId, (counts.get(player.teamId) ?? 0) + 1);
      continue;
    }
    player.teamId = null;
  }

  for (const player of activePlayers) {
    if (player.teamId) continue;
    const nextTeam = allowedTeams
      .map((teamId) => ({ teamId, count: counts.get(teamId) ?? 0 }))
      .sort((a, b) => a.count - b.count)[0]?.teamId;
    if (!nextTeam) continue;
    player.teamId = nextTeam;
    counts.set(nextTeam, (counts.get(nextTeam) ?? 0) + 1);
  }
}

function setPhase(
  room: InternalRoom,
  phase: InternalGame["phase"],
  now: number,
  durationMs?: number | null,
  reason?: string
) {
  const game = room.game;
  const previousPhase = game.phase;
  const previousEndsAt = game.phaseEndsAt;

  game.phase = phase;
  game.phaseStartedAt = now;
  game.phaseEndsAt = durationMs ? now + durationMs : null;
  game.questionPauseRemainingMs = null;
  game.paused = false;
  game.pauseRemainingMs = null;
  game.phaseChangeId += 1;

  if (previousPhase !== phase) {
    const transitionLagMs = previousEndsAt ? Math.max(0, now - previousEndsAt) : 0;
    recordPhaseTransitionLag(previousPhase, phase, transitionLagMs, now);
    recordAnalyticsPhaseTransition(room.code, phase, now);
    logEvent(room, "phase_transition", {
      fromPhase: previousPhase,
      toPhase: phase,
      reason: reason ?? "unspecified",
      transitionLagMs,
      durationMs: durationMs ?? null,
    });
  }
}

function snapshotGame(room: InternalRoom): RoomState["game"] {
  const game = room.game;
  const question = game.quiz?.questions[game.currentQuestionIndex] ?? null;
  const showQuestion = ["countdown", "question", "locked", "reveal"].includes(game.phase);
  const showCorrect = ["reveal", "leaderboard", "finished"].includes(game.phase);
  const standings = teamStandings(room);
  return {
    phase: game.phase,
    phaseChangeId: game.phaseChangeId,
    selectedTopicId: game.selectedTopicId,
    selectedQuestionCount: game.selectedQuestionCount,
    selectedQuizId: game.selectedQuizId,
    quizId: game.quiz?.id ?? game.selectedQuizId ?? null,
    currentQuestionIndex: game.currentQuestionIndex,
    questionCount: game.quiz?.questions.length ?? 0,
    question: question && showQuestion
      ? {
        id: question.id,
        prompt: question.prompt,
        options: question.options,
        image: question.image,
      }
      : null,
    correctOptionId: showCorrect ? question?.correctOptionId ?? null : null,
    answeredBy: Array.from(game.answers.keys()),
    scores: Object.fromEntries(game.scores.entries()),
    lastPoints: Object.fromEntries(game.lastPoints.entries()),
    phaseEndsAt: game.phaseEndsAt,
    paused: game.paused,
    pauseRemainingMs: game.pauseRemainingMs,
    questionDurationSec: game.questionDurationSec,
    revealDurationSec: game.revealDurationSec,
    leaderboardDurationSec: game.leaderboardDurationSec,
    countdownDurationSec: game.countdownDurationSec,
    lockDurationSec: game.lockDurationSec,
    scoringMode: game.scoringMode,
    minPlayersToStart: game.minPlayersToStart,
    lateJoinPolicy: game.lateJoinPolicy,
    waitingForNextQuestionBy: waitingForNextQuestionPlayerIds(room),
    roomPrivacy: game.roomPrivacy,
    inviteCode: game.inviteCode,
    hostApprovalRequired: game.hostApprovalRequired,
    pendingJoinRequests: Array.from(game.pendingJoinRequests.values()).map((request) => ({
      playerId: request.playerId,
      nickname: request.nickname,
      avatar: request.avatar,
      requestedAt: request.requestedAt,
    })),
    teamModeEnabled: game.teamModeEnabled,
    teamCount: game.teamCount,
    teamStandings: standings,
    rematchVotes: Array.from(game.rematchVotes.values()),
    rematchVotesRequired: rematchVoteRequirement(room),
  };
}

function toPlayerSnapshot(room: InternalRoom, player: InternalPlayer): RoomPlayer {
  return {
    id: player.id,
    nickname: player.nickname,
    avatar: player.avatar,
    role: player.role,
    teamId: player.teamId,
    isHost: room.hostId === player.id,
    connected: player.connected,
    lastSeen: player.lastSeen,
    joinedAt: player.joinedAt,
  };
}

function toState(room: InternalRoom): RoomState {
  const players = Array.from(room.players.values())
    .sort((a, b) => a.joinedAt - b.joinedAt)
    .map((player) => toPlayerSnapshot(room, player));
  return {
    code: room.code,
    hostId: room.hostId,
    players,
    capacity: room.capacity,
    createdAt: room.createdAt,
    game: snapshotGame(room),
  };
}

function buildCompletedMatches(room: InternalRoom, completedAt = Date.now()): CompletedMatchInput[] {
  const players = Array.from(room.players.values())
    .filter((player) => isActivePlayer(player))
    .sort((a, b) => a.joinedAt - b.joinedAt);
  const ranked = players
    .map((player) => ({
      playerId: player.id,
      score: room.game.scores.get(player.id) ?? 0,
    }))
    .sort((a, b) => b.score - a.score);

  const rankByPlayer = new Map<string, number>();
  for (let index = 0; index < ranked.length; index += 1) {
    rankByPlayer.set(ranked[index].playerId, index + 1);
  }

  const questionCount = room.game.quiz?.questions.length ?? 0;

  return players.map((player) => {
    const answeredCount = room.game.answeredCounts.get(player.id) ?? 0;
    const correctCount = room.game.correctCounts.get(player.id) ?? 0;
    const accuracy = answeredCount > 0 ? Number((correctCount / answeredCount).toFixed(4)) : 0;
    const score = room.game.scores.get(player.id) ?? 0;
    const rank = rankByPlayer.get(player.id) ?? players.length;

    return {
      id: `${room.code}:${room.createdAt}:${room.game.phaseChangeId}:${player.id}`,
      playerId: player.id,
      roomCode: room.code,
      quizId: room.game.quiz?.id ?? room.game.selectedQuizId ?? null,
      quizTitle: room.game.quiz?.title ?? null,
      completedAt,
      rank,
      totalPlayers: players.length,
      score,
      questionCount,
      answeredCount,
      correctCount,
      accuracy,
      winner: rank === 1,
    };
  });
}

async function persistCompletedMatches(matches: CompletedMatchInput[] | null | undefined) {
  if (!matches || matches.length === 0) return;
  try {
    await recordCompletedMatches(matches);
  } catch (err) {
    logEngineError("room_match_persist_failed", err, {
      playerCount: matches.length,
      roomCode: matches[0]?.roomCode ?? null,
    });
  }
}

function recordGameCompletionAnalytics(room: InternalRoom, completedAllQuestions: boolean, now = Date.now()) {
  recordAnalyticsGameCompleted(
    room.code,
    {
      quizId: room.game.quiz?.id ?? room.game.selectedQuizId ?? null,
      completedAllQuestions,
    },
    now
  );
}

function resetToLobby(room: InternalRoom, keepSelected = true) {
  const previous = room.game;
  const selectedTopicId = keepSelected ? room.game.selectedTopicId : null;
  const selectedQuestionCount = keepSelected ? room.game.selectedQuestionCount : 10;
  const selectedQuizId = keepSelected ? room.game.selectedQuizId : null;
  room.game = {
    ...createGameState(),
    phaseChangeId: previous.phaseChangeId + 1,
    selectedTopicId,
    selectedQuestionCount,
    selectedQuizId,
    questionDurationSec: previous.questionDurationSec,
    revealDurationSec: previous.revealDurationSec,
    leaderboardDurationSec: previous.leaderboardDurationSec,
    countdownDurationSec: previous.countdownDurationSec,
    lockDurationSec: previous.lockDurationSec,
    scoringMode: previous.scoringMode,
    minPlayersToStart: previous.minPlayersToStart,
    lateJoinPolicy: previous.lateJoinPolicy,
    roomPrivacy: previous.roomPrivacy,
    inviteCode: previous.inviteCode,
    hostApprovalRequired: previous.hostApprovalRequired,
    teamModeEnabled: previous.teamModeEnabled,
    teamCount: previous.teamCount,
  };
  for (const player of room.players.values()) {
    player.eligibleQuestionIndex = isActivePlayer(player) ? 0 : Number.MAX_SAFE_INTEGER;
  }
  autoAssignTeams(room);
}

function startQuestion(room: InternalRoom, now = Date.now()) {
  room.game.answers = new Map();
  room.game.questionPlayers = new Set(
    Array.from(room.players.values())
      .filter(
        (player) =>
          player.connected &&
          isActivePlayer(player) &&
          player.eligibleQuestionIndex <= room.game.currentQuestionIndex
      )
      .map((player) => player.id)
  );
  room.game.scoredQuestionIndex = null;
  room.game.questionEndsAt = now + room.game.questionDurationSec * 1000;
  room.game.questionPauseRemainingMs = null;
  setPhase(room, "question", now, room.game.questionDurationSec * 1000, "start_question");
  room.game.lastPoints = new Map();
}

function calculatePoints(
  scoringMode: ScoringMode,
  isCorrect: boolean,
  remainingMs: number,
  totalMs: number
) {
  if (!isCorrect) return 0;
  if (scoringMode === "none") return 0;
  if (scoringMode === "flat") return 1000;
  const clamped = Math.max(0, Math.min(remainingMs, totalMs));
  const bonus = Math.floor((clamped / totalMs) * 500);
  return 1000 + bonus;
}

function scoreQuestion(room: InternalRoom) {
  const game = room.game;
  const question = game.quiz?.questions[game.currentQuestionIndex];
  if (!question || game.scoredQuestionIndex === game.currentQuestionIndex) return;

  const totalMs = game.questionDurationSec * 1000;
  const questionEndsAt = game.questionEndsAt ?? Date.now();
  let correctCount = 0;

  const nextLastPoints = new Map<string, number>();
  for (const playerId of room.players.keys()) {
    nextLastPoints.set(playerId, 0);
  }

  if (!question.correctOptionId) {
    game.lastPoints = nextLastPoints;
    game.scoredQuestionIndex = game.currentQuestionIndex;
    return;
  }

  for (const [playerId, entry] of game.answers.entries()) {
    const isCorrect = entry.optionId === question.correctOptionId;
    const answered = game.answeredCounts.get(playerId) ?? 0;
    game.answeredCounts.set(playerId, answered + 1);
    if (isCorrect) {
      const correct = game.correctCounts.get(playerId) ?? 0;
      game.correctCounts.set(playerId, correct + 1);
      correctCount += 1;
    }
    const remainingMs = questionEndsAt - entry.answeredAt;
    const points = calculatePoints(game.scoringMode, isCorrect, remainingMs, totalMs);
    if (points > 0) {
      const current = game.scores.get(playerId) ?? 0;
      game.scores.set(playerId, current + points);
    }
    nextLastPoints.set(playerId, points);
  }

  game.lastPoints = nextLastPoints;
  game.scoredQuestionIndex = game.currentQuestionIndex;
  recordAnalyticsQuestionOutcome(
    room.code,
    {
      quizId: game.quiz?.id ?? game.selectedQuizId ?? null,
      questionId: question.id,
      attempts: game.answers.size,
      correctCount,
    },
    Date.now()
  );
}

function startCountdown(room: InternalRoom, now = Date.now()) {
  room.game.answers = new Map();
  room.game.questionPlayers = new Set();
  room.game.scoredQuestionIndex = null;
  room.game.questionEndsAt = null;
  room.game.questionPauseRemainingMs = null;
  room.game.lastPoints = new Map();
  setPhase(room, "countdown", now, room.game.countdownDurationSec * 1000, "start_countdown");
}

function lockQuestion(room: InternalRoom, now = Date.now()) {
  if (room.game.phase !== "question") return;
  setPhase(room, "locked", now, room.game.lockDurationSec * 1000, "lock_question");
}

function revealQuestion(room: InternalRoom, now = Date.now()) {
  if (room.game.phase !== "question" && room.game.phase !== "locked") return;
  scoreQuestion(room);
  setPhase(room, "reveal", now, room.game.revealDurationSec * 1000, "reveal_question");
}

function showLeaderboard(room: InternalRoom, now = Date.now()) {
  if (room.game.phase !== "reveal") return;
  setPhase(
    room,
    "leaderboard",
    now,
    room.game.leaderboardDurationSec * 1000,
    "show_leaderboard"
  );
}

function advanceAfterLeaderboard(room: InternalRoom, now = Date.now()) {
  if (room.game.phase !== "leaderboard") return;
  const quiz = room.game.quiz;
  if (!quiz) {
    resetToLobby(room, true);
    return;
  }
  if (room.game.currentQuestionIndex + 1 >= quiz.questions.length) {
    setPhase(room, "finished", now, null, "quiz_finished");
    room.game.rematchVotes = new Set();
    return;
  }
  room.game.currentQuestionIndex += 1;
  startCountdown(room, now);
}

function ensureScoreEntry(room: InternalRoom, playerId: string) {
  const player = room.players.get(playerId);
  if (!player || !isActivePlayer(player)) {
    room.game.scores.delete(playerId);
    return;
  }
  if (!room.game.scores.has(playerId)) {
    room.game.scores.set(playerId, 0);
  }
}

function registerActiveQuestionPlayer(room: InternalRoom, playerId: string, now = Date.now()) {
  if (room.game.phase !== "question") return;
  const player = room.players.get(playerId);
  if (
    !player ||
    !isActivePlayer(player) ||
    player.eligibleQuestionIndex > room.game.currentQuestionIndex
  ) {
    return;
  }
  const questionEndsAt = room.game.phaseEndsAt ?? room.game.questionEndsAt ?? 0;
  if (questionEndsAt && now < questionEndsAt) {
    room.game.questionPlayers.add(playerId);
    maybeAutoLock(room, now);
  }
}

function activeQuestionPlayerIds(room: InternalRoom) {
  return Array.from(room.game.questionPlayers.values()).filter((playerId) => {
    const player = room.players.get(playerId);
    return player?.connected;
  });
}

function maybeAutoLock(room: InternalRoom, now = Date.now()) {
  if (room.game.phase !== "question") return false;
  const activePlayers = activeQuestionPlayerIds(room);
  const activeAnsweredCount = activePlayers.filter((playerId) => room.game.answers.has(playerId)).length;
  if (activePlayers.length === 0) return false;
  const questionEndsAt = room.game.questionEndsAt ?? room.game.phaseEndsAt ?? 0;
  if (activeAnsweredCount >= activePlayers.length) {
    const graceEndsAt = questionEndsAt
      ? Math.min(questionEndsAt, now + ALL_ANSWERED_GRACE_MS)
      : now + ALL_ANSWERED_GRACE_MS;
    room.game.phaseEndsAt = room.game.phaseEndsAt
      ? Math.min(room.game.phaseEndsAt, graceEndsAt)
      : graceEndsAt;
    if (room.game.phaseEndsAt && now >= room.game.phaseEndsAt) {
      lockQuestion(room, now);
      return true;
    }
    return false;
  }
  if (questionEndsAt) {
    room.game.phaseEndsAt = questionEndsAt;
  }
  return false;
}

function detachPlayer(room: InternalRoom, playerId: string) {
  const player = room.players.get(playerId);
  if (!player) return;

  room.players.delete(playerId);
  room.game.answers.delete(playerId);
  room.game.questionPlayers.delete(playerId);
  room.game.scores.delete(playerId);
  room.game.lastPoints.delete(playerId);
  room.game.answeredCounts.delete(playerId);
  room.game.correctCounts.delete(playerId);
  room.game.pendingJoinRequests.delete(playerId);
  room.game.rematchVotes.delete(playerId);

  if (room.hostId === playerId) {
    const nextHost = Array.from(room.players.values())
      .filter((p) => p.connected)
      .sort((a, b) => a.joinedAt - b.joinedAt)[0];
    if (nextHost) {
      room.hostId = nextHost.id;
      nextHost.isHost = true;
    }
  }
}

function maybeAdvanceRoom(
  room: InternalRoom,
  now = Date.now(),
  options?: { allowPhaseTransitions?: boolean }
) {
  let changed = false;
  let completedMatches: CompletedMatchInput[] | null = null;
  const phaseAdvancingAllowed = (options?.allowPhaseTransitions ?? true) && !room.game.paused;

  if (phaseAdvancingAllowed) {
    if (room.game.phase === "countdown") {
      const countdownEndsAt = room.game.phaseEndsAt ?? 0;
      if (countdownEndsAt && now >= countdownEndsAt) {
        startQuestion(room, now);
        logEvent(room, "auto_start_question");
        changed = true;
      }
    } else if (room.game.phase === "question") {
      const questionEndsAt = room.game.phaseEndsAt ?? 0;
      if (questionEndsAt && now >= questionEndsAt) {
        const activePlayers = activeQuestionPlayerIds(room);
        const activeAnsweredCount = activePlayers.filter((playerId) =>
          room.game.answers.has(playerId)
        ).length;
        const allAnswered =
          activePlayers.length > 0 && activeAnsweredCount >= activePlayers.length;
        lockQuestion(room, now);
        logEvent(room, "auto_lock", { reason: allAnswered ? "all_answered" : "timeout" });
        changed = true;
      } else if (maybeAutoLock(room, now)) {
        logEvent(room, "auto_lock", { reason: "all_answered" });
        changed = true;
      }
    } else if (room.game.phase === "locked") {
      const lockEndsAt = room.game.phaseEndsAt ?? 0;
      if (lockEndsAt && now >= lockEndsAt) {
        revealQuestion(room, now);
        logEvent(room, "auto_reveal", { reason: "lock_timeout" });
        changed = true;
      }
    } else if (room.game.phase === "reveal") {
      const revealEndsAt = room.game.phaseEndsAt ?? 0;
      if (revealEndsAt && now >= revealEndsAt) {
        showLeaderboard(room, now);
        logEvent(room, "auto_leaderboard", { reason: "reveal_timeout" });
        changed = true;
      }
    } else if (room.game.phase === "leaderboard") {
      const leaderboardEndsAt = room.game.phaseEndsAt ?? 0;
      if (leaderboardEndsAt && now >= leaderboardEndsAt) {
        const quiz = room.game.quiz;
        const completesQuiz = Boolean(
          quiz && room.game.currentQuestionIndex + 1 >= quiz.questions.length
        );
        advanceAfterLeaderboard(room, now);
        if (completesQuiz) {
          recordGameCompletionAnalytics(room, true, now);
          completedMatches = buildCompletedMatches(room, now);
        }
        logEvent(room, "auto_advance", { reason: "leaderboard_timeout" });
        changed = true;
      }
    }
  }

  const host = room.players.get(room.hostId);
  if (host && !host.connected && now - host.lastSeen > DISCONNECT_GRACE_MS) {
    const nextHost = Array.from(room.players.values())
      .filter((player) => player.connected)
      .sort((a, b) => a.joinedAt - b.joinedAt)[0];
    if (nextHost && nextHost.id !== room.hostId) {
      room.hostId = nextHost.id;
      for (const player of room.players.values()) {
        player.isHost = player.id === room.hostId;
      }
      changed = true;
      logEvent(room, "host_handover", { nextHost: room.hostId });
    }
  }

  for (const player of Array.from(room.players.values())) {
    if (!player.connected && now - player.lastSeen > DISCONNECT_GRACE_MS) {
      detachPlayer(room, player.id);
      changed = true;
    }
  }

  const connectedCount = connectedPlayersCount(room);
  if (connectedCount === 0) {
    if (!room.emptySince) {
      room.emptySince = now;
    } else if (now - room.emptySince > EMPTY_ROOM_TTL_MS) {
      return { changed: true, deleteRoom: true, completedMatches };
    }
  } else {
    room.emptySince = null;
  }

  return { changed, deleteRoom: false, completedMatches };
}

function getTimeRemainingMs(room: InternalRoom, now = Date.now()) {
  if (room.game.paused && room.game.pauseRemainingMs !== null) {
    return Math.max(0, room.game.pauseRemainingMs);
  }
  if (room.game.phaseEndsAt) {
    return Math.max(0, room.game.phaseEndsAt - now);
  }
  return 0;
}

export function normalizeRoomCode(codeRaw: string) {
  return normalizeCode(codeRaw);
}

export async function getRoomState(codeRaw: string) {
  const code = normalizeCode(codeRaw);
  try {
    return await roomStore.updateRoom(code, (persisted) => {
      if (!persisted) return { value: null, room: undefined };
      const room = hydrateRoom(persisted);
      const { deleteRoom } = maybeAdvanceRoom(room, Date.now(), {
        allowPhaseTransitions: false,
      });
      if (deleteRoom) {
        return { value: null, room: null };
      }
      const next = serializeRoom(room);
      return { value: toState(room), room: next };
    }, ROOM_TTL_SECONDS);
  } catch (err) {
    logEngineError("room_state_read_failed", err, { code });
    return null;
  }
}

export async function getRoomSnapshot(codeRaw: string, playerId?: string) {
  const code = normalizeCode(codeRaw);
  try {
    return await roomStore.updateRoom(
      code,
      (persisted) => {
        if (!persisted) return { value: null, room: undefined };
        const room = hydrateRoom(persisted);
        const { deleteRoom } = maybeAdvanceRoom(room, Date.now(), {
          allowPhaseTransitions: false,
        });
        if (deleteRoom) {
          return { value: null, room: null };
        }
        const next = serializeRoom(room);
        const timeRemainingMs = getTimeRemainingMs(room);
        const answer = playerId ? room.game.answers.get(playerId) : null;
        const yourAnswer = playerId
          ? { optionKey: answer?.optionId ?? null, submitted: Boolean(answer) }
          : undefined;
        return { value: { room: toState(room), timeRemainingMs, yourAnswer }, room: next };
      },
      ROOM_TTL_SECONDS
    );
  } catch (err) {
    logEngineError("room_snapshot_read_failed", err, { code, playerId });
    return null;
  }
}

export type RoomRevealResults = {
  correctKey: string | null;
  byPlayer: Record<
    string,
    {
      yourChoice: string | null;
      pointsEarned: number;
      isCorrect: boolean;
    }
  >;
};

export async function getRevealResults(codeRaw: string): Promise<RoomRevealResults | null> {
  const code = normalizeCode(codeRaw);
  try {
    return await roomStore.updateRoom(
      code,
      (persisted) => {
        if (!persisted) return { value: null, room: undefined };
        const room = hydrateRoom(persisted);
        const { deleteRoom } = maybeAdvanceRoom(room, Date.now(), {
          allowPhaseTransitions: false,
        });
        if (deleteRoom) {
          return { value: null, room: null };
        }

        const question = room.game.quiz?.questions[room.game.currentQuestionIndex];
        const correctKey = question?.correctOptionId ?? null;
        const byPlayer: RoomRevealResults["byPlayer"] = {};

        for (const player of room.players.values()) {
          const yourChoice = room.game.answers.get(player.id)?.optionId ?? null;
          const pointsEarned = room.game.lastPoints.get(player.id) ?? 0;
          byPlayer[player.id] = {
            yourChoice,
            pointsEarned,
            isCorrect: Boolean(correctKey && yourChoice && correctKey === yourChoice),
          };
        }

        return {
          value: { correctKey, byPlayer },
          room: serializeRoom(room),
        };
      },
      ROOM_TTL_SECONDS
    );
  } catch (err) {
    logEngineError("room_reveal_results_read_failed", err, { code });
    return null;
  }
}

export async function getSession(token: string) {
  return ensureSession(token);
}

export async function reconnectSession(token: string, code?: string) {
  const session = await ensureSession(token);
  const sessionCode = session.code;
  const requestedCode = code ? normalizeCode(code) : null;

  if (requestedCode && sessionCode && requestedCode !== sessionCode) {
    return { ok: true, playerId: session.playerId, room: null as RoomState | null };
  }

  const targetCode = requestedCode ?? sessionCode;
  if (!targetCode) {
    return { ok: true, playerId: session.playerId, room: null as RoomState | null };
  }

  const result = await roomStore.updateRoom(
    targetCode,
    (persisted) => {
      if (!persisted) {
        return {
          value: { ok: true, playerId: session.playerId, room: null as RoomState | null },
          room: undefined,
        };
      }
      const room = hydrateRoom(persisted);
      const player = room.players.get(session.playerId);
      if (!player) {
        return {
          value: { ok: true, playerId: session.playerId, room: null as RoomState | null },
          room: serializeRoom(room),
        };
      }
      player.connected = true;
      player.lastSeen = Date.now();
      player.isHost = room.hostId === player.id;
      if (room.game.phase !== "lobby") {
        ensureScoreEntry(room, player.id);
        registerActiveQuestionPlayer(room, player.id);
      }
      const { deleteRoom } = maybeAdvanceRoom(room, Date.now(), {
        allowPhaseTransitions: false,
      });
      if (deleteRoom) {
        return {
          value: { ok: true, playerId: session.playerId, room: null as RoomState | null },
          room: null,
        };
      }
      logEvent(room, "player_reconnected", { playerId: session.playerId });
      return {
        value: { ok: true, playerId: session.playerId, room: toState(room) },
        room: serializeRoom(room),
      };
    },
    ROOM_TTL_SECONDS
  );

  if (!result.room) {
    await roomStore.setPlayerTokenIndex(token, { playerId: session.playerId, code: null }, TOKEN_TTL_SECONDS);
    return result;
  }

  await roomStore.setPlayerTokenIndex(token, { playerId: session.playerId, code: result.room.code }, TOKEN_TTL_SECONDS);
  return result;
}

export async function createRoom(
  token: string,
  nickname: string,
  options?: { asSpectator?: boolean }
): Promise<RoomAck> {
  if (!nickname.trim()) {
    return { ok: false, error: error("NICKNAME_REQUIRED", "Enter a nickname.") };
  }

  const session = await ensureSession(token);
  const identity = await ensurePlayerIdentity(session.playerId, nickname);
  if (session.code) {
    await leaveRoom(session.code, session.playerId);
  }

  const code = await uniqueCode();
  const room: InternalRoom = {
    code,
    hostId: session.playerId,
    players: new Map(),
    createdAt: Date.now(),
    capacity: ROOM_CAPACITY,
    game: createGameState(),
    emptySince: null,
  };

  const safeName = ensureNickname(room, nickname);
  const role = requestedRole(options?.asSpectator);
  room.players.set(session.playerId, {
    id: session.playerId,
    token,
    nickname: safeName,
    avatar: identity.profile.avatar,
    role,
    teamId: null,
    joinedAt: Date.now(),
    lastSeen: Date.now(),
    connected: true,
    isHost: true,
    eligibleQuestionIndex: role === "player" ? 0 : Number.MAX_SAFE_INTEGER,
  });

  await roomStore.setRoom(code, serializeRoom(room), ROOM_TTL_SECONDS);
  await roomStore.setPlayerTokenIndex(token, { playerId: session.playerId, code }, TOKEN_TTL_SECONDS);
  await syncPlayerDisplayName(session.playerId, safeName);
  logEvent(room, "room_created", { playerId: session.playerId });
  recordAnalyticsRoomCreated(room.code, Date.now());
  return { ok: true, room: toState(room) };
}

export async function joinRoom(
  codeRaw: string,
  token: string,
  nickname: string,
  options?: { inviteCode?: string; asSpectator?: boolean; bypassApproval?: boolean }
): Promise<RoomAck> {
  const code = normalizeCode(codeRaw);
  if (!code || code.length < 4 || code.length > 6) {
    return { ok: false, error: error("INVALID_CODE", "Invalid room code.") };
  }

  if (!nickname.trim()) {
    return { ok: false, error: error("NICKNAME_REQUIRED", "Enter a nickname.") };
  }

  const session = await ensureSession(token);
  const identity = await ensurePlayerIdentity(session.playerId, nickname);
  if (session.code && session.code !== code) {
    await leaveRoom(session.code, session.playerId);
  }

  try {
    const result = await roomStore.updateRoom<RoomAck>(
      code,
      (persisted) => {
        if (!persisted) {
          return { value: { ok: false, error: error("ROOM_NOT_FOUND", "Room not found.") } };
        }
        const room = hydrateRoom(persisted);
        const advance = maybeAdvanceRoom(room, Date.now(), {
          allowPhaseTransitions: false,
        });
        if (advance.deleteRoom) {
          return { value: { ok: false, error: error("ROOM_NOT_FOUND", "Room not found.") }, room: null };
        }

        if (isBannedFromRoom(room, session.playerId, token)) {
          return {
            value: {
              ok: false,
              error: error("FORBIDDEN", "You have been banned from this room."),
            },
          };
        }

        const existing = room.players.get(session.playerId);
        if (existing) {
          existing.nickname = ensureNickname(room, nickname, existing.id);
          existing.avatar = identity.profile.avatar;
          existing.connected = true;
          existing.lastSeen = Date.now();
          if (room.game.phase !== "lobby") {
            ensureScoreEntry(room, session.playerId);
            registerActiveQuestionPlayer(room, session.playerId);
          }
          return { value: { ok: true, room: toState(room) }, room: serializeRoom(room) };
        }

        if (room.players.size >= room.capacity) {
          return { value: { ok: false, error: error("ROOM_FULL", "Room is full.") } };
        }

        if (room.game.roomPrivacy === "invite_only") {
          const providedInvite = (options?.inviteCode ?? "").trim().toUpperCase();
          const requiredInvite = (room.game.inviteCode ?? "").trim().toUpperCase();
          if (!requiredInvite || providedInvite !== requiredInvite) {
            return {
              value: { ok: false, error: error("INVITE_REQUIRED", "A valid invite code is required.") },
            };
          }
        }

        const desiredRole = requestedRole(options?.asSpectator);
        const resolvedRole = resolveJoinRole(room, desiredRole);
        if (!resolvedRole) {
          return {
            value: {
              ok: false,
              error: error("LATE_JOIN_BLOCKED", "Late joins are blocked for this room."),
            },
          };
        }

        if (room.game.hostApprovalRequired && room.hostId !== session.playerId && !options?.bypassApproval) {
          const safeName = ensureNickname(room, nickname);
          const existingRequest = room.game.pendingJoinRequests.get(session.playerId);
          room.game.pendingJoinRequests.set(session.playerId, {
            playerId: session.playerId,
            token,
            nickname: existingRequest?.nickname ?? safeName,
            avatar: existingRequest?.avatar ?? identity.profile.avatar,
            requestedAt: existingRequest?.requestedAt ?? Date.now(),
            requestedRole: existingRequest?.requestedRole ?? desiredRole,
          });
          return {
            value: {
              ok: false,
              error: error(
                "JOIN_APPROVAL_PENDING",
                "Join request sent. Waiting for host approval.",
                "JOIN_APPROVAL_PENDING"
              ),
            },
            room: serializeRoom(room),
          };
        }

        const safeName = ensureNickname(room, nickname);
        const eligibleQuestionIndex =
          resolvedRole === "player" ? nextEligibleQuestionIndex(room.game) : Number.MAX_SAFE_INTEGER;
        room.players.set(session.playerId, {
          id: session.playerId,
          token,
          nickname: safeName,
          avatar: identity.profile.avatar,
          role: resolvedRole,
          teamId: null,
          joinedAt: Date.now(),
          lastSeen: Date.now(),
          connected: true,
          isHost: false,
          eligibleQuestionIndex,
        });
        room.game.pendingJoinRequests.delete(session.playerId);

        if (room.game.teamModeEnabled && resolvedRole === "player") {
          autoAssignTeams(room);
        }

        if (room.game.phase !== "lobby") {
          ensureScoreEntry(room, session.playerId);
          registerActiveQuestionPlayer(room, session.playerId);
        }

        logEvent(room, "player_joined", { playerId: session.playerId, role: resolvedRole });
        recordAnalyticsRoomJoined(room.code, session.playerId, Date.now());
        return { value: { ok: true, room: toState(room) }, room: serializeRoom(room) };
      },
      ROOM_TTL_SECONDS
    );

    if (result.ok) {
      await roomStore.setPlayerTokenIndex(token, { playerId: session.playerId, code }, TOKEN_TTL_SECONDS);
      const joinedPlayerName =
        result.room.players.find((player) => player.id === session.playerId)?.nickname ??
        nickname.trim();
      await syncPlayerDisplayName(session.playerId, joinedPlayerName);
    }

    return result;
  } catch (err) {
    logEngineError("room_join_failed", err, { code });
    return { ok: false, error: error("SERVER_ERROR", "Failed to join room.") };
  }
}

export async function leaveRoom(codeRaw: string, playerId: string) {
  const code = normalizeCode(codeRaw);
  try {
    let tokenToClear: string | null = null;
    const result = await roomStore.updateRoom(
      code,
      (persisted) => {
        if (!persisted) return { value: null, room: undefined };
        const room = hydrateRoom(persisted);
        const player = room.players.get(playerId);
        if (!player) return { value: room, room: serializeRoom(room) };

        tokenToClear = player.token;
        detachPlayer(room, playerId);

        if (room.players.size === 0) {
          if (room.game.phase !== "lobby" && room.game.phase !== "finished") {
            recordAnalyticsGameAbandoned(room.code, "room_empty", Date.now());
          }
          logEvent(room, "room_deleted", { reason: "empty" });
          return { value: null, room: null };
        }

        maybeAutoLock(room);
        logEvent(room, "player_left", { playerId });
        return { value: room, room: serializeRoom(room) };
      },
      ROOM_TTL_SECONDS
    );
    if (tokenToClear) {
      await roomStore.setPlayerTokenIndex(tokenToClear, { playerId, code: null }, TOKEN_TTL_SECONDS);
    }
    return result;
  } catch (err) {
    logEngineError("room_leave_failed", err, { code, playerId });
    return null;
  }
}

export async function setPlayerConnection(codeRaw: string, playerId: string, connected: boolean) {
  const code = normalizeCode(codeRaw);
  try {
    return await roomStore.updateRoom(
      code,
      (persisted) => {
        if (!persisted) return { value: null, room: undefined };
        const room = hydrateRoom(persisted);
        const player = room.players.get(playerId);
        if (!player) return { value: room, room: serializeRoom(room) };

        player.connected = connected;
        player.lastSeen = Date.now();
        if (!connected) {
          room.game.rematchVotes.delete(playerId);
        }
        if (connected && room.game.phase !== "lobby") {
          ensureScoreEntry(room, playerId);
          registerActiveQuestionPlayer(room, playerId);
        }

        maybeAutoLock(room);
        logEvent(room, "player_connection_updated", { playerId, connected });
        return { value: room, room: serializeRoom(room) };
      },
      ROOM_TTL_SECONDS
    );
  } catch (err) {
    logEngineError("room_connection_update_failed", err, { code, playerId, connected });
    return null;
  }
}

export async function updateNickname(
  codeRaw: string,
  playerId: string,
  nickname: string
): Promise<RoomAck> {
  const code = normalizeCode(codeRaw);
  if (!nickname.trim()) {
    return { ok: false, error: error("NICKNAME_REQUIRED", "Enter a nickname.") };
  }

  try {
    const result = await roomStore.updateRoom<RoomAck>(
      code,
      (persisted) => {
        if (!persisted) {
          return { value: { ok: false, error: error("ROOM_NOT_FOUND", "Room not found.") } };
        }
        const room = hydrateRoom(persisted);
        const player = room.players.get(playerId);
        if (!player) {
          return { value: { ok: false, error: error("SERVER_ERROR", "Player not found.") } };
        }
        if (room.game.phase !== "lobby") {
          return {
            value: { ok: false, error: error("SERVER_ERROR", "You can only change nickname in the lobby.") },
          };
        }
        player.nickname = ensureNickname(room, nickname, playerId);
        logEvent(room, "nickname_updated", { playerId });
        return { value: { ok: true, room: toState(room) }, room: serializeRoom(room) };
      },
      ROOM_TTL_SECONDS
    );
    if (result.ok) {
      const updatedName =
        result.room.players.find((player) => player.id === playerId)?.nickname ?? nickname.trim();
      await syncPlayerDisplayName(playerId, updatedName);
    }
    return result;
  } catch (err) {
    logEngineError("room_nickname_update_failed", err, { code, playerId });
    return { ok: false, error: error("SERVER_ERROR", "Failed to update nickname.") };
  }
}

export async function setSelectedTopic(
  codeRaw: string,
  playerId: string,
  topicId: string,
  questionCount: number
): Promise<RoomAck> {
  const code = normalizeCode(codeRaw);
  try {
    return await roomStore.updateRoom<RoomAck>(
      code,
      (persisted) => {
        if (!persisted) {
          return { value: { ok: false, error: error("ROOM_NOT_FOUND", "Room not found.") } };
        }
        const room = hydrateRoom(persisted);
        if (room.hostId !== playerId) {
          return {
            value: {
              ok: false,
              error: error("SERVER_ERROR", "Only the host can choose a topic."),
            },
          };
        }
        resetToLobby(room, false);
        room.game.selectedTopicId = topicId;
        room.game.selectedQuestionCount = questionCount;
        logEvent(room, "topic_selected", { topicId, questionCount });
        return { value: { ok: true, room: toState(room) }, room: serializeRoom(room) };
      },
      ROOM_TTL_SECONDS
    );
  } catch (err) {
    logEngineError("room_topic_select_failed", err, {
      code,
      playerId,
      topicId,
      questionCount,
    });
    return { ok: false, error: error("SERVER_ERROR", "Failed to update topic.") };
  }
}

/** Legacy pack selection retained for old clients and in-flight rooms. */
export async function setSelectedQuiz(
  codeRaw: string,
  playerId: string,
  quizId: string
): Promise<RoomAck> {
  const code = normalizeCode(codeRaw);
  try {
    return await roomStore.updateRoom<RoomAck>(
      code,
      (persisted) => {
        if (!persisted) {
          return { value: { ok: false, error: error("ROOM_NOT_FOUND", "Room not found.") } };
        }
        const room = hydrateRoom(persisted);
        if (room.hostId !== playerId) {
          return {
            value: {
              ok: false,
              error: error("SERVER_ERROR", "Only the host can choose a quiz."),
            },
          };
        }
        resetToLobby(room, false);
        room.game.selectedQuizId = quizId;
        logEvent(room, "quiz_selected", { quizId });
        return { value: { ok: true, room: toState(room) }, room: serializeRoom(room) };
      },
      ROOM_TTL_SECONDS
    );
  } catch (err) {
    logEngineError("room_quiz_select_failed", err, { code, playerId, quizId });
    return { ok: false, error: error("SERVER_ERROR", "Failed to update quiz.") };
  }
}

export async function updateSettings(
  codeRaw: string,
  playerId: string,
  settings: {
    questionDurationSec: number;
    revealDurationSec: number;
    scoringMode: ScoringMode;
    minPlayersToStart: number;
    lateJoinPolicy: LateJoinPolicy;
    roomPrivacy: RoomPrivacy;
    hostApprovalRequired: boolean;
    inviteCode?: string;
    teamModeEnabled: boolean;
    teamCount: number;
  }
): Promise<RoomAck> {
  const code = normalizeCode(codeRaw);
  try {
    return await roomStore.updateRoom<RoomAck>(
      code,
      (persisted) => {
        if (!persisted) {
          return { value: { ok: false, error: error("ROOM_NOT_FOUND", "Room not found.") } };
        }
        const room = hydrateRoom(persisted);
        if (room.hostId !== playerId) {
          return {
            value: { ok: false, error: error("SERVER_ERROR", "Only the host can change settings.") },
          };
        }
        if (room.game.phase !== "lobby") {
          return { value: { ok: false, error: error("SERVER_ERROR", "Settings can only be changed in the lobby.") } };
        }
        room.game.questionDurationSec = Math.min(60, Math.max(5, settings.questionDurationSec));
        room.game.revealDurationSec = Math.min(15, Math.max(3, settings.revealDurationSec));
        room.game.scoringMode = settings.scoringMode;
        room.game.minPlayersToStart = Math.min(room.capacity, Math.max(1, settings.minPlayersToStart));
        room.game.lateJoinPolicy = settings.lateJoinPolicy;
        room.game.roomPrivacy = settings.roomPrivacy;
        room.game.hostApprovalRequired = Boolean(settings.hostApprovalRequired);
        room.game.teamModeEnabled = Boolean(settings.teamModeEnabled);
        room.game.teamCount = normalizeTeamCount(settings.teamCount);
        room.game.rematchVotes = new Set();

        if (!room.game.hostApprovalRequired) {
          room.game.pendingJoinRequests = new Map();
        }

        if (room.game.roomPrivacy === "invite_only") {
          const nextInvite = settings.inviteCode?.trim().toUpperCase();
          room.game.inviteCode = nextInvite || room.game.inviteCode || randomInviteCode();
        } else {
          room.game.inviteCode = null;
        }

        if (room.game.teamModeEnabled) {
          autoAssignTeams(room);
        } else {
          for (const player of room.players.values()) {
            player.teamId = null;
          }
        }

        logEvent(room, "settings_updated", {
          questionDurationSec: room.game.questionDurationSec,
          revealDurationSec: room.game.revealDurationSec,
          scoringMode: room.game.scoringMode,
          minPlayersToStart: room.game.minPlayersToStart,
          lateJoinPolicy: room.game.lateJoinPolicy,
          roomPrivacy: room.game.roomPrivacy,
          hostApprovalRequired: room.game.hostApprovalRequired,
          teamModeEnabled: room.game.teamModeEnabled,
          teamCount: room.game.teamCount,
        });
        return { value: { ok: true, room: toState(room) }, room: serializeRoom(room) };
      },
      ROOM_TTL_SECONDS
    );
  } catch (err) {
    logEngineError("room_settings_update_failed", err, { code, playerId });
    return { ok: false, error: error("SERVER_ERROR", "Failed to update settings.") };
  }
}

export async function startGame(
  codeRaw: string,
  playerId: string,
  quiz: QuizV2
): Promise<RoomAck> {
  const code = normalizeCode(codeRaw);
  try {
    return await roomStore.updateRoom<RoomAck>(
      code,
      (persisted) => {
        if (!persisted) {
          return { value: { ok: false, error: error("ROOM_NOT_FOUND", "Room not found.") } };
        }
        const room = hydrateRoom(persisted);
        if (room.hostId !== playerId) {
          return { value: { ok: false, error: error("SERVER_ERROR", "Only the host can start the game.") } };
        }
        const connectedCount = connectedActivePlayers(room).length;
        if (connectedCount < room.game.minPlayersToStart) {
          return {
            value: {
              ok: false,
              error: error(
                "TOO_EARLY",
                `Need at least ${room.game.minPlayersToStart} connected players to start.`
              ),
            },
          };
        }
        room.game.quiz = quiz;
        if (quiz.topic?.id) {
          room.game.selectedTopicId = quiz.topic.id;
          room.game.selectedQuestionCount = quiz.questions.length;
        } else {
          room.game.selectedQuizId = quiz.id;
        }
        if (room.game.teamModeEnabled) {
          autoAssignTeams(room);
        } else {
          for (const player of room.players.values()) {
            player.teamId = null;
          }
        }
        resetPerMatchState(room);
        startCountdown(room);
        recordAnalyticsGameStarted(
          room.code,
          {
            quizId: quiz.id,
          },
          Date.now()
        );
        logEvent(room, "game_started", {
          quizId: quiz.id,
          teamModeEnabled: room.game.teamModeEnabled,
        });
        return { value: { ok: true, room: toState(room) }, room: serializeRoom(room) };
      },
      ROOM_TTL_SECONDS
    );
  } catch (err) {
    logEngineError("room_start_game_failed", err, { code, playerId, quizId: quiz.id });
    return { ok: false, error: error("SERVER_ERROR", "Failed to start game.") };
  }
}

export async function submitAnswer(
  codeRaw: string,
  playerId: string,
  optionId: string
): Promise<RoomAck> {
  const code = normalizeCode(codeRaw);
  if (!optionId.trim()) {
    return { ok: false, error: error("SERVER_ERROR", "Invalid option.") };
  }

  try {
    return await roomStore.updateRoom<RoomAck>(
      code,
      (persisted) => {
        if (!persisted) {
          return { value: { ok: false, error: error("ROOM_NOT_FOUND", "Room not found.") } };
        }
        const room = hydrateRoom(persisted);
        const player = room.players.get(playerId);
        if (!player) {
          return { value: { ok: false, error: error("SERVER_ERROR", "Player not found.") } };
        }
        if (!isActivePlayer(player)) {
          return {
            value: { ok: false, error: error("FORBIDDEN", "Spectators cannot submit answers.") },
          };
        }
        if (room.game.phase !== "question") {
          return { value: { ok: false, error: error("QUESTION_CLOSED", "Question is closed.") } };
        }
        if (room.game.paused) {
          return { value: { ok: false, error: error("SERVER_ERROR", "Game is paused.") } };
        }
        const question = room.game.quiz?.questions[room.game.currentQuestionIndex];
        if (!question) {
          return { value: { ok: false, error: error("SERVER_ERROR", "Invalid question.") } };
        }
        const validOption = question.options.some((option) => option.id === optionId);
        if (!validOption) {
          return { value: { ok: false, error: error("SERVER_ERROR", "Invalid option.") } };
        }
        const now = Date.now();
        const questionEndsAt = room.game.phaseEndsAt ?? room.game.questionEndsAt ?? 0;
        if (questionEndsAt && now > questionEndsAt) {
          return { value: { ok: false, error: error("QUESTION_CLOSED", "Time is up.") } };
        }
        if (!room.game.questionPlayers.has(playerId)) {
          return {
            value: {
              ok: false,
              error: error("QUESTION_CLOSED", "You can answer starting from the next question."),
            },
          };
        }
        const previousAnswer = room.game.answers.get(playerId);
        room.game.answers.set(playerId, {
          optionId,
          answeredAt: previousAnswer?.optionId === optionId ? previousAnswer.answeredAt : now,
        });
        const questionStartAt = (room.game.questionEndsAt ?? now) - room.game.questionDurationSec * 1000;
        if (!previousAnswer) {
          recordAnalyticsAnswerLatency(room.code, now - questionStartAt, now);
        }
        maybeAutoLock(room, now);
        logEvent(room, previousAnswer ? "answer_updated" : "answer_submitted", {
          playerId,
          optionId,
        });
        return { value: { ok: true, room: toState(room) }, room: serializeRoom(room) };
      },
      ROOM_TTL_SECONDS
    );
  } catch (err) {
    logEngineError("room_submit_answer_failed", err, { code, playerId });
    return { ok: false, error: error("SERVER_ERROR", "Failed to submit answer.") };
  }
}

export async function clearAnswer(codeRaw: string, playerId: string): Promise<RoomAck> {
  const code = normalizeCode(codeRaw);

  try {
    return await roomStore.updateRoom<RoomAck>(
      code,
      (persisted) => {
        if (!persisted) {
          return { value: { ok: false, error: error("ROOM_NOT_FOUND", "Room not found.") } };
        }
        const room = hydrateRoom(persisted);
        const player = room.players.get(playerId);
        if (!player) {
          return { value: { ok: false, error: error("SERVER_ERROR", "Player not found.") } };
        }
        if (!isActivePlayer(player)) {
          return {
            value: { ok: false, error: error("FORBIDDEN", "Spectators cannot submit answers.") },
          };
        }
        if (room.game.phase !== "question") {
          return { value: { ok: false, error: error("QUESTION_CLOSED", "Question is closed.") } };
        }
        if (room.game.paused) {
          return { value: { ok: false, error: error("SERVER_ERROR", "Game is paused.") } };
        }
        const now = Date.now();
        const questionEndsAt = room.game.phaseEndsAt ?? room.game.questionEndsAt ?? 0;
        if (questionEndsAt && now > questionEndsAt) {
          return { value: { ok: false, error: error("QUESTION_CLOSED", "Time is up.") } };
        }
        if (!room.game.questionPlayers.has(playerId)) {
          return {
            value: {
              ok: false,
              error: error("QUESTION_CLOSED", "You can answer starting from the next question."),
            },
          };
        }
        if (!room.game.answers.has(playerId)) {
          return { value: { ok: true, room: toState(room) }, room: serializeRoom(room) };
        }

        room.game.answers.delete(playerId);
        maybeAutoLock(room, now);
        logEvent(room, "answer_cleared", { playerId });
        return { value: { ok: true, room: toState(room) }, room: serializeRoom(room) };
      },
      ROOM_TTL_SECONDS
    );
  } catch (err) {
    logEngineError("room_clear_answer_failed", err, { code, playerId });
    return { ok: false, error: error("SERVER_ERROR", "Failed to clear answer.") };
  }
}

export async function reviewJoinRequest(
  codeRaw: string,
  hostId: string,
  targetPlayerId: string,
  approve: boolean
): Promise<RoomAck> {
  const code = normalizeCode(codeRaw);
  try {
    let requestToken: string | null = null;
    let approvedName: string | null = null;
    const result = await roomStore.updateRoom<RoomAck>(
      code,
      (persisted) => {
        if (!persisted) {
          return { value: { ok: false, error: error("ROOM_NOT_FOUND", "Room not found.") } };
        }
        const room = hydrateRoom(persisted);
        if (room.hostId !== hostId) {
          return {
            value: { ok: false, error: error("FORBIDDEN", "Only the host can review join requests.") },
          };
        }

        const request = room.game.pendingJoinRequests.get(targetPlayerId);
        if (!request) {
          return {
            value: { ok: false, error: error("SERVER_ERROR", "Join request not found.") },
          };
        }
        requestToken = request.token;

        if (!approve) {
          room.game.pendingJoinRequests.delete(targetPlayerId);
          logEvent(room, "join_request_rejected", { targetPlayerId });
          return { value: { ok: true, room: toState(room) }, room: serializeRoom(room) };
        }

        if (room.players.size >= room.capacity) {
          return { value: { ok: false, error: error("ROOM_FULL", "Room is full.") } };
        }

        const resolvedRole = resolveJoinRole(room, request.requestedRole);
        if (!resolvedRole) {
          return {
            value: {
              ok: false,
              error: error("LATE_JOIN_BLOCKED", "Late joins are blocked for this room."),
            },
          };
        }

        const safeName = ensureNickname(room, request.nickname);
        approvedName = safeName;
        const eligibleQuestionIndex =
          resolvedRole === "player" ? nextEligibleQuestionIndex(room.game) : Number.MAX_SAFE_INTEGER;

        room.players.set(request.playerId, {
          id: request.playerId,
          token: request.token,
          nickname: safeName,
          avatar: request.avatar,
          role: resolvedRole,
          teamId: null,
          joinedAt: Date.now(),
          lastSeen: Date.now(),
          connected: true,
          isHost: false,
          eligibleQuestionIndex,
        });
        room.game.pendingJoinRequests.delete(targetPlayerId);

        if (room.game.teamModeEnabled && resolvedRole === "player") {
          autoAssignTeams(room);
        }
        if (room.game.phase !== "lobby") {
          ensureScoreEntry(room, request.playerId);
          registerActiveQuestionPlayer(room, request.playerId);
        }

        logEvent(room, "join_request_approved", {
          targetPlayerId,
          role: resolvedRole,
        });
        recordAnalyticsRoomJoined(room.code, request.playerId, Date.now());
        return { value: { ok: true, room: toState(room) }, room: serializeRoom(room) };
      },
      ROOM_TTL_SECONDS
    );

    if (result.ok && requestToken) {
      await roomStore.setPlayerTokenIndex(
        requestToken,
        { playerId: targetPlayerId, code: approve ? code : null },
        TOKEN_TTL_SECONDS
      );
      if (approve && approvedName) {
        await syncPlayerDisplayName(targetPlayerId, approvedName);
      }
    }

    return result;
  } catch (err) {
    logEngineError("room_review_join_request_failed", err, { code, hostId, targetPlayerId, approve });
    return { ok: false, error: error("SERVER_ERROR", "Failed to review join request.") };
  }
}

export async function assignPlayerTeam(
  codeRaw: string,
  hostId: string,
  targetPlayerId: string,
  teamId: TeamId | null
): Promise<RoomAck> {
  const code = normalizeCode(codeRaw);
  try {
    return await roomStore.updateRoom<RoomAck>(
      code,
      (persisted) => {
        if (!persisted) {
          return { value: { ok: false, error: error("ROOM_NOT_FOUND", "Room not found.") } };
        }
        const room = hydrateRoom(persisted);
        if (room.hostId !== hostId) {
          return { value: { ok: false, error: error("FORBIDDEN", "Only the host can assign teams.") } };
        }
        if (room.game.phase !== "lobby") {
          return {
            value: { ok: false, error: error("SERVER_ERROR", "Teams can only be edited in the lobby.") },
          };
        }
        if (!room.game.teamModeEnabled) {
          return { value: { ok: false, error: error("SERVER_ERROR", "Enable team mode first.") } };
        }
        const player = room.players.get(targetPlayerId);
        if (!player) {
          return { value: { ok: false, error: error("SERVER_ERROR", "Player not found.") } };
        }
        if (!isActivePlayer(player)) {
          return {
            value: { ok: false, error: error("SERVER_ERROR", "Spectators cannot be assigned to teams.") },
          };
        }

        const allowedTeams = TEAM_IDS.slice(0, room.game.teamCount);
        if (teamId && !allowedTeams.includes(teamId)) {
          return { value: { ok: false, error: error("SERVER_ERROR", "Invalid team.") } };
        }

        player.teamId = teamId;
        logEvent(room, "team_assignment_updated", { targetPlayerId, teamId });
        return { value: { ok: true, room: toState(room) }, room: serializeRoom(room) };
      },
      ROOM_TTL_SECONDS
    );
  } catch (err) {
    logEngineError("room_assign_team_failed", err, { code, hostId, targetPlayerId, teamId });
    return { ok: false, error: error("SERVER_ERROR", "Failed to update team assignment.") };
  }
}

export async function voteRematch(
  codeRaw: string,
  playerId: string,
  vote: boolean,
  freshQuiz?: QuizV2
): Promise<RoomAck> {
  const code = normalizeCode(codeRaw);
  try {
    return await roomStore.updateRoom<RoomAck>(
      code,
      (persisted) => {
        if (!persisted) {
          return { value: { ok: false, error: error("ROOM_NOT_FOUND", "Room not found.") } };
        }
        const room = hydrateRoom(persisted);
        if (room.game.phase !== "finished") {
          return {
            value: { ok: false, error: error("TOO_EARLY", "Rematch votes are available after the game ends.") },
          };
        }

        const player = room.players.get(playerId);
        if (!player) {
          return { value: { ok: false, error: error("SERVER_ERROR", "Player not found.") } };
        }
        if (!isActivePlayer(player)) {
          return { value: { ok: false, error: error("FORBIDDEN", "Spectators cannot vote for rematch.") } };
        }

        if (vote) {
          room.game.rematchVotes.add(playerId);
        } else {
          room.game.rematchVotes.delete(playerId);
        }

        const requiredVotes = rematchVoteRequirement(room);
        if (room.game.rematchVotes.size >= requiredVotes) {
          const quiz = freshQuiz ?? room.game.quiz;
          if (!quiz) {
            return {
              value: { ok: false, error: error("SERVER_ERROR", "No quiz is selected for rematch.") },
            };
          }
          if (
            freshQuiz?.topic?.id &&
            room.game.selectedTopicId &&
            freshQuiz.topic.id !== room.game.selectedTopicId
          ) {
            return {
              value: { ok: false, error: error("SERVER_ERROR", "Rematch topic does not match.") },
            };
          }
          room.game.quiz = quiz;
          if (room.game.teamModeEnabled) {
            autoAssignTeams(room);
          }
          resetPerMatchState(room);
          startCountdown(room);
          recordAnalyticsGameStarted(
            room.code,
            {
              quizId: quiz.id,
            },
            Date.now()
          );
          logEvent(room, "rematch_started", {
            votes: room.game.rematchVotes.size,
            requiredVotes,
          });
        } else {
          logEvent(room, "rematch_vote_updated", {
            playerId,
            vote,
            votes: room.game.rematchVotes.size,
            requiredVotes,
          });
        }

        return { value: { ok: true, room: toState(room) }, room: serializeRoom(room) };
      },
      ROOM_TTL_SECONDS
    );
  } catch (err) {
    logEngineError("room_rematch_vote_failed", err, {
      code,
      playerId,
      vote,
      freshQuizId: freshQuiz?.id ?? null,
    });
    return { ok: false, error: error("SERVER_ERROR", "Failed to process rematch vote.") };
  }
}

export async function quickResetGame(codeRaw: string, playerId: string): Promise<RoomAck> {
  const code = normalizeCode(codeRaw);
  try {
    return await roomStore.updateRoom<RoomAck>(
      code,
      (persisted) => {
        if (!persisted) {
          return { value: { ok: false, error: error("ROOM_NOT_FOUND", "Room not found.") } };
        }
        const room = hydrateRoom(persisted);
        if (room.hostId !== playerId) {
          return { value: { ok: false, error: error("FORBIDDEN", "Only the host can reset the room.") } };
        }
        if (room.game.phase !== "lobby" && room.game.phase !== "finished") {
          recordAnalyticsGameAbandoned(room.code, "quick_reset", Date.now());
        }
        resetToLobby(room, true);
        logEvent(room, "game_quick_reset");
        return { value: { ok: true, room: toState(room) }, room: serializeRoom(room) };
      },
      ROOM_TTL_SECONDS
    );
  } catch (err) {
    logEngineError("room_quick_reset_failed", err, { code, playerId });
    return { ok: false, error: error("SERVER_ERROR", "Failed to reset room.") };
  }
}

export async function advanceGame(codeRaw: string, playerId: string): Promise<RoomAck> {
  const code = normalizeCode(codeRaw);
  try {
    let completedMatches: CompletedMatchInput[] | null = null;
    const result = await roomStore.updateRoom<RoomAck>(
      code,
      (persisted) => {
        if (!persisted) {
          return { value: { ok: false, error: error("ROOM_NOT_FOUND", "Room not found.") } };
        }
        const room = hydrateRoom(persisted);
        if (room.hostId !== playerId) {
          return { value: { ok: false, error: error("SERVER_ERROR", "Only the host can advance.") } };
        }
        if (room.game.paused) {
          return { value: { ok: false, error: error("SERVER_ERROR", "Game is paused.") } };
        }
        const now = Date.now();
        const previousPhase = room.game.phase;
        if (room.game.phase === "countdown") {
          startQuestion(room, now);
        } else if (room.game.phase === "question") {
          lockQuestion(room, now);
        } else if (room.game.phase === "locked") {
          revealQuestion(room, now);
        } else if (room.game.phase === "reveal") {
          const startedAt = room.game.phaseStartedAt ?? now;
          if (now - startedAt < 800) {
            return { value: { ok: false, error: error("TOO_EARLY", "Wait a moment before advancing.") } };
          }
          showLeaderboard(room, now);
        } else if (room.game.phase === "leaderboard") {
          advanceAfterLeaderboard(room, now);
        }
        if (previousPhase !== "finished" && room.game.phase === "finished") {
          const completedAllQuestions = Boolean(
            room.game.quiz && room.game.currentQuestionIndex + 1 >= room.game.quiz.questions.length
          );
          recordGameCompletionAnalytics(room, completedAllQuestions, now);
          completedMatches = buildCompletedMatches(room, now);
        }
        logEvent(room, "game_advanced");
        return { value: { ok: true, room: toState(room) }, room: serializeRoom(room) };
      },
      ROOM_TTL_SECONDS
    );
    if (result.ok) {
      await persistCompletedMatches(completedMatches);
    }
    return result;
  } catch (err) {
    logEngineError("room_advance_failed", err, { code, playerId });
    return { ok: false, error: error("SERVER_ERROR", "Failed to advance game.") };
  }
}

export async function restartGame(codeRaw: string, playerId: string): Promise<RoomAck> {
  return quickResetGame(codeRaw, playerId);
}

export async function pauseGame(codeRaw: string, playerId: string): Promise<RoomAck> {
  const code = normalizeCode(codeRaw);
  try {
    return await roomStore.updateRoom<RoomAck>(
      code,
      (persisted) => {
        if (!persisted) {
          return { value: { ok: false, error: error("ROOM_NOT_FOUND", "Room not found.") } };
        }
        const room = hydrateRoom(persisted);
        if (room.hostId !== playerId) {
          return { value: { ok: false, error: error("SERVER_ERROR", "Only the host can pause.") } };
        }
        if (room.game.phase === "lobby" || room.game.phase === "finished") {
          return { value: { ok: false, error: error("SERVER_ERROR", "There is nothing to pause.") } };
        }
        if (room.game.paused) {
          return { value: { ok: true, room: toState(room) }, room: serializeRoom(room) };
        }
        const now = Date.now();
        const endsAt = room.game.phaseEndsAt ?? now;
        room.game.paused = true;
        room.game.pauseRemainingMs = Math.max(0, endsAt - now);
        room.game.questionPauseRemainingMs =
          room.game.phase === "question"
            ? Math.max(0, (room.game.questionEndsAt ?? endsAt) - now)
            : null;
        logEvent(room, "game_paused");
        return { value: { ok: true, room: toState(room) }, room: serializeRoom(room) };
      },
      ROOM_TTL_SECONDS
    );
  } catch (err) {
    logEngineError("room_pause_failed", err, { code, playerId });
    return { ok: false, error: error("SERVER_ERROR", "Failed to pause game.") };
  }
}

export async function resumeGame(codeRaw: string, playerId: string): Promise<RoomAck> {
  const code = normalizeCode(codeRaw);
  try {
    return await roomStore.updateRoom<RoomAck>(
      code,
      (persisted) => {
        if (!persisted) {
          return { value: { ok: false, error: error("ROOM_NOT_FOUND", "Room not found.") } };
        }
        const room = hydrateRoom(persisted);
        if (room.hostId !== playerId) {
          return { value: { ok: false, error: error("SERVER_ERROR", "Only the host can resume.") } };
        }
        if (!room.game.paused) {
          return { value: { ok: true, room: toState(room) }, room: serializeRoom(room) };
        }
        const now = Date.now();
        const remaining = room.game.pauseRemainingMs ?? 0;
        const questionRemaining = room.game.questionPauseRemainingMs ?? remaining;
        room.game.paused = false;
        room.game.pauseRemainingMs = null;
        if (room.game.phaseEndsAt) {
          room.game.phaseEndsAt = now + remaining;
        }
        if (room.game.phase === "question") {
          room.game.questionEndsAt = now + questionRemaining;
        }
        room.game.questionPauseRemainingMs = null;
        logEvent(room, "game_resumed");
        return { value: { ok: true, room: toState(room) }, room: serializeRoom(room) };
      },
      ROOM_TTL_SECONDS
    );
  } catch (err) {
    logEngineError("room_resume_failed", err, { code, playerId });
    return { ok: false, error: error("SERVER_ERROR", "Failed to resume game.") };
  }
}

export async function endGame(codeRaw: string, playerId: string): Promise<RoomAck> {
  const code = normalizeCode(codeRaw);
  try {
    let completedMatches: CompletedMatchInput[] | null = null;
    const result = await roomStore.updateRoom<RoomAck>(
      code,
      (persisted) => {
        if (!persisted) {
          return { value: { ok: false, error: error("ROOM_NOT_FOUND", "Room not found.") } };
        }
        const room = hydrateRoom(persisted);
        if (room.hostId !== playerId) {
          return { value: { ok: false, error: error("SERVER_ERROR", "Only the host can end the game.") } };
        }
        const now = Date.now();
        setPhase(room, "finished", now, null, "host_end_game");
        room.game.rematchVotes = new Set();
        const completedAllQuestions = Boolean(
          room.game.quiz && room.game.currentQuestionIndex + 1 >= room.game.quiz.questions.length
        );
        recordGameCompletionAnalytics(room, completedAllQuestions, now);
        completedMatches = buildCompletedMatches(room, now);
        logEvent(room, "game_finished");
        return { value: { ok: true, room: toState(room) }, room: serializeRoom(room) };
      },
      ROOM_TTL_SECONDS
    );
    if (result.ok) {
      await persistCompletedMatches(completedMatches);
    }
    return result;
  } catch (err) {
    logEngineError("room_end_game_failed", err, { code, playerId });
    return { ok: false, error: error("SERVER_ERROR", "Failed to end game.") };
  }
}

export async function kickPlayer(
  codeRaw: string,
  hostId: string,
  targetPlayerId: string
): Promise<RoomAck> {
  const code = normalizeCode(codeRaw);
  try {
    let tokenToClear: string | null = null;
    const result = await roomStore.updateRoom<RoomAck>(
      code,
      (persisted) => {
        if (!persisted) {
          return { value: { ok: false, error: error("ROOM_NOT_FOUND", "Room not found.") } };
        }
        const room = hydrateRoom(persisted);
        if (room.hostId !== hostId) {
          return { value: { ok: false, error: error("FORBIDDEN", "Only the host can remove players.") } };
        }
        if (room.hostId === targetPlayerId) {
          return {
            value: {
              ok: false,
              error: error("FORBIDDEN", "The host cannot remove themselves."),
            },
          };
        }
        const targetPlayer = room.players.get(targetPlayerId);
        if (!targetPlayer) {
          return { value: { ok: false, error: error("SERVER_ERROR", "Player not found.") } };
        }
        tokenToClear = targetPlayer.token;
        detachPlayer(room, targetPlayerId);
        maybeAutoLock(room);
        logEvent(room, "player_kicked", { playerId: targetPlayerId });
        return { value: { ok: true, room: toState(room) }, room: serializeRoom(room) };
      },
      ROOM_TTL_SECONDS
    );
    if (tokenToClear) {
      await roomStore.setPlayerTokenIndex(
        tokenToClear,
        { playerId: targetPlayerId, code: null },
        TOKEN_TTL_SECONDS
      );
    }
    return result;
  } catch (err) {
    logEngineError("room_kick_failed", err, { code, hostId, targetPlayerId });
    return { ok: false, error: error("SERVER_ERROR", "Failed to remove player.") };
  }
}

export async function banPlayer(
  codeRaw: string,
  hostId: string,
  targetPlayerId: string
): Promise<RoomAck> {
  const code = normalizeCode(codeRaw);
  try {
    let tokenToClear: string | null = null;
    const result = await roomStore.updateRoom<RoomAck>(
      code,
      (persisted) => {
        if (!persisted) {
          return { value: { ok: false, error: error("ROOM_NOT_FOUND", "Room not found.") } };
        }
        const room = hydrateRoom(persisted);
        if (room.hostId !== hostId) {
          return { value: { ok: false, error: error("FORBIDDEN", "Only the host can ban players.") } };
        }
        if (room.hostId === targetPlayerId) {
          return {
            value: {
              ok: false,
              error: error("FORBIDDEN", "The host cannot ban themselves."),
            },
          };
        }

        const targetPlayer = room.players.get(targetPlayerId);
        const pendingRequest = room.game.pendingJoinRequests.get(targetPlayerId);
        if (!targetPlayer && !pendingRequest) {
          return { value: { ok: false, error: error("SERVER_ERROR", "Player not found.") } };
        }

        tokenToClear = targetPlayer?.token ?? pendingRequest?.token ?? null;
        room.game.bannedPlayerIds.add(targetPlayerId);
        if (tokenToClear) {
          room.game.bannedTokens.add(tokenToClear);
        }

        if (targetPlayer) {
          detachPlayer(room, targetPlayerId);
          maybeAutoLock(room);
        } else {
          room.game.pendingJoinRequests.delete(targetPlayerId);
        }

        logEvent(room, "player_banned", { playerId: targetPlayerId });
        return { value: { ok: true, room: toState(room) }, room: serializeRoom(room) };
      },
      ROOM_TTL_SECONDS
    );
    if (tokenToClear) {
      await roomStore.setPlayerTokenIndex(
        tokenToClear,
        { playerId: targetPlayerId, code: null },
        TOKEN_TTL_SECONDS
      );
    }
    return result;
  } catch (err) {
    logEngineError("room_ban_failed", err, { code, hostId, targetPlayerId });
    return { ok: false, error: error("SERVER_ERROR", "Failed to ban player.") };
  }
}

const DEFAULT_ROOM_SCHEDULER_LEASE_MS = Number.parseInt(
  process.env.ROOM_SCHEDULER_LEASE_MS ?? "2000",
  10
);

export async function tickRooms(
  now = Date.now(),
  schedulerId?: string,
  leaseTtlMs = DEFAULT_ROOM_SCHEDULER_LEASE_MS
) {
  const changedCodes: RoomCode[] = [];
  const codes = await roomStore.listRoomCodes();

  for (const code of codes) {
    try {
      if (schedulerId) {
        const hasLease = await roomStore.acquireRoomSchedulerLease(
          code,
          schedulerId,
          leaseTtlMs
        );
        if (!hasLease) continue;
      }

      let completedMatches: CompletedMatchInput[] | null = null;
      const changed = await roomStore.updateRoom(
        code,
        (persisted) => {
          if (!persisted) return { value: false, room: undefined };
          const room = hydrateRoom(persisted);
          const advance = maybeAdvanceRoom(room, now);
          completedMatches = advance.completedMatches;
          const { changed, deleteRoom } = advance;
          if (deleteRoom) {
            if (room.game.phase !== "lobby" && room.game.phase !== "finished") {
              recordAnalyticsGameAbandoned(room.code, "empty_ttl", now);
            }
            logEvent(room, "room_deleted", { reason: "empty_ttl" });
            return { value: true, room: null };
          }
          if (!changed) return { value: false, room: undefined };
          return { value: true, room: serializeRoom(room) };
        },
        ROOM_TTL_SECONDS
      );
      await persistCompletedMatches(completedMatches);
      if (changed) changedCodes.push(code);
    } catch (err) {
      logEngineError("room_tick_failed", err, { code, schedulerId });
    }
  }

  return changedCodes;
}
