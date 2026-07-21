import type { NextApiRequest, NextApiResponse } from "next";
import type { Server as HTTPServer } from "http";
import { randomUUID } from "crypto";
import { Server as IOServer, type Socket } from "socket.io";
import { createAdapter } from "@socket.io/redis-adapter";
import { createClient } from "redis";
import type {
  AuthAck,
  ClientToServerEvents,
  RoomAck,
  RoomError,
  ServerToClientEvents,
  TeamId,
} from "../../lib/realtime/events";
import {
  advanceGame,
  assignPlayerTeam,
  banPlayer,
  clearAnswer,
  createRoom,
  endGame,
  getRoomState,
  getRoomSnapshot,
  getRevealResults,
  getSession,
  joinRoom,
  kickPlayer,
  leaveRoom,
  normalizeRoomCode,
  pauseGame,
  quickResetGame,
  reconnectSession,
  reviewJoinRequest,
  voteRematch,
  resumeGame,
  restartGame,
  setPlayerConnection,
  setSelectedQuiz,
  setSelectedTopic,
  startGame,
  submitAnswer,
  tickRooms,
  updateNickname,
  updateSettings,
} from "../../lib/rooms/engine";
import { loadQuizById, quizExists } from "../../lib/quizzes/load";
import {
  createQuizFromTopic,
  getTopicPreview,
  isAllowedQuestionCount,
} from "../../lib/quizzes/topics";
import { roomStore } from "../../lib/rooms/store";
import {
  DEFAULT_HOST_APPROVAL_REQUIRED,
  DEFAULT_LATE_JOIN_POLICY,
  DEFAULT_MIN_PLAYERS_TO_START,
  DEFAULT_QUESTION_DURATION_SEC,
  DEFAULT_ROOM_PRIVACY,
  DEFAULT_REVEAL_DURATION_SEC,
  DEFAULT_SCORING_MODE,
  DEFAULT_TEAM_COUNT,
  DEFAULT_TEAM_MODE_ENABLED,
} from "../../lib/rooms/config";
import { opsLogger } from "../../lib/ops/logger";
import {
  recordBackpressureDrop,
  recordReconnect,
  recordSocketEventAttempt,
  recordSocketEventError,
  recordTickLag,
} from "../../lib/ops/metrics";
import { recordAnalyticsDisconnect, recordAnalyticsReconnect } from "../../lib/ops/analytics";
import {
  evaluateRateLimits,
  getTemporaryLock,
  incrementCounter,
  setTemporaryLock,
} from "../../lib/security/distributedControls";
import {
  getDrainStateSnapshot,
  isDrainEnabled,
  markDrainForceDisconnectIssued,
  shouldForceDrainDisconnect,
  trackSocketConnected,
  trackSocketDisconnected,
} from "../../lib/ops/drain";
import { createRoomSocketTracker } from "../../lib/socket/roomSocketTracker";

export const config = {
  api: { bodyParser: false },
};

type NextApiResponseWithSocket = NextApiResponse & {
  socket: NextApiResponse["socket"] & {
    server: HTTPServer & {
      io?: IOServer;
      redisAdapterReady?: boolean;
    };
  };
};

const DEBUG = process.env.DEBUG_SOCKET === "1";
const RATE_LIMIT_MESSAGE = "Too many requests. Please wait.";
const ROOM_JOIN_LOCK_MESSAGE = "Too many invalid room code attempts. Please wait.";
const ROOM_TICK_INTERVAL_MS = Number.parseInt(process.env.ROOM_TICK_INTERVAL_MS ?? "250", 10);
const ROOM_SCHEDULER_LEASE_MS = Number.parseInt(
  process.env.ROOM_SCHEDULER_LEASE_MS ?? "2000",
  10
);
const PHASE_BROADCAST_DEDUPE_SECONDS = Number.parseInt(
  process.env.PHASE_BROADCAST_DEDUPE_SECONDS ?? "2",
  10
);
const ROOM_JOIN_FAILURE_WINDOW_MS = Number.parseInt(
  process.env.ROOM_JOIN_FAILURE_WINDOW_MS ?? "600000",
  10
);
const ROOM_JOIN_LOCK_THRESHOLD = Number.parseInt(
  process.env.ROOM_JOIN_LOCK_THRESHOLD ?? "5",
  10
);
const ROOM_JOIN_LOCK_BASE_MS = Number.parseInt(
  process.env.ROOM_JOIN_LOCK_BASE_MS ?? "5000",
  10
);
const ROOM_JOIN_LOCK_MAX_MS = Number.parseInt(
  process.env.ROOM_JOIN_LOCK_MAX_MS ?? "120000",
  10
);
const ROOM_TICK_MIN_DELTA_MS = Math.max(
  25,
  Number.parseInt(process.env.ROOM_TICK_MIN_DELTA_MS ?? "75", 10)
);
const ROOM_TICK_COALESCE_MS = Math.max(
  10,
  Number.parseInt(process.env.ROOM_TICK_COALESCE_MS ?? "60", 10)
);
const ROOM_TICK_OVERLOAD_SOCKET_COUNT = Math.max(
  1,
  Number.parseInt(process.env.ROOM_TICK_OVERLOAD_SOCKET_COUNT ?? "80", 10)
);
const ROOM_TICK_OVERLOAD_MIN_INTERVAL_MS = Math.max(
  ROOM_TICK_COALESCE_MS,
  Number.parseInt(process.env.ROOM_TICK_OVERLOAD_MIN_INTERVAL_MS ?? "350", 10)
);
const ROOM_CREATE_REQUEST_TTL_MS = Number.parseInt(
  process.env.ROOM_CREATE_REQUEST_TTL_MS ?? "30000",
  10
);
const schedulerId = `scheduler-${randomUUID()}`;
const roomSocketTracker = createRoomSocketTracker();

type ManagedHttpServer = HTTPServer & {
  io?: IOServer<ClientToServerEvents, ServerToClientEvents>;
  redisAdapterReady?: boolean;
};

type AckFn<T> = ((value: T) => void) | undefined;

function debugLog(...args: unknown[]) {
  if (DEBUG) {
    opsLogger.debug("socket_debug", { args });
  }
}

function socketContext(socket: Socket<ClientToServerEvents, ServerToClientEvents>) {
  return {
    socketId: socket.id,
    correlationId: (socket.data.correlationId as string | undefined) ?? socket.id,
    roomCode: socket.data.roomCode as string | undefined,
    playerId: socket.data.playerId as string | undefined,
  };
}

function emitError(socket: Socket<ClientToServerEvents, ServerToClientEvents>, error: RoomError) {
  socket.emit("room:error", error);
}

function emitGameError(
  socket: Socket<ClientToServerEvents, ServerToClientEvents>,
  error: RoomError
) {
  socket.emit("game:error", error);
}

function emitAndAckRoomError(
  socket: Socket<ClientToServerEvents, ServerToClientEvents>,
  ack: AckFn<RoomAck>,
  error: RoomError,
  eventName: string
) {
  recordSocketEventError(eventName, error.code);
  opsLogger.warn("socket_room_error", {
    ...socketContext(socket),
    eventName,
    errorCode: error.code,
    message: error.message,
  });
  emitError(socket, error);
  ack?.({ ok: false, error });
}

function emitAndAckGameError(
  socket: Socket<ClientToServerEvents, ServerToClientEvents>,
  ack: AckFn<RoomAck>,
  error: RoomError,
  eventName: string
) {
  recordSocketEventError(eventName, error.code);
  opsLogger.warn("socket_game_error", {
    ...socketContext(socket),
    eventName,
    errorCode: error.code,
    message: error.message,
  });
  emitGameError(socket, error);
  ack?.({ ok: false, error });
}

