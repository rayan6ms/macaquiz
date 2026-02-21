type LagSample = {
  ts: number;
  lagMs: number;
  transition?: string;
};

type NamedEvent = {
  ts: number;
  event: string;
};

type ErrorEvent = {
  ts: number;
  event: string;
  code: string;
};

type ReconnectEvent = {
  ts: number;
  restored: boolean;
};

type BackpressureEvent = {
  ts: number;
  reason: string;
  count: number;
};

const WINDOW_MS = Math.max(
  60_000,
  Number.parseInt(process.env.OPS_METRICS_WINDOW_MS ?? "900000", 10)
);

const startedAt = Date.now();
const socketAttemptsTotal = new Map<string, number>();
const socketErrorsTotal = new Map<string, number>();
const errorCodesTotal = new Map<string, number>();
const attemptsWindow: NamedEvent[] = [];
const errorsWindow: ErrorEvent[] = [];
const reconnectWindow: ReconnectEvent[] = [];
const reconnectTotal = {
  attempts: 0,
  restored: 0,
};
const tickLagSamples: LagSample[] = [];
const transitionLagSamples: LagSample[] = [];
const backpressureTotal = new Map<string, number>();
const backpressureWindow: BackpressureEvent[] = [];

function pruneNow(now = Date.now()) {
  const minTs = now - WINDOW_MS;
  while (attemptsWindow.length > 0 && attemptsWindow[0].ts < minTs) {
    attemptsWindow.shift();
  }
  while (errorsWindow.length > 0 && errorsWindow[0].ts < minTs) {
    errorsWindow.shift();
  }
  while (reconnectWindow.length > 0 && reconnectWindow[0].ts < minTs) {
    reconnectWindow.shift();
  }
  while (tickLagSamples.length > 0 && tickLagSamples[0].ts < minTs) {
    tickLagSamples.shift();
  }
  while (transitionLagSamples.length > 0 && transitionLagSamples[0].ts < minTs) {
    transitionLagSamples.shift();
  }
  while (backpressureWindow.length > 0 && backpressureWindow[0].ts < minTs) {
    backpressureWindow.shift();
  }
}

function increment(map: Map<string, number>, key: string) {
  map.set(key, (map.get(key) ?? 0) + 1);
}

function summarizeLags(samples: LagSample[]) {
  if (samples.length === 0) {
    return { count: 0, avg: 0, p95: 0, max: 0 };
  }
  const values = samples.map((sample) => sample.lagMs).sort((a, b) => a - b);
  const sum = values.reduce((acc, value) => acc + value, 0);
  const p95Index = Math.min(values.length - 1, Math.floor(values.length * 0.95));
  return {
    count: values.length,
    avg: Number((sum / values.length).toFixed(1)),
    p95: values[p95Index],
    max: values[values.length - 1],
  };
}

export function recordSocketEventAttempt(event: string, now = Date.now()) {
  increment(socketAttemptsTotal, event);
  attemptsWindow.push({ ts: now, event });
  pruneNow(now);
}

export function recordSocketEventError(event: string, code: string, now = Date.now()) {
  increment(socketErrorsTotal, event);
  increment(errorCodesTotal, code);
  errorsWindow.push({ ts: now, event, code });
  pruneNow(now);
}

export function recordReconnect(restored: boolean, now = Date.now()) {
  reconnectTotal.attempts += 1;
  if (restored) reconnectTotal.restored += 1;
  reconnectWindow.push({ ts: now, restored });
  pruneNow(now);
}

export function recordTickLag(lagMs: number, now = Date.now()) {
  tickLagSamples.push({ ts: now, lagMs: Math.max(0, Math.round(lagMs)) });
  pruneNow(now);
}

export function recordPhaseTransitionLag(from: string, to: string, lagMs: number, now = Date.now()) {
  transitionLagSamples.push({
    ts: now,
    lagMs: Math.max(0, Math.round(lagMs)),
    transition: `${from}->${to}`,
  });
  pruneNow(now);
}

export function recordBackpressureDrop(reason: string, count = 1, now = Date.now()) {
  const safeCount = Math.max(1, Math.round(count));
  backpressureTotal.set(reason, (backpressureTotal.get(reason) ?? 0) + safeCount);
  backpressureWindow.push({ ts: now, reason, count: safeCount });
  pruneNow(now);
}

