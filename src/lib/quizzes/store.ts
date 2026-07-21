import fs from "fs";
import fsp from "fs/promises";
import path from "path";
import type { QuizGovernanceRecord, QuizVersionSnapshot } from "./governance";
import {
  getSqliteDriver,
  getSqliteDriverError,
  type SqliteDatabase,
} from "../sqlite/driver";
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

type StoredQuizRecord = {
  quiz: QuizV2;
  origin: QuizOrigin;
  createdAt: string;
  updatedAt: string;
};

type LegacyQuizQuestion = {
  id?: unknown;
  title?: unknown;
  prompt?: unknown;
  options?: unknown;
  correct?: unknown;
  image?: unknown;
};

type LegacyQuiz = {
  id?: unknown;
  title?: unknown;
  source?: QuizV2["source"];
  questions?: LegacyQuizQuestion[];
};

type FallbackState = {
  ready: boolean;
  loadPromise: Promise<void> | null;
  quizzes: Map<string, StoredQuizRecord>;
  governanceRecords: Map<string, QuizGovernanceRecord>;
  governanceVersions: Map<string, QuizVersionSnapshot>;
  usageStats: Map<string, QuizUsageStatsEntry>;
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

const LEGACY_QUIZ_ROOT = path.join(
  /* turbopackIgnore: true */ process.cwd(),
  "src",
  "app",
  "lib",
  "data",
  "games"
);
const CANONICAL_QUIZ_ROOT = path.join(/* turbopackIgnore: true */ process.cwd(), "data", "quizzes");
const OPTION_LETTERS = ["A", "B", "C", "D", "E", "F", "G", "H"];
const LEGACY_IMAGE_PREFIX = "/images/games/";
const CANONICAL_IMAGE_PREFIX = "/images/quizzes/";

let database: SqliteDatabase | null = null;
let databaseFailureLogged = false;
let sqliteBootstrapReady = false;
let sqliteBootstrapPromise: Promise<void> | null = null;
const fallbackState: FallbackState = {
  ready: false,
  loadPromise: null,
  quizzes: new Map(),
  governanceRecords: new Map(),
  governanceVersions: new Map(),
  usageStats: new Map(),
};

function deriveGroup(quizId: string) {
  if (quizId.includes("-quiz-")) {
    return quizId.split("-quiz-")[0] || null;
  }
  return null;
}

function deriveQuizTopicId(quiz: QuizV2) {
  const explicit = quiz.topic?.id?.trim();
  if (explicit) return explicit;
  const sourceTopic = quiz.source?.url?.startsWith("topic:")
    ? quiz.source.url.slice("topic:".length).trim()
    : "";
  return sourceTopic || deriveGroup(quiz.id);
}

function nowIso() {
  return new Date().toISOString();
}

function logDatabaseFailureOnce(error: unknown) {
  if (databaseFailureLogged) return;
  databaseFailureLogged = true;
  const message = error instanceof Error ? error.message : String(error);
  console.warn(`[quiz-store] SQLite driver unavailable, using bundled quiz fallback. ${message}`);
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

  const driver = getSqliteDriver();
  if (!driver) {
    logDatabaseFailureOnce(getSqliteDriverError());
    return null;
  }

  try {
    fs.mkdirSync(path.dirname(QUIZ_DB_PATH), { recursive: true });
    const db = driver.open(QUIZ_DB_PATH);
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
  } catch (error) {
    logDatabaseFailureOnce(error);
    return null;
  }
}

async function ensureSqliteBootstrapReady() {
  const db = getDatabase();
  if (!db || sqliteBootstrapReady) return;

  if (!sqliteBootstrapPromise) {
    sqliteBootstrapPromise = (async () => {
      const row = db
        .prepare("SELECT COUNT(*) AS quiz_count FROM quizzes")
        .get() as { quiz_count?: number } | undefined;
      if ((row?.quiz_count ?? 0) > 0) {
        sqliteBootstrapReady = true;
        return;
      }

      const bundled = await loadBundledQuizRecords();
      for (const record of bundled.values()) {
        upsertQuizRecord(record.quiz, {
          origin: record.origin,
          updatedAt: record.updatedAt,
        });
      }

      if (bundled.size > 0) {
        console.info(`[quiz-store] Bootstrapped ${bundled.size} quizzes into SQLite.`);
      }

      sqliteBootstrapReady = true;
    })().finally(() => {
      sqliteBootstrapPromise = null;
    });
  }

  await sqliteBootstrapPromise;
}

async function pathExists(targetPath: string) {
  try {
    await fsp.access(targetPath);
    return true;
  } catch {
    return false;
  }
}

async function walkJsonFiles(dir: string): Promise<string[]> {
  let entries: fs.Dirent[] = [];
  try {
    entries = await fsp.readdir(dir, { withFileTypes: true });
  } catch {
    return [];
  }

  const files: string[] = [];
  for (const entry of entries) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...(await walkJsonFiles(fullPath)));
      continue;
    }

    if (entry.isFile() && entry.name.endsWith(".json")) {
      files.push(fullPath);
    }
  }

  return files;
}

