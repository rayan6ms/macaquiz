import { beforeEach, describe, expect, it } from "vitest";
import {
  enableDrain,
  getDrainStateSnapshot,
  markDrainForceDisconnectIssued,
  resetDrainStateForTests,
  shouldForceDrainDisconnect,
} from "../../src/lib/ops/drain";

describe("drain state", () => {
  beforeEach(() => {
    resetDrainStateForTests(1_000);
  });

  it("reports grace mode before the drain window expires", () => {
    enableDrain({ reason: "deploy", graceMs: 10_000 }, 2_000);

    expect(shouldForceDrainDisconnect(11_999)).toBe(false);
    expect(getDrainStateSnapshot(11_999)).toMatchObject({
      enabled: true,
      reason: "deploy",
      mode: "grace",
      shouldRejectNewConnections: true,
      shouldDisconnectExistingSockets: false,
      remainingGraceMs: 1,
      forceDisconnectIssuedAt: null,
    });
  });

  it("switches to forced mode after the grace window and records forced disconnect issuance", () => {
    enableDrain({ reason: "deploy", graceMs: 10_000 }, 2_000);

    expect(shouldForceDrainDisconnect(12_000)).toBe(true);
    expect(getDrainStateSnapshot(12_000)).toMatchObject({
      mode: "forced",
      shouldDisconnectExistingSockets: true,
      forceDisconnectIssuedAt: null,
      remainingGraceMs: 0,
    });

    markDrainForceDisconnectIssued(12_100);

    expect(getDrainStateSnapshot(12_200)).toMatchObject({
      mode: "forced",
      shouldDisconnectExistingSockets: true,
      forceDisconnectIssuedAt: 12_100,
    });
  });
});
