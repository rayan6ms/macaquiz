import { createHash, randomUUID } from "crypto";
import type { GamePhase } from "../rooms/types";
import {
  recordQuizCompletionInStore,
  recordQuizStartInStore,
} from "../quizzes/store";
import { opsLogger } from "./logger";

type FunnelStep = "create" | "join" | "start" | "complete";

type FunnelEvent = {
  ts: number;
  step: FunnelStep;
};

type ReconnectEvent = {
  ts: number;
  restored: boolean;
};

type AnswerLatencySample = {
  ts: number;
  latencyMs: number;
};

type DisconnectEvent = {
  ts: number;
  phase: GamePhase | "unknown";
};

type SessionStartEvent = {
  ts: number;
  sessionId: string;
  quizId: string | null;
};

type SessionCompleteEvent = {
  ts: number;
  sessionId: string;
  quizId: string | null;
  completedAllQuestions: boolean;
};

type SessionAbandonEvent = {
  ts: number;
  sessionId: string;
  quizId: string | null;
  reason: string;
};

type PhaseReachEvent = {
  ts: number;
  sessionId: string;
  phase: GamePhase;
};

type QuestionOutcomeEvent = {
  ts: number;
  quizId: string;
  questionId: string;
  attempts: number;
  correctCount: number;
};

type ActiveRoomSession = {
  sessionId: string;
  roomCode: string;
  quizId: string | null;
  phasesSeen: Set<GamePhase>;
  startedAt: number;
  completed: boolean;
  lastUpdatedAt: number;
};

const WINDOW_MS = Math.max(
  60_000,
  Number.parseInt(process.env.ANALYTICS_WINDOW_MS ?? "21600000", 10)
);
const ENABLED = process.env.ANALYTICS_ENABLED !== "0";
const STRICT_PRIVACY = process.env.ANALYTICS_STRICT_PRIVACY !== "0";
const HASH_SALT = process.env.ANALYTICS_HASH_SALT?.trim() || randomUUID();

const funnelTotals: Record<FunnelStep, number> = {
  create: 0,
  join: 0,
  start: 0,
  complete: 0,
};
const funnelWindow: FunnelEvent[] = [];
const reconnectWindow: ReconnectEvent[] = [];
const answerLatencyWindow: AnswerLatencySample[] = [];
const disconnectWindow: DisconnectEvent[] = [];
const sessionStartsWindow: SessionStartEvent[] = [];
const sessionCompletionsWindow: SessionCompleteEvent[] = [];
const sessionAbandonsWindow: SessionAbandonEvent[] = [];
const phaseReachWindow: PhaseReachEvent[] = [];
const questionOutcomeWindow: QuestionOutcomeEvent[] = [];
const activeSessionsByRoom = new Map<string, ActiveRoomSession>();

function inWindow(ts: number, now: number) {
  return ts >= now - WINDOW_MS;
}

function pruneNow(now = Date.now()) {
  while (funnelWindow.length > 0 && !inWindow(funnelWindow[0].ts, now)) funnelWindow.shift();
  while (reconnectWindow.length > 0 && !inWindow(reconnectWindow[0].ts, now)) reconnectWindow.shift();
  while (
    answerLatencyWindow.length > 0 &&
    !inWindow(answerLatencyWindow[0].ts, now)
  ) {
    answerLatencyWindow.shift();
  }
  while (disconnectWindow.length > 0 && !inWindow(disconnectWindow[0].ts, now)) {
    disconnectWindow.shift();
  }
  while (
    sessionStartsWindow.length > 0 &&
    !inWindow(sessionStartsWindow[0].ts, now)
  ) {
    sessionStartsWindow.shift();
  }
  while (
    sessionCompletionsWindow.length > 0 &&
    !inWindow(sessionCompletionsWindow[0].ts, now)
  ) {
    sessionCompletionsWindow.shift();
  }
  while (
    sessionAbandonsWindow.length > 0 &&
    !inWindow(sessionAbandonsWindow[0].ts, now)
  ) {
    sessionAbandonsWindow.shift();
  }
  while (phaseReachWindow.length > 0 && !inWindow(phaseReachWindow[0].ts, now)) {
    phaseReachWindow.shift();
  }
  while (
    questionOutcomeWindow.length > 0 &&
    !inWindow(questionOutcomeWindow[0].ts, now)
  ) {
    questionOutcomeWindow.shift();
  }

  for (const [roomCode, session] of activeSessionsByRoom.entries()) {
    if (!inWindow(session.lastUpdatedAt, now)) {
      activeSessionsByRoom.delete(roomCode);
    }
  }
}