function serverError(message: string): RoomError {
  return { code: "SERVER_ERROR", message };
}

function abuseError(code: RoomError["code"], message: string, retryAfterMs: number): RoomError {
  return {
    code,
    message,
    retryAfterMs,
    details: `retry_after_ms=${retryAfterMs}`,
  };
}

function rateLimitedError(retryAfterMs: number): RoomError {
  return abuseError("RATE_LIMITED", RATE_LIMIT_MESSAGE, retryAfterMs);
}

function temporaryLockError(retryAfterMs: number): RoomError {
  return abuseError("TEMPORARY_LOCKED", ROOM_JOIN_LOCK_MESSAGE, retryAfterMs);
}

function firstHeaderValue(value: string | string[] | undefined) {
  if (Array.isArray(value)) {
    return value[0] ?? "";
  }
  return value ?? "";
}

function socketIp(socket: Socket<ClientToServerEvents, ServerToClientEvents>) {
  const forwardedFor = firstHeaderValue(socket.handshake.headers["x-forwarded-for"]);
  const xRealIp = firstHeaderValue(socket.handshake.headers["x-real-ip"]);
  const fromHeader = forwardedFor.split(",")[0]?.trim() || xRealIp.trim();
  return fromHeader || socket.handshake.address || "unknown";
}

type SocketRateRule = {
  namespace: string;
  key: string;
  limit: number;
  windowMs: number;
};

async function enforceSocketRateLimits(
  socket: Socket<ClientToServerEvents, ServerToClientEvents>,
  eventName: string,
  rules: SocketRateRule[]
) {
  const decision = await evaluateRateLimits(rules);
  if (decision.allowed) {
    return null;
  }

  const retryAfterMs = Math.max(250, decision.retryAfterMs);
  opsLogger.warn("socket_rate_limited", {
    ...socketContext(socket),
    eventName,
    retryAfterMs,
    dimensions: decision.results.filter((entry) => !entry.allowed).map((entry) => ({
      namespace: entry.namespace,
      key: entry.key,
      limit: entry.limit,
      count: entry.count,
      retryAfterMs: entry.retryAfterMs,
    })),
  });
  return rateLimitedError(retryAfterMs);
}

function phaseDurationMs(room: Awaited<ReturnType<typeof getRoomState>>) {
  if (!room) return null;
  const game = room.game;
  switch (game.phase) {
    case "countdown":
      return game.countdownDurationSec * 1000;
    case "question":
      return game.questionDurationSec * 1000;
    case "locked":
      return game.lockDurationSec * 1000;
    case "reveal":
      return game.revealDurationSec * 1000;
    case "leaderboard":
      return game.leaderboardDurationSec * 1000;
    default:
      return null;
  }
}

async function emitRoomSnapshotToSocket(
  socket: Socket<ClientToServerEvents, ServerToClientEvents>,
  roomCode: string,
  playerId?: string
) {
  const snapshot = await getRoomSnapshot(roomCode, playerId);
  if (!snapshot) return;
  socket.emit("room:snapshot", snapshot);
}

async function bindPlayerSocketsToRoom(
  io: IOServer<ClientToServerEvents, ServerToClientEvents>,
  roomCode: string,
  playerId: string
) {
  const snapshot = await getRoomSnapshot(roomCode, playerId);
  const sockets = await io.fetchSockets();
  for (const socket of sockets) {
    const socketPlayerId = socket.data.playerId as string | undefined;
    if (socketPlayerId !== playerId) continue;
    updateSocketRoomMembership(socket, roomCode);
    socket.emit("room:joined", { code: roomCode });
    if (snapshot) {
      socket.emit("room:snapshot", snapshot);
    }
  }
}

async function unbindPlayerSocketsFromRoom(
  io: IOServer<ClientToServerEvents, ServerToClientEvents>,
  roomCode: string,
  playerId: string,
  reason?: RoomError
) {
  const sockets = await io.in(roomCode).fetchSockets();
  for (const socket of sockets) {
    const socketPlayerId = socket.data.playerId as string | undefined;
    if (socketPlayerId !== playerId) continue;
    updateSocketRoomMembership(socket, null);
    if (reason) {
      socket.emit("room:error", reason);
    }
  }
}

function updateSocketRoomMembership(
  socket: {
    id: string;
    data: Record<string, unknown>;
    join: (room: string) => unknown;
    leave: (room: string) => unknown;
  },
  roomCode?: string | null
) {
  const previousCode = socket.data.roomCode as string | undefined;
  const nextCode = roomCode ?? undefined;

  if (previousCode && previousCode !== nextCode) {
    socket.leave(previousCode);
  }
  if (nextCode && previousCode !== nextCode) {
    socket.join(nextCode);
  }

  roomSocketTracker.setSocketRoom(socket.id, nextCode ?? null);
  socket.data.roomCode = nextCode;
}

async function emitRoomPlayers(
  io: IOServer<ClientToServerEvents, ServerToClientEvents>,
  roomCode: string,
  state?: Awaited<ReturnType<typeof getRoomState>>
) {
  const roomState = state ?? (await getRoomState(roomCode));
  if (!roomState) return;
  const digest = roomState.players
    .map((player) =>
      [
        player.id,
        player.nickname,
        player.avatar,
        player.role,
        player.teamId ?? "_",
        player.isHost ? "1" : "0",
        player.connected ? "1" : "0",
      ].join(":")
    )
    .join("|");
  if (playersTracker.get(roomCode) === digest) {
    return;
  }
  playersTracker.set(roomCode, digest);
  io.to(roomCode).emit("room:players", { players: roomState.players });
}

function buildLeaderboard(room: Awaited<ReturnType<typeof getRoomState>>) {
  if (!room) return [];
  return room.players
    .filter((player) => player.role === "player")
    .map((player) => ({
      playerId: player.id,
      nickname: player.nickname,
      avatar: player.avatar,
      score: room.game.scores[player.id] ?? 0,
    }))
    .sort((a, b) => b.score - a.score);
}

async function emitLeaderboardUpdate(
  io: IOServer<ClientToServerEvents, ServerToClientEvents>,
  roomCode: string,
  state?: Awaited<ReturnType<typeof getRoomState>>
) {
  const roomState = state ?? (await getRoomState(roomCode));
  if (!roomState) return;
  const leaderboard = buildLeaderboard(roomState);
  const teamLeaderboard = roomState.game.teamStandings;
  const topN = leaderboard.slice(0, 5);
  const teamTopN = teamLeaderboard.slice(0, 4).map((entry) => ({
    teamId: entry.teamId,
    teamName: entry.teamName,
    score: entry.score,
  }));
  const playerRankMap = new Map<string, { rank: number; score: number }>();
  leaderboard.forEach((entry, index) => {
    playerRankMap.set(entry.playerId, { rank: index + 1, score: entry.score });
  });
  const playerTeamMap = new Map<string, TeamId | null>();
  roomState.players.forEach((player) => {
    playerTeamMap.set(player.id, player.teamId ?? null);
  });
  const teamRankMap = new Map<TeamId, { rank: number; score: number; teamName: string }>();
  teamLeaderboard.forEach((entry, index) => {
    teamRankMap.set(entry.teamId, {
      rank: index + 1,
      score: entry.score,
      teamName: entry.teamName,
    });
  });
  const sockets = await io.in(roomCode).fetchSockets();
  for (const socket of sockets) {
    const playerId = socket.data.playerId as string | undefined;
    if (!playerId) continue;
    const playerRank = playerRankMap.get(playerId) ?? null;
    const teamId = playerTeamMap.get(playerId) ?? null;
    const teamRank = teamId ? teamRankMap.get(teamId) ?? null : null;
    const yourTeam =
      teamId && teamRank
        ? {
          teamId,
          teamName: teamRank.teamName,
          rank: teamRank.rank,
          score: teamRank.score,
        }
        : null;
    socket.emit("leaderboard:update", {
      topN,
      full: leaderboard,
      you: playerRank,
      teamTopN,
      yourTeam,
    });
  }
}

