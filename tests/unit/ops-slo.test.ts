import { beforeEach, describe, expect, it } from "vitest";
import {
  getOpsMetricsSnapshot,
  recordPhaseTransitionLag,
  recordReconnect,
  recordSocketEventAttempt,
  recordSocketEventError,
  recordTickLag,
  resetOpsMetricsForTests,
} from "../../src/lib/ops/metrics";
import {
  getProductAnalyticsSnapshot,
  recordAnalyticsGameCompleted,
  recordAnalyticsGameStarted,
  resetProductAnalyticsForTests,
} from "../../src/lib/ops/analytics";
import { getSloSnapshot } from "../../src/lib/ops/slo";

beforeEach(() => {
  resetOpsMetricsForTests();
  resetProductAnalyticsForTests();
});

describe("SLO snapshot", () => {
  it("reports healthy when all objectives pass", () => {
    const now = 1_700_000_000_000;

    for (let i = 0; i < 30; i += 1) {
      recordSocketEventAttempt("room:join", now + i);
      recordSocketEventAttempt("answer:submit", now + i);
      recordTickLag(200, now + i);
      recordPhaseTransitionLag("question", "locked", 150, now + i);
      recordReconnect(true, now + i);
    }
    recordSocketEventError("room:join", "SERVER_ERROR", now + 31);
    recordSocketEventError("answer:submit", "SERVER_ERROR", now + 32);

    for (let i = 0; i < 25; i += 1) {
      const roomCode = `R${i}`;
      recordAnalyticsGameStarted(roomCode, { quizId: "quiz-1" }, now + i);
      recordAnalyticsGameCompleted(
        roomCode,
        { quizId: "quiz-1", completedAllQuestions: true },
        now + i + 1
      );
    }

    const metrics = getOpsMetricsSnapshot(now + 100);
    const analytics = getProductAnalyticsSnapshot(now + 100);
    const slo = getSloSnapshot(metrics, analytics, now + 100);

    expect(slo.health).toBe("healthy");
    expect(slo.summary.fail).toBe(0);
    expect(slo.objectives.every((entry) => entry.status === "pass")).toBe(true);
  });

  it("reports breached when critical objectives fail", () => {
    const now = 1_700_000_000_000;

    for (let i = 0; i < 30; i += 1) {
      recordSocketEventAttempt("room:join", now + i);
      if (i < 10) {
        recordSocketEventError("room:join", "ROOM_NOT_FOUND", now + i);
      }

      recordSocketEventAttempt("answer:submit", now + i);
      if (i < 12) {
        recordSocketEventError("answer:submit", "QUESTION_CLOSED", now + i);
      }

      recordTickLag(1800, now + i);
      recordPhaseTransitionLag("question", "locked", 900, now + i);
      recordReconnect(false, now + i);
    }

    for (let i = 0; i < 20; i += 1) {
      recordAnalyticsGameStarted(`B${i}`, { quizId: "quiz-2" }, now + i);
      recordAnalyticsGameCompleted(
        `B${i}`,
        { quizId: "quiz-2", completedAllQuestions: i < 5 },
        now + i + 1
      );
    }

    const metrics = getOpsMetricsSnapshot(now + 100);
    const analytics = getProductAnalyticsSnapshot(now + 100);
    const slo = getSloSnapshot(metrics, analytics, now + 100);

    expect(slo.health).toBe("breached");
    expect(slo.summary.fail).toBeGreaterThan(0);
    const failing = slo.objectives.filter((entry) => entry.status === "fail");
    expect(failing.length).toBeGreaterThan(0);
  });
});
