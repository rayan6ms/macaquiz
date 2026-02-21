import crypto from "crypto";
import fs from "fs/promises";
import path from "path";
import { performance } from "perf_hooks";
import { io } from "socket.io-client";

const baseUrl = process.env.SOCKET_URL ?? "http://127.0.0.1:31001";
const PROFILE = (process.env.LOAD_PROFILE ?? "all").trim().toLowerCase();

const CONNECT_TIMEOUT_MS = intEnv("LOAD_CONNECT_TIMEOUT_MS", 10000, 1000);
const ACK_TIMEOUT_MS = intEnv("LOAD_ACK_TIMEOUT_MS", 10000, 1000);
const PHASE_TIMEOUT_MS = intEnv("LOAD_PHASE_TIMEOUT_MS", 45000, 5000);
const QUESTION_DURATION_SEC = intEnv("LOAD_QUESTION_SEC", 5, 3);
const REVEAL_DURATION_SEC = intEnv("LOAD_REVEAL_SEC", 3, 2);
const STAGGER_MS = intEnv("LOAD_STAGGER_MS", 120, 0);
const JOIN_RETRIES = intEnv("LOAD_JOIN_RETRIES", 4, 1);
const REPORT_PATH = (process.env.LOAD_REPORT_PATH ?? "").trim();

const DEFAULT_MANY_ROOMS = intEnv("LOAD_ROOMS", intEnv("LOAD_MANY_ROOMS", 6, 1), 1);
const DEFAULT_MANY_PLAYERS = intEnv(
  "LOAD_PLAYERS_PER_ROOM",
  intEnv("LOAD_MANY_PLAYERS_PER_ROOM", 6, 2),
  2
);

const PROFILE_DEFS = {
  "many-rooms": {
    name: "many-rooms",
    rooms: DEFAULT_MANY_ROOMS,
    playersPerRoom: DEFAULT_MANY_PLAYERS,
    reconnectBurst: false,
    reconnectBurstSize: 0,
  },
  "fan-out": {
    name: "fan-out",
    rooms: intEnv("LOAD_FANOUT_ROOMS", 1, 1),
    playersPerRoom: intEnv("LOAD_FANOUT_PLAYERS_PER_ROOM", 16, 2),
    reconnectBurst: false,
    reconnectBurstSize: 0,
  },
  "reconnect-burst": {
    name: "reconnect-burst",
    rooms: intEnv("LOAD_RECONNECT_ROOMS", 3, 1),
    playersPerRoom: intEnv("LOAD_RECONNECT_PLAYERS_PER_ROOM", 8, 3),
    reconnectBurst: true,
    reconnectBurstSize: intEnv("LOAD_RECONNECT_BURST_SIZE", 4, 1),
  },
};

function intEnv(key, fallback, min) {
  const parsed = Number.parseInt(process.env[key] ?? `${fallback}`, 10);
  if (Number.isNaN(parsed)) return fallback;
  return Math.max(min ?? Number.MIN_SAFE_INTEGER, parsed);
}

function log(message) {
  console.log(`[load-rooms] ${message}`);
}

function profileLog(profile, message) {
  console.log(`[load-rooms][${profile}] ${message}`);
}

function percentile(values, p) {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
  return sorted[Math.max(0, idx)];
}

