import { beforeEach, describe, expect, it } from "vitest";
import {
  getProductAnalyticsSnapshot,
  recordAnalyticsAnswerLatency,
  recordAnalyticsDisconnect,
  recordAnalyticsGameAbandoned,
  recordAnalyticsGameCompleted,
  recordAnalyticsGameStarted,
  recordAnalyticsPhaseTransition,
  recordAnalyticsQuestionOutcome,
  recordAnalyticsReconnect,
  recordAnalyticsRoomCreated,
  recordAnalyticsRoomJoined,
  resetProductAnalyticsForTests,
} from "../../src/lib/ops/analytics";

beforeEach(() => {
  resetProductAnalyticsForTests();
});

describe("product analytics collector", () => {
  it("aggregates funnel, session quality, and content metrics", () => {
    const now = 1_700_000_000_000;

    recordAnalyticsRoomCreated("ABCD", now);
    recordAnalyticsRoomJoined("ABCD", "player-1", now + 1);
    recordAnalyticsRoomJoined("ABCD", "player-2", now + 2);
    recordAnalyticsGameStarted("ABCD", { quizId: "quiz-1" }, now + 3);

    recordAnalyticsPhaseTransition("ABCD", "question", now + 4);
    recordAnalyticsPhaseTransition("ABCD", "locked", now + 5);
    recordAnalyticsPhaseTransition("ABCD", "reveal", now + 6);
    recordAnalyticsPhaseTransition("ABCD", "leaderboard", now + 7);
    recordAnalyticsPhaseTransition("ABCD", "finished", now + 8);

    recordAnalyticsAnswerLatency("ABCD", 300, now + 9);
    recordAnalyticsAnswerLatency("ABCD", 120, now + 10);
    recordAnalyticsQuestionOutcome(
      "ABCD",
      { quizId: "quiz-1", questionId: "q1", attempts: 2, correctCount: 1 },
      now + 11
    );
    recordAnalyticsQuestionOutcome(
      "ABCD",
      { quizId: "quiz-1", questionId: "q2", attempts: 2, correctCount: 0 },
      now + 12
    );

    recordAnalyticsReconnect(true, now + 13);
    recordAnalyticsReconnect(false, now + 14);
    recordAnalyticsDisconnect("question", now + 15);
    recordAnalyticsGameCompleted(
      "ABCD",
      { quizId: "quiz-1", completedAllQuestions: true },
      now + 16
    );

    const snapshot = getProductAnalyticsSnapshot(now + 17);

    expect(snapshot.enabled).toBe(true);
    expect(snapshot.funnel.total.create).toBe(1);
    expect(snapshot.funnel.total.join).toBe(2);
    expect(snapshot.funnel.total.start).toBe(1);
    expect(snapshot.funnel.total.complete).toBe(1);
    expect(snapshot.sessionQuality.reconnects.attemptsWindow).toBe(2);
    expect(snapshot.sessionQuality.reconnects.restoreRateWindow).toBe(0.5);
    expect(snapshot.sessionQuality.answerLatencyMs.count).toBe(2);
    expect(snapshot.contentPerformance.overallCompletionRateWindow).toBe(1);
    expect(snapshot.contentPerformance.quizzes[0]?.quizId).toBe("quiz-1");
    expect(snapshot.contentPerformance.quizzes[0]?.averageCorrectRateWindow).toBe(0.25);
    expect(snapshot.contentPerformance.hardestQuestions[0]?.questionId).toBe("q2");
  });

  it("attributes abandon reasons to the active quiz for product analysis", () => {
    const now = 1_700_000_100_000;

    recordAnalyticsRoomCreated("WXYZ", now);
    recordAnalyticsRoomJoined("WXYZ", "player-9", now + 1);
    recordAnalyticsGameStarted("WXYZ", { quizId: "quiz-2" }, now + 2);
    recordAnalyticsGameAbandoned("WXYZ", "quick_reset", now + 3);

    const snapshot = getProductAnalyticsSnapshot(now + 4);
    const quiz = snapshot.contentPerformance.quizzes.find((entry) => entry.quizId === "quiz-2");

    expect(snapshot.sessionQuality.sessions.abandonedWindow).toBe(1);
    expect(snapshot.sessionQuality.abandonReasonsWindow).toEqual([
      { reason: "quick_reset", count: 1 },
    ]);
    expect(quiz).toMatchObject({
      quizId: "quiz-2",
      startsWindow: 1,
      abandonedWindow: 1,
      abandonRateWindow: 1,
    });
    expect(quiz?.abandonReasonsWindow).toEqual([
      { reason: "quick_reset", count: 1 },
    ]);
  });
});