function withAnalytics(action: () => void, eventName: string) {
  if (!ENABLED) return;
  try {
    action();
  } catch (error) {
    opsLogger.warn("analytics_record_failed", { eventName, error });
  }
}

function toActorFingerprint(actorId: string) {
  if (!STRICT_PRIVACY) return actorId;
  return createHash("sha256").update(`${HASH_SALT}:${actorId}`).digest("hex").slice(0, 16);
}

function percentile(values: number[], p: number) {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const index = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
  return sorted[Math.max(0, index)];
}

function summarizeLatency(samples: AnswerLatencySample[]) {
  if (samples.length === 0) {
    return { count: 0, avg: 0, p95: 0, p99: 0, max: 0 };
  }
  const values = samples.map((sample) => sample.latencyMs);
  const sum = values.reduce((total, value) => total + value, 0);
  return {
    count: values.length,
    avg: Number((sum / values.length).toFixed(1)),
    p95: percentile(values, 95),
    p99: percentile(values, 99),
    max: Math.max(...values),
  };
}

function ratio(numerator: number, denominator: number) {
  if (denominator <= 0) return 0;
  return Number((numerator / denominator).toFixed(4));
}

function incrementFunnel(step: FunnelStep, now = Date.now()) {
  funnelTotals[step] += 1;
  funnelWindow.push({ ts: now, step });
}

function activeSession(roomCode: string) {
  return activeSessionsByRoom.get(roomCode) ?? null;
}

export function recordAnalyticsRoomCreated(roomCode: string, now = Date.now()) {
  withAnalytics(() => {
    incrementFunnel("create", now);
    pruneNow(now);
    const existing = activeSession(roomCode);
    if (existing) {
      existing.lastUpdatedAt = now;
      return;
    }
    activeSessionsByRoom.set(roomCode, {
      sessionId: `prestart:${roomCode}:${now}`,
      roomCode,
      quizId: null,
      phasesSeen: new Set<GamePhase>(),
      startedAt: now,
      completed: false,
      lastUpdatedAt: now,
    });
  }, "room_created");
}

export function recordAnalyticsRoomJoined(
  roomCode: string,
  actorId: string,
  now = Date.now()
) {
  withAnalytics(() => {
    const actor = toActorFingerprint(actorId);
    if (!actor) return;
    incrementFunnel("join", now);
    const existing = activeSession(roomCode);
    if (existing) {
      existing.lastUpdatedAt = now;
    }
    pruneNow(now);
  }, "room_joined");
}

export function recordAnalyticsGameStarted(
  roomCode: string,
  input: { quizId: string | null },
  now = Date.now()
) {
  withAnalytics(() => {
    if (input.quizId) {
      recordQuizStartInStore(input.quizId, new Date(now).toISOString());
    }
    incrementFunnel("start", now);
    const nextSessionId = `game:${roomCode}:${now}:${Math.floor(Math.random() * 10_000)}`;
    activeSessionsByRoom.set(roomCode, {
      sessionId: nextSessionId,
      roomCode,
      quizId: input.quizId,
      phasesSeen: new Set<GamePhase>(["countdown"]),
      startedAt: now,
      completed: false,
      lastUpdatedAt: now,
    });
    sessionStartsWindow.push({ ts: now, sessionId: nextSessionId, quizId: input.quizId });
    phaseReachWindow.push({ ts: now, sessionId: nextSessionId, phase: "countdown" });
    pruneNow(now);
  }, "game_started");
}

