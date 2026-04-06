import { afterEach, describe, expect, it, vi } from "vitest";

afterEach(() => {
  delete (process as typeof process & { getBuiltinModule?: unknown }).getBuiltinModule;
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
    const getBuiltinModuleMock = vi.fn((specifier: string) => {
      expect(specifier).toBe("node:sqlite");
      return { DatabaseSync };
    });

    (process as typeof process & { getBuiltinModule?: typeof getBuiltinModuleMock }).getBuiltinModule =
      getBuiltinModuleMock;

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
    expect(getBuiltinModuleMock).toHaveBeenCalledTimes(1);
  });

  it("returns null and preserves the load error when node sqlite cannot be loaded", async () => {
    const getBuiltinModuleMock = vi.fn(() => {
      throw new Error("node:sqlite unavailable");
    });

    (process as typeof process & { getBuiltinModule?: typeof getBuiltinModuleMock }).getBuiltinModule =
      getBuiltinModuleMock;

    const { getSqliteDriver, getSqliteDriverError } = await import(
      "../../src/lib/sqlite/driver"
    );

    expect(getSqliteDriver()).toBeNull();
    expect(getSqliteDriverError()).toBeInstanceOf(Error);
    expect((getSqliteDriverError() as Error).message).toBe("node:sqlite unavailable");
    expect(getBuiltinModuleMock).toHaveBeenCalledTimes(1);
  });
});
