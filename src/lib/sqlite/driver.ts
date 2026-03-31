import { createRequire } from "module";

export type SqliteDriverName = "node:sqlite";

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

const require = createRequire(import.meta.url);

let cachedDriver: SqliteDriver | null | undefined;
let cachedDriverError: unknown;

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

  try {
    cachedDriver = loadNodeSqliteDriver();
    cachedDriverError = undefined;
    return cachedDriver;
  } catch (error) {
    cachedDriver = null;
    cachedDriverError = error;
    return cachedDriver;
  }
}

export function getSqliteDriverError() {
  return cachedDriverError;
}
