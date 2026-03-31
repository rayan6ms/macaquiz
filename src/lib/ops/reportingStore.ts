import fs from "fs";
import path from "path";
import { randomUUID } from "crypto";
import { createRequire } from "module";

export type UserReportKind = "feedback" | "issue";
export type IncidentSource = "server" | "client";

export type UserReportRecord = {
  id: string;
  kind: UserReportKind;
  message: string;
  pagePath: string | null;
  locale: string | null;
  userAgent: string | null;
  createdAt: string;
  metadata: Record<string, unknown>;
};

export type IncidentRecord = {
  id: string;
  source: IncidentSource;
  event: string;
  message: string;
  pagePath: string | null;
  userAgent: string | null;
  createdAt: string;
  context: Record<string, unknown>;
};

export type ReportingDashboardSnapshot = {
  summary: {
    feedbackCount: number;
    issueCount: number;
    incidentCount: number;
    latestReportAt: string | null;
    latestIncidentAt: string | null;
  };
  feedback: UserReportRecord[];
  issues: UserReportRecord[];
  incidents: IncidentRecord[];
};

type UserReportRow = {
  id: string;
  kind: UserReportKind;
  message: string;
  page_path: string | null;
  locale: string | null;
  user_agent: string | null;
  created_at: string;
  metadata_json: string;
};

type IncidentRow = {
  id: string;
  source: IncidentSource;
  event: string;
  message: string;
  page_path: string | null;
  user_agent: string | null;
  created_at: string;
  context_json: string;
};

const MAX_STRING_LENGTH = 2_000;
const MAX_JSON_DEPTH = 6;
const MAX_ARRAY_ITEMS = 30;
const MAX_METADATA_KEYS = 40;

export const OPS_DB_PATH = (() => {
  const configured = process.env.OPS_DB_PATH?.trim();
  if (configured) {
    return path.isAbsolute(configured)
      ? configured
      : path.join(/* turbopackIgnore: true */ process.cwd(), configured);
  }

  const isVitestRuntime = process.argv.some((arg) => arg.includes("vitest"));
  const defaultFileName = isVitestRuntime ? `ops.test-${process.pid}.sqlite` : "ops.sqlite";
  return path.join(/* turbopackIgnore: true */ process.cwd(), "data", defaultFileName);
})();

const require = createRequire(import.meta.url);
const memoryReports: UserReportRecord[] = [];
const memoryIncidents: IncidentRecord[] = [];

let database: import("better-sqlite3").Database | null = null;
let databaseFactory: typeof import("better-sqlite3") | null | undefined;
let databaseFailureLogged = false;

function logDatabaseFailureOnce(error: unknown) {
  if (databaseFailureLogged) return;
  databaseFailureLogged = true;
  const message = error instanceof Error ? error.message : String(error);
  console.warn(
    `[reporting-store] better-sqlite3 unavailable, using in-memory reporting fallback. ${message}`
  );
}

function getDatabaseFactory() {
  if (databaseFactory !== undefined) return databaseFactory;

  try {
    databaseFactory = require("better-sqlite3") as typeof import("better-sqlite3");
  } catch (error) {
    databaseFactory = null;
    logDatabaseFailureOnce(error);
  }

  return databaseFactory;
}