async function emitAnswerResults(
  io: IOServer<ClientToServerEvents, ServerToClientEvents>,
  roomCode: string
) {
  const results = await getRevealResults(roomCode);
  if (!results) return;
  const sockets = await io.in(roomCode).fetchSockets();
  for (const socket of sockets) {
    const playerId = socket.data.playerId as string | undefined;
    if (!playerId) continue;
    const perPlayer = results.byPlayer[playerId];
    socket.emit("answer:result", {
      correctKey: results.correctKey,
      yourChoice: perPlayer?.yourChoice ?? null,
      pointsEarned: perPlayer?.pointsEarned ?? 0,
      isCorrect: perPlayer?.isCorrect ?? false,
    });
  }
}

async function emitGameFinished(
  io: IOServer<ClientToServerEvents, ServerToClientEvents>,
  roomCode: string,
  state?: Awaited<ReturnType<typeof getRoomState>>
) {
  const roomState = state ?? (await getRoomState(roomCode));
  if (!roomState) return;
  const leaderboard = buildLeaderboard(roomState);
  io.to(roomCode).emit("game:finished", {
    podium: leaderboard.slice(0, 3),
    teamPodium: roomState.game.teamStandings.slice(0, 3).map((entry) => ({
      teamId: entry.teamId,
      teamName: entry.teamName,
      score: entry.score,
    })),
    stats: { totalQuestions: roomState.game.questionCount, playersCount: roomState.players.length },
  });
}

async function emitPhaseIfChanged(
  io: IOServer<ClientToServerEvents, ServerToClientEvents>,
  roomCode: string,
  state?: Awaited<ReturnType<typeof getRoomState>>
) {
  const roomState = state ?? (await getRoomState(roomCode));
  if (!roomState) return;
  updateTickMetaFromState(roomCode, roomState, false);
  const last = phaseTracker.get(roomCode);
  if (last === roomState.game.phaseChangeId) return;
  const canBroadcast = await roomStore.claimPhaseBroadcast(
    roomCode,
    roomState.game.phaseChangeId,
    PHASE_BROADCAST_DEDUPE_SECONDS
  );
  if (!canBroadcast) {
    phaseTracker.set(roomCode, roomState.game.phaseChangeId);
    return;
  }
  phaseTracker.set(roomCode, roomState.game.phaseChangeId);
  io.to(roomCode).emit("game:phase", {
    phase: roomState.game.phase,
    questionIndex: roomState.game.currentQuestionIndex,
    endsAtMs: roomState.game.phaseEndsAt,
    durationMs: phaseDurationMs(roomState),
    paused: roomState.game.paused,
  });
  if (roomState.game.phase === "reveal") {
    await emitAnswerResults(io, roomCode);
    await emitLeaderboardUpdate(io, roomCode, roomState);
  } else if (roomState.game.phase === "leaderboard") {
    await emitLeaderboardUpdate(io, roomCode, roomState);
  } else if (roomState.game.phase === "finished") {
    await emitGameFinished(io, roomCode, roomState);
  }
}

function ensureRoomEmissionState(roomCode: string) {
  const current = roomEmissionQueue.get(roomCode);
  if (current) return current;
  const created = {
    snapshot: false,
    players: false,
    phase: false,
    flushing: false,
  };
  roomEmissionQueue.set(roomCode, created);
  return created;
}

function queueRoomBroadcast(
  io: IOServer<ClientToServerEvents, ServerToClientEvents>,
  roomCode: string,
  flags: { snapshot?: boolean; players?: boolean; phase?: boolean }
) {
  const queued = ensureRoomEmissionState(roomCode);
  queued.snapshot = queued.snapshot || Boolean(flags.snapshot);
  queued.players = queued.players || Boolean(flags.players);
  queued.phase = queued.phase || Boolean(flags.phase);
  if (!queued.flushing) {
    void flushRoomBroadcast(io, roomCode);
  }
}

async function flushRoomBroadcast(
  io: IOServer<ClientToServerEvents, ServerToClientEvents>,
  roomCode: string
) {
  const queued = ensureRoomEmissionState(roomCode);
  if (queued.flushing) return;
  queued.flushing = true;

  try {
    while (queued.snapshot || queued.players || queued.phase) {
      const needSnapshot = queued.snapshot;
      const needPlayers = queued.players;
      const needPhase = queued.phase;
      queued.snapshot = false;
      queued.players = false;
      queued.phase = false;

      let snapshot: Awaited<ReturnType<typeof getRoomSnapshot>> | null = null;
      let roomState: Awaited<ReturnType<typeof getRoomState>> | null = null;

      if (needSnapshot) {
        snapshot = await getRoomSnapshot(roomCode);
        if (!snapshot) {
          playersTracker.delete(roomCode);
          phaseTracker.delete(roomCode);
          tickBackpressureState.delete(roomCode);
          roomTickMeta.delete(roomCode);
          roomEmissionQueue.delete(roomCode);
          return;
        }
        roomState = snapshot.room;
        io.to(roomCode).emit("room:snapshot", snapshot);
      }

      if ((needPlayers || needPhase) && !roomState) {
        roomState = await getRoomState(roomCode);
        if (!roomState) {
          playersTracker.delete(roomCode);
          phaseTracker.delete(roomCode);
          tickBackpressureState.delete(roomCode);
          roomTickMeta.delete(roomCode);
          roomEmissionQueue.delete(roomCode);
          return;
        }
      }

      if (roomState) {
        updateTickMetaFromState(roomCode, roomState, false);
      }

      if (needPlayers && roomState) {
        await emitRoomPlayers(io, roomCode, roomState);
      }
      if (needPhase && roomState) {
        await emitPhaseIfChanged(io, roomCode, roomState);
      }
    }
  } finally {
    queued.flushing = false;
    if (queued.snapshot || queued.players || queued.phase) {
      void flushRoomBroadcast(io, roomCode);
    }
  }
}

function phaseSupportsTick(phase: string) {
  return ["countdown", "question", "locked", "reveal", "leaderboard"].includes(phase);
}

function updateTickMetaFromState(
  roomCode: string,
  roomState: Awaited<ReturnType<typeof getRoomState>>,
  allowClear = true
) {
  if (!roomState) {
    if (allowClear) {
      roomTickMeta.delete(roomCode);
    }
    return;
  }
  roomTickMeta.set(roomCode, {
    phase: roomState.game.phase,
    phaseEndsAt: roomState.game.phaseEndsAt,
    paused: roomState.game.paused,
    pauseRemainingMs: roomState.game.pauseRemainingMs,
  });
}

function timeRemainingFromMeta(
  meta: { phaseEndsAt: number | null; paused: boolean; pauseRemainingMs: number | null },
  now: number
) {
  if (meta.paused && meta.pauseRemainingMs !== null) {
    return Math.max(0, meta.pauseRemainingMs);
  }
  if (meta.phaseEndsAt) {
    return Math.max(0, meta.phaseEndsAt - now);
  }
  return 0;
}

function ensureTickState(roomCode: string) {
  const current = tickBackpressureState.get(roomCode);
  if (current) return current;
  const created = {
    pending: null as { timeRemainingMs: number; socketCount: number } | null,
    timer: null as NodeJS.Timeout | null,
    lastEmittedAt: 0,
    lastEmittedRemainingMs: null as number | null,
  };
  tickBackpressureState.set(roomCode, created);
  return created;
}

