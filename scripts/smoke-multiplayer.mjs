import { io } from "socket.io-client";
import crypto from "crypto";

const baseUrl = process.env.SOCKET_URL ?? "http://127.0.0.1:31001";
const CONNECT_TIMEOUT_MS = 8000;
const ACK_TIMEOUT_MS = 8000;
const MATCH_TIMEOUT_MS = 120000;

function log(message) {
  console.log(`[smoke-multiplayer] ${message}`);
}

async function warmSocketServer() {
  await fetch(`${baseUrl}/api/socket`);
}

function randomToken() {
  return crypto.randomUUID();
}

async function fetchQuizId() {
  const res = await fetch(`${baseUrl}/api/quizzes`);
  if (!res.ok) throw new Error(`Failed to fetch quizzes: ${res.status}`);
  const data = await res.json();
  const quizzes = Array.isArray(data) ? data : data?.quizzes;
  if (!Array.isArray(quizzes)) {
    throw new Error("Unexpected /api/quizzes response shape.");
  }
  const quiz = [...quizzes]
    .filter((entry) => entry && typeof entry.id === "string")
    .sort((a, b) => (a.questionCount ?? 0) - (b.questionCount ?? 0))[0];
  if (!quiz?.id) throw new Error("No quizzes found in /api/quizzes.");
  return quiz.id;
}

function connectClient(label, nickname) {
  const socket = io(baseUrl, {
    path: "/api/socket",
    transports: ["websocket", "polling"],
  });

  const token = randomToken();

  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => {
      reject(new Error(`${label} timed out connecting`));
    }, CONNECT_TIMEOUT_MS);

    socket.on("connect", () => {
      socket.emit(
        "auth:hello",
        { playerToken: token, nickname },
        (ack) => {
          clearTimeout(timeout);
          if (!ack?.playerId) {
            reject(new Error(`${label} auth failed`));
            return;
          }
          resolve({ socket, token, playerId: ack.playerId });
        }
      );
    });

    socket.on("connect_error", (err) => {
      clearTimeout(timeout);
      reject(err);
    });
  });
}

function emitAck(socket, event, payload) {
  return new Promise((resolve) => {
    const timeout = setTimeout(() => {
      resolve({ ok: false, error: { code: "ACK_TIMEOUT", message: `${event} ack timeout` } });
    }, ACK_TIMEOUT_MS);
    socket.emit(event, payload, (ack) => {
      clearTimeout(timeout);
      resolve(ack);
    });
  });
}

async function safeCleanup(clients, code) {
  for (const client of clients) {
    try {
      if (code) {
        await emitAck(client.socket, "room:leave", { code });
      }
    } catch {
      // ignore cleanup errors
    } finally {
      client.socket.disconnect();
    }
  }
}

