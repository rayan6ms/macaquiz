import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const createClientMock = vi.hoisted(() => vi.fn());

vi.mock("redis", () => ({
  createClient: createClientMock,
}));

async function loadDistributedControlsWithRedisMock(mockClientFactory?: () => unknown) {
  vi.resetModules();
  createClientMock.mockReset();
  createClientMock.mockImplementation(() => mockClientFactory?.());
  return import("../../src/lib/security/distributedControls");
}

describe("distributed controls", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-03-24T00:00:00Z"));
    delete process.env.REDIS_URL;
  });

  afterEach(() => {
    createClientMock.mockReset();
    delete process.env.REDIS_URL;
  });

  it("increments in-memory counters and expires them after the window", async () => {
    const controls = await import("../../src/lib/security/distributedControls");

    await expect(controls.incrementCounter("join", "room-1", 1_000)).resolves.toEqual({
      count: 1,
      retryAfterMs: 1_000,
    });
    await expect(controls.incrementCounter("join", "room-1", 1_000)).resolves.toEqual({
      count: 2,
      retryAfterMs: 1_000,
    });

    vi.advanceTimersByTime(1_001);

    await expect(controls.incrementCounter("join", "room-1", 1_000)).resolves.toEqual({
      count: 1,
      retryAfterMs: 1_000,
    });
  });

  it("returns allowed and blocked rate-limit decisions with the max retry-after", async () => {
    const controls = await import("../../src/lib/security/distributedControls");

    await expect(
      controls.evaluateRateLimits([
        { namespace: "join", key: "room-1", limit: 2, windowMs: 500 },
        { namespace: "join", key: "room-2", limit: 1, windowMs: 200 },
      ])
    ).resolves.toEqual(
      expect.objectContaining({
        allowed: true,
        retryAfterMs: 0,
      })
    );

    await expect(
      controls.evaluateRateLimits([
        { namespace: "join", key: "blocked-a", limit: 0, windowMs: 200 },
        { namespace: "join", key: "blocked-b", limit: 0, windowMs: 500 },
      ])
    ).resolves.toEqual(
      expect.objectContaining({
        allowed: false,
        retryAfterMs: 500,
        results: expect.arrayContaining([
          expect.objectContaining({ namespace: "join", key: "blocked-a", allowed: false }),
          expect.objectContaining({ namespace: "join", key: "blocked-b", allowed: false }),
        ]),
      })
    );
  });

  it("stores temporary locks in memory and expires them", async () => {
    const controls = await import("../../src/lib/security/distributedControls");

    expect(await controls.getTemporaryLock("join", "room-1")).toBeNull();

    await controls.setTemporaryLock("join", "room-1", "locked", 1_000);
    await expect(controls.getTemporaryLock("join", "room-1")).resolves.toEqual({
      value: "locked",
      retryAfterMs: 1_000,
    });

    vi.advanceTimersByTime(1_001);

    await expect(controls.getTemporaryLock("join", "room-1")).resolves.toBeNull();
  });

  it("falls back to memory when redis connect fails", async () => {
    process.env.REDIS_URL = "redis://example.test";

    const controls = await loadDistributedControlsWithRedisMock(() => ({
      on: vi.fn(),
      connect: vi.fn().mockRejectedValue(new Error("connect failed")),
    }));

    await expect(controls.incrementCounter("join", "room-1", 1_000)).resolves.toEqual({
      count: 1,
      retryAfterMs: 1_000,
    });

    await controls.setTemporaryLock("join", "room-1", "locked", 1_000);
    await expect(controls.getTemporaryLock("join", "room-1")).resolves.toEqual({
      value: "locked",
      retryAfterMs: 1_000,
    });
  });

  it("falls back to memory when redis reads and writes fail", async () => {
    process.env.REDIS_URL = "redis://example.test";

    const controls = await loadDistributedControlsWithRedisMock(() => ({
      on: vi.fn(),
      connect: vi.fn().mockResolvedValue(undefined),
      eval: vi.fn().mockRejectedValue(new Error("eval failed")),
      set: vi.fn().mockRejectedValue(new Error("set failed")),
      get: vi.fn().mockRejectedValue(new Error("get failed")),
      pTTL: vi.fn().mockRejectedValue(new Error("pttl failed")),
    }));

    await expect(controls.incrementCounter("join", "room-1", 1_000)).resolves.toEqual({
      count: 1,
      retryAfterMs: 1_000,
    });

    await controls.setTemporaryLock("join", "room-1", "locked", 1_000);
    await expect(controls.getTemporaryLock("join", "room-1")).resolves.toEqual({
      value: "locked",
      retryAfterMs: 1_000,
    });
  });
});