function average(values) {
  if (values.length === 0) return 0;
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

function metricSummary(values) {
  if (values.length === 0) {
    return {
      count: 0,
      meanMs: 0,
      p50Ms: 0,
      p95Ms: 0,
      p99Ms: 0,
      maxMs: 0,
    };
  }

  return {
    count: values.length,
    meanMs: Number(average(values).toFixed(1)),
    p50Ms: Number(percentile(values, 50).toFixed(1)),
    p95Ms: Number(percentile(values, 95).toFixed(1)),
    p99Ms: Number(percentile(values, 99).toFixed(1)),
    maxMs: Number(Math.max(...values).toFixed(1)),
  };
}

function summarizeMetric(profileName, label, values) {
  const summary = metricSummary(values);
  if (summary.count === 0) {
    profileLog(profileName, `${label}: no samples`);
    return summary;
  }

  profileLog(
    profileName,
    `${label}: n=${summary.count} mean=${summary.meanMs}ms p50=${summary.p50Ms}ms p95=${summary.p95Ms}ms p99=${summary.p99Ms}ms max=${summary.maxMs}ms`
  );
  return summary;
}

function randomToken() {
  return crypto.randomUUID();
}

function randomLabel(prefix, index) {
  return `${prefix}-${index + 1}`;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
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
      reject(new Error(`${event} ack timeout after ${timeoutMs}ms`));
    }, timeoutMs);

    const start = performance.now();
    socket.emit(event, payload, (ack) => {
      clearTimeout(timeout);
      resolve({ ack, latencyMs: performance.now() - start });
    });
  });
}

async function emitAckWithRetries(socket, event, payload, options = {}) {
  const retries = Math.max(0, options.retries ?? 0);
  const label = options.label ?? event;

  for (let attempt = 0; attempt <= retries; attempt += 1) {
    const result = await emitAck(socket, event, payload, options.timeoutMs ?? ACK_TIMEOUT_MS);
    const ack = result.ack;
    if (ack?.ok !== false || ack?.error?.code !== "RATE_LIMITED") {
      return result;
    }

    if (attempt >= retries) {
      return result;
    }

    const retryAfterMs = Math.max(100, Number(ack.error.retryAfterMs ?? 250));
    profileLog(label, `rate-limited on ${event}; retrying in ${retryAfterMs}ms (attempt ${attempt + 1}/${retries})`);
    await sleep(retryAfterMs + 30);
  }

  throw new Error("unreachable");
}

async function warmServer() {
  await fetch(`${baseUrl}/api/socket`);
}

async function pickQuizId() {
  const res = await fetch(`${baseUrl}/api/quizzes`);
  if (!res.ok) {
    throw new Error(`/api/quizzes failed with ${res.status}`);
  }
  const quizzes = await res.json();
  if (!Array.isArray(quizzes) || quizzes.length === 0) {
    throw new Error("No quizzes returned by /api/quizzes");
  }
  const sorted = [...quizzes].sort((a, b) => (a.questionCount ?? 0) - (b.questionCount ?? 0));
  return sorted[0]?.id;
}

class RoomScenario {
  constructor(profile, index, quizId) {
    this.profile = profile;
    this.index = index;
    this.quizId = quizId;
    this.host = null;
    this.players = [];
    this.allClients = [];
    this.roomCode = null;
    this.latestSnapshot = null;
    this.latestPhase = null;
    this.phaseWaiters = new Map();
    this.joinLatencies = [];
    this.answerLatencies = [];
    this.reconnectLatencies = [];
    this.phaseLagSamples = [];
    this.phaseLagByTransition = new Map();
  }

  addPhaseLag(transition, lagMs) {
    if (!this.phaseLagByTransition.has(transition)) {
      this.phaseLagByTransition.set(transition, []);
    }
    this.phaseLagByTransition.get(transition).push(lagMs);
    this.phaseLagSamples.push(lagMs);
  }

  resolvePhaseWaiters(payload) {
    const waiters = this.phaseWaiters.get(payload.phase);
    if (!waiters || waiters.length === 0) return;
    this.phaseWaiters.delete(payload.phase);
    for (const resolve of waiters) {
      resolve(payload);
    }
  }

  waitForPhase(phase, timeoutMs = PHASE_TIMEOUT_MS) {
    if (this.latestPhase?.phase === phase) {
      return Promise.resolve(this.latestPhase);
    }

    return new Promise((resolve, reject) => {
      const timeout = setTimeout(() => {
        reject(new Error(`${this.profile.name} room ${this.index + 1}: timeout waiting for phase ${phase}`));
      }, timeoutMs);

      const wrappedResolve = (payload) => {
        clearTimeout(timeout);
        resolve(payload);
      };

      const current = this.phaseWaiters.get(phase) ?? [];
      current.push(wrappedResolve);
      this.phaseWaiters.set(phase, current);
    });
  }