function normalizeLegacyOptions(optionsValue: unknown) {
  if (Array.isArray(optionsValue)) {
    return optionsValue.map((entry, index) => ({
      id: OPTION_LETTERS[index] ?? String(index + 1),
      text: String(entry ?? "").trim(),
    }));
  }

  if (!optionsValue || typeof optionsValue !== "object") {
    return [];
  }

  return Object.entries(optionsValue as Record<string, unknown>).map(([id, text]) => ({
    id: String(id),
    text: String(text ?? "").trim(),
  }));
}

function toCanonicalQuizId(groupId: string, legacyId: string) {
  if (!groupId || legacyId.startsWith(`${groupId}-`)) {
    return legacyId;
  }
  return `${groupId}-${legacyId}`;
}

function normalizeLegacyImagePath(
  imagePath: unknown,
  canonicalQuizId: string
): string | null {
  if (typeof imagePath !== "string" || !imagePath.trim()) {
    return null;
  }

  if (imagePath.startsWith(CANONICAL_IMAGE_PREFIX)) {
    return imagePath;
  }

  if (!imagePath.startsWith(LEGACY_IMAGE_PREFIX)) {
    return null;
  }

  const parts = imagePath.slice(LEGACY_IMAGE_PREFIX.length).split("/");
  const fileName = parts[parts.length - 1];
  if (!fileName) {
    return null;
  }

  return `${CANONICAL_IMAGE_PREFIX}${canonicalQuizId}/${fileName}`;
}

function toStoredQuizRecord(
  quiz: QuizV2,
  updatedAt: string,
  origin: QuizOrigin = "legacy-json"
): StoredQuizRecord {
  return {
    quiz,
    origin,
    createdAt: updatedAt,
    updatedAt,
  };
}

async function readCanonicalQuizFile(filePath: string): Promise<StoredQuizRecord | null> {
  try {
    const raw = await fsp.readFile(filePath, "utf8");
    const quiz = JSON.parse(raw) as QuizV2;
    const validation = validateQuiz(quiz);
    if (!validation.ok) return null;
    const stat = await fsp.stat(filePath);
    return toStoredQuizRecord(quiz, new Date(stat.mtimeMs).toISOString(), "migrated-json");
  } catch {
    return null;
  }
}

