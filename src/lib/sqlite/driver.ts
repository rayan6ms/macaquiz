import { createRequire } from "module";

export type SqliteDriverName = "bun:sqlite" | "node:sqlite";

export type SqliteStatement = {
  get(...params: unknown[]): unknown;
  all(...params: unknown[]): unknown[];
  run(...params: unknown[]): unknown;
};

export type SqliteDatabase = {
  exec(sql: string): void;
  prepare(sql: string): SqliteStatement;
};

type SqliteDriver = {
  name: SqliteDriverName;
  open(filePath: string): SqliteDatabase;
};

type NodeSqliteModule = {
  DatabaseSync: new (filePath: string) => SqliteDatabase;
};

type BunSqliteModule = {
  Database: new (
    filePath: string,
    options?: {
      create?: boolean;
      strict?: boolean;
    }
  ) => {
    exec(sql: string): void;
    query(sql: string): {
      get(...params: unknown[]): unknown;
      all(...params: unknown[]): unknown[];
      run(...params: unknown[]): unknown;
    };
  };
};

const require = createRequire(import.meta.url);

let cachedDriver: SqliteDriver | null | undefined;
let cachedDriverError: unknown;

function loadBunSqliteDriver(): SqliteDriver | null {
  const bunGlobal = globalThis as { Bun?: unknown };
  if (!bunGlobal.Bun) {
    return null;
  }

  const specifier = "bun:sqlite";
  const bunSqlite = require(specifier) as BunSqliteModule;

  return {
    name: "bun:sqlite",
    open(filePath: string) {
      const db = new bunSqlite.Database(filePath, { create: true });
      return {
        exec: db.exec.bind(db),
        prepare(sql: string) {
          const statement = db.query(sql);
          return {
            get: statement.get.bind(statement),
            all: statement.all.bind(statement),
            run: statement.run.bind(statement),
          };
        },
      };
    },
  };
}

function loadNodeSqliteDriver(): SqliteDriver {
  const specifier = "node:sqlite";
  const nodeSqlite = require(specifier) as NodeSqliteModule;

  return {
    name: "node:sqlite",
    open(filePath: string) {
      return new nodeSqlite.DatabaseSync(filePath);
    },
  };
}

export function getSqliteDriver() {
  if (cachedDriver !== undefined) {
    return cachedDriver;
  }

  const errors: unknown[] = [];

  try {
    cachedDriver = loadBunSqliteDriver();
    if (cachedDriver) {
      return cachedDriver;
    }
  } catch (error) {
    errors.push(error);
  }

  try {
    cachedDriver = loadNodeSqliteDriver();
    return cachedDriver;
  } catch (error) {
    errors.push(error);
  }

  cachedDriver = null;
  cachedDriverError = errors[errors.length - 1];
  return cachedDriver;
}

export function getSqliteDriverError() {
  return cachedDriverError;
}