  async connectAndAuth(label, token = randomToken(), code = undefined) {
    const socket = await connectClient(`${this.profile.name}:${label}`);
    const auth = await emitAck(socket, "auth:hello", { playerToken: token, code });
    if (!auth.ack?.playerId) {
      throw new Error(`${this.profile.name}:${label} failed auth`);
    }
    return { socket, playerId: auth.ack.playerId, token, label };
  }

  attachHostListeners(hostClient) {
    hostClient.socket.on("room:snapshot", (payload) => {
      if (payload?.room?.code !== this.roomCode) return;
      this.latestSnapshot = payload;
    });

    hostClient.socket.on("game:phase", (payload) => {
      const now = Date.now();
      if (this.latestPhase?.endsAtMs) {
        const lagMs = now - this.latestPhase.endsAtMs;
        if (lagMs >= 0) {
          const transition = `${this.latestPhase.phase}->${payload.phase}`;
          this.addPhaseLag(transition, lagMs);
        }
      }
      this.latestPhase = payload;
      this.resolvePhaseWaiters(payload);
    });
  }

  async setup() {
    const hostClient = await this.connectAndAuth(randomLabel("host", this.index));
    this.host = hostClient;
    this.allClients.push(hostClient);
    this.attachHostListeners(hostClient);

    const create = await emitAckWithRetries(hostClient.socket, "room:create", { nickname: "Host" }, {
      retries: JOIN_RETRIES,
      label: this.profile.name,
    });
    if (!create.ack?.ok) {
      throw new Error(
        `${this.profile.name} room ${this.index + 1}: room:create failed ${JSON.stringify(create.ack?.error ?? null)}`
      );
    }

    this.roomCode = create.ack.room.code;

    for (let i = 0; i < this.profile.playersPerRoom - 1; i += 1) {
      const player = await this.connectAndAuth(randomLabel(`p${this.index + 1}`, i));
      this.players.push(player);
      this.allClients.push(player);

      const nickname = `P${this.index + 1}-${i + 1}`;
      const join = await emitAckWithRetries(
        player.socket,
        "room:join",
        {
          code: this.roomCode,
          nickname,
        },
        {
          retries: JOIN_RETRIES,
          label: this.profile.name,
        }
      );
      this.joinLatencies.push(join.latencyMs);
      if (!join.ack?.ok) {
        throw new Error(
          `${this.profile.name} room ${this.index + 1}: room:join failed ${JSON.stringify(join.ack?.error ?? null)}`
        );
      }

      if (STAGGER_MS > 0) {
        await sleep(STAGGER_MS);
      }
    }
  }

  async startGame() {
    const hostSocket = this.host.socket;

    const settings = await emitAck(hostSocket, "game:updateSettings", {
      code: this.roomCode,
      questionDurationSec: QUESTION_DURATION_SEC,
      revealDurationSec: REVEAL_DURATION_SEC,
      scoringMode: "speed",
      minPlayersToStart: this.profile.playersPerRoom,
    });
    if (!settings.ack?.ok) {
      throw new Error(
        `${this.profile.name} room ${this.index + 1}: game:updateSettings failed ${JSON.stringify(
          settings.ack?.error ?? null
        )}`
      );
    }

    const select = await emitAck(hostSocket, "quiz:select", {
      code: this.roomCode,
      quizId: this.quizId,
    });
    if (!select.ack?.ok) {
      throw new Error(
        `${this.profile.name} room ${this.index + 1}: quiz:select failed ${JSON.stringify(select.ack?.error ?? null)}`
      );
    }

    const start = await emitAck(hostSocket, "game:start", { code: this.roomCode });
    if (!start.ack?.ok) {
      throw new Error(
        `${this.profile.name} room ${this.index + 1}: game:start failed ${JSON.stringify(start.ack?.error ?? null)}`
      );
    }
  }