function flushRoomTick(io: IOServer<ClientToServerEvents, ServerToClientEvents>, roomCode: string) {
  const state = ensureTickState(roomCode);
  state.timer = null;
  const pending = state.pending;
  state.pending = null;
  if (!pending) return;

  const now = Date.now();
  if (
    state.lastEmittedRemainingMs !== null &&
    Math.abs(state.lastEmittedRemainingMs - pending.timeRemainingMs) < ROOM_TICK_MIN_DELTA_MS
  ) {
    recordBackpressureDrop("tick_coalesced");
    return;
  }
  if (
    pending.socketCount >= ROOM_TICK_OVERLOAD_SOCKET_COUNT &&
    now - state.lastEmittedAt < ROOM_TICK_OVERLOAD_MIN_INTERVAL_MS
  ) {
    recordBackpressureDrop("tick_overload_room");
    return;
  }

  state.lastEmittedAt = now;
  state.lastEmittedRemainingMs = pending.timeRemainingMs;
  io.to(roomCode).volatile.emit("game:tick", { timeRemainingMs: pending.timeRemainingMs });
}

function queueRoomTick(
  io: IOServer<ClientToServerEvents, ServerToClientEvents>,
  roomCode: string,
  timeRemainingMs: number,
  socketCount: number
) {
  const state = ensureTickState(roomCode);
  if (state.pending) {
    recordBackpressureDrop("tick_stale");
  }
  state.pending = { timeRemainingMs, socketCount };

  if (state.timer) return;
  const elapsed = Date.now() - state.lastEmittedAt;
  const delay = elapsed >= ROOM_TICK_COALESCE_MS ? 0 : ROOM_TICK_COALESCE_MS - elapsed;
  state.timer = setTimeout(() => {
    flushRoomTick(io, roomCode);
  }, delay);
}

function handleLeave(
  io: IOServer<ClientToServerEvents, ServerToClientEvents>,
  socket: Socket<ClientToServerEvents, ServerToClientEvents>,
  code?: string
) {
  const roomCode = code ?? (socket.data.roomCode as string | undefined);
  const playerId = socket.data.playerId as string | undefined;
  if (!roomCode || !playerId) return;

  updateSocketRoomMembership(socket, null);

  void leaveRoom(roomCode, playerId).then((room) => {
    if (room) {
      queueRoomBroadcast(io, room.code, { snapshot: true, players: true, phase: true });
    }
  }).catch((err) => {
    opsLogger.error("socket_handle_leave_failed", {
      ...socketContext(socket),
      targetRoomCode: roomCode,
      error: err,
    });
  });
}

let ticker: NodeJS.Timeout | null = null;
const roomCreateRequestTracker = new Map<string, Promise<RoomAck>>();
const phaseTracker = new Map<string, number>();
const playersTracker = new Map<string, string>();
const roomEmissionQueue = new Map<
  string,
  {
    snapshot: boolean;
    players: boolean;
    phase: boolean;
    flushing: boolean;
  }
>();
const tickBackpressureState = new Map<
  string,
  {
    pending: { timeRemainingMs: number; socketCount: number } | null;
    timer: NodeJS.Timeout | null;
    lastEmittedAt: number;
    lastEmittedRemainingMs: number | null;
  }
>();
const roomTickMeta = new Map<
  string,
  {
    phase: string;
    phaseEndsAt: number | null;
    paused: boolean;
    pauseRemainingMs: number | null;
  }
>();
let nextTickExpectedAt: number | null = null;

function roomCreateRequestKey(playerToken: string, requestId: string) {
  return `${playerToken}:${requestId}`;
}

function rememberRoomCreateAttempt(key: string, promise: Promise<RoomAck>) {
  roomCreateRequestTracker.set(key, promise);
  void promise.finally(() => {
    setTimeout(() => {
      if (roomCreateRequestTracker.get(key) === promise) {
        roomCreateRequestTracker.delete(key);
      }
    }, ROOM_CREATE_REQUEST_TTL_MS);
  });
  return promise;
}

function ensureTicker(io: IOServer<ClientToServerEvents, ServerToClientEvents>) {
  if (process.env.DISABLE_SOCKET_TICKER === "1") return;
  if (ticker) return;
  nextTickExpectedAt = Date.now() + ROOM_TICK_INTERVAL_MS;
  ticker = setInterval(() => {
    const now = Date.now();
    if (nextTickExpectedAt !== null) {
      recordTickLag(now - nextTickExpectedAt, now);
    }
    nextTickExpectedAt = now + ROOM_TICK_INTERVAL_MS;

    if (shouldForceDrainDisconnect(now)) {
      const drain = getDrainStateSnapshot(now);
      if (drain.activeSockets > 0 && drain.forceDisconnectIssuedAt === null) {
        markDrainForceDisconnectIssued(now);
        opsLogger.warn("node_drain_force_disconnect", {
          activeSockets: drain.activeSockets,
          reason: drain.reason,
          graceMs: drain.graceMs,
        });
      }
      io.local.disconnectSockets(true);
    }

    void tickRooms(now, schedulerId, ROOM_SCHEDULER_LEASE_MS).then(async (changed) => {
      if (changed.length > 0) {
        for (const code of changed) {
          queueRoomBroadcast(io, code, { snapshot: true, players: true, phase: true });
        }
      }

      const roomSocketCounts = new Map<string, number>();
      for (const code of roomSocketTracker.getTrackedRoomCodes()) {
        const count = roomSocketTracker.getRoomSocketCount(code);
        if (count > 0) {
          roomSocketCounts.set(code, count);
        }
      }

      for (const code of Array.from(tickBackpressureState.keys())) {
        if (!roomSocketCounts.has(code)) {
          tickBackpressureState.delete(code);
          roomTickMeta.delete(code);
        }
      }

      await Promise.all(
        Array.from(roomSocketCounts.entries()).map(async ([code, socketCount]) => {
          let meta = roomTickMeta.get(code);
          if (!meta) {
            const state = await getRoomState(code);
            if (!state) {
              tickBackpressureState.delete(code);
              roomTickMeta.delete(code);
              return;
            }
            updateTickMetaFromState(code, state, false);
            meta = roomTickMeta.get(code);
          }

          if (!meta || !phaseSupportsTick(meta.phase)) {
            tickBackpressureState.delete(code);
            roomTickMeta.delete(code);
            return;
          }
          queueRoomTick(io, code, timeRemainingFromMeta(meta, now), socketCount);
        })
      );
    }).catch((err) => {
      opsLogger.error("socket_ticker_failed", {
        schedulerId,
        error: err,
      });
    });
  }, ROOM_TICK_INTERVAL_MS);
}

function requireAuth(
  socket: Socket<ClientToServerEvents, ServerToClientEvents>
): { playerId: string; playerToken: string } | null {
  const playerId = socket.data.playerId as string | undefined;
  const playerToken = socket.data.playerToken as string | undefined;
  if (!playerId || !playerToken) {
    return null;
  }
  return { playerId, playerToken };
}

function requireRoom(
  socket: Socket<ClientToServerEvents, ServerToClientEvents>,
  codeRaw: string
):
  | { ok: true; code: string; playerId: string; playerToken: string }
  | { ok: false; error: RoomError } {
  const auth = requireAuth(socket);
  if (!auth) {
    return { ok: false, error: { code: "NOT_AUTHENTICATED", message: "Please reconnect." } };
  }
  const code = normalizeRoomCode(codeRaw);
  const currentCode = socket.data.roomCode as string | undefined;
  if (!currentCode || currentCode !== code) {
    return { ok: false, error: { code: "SERVER_ERROR", message: "You are not in this room." } };
  }
  return { ok: true, code, ...auth };
}

