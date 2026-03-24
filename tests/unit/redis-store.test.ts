import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PersistedRoom } from "../../src/lib/rooms/serialize";
import type { TokenIndex } from "../../src/lib/rooms/store/types";

type StoredString = {
  value: string;
  expiresAt: number | null;
};

const createClientMock = vi.fn();

vi.mock("redis", () => ({
  createClient: createClientMock,
}));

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

function createMockRedisClient() {
  const strings = new Map<string, StoredString>();
  const sets = new Map<string, Set<string>>();

  function readString(key: string) {
    const entry = strings.get(key);
    if (!entry) return null;
    if (entry.expiresAt !== null && Date.now() > entry.expiresAt) {
      strings.delete(key);
      return null;
    }
    return entry.value;
  }

  function ttlFromOptions(options?: { PX?: number; EX?: number }) {
    if (options?.PX !== undefined) return Date.now() + options.PX;
    if (options?.EX !== undefined) return Date.now() + options.EX * 1_000;
    return null;
  }

  const client = {
    isOpen: true,
    on: vi.fn(),
    connect: vi.fn().mockResolvedValue(undefined),
    get: vi.fn(async (key: string) => readString(key)),
    set: vi.fn(
      async (
        key: string,
        value: string,
        options?: { NX?: boolean; PX?: number; EX?: number }
      ) => {
        if (options?.NX && readString(key) !== null) {
          return null;
        }
        strings.set(key, {
          value,
          expiresAt: ttlFromOptions(options),
        });
        return "OK";
      }
    ),
    del: vi.fn(async (...keys: string[]) => {
      let deleted = 0;
      keys.forEach((key) => {
        if (strings.delete(key)) {
          deleted += 1;
        }
      });
      return deleted;
    }),
    sAdd: vi.fn(async (key: string, members: string | string[]) => {
      const set = sets.get(key) ?? new Set<string>();
      for (const member of Array.isArray(members) ? members : [members]) {
        set.add(member);
      }
      sets.set(key, set);
      return set.size;
    }),
    sRem: vi.fn(async (key: string, members: string | string[]) => {
      const set = sets.get(key) ?? new Set<string>();
      for (const member of Array.isArray(members) ? members : [members]) {
        set.delete(member);
      }
      sets.set(key, set);
      return 1;
    }),
    sMembers: vi.fn(async (key: string) => Array.from(sets.get(key) ?? [])),
    mGet: vi.fn(async (keys: string[]) => keys.map((key) => readString(key))),
    pTTL: vi.fn(async (key: string) => {
      const entry = strings.get(key);
      if (!entry || entry.expiresAt === null) return -1;
      return Math.max(0, entry.expiresAt - Date.now());
    }),
    eval: vi.fn(
      async (
        script: string,
        options: { keys: string[]; arguments: string[] }
      ) => {
        const [key] = options.keys;
        const args = options.arguments;
        const normalizedScript = script.toLowerCase();

        if (normalizedScript.includes("pexpire")) {
          const current = strings.get(key);
          if (current?.value === args[0]) {
            current.expiresAt = Date.now() + Number(args[1]);
            return 1;
          }
          return 0;
        }

        if (key.startsWith("lock:room:")) {
          const current = strings.get(key);
          if (current?.value === args[0]) {
            strings.delete(key);
            return 1;
          }
          return 0;
        }

        if (key.startsWith("lease:room:")) {
          const current = strings.get(key);
          if (current?.value === args[0]) {
            strings.delete(key);
            return 1;
          }
          return 0;
        }

        return 0;
      }
    ),
  };

  return {
    client,
    strings,
    sets,
  };
}

async function loadRedisStore(mockClient: ReturnType<typeof createMockRedisClient>["client"]) {
  vi.resetModules();
  createClientMock.mockReset();
  createClientMock.mockReturnValue(mockClient);
  const redisStoreModule = await import("../../src/lib/rooms/store/redisStore");
  return redisStoreModule.createRedisStore("redis://example.test");
}