export function recordAnalyticsPhaseTransition(
  roomCode: string,
  phase: GamePhase,
  now = Date.now()
) {
  withAnalytics(() => {
    const session = activeSession(roomCode);
    if (!session) return;
    session.lastUpdatedAt = now;
    if (session.phasesSeen.has(phase)) {
      pruneNow(now);
      return;
    }
    session.phasesSeen.add(phase);
    phaseReachWindow.push({ ts: now, sessionId: session.sessionId, phase });
    pruneNow(now);
  }, "phase_transition");
}

export function recordAnalyticsAnswerLatency(roomCode: string, latencyMs: number, now = Date.now()) {
  withAnalytics(() => {
    const session = activeSession(roomCode);
    if (session) {
      session.lastUpdatedAt = now;
    }
    answerLatencyWindow.push({ ts: now, latencyMs: Math.max(0, Math.round(latencyMs)) });
    pruneNow(now);
  }, "answer_latency");
}

export function recordAnalyticsQuestionOutcome(
  roomCode: string,
  input: {
    quizId: string | null;
    questionId: string;
    attempts: number;
    correctCount: number;
  },
  now = Date.now()
) {
  withAnalytics(() => {
    const session = activeSession(roomCode);
    if (session) {
      session.lastUpdatedAt = now;
    }
    if (!input.quizId || input.attempts < 0 || input.correctCount < 0) {
      pruneNow(now);
      return;
    }
    questionOutcomeWindow.push({
      ts: now,
      quizId: input.quizId,
      questionId: input.questionId,
      attempts: Math.max(0, Math.round(input.attempts)),
      correctCount: Math.max(0, Math.round(input.correctCount)),
    });
    pruneNow(now);
  }, "question_outcome");
}

export function recordAnalyticsReconnect(restored: boolean, now = Date.now()) {
  withAnalytics(() => {
    reconnectWindow.push({ ts: now, restored });
    pruneNow(now);
  }, "reconnect");
}

export function recordAnalyticsDisconnect(phase: GamePhase | "unknown", now = Date.now()) {
  withAnalytics(() => {
    disconnectWindow.push({ ts: now, phase });
    pruneNow(now);
  }, "disconnect");
}

export function recordAnalyticsGameCompleted(
  roomCode: string,
  input: { quizId: string | null; completedAllQuestions: boolean },
  now = Date.now()
) {
  withAnalytics(() => {
    if (input.quizId) {
      recordQuizCompletionInStore(input.quizId, new Date(now).toISOString());
    }
    const session = activeSession(roomCode);
    const sessionId = session?.sessionId ?? `orphan:${roomCode}:${now}`;
    if (session?.completed) {
      pruneNow(now);
      return;
    }
    incrementFunnel("complete", now);
    if (session) {
      session.completed = true;
      session.lastUpdatedAt = now;
    }
    sessionCompletionsWindow.push({
      ts: now,
      sessionId,
      quizId: input.quizId,
      completedAllQuestions: input.completedAllQuestions,
    });
    pruneNow(now);
  }, "game_completed");
}

export function recordAnalyticsGameAbandoned(
  roomCode: string,
  reason: string,
  now = Date.now()
) {
  withAnalytics(() => {
    const session = activeSession(roomCode);
    if (!session || session.completed) {
      pruneNow(now);
      return;
    }
    session.completed = true;
    session.lastUpdatedAt = now;
    sessionAbandonsWindow.push({
      ts: now,
      sessionId: session.sessionId,
      quizId: session.quizId,
      reason,
    });
    pruneNow(now);
  }, "game_abandoned");
}

