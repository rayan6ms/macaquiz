import { afterEach, describe, expect, it, vi } from "vitest";

const originalBun = (globalThis as { Bun?: unknown }).Bun;

function restoreBunGlobal() {
  if (originalBun === undefined) {
    delete (globalThis as { Bun?: unknown }).Bun;
  } else {
    Reflect.set(globalThis, "Bun", originalBun);
  }
}

afterEach(() => {
  vi.doUnmock("module");
  restoreBunGlobal();
  vi.resetModules();
});

describe("sqlite driver", () => {
  it("loads and caches the Bun sqlite driver", async () => {
    const query = vi.fn((sql: string) => ({
      get: vi.fn((...params: unknown[]) => ({ sql, params, mode: "get" })),
      all: vi.fn((...params: unknown[]) => [{ sql, params, mode: "all" }]),
      run: vi.fn((...params: unknown[]) => ({ sql, params, mode: "run" })),
    }));
    const exec = vi.fn();
    const requireMock = vi.fn((specifier: string) => {
      expect(specifier).toBe("bun:sqlite");
      return {
        Database: class {
          exec = exec;
          query = query;
        },
      };
    });

    vi.doMock("module", () => ({
      createRequire: () => requireMock,
    }));
    Reflect.set(globalThis, "Bun", {});

    const { getSqliteDriver, getSqliteDriverError } = await import(
      "../../src/lib/sqlite/driver"
    );

    const first = getSqliteDriver();
    const second = getSqliteDriver();

    expect(first?.name).toBe("bun:sqlite");
    expect(second).toBe(first);
    expect(getSqliteDriverError()).toBeUndefined();
    expect(requireMock).toHaveBeenCalledTimes(1);

    const db = first!.open(":memory:");
    db.exec("CREATE TABLE scores (value INTEGER NOT NULL)");
    expect(exec).toHaveBeenCalledWith("CREATE TABLE scores (value INTEGER NOT NULL)");

    const statement = db.prepare("SELECT * FROM scores WHERE value = ?");
    expect(query).toHaveBeenCalledWith("SELECT * FROM scores WHERE value = ?");
    expect(statement.get(7)).toEqual({
      sql: "SELECT * FROM scores WHERE value = ?",
      params: [7],
      mode: "get",
    });
    expect(statement.all(7)).toEqual([
      {
        sql: "SELECT * FROM scores WHERE value = ?",
        params: [7],
        mode: "all",
      },
    ]);
    expect(statement.run(7)).toEqual({
      sql: "SELECT * FROM scores WHERE value = ?",
      params: [7],
      mode: "run",
    });
  });

  it("falls back to node:sqlite when Bun sqlite is unavailable", async () => {
    const databaseInstance = {
      exec: vi.fn(),
      prepare: vi.fn(),
    };
    const DatabaseSync = vi.fn(function DatabaseSyncMock(this: object) {
      return databaseInstance;
    });
    const requireMock = vi.fn((specifier: string) => {
      if (specifier === "bun:sqlite") {
        throw new Error("bun sqlite unavailable");
      }

      expect(specifier).toBe("node:sqlite");
      return { DatabaseSync };
    });

    vi.doMock("module", () => ({
      createRequire: () => requireMock,
    }));
    delete (globalThis as { Bun?: unknown }).Bun;

    const { getSqliteDriver, getSqliteDriverError } = await import(
      "../../src/lib/sqlite/driver"
    );

    const driver = getSqliteDriver();
    expect(driver?.name).toBe("node:sqlite");
    expect(getSqliteDriverError()).toBeUndefined();

    const opened = driver!.open("/tmp/test.sqlite");
    expect(DatabaseSync).toHaveBeenCalledWith("/tmp/test.sqlite");
    expect(opened).toBe(databaseInstance);
    expect(requireMock).toHaveBeenCalledTimes(1);
  });

  it("returns null and preserves the last load error when no driver can be loaded", async () => {
    const requireMock = vi.fn((specifier: string) => {
      throw new Error(`${specifier} unavailable`);
    });

    vi.doMock("module", () => ({
      createRequire: () => requireMock,
    }));
    Reflect.set(globalThis, "Bun", {});

    const { getSqliteDriver, getSqliteDriverError } = await import(
      "../../src/lib/sqlite/driver"
    );

    expect(getSqliteDriver()).toBeNull();
    expect(getSqliteDriverError()).toBeInstanceOf(Error);
    expect((getSqliteDriverError() as Error).message).toBe("node:sqlite unavailable");
    expect(requireMock).toHaveBeenCalledTimes(2);
  });
});