describe("redis room store", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-03-24T00:00:00Z"));
    delete process.env.LOCK_RETRY_COUNT;
  });

  afterEach(() => {
    createClientMock.mockReset();
    delete process.env.LOCK_RETRY_COUNT;
  });

  it("releases the room lock in finally after updateRoom failures", async () => {
    const mock = createMockRedisClient();
    const store = await loadRedisStore(mock.client);

    await store.setRoom("ABCD", createPersistedRoom());

    await expect(
      store.updateRoom("ABCD", () => {
        throw new Error("boom");
      })
    ).rejects.toThrow("boom");

    expect(mock.client.eval).toHaveBeenCalledWith(
      expect.stringContaining('redis.call("get", KEYS[1])'),
      expect.objectContaining({
        keys: ["lock:room:ABCD"],
      })
    );
    expect(await mock.client.get("lock:room:ABCD")).toBeNull();
  });

  it("times out when a room lock cannot be acquired", async () => {
    process.env.LOCK_RETRY_COUNT = "2";
    const mock = createMockRedisClient();
    const store = await loadRedisStore(mock.client);

    await mock.client.set("lock:room:ABCD", "busy", { PX: 10_000 });
    const pending = store.updateRoom("ABCD", (room) => ({
      value: room?.code ?? "missing",
    }));
    const assertion = expect(pending).rejects.toThrow("LOCK_TIMEOUT");

    await vi.runAllTimersAsync();
    await assertion;
  });

  it("removes stale room ids during listRooms", async () => {
    const mock = createMockRedisClient();
    const store = await loadRedisStore(mock.client);

    await store.setRoom("ABCD", createPersistedRoom({ code: "ABCD" }));
    await mock.client.sAdd("roomIndex", ["ABCD", "WXYZ"]);

    await expect(store.listRooms()).resolves.toEqual([
      expect.objectContaining({ code: "ABCD" }),
    ]);
    expect(await mock.client.sMembers("roomIndex")).toEqual(["ABCD"]);
  });

  it("enforces scheduler leases and phase broadcast claim semantics", async () => {
    const mock = createMockRedisClient();
    const store = await loadRedisStore(mock.client);

    expect(await store.acquireRoomSchedulerLease("ABCD", "worker-1", 1_000)).toBe(true);
    expect(await store.acquireRoomSchedulerLease("ABCD", "worker-2", 1_000)).toBe(false);
    expect(await store.acquireRoomSchedulerLease("ABCD", "worker-1", 1_000)).toBe(true);

    await store.releaseRoomSchedulerLease("ABCD", "worker-2");
    expect(await store.acquireRoomSchedulerLease("ABCD", "worker-2", 1_000)).toBe(false);

    await store.releaseRoomSchedulerLease("ABCD", "worker-1");
    expect(await store.acquireRoomSchedulerLease("ABCD", "worker-2", 1_000)).toBe(true);

    expect(await store.claimPhaseBroadcast("ABCD", 4, 1)).toBe(true);
    expect(await store.claimPhaseBroadcast("ABCD", 4, 1)).toBe(false);
  });

  it("stores tokens with and without ttl", async () => {
    const mock = createMockRedisClient();
    const store = await loadRedisStore(mock.client);
    const indexed: TokenIndex = { playerId: "player-1", code: "ABCD" };

    await store.setPlayerTokenIndex("expiring-token", indexed, 1);
    await expect(store.getPlayerByToken("expiring-token")).resolves.toEqual(indexed);

    vi.advanceTimersByTime(1_001);
    await expect(store.getPlayerByToken("expiring-token")).resolves.toBeNull();

    await store.setPlayerTokenIndex("persistent-token", indexed, 0);
    vi.advanceTimersByTime(100_000);
    await expect(store.getPlayerByToken("persistent-token")).resolves.toEqual(indexed);
  });
});
