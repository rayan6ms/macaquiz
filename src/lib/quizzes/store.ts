import fs from "fs";
import path from "path";
import Database from "better-sqlite3";
import type { QuizGovernanceRecord, QuizVersionSnapshot } from "./governance";
import type { QuizV2 } from "./types";
import { validateQuiz } from "./validate";

type QuizOrigin = "sqlite" | "migrated-json" | "legacy-json";

type QuizRow = {
  id: string;
  payload: string;
};

type GovernanceRecordRow = {
  payload: string;
};

type GovernanceVersionRow = {
  payload: string;
};

export type QuizStoreManifestEntry = {
  id: string;
  title: string;
  updatedAt: string;
  questionCount: number;
  hasImages: boolean;
  group?: string;
};

export type QuizUsageStatsEntry = {
  quizId: string;
  startsAllTime: number;
  completionsAllTime: number;
  lastStartedAt: string | null;
  lastCompletedAt: string | null;
};

export const QUIZ_DB_PATH = (() => {
  const configured = process.env.QUIZ_DB_PATH?.trim();
  if (configured) {
    return path.isAbsolute(configured)
      ? configured
      : path.join(/* turbopackIgnore: true */ process.cwd(), configured);
  }

  const isVitestRuntime = process.argv.some((arg) => arg.includes("vitest"));
  const defaultFileName = isVitestRuntime
    ? `quizzes.test-${process.pid}.sqlite`
    : "quizzes.sqlite";
  return path.join(/* turbopackIgnore: true */ process.cwd(), "data", defaultFileName);
})();

let database: Database.Database | null = null;

function deriveGroup(quizId: string) {
  if (quizId.includes("-quiz-")) {
    return quizId.split("-quiz-")[0] || null;
  }
  return null;
}

function nowIso() {
  return new Date().toISOString();
}

function parseJsonPayload<T>(payload: string): T | null {
  try {
    return JSON.parse(payload) as T;
  } catch {
    return null;
  }
}