async function readLegacyQuizFile(filePath: string): Promise<StoredQuizRecord | null> {
  try {
    const raw = await fsp.readFile(filePath, "utf8");
    const legacyQuiz = JSON.parse(raw) as LegacyQuiz;
    const groupId = path.basename(path.dirname(filePath));
    const legacyId =
      typeof legacyQuiz.id === "string" && legacyQuiz.id.trim()
        ? legacyQuiz.id.trim()
        : path.basename(filePath, ".json");
    const canonicalQuizId = toCanonicalQuizId(groupId, legacyId);
    const questions = Array.isArray(legacyQuiz.questions) ? legacyQuiz.questions : [];
    const quiz: QuizV2 = {
      id: canonicalQuizId,
      title:
        typeof legacyQuiz.title === "string" && legacyQuiz.title.trim()
          ? legacyQuiz.title.trim()
          : legacyId,
      version: 2,
      source: legacyQuiz.source,
      questions: questions.map((question, index) => ({
        id:
          typeof question.id === "string" && question.id.trim()
            ? question.id.trim()
            : `q${index + 1}`,
        prompt:
          typeof question.prompt === "string"
            ? question.prompt
            : typeof question.title === "string"
              ? question.title
              : "",
        options: normalizeLegacyOptions(question.options),
        correctOptionId:
          typeof question.correct === "string" && question.correct.trim()
            ? question.correct.trim()
            : null,
        image: normalizeLegacyImagePath(question.image, canonicalQuizId),
      })),
    };
    const validation = validateQuiz(quiz);
    if (!validation.ok) return null;
    const stat = await fsp.stat(filePath);
    return toStoredQuizRecord(quiz, new Date(stat.mtimeMs).toISOString(), "legacy-json");
  } catch {
    return null;
  }
}

async function loadBundledQuizRecords() {
  const records = new Map<string, StoredQuizRecord>();

  if (await pathExists(CANONICAL_QUIZ_ROOT)) {
    const files = await walkJsonFiles(CANONICAL_QUIZ_ROOT);
    for (const filePath of files.sort()) {
      const record = await readCanonicalQuizFile(filePath);
      if (record) {
        records.set(record.quiz.id, record);
      }
    }
  }

  if (records.size > 0) {
    return records;
  }

  if (!(await pathExists(LEGACY_QUIZ_ROOT))) {
    return records;
  }

  const files = await walkJsonFiles(LEGACY_QUIZ_ROOT);
  for (const filePath of files.sort()) {
    const record = await readLegacyQuizFile(filePath);
    if (record) {
      records.set(record.quiz.id, record);
    }
  }

  return records;
}

async function ensureFallbackReady() {
  if (fallbackState.ready) return;

  if (!fallbackState.loadPromise) {
    fallbackState.loadPromise = (async () => {
      const bundled = await loadBundledQuizRecords();
      for (const [quizId, record] of bundled.entries()) {
        if (!fallbackState.quizzes.has(quizId)) {
          fallbackState.quizzes.set(quizId, record);
        }
      }
      fallbackState.ready = true;
    })().finally(() => {
      fallbackState.loadPromise = null;
    });
  }

  await fallbackState.loadPromise;
}

function listFallbackQuizRecords() {
  return Array.from(fallbackState.quizzes.values()).sort((a, b) =>
    a.quiz.title.localeCompare(b.quiz.title)
  );
}

function getFallbackUsageStats(quizId: string) {
  return (
    fallbackState.usageStats.get(quizId) ?? {
      quizId,
      startsAllTime: 0,
      completionsAllTime: 0,
      lastStartedAt: null,
      lastCompletedAt: null,
    }
  );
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
  if (!db) {
    throw new Error("SQLite database unavailable.");
  }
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
    deriveQuizTopicId(quiz),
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
  const db = getDatabase();
  if (db) {
    await ensureSqliteBootstrapReady();
    upsertQuizRecord(quiz, options);
    return;
  }

  await ensureFallbackReady();
  const validation = validateQuiz(quiz);
  if (!validation.ok) {
    throw new Error(validation.errors.join(" "));
  }
  const updatedAt = options.updatedAt ?? nowIso();
  const existing = fallbackState.quizzes.get(quiz.id);
  fallbackState.quizzes.set(quiz.id, {
    quiz: structuredClone(quiz),
    origin: options.origin ?? existing?.origin ?? "sqlite",
    createdAt: existing?.createdAt ?? updatedAt,
    updatedAt,
  });
}

