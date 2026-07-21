import { randomUUID } from "crypto";
import http from "http";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { io as ioClient, type Socket } from "socket.io-client";
import type { NextApiRequest } from "next";
import type { RoomAck, ServerToClientEvents, ClientToServerEvents } from "../../src/lib/realtime/events";
import socketHandler from "../../src/pages/api/socket";
import {
  registerUserForPlayer,
  resetIdentityStoreForTests,
} from "../../src/lib/identity/service";
import { forceRefreshQuizCache } from "../../src/lib/quizzes/cache";
import { getSession } from "../../src/lib/rooms/engine";
import { roomStore } from "../../src/lib/rooms/store";
import { resetDistributedControlsForTests } from "../../src/lib/security/distributedControls";

type ManagedServer = http.Server & {
  io?: { close: (cb: () => void) => void };
  redisAdapterReady?: boolean;
};

const TEST_TIMEOUT_MS = 6_000;
const mutableEnv = process.env as Record<string, string | undefined>;

let server: ManagedServer;
let baseUrl = "";
const sockets: Array<Socket<ServerToClientEvents, ClientToServerEvents>> = [];
const tempQuizIds: string[] = [];

async function clearRooms() {
  const codes = await roomStore.listRoomCodes();
  await Promise.all(codes.map((code) => roomStore.deleteRoom(code)));
}

async function bootstrapSocketServer(targetServer: ManagedServer) {
  await socketHandler(
    {} as NextApiRequest,
    {
      socket: { server: targetServer },
      status() {
        return this;
      },
      json() {
        return this;
      },
    } as never
  );
}

async function startServer() {
  server = http.createServer((_, res) => {
    res.statusCode = 200;
    res.end("ok");
  }) as ManagedServer;

  await bootstrapSocketServer(server);

  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", () => resolve());
  });

  const address = server.address();
  if (!address || typeof address === "string") {
    throw new Error("Failed to resolve test server address.");
  }

  baseUrl = `http://127.0.0.1:${address.port}`;
}

async function stopServer() {
  for (const socket of sockets.splice(0)) {
    socket.disconnect();
  }

  await new Promise<void>((resolve) => {
    if (!server.io) {
      resolve();
      return;
    }
    server.io.close(() => resolve());
  });

  await new Promise<void>((resolve) => {
    if (!server.listening) {
      resolve();
      return;
    }
    server.close(() => resolve());
  });
}

async function connectClient() {
  const socket = ioClient(baseUrl, {
    path: "/api/socket",
    transports: ["websocket"],
    forceNew: true,
    reconnection: false,
  });

  await new Promise<void>((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error("connect timeout")), TEST_TIMEOUT_MS);
    socket.once("connect", () => {
      clearTimeout(timeout);
      resolve();
    });
    socket.once("connect_error", (err) => {
      clearTimeout(timeout);
      reject(err);
    });
  });

  sockets.push(socket);
  return socket;
}

function emitAck<T>(
  socket: Socket<ServerToClientEvents, ClientToServerEvents>,
  event: string,
  payload: unknown,
  timeoutMs = TEST_TIMEOUT_MS
) {
  return new Promise<T>((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error(`${event} ack timeout`)), timeoutMs);
    const emit = socket.emit.bind(socket) as unknown as (
      emittedEvent: string,
      emittedPayload: unknown,
      ack: (value: T) => void
    ) => void;
    emit(event, payload, (ack: T) => {
      clearTimeout(timeout);
      resolve(ack);
    });
  });
}

function waitForEvent<T>(
  socket: Socket<ServerToClientEvents, ClientToServerEvents>,
  event: string,
  predicate: (payload: T) => boolean,
  timeoutMs = TEST_TIMEOUT_MS
) {
  return new Promise<T>((resolve, reject) => {
    const timeout = setTimeout(() => {
      socket.off(event as never, onEvent as never);
      reject(new Error(`timeout waiting for ${event}`));
    }, timeoutMs);

    function onEvent(payload: T) {
      if (!predicate(payload)) return;
      clearTimeout(timeout);
      socket.off(event as never, onEvent as never);
      resolve(payload);
    }

    socket.on(event as never, onEvent as never);
  });
}