function onTrackedEvent<E extends keyof ClientToServerEvents>(
  socket: Socket<ClientToServerEvents, ServerToClientEvents>,
  eventName: E,
  handler: (...args: Parameters<ClientToServerEvents[E]>) => Promise<void> | void
) {
  const register = (
    socket as unknown as { on: (event: string, listener: (...args: unknown[]) => void) => void }
  ).on.bind(socket as unknown as {
    on: (event: string, listener: (...args: unknown[]) => void) => void;
  });

  register(eventName, (...rawArgs: unknown[]) => {
    const args = rawArgs as Parameters<ClientToServerEvents[E]>;
    recordSocketEventAttempt(eventName);
    void Promise.resolve(handler(...args)).catch((err) => {
      recordSocketEventError(eventName, "SERVER_ERROR");
      opsLogger.error("socket_handler_failed", {
        ...socketContext(socket),
        eventName,
        error: err,
      });

      const ackCandidate = args[1];
      if (typeof ackCandidate === "function") {
        if (eventName === "auth:hello") {
          (ackCandidate as (value: AuthAck) => void)({
            playerId: null,
            playerToken: "",
            isHost: false,
          });
          return;
        }
        if (eventName === "room:leave") {
          (ackCandidate as (value: { ok: true }) => void)({ ok: true });
          return;
        }
        (ackCandidate as (value: RoomAck) => void)({
          ok: false,
          error: serverError("Unexpected server error."),
        });
      } else {
        emitGameError(socket, serverError("Unexpected server error."));
      }
    });
  });
}

async function setupRedisAdapter(
  io: IOServer,
  server: ManagedHttpServer
) {
  if (server.redisAdapterReady) return;

  const redisUrl = process.env.REDIS_URL;
  if (!redisUrl) {
    if (process.env.NODE_ENV !== "development") {
      throw new Error("REDIS_URL is required when NODE_ENV is not development.");
    }
    return;
  }

  try {
    const pubClient = createClient({ url: redisUrl });
    const subClient = pubClient.duplicate();

    await Promise.all([pubClient.connect(), subClient.connect()]);
    io.adapter(createAdapter(pubClient, subClient));

    server.redisAdapterReady = true;
    opsLogger.info("socket_redis_adapter_enabled", { schedulerId });
  } catch (err) {
    opsLogger.error("socket_redis_adapter_failed", { error: err });
  }
}