export function getOpsMetricsSnapshot(now = Date.now()) {
  pruneNow(now);

  const attemptsByEventWindow = new Map<string, number>();
  const errorsByEventWindow = new Map<string, number>();
  const errorCodesWindow = new Map<string, number>();
  const backpressureByReasonWindow = new Map<string, number>();

  for (const entry of attemptsWindow) {
    increment(attemptsByEventWindow, entry.event);
  }
  for (const entry of errorsWindow) {
    increment(errorsByEventWindow, entry.event);
    increment(errorCodesWindow, entry.code);
  }
  for (const entry of backpressureWindow) {
    backpressureByReasonWindow.set(
      entry.reason,
      (backpressureByReasonWindow.get(entry.reason) ?? 0) + entry.count
    );
  }

  const reconnectAttemptsWindow = reconnectWindow.length;
  const reconnectRestoredWindow = reconnectWindow.filter((entry) => entry.restored).length;

  const eventNames = new Set<string>([
    ...socketAttemptsTotal.keys(),
    ...socketErrorsTotal.keys(),
    ...attemptsByEventWindow.keys(),
    ...errorsByEventWindow.keys(),
  ]);

  const eventRates = Array.from(eventNames)
    .sort()
    .map((event) => {
      const attemptsTotal = socketAttemptsTotal.get(event) ?? 0;
      const errorsTotal = socketErrorsTotal.get(event) ?? 0;
      const attemptsRecent = attemptsByEventWindow.get(event) ?? 0;
      const errorsRecent = errorsByEventWindow.get(event) ?? 0;
      return {
        event,
        attemptsTotal,
        errorsTotal,
        errorRateTotal: attemptsTotal > 0 ? Number((errorsTotal / attemptsTotal).toFixed(4)) : 0,
        attemptsWindow: attemptsRecent,
        errorsWindow: errorsRecent,
        errorRateWindow: attemptsRecent > 0 ? Number((errorsRecent / attemptsRecent).toFixed(4)) : 0,
      };
    });

  const transitionBreakdown = new Map<string, LagSample[]>();
  for (const sample of transitionLagSamples) {
    const key = sample.transition ?? "unknown";
    const current = transitionBreakdown.get(key) ?? [];
    current.push(sample);
    transitionBreakdown.set(key, current);
  }

  return {
    startedAt,
    windowMs: WINDOW_MS,
    reconnects: {
      attemptsTotal: reconnectTotal.attempts,
      restoredTotal: reconnectTotal.restored,
      restoreRateTotal:
        reconnectTotal.attempts > 0
          ? Number((reconnectTotal.restored / reconnectTotal.attempts).toFixed(4))
          : 0,
      attemptsWindow: reconnectAttemptsWindow,
      restoredWindow: reconnectRestoredWindow,
      restoreRateWindow:
        reconnectAttemptsWindow > 0
          ? Number((reconnectRestoredWindow / reconnectAttemptsWindow).toFixed(4))
          : 0,
    },
    socketEvents: {
      byEvent: eventRates,
      topErrorCodesTotal: Array.from(errorCodesTotal.entries())
        .sort((a, b) => b[1] - a[1])
        .slice(0, 10)
        .map(([code, count]) => ({ code, count })),
      topErrorCodesWindow: Array.from(errorCodesWindow.entries())
        .sort((a, b) => b[1] - a[1])
        .slice(0, 10)
        .map(([code, count]) => ({ code, count })),
    },
    tickLagMs: summarizeLags(tickLagSamples),
    transitionLagMs: {
      ...summarizeLags(transitionLagSamples),
      byTransition: Array.from(transitionBreakdown.entries())
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([transition, samples]) => ({ transition, ...summarizeLags(samples) })),
    },
    backpressure: {
      dropsTotal: Array.from(backpressureTotal.values()).reduce((sum, count) => sum + count, 0),
      dropsWindow: Array.from(backpressureByReasonWindow.values()).reduce(
        (sum, count) => sum + count,
        0
      ),
      byReasonTotal: Array.from(backpressureTotal.entries())
        .sort((a, b) => b[1] - a[1])
        .map(([reason, count]) => ({ reason, count })),
      byReasonWindow: Array.from(backpressureByReasonWindow.entries())
        .sort((a, b) => b[1] - a[1])
        .map(([reason, count]) => ({ reason, count })),
    },
  };
}

export function resetOpsMetricsForTests() {
  socketAttemptsTotal.clear();
  socketErrorsTotal.clear();
  errorCodesTotal.clear();
  attemptsWindow.length = 0;
  errorsWindow.length = 0;
  reconnectWindow.length = 0;
  reconnectTotal.attempts = 0;
  reconnectTotal.restored = 0;
  tickLagSamples.length = 0;
  transitionLagSamples.length = 0;
  backpressureTotal.clear();
  backpressureWindow.length = 0;
}