export async function readQuizFromStore(id: string): Promise<QuizV2 | null> {
  const db = getDatabase();
  if (db) {
    await ensureSqliteBootstrapReady();
    const row = db
      .prepare("SELECT id, payload FROM quizzes WHERE id = ?")
      .get(id) as QuizRow | undefined;
    return parseQuizRow(row);
  }

  await ensureFallbackReady();
  const record = fallbackState.quizzes.get(id);
  return record ? structuredClone(record.quiz) : null;
}

export async function quizExistsInStore(id: string) {
  const db = getDatabase();
  if (db) {
    await ensureSqliteBootstrapReady();
    const row = db
      .prepare("SELECT 1 AS present FROM quizzes WHERE id = ?")
      .get(id) as { present: number } | undefined;
    return Boolean(row?.present);
  }

  await ensureFallbackReady();
  return fallbackState.quizzes.has(id);
}

export async function deleteQuizFromStore(id: string) {
  const db = getDatabase();
  if (db) {
    await ensureSqliteBootstrapReady();
    db.prepare("DELETE FROM quizzes WHERE id = ?").run(id);
    return;
  }

  await ensureFallbackReady();
  fallbackState.quizzes.delete(id);
}

export async function listQuizIdsFromStore() {
  const db = getDatabase();
  if (db) {
    await ensureSqliteBootstrapReady();
    return (db
      .prepare("SELECT id FROM quizzes ORDER BY title COLLATE NOCASE ASC, id COLLATE NOCASE ASC")
      .all() as Array<{ id: string }>)
      .map((row) => row.id);
  }

  await ensureFallbackReady();
  return listFallbackQuizRecords().map((record) => record.quiz.id);
}