  async runReconnectBurst() {
    if (!this.profile.reconnectBurst) return;
    const reconnectCount = Math.max(1, Math.min(this.players.length, this.profile.reconnectBurstSize));
    const targets = this.players.slice(0, reconnectCount);

    await Promise.all(
      targets.map(async (player, idx) => {
        player.socket.disconnect();
        const replacement = await connectClient(`${this.profile.name}:re-${this.index + 1}-${idx + 1}`);
        player.socket = replacement;

        const auth = await emitAck(replacement, "auth:hello", {
          playerToken: player.token,
          code: this.roomCode,
        });
        this.reconnectLatencies.push(auth.latencyMs);
        if (!auth.ack?.playerId) {
          throw new Error(`${this.profile.name} room ${this.index + 1}: reconnect auth failed`);
        }
      })
    );
  }

  async answerQuestionOnce() {
    await this.waitForPhase("question");
    const snapshot = this.latestSnapshot?.room;
    const question = snapshot?.game?.question;
    if (!question || !Array.isArray(question.options) || question.options.length === 0) {
      throw new Error(`${this.profile.name} room ${this.index + 1}: missing question options`);
    }

    await this.runReconnectBurst();

    const questionIndex = snapshot.game.currentQuestionIndex;
    await Promise.all(
      this.players.map(async (player) => {
        const option = question.options[Math.floor(Math.random() * question.options.length)];
        const result = await emitAck(player.socket, "answer:submit", {
          code: this.roomCode,
          questionIndex,
          optionKey: option.id,
        });
        this.answerLatencies.push(result.latencyMs);
      })
    );
  }

  async run() {
    await this.setup();
    await this.startGame();
    await this.answerQuestionOnce();
    await this.waitForPhase("locked");
    await this.waitForPhase("reveal");
    await this.waitForPhase("leaderboard");
    await emitAck(this.host.socket, "game:end", { code: this.roomCode }).catch(() => null);
  }

  async cleanup() {
    await Promise.all(
      this.allClients.map(async (client) => {
        try {
          if (this.roomCode && client.socket.connected) {
            await emitAck(client.socket, "room:leave", { code: this.roomCode }, 2000);
          }
        } catch {
          // best-effort
        } finally {
          client.socket.disconnect();
        }
      })
    );
  }
}

function resolveProfiles() {
  if (PROFILE === "all") {
    return [
      PROFILE_DEFS["many-rooms"],
      PROFILE_DEFS["fan-out"],
      PROFILE_DEFS["reconnect-burst"],
    ];
  }

  const selected = PROFILE_DEFS[PROFILE];
  if (!selected) {
    throw new Error(`Unsupported LOAD_PROFILE=${PROFILE}`);
  }
  return [selected];
}

