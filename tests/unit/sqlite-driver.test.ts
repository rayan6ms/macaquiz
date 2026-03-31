import { afterEach, describe, expect, it, vi } from "vitest";

afterEach(() => {
  vi.doUnmock("module");
  vi.resetModules();
});

describe("sqlite driver", () => {
  it("loads and caches the node sqlite driver", async () => {
    const databaseInstance = {
      exec: vi.fn(),
      prepare: vi.fn(),
    };
    const DatabaseSync = vi.fn(function DatabaseSyncMock(this: object) {
      return databaseInstance;
    });
    const requireMock = vi.fn((specifier: string) => {
      expect(specifier).toBe("node:sqlite");
      return { DatabaseSync };
    });

    vi.doMock("module", () => ({
      createRequire: () => requireMock,
    }));

    const { getSqliteDriver, getSqliteDriverError } = await import(
      "../../src/lib/sqlite/driver"
    );

    const first = getSqliteDriver();
    const second = getSqliteDriver();

    expect(first?.name).toBe("node:sqlite");
    expect(second).toBe(first);
    expect(getSqliteDriverError()).toBeUndefined();

    const opened = first!.open("/tmp/test.sqlite");
    expect(DatabaseSync).toHaveBeenCalledWith("/tmp/test.sqlite");
    expect(opened).toBe(databaseInstance);
    expect(requireMock).toHaveBeenCalledTimes(1);
  });

  it("returns null and preserves the load error when node sqlite cannot be loaded", async () => {
    const requireMock = vi.fn(() => {
      throw new Error("node:sqlite unavailable");
    });

    vi.doMock("module", () => ({
      createRequire: () => requireMock,
    }));

    const { getSqliteDriver, getSqliteDriverError } = await import(
      "../../src/lib/sqlite/driver"
    );

    expect(getSqliteDriver()).toBeNull();
    expect(getSqliteDriverError()).toBeInstanceOf(Error);
    expect((getSqliteDriverError() as Error).message).toBe("node:sqlite unavailable");
    expect(requireMock).toHaveBeenCalledTimes(1);
  });
});
