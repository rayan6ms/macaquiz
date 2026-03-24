import { beforeEach, describe, expect, it, vi } from "vitest";
import { createMemoryStore } from "../../src/lib/rooms/store/memoryStore";
import type { PersistedRoom } from "../../src/lib/rooms/serialize";

function createPersistedRoom(overrides?: Partial<PersistedRoom>): PersistedRoom {
  return {
    code: "ABCD",
    hostId: "host-1",
    createdAt: 1_710_000_000_000,
    capacity: 12,
    emptySince: null,
    players: [],
    game: {
      phase: "lobby",
      phaseChangeId: 1,
      selectedQuizId: null,
      quiz: null,
      currentQuestionIndex: -1,
      answers: {},
      scores: {},
      questionPlayers: [],
      scoredQuestionIndex: null,
      phaseEndsAt: null,
      questionEndsAt: null,
      questionPauseRemainingMs: null,
      phaseStartedAt: null,
      paused: false,
      pauseRemainingMs: null,
      questionDurationSec: 20,
      revealDurationSec: 5,
      leaderboardDurationSec: 8,
      countdownDurationSec: 3,
      lockDurationSec: 2,
      scoringMode: "speed",
      minPlayersToStart: 2,
      lateJoinPolicy: "spectator",
      roomPrivacy: "public",
      inviteCode: null,
      hostApprovalRequired: false,
      pendingJoinRequests: {},
      bannedPlayerIds: [],
      bannedTokens: [],
      teamModeEnabled: false,
      teamCount: 2,
      lastPoints: {},
      answeredCounts: {},
      correctCounts: {},
      rematchVotes: [],
    },
    ...overrides,
  };
}

describe("memory room store", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-03-24T00:00:00Z"));
  });

  it("expires rooms from storage and index entries", async () => {
    const store = createMemoryStore();
    await store.setRoom("ABCD", createPersistedRoom(), 1);

    expect(await store.getRoom("ABCD")).not.toBeNull();
    expect(await store.listRoomCodes()).toEqual(["ABCD"]);

    vi.advanceTimersByTime(1_001);

    expect(await store.getRoom("ABCD")).toBeNull();
    expect(await store.listRoomCodes()).toEqual([]);
    expect(await store.listRooms()).toEqual([]);
  });

  it("expires token mappings after their ttl", async () => {
    const store = createMemoryStore();
    await store.setPlayerTokenIndex("token-1", { playerId: "player-1", code: "ABCD" }, 1);

    expect(await store.getPlayerByToken("token-1")).toEqual({
      playerId: "player-1",
      code: "ABCD",
    });

    vi.advanceTimersByTime(1_001);

    expect(await store.getPlayerByToken("token-1")).toBeNull();
  });

  it("supports create, update, no-op, and delete updateRoom flows", async () => {
    const store = createMemoryStore();
    const createdRoom = createPersistedRoom();

    const created = await store.updateRoom("ABCD", () => ({
      value: "created",
      room: createdRoom,
    }));
    expect(created).toBe("created");
    expect(await store.getRoom("ABCD")).toEqual(createdRoom);

    const updated = await store.updateRoom("ABCD", (room) => ({
      value: room?.hostId ?? "missing",
      room: { ...room!, hostId: "host-2" },
    }));
    expect(updated).toBe("host-1");
    expect((await store.getRoom("ABCD"))?.hostId).toBe("host-2");

    const noOp = await store.updateRoom("ABCD", (room) => ({
      value: room?.hostId ?? "missing",
    }));
    expect(noOp).toBe("host-2");
    expect((await store.getRoom("ABCD"))?.hostId).toBe("host-2");

    const deleted = await store.updateRoom("ABCD", (room) => ({
      value: room?.code ?? "missing",
      room: null,
    }));
    expect(deleted).toBe("ABCD");
    expect(await store.getRoom("ABCD")).toBeNull();
  });

  it("enforces scheduler lease ownership and expiry", async () => {
    const store = createMemoryStore();

    expect(await store.acquireRoomSchedulerLease("ABCD", "worker-1", 1_000)).toBe(true);
    expect(await store.acquireRoomSchedulerLease("ABCD", "worker-2", 1_000)).toBe(false);
    expect(await store.acquireRoomSchedulerLease("ABCD", "worker-1", 1_000)).toBe(true);

    await store.releaseRoomSchedulerLease("ABCD", "worker-2");
    expect(await store.acquireRoomSchedulerLease("ABCD", "worker-2", 1_000)).toBe(false);

    await store.releaseRoomSchedulerLease("ABCD", "worker-1");
    expect(await store.acquireRoomSchedulerLease("ABCD", "worker-2", 1_000)).toBe(true);

    vi.advanceTimersByTime(1_001);
    expect(await store.acquireRoomSchedulerLease("ABCD", "worker-3", 1_000)).toBe(true);
  });

  it("dedupes phase broadcast claims until ttl expiry", async () => {
    const store = createMemoryStore();

    expect(await store.claimPhaseBroadcast("ABCD", 7, 1)).toBe(true);
    expect(await store.claimPhaseBroadcast("ABCD", 7, 1)).toBe(false);

    vi.advanceTimersByTime(1_001);

    expect(await store.claimPhaseBroadcast("ABCD", 7, 1)).toBe(true);
  });
});
