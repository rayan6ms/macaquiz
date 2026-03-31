import { randomUUID } from "crypto";
import fs from "fs/promises";
import path from "path";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { QuizGovernanceRecord, QuizVersionSnapshot } from "../../src/lib/quizzes/governance";
import type { QuizV2 } from "../../src/lib/quizzes/types";

type QuizRowState = {
  id: string;
  title: string;
  payload: string;
  question_count: number;
  has_images: number;
  group_id: string | null;
  source_provider: string | null;
  source_url: string | null;
  origin: string;
  created_at: string;
  updated_at: string;
};

type UsageRowState = {
  quiz_id: string;
  start_count: number;
  completion_count: number;
  last_started_at: string | null;
  last_completed_at: string | null;
};

function buildQuiz(quizId: string, title = "SQLite Quiz"): QuizV2 {
  return {
    id: quizId,
    title,
    version: 2,
    source: {
      provider: "test",
      url: "test:quiz-store-sqlite",
    },
    questions: [
      {
        id: "q1",
        prompt: "Question 1",
        options: [
          { id: "A", text: "A" },
          { id: "B", text: "B" },
        ],
        correctOptionId: "A",
        image: null,
      },
    ],
  };
}

function createFakeSqliteDb() {
  const quizzes = new Map<string, QuizRowState>();
  const governanceRecords = new Map<string, { payload: string }>();
  const governanceVersions = new Map<string, { payload: string }>();
  const usageStats = new Map<string, UsageRowState>();

  const sortQuizzes = () =>
    Array.from(quizzes.values()).sort(
      (left, right) =>
        left.title.localeCompare(right.title, undefined, { sensitivity: "base" }) ||
        left.id.localeCompare(right.id, undefined, { sensitivity: "base" })
    );

  const db = {
    exec: vi.fn(),
    prepare(sql: string) {
      const compactSql = sql.replace(/\s+/g, " ").trim();

      return {
        get(...params: unknown[]) {
          if (compactSql.includes("SELECT COUNT(*) AS quiz_count FROM quizzes")) {
            return { quiz_count: quizzes.size };
          }

          if (compactSql === "SELECT created_at FROM quizzes WHERE id = ?") {
            const row = quizzes.get(String(params[0]));
            return row ? { created_at: row.created_at } : undefined;
          }

          if (compactSql === "SELECT id, payload FROM quizzes WHERE id = ?") {
            const row = quizzes.get(String(params[0]));
            return row ? { id: row.id, payload: row.payload } : undefined;
          }

          if (compactSql === "SELECT 1 AS present FROM quizzes WHERE id = ?") {
            return quizzes.has(String(params[0])) ? { present: 1 } : undefined;
          }

          if (
            compactSql === "SELECT payload FROM quiz_governance_records WHERE quiz_id = ?"
          ) {
            return governanceRecords.get(String(params[0]));
          }

          if (
            compactSql ===
            "SELECT 1 AS present FROM quiz_governance_records WHERE quiz_id = ?"
          ) {
            return governanceRecords.has(String(params[0])) ? { present: 1 } : undefined;
          }

          if (
            compactSql ===
            "SELECT payload FROM quiz_governance_versions WHERE quiz_id = ? AND version_id = ?"
          ) {
            return governanceVersions.get(`${params[0]}:${params[1]}`);
          }

          throw new Error(`Unsupported get SQL: ${compactSql}`);
        },
        all(...params: unknown[]) {
          if (
            compactSql ===
            "SELECT id FROM quizzes ORDER BY title COLLATE NOCASE ASC, id COLLATE NOCASE ASC"
          ) {
            return sortQuizzes().map((row) => ({ id: row.id }));
          }

          if (
            compactSql ===
            "SELECT id, title, question_count, has_images, group_id, updated_at FROM quizzes ORDER BY title COLLATE NOCASE ASC, id COLLATE NOCASE ASC"
          ) {
            return sortQuizzes().map((row) => ({
              id: row.id,
              title: row.title,
              question_count: row.question_count,
              has_images: row.has_images,
              group_id: row.group_id,
              updated_at: row.updated_at,
            }));
          }

          if (compactSql === "SELECT id, payload FROM quizzes") {
            return sortQuizzes().map((row) => ({ id: row.id, payload: row.payload }));
          }

          if (compactSql === "SELECT payload FROM quiz_governance_records") {
            return Array.from(governanceRecords.values());
          }

          if (
            compactSql ===
            "SELECT quiz_id, start_count, completion_count, last_started_at, last_completed_at FROM quiz_usage_stats"
          ) {
            return Array.from(usageStats.values());
          }

          if (
            compactSql.includes("FROM user_reports") ||
            compactSql.includes("FROM incident_logs")
          ) {
            return [];
          }

          if (compactSql.endsWith("LIMIT ?")) {
            return [];
          }

          void params;
          throw new Error(`Unsupported all SQL: ${compactSql}`);
        },
        run(...params: unknown[]) {
          if (compactSql.startsWith("INSERT INTO quizzes")) {
            const [
              id,
              title,
              version,
              payload,
              questionCount,
              hasImages,
              groupId,
              sourceProvider,
              sourceUrl,
              origin,
              createdAt,
              updatedAt,
            ] = params as [
              string,
              string,
              number,
              string,
              number,
              number,
              string | null,
              string | null,
              string | null,
              string,
              string,
              string,
            ];
            quizzes.set(id, {
              id,
              title,
              payload,
              question_count: questionCount,
              has_images: hasImages,
              group_id: groupId,
              source_provider: sourceProvider,
              source_url: sourceUrl,
              origin,
              created_at: createdAt,
              updated_at: updatedAt,
            });
            void version;
            return;
          }

          if (compactSql === "DELETE FROM quizzes WHERE id = ?") {
            quizzes.delete(String(params[0]));
            return;
          }

          if (compactSql.startsWith("INSERT INTO quiz_governance_records")) {
            governanceRecords.set(String(params[0]), { payload: String(params[6]) });
            return;
          }

          if (compactSql.startsWith("INSERT INTO quiz_governance_versions")) {
            governanceVersions.set(`${params[0]}:${params[1]}`, { payload: String(params[3]) });
            return;
          }

          if (compactSql === "DELETE FROM quiz_governance_versions WHERE quiz_id = ?") {
            const prefix = `${params[0]}:`;
            for (const key of Array.from(governanceVersions.keys())) {
              if (key.startsWith(prefix)) {
                governanceVersions.delete(key);
              }
            }
            return;
          }

          if (compactSql === "DELETE FROM quiz_governance_records WHERE quiz_id = ?") {
            governanceRecords.delete(String(params[0]));
            return;
          }

          if (
            compactSql.startsWith(
              "INSERT INTO quiz_usage_stats (quiz_id, start_count, completion_count, last_started_at)"
            )
          ) {
            const quizId = String(params[0]);
            const current = usageStats.get(quizId) ?? {
              quiz_id: quizId,
              start_count: 0,
              completion_count: 0,
              last_started_at: null,
              last_completed_at: null,
            };
            usageStats.set(quizId, {
              ...current,
              start_count: current.start_count + 1,
              last_started_at: String(params[1]),
            });
            return;
          }

          if (
            compactSql.startsWith(
              "INSERT INTO quiz_usage_stats (quiz_id, start_count, completion_count, last_completed_at)"
            )
          ) {
            const quizId = String(params[0]);
            const current = usageStats.get(quizId) ?? {
              quiz_id: quizId,
              start_count: 0,
              completion_count: 0,
              last_started_at: null,
              last_completed_at: null,
            };
            usageStats.set(quizId, {
              ...current,
              completion_count: current.completion_count + 1,
              last_completed_at: String(params[1]),
            });
            return;
          }

          if (compactSql === "DELETE FROM quiz_usage_stats WHERE quiz_id = ?") {
            usageStats.delete(String(params[0]));
            return;
          }

          if (compactSql === "DELETE FROM quiz_usage_stats") {
            usageStats.clear();
            return;
          }

          throw new Error(`Unsupported run SQL: ${compactSql}`);
        },
      };
    },
  };

  return { db, quizzes, governanceRecords, governanceVersions, usageStats };
}