async function auth(socket: Socket<ServerToClientEvents, ClientToServerEvents>) {
  const token = randomUUID();
  const ack = await emitAck<{ playerId: string | null }>(socket, "auth:hello", {
    playerToken: token,
  });
  expect(ack.playerId).toBeTruthy();
  return token;
}

async function createSingleQuestionQuizFixture() {
  const quizId = `it-${randomUUID()}`;
  const { writeQuizToStore } = await import("../../src/lib/quizzes/store");
  await writeQuizToStore({
    id: quizId,
    title: "Integration Quiz",
    version: 2,
    questions: [
      {
        id: "q1",
        prompt: "Pergunta de teste",
        options: [
          { id: "A", text: "A" },
          { id: "B", text: "B" },
        ],
        correctOptionId: "A",
        image: null,
      },
    ],
  });
  tempQuizIds.push(quizId);
  await forceRefreshQuizCache();
  return quizId;
}

beforeEach(async () => {
  mutableEnv.NODE_ENV = "development";
  process.env.DISABLE_SOCKET_TICKER = "1";
  process.env.ROOM_JOIN_FAILURE_WINDOW_MS = "60000";
  process.env.ROOM_JOIN_LOCK_THRESHOLD = "3";
  process.env.ROOM_JOIN_LOCK_BASE_MS = "1500";
  process.env.ROOM_JOIN_LOCK_MAX_MS = "8000";
  await clearRooms();
  await resetIdentityStoreForTests();
  await resetDistributedControlsForTests();
  await startServer();
});

afterEach(async () => {
  await stopServer();
  await clearRooms();
  await resetIdentityStoreForTests();
  const { deleteQuizFromStore } = await import("../../src/lib/quizzes/store");
  for (const quizId of tempQuizIds.splice(0)) {
    await deleteQuizFromStore(quizId);
  }
  delete process.env.DISABLE_SOCKET_TICKER;
  delete process.env.ROOM_JOIN_FAILURE_WINDOW_MS;
  delete process.env.ROOM_JOIN_LOCK_THRESHOLD;
  delete process.env.ROOM_JOIN_LOCK_BASE_MS;
  delete process.env.ROOM_JOIN_LOCK_MAX_MS;
});

