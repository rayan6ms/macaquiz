import { getOpsMetricsSnapshot } from "./metrics";
import { getProductAnalyticsSnapshot } from "./analytics";

type ObjectiveStatus = "pass" | "fail" | "insufficient_data";

type ObjectiveSnapshot = {
  id: string;
  title: string;
  comparator: "<=" | ">=";
  target: number;
  actual: number | null;
  sampleSize: number;
  minSampleSize: number;
  status: ObjectiveStatus;
  unit: "ratio" | "ms";
};

const DEFAULT_MIN_SAMPLE = Math.max(
  1,
  Number.parseInt(process.env.SLO_MIN_SAMPLE_SIZE ?? "20", 10)
);

const thresholds = {
  roomJoinErrorRateMax: numberEnv("SLO_ROOM_JOIN_ERROR_RATE_MAX", 0.05),
  answerErrorRateMax: numberEnv("SLO_ANSWER_ERROR_RATE_MAX", 0.05),
  reconnectRestoreRateMin: numberEnv("SLO_RECONNECT_RESTORE_RATE_MIN", 0.9),
  transitionLagP95MsMax: numberEnv("SLO_TRANSITION_LAG_P95_MS_MAX", 500),
  tickLagP95MsMax: numberEnv("SLO_TICK_LAG_P95_MS_MAX", 1000),
  completionRateMin: numberEnv("SLO_COMPLETION_RATE_MIN", 0.7),
};

function numberEnv(key: string, fallback: number) {
  const parsed = Number.parseFloat(process.env[key] ?? "");
  return Number.isFinite(parsed) ? parsed : fallback;
}

function objective(
  input: Omit<ObjectiveSnapshot, "status"> & { comparator: "<=" | ">=" }
): ObjectiveSnapshot {
  if (input.sampleSize < input.minSampleSize || input.actual === null) {
    return { ...input, status: "insufficient_data" };
  }

  const pass = input.comparator === "<=" ? input.actual <= input.target : input.actual >= input.target;
  return { ...input, status: pass ? "pass" : "fail" };
}

function pickEventErrorRate(metrics: ReturnType<typeof getOpsMetricsSnapshot>, eventName: string) {
  const event = metrics.socketEvents.byEvent.find((entry) => entry.event === eventName);
  if (!event) {
    return { sampleSize: 0, errorRate: null as number | null };
  }
  return {
    sampleSize: event.attemptsWindow,
    errorRate: event.attemptsWindow > 0 ? event.errorRateWindow : null,
  };
}

export function getSloSnapshot(
  metrics: ReturnType<typeof getOpsMetricsSnapshot>,
  analytics: ReturnType<typeof getProductAnalyticsSnapshot>,
  now = Date.now()
) {
  const join = pickEventErrorRate(metrics, "room:join");
  const answer = pickEventErrorRate(metrics, "answer:submit");

  const starts = analytics.sessionQuality.sessions.startsWindow;
  const objectives: ObjectiveSnapshot[] = [
    objective({
      id: "room_join_error_rate",
      title: "Room join error rate",
      comparator: "<=",
      target: thresholds.roomJoinErrorRateMax,
      actual: join.errorRate,
      sampleSize: join.sampleSize,
      minSampleSize: DEFAULT_MIN_SAMPLE,
      unit: "ratio",
    }),
    objective({
      id: "answer_submit_error_rate",
      title: "Answer submit error rate",
      comparator: "<=",
      target: thresholds.answerErrorRateMax,
      actual: answer.errorRate,
      sampleSize: answer.sampleSize,
      minSampleSize: DEFAULT_MIN_SAMPLE,
      unit: "ratio",
    }),
    objective({
      id: "reconnect_restore_rate",
      title: "Reconnect restore rate",
      comparator: ">=",
      target: thresholds.reconnectRestoreRateMin,
      actual: metrics.reconnects.attemptsWindow > 0 ? metrics.reconnects.restoreRateWindow : null,
      sampleSize: metrics.reconnects.attemptsWindow,
      minSampleSize: DEFAULT_MIN_SAMPLE,
      unit: "ratio",
    }),
    objective({
      id: "phase_transition_lag_p95",
      title: "Phase transition lag p95",
      comparator: "<=",
      target: thresholds.transitionLagP95MsMax,
      actual: metrics.transitionLagMs.count > 0 ? metrics.transitionLagMs.p95 : null,
      sampleSize: metrics.transitionLagMs.count,
      minSampleSize: DEFAULT_MIN_SAMPLE,
      unit: "ms",
    }),
    objective({
      id: "tick_lag_p95",
      title: "Tick lag p95",
      comparator: "<=",
      target: thresholds.tickLagP95MsMax,
      actual: metrics.tickLagMs.count > 0 ? metrics.tickLagMs.p95 : null,
      sampleSize: metrics.tickLagMs.count,
      minSampleSize: DEFAULT_MIN_SAMPLE,
      unit: "ms",
    }),
    objective({
      id: "match_completion_rate",
      title: "Match completion rate (all questions)",
      comparator: ">=",
      target: thresholds.completionRateMin,
      actual: starts > 0 ? analytics.contentPerformance.overallCompletionRateWindow : null,
      sampleSize: starts,
      minSampleSize: Math.max(3, Math.floor(DEFAULT_MIN_SAMPLE / 2)),
      unit: "ratio",
    }),
  ];

  const failed = objectives.filter((entry) => entry.status === "fail");
  const insufficient = objectives.filter((entry) => entry.status === "insufficient_data");
  const pass = objectives.filter((entry) => entry.status === "pass");

  const health =
    failed.length > 0
      ? "breached"
      : insufficient.length > 0
        ? "degraded"
        : "healthy";

  return {
    generatedAt: new Date(now).toISOString(),
    windowMs: metrics.windowMs,
    health,
    summary: {
      totalObjectives: objectives.length,
      pass: pass.length,
      fail: failed.length,
      insufficientData: insufficient.length,
    },
    objectives,
    thresholds,
  };
}