async function runProfile(profile, quizId) {
  profileLog(
    profile.name,
    `start rooms=${profile.rooms} playersPerRoom=${profile.playersPerRoom} reconnectBurst=${profile.reconnectBurst ? "on" : "off"}`
  );

  const scenarios = Array.from({ length: profile.rooms }, (_, index) =>
    new RoomScenario(profile, index, quizId)
  );

  const startedAt = performance.now();
  await Promise.all(scenarios.map((scenario) => scenario.run()));

  const joinLatencies = scenarios.flatMap((scenario) => scenario.joinLatencies);
  const answerLatencies = scenarios.flatMap((scenario) => scenario.answerLatencies);
  const phaseLagSamples = scenarios.flatMap((scenario) => scenario.phaseLagSamples);
  const reconnectLatencies = scenarios.flatMap((scenario) => scenario.reconnectLatencies);

  const metrics = {
    joinAck: summarizeMetric(profile.name, "join ack latency", joinLatencies),
    answerAck: summarizeMetric(profile.name, "answer ack latency", answerLatencies),
    phaseLag: summarizeMetric(profile.name, "phase lag", phaseLagSamples),
    reconnectAck: summarizeMetric(profile.name, "reconnect auth ack latency", reconnectLatencies),
  };

  const transitionNames = new Set(
    scenarios.flatMap((scenario) => Array.from(scenario.phaseLagByTransition.keys()))
  );

  const lagByTransition = {};
  for (const transition of Array.from(transitionNames).sort()) {
    const values = scenarios.flatMap((scenario) => scenario.phaseLagByTransition.get(transition) ?? []);
    lagByTransition[transition] = summarizeMetric(profile.name, `phase lag ${transition}`, values);
  }

  const elapsedMs = Number((performance.now() - startedAt).toFixed(1));
  profileLog(profile.name, `PASS elapsed=${elapsedMs}ms`);

  await Promise.all(scenarios.map((scenario) => scenario.cleanup()));

  return {
    profile,
    elapsedMs,
    metrics,
    lagByTransition,
    raw: {
      joinLatencies,
      answerLatencies,
      phaseLagSamples,
      reconnectLatencies,
    },
  };
}

async function maybeWriteReport(report) {
  if (!REPORT_PATH) return;
  const resolvedPath = path.resolve(REPORT_PATH);
  await fs.mkdir(path.dirname(resolvedPath), { recursive: true });
  await fs.writeFile(resolvedPath, `${JSON.stringify(report, null, 2)}\n`, "utf8");
  log(`wrote report ${resolvedPath}`);
}

async function main() {
  const startedAt = performance.now();
  const profiles = resolveProfiles();
  const results = [];

  try {
    log(`start profile=${PROFILE} baseUrl=${baseUrl} questionSec=${QUESTION_DURATION_SEC}`);
    await warmServer();
    const quizId = await pickQuizId();
    log(`using quiz ${quizId}`);

    for (const profile of profiles) {
      results.push(await runProfile(profile, quizId));
    }

    const aggregateRaw = {
      joinLatencies: results.flatMap((entry) => entry.raw.joinLatencies),
      answerLatencies: results.flatMap((entry) => entry.raw.answerLatencies),
      phaseLagSamples: results.flatMap((entry) => entry.raw.phaseLagSamples),
      reconnectLatencies: results.flatMap((entry) => entry.raw.reconnectLatencies),
    };

    const aggregate = {
      joinAck: metricSummary(aggregateRaw.joinLatencies),
      answerAck: metricSummary(aggregateRaw.answerLatencies),
      phaseLag: metricSummary(aggregateRaw.phaseLagSamples),
      reconnectAck: metricSummary(aggregateRaw.reconnectLatencies),
    };

    const report = {
      generatedAt: new Date().toISOString(),
      baseUrl,
      profile: PROFILE,
      config: {
        questionDurationSec: QUESTION_DURATION_SEC,
        revealDurationSec: REVEAL_DURATION_SEC,
        staggerMs: STAGGER_MS,
      },
      profiles: results.map((entry) => ({
        name: entry.profile.name,
        config: {
          rooms: entry.profile.rooms,
          playersPerRoom: entry.profile.playersPerRoom,
          reconnectBurst: entry.profile.reconnectBurst,
          reconnectBurstSize: entry.profile.reconnectBurstSize,
        },
        elapsedMs: entry.elapsedMs,
        metrics: entry.metrics,
        phaseLagByTransition: entry.lagByTransition,
      })),
      aggregate,
      totalElapsedMs: Number((performance.now() - startedAt).toFixed(1)),
    };

    log(
      `aggregate: join p95=${aggregate.joinAck.p95Ms}ms answer p95=${aggregate.answerAck.p95Ms}ms phase lag p95=${aggregate.phaseLag.p95Ms}ms`
    );

    await maybeWriteReport(report);
    process.exit(0);
  } catch (err) {
    log(`FAIL ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  }
}

void main();