describe("socket integration", () => {
  it("selects a topic pool and starts a capped random game snapshot", async () => {
    const host = await connectClient();
    const player = await connectClient();
    await auth(host);
    await auth(player);

    const createAck = await emitAck<RoomAck>(host, "room:create", { nickname: "Host" });
    expect(createAck.ok).toBe(true);
    if (!createAck.ok) return;
    const code = createAck.room.code;

    const joinAck = await emitAck<RoomAck>(player, "room:join", { code, nickname: "Player" });
    expect(joinAck.ok).toBe(true);

    const selected = await emitAck<RoomAck>(host, "topic:select", {
      code,
      topicId: "universo",
      questionCount: 5,
    });
    expect(selected.ok).toBe(true);
    if (!selected.ok) return;
    expect(selected.room.game.selectedTopicId).toBe("universo");
    expect(selected.room.game.selectedQuestionCount).toBe(5);

    const started = await emitAck<RoomAck>(host, "game:start", { code });
    expect(started.ok).toBe(true);
    if (!started.ok) return;
    expect(started.room.game.phase).toBe("countdown");
    expect(started.room.game.questionCount).toBe(5);
    expect(started.room.game.quizId).toBe("topic:universo");
  });

  it("runs auth -> room -> game flow through finished phase with coherent snapshots", async () => {
    const quizId = await createSingleQuestionQuizFixture();
    const host = await connectClient();
    const player = await connectClient();

    await auth(host);
    await auth(player);

    const phasesFromSnapshot: string[] = [];
    host.on("room:snapshot", (payload) => {
      phasesFromSnapshot.push(payload.room.game.phase);
    });

    const createAck = await emitAck<RoomAck>(host, "room:create", { nickname: "Host" });
    expect(createAck.ok).toBe(true);
    if (!createAck.ok) return;
    const code = createAck.room.code;

    const joinAck = await emitAck<RoomAck>(player, "room:join", { code, nickname: "Player" });
    expect(joinAck.ok).toBe(true);

    const selectAck = await emitAck<RoomAck>(host, "quiz:select", { code, quizId });
    if (!selectAck.ok) {
      throw new Error(`quiz:select failed: ${JSON.stringify(selectAck.error)}`);
    }

    const startAck = await emitAck<RoomAck>(host, "game:start", { code });
    expect(startAck.ok).toBe(true);

    const questionAck = await emitAck<RoomAck>(host, "game:next", { code });
    expect(questionAck.ok).toBe(true);

    const acceptedPromise = waitForEvent<{ questionIndex: number }>(
      player,
      "answer:accepted",
      () => true
    );
    const answerAck = await emitAck<RoomAck>(player, "answer:submit", {
      code,
      questionIndex: 0,
      optionKey: "A",
    });
    expect(answerAck.ok).toBe(true);
    await acceptedPromise;

    const lockedAck = await emitAck<RoomAck>(host, "game:next", { code });
    expect(lockedAck.ok).toBe(true);

    const revealAck = await emitAck<RoomAck>(host, "game:next", { code });
    expect(revealAck.ok).toBe(true);

    await new Promise((resolve) => setTimeout(resolve, 850));
    const leaderboardAck = await emitAck<RoomAck>(host, "game:next", { code });
    expect(leaderboardAck.ok).toBe(true);

    const finishedPhase = waitForEvent<{ phase: string }>(
      host,
      "game:phase",
      (payload) => payload.phase === "finished"
    );
    const finishAck = await emitAck<RoomAck>(host, "game:next", { code });
    expect(finishAck.ok).toBe(true);
    if (finishAck.ok) {
      expect(finishAck.room.game.phase).toBe("finished");
    }

    await finishedPhase;
    await new Promise((resolve) => setTimeout(resolve, 50));

    const observed = new Set(phasesFromSnapshot);
    expect(observed.has("countdown")).toBe(true);
    expect(observed.has("question")).toBe(true);
    expect(observed.has("locked")).toBe(true);
    expect(observed.has("reveal")).toBe(true);
    expect(observed.has("leaderboard")).toBe(true);
    expect(observed.has("finished")).toBe(true);
  });

  it("always acks rate-limited paths and emits game errors for invalid actions", async () => {
    const quizId = await createSingleQuestionQuizFixture();
    const spammer = await connectClient();
    await auth(spammer);

    const roomCreates: RoomAck[] = [];
    for (let i = 0; i < 4; i += 1) {
      roomCreates.push(await emitAck<RoomAck>(spammer, "room:create", { nickname: `Spam ${i}` }));
    }
    expect(roomCreates[3].ok).toBe(false);
    expect(!roomCreates[3].ok && roomCreates[3].error.code).toBe("RATE_LIMITED");
    expect(!roomCreates[3].ok && roomCreates[3].error.retryAfterMs).toBeGreaterThan(0);

    const host = await connectClient();
    const player = await connectClient();
    await auth(host);
    await auth(player);

    const createAck = await emitAck<RoomAck>(host, "room:create", { nickname: "Host" });
    expect(createAck.ok).toBe(true);
    if (!createAck.ok) return;

    const code = createAck.room.code;
    const joinAck = await emitAck<RoomAck>(player, "room:join", { code, nickname: "Player" });
    expect(joinAck.ok).toBe(true);

    const invalidStartError = waitForEvent<{ code: string; message: string }>(
      player,
      "game:error",
      () => true
    );
    const invalidStartAck = await emitAck<RoomAck>(player, "game:start", { code });
    expect(invalidStartAck.ok).toBe(false);
    const invalidStartPayload = await invalidStartError;
    expect(invalidStartPayload.code).toBe("SERVER_ERROR");

    const selectAck = await emitAck<RoomAck>(host, "quiz:select", { code, quizId });
    if (!selectAck.ok) {
      throw new Error(`quiz:select failed: ${JSON.stringify(selectAck.error)}`);
    }
    const startAck = await emitAck<RoomAck>(host, "game:start", { code });
    expect(startAck.ok).toBe(true);
    const questionAck = await emitAck<RoomAck>(host, "game:next", { code });
    expect(questionAck.ok).toBe(true);

    const answerAcks: RoomAck[] = [];
    for (let i = 0; i < 7; i += 1) {
      answerAcks.push(
        await emitAck<RoomAck>(player, "answer:submit", {
          code,
          questionIndex: 0,
          optionKey: "A",
        })
      );
    }

    const limitedAck = answerAcks.find(
      (ack) => !ack.ok && ack.error.code === "RATE_LIMITED"
    );
    expect(limitedAck).toBeTruthy();
    if (limitedAck && !limitedAck.ok) {
      expect(limitedAck.error.retryAfterMs).toBeGreaterThan(0);
    }
  });

  it("dedupes retried room:create requests that reuse the same request id", async () => {
    const host = await connectClient();
    await auth(host);

    const first = await emitAck<RoomAck>(host, "room:create", {
      nickname: "Host",
      requestId: "req-1",
    });
    const second = await emitAck<RoomAck>(host, "room:create", {
      nickname: "Host",
      requestId: "req-1",
    });

    expect(first.ok).toBe(true);
    expect(second.ok).toBe(true);
    if (!first.ok || !second.ok) return;

    expect(second.room.code).toBe(first.room.code);
    expect(await roomStore.listRoomCodes()).toHaveLength(1);
  });

  it("temporarily locks room join after repeated invalid room code attempts", async () => {
    const player = await connectClient();
    await auth(player);

    const attempts: RoomAck[] = [];
    for (let i = 0; i < 5; i += 1) {
      attempts.push(
        await emitAck<RoomAck>(player, "room:join", { code: "ZZZZ", nickname: "Player" })
      );
    }

    const lockedAck = attempts.find(
      (ack) => !ack.ok && ack.error.code === "TEMPORARY_LOCKED"
    );
    expect(lockedAck).toBeTruthy();
    if (lockedAck && !lockedAck.ok) {
      expect(lockedAck.error.retryAfterMs).toBeGreaterThan(0);
    }
  });

  it("supports mixed guest and authenticated players in the same room", async () => {
    const authHost = await connectClient();
    const guestPlayer = await connectClient();
    const authToken = await auth(authHost);
    await auth(guestPlayer);

    const authSession = await getSession(authToken);
    const register = await registerUserForPlayer({
      playerId: authSession.playerId,
      email: `host-${randomUUID()}@example.com`,
      password: "strong-password-123",
      displayName: "Auth Host",
    });
    expect(register.ok).toBe(true);

    const createAck = await emitAck<RoomAck>(authHost, "room:create", { nickname: "Auth Host" });
    expect(createAck.ok).toBe(true);
    if (!createAck.ok) return;

    const joinAck = await emitAck<RoomAck>(guestPlayer, "room:join", {
      code: createAck.room.code,
      nickname: "Guest Player",
    });
    expect(joinAck.ok).toBe(true);
    if (!joinAck.ok) return;

    const playerNames = joinAck.room.players.map((player) => player.nickname);
    expect(playerNames).toContain("Auth Host");
    expect(playerNames).toContain("Guest Player");
  });

  it("supports host approval, spectator late joins, team mode, and rematch vote flow", async () => {
    const quizId = await createSingleQuestionQuizFixture();
    const host = await connectClient();
    const player = await connectClient();
    const lateJoiner = await connectClient();

    const hostToken = await auth(host);
    const playerToken = await auth(player);
    await auth(lateJoiner);

    const playerSession = await getSession(playerToken);

    const createAck = await emitAck<RoomAck>(host, "room:create", { nickname: "Host" });
    expect(createAck.ok).toBe(true);
    if (!createAck.ok) return;
    const code = createAck.room.code;

    const settingsAck = await emitAck<RoomAck>(host, "game:updateSettings", {
      code,
      hostApprovalRequired: true,
      teamModeEnabled: true,
      teamCount: 2,
      lateJoinPolicy: "spectator",
    });
    expect(settingsAck.ok).toBe(true);

    const pendingJoin = await emitAck<RoomAck>(player, "room:join", {
      code,
      nickname: "Player",
    });
    expect(pendingJoin.ok).toBe(false);
    expect(!pendingJoin.ok && pendingJoin.error.code).toBe("JOIN_APPROVAL_PENDING");

    const joinedPromise = waitForEvent<{ code: string }>(player, "room:joined", () => true);
    const approveAck = await emitAck<RoomAck>(host, "room:reviewJoinRequest", {
      code,
      playerId: playerSession.playerId,
      approve: true,
    });
    expect(approveAck.ok).toBe(true);
    await joinedPromise;

    const disableApprovalAck = await emitAck<RoomAck>(host, "game:updateSettings", {
      code,
      hostApprovalRequired: false,
    });
    expect(disableApprovalAck.ok).toBe(true);

    const assignHostTeam = await emitAck<RoomAck>(host, "team:assign", {
      code,
      playerId: (await getSession(hostToken)).playerId,
      teamId: "A",
    });
    expect(assignHostTeam.ok).toBe(true);
    const assignPlayerTeam = await emitAck<RoomAck>(host, "team:assign", {
      code,
      playerId: playerSession.playerId,
      teamId: "B",
    });
    expect(assignPlayerTeam.ok).toBe(true);

    const selectAck = await emitAck<RoomAck>(host, "quiz:select", { code, quizId });
    if (!selectAck.ok) {
      throw new Error(`quiz:select failed: ${JSON.stringify(selectAck.error)}`);
    }
    const startAck = await emitAck<RoomAck>(host, "game:start", { code });
    expect(startAck.ok).toBe(true);
    const questionAck = await emitAck<RoomAck>(host, "game:next", { code });
    expect(questionAck.ok).toBe(true);

    const lateJoinAck = await emitAck<RoomAck>(lateJoiner, "room:join", {
      code,
      nickname: "Late",
    });
    expect(lateJoinAck.ok).toBe(true);
    if (!lateJoinAck.ok) return;
    const latePlayer = lateJoinAck.room.players.find((entry) => entry.nickname.includes("Late"));
    expect(latePlayer?.role).toBe("spectator");

    const lateAnswerAck = await emitAck<RoomAck>(lateJoiner, "answer:submit", {
      code,
      questionIndex: 0,
      optionKey: "A",
    });
    expect(lateAnswerAck.ok).toBe(false);
    expect(!lateAnswerAck.ok && lateAnswerAck.error.code).toBe("FORBIDDEN");

    const hostAnswer = await emitAck<RoomAck>(host, "answer:submit", {
      code,
      questionIndex: 0,
      optionKey: "A",
    });
    expect(hostAnswer.ok).toBe(true);
    const playerAnswer = await emitAck<RoomAck>(player, "answer:submit", {
      code,
      questionIndex: 0,
      optionKey: "A",
    });
    expect(playerAnswer.ok).toBe(true);

    let reachedFinished = false;
    for (let i = 0; i < 6; i += 1) {
      const nextAck = await emitAck<RoomAck>(host, "game:next", { code });
      if (!nextAck.ok && nextAck.error.code === "TOO_EARLY") {
        await new Promise((resolve) => setTimeout(resolve, 850));
        continue;
      }
      expect(nextAck.ok).toBe(true);
      if (nextAck.ok && nextAck.room.game.phase === "finished") {
        reachedFinished = true;
        break;
      }
    }
    expect(reachedFinished).toBe(true);

    const rematchVoteHost = await emitAck<RoomAck>(host, "game:rematchVote", { code, vote: true });
    expect(rematchVoteHost.ok).toBe(true);
    const rematchVotePlayer = await emitAck<RoomAck>(player, "game:rematchVote", {
      code,
      vote: true,
    });
    expect(rematchVotePlayer.ok).toBe(true);
    if (rematchVotePlayer.ok) {
      expect(rematchVotePlayer.room.game.phase).toBe("countdown");
    }
  });
});
