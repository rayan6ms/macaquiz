import crypto from "crypto";
import { io } from "socket.io-client";

const baseUrl = process.env.SOCKET_URL ?? "http://127.0.0.1:31001";
const CONNECT_TIMEOUT_MS = 8000;
const ACK_TIMEOUT_MS = 8000;
const EVENT_TIMEOUT_MS = 10000;

function log(message) {
  console.log(`[smoke-socket] ${message}`);
}

async function warmSocketServer() {
  await fetch(`${baseUrl}/api/socket`);
}

function connectClient(label) {
  const socket = io(baseUrl, {
    path: "/api/socket",
    transports: ["websocket", "polling"],
  });

  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => {
      reject(new Error(`${label} timed out connecting`));
    }, CONNECT_TIMEOUT_MS);

    socket.once("connect", () => {
      clearTimeout(timeout);
      resolve(socket);
    });

    socket.once("connect_error", (err) => {
      clearTimeout(timeout);
      reject(err);
    });
  });
}

function emitAck(socket, event, payload, timeoutMs = ACK_TIMEOUT_MS) {
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => {
      reject(new Error(`${event} ack timed out after ${timeoutMs}ms`));
    }, timeoutMs);

    socket.emit(event, payload, (ack) => {
      clearTimeout(timeout);
      resolve(ack);
    });
  });
}

function waitForEvent(socket, event, predicate, timeoutMs, label) {
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => {
      socket.off(event, onEvent);
      reject(new Error(`Timed out waiting for ${label}`));
    }, timeoutMs);

    function onEvent(payload) {
      if (!predicate(payload)) return;
      clearTimeout(timeout);
      socket.off(event, onEvent);
      resolve(payload);
    }

    socket.on(event, onEvent);
  });
}

async function connectAndAuth(label, nickname) {
  const socket = await connectClient(label);
  const playerToken = crypto.randomUUID();
  const authAck = await emitAck(socket, "auth:hello", { playerToken, nickname });
  if (!authAck?.playerId) {
    throw new Error(`${label} failed auth:hello handshake`);
  }
  log(`${label} authenticated (${authAck.playerId})`);
  return { label, socket };
}

async function safeCleanup(clients, code) {
  for (const client of clients) {
    try {
      if (code) {
        await emitAck(client.socket, "room:leave", { code }, 2000);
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
    const host = await connectAndAuth("host", "Host");
    const alice = await connectAndAuth("alice", "Alice");
    const bob = await connectAndAuth("bob", "Bob");
    clients.push(host, alice, bob);

    const createAck = await emitAck(host.socket, "room:create", { nickname: "Host" });
    if (!createAck?.ok || !createAck.room?.code) {
      throw new Error(`room:create failed: ${JSON.stringify(createAck)}`);
    }

    code = createAck.room.code;
    log(`room:create ok -> ${code}`);

    const snapshotPromise = waitForEvent(
      host.socket,
      "room:snapshot",
      (payload) => payload?.room?.code === code && payload.room.players.length >= 3,
      EVENT_TIMEOUT_MS,
      "room:snapshot with three players"
    );

    const joinA = await emitAck(alice.socket, "room:join", { code, nickname: "Alice" });
    const joinB = await emitAck(bob.socket, "room:join", { code, nickname: "Bob" });
    if (!joinA?.ok || !joinB?.ok) {
      throw new Error(`room:join failed: ${JSON.stringify({ joinA, joinB })}`);
    }

    const snapshot = await snapshotPromise;

    const names = snapshot.room.players.map((p) => p.nickname).join(", ");
    log(`room:snapshot ok -> players: ${names}`);

    const pongPromise = waitForEvent(
      host.socket,
      "room:pong",
      () => true,
      EVENT_TIMEOUT_MS,
      "room:pong"
    );
    host.socket.emit("room:ping", {});
    await pongPromise;
    log("room:ping/room:pong ok");

    log("PASS");
    await safeCleanup(clients, code);
    process.exit(0);
  } catch (err) {
    log(`FAIL: ${err instanceof Error ? err.message : String(err)}`);
    await safeCleanup(clients, code);
    process.exit(1);
  }
}

void main();