export async function listQuizManifestEntries(): Promise<QuizStoreManifestEntry[]> {
  const db = getDatabase();
  if (db) {
    await ensureSqliteBootstrapReady();
    return (db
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

  await ensureFallbackReady();
  return listFallbackQuizRecords().map((record) => ({
    id: record.quiz.id,
    title: record.quiz.title,
    updatedAt: record.updatedAt,
    questionCount: record.quiz.questions.length,
    hasImages: record.quiz.questions.some((question) => Boolean(question.image)),
    group: deriveQuizTopicId(record.quiz) ?? undefined,
  }));
}

export async function listQuizzesFromStore(): Promise<QuizV2[]> {
  const db = getDatabase();
  if (db) {
    await ensureSqliteBootstrapReady();
    const rows = db.prepare("SELECT id, payload FROM quizzes").all() as QuizRow[];

    return rows
      .map((row) => parseQuizRow(row))
      .filter((quiz): quiz is QuizV2 => Boolean(quiz))
      .sort((a, b) => a.title.localeCompare(b.title));
  }

  await ensureFallbackReady();
  return listFallbackQuizRecords().map((record) => structuredClone(record.quiz));
}

export async function writeGovernanceRecordToStore(record: QuizGovernanceRecord) {
  const db = getDatabase();
  if (db) {
    await ensureSqliteBootstrapReady();
    db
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
    return;
  }

  await ensureFallbackReady();
  fallbackState.governanceRecords.set(record.quizId, structuredClone(record));
}

export async function readGovernanceRecordFromStore(
  quizId: string
): Promise<QuizGovernanceRecord | null> {
  const db = getDatabase();
  if (db) {
    await ensureSqliteBootstrapReady();
    const row = db
      .prepare("SELECT payload FROM quiz_governance_records WHERE quiz_id = ?")
      .get(quizId) as GovernanceRecordRow | undefined;
    return parseGovernanceRecordRow(row);
  }

  await ensureFallbackReady();
  const record = fallbackState.governanceRecords.get(quizId);
  return record ? structuredClone(record) : null;
}

export async function listGovernanceRecordsFromStore(): Promise<QuizGovernanceRecord[]> {
  const db = getDatabase();
  if (db) {
    await ensureSqliteBootstrapReady();
    const rows = db
      .prepare("SELECT payload FROM quiz_governance_records")
      .all() as GovernanceRecordRow[];
    return rows
      .map((row) => parseGovernanceRecordRow(row))
      .filter((record): record is QuizGovernanceRecord => Boolean(record));
  }

  await ensureFallbackReady();
  return Array.from(fallbackState.governanceRecords.values()).map((record) =>
    structuredClone(record)
  );
}

export async function hasGovernanceRecordInStore(quizId: string) {
  const db = getDatabase();
  if (db) {
    await ensureSqliteBootstrapReady();
    const row = db
      .prepare("SELECT 1 AS present FROM quiz_governance_records WHERE quiz_id = ?")
      .get(quizId) as { present: number } | undefined;
    return Boolean(row?.present);
  }

  await ensureFallbackReady();
  return fallbackState.governanceRecords.has(quizId);
}

export async function writeGovernanceVersionToStore(snapshot: QuizVersionSnapshot) {
  const db = getDatabase();
  if (db) {
    await ensureSqliteBootstrapReady();
    db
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
    return;
  }

  await ensureFallbackReady();
  fallbackState.governanceVersions.set(
    `${snapshot.quizId}:${snapshot.versionId}`,
    structuredClone(snapshot)
  );
}

export async function readGovernanceVersionFromStore(
  quizId: string,
  versionId: string
): Promise<QuizVersionSnapshot | null> {
  const db = getDatabase();
  if (db) {
    await ensureSqliteBootstrapReady();
    const row = db
      .prepare(
        "SELECT payload FROM quiz_governance_versions WHERE quiz_id = ? AND version_id = ?"
      )
      .get(quizId, versionId) as GovernanceVersionRow | undefined;
    return parseGovernanceVersionRow(row);
  }

  await ensureFallbackReady();
  const record = fallbackState.governanceVersions.get(`${quizId}:${versionId}`);
  return record ? structuredClone(record) : null;
}

export async function deleteGovernanceDataFromStore(quizId: string) {
  const db = getDatabase();
  if (db) {
    await ensureSqliteBootstrapReady();
    db.prepare("DELETE FROM quiz_governance_versions WHERE quiz_id = ?").run(quizId);
    db.prepare("DELETE FROM quiz_governance_records WHERE quiz_id = ?").run(quizId);
    return;
  }

  await ensureFallbackReady();
  fallbackState.governanceRecords.delete(quizId);
  for (const key of Array.from(fallbackState.governanceVersions.keys())) {
    if (key.startsWith(`${quizId}:`)) {
      fallbackState.governanceVersions.delete(key);
    }
  }
}

export async function purgeQuizDomainFromStore(quizId: string) {
  await deleteGovernanceDataFromStore(quizId);
  const db = getDatabase();
  if (db) {
    db.prepare("DELETE FROM quiz_usage_stats WHERE quiz_id = ?").run(quizId);
  } else {
    fallbackState.usageStats.delete(quizId);
  }
  await deleteQuizFromStore(quizId);
}

export function recordQuizStartInStore(quizId: string, startedAt: string) {
  const db = getDatabase();
  if (db) {
    db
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
    return;
  }

  const current = getFallbackUsageStats(quizId);
  fallbackState.usageStats.set(quizId, {
    ...current,
    startsAllTime: current.startsAllTime + 1,
    lastStartedAt: startedAt,
  });
}

export function recordQuizCompletionInStore(quizId: string, completedAt: string) {
  const db = getDatabase();
  if (db) {
    db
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
    return;
  }

  const current = getFallbackUsageStats(quizId);
  fallbackState.usageStats.set(quizId, {
    ...current,
    completionsAllTime: current.completionsAllTime + 1,
    lastCompletedAt: completedAt,
  });
}

export async function listQuizUsageStatsFromStore(): Promise<QuizUsageStatsEntry[]> {
  const db = getDatabase();
  if (db) {
    await ensureSqliteBootstrapReady();
    return (db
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

  await ensureFallbackReady();
  return Array.from(fallbackState.usageStats.values()).map((entry) => ({ ...entry }));
}

export function resetQuizUsageStatsForTests() {
  const db = getDatabase();
  if (db) {
    db.prepare("DELETE FROM quiz_usage_stats").run();
    return;
  }

  fallbackState.usageStats.clear();
}