async function loadSqliteStore(db: { exec(sql: string): void; prepare(sql: string): unknown }) {
  vi.doMock("../../src/lib/sqlite/driver", () => ({
    getSqliteDriver: () => ({
      name: "better-sqlite3" as const,
      open: () => db,
    }),
    getSqliteDriverError: () => undefined,
  }));

  return import("../../src/lib/quizzes/store");
}

const createdPaths: string[] = [];

afterEach(async () => {
  for (const targetPath of createdPaths.splice(0).reverse()) {
    await fs.rm(targetPath, { recursive: true, force: true });
  }

  vi.doUnmock("../../src/lib/sqlite/driver");
  vi.resetModules();
});

describe("quiz store sqlite path", () => {
  it("bootstraps canonical files into sqlite when the database is empty", async () => {
    const nonce = randomUUID().slice(0, 8);
    const rootDir = path.join(process.cwd(), "data", "quizzes", `sqlite-${nonce}`);
    const quizPath = path.join(rootDir, "topic", "quiz.json");
    const quizId = `sqlite-${nonce}-quiz-1`;

    createdPaths.push(rootDir);
    await fs.mkdir(path.dirname(quizPath), { recursive: true });
    await fs.writeFile(
      quizPath,
      JSON.stringify(buildQuiz(quizId, "SQLite Bootstrap Quiz"), null, 2),
      "utf8"
    );

    const infoSpy = vi.spyOn(console, "info").mockImplementation(() => {});
    const { db, quizzes } = createFakeSqliteDb();
    const store = await loadSqliteStore(db);

    await expect(store.listQuizIdsFromStore()).resolves.toContain(quizId);
    expect(quizzes.has(quizId)).toBe(true);
    expect(infoSpy).toHaveBeenCalled();
  });

  it("persists and filters quiz, governance, and usage data through sqlite queries", async () => {
    const { db, quizzes, governanceRecords, governanceVersions, usageStats } = createFakeSqliteDb();
    const quizId = `sqlite-${randomUUID().slice(0, 8)}-quiz-1`;
    const quiz = buildQuiz(quizId);

    quizzes.set("broken-json", {
      id: "broken-json",
      title: "Broken",
      payload: "{",
      question_count: 1,
      has_images: 0,
      group_id: null,
      source_provider: null,
      source_url: null,
      origin: "sqlite",
      created_at: "2026-03-01T00:00:00.000Z",
      updated_at: "2026-03-01T00:00:00.000Z",
    });

    const store = await loadSqliteStore(db);

    const record: QuizGovernanceRecord = {
      quizId,
      createdAt: "2026-03-05T10:00:00.000Z",
      updatedAt: "2026-03-06T10:00:00.000Z",
      state: "published",
      currentVersionId: "v1",
      publishedVersionId: "v1",
      versions: [],
      comments: [],
      flags: [],
      audit: [],
    };
    const version: QuizVersionSnapshot = {
      quizId,
      versionId: "v1",
      createdAt: "2026-03-05T10:00:00.000Z",
      actor: "test:editor",
      role: "editor",
      action: "quiz_create",
      note: "created",
      validationErrors: [],
      quiz,
    };

    await store.writeQuizToStore(quiz, { updatedAt: "2026-03-01T10:00:00.000Z" });
    await store.writeGovernanceRecordToStore(record);
    await store.writeGovernanceVersionToStore(version);
    store.recordQuizStartInStore(quizId, "2026-03-02T10:00:00.000Z");
    store.recordQuizCompletionInStore(quizId, "2026-03-03T10:00:00.000Z");

    governanceRecords.set("broken-record", { payload: "{" });
    governanceVersions.set("broken-version:v1", {
      payload: JSON.stringify({
        quizId: "broken-version",
        versionId: "v1",
        createdAt: "2026-03-05T10:00:00.000Z",
        actor: "test:editor",
        role: "editor",
        action: "quiz_create",
        validationErrors: [],
        quiz: {
          id: "broken-version",
          title: "Broken version",
          version: 1,
          questions: [],
        },
      }),
    });

    await expect(store.readQuizFromStore(quizId)).resolves.toEqual(quiz);
    await expect(store.readQuizFromStore("broken-json")).resolves.toBeNull();
    await expect(store.listQuizzesFromStore()).resolves.toContainEqual(quiz);
    await expect(store.listQuizManifestEntries()).resolves.toContainEqual({
      id: quizId,
      title: "SQLite Quiz",
      updatedAt: "2026-03-01T10:00:00.000Z",
      questionCount: 1,
      hasImages: false,
      group: quizId.split("-quiz-")[0],
    });
    await expect(store.readGovernanceRecordFromStore(quizId)).resolves.toEqual(record);
    await expect(store.readGovernanceRecordFromStore("broken-record")).resolves.toBeNull();
    await expect(store.listGovernanceRecordsFromStore()).resolves.toContainEqual(record);
    await expect(store.readGovernanceVersionFromStore(quizId, "v1")).resolves.toEqual(version);
    await expect(store.readGovernanceVersionFromStore("broken-version", "v1")).resolves.toBeNull();
    await expect(store.listQuizUsageStatsFromStore()).resolves.toEqual([
      {
        quizId,
        startsAllTime: 1,
        completionsAllTime: 1,
        lastStartedAt: "2026-03-02T10:00:00.000Z",
        lastCompletedAt: "2026-03-03T10:00:00.000Z",
      },
    ]);

    store.resetQuizUsageStatsForTests();
    await expect(store.listQuizUsageStatsFromStore()).resolves.toEqual([]);

    await store.deleteGovernanceDataFromStore(quizId);
    await expect(store.hasGovernanceRecordInStore(quizId)).resolves.toBe(false);

    await store.writeGovernanceRecordToStore(record);
    await store.writeGovernanceVersionToStore(version);
    store.recordQuizStartInStore(quizId, "2026-03-04T10:00:00.000Z");
    await store.purgeQuizDomainFromStore(quizId);

    await expect(store.quizExistsInStore(quizId)).resolves.toBe(false);
    expect(governanceRecords.has(quizId)).toBe(false);
    expect(governanceVersions.has(`${quizId}:v1`)).toBe(false);
    expect(usageStats.has(quizId)).toBe(false);
  });
});
