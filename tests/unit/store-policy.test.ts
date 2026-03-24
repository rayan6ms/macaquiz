import { afterEach, describe, expect, it, vi } from "vitest";

const originalNodeEnv = process.env.NODE_ENV;
const originalRedisUrl = process.env.REDIS_URL;
const mutableEnv = process.env as Record<string, string | undefined>;

afterEach(() => {
  if (originalNodeEnv === undefined) {
    delete mutableEnv.NODE_ENV;
  } else {
    mutableEnv.NODE_ENV = originalNodeEnv;
  }

  if (originalRedisUrl === undefined) {
    delete process.env.REDIS_URL;
  } else {
    process.env.REDIS_URL = originalRedisUrl;
  }

  vi.resetModules();
});

describe("room store policy", () => {
  it("uses memory store in development when REDIS_URL is absent", async () => {
    mutableEnv.NODE_ENV = "development";
    delete process.env.REDIS_URL;
    vi.resetModules();

    const storeModule = await import("../../src/lib/rooms/store");
    const info = await storeModule.roomStore.getInfo();
    expect(info.kind).toBe("memory");
  });

  it("throws in non-development environments without REDIS_URL", async () => {
    mutableEnv.NODE_ENV = "production";
    delete process.env.REDIS_URL;
    vi.resetModules();

    await expect(import("../../src/lib/rooms/store")).rejects.toThrow(
      "REDIS_URL is required when NODE_ENV is not development"
    );
  });
});
