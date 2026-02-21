import { afterEach, describe, expect, it, vi } from "vitest";

const originalNodeEnv = process.env.NODE_ENV;
const originalRedisUrl = process.env.REDIS_URL;

afterEach(() => {
  if (originalNodeEnv === undefined) {
    delete process.env.NODE_ENV;
  } else {
    process.env.NODE_ENV = originalNodeEnv;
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
    process.env.NODE_ENV = "development";
    delete process.env.REDIS_URL;
    vi.resetModules();

    const storeModule = await import("../../src/lib/rooms/store");
    const info = await storeModule.roomStore.getInfo();
    expect(info.kind).toBe("memory");
  });

  it("throws in non-development environments without REDIS_URL", async () => {
    process.env.NODE_ENV = "production";
    delete process.env.REDIS_URL;
    vi.resetModules();

    await expect(import("../../src/lib/rooms/store")).rejects.toThrow(
      "REDIS_URL is required when NODE_ENV is not development"
    );
  });
});
