import { beforeEach, describe, expect, it } from "vitest";
import {
  getOpsMetricsSnapshot,
  recordBackpressureDrop,
  recordPhaseTransitionLag,
  recordReconnect,
  recordSocketEventAttempt,
  recordSocketEventError,
  recordTickLag,
  resetOpsMetricsForTests,
} from "../../src/lib/ops/metrics";

beforeEach(() => {
  resetOpsMetricsForTests();
});

describe("ops metrics collector", () => {
  it("aggregates reconnect, event error, and lag metrics", () => {
    const now = 1_700_000_000_000;

    recordSocketEventAttempt("room:join", now);
    recordSocketEventAttempt("room:join", now + 1);
    recordSocketEventError("room:join", "ROOM_NOT_FOUND", now + 2);

    recordReconnect(true, now + 3);
    recordReconnect(false, now + 4);

    recordTickLag(120, now + 5);
    recordTickLag(30, now + 6);

    recordPhaseTransitionLag("countdown", "question", 40, now + 7);
    recordBackpressureDrop("tick_coalesced", 3, now + 8);
    recordBackpressureDrop("tick_stale", 2, now + 9);

    const snapshot = getOpsMetricsSnapshot(now + 10);

    expect(snapshot.reconnects.attemptsTotal).toBe(2);
    expect(snapshot.reconnects.restoredTotal).toBe(1);
    expect(snapshot.reconnects.restoreRateTotal).toBe(0.5);

    const roomJoin = snapshot.socketEvents.byEvent.find((entry) => entry.event === "room:join");
    expect(roomJoin?.attemptsTotal).toBe(2);
    expect(roomJoin?.errorsTotal).toBe(1);
    expect(roomJoin?.errorRateTotal).toBe(0.5);

    expect(snapshot.tickLagMs.count).toBe(2);
    expect(snapshot.tickLagMs.max).toBe(120);

    expect(snapshot.transitionLagMs.count).toBe(1);
    expect(snapshot.transitionLagMs.byTransition[0]?.transition).toBe("countdown->question");

    expect(snapshot.backpressure.dropsTotal).toBe(5);
    expect(snapshot.backpressure.byReasonWindow[0]).toEqual({
      reason: "tick_coalesced",
      count: 3,
    });
  });
});