export default async function handler(req: NextApiRequest, res: NextApiResponseWithSocket) {
  const server = res.socket?.server as ManagedHttpServer | undefined;

  if (!server) {
    res.status(500).json({ ok: false, error: "No HTTP server on response socket." });
    return;
  }

  if (!server.io) {
    debugLog("Initializing socket.io server");

    const io = new IOServer<ClientToServerEvents, ServerToClientEvents>(server, {
      path: "/api/socket",
      addTrailingSlash: false,
      transports: ["websocket", "polling"],
    });

    server.io = io;
    ensureTicker(io);

    await setupRedisAdapter(io, server);

    io.on("connection", (socket) => {
      trackSocketConnected(socket.id);
      socket.data.correlationId = randomUUID();

      if (isDrainEnabled()) {
        const drain = getDrainStateSnapshot();
        opsLogger.warn("socket_connection_rejected_drain", {
          socketId: socket.id,
          activeSockets: drain.activeSockets,
          remainingGraceMs: drain.remainingGraceMs,
          reason: drain.reason,
        });
        emitError(socket, {
          code: "SERVER_ERROR",
          message: "Server is draining. Please reconnect shortly.",
          details: "NODE_DRAINING",
        });
        setTimeout(() => {
          socket.disconnect(true);
          trackSocketDisconnected(socket.id);
        }, 25);
        return;
      }

      opsLogger.info("socket_connected", {
        ...socketContext(socket),
        transport: socket.conn.transport.name,
      });
      debugLog("Client connected", socket.id);

      onTrackedEvent(socket, "auth:hello", async (payload, ack) => {
        const token = payload?.playerToken?.trim();
        if (!token) {
          recordSocketEventError("auth:hello", "NOT_AUTHENTICATED");
          const res: AuthAck = {
            playerId: null,
            playerToken: "",
            isHost: false,
          };
          socket.emit("auth:ack", res);
          ack?.(res);
          return;
        }

        const session = await getSession(token);
        socket.data.playerToken = token;
        socket.data.playerId = session.playerId;

        const reconnect = await reconnectSession(token, payload?.code);
        recordReconnect(Boolean(reconnect.room));
        recordAnalyticsReconnect(Boolean(reconnect.room));
        opsLogger.info("socket_auth_hello", {
          ...socketContext(socket),
          restoredRoom: reconnect.room?.code ?? null,
        });
        if (reconnect.room) {
          updateSocketRoomMembership(socket, reconnect.room.code);
          void emitRoomSnapshotToSocket(socket, reconnect.room.code, session.playerId);
          queueRoomBroadcast(io, reconnect.room.code, { players: true, phase: true });
        }

        const res: AuthAck = {
          playerId: session.playerId,
          playerToken: token,
          code: reconnect.room?.code,
          isHost: reconnect.room?.hostId === session.playerId,
        };

        socket.emit("auth:ack", res);
        ack?.(res);
      });

      onTrackedEvent(socket, "room:ping", () => {
        socket.emit("room:pong", {});
      });

      onTrackedEvent(socket, "room:create", async (payload, ack) => {
        const auth = requireAuth(socket);
        if (!auth) {
          emitAndAckRoomError(
            socket,
            ack,
            { code: "NOT_AUTHENTICATED", message: "Please reconnect." },
            "room:create"
          );
          return;
        }
        const ip = socketIp(socket);
        const rateError = await enforceSocketRateLimits(socket, "room:create", [
          {
            namespace: "socket:room:create:token",
            key: auth.playerToken,
            limit: 3,
            windowMs: 1000,
          },
          {
            namespace: "socket:room:create:ip",
            key: ip,
            limit: 10,
            windowMs: 5000,
          },
        ]);
        if (rateError) {
          emitAndAckRoomError(socket, ack, rateError, "room:create");
          return;
        }

        const requestId = payload?.requestId?.trim();
        const requestKey = requestId ? roomCreateRequestKey(auth.playerToken, requestId) : null;
        const existingAttempt = requestKey ? roomCreateRequestTracker.get(requestKey) : null;

        if (!existingAttempt) {
          handleLeave(io, socket);
        }

        const result = existingAttempt
          ? await existingAttempt
          : requestKey
            ? await rememberRoomCreateAttempt(
              requestKey,
              createRoom(auth.playerToken, payload?.nickname ?? "Host", {
                asSpectator: Boolean(payload?.asSpectator),
              })
            )
            : await createRoom(auth.playerToken, payload?.nickname ?? "Host", {
              asSpectator: Boolean(payload?.asSpectator),
            });
        if (!result.ok) {
          emitAndAckRoomError(socket, ack, result.error, "room:create");
          return;
        }

        updateSocketRoomMembership(socket, result.room.code);
        socket.emit("room:created", { code: result.room.code });
        ack?.(result);
        void emitRoomSnapshotToSocket(socket, result.room.code, auth.playerId);
        queueRoomBroadcast(io, result.room.code, { snapshot: true, players: true, phase: true });
      });

      onTrackedEvent(socket, "room:join", async (payload, ack) => {
        const auth = requireAuth(socket);
        if (!auth) {
          emitAndAckRoomError(
            socket,
            ack,
            { code: "NOT_AUTHENTICATED", message: "Please reconnect." },
            "room:join"
          );
          return;
        }
        const code = normalizeRoomCode(payload?.code ?? "");
        const ip = socketIp(socket);
        const joinScope = `${ip}:${auth.playerToken}`;

        const activeLock = await getTemporaryLock("socket:room:join:lockout", joinScope);
        if (activeLock) {
          const lockError = temporaryLockError(activeLock.retryAfterMs);
          opsLogger.warn("abuse_room_join_blocked", {
            ...socketContext(socket),
            eventName: "room:join",
            codeAttempt: code,
            retryAfterMs: activeLock.retryAfterMs,
            ip,
          });
          emitAndAckRoomError(socket, ack, lockError, "room:join");
          return;
        }

        const rateError = await enforceSocketRateLimits(socket, "room:join", [
          {
            namespace: "socket:room:join:token",
            key: auth.playerToken,
            limit: 8,
            windowMs: 5000,
          },
          {
            namespace: "socket:room:join:ip",
            key: ip,
            limit: 30,
            windowMs: 5000,
          },
          {
            namespace: "socket:room:join:ip_code",
            key: `${ip}:${code}`,
            limit: 12,
            windowMs: 5000,
          },
        ]);
        if (rateError) {
          emitAndAckRoomError(socket, ack, rateError, "room:join");
          return;
        }

        const currentCode = socket.data.roomCode as string | undefined;
        if (currentCode && currentCode !== code) {
          handleLeave(io, socket, currentCode);
        }

        const result = await joinRoom(code, auth.playerToken, payload?.nickname ?? "", {
          inviteCode: payload?.inviteCode,
          asSpectator: Boolean(payload?.asSpectator),
        });
        if (!result.ok) {
          if (result.error.code === "INVALID_CODE" || result.error.code === "ROOM_NOT_FOUND") {
            const counter = await incrementCounter(
              "socket:room:join:invalid",
              joinScope,
              ROOM_JOIN_FAILURE_WINDOW_MS
            );

            if (counter.count >= ROOM_JOIN_LOCK_THRESHOLD) {
              const multiplier = counter.count - ROOM_JOIN_LOCK_THRESHOLD + 1;
              const retryAfterMs = Math.min(
                ROOM_JOIN_LOCK_MAX_MS,
                ROOM_JOIN_LOCK_BASE_MS * multiplier
              );
              await setTemporaryLock(
                "socket:room:join:lockout",
                joinScope,
                "invalid_room_code",
                retryAfterMs
              );
              opsLogger.warn("abuse_room_join_lockout", {
                ...socketContext(socket),
                eventName: "room:join",
                codeAttempt: code,
                invalidAttempts: counter.count,
                retryAfterMs,
                ip,
              });
              emitAndAckRoomError(socket, ack, temporaryLockError(retryAfterMs), "room:join");
              return;
            }

            if (counter.count >= Math.max(1, ROOM_JOIN_LOCK_THRESHOLD - 1)) {
              opsLogger.warn("abuse_room_join_suspicious", {
                ...socketContext(socket),
                eventName: "room:join",
                codeAttempt: code,
                invalidAttempts: counter.count,
                threshold: ROOM_JOIN_LOCK_THRESHOLD,
                ip,
              });
            }
          }
          if (result.error.code === "JOIN_APPROVAL_PENDING") {
            queueRoomBroadcast(io, code, { snapshot: true, players: true });
          }
          emitAndAckRoomError(socket, ack, result.error, "room:join");
          return;
        }

        updateSocketRoomMembership(socket, result.room.code);
        socket.emit("room:joined", { code: result.room.code });
        ack?.(result);
        void emitRoomSnapshotToSocket(socket, result.room.code, auth.playerId);
        queueRoomBroadcast(io, result.room.code, { snapshot: true, players: true, phase: true });
      });

      onTrackedEvent(socket, "room:reviewJoinRequest", async (payload, ack) => {
        const authRoom = requireRoom(socket, payload?.code ?? "");
        if (!authRoom.ok) {
          emitAndAckRoomError(socket, ack, authRoom.error, "room:reviewJoinRequest");
          return;
        }
        const targetPlayerId = payload?.playerId ?? "";
        const result = await reviewJoinRequest(
          authRoom.code,
          authRoom.playerId,
          targetPlayerId,
          Boolean(payload?.approve)
        );
        if (!result.ok) {
          emitAndAckRoomError(socket, ack, result.error, "room:reviewJoinRequest");
          return;
        }
        ack?.(result);
        if (payload?.approve) {
          await bindPlayerSocketsToRoom(io, authRoom.code, targetPlayerId);
        }
        queueRoomBroadcast(io, authRoom.code, { snapshot: true, players: true, phase: true });
      });

      onTrackedEvent(socket, "room:leave", async (payload, ack) => {
        const code = payload?.code;
        const playerId = socket.data.playerId as string | undefined;

        if (!code || !playerId) {
          ack?.({ ok: true });
          return;
        }

        const room = await leaveRoom(code, playerId);

        updateSocketRoomMembership(socket, null);

        if (room) {
          queueRoomBroadcast(io, code, { snapshot: true, players: true, phase: true });
        }

        ack?.({ ok: true });
      });

      onTrackedEvent(socket, "player:updateNickname", async (payload, ack) => {
        const authRoom = requireRoom(socket, payload?.code ?? "");
        if (!authRoom.ok) {
          emitAndAckRoomError(socket, ack, authRoom.error, "player:updateNickname");
          return;
        }
        const result = await updateNickname(authRoom.code, authRoom.playerId, payload?.nickname ?? "");
        if (!result.ok) {
          emitAndAckRoomError(socket, ack, result.error, "player:updateNickname");
          return;
        }
        ack?.(result);
        queueRoomBroadcast(io, result.room.code, { snapshot: true, players: true, phase: true });
      });

      onTrackedEvent(socket, "quiz:select", async (payload, ack) => {
        const authRoom = requireRoom(socket, payload?.code ?? "");
        if (!authRoom.ok) {
          emitAndAckGameError(socket, ack, authRoom.error, "quiz:select");
          return;
        }
        const quizId = payload?.quizId?.trim();
        if (!quizId) {
          emitAndAckGameError(socket, ack, serverError("Invalid quiz."), "quiz:select");
          return;
        }
        const exists = await quizExists(quizId);
        if (!exists) {
          emitAndAckGameError(socket, ack, serverError("Quiz not found."), "quiz:select");
          return;
        }
        const result = await setSelectedQuiz(authRoom.code, authRoom.playerId, quizId);
        if (!result.ok) {
          emitAndAckGameError(socket, ack, result.error, "quiz:select");
          return;
        }
        ack?.(result);
        queueRoomBroadcast(io, authRoom.code, { snapshot: true, players: true, phase: true });
        const quiz = await loadQuizById(quizId);
        if (quiz) {
          io.to(authRoom.code).emit("quiz:selected", {
            quiz: { id: quiz.id, title: quiz.title, questionCount: quiz.questions.length },
          });
        }
      });

      onTrackedEvent(socket, "topic:select", async (payload, ack) => {
        const authRoom = requireRoom(socket, payload?.code ?? "");
        if (!authRoom.ok) {
          emitAndAckGameError(socket, ack, authRoom.error, "topic:select");
          return;
        }
        const topicId = payload?.topicId?.trim();
        const questionCount = Math.floor(payload?.questionCount ?? 0);
        if (!topicId) {
          emitAndAckGameError(socket, ack, serverError("Invalid topic."), "topic:select");
          return;
        }
        const topic = await getTopicPreview(topicId);
        if (!topic) {
          emitAndAckGameError(socket, ack, serverError("Topic not found."), "topic:select");
          return;
        }
        if (!isAllowedQuestionCount(questionCount, topic.questionCount)) {
          emitAndAckGameError(
            socket,
            ack,
            serverError("Invalid question count for this topic."),
            "topic:select"
          );
          return;
        }
        const result = await setSelectedTopic(
          authRoom.code,
          authRoom.playerId,
          topicId,
          questionCount
        );
        if (!result.ok) {
          emitAndAckGameError(socket, ack, result.error, "topic:select");
          return;
        }
        ack?.(result);
        queueRoomBroadcast(io, authRoom.code, { snapshot: true, players: true, phase: true });
        io.to(authRoom.code).emit("topic:selected", {
          topic: {
            id: topic.id,
            title: topic.title,
            questionCount,
            poolSize: topic.questionCount,
          },
        });
      });

      onTrackedEvent(socket, "game:updateSettings", async (payload, ack) => {
        const authRoom = requireRoom(socket, payload?.code ?? "");
        if (!authRoom.ok) {
          emitAndAckGameError(socket, ack, authRoom.error, "game:updateSettings");
          return;
        }
        const state = await getRoomState(authRoom.code);
        const result = await updateSettings(authRoom.code, authRoom.playerId, {
          questionDurationSec:
            payload?.questionDurationSec ?? state?.game.questionDurationSec ?? DEFAULT_QUESTION_DURATION_SEC,
          revealDurationSec:
            payload?.revealDurationSec ?? state?.game.revealDurationSec ?? DEFAULT_REVEAL_DURATION_SEC,
          scoringMode: payload?.scoringMode ?? state?.game.scoringMode ?? DEFAULT_SCORING_MODE,
          minPlayersToStart:
            payload?.minPlayersToStart ?? state?.game.minPlayersToStart ?? DEFAULT_MIN_PLAYERS_TO_START,
          lateJoinPolicy:
            payload?.lateJoinPolicy ?? state?.game.lateJoinPolicy ?? DEFAULT_LATE_JOIN_POLICY,
          roomPrivacy: payload?.roomPrivacy ?? state?.game.roomPrivacy ?? DEFAULT_ROOM_PRIVACY,
          hostApprovalRequired:
            payload?.hostApprovalRequired ??
            state?.game.hostApprovalRequired ??
            DEFAULT_HOST_APPROVAL_REQUIRED,
          inviteCode: payload?.inviteCode ?? state?.game.inviteCode ?? undefined,
          teamModeEnabled:
            payload?.teamModeEnabled ?? state?.game.teamModeEnabled ?? DEFAULT_TEAM_MODE_ENABLED,
          teamCount: payload?.teamCount ?? state?.game.teamCount ?? DEFAULT_TEAM_COUNT,
        });
        if (!result.ok) {
          emitAndAckGameError(socket, ack, result.error, "game:updateSettings");
          return;
        }
        ack?.(result);
        queueRoomBroadcast(io, authRoom.code, { snapshot: true, players: true, phase: true });
      });

      onTrackedEvent(socket, "team:assign", async (payload, ack) => {
        const authRoom = requireRoom(socket, payload?.code ?? "");
        if (!authRoom.ok) {
          emitAndAckGameError(socket, ack, authRoom.error, "team:assign");
          return;
        }
        const result = await assignPlayerTeam(
          authRoom.code,
          authRoom.playerId,
          payload?.playerId ?? "",
          payload?.teamId ?? null
        );
        if (!result.ok) {
          emitAndAckGameError(socket, ack, result.error, "team:assign");
          return;
        }
        ack?.(result);
        queueRoomBroadcast(io, authRoom.code, { snapshot: true, players: true });
      });

      onTrackedEvent(socket, "game:start", async (payload, ack) => {
        const authRoom = requireRoom(socket, payload?.code ?? "");
        if (!authRoom.ok) {
          emitAndAckGameError(socket, ack, authRoom.error, "game:start");
          return;
        }
        const ip = socketIp(socket);
        const startRateError = await enforceSocketRateLimits(socket, "game:start", [
          {
            namespace: "socket:game:start:token_room",
            key: `${authRoom.playerToken}:${authRoom.code}`,
            limit: 4,
            windowMs: 5000,
          },
          {
            namespace: "socket:game:start:ip_room",
            key: `${ip}:${authRoom.code}`,
            limit: 12,
            windowMs: 5000,
          },
        ]);
        if (startRateError) {
          emitAndAckGameError(socket, ack, startRateError, "game:start");
          return;
        }
        const state = await getRoomState(authRoom.code);
        if (!state) {
          emitAndAckGameError(socket, ack, serverError("Room not found."), "game:start");
          return;
        }
        const topicId = state.game.selectedTopicId;
        const quizId = state.game.selectedQuizId;
        if (!topicId && !quizId) {
          emitAndAckGameError(socket, ack, serverError("Select a topic first."), "game:start");
          return;
        }
        const quiz = topicId
          ? await createQuizFromTopic(topicId, state.game.selectedQuestionCount)
          : await loadQuizById(quizId!);
        if (!quiz) {
          emitAndAckGameError(socket, ack, serverError("Invalid topic selection."), "game:start");
          return;
        }
        const result = await startGame(authRoom.code, authRoom.playerId, quiz);
        if (!result.ok) {
          emitAndAckGameError(socket, ack, result.error, "game:start");
          return;
        }
        ack?.(result);
        queueRoomBroadcast(io, authRoom.code, { snapshot: true, players: true, phase: true });
      });

      onTrackedEvent(socket, "answer:submit", async (payload, ack) => {
        const authRoom = requireRoom(socket, payload?.code ?? "");
        if (!authRoom.ok) {
          emitAndAckGameError(socket, ack, authRoom.error, "answer:submit");
          return;
        }
        const ip = socketIp(socket);
        const answerRateError = await enforceSocketRateLimits(socket, "answer:submit", [
          {
            namespace: "socket:answer:submit:token_room",
            key: `${authRoom.playerToken}:${authRoom.code}`,
            limit: 6,
            windowMs: 1000,
          },
          {
            namespace: "socket:answer:submit:ip_room",
            key: `${ip}:${authRoom.code}`,
            limit: 20,
            windowMs: 1000,
          },
        ]);
        if (answerRateError) {
          emitAndAckGameError(socket, ack, answerRateError, "answer:submit");
          return;
        }
        const result = await submitAnswer(
          authRoom.code,
          authRoom.playerId,
          payload?.optionKey ?? ""
        );
        if (!result.ok) {
          emitAndAckGameError(socket, ack, result.error, "answer:submit");
          return;
        }
        ack?.(result);
        socket.emit("answer:accepted", {
          questionIndex: result.room.game.currentQuestionIndex,
        });
        queueRoomBroadcast(io, authRoom.code, { snapshot: true, phase: true });
      });

      onTrackedEvent(socket, "answer:clear", async (payload, ack) => {
        const authRoom = requireRoom(socket, payload?.code ?? "");
        if (!authRoom.ok) {
          emitAndAckGameError(socket, ack, authRoom.error, "answer:clear");
          return;
        }
        const ip = socketIp(socket);
        const answerRateError = await enforceSocketRateLimits(socket, "answer:submit", [
          {
            namespace: "socket:answer:submit:token_room",
            key: `${authRoom.playerToken}:${authRoom.code}`,
            limit: 6,
            windowMs: 1000,
          },
          {
            namespace: "socket:answer:submit:ip_room",
            key: `${ip}:${authRoom.code}`,
            limit: 20,
            windowMs: 1000,
          },
        ]);
        if (answerRateError) {
          emitAndAckGameError(socket, ack, answerRateError, "answer:clear");
          return;
        }
        const result = await clearAnswer(authRoom.code, authRoom.playerId);
        if (!result.ok) {
          emitAndAckGameError(socket, ack, result.error, "answer:clear");
          return;
        }
        ack?.(result);
        queueRoomBroadcast(io, authRoom.code, { snapshot: true, phase: true });
      });

      onTrackedEvent(socket, "game:next", async (payload, ack) => {
        const authRoom = requireRoom(socket, payload?.code ?? "");
        if (!authRoom.ok) {
          emitAndAckGameError(socket, ack, authRoom.error, "game:next");
          return;
        }
        const result = await advanceGame(authRoom.code, authRoom.playerId);
        if (!result.ok) {
          emitAndAckGameError(socket, ack, result.error, "game:next");
          return;
        }
        ack?.(result);
        queueRoomBroadcast(io, authRoom.code, { snapshot: true, players: true, phase: true });
      });

      onTrackedEvent(socket, "game:pause", async (payload, ack) => {
        const authRoom = requireRoom(socket, payload?.code ?? "");
        if (!authRoom.ok) {
          emitAndAckGameError(socket, ack, authRoom.error, "game:pause");
          return;
        }
        const result = await pauseGame(authRoom.code, authRoom.playerId);
        if (!result.ok) {
          emitAndAckGameError(socket, ack, result.error, "game:pause");
          return;
        }
        ack?.(result);
        queueRoomBroadcast(io, authRoom.code, { snapshot: true, phase: true });
      });

      onTrackedEvent(socket, "game:resume", async (payload, ack) => {
        const authRoom = requireRoom(socket, payload?.code ?? "");
        if (!authRoom.ok) {
          emitAndAckGameError(socket, ack, authRoom.error, "game:resume");
          return;
        }
        const result = await resumeGame(authRoom.code, authRoom.playerId);
        if (!result.ok) {
          emitAndAckGameError(socket, ack, result.error, "game:resume");
          return;
        }
        ack?.(result);
        queueRoomBroadcast(io, authRoom.code, { snapshot: true, phase: true });
      });

      onTrackedEvent(socket, "game:restart", async (payload, ack) => {
        const authRoom = requireRoom(socket, payload?.code ?? "");
        if (!authRoom.ok) {
          emitAndAckGameError(socket, ack, authRoom.error, "game:restart");
          return;
        }
        const result = await restartGame(authRoom.code, authRoom.playerId);
        if (!result.ok) {
          emitAndAckGameError(socket, ack, result.error, "game:restart");
          return;
        }
        ack?.(result);
        queueRoomBroadcast(io, authRoom.code, { snapshot: true, players: true, phase: true });
      });

      onTrackedEvent(socket, "game:quickReset", async (payload, ack) => {
        const authRoom = requireRoom(socket, payload?.code ?? "");
        if (!authRoom.ok) {
          emitAndAckGameError(socket, ack, authRoom.error, "game:quickReset");
          return;
        }
        const result = await quickResetGame(authRoom.code, authRoom.playerId);
        if (!result.ok) {
          emitAndAckGameError(socket, ack, result.error, "game:quickReset");
          return;
        }
        ack?.(result);
        queueRoomBroadcast(io, authRoom.code, { snapshot: true, players: true, phase: true });
      });

      onTrackedEvent(socket, "game:rematchVote", async (payload, ack) => {
        const authRoom = requireRoom(socket, payload?.code ?? "");
        if (!authRoom.ok) {
          emitAndAckGameError(socket, ack, authRoom.error, "game:rematchVote");
          return;
        }
        const wantsRematch = Boolean(payload?.vote);
        const state = wantsRematch ? await getRoomState(authRoom.code) : null;
        const freshQuiz = state?.game.selectedTopicId
          ? await createQuizFromTopic(
              state.game.selectedTopicId,
              state.game.selectedQuestionCount
            )
          : undefined;
        if (state?.game.selectedTopicId && !freshQuiz) {
          emitAndAckGameError(
            socket,
            ack,
            serverError("Could not build a fresh game from this topic."),
            "game:rematchVote"
          );
          return;
        }
        const result = await voteRematch(
          authRoom.code,
          authRoom.playerId,
          wantsRematch,
          freshQuiz ?? undefined
        );
        if (!result.ok) {
          emitAndAckGameError(socket, ack, result.error, "game:rematchVote");
          return;
        }
        ack?.(result);
        queueRoomBroadcast(io, authRoom.code, { snapshot: true, players: true, phase: true });
      });

      onTrackedEvent(socket, "game:end", async (payload, ack) => {
        const authRoom = requireRoom(socket, payload?.code ?? "");
        if (!authRoom.ok) {
          emitAndAckGameError(socket, ack, authRoom.error, "game:end");
          return;
        }
        const result = await endGame(authRoom.code, authRoom.playerId);
        if (!result.ok) {
          emitAndAckGameError(socket, ack, result.error, "game:end");
          return;
        }
        ack?.(result);
        queueRoomBroadcast(io, authRoom.code, { snapshot: true, phase: true });
      });

      onTrackedEvent(socket, "room:kick", async (payload, ack) => {
        const authRoom = requireRoom(socket, payload?.code ?? "");
        if (!authRoom.ok) {
          emitAndAckRoomError(socket, ack, authRoom.error, "room:kick");
          return;
        }
        const targetPlayerId = payload?.playerId ?? "";
        const result = await kickPlayer(authRoom.code, authRoom.playerId, targetPlayerId);
        if (!result.ok) {
          emitAndAckRoomError(socket, ack, result.error, "room:kick");
          return;
        }
        await unbindPlayerSocketsFromRoom(io, authRoom.code, targetPlayerId, {
          code: "FORBIDDEN",
          message: "You were removed from this room by the host.",
        });
        ack?.(result);
        queueRoomBroadcast(io, authRoom.code, { snapshot: true, players: true, phase: true });
      });

      onTrackedEvent(socket, "room:ban", async (payload, ack) => {
        const authRoom = requireRoom(socket, payload?.code ?? "");
        if (!authRoom.ok) {
          emitAndAckRoomError(socket, ack, authRoom.error, "room:ban");
          return;
        }
        const targetPlayerId = payload?.playerId ?? "";
        const result = await banPlayer(authRoom.code, authRoom.playerId, targetPlayerId);
        if (!result.ok) {
          emitAndAckRoomError(socket, ack, result.error, "room:ban");
          return;
        }
        await unbindPlayerSocketsFromRoom(io, authRoom.code, targetPlayerId, {
          code: "FORBIDDEN",
          message: "You were banned from this room by the host.",
        });
        ack?.(result);
        queueRoomBroadcast(io, authRoom.code, { snapshot: true, players: true, phase: true });
      });

      socket.on("disconnect", () => {
        trackSocketDisconnected(socket.id);
        recordSocketEventAttempt("disconnect");
        debugLog("Client disconnected", socket.id);
        opsLogger.info("socket_disconnected", socketContext(socket));
        const roomCode = socket.data.roomCode as string | undefined;
        const playerId = socket.data.playerId as string | undefined;
        const phase = roomCode ? roomTickMeta.get(roomCode)?.phase : undefined;
        recordAnalyticsDisconnect(
          phase === "lobby" ||
            phase === "countdown" ||
            phase === "question" ||
            phase === "locked" ||
            phase === "reveal" ||
            phase === "leaderboard" ||
            phase === "finished"
            ? phase
            : "unknown"
        );
        if (roomCode && playerId) {
          roomSocketTracker.clearSocket(socket.id);
          void setPlayerConnection(roomCode, playerId, false).then((room) => {
            if (room) {
              queueRoomBroadcast(io, room.code, { snapshot: true, players: true, phase: true });
            }
          }).catch((err) => {
            opsLogger.error("socket_disconnect_update_failed", {
              ...socketContext(socket),
              error: err,
            });
          });
        } else {
          roomSocketTracker.clearSocket(socket.id);
        }
      });
    });
  }

  res.status(200).json({ ok: true });
}