function getDatabase() {
  if (database) return database;

  fs.mkdirSync(path.dirname(QUIZ_DB_PATH), { recursive: true });
  const db = new Database(QUIZ_DB_PATH);
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA synchronous = NORMAL;
    PRAGMA busy_timeout = 5000;
    CREATE TABLE IF NOT EXISTS quizzes (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      version INTEGER NOT NULL,
      payload TEXT NOT NULL,
      question_count INTEGER NOT NULL,
      has_images INTEGER NOT NULL,
      group_id TEXT,
      source_provider TEXT,
      source_url TEXT,
      origin TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_quizzes_title ON quizzes(title);
    CREATE INDEX IF NOT EXISTS idx_quizzes_group ON quizzes(group_id);
    CREATE TABLE IF NOT EXISTS quiz_governance_records (
      quiz_id TEXT PRIMARY KEY,
      state TEXT NOT NULL,
      current_version_id TEXT,
      published_version_id TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      payload TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_quiz_governance_records_state
      ON quiz_governance_records(state);
    CREATE INDEX IF NOT EXISTS idx_quiz_governance_records_updated_at
      ON quiz_governance_records(updated_at);
    CREATE TABLE IF NOT EXISTS quiz_governance_versions (
      quiz_id TEXT NOT NULL,
      version_id TEXT NOT NULL,
      created_at TEXT NOT NULL,
      payload TEXT NOT NULL,
      PRIMARY KEY (quiz_id, version_id)
    );
    CREATE INDEX IF NOT EXISTS idx_quiz_governance_versions_quiz_created
      ON quiz_governance_versions(quiz_id, created_at DESC);
    CREATE TABLE IF NOT EXISTS quiz_usage_stats (
      quiz_id TEXT PRIMARY KEY,
      start_count INTEGER NOT NULL DEFAULT 0,
      completion_count INTEGER NOT NULL DEFAULT 0,
      last_started_at TEXT,
      last_completed_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_quiz_usage_stats_starts
      ON quiz_usage_stats(start_count DESC, last_started_at DESC);
  `);

  database = db;
  return db;
}

function parseQuizRow(row: QuizRow | undefined | null): QuizV2 | null {
  if (!row) return null;

  const quiz = parseJsonPayload<QuizV2>(row.payload);
  if (!quiz) return null;

  const validation = validateQuiz(quiz);
  if (!validation.ok) {
    return null;
  }

  return quiz;
}

function parseGovernanceRecordRow(
  row: GovernanceRecordRow | undefined | null
): QuizGovernanceRecord | null {
  if (!row) return null;
  return parseJsonPayload<QuizGovernanceRecord>(row.payload);
}

function parseGovernanceVersionRow(
  row: GovernanceVersionRow | undefined | null
): QuizVersionSnapshot | null {
  if (!row) return null;

  const snapshot = parseJsonPayload<QuizVersionSnapshot>(row.payload);
  if (!snapshot) return null;

  const validation = validateQuiz(snapshot.quiz);
  if (!validation.ok) {
    return null;
  }

  return snapshot;
}

function upsertQuizRecord(
  quiz: QuizV2,
  options: { origin?: QuizOrigin; updatedAt?: string } = {}
) {
  const validation = validateQuiz(quiz);
  if (!validation.ok) {
    throw new Error(validation.errors.join(" "));
  }

  const db = getDatabase();
  const updatedAt = options.updatedAt ?? nowIso();
  const origin = options.origin ?? "sqlite";
  const existing = db
    .prepare("SELECT created_at FROM quizzes WHERE id = ?")
    .get(quiz.id) as { created_at: string } | undefined;
  const createdAt = existing?.created_at ?? updatedAt;

  db.prepare(
    `
      INSERT INTO quizzes (
        id,
        title,
        version,
        payload,
        question_count,
        has_images,
        group_id,
        source_provider,
        source_url,
        origin,
        created_at,
        updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        title = excluded.title,
        version = excluded.version,
        payload = excluded.payload,
        question_count = excluded.question_count,
        has_images = excluded.has_images,
        group_id = excluded.group_id,
        source_provider = excluded.source_provider,
        source_url = excluded.source_url,
        origin = excluded.origin,
        updated_at = excluded.updated_at
    `
  ).run(
    quiz.id,
    quiz.title,
    quiz.version,
    JSON.stringify(quiz),
    quiz.questions.length,
    quiz.questions.some((question) => Boolean(question.image)) ? 1 : 0,
    deriveGroup(quiz.id),
    quiz.source?.provider ?? null,
    quiz.source?.url ?? null,
    origin,
    createdAt,
    updatedAt
  );
}

export async function writeQuizToStore(
  quiz: QuizV2,
  options: { origin?: QuizOrigin; updatedAt?: string } = {}
) {
  upsertQuizRecord(quiz, options);
}

export async function readQuizFromStore(id: string): Promise<QuizV2 | null> {
  const row = getDatabase()
    .prepare("SELECT id, payload FROM quizzes WHERE id = ?")
    .get(id) as QuizRow | undefined;
  return parseQuizRow(row);
}

export async function quizExistsInStore(id: string) {
  const row = getDatabase()
    .prepare("SELECT 1 AS present FROM quizzes WHERE id = ?")
    .get(id) as { present: number } | undefined;
  return Boolean(row?.present);
}

export async function deleteQuizFromStore(id: string) {
  getDatabase().prepare("DELETE FROM quizzes WHERE id = ?").run(id);
}

export async function listQuizIdsFromStore() {
  return (getDatabase()
    .prepare("SELECT id FROM quizzes ORDER BY title COLLATE NOCASE ASC, id COLLATE NOCASE ASC")
    .all() as Array<{ id: string }>)
    .map((row) => row.id);
}

export async function listQuizManifestEntries(): Promise<QuizStoreManifestEntry[]> {
  return (getDatabase()
    .prepare(
      `
        SELECT id, title, question_count, has_images, group_id, updated_at
        FROM quizzes
        ORDER BY title COLLATE NOCASE ASC, id COLLATE NOCASE ASC
      `
    )
    .all() as Array<{
      id: string;
      title: string;
      question_count: number;
      has_images: number;
      group_id: string | null;
      updated_at: string;
    }>)
    .map((row) => ({
      id: row.id,
      title: row.title,
      updatedAt: row.updated_at,
      questionCount: row.question_count,
      hasImages: Boolean(row.has_images),
      group: row.group_id ?? undefined,
    }));
}

export async function listQuizzesFromStore(): Promise<QuizV2[]> {
  const rows = getDatabase()
    .prepare("SELECT id, payload FROM quizzes")
    .all() as QuizRow[];

  return rows
    .map((row) => parseQuizRow(row))
    .filter((quiz): quiz is QuizV2 => Boolean(quiz))
    .sort((a, b) => a.title.localeCompare(b.title));
}

export async function writeGovernanceRecordToStore(record: QuizGovernanceRecord) {
  getDatabase()
    .prepare(
      `
        INSERT INTO quiz_governance_records (
          quiz_id,
          state,
          current_version_id,
          published_version_id,
          created_at,
          updated_at,
          payload
        ) VALUES (?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(quiz_id) DO UPDATE SET
          state = excluded.state,
          current_version_id = excluded.current_version_id,
          published_version_id = excluded.published_version_id,
          created_at = excluded.created_at,
          updated_at = excluded.updated_at,
          payload = excluded.payload
      `
    )
    .run(
      record.quizId,
      record.state,
      record.currentVersionId ?? null,
      record.publishedVersionId ?? null,
      record.createdAt,
      record.updatedAt,
      JSON.stringify(record)
    );
}

export async function readGovernanceRecordFromStore(
  quizId: string
): Promise<QuizGovernanceRecord | null> {
  const row = getDatabase()
    .prepare("SELECT payload FROM quiz_governance_records WHERE quiz_id = ?")
    .get(quizId) as GovernanceRecordRow | undefined;
  return parseGovernanceRecordRow(row);
}

export async function listGovernanceRecordsFromStore(): Promise<QuizGovernanceRecord[]> {
  const rows = getDatabase()
    .prepare("SELECT payload FROM quiz_governance_records")
    .all() as GovernanceRecordRow[];
  return rows
    .map((row) => parseGovernanceRecordRow(row))
    .filter((record): record is QuizGovernanceRecord => Boolean(record));
}

export async function hasGovernanceRecordInStore(quizId: string) {
  const row = getDatabase()
    .prepare("SELECT 1 AS present FROM quiz_governance_records WHERE quiz_id = ?")
    .get(quizId) as { present: number } | undefined;
  return Boolean(row?.present);
}

export async function writeGovernanceVersionToStore(snapshot: QuizVersionSnapshot) {
  getDatabase()
    .prepare(
      `
        INSERT INTO quiz_governance_versions (quiz_id, version_id, created_at, payload)
        VALUES (?, ?, ?, ?)
        ON CONFLICT(quiz_id, version_id) DO UPDATE SET
          created_at = excluded.created_at,
          payload = excluded.payload
      `
    )
    .run(
      snapshot.quizId,
      snapshot.versionId,
      snapshot.createdAt,
      JSON.stringify(snapshot)
    );
}

export async function readGovernanceVersionFromStore(
  quizId: string,
  versionId: string
): Promise<QuizVersionSnapshot | null> {
  const row = getDatabase()
    .prepare(
      "SELECT payload FROM quiz_governance_versions WHERE quiz_id = ? AND version_id = ?"
    )
    .get(quizId, versionId) as GovernanceVersionRow | undefined;
  return parseGovernanceVersionRow(row);
}

export async function deleteGovernanceDataFromStore(quizId: string) {
  const db = getDatabase();
  db.prepare("DELETE FROM quiz_governance_versions WHERE quiz_id = ?").run(quizId);
  db.prepare("DELETE FROM quiz_governance_records WHERE quiz_id = ?").run(quizId);
}

export async function purgeQuizDomainFromStore(quizId: string) {
  await deleteGovernanceDataFromStore(quizId);
  getDatabase().prepare("DELETE FROM quiz_usage_stats WHERE quiz_id = ?").run(quizId);
  await deleteQuizFromStore(quizId);
}

export function recordQuizStartInStore(quizId: string, startedAt: string) {
  getDatabase()
    .prepare(
      `
        INSERT INTO quiz_usage_stats (quiz_id, start_count, completion_count, last_started_at)
        VALUES (?, 1, 0, ?)
        ON CONFLICT(quiz_id) DO UPDATE SET
          start_count = quiz_usage_stats.start_count + 1,
          last_started_at = excluded.last_started_at
      `
    )
    .run(quizId, startedAt);
}

export function recordQuizCompletionInStore(quizId: string, completedAt: string) {
  getDatabase()
    .prepare(
      `
        INSERT INTO quiz_usage_stats (quiz_id, start_count, completion_count, last_completed_at)
        VALUES (?, 0, 1, ?)
        ON CONFLICT(quiz_id) DO UPDATE SET
          completion_count = quiz_usage_stats.completion_count + 1,
          last_completed_at = excluded.last_completed_at
      `
    )
    .run(quizId, completedAt);
}

export async function listQuizUsageStatsFromStore(): Promise<QuizUsageStatsEntry[]> {
  return (getDatabase()
    .prepare(
      `
        SELECT quiz_id, start_count, completion_count, last_started_at, last_completed_at
        FROM quiz_usage_stats
      `
    )
    .all() as Array<{
      quiz_id: string;
      start_count: number;
      completion_count: number;
      last_started_at: string | null;
      last_completed_at: string | null;
    }>)
    .map((row) => ({
      quizId: row.quiz_id,
      startsAllTime: row.start_count,
      completionsAllTime: row.completion_count,
      lastStartedAt: row.last_started_at,
      lastCompletedAt: row.last_completed_at,
    }));
}

export function resetQuizUsageStatsForTests() {
  getDatabase().prepare("DELETE FROM quiz_usage_stats").run();
}