function getDatabase() {
  if (database) return database;

  const Database = getDatabaseFactory();
  if (!Database) return null;

  try {
    fs.mkdirSync(path.dirname(OPS_DB_PATH), { recursive: true });

    const db = new Database(OPS_DB_PATH);
    db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA synchronous = NORMAL;
      PRAGMA busy_timeout = 5000;
      CREATE TABLE IF NOT EXISTS user_reports (
        id TEXT PRIMARY KEY,
        kind TEXT NOT NULL,
        message TEXT NOT NULL,
        page_path TEXT,
        locale TEXT,
        user_agent TEXT,
        created_at TEXT NOT NULL,
        metadata_json TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_user_reports_kind_created
        ON user_reports(kind, created_at DESC);
      CREATE TABLE IF NOT EXISTS incident_logs (
        id TEXT PRIMARY KEY,
        source TEXT NOT NULL,
        event TEXT NOT NULL,
        message TEXT NOT NULL,
        page_path TEXT,
        user_agent TEXT,
        created_at TEXT NOT NULL,
        context_json TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_incident_logs_created
        ON incident_logs(created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_incident_logs_source_created
        ON incident_logs(source, created_at DESC);
    `);

    database = db;
    return db;
  } catch (error) {
    databaseFactory = null;
    logDatabaseFailureOnce(error);
    return null;
  }
}

function buildMemoryDashboardSnapshot(options?: {
  reportLimit?: number;
  incidentLimit?: number;
}): ReportingDashboardSnapshot {
  const reportLimit = Math.max(1, Math.min(options?.reportLimit ?? 30, 200));
  const incidentLimit = Math.max(1, Math.min(options?.incidentLimit ?? 50, 200));
  const feedback = memoryReports
    .filter((record) => record.kind === "feedback")
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .slice(0, reportLimit)
    .map((record) => structuredClone(record));
  const issues = memoryReports
    .filter((record) => record.kind === "issue")
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .slice(0, reportLimit)
    .map((record) => structuredClone(record));
  const incidents = memoryIncidents
    .slice()
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .slice(0, incidentLimit)
    .map((record) => structuredClone(record));
  const latestReportAt =
    memoryReports.length > 0
      ? memoryReports.reduce((latest, record) =>
          record.createdAt > latest ? record.createdAt : latest
        , memoryReports[0]!.createdAt)
      : null;
  const latestIncidentAt =
    memoryIncidents.length > 0
      ? memoryIncidents.reduce((latest, record) =>
          record.createdAt > latest ? record.createdAt : latest
        , memoryIncidents[0]!.createdAt)
      : null;

  return {
    summary: {
      feedbackCount: memoryReports.filter((record) => record.kind === "feedback").length,
      issueCount: memoryReports.filter((record) => record.kind === "issue").length,
      incidentCount: memoryIncidents.length,
      latestReportAt,
      latestIncidentAt,
    },
    feedback,
    issues,
    incidents,
  };
}

function safeJsonParse<T>(input: string, fallback: T): T {
  try {
    return JSON.parse(input) as T;
  } catch {
    return fallback;
  }
}

function truncate(value: string, maxLength = MAX_STRING_LENGTH) {
  if (value.length <= maxLength) return value;
  return `${value.slice(0, maxLength)}...(truncated)`;
}

function normalizeJsonValue(value: unknown, depth = 0): unknown {
  if (value === null || value === undefined) return null;

  if (typeof value === "string") {
    return truncate(value);
  }

  if (typeof value === "number" || typeof value === "boolean") {
    return value;
  }

  if (value instanceof Error) {
    return {
      name: value.name,
      message: truncate(value.message),
      stack: truncate(value.stack ?? "", 4_000),
    };
  }

  if (depth >= MAX_JSON_DEPTH) {
    return "[max-depth]";
  }

  if (Array.isArray(value)) {
    return value
      .slice(0, MAX_ARRAY_ITEMS)
      .map((entry) => normalizeJsonValue(entry, depth + 1));
  }

  if (typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>).slice(0, MAX_METADATA_KEYS);
    const output: Record<string, unknown> = {};
    for (const [key, entry] of entries) {
      output[key] = normalizeJsonValue(entry, depth + 1);
    }
    return output;
  }

  return truncate(String(value));
}

function normalizeRecord(value: unknown) {
  const normalized = normalizeJsonValue(value);
  if (!normalized || typeof normalized !== "object" || Array.isArray(normalized)) {
    return {};
  }
  return normalized as Record<string, unknown>;
}

function normalizeMessage(value: unknown) {
  if (typeof value !== "string") return "";
  return truncate(value.trim());
}

function normalizePagePath(value: unknown) {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  return truncate(trimmed, 512);
}

function normalizeShortText(value: unknown, maxLength = 255) {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  return truncate(trimmed, maxLength);
}

function mapUserReportRow(row: UserReportRow): UserReportRecord {
  return {
    id: row.id,
    kind: row.kind,
    message: row.message,
    pagePath: row.page_path,
    locale: row.locale,
    userAgent: row.user_agent,
    createdAt: row.created_at,
    metadata: safeJsonParse<Record<string, unknown>>(row.metadata_json, {}),
  };
}

function mapIncidentRow(row: IncidentRow): IncidentRecord {
  return {
    id: row.id,
    source: row.source,
    event: row.event,
    message: row.message,
    pagePath: row.page_path,
    userAgent: row.user_agent,
    createdAt: row.created_at,
    context: safeJsonParse<Record<string, unknown>>(row.context_json, {}),
  };
}

export function createUserReport(input: {
  kind: UserReportKind;
  message: string;
  pagePath?: string | null;
  locale?: string | null;
  userAgent?: string | null;
  metadata?: Record<string, unknown>;
}): UserReportRecord {
  const message = normalizeMessage(input.message);
  if (!message) {
    throw new Error("Report message is required.");
  }

  const record: UserReportRecord = {
    id: randomUUID(),
    kind: input.kind,
    message,
    pagePath: normalizePagePath(input.pagePath),
    locale: normalizeShortText(input.locale, 32),
    userAgent: normalizeShortText(input.userAgent, 512),
    createdAt: new Date().toISOString(),
    metadata: normalizeRecord(input.metadata),
  };

  const db = getDatabase();
  if (!db) {
    memoryReports.push(structuredClone(record));
    return record;
  }

  db.prepare(
    `
      INSERT INTO user_reports (
        id,
        kind,
        message,
        page_path,
        locale,
        user_agent,
        created_at,
        metadata_json
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `
  ).run(
    record.id,
    record.kind,
    record.message,
    record.pagePath,
    record.locale,
    record.userAgent,
    record.createdAt,
    JSON.stringify(record.metadata)
  );

  return record;
}

export function recordIncident(input: {
  source: IncidentSource;
  event: string;
  message?: string | null;
  pagePath?: string | null;
  userAgent?: string | null;
  context?: Record<string, unknown>;
}): IncidentRecord {
  const event = normalizeMessage(input.event);
  if (!event) {
    throw new Error("Incident event is required.");
  }

  const normalizedContext = normalizeRecord(input.context);
  const message =
    normalizeMessage(input.message) ||
    normalizeMessage(
      typeof normalizedContext.error === "object" &&
        normalizedContext.error &&
        "message" in normalizedContext.error
        ? normalizedContext.error.message
        : null
    ) ||
    event;

  const record: IncidentRecord = {
    id: randomUUID(),
    source: input.source,
    event,
    message,
    pagePath: normalizePagePath(input.pagePath),
    userAgent: normalizeShortText(input.userAgent, 512),
    createdAt: new Date().toISOString(),
    context: normalizedContext,
  };

  const db = getDatabase();
  if (!db) {
    memoryIncidents.push(structuredClone(record));
    return record;
  }

  db.prepare(
    `
      INSERT INTO incident_logs (
        id,
        source,
        event,
        message,
        page_path,
        user_agent,
        created_at,
        context_json
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `
  ).run(
    record.id,
    record.source,
    record.event,
    record.message,
    record.pagePath,
    record.userAgent,
    record.createdAt,
    JSON.stringify(record.context)
  );

  return record;
}

export function getReportingDashboardSnapshot(options?: {
  reportLimit?: number;
  incidentLimit?: number;
}): ReportingDashboardSnapshot {
  const db = getDatabase();
  if (!db) {
    return buildMemoryDashboardSnapshot(options);
  }
  const reportLimit = Math.max(1, Math.min(options?.reportLimit ?? 30, 200));
  const incidentLimit = Math.max(1, Math.min(options?.incidentLimit ?? 50, 200));

  const feedback = (
    db
      .prepare(
        `
          SELECT id, kind, message, page_path, locale, user_agent, created_at, metadata_json
          FROM user_reports
          WHERE kind = 'feedback'
          ORDER BY created_at DESC
          LIMIT ?
        `
      )
      .all(reportLimit) as UserReportRow[]
  ).map(mapUserReportRow);

  const issues = (
    db
      .prepare(
        `
          SELECT id, kind, message, page_path, locale, user_agent, created_at, metadata_json
          FROM user_reports
          WHERE kind = 'issue'
          ORDER BY created_at DESC
          LIMIT ?
        `
      )
      .all(reportLimit) as UserReportRow[]
  ).map(mapUserReportRow);

  const incidents = (
    db
      .prepare(
        `
          SELECT id, source, event, message, page_path, user_agent, created_at, context_json
          FROM incident_logs
          ORDER BY created_at DESC
          LIMIT ?
        `
      )
      .all(incidentLimit) as IncidentRow[]
  ).map(mapIncidentRow);

  const counts = db
    .prepare(
      `
        SELECT
          SUM(CASE WHEN kind = 'feedback' THEN 1 ELSE 0 END) AS feedback_count,
          SUM(CASE WHEN kind = 'issue' THEN 1 ELSE 0 END) AS issue_count,
          MAX(created_at) AS latest_report_at
        FROM user_reports
      `
    )
    .get() as
    | {
        feedback_count: number | null;
        issue_count: number | null;
        latest_report_at: string | null;
      }
    | undefined;

  const incidentSummary = db
    .prepare(
      `
        SELECT COUNT(*) AS incident_count, MAX(created_at) AS latest_incident_at
        FROM incident_logs
      `
    )
    .get() as
    | {
        incident_count: number;
        latest_incident_at: string | null;
      }
    | undefined;

  return {
    summary: {
      feedbackCount: counts?.feedback_count ?? 0,
      issueCount: counts?.issue_count ?? 0,
      incidentCount: incidentSummary?.incident_count ?? 0,
      latestReportAt: counts?.latest_report_at ?? null,
      latestIncidentAt: incidentSummary?.latest_incident_at ?? null,
    },
    feedback,
    issues,
    incidents,
  };
}

export function resetReportingStoreForTests() {
  const db = getDatabase();
  if (db) {
    db.prepare("DELETE FROM user_reports").run();
    db.prepare("DELETE FROM incident_logs").run();
  }
  memoryReports.length = 0;
  memoryIncidents.length = 0;
}