export function getProductAnalyticsSnapshot(now = Date.now()) {
  pruneNow(now);

  const windowCounts: Record<FunnelStep, number> = {
    create: 0,
    join: 0,
    start: 0,
    complete: 0,
  };
  for (const entry of funnelWindow) {
    windowCounts[entry.step] += 1;
  }

  const reconnectAttempts = reconnectWindow.length;
  const reconnectRestored = reconnectWindow.filter((entry) => entry.restored).length;
  const disconnectByPhase = new Map<GamePhase | "unknown", number>();
  for (const entry of disconnectWindow) {
    disconnectByPhase.set(entry.phase, (disconnectByPhase.get(entry.phase) ?? 0) + 1);
  }
  const abandonReasons = new Map<string, number>();
  for (const entry of sessionAbandonsWindow) {
    abandonReasons.set(entry.reason, (abandonReasons.get(entry.reason) ?? 0) + 1);
  }

  const startsWindow = sessionStartsWindow.length;
  const completedSessions = sessionCompletionsWindow.length;
  const completedAllQuestions = sessionCompletionsWindow.filter(
    (entry) => entry.completedAllQuestions
  ).length;
  const abandonedSessions = sessionAbandonsWindow.length;
  const reachesByPhase = new Map<GamePhase, number>();
  const seenBySessionAndPhase = new Set<string>();
  for (const entry of phaseReachWindow) {
    const key = `${entry.sessionId}:${entry.phase}`;
    if (seenBySessionAndPhase.has(key)) continue;
    seenBySessionAndPhase.add(key);
    reachesByPhase.set(entry.phase, (reachesByPhase.get(entry.phase) ?? 0) + 1);
  }

  const dropoffPhaseOrder: GamePhase[] = [
    "countdown",
    "question",
    "locked",
    "reveal",
    "leaderboard",
    "finished",
  ];

  const quizStats = new Map<
    string,
    {
      starts: number;
      completes: number;
      completedAllQuestions: number;
      abandons: number;
      attempts: number;
      correctCount: number;
      abandonReasons: Map<string, number>;
    }
  >();
  for (const entry of sessionStartsWindow) {
    if (!entry.quizId) continue;
    const current = quizStats.get(entry.quizId) ?? {
      starts: 0,
      completes: 0,
      completedAllQuestions: 0,
      abandons: 0,
      attempts: 0,
      correctCount: 0,
      abandonReasons: new Map<string, number>(),
    };
    current.starts += 1;
    quizStats.set(entry.quizId, current);
  }
  for (const entry of sessionCompletionsWindow) {
    if (!entry.quizId) continue;
    const current = quizStats.get(entry.quizId) ?? {
      starts: 0,
      completes: 0,
      completedAllQuestions: 0,
      abandons: 0,
      attempts: 0,
      correctCount: 0,
      abandonReasons: new Map<string, number>(),
    };
    current.completes += 1;
    if (entry.completedAllQuestions) {
      current.completedAllQuestions += 1;
    }
    quizStats.set(entry.quizId, current);
  }
  for (const entry of sessionAbandonsWindow) {
    if (!entry.quizId) continue;
    const current = quizStats.get(entry.quizId) ?? {
      starts: 0,
      completes: 0,
      completedAllQuestions: 0,
      abandons: 0,
      attempts: 0,
      correctCount: 0,
      abandonReasons: new Map<string, number>(),
    };
    current.abandons += 1;
    current.abandonReasons.set(
      entry.reason,
      (current.abandonReasons.get(entry.reason) ?? 0) + 1
    );
    quizStats.set(entry.quizId, current);
  }
  const questionStats = new Map<string, { quizId: string; questionId: string; attempts: number; correctCount: number }>();
  for (const entry of questionOutcomeWindow) {
    const quizCurrent = quizStats.get(entry.quizId) ?? {
      starts: 0,
      completes: 0,
      completedAllQuestions: 0,
      abandons: 0,
      attempts: 0,
      correctCount: 0,
      abandonReasons: new Map<string, number>(),
    };
    quizCurrent.attempts += entry.attempts;
    quizCurrent.correctCount += entry.correctCount;
    quizStats.set(entry.quizId, quizCurrent);

    const key = `${entry.quizId}:${entry.questionId}`;
    const questionCurrent = questionStats.get(key) ?? {
      quizId: entry.quizId,
      questionId: entry.questionId,
      attempts: 0,
      correctCount: 0,
    };
    questionCurrent.attempts += entry.attempts;
    questionCurrent.correctCount += entry.correctCount;
    questionStats.set(key, questionCurrent);
  }

  return {
    enabled: ENABLED,
    privacy: {
      strict: STRICT_PRIVACY,
      actorHashing: STRICT_PRIVACY ? "sha256_16" : "none",
    },
    windowMs: WINDOW_MS,
    generatedAt: new Date(now).toISOString(),
    activeSessions: Array.from(activeSessionsByRoom.values()).filter((session) => !session.completed)
      .length,
    funnel: {
      total: { ...funnelTotals },
      window: windowCounts,
      conversionsWindow: {
        joinFromCreate: ratio(windowCounts.join, windowCounts.create),
        startFromJoin: ratio(windowCounts.start, windowCounts.join),
        completeFromStart: ratio(windowCounts.complete, windowCounts.start),
      },
    },
    sessionQuality: {
      reconnects: {
        attemptsWindow: reconnectAttempts,
        restoredWindow: reconnectRestored,
        restoreRateWindow: ratio(reconnectRestored, reconnectAttempts),
      },
      answerLatencyMs: summarizeLatency(answerLatencyWindow),
      disconnectsByPhase: Array.from(disconnectByPhase.entries())
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([phase, count]) => ({ phase, count })),
      sessions: {
        startsWindow,
        completedWindow: completedSessions,
        completedAllQuestionsWindow: completedAllQuestions,
        abandonedWindow: abandonedSessions,
      },
      abandonReasonsWindow: Array.from(abandonReasons.entries())
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([reason, count]) => ({ reason, count })),
      phaseReachWindow: dropoffPhaseOrder.map((phase) => {
        const reached = reachesByPhase.get(phase) ?? 0;
        return {
          phase,
          sessionsReached: reached,
          dropoffRateFromStart: startsWindow > 0 ? Number((1 - reached / startsWindow).toFixed(4)) : 0,
        };
      }),
    },
    contentPerformance: {
      overallCompletionRateWindow: ratio(completedAllQuestions, startsWindow),
      quizzes: Array.from(quizStats.entries())
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([quizId, stats]) => ({
          quizId,
          startsWindow: stats.starts,
          completesWindow: stats.completes,
          completedAllQuestionsWindow: stats.completedAllQuestions,
          abandonedWindow: stats.abandons,
          completionRateWindow: ratio(stats.completedAllQuestions, stats.starts),
          abandonRateWindow: ratio(stats.abandons, stats.starts),
          averageCorrectRateWindow: ratio(stats.correctCount, stats.attempts),
          abandonReasonsWindow: Array.from(stats.abandonReasons.entries())
            .sort(([a], [b]) => a.localeCompare(b))
            .map(([reason, count]) => ({ reason, count })),
        })),
      hardestQuestions: Array.from(questionStats.values())
        .filter((entry) => entry.attempts > 0)
        .map((entry) => ({
          quizId: entry.quizId,
          questionId: entry.questionId,
          attemptsWindow: entry.attempts,
          correctRateWindow: ratio(entry.correctCount, entry.attempts),
        }))
        .sort((a, b) => {
          if (a.correctRateWindow !== b.correctRateWindow) {
            return a.correctRateWindow - b.correctRateWindow;
          }
          return b.attemptsWindow - a.attemptsWindow;
        })
        .slice(0, 12),
    },
  };
}

export function resetProductAnalyticsForTests() {
  funnelTotals.create = 0;
  funnelTotals.join = 0;
  funnelTotals.start = 0;
  funnelTotals.complete = 0;
  funnelWindow.length = 0;
  reconnectWindow.length = 0;
  answerLatencyWindow.length = 0;
  disconnectWindow.length = 0;
  sessionStartsWindow.length = 0;
  sessionCompletionsWindow.length = 0;
  sessionAbandonsWindow.length = 0;
  phaseReachWindow.length = 0;
  questionOutcomeWindow.length = 0;
  activeSessionsByRoom.clear();
}