async function main() {
  const clients = [];
  let code = null;

  try {
    await warmSocketServer();
    const quizId = await fetchQuizId();
    log(`using quiz ${quizId}`);

    const host = await connectClient("host", "Host");
    clients.push(host);
    const createAck = await emitAck(host.socket, "room:create", { nickname: "Host" });

    if (!createAck?.ok) {
      throw new Error(`Create failed: ${JSON.stringify(createAck.error)}`);
    }

    code = createAck.room.code;
    log(`room:create ok -> ${code}`);

    const alice = await connectClient("alice", "Alice");
    const bob = await connectClient("bob", "Bob");
    const spectator = await connectClient("spectator", "Spectator");
    clients.push(alice, bob);
    clients.push(spectator);

    const settingsAck = await emitAck(host.socket, "game:updateSettings", {
      code,
      questionDurationSec: 5,
      revealDurationSec: 3,
      scoringMode: "speed",
      minPlayersToStart: 2,
      lateJoinPolicy: "spectator",
      roomPrivacy: "invite_only",
      inviteCode: "SMOKE1",
      hostApprovalRequired: false,
      teamModeEnabled: true,
      teamCount: 2,
    });
    if (!settingsAck?.ok) throw new Error("game:updateSettings failed");

    const joinA = await emitAck(alice.socket, "room:join", {
      code,
      nickname: "Alice",
      inviteCode: "SMOKE1",
    });
    const joinB = await emitAck(bob.socket, "room:join", {
      code,
      nickname: "Bob",
      inviteCode: "SMOKE1",
    });
    if (!joinA?.ok || !joinB?.ok) throw new Error("room:join failed");

    if (!(await emitAck(host.socket, "team:assign", { code, playerId: host.playerId, teamId: "A" }))?.ok) {
      throw new Error("team:assign host failed");
    }
    if (!(await emitAck(host.socket, "team:assign", { code, playerId: alice.playerId, teamId: "A" }))?.ok) {
      throw new Error("team:assign alice failed");
    }
    if (!(await emitAck(host.socket, "team:assign", { code, playerId: bob.playerId, teamId: "B" }))?.ok) {
      throw new Error("team:assign bob failed");
    }

    const selectQuizAck = await emitAck(host.socket, "quiz:select", { code, quizId });
    if (!selectQuizAck?.ok) throw new Error("quiz:select failed");

    const startAck = await emitAck(host.socket, "game:start", { code });
    if (!startAck?.ok) throw new Error("game:start failed");

    let latestRoom = null;
    let snapshotEvents = 0;
    let phaseEvents = 0;
    let answerAcceptedEvents = 0;
    let lastAdvanceAt = 0;
    const submittedKeys = new Set();
    let spectatorJoined = false;
    let spectatorAnswerBlocked = false;

    host.socket.on("room:snapshot", (payload) => {
      if (payload?.room?.code !== code) return;
      latestRoom = payload.room;
      snapshotEvents += 1;
    });
    host.socket.on("game:phase", () => {
      phaseEvents += 1;
    });
    alice.socket.on("answer:accepted", () => {
      answerAcceptedEvents += 1;
    });
    bob.socket.on("answer:accepted", () => {
      answerAcceptedEvents += 1;
    });

    let finished = false;
    const startAt = Date.now();

    while (!finished && Date.now() - startAt < MATCH_TIMEOUT_MS) {
      const room = latestRoom;
      if (room) {
        const phase = room.game.phase;
        const questionIndex = room.game.currentQuestionIndex;

        if (phase === "question") {
          if (!spectatorJoined) {
            spectatorJoined = true;
            const spectatorJoinAck = await emitAck(spectator.socket, "room:join", {
              code,
              nickname: "Spectator",
              inviteCode: "SMOKE1",
            });
            if (!spectatorJoinAck?.ok) {
              throw new Error(`spectator join failed: ${JSON.stringify(spectatorJoinAck)}`);
            }
            const spectatorRole = spectatorJoinAck.room.players.find(
              (player) => player.id === spectator.playerId
            )?.role;
            if (spectatorRole !== "spectator") {
              throw new Error(`expected spectator role, got ${spectatorRole ?? "missing"}`);
            }
            const spectatorAnswerAck = await emitAck(spectator.socket, "answer:submit", {
              code,
              questionIndex,
              optionKey: "A",
            });
            spectatorAnswerBlocked =
              !spectatorAnswerAck?.ok && spectatorAnswerAck?.error?.code === "FORBIDDEN";
          }
          const options = room.game.question?.options ?? [];
          for (const player of [alice, bob]) {
            if (options.length === 0) continue;
            const key = `${player.playerId}:${questionIndex}`;
            if (submittedKeys.has(key)) continue;
            const option = options[Math.floor(Math.random() * options.length)];
            submittedKeys.add(key);
            const answerAck = await emitAck(player.socket, "answer:submit", {
              code,
              questionIndex,
              optionKey: option.id,
            });
            if (!answerAck?.ok && answerAck?.error?.code !== "QUESTION_CLOSED") {
              throw new Error(
                `answer:submit failed for ${player.playerId}: ${JSON.stringify(answerAck)}`
              );
            }
          }
        } else if (
          phase === "countdown" ||
          phase === "locked" ||
          phase === "reveal" ||
          phase === "leaderboard"
        ) {
          const now = Date.now();
          if (now - lastAdvanceAt > 300) {
            lastAdvanceAt = now;
            const nextAck = await emitAck(host.socket, "game:next", { code });
            if (!nextAck?.ok && nextAck?.error?.code !== "TOO_EARLY") {
              throw new Error(`game:next failed: ${JSON.stringify(nextAck)}`);
            }
          }
        } else if (phase === "finished") {
          finished = true;
        }
      }

      await new Promise((r) => setTimeout(r, 200));
    }

    if (!finished) {
      throw new Error("Game did not finish in time.");
    }
    if (snapshotEvents === 0) {
      throw new Error("No room:snapshot events received.");
    }
    if (phaseEvents === 0) {
      throw new Error("No game:phase events received.");
    }
    if (answerAcceptedEvents === 0) {
      throw new Error("No answer:accepted events received.");
    }
    if (!spectatorJoined || !spectatorAnswerBlocked) {
      throw new Error("Expanded spectator/team policy flow did not execute as expected.");
    }

    log(
      `PASS: finished with ${snapshotEvents} snapshots, ${phaseEvents} phase events, ${answerAcceptedEvents} accepted answers.`
    );
    await safeCleanup(clients, code);
    process.exit(0);
  } catch (err) {
    log(`FAIL: ${err instanceof Error ? err.message : String(err)}`);
    await safeCleanup(clients, code);
    process.exit(1);
  }
}

void main();
