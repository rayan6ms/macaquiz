import { randomUUID } from "crypto";
import fs from "fs/promises";
import os from "os";
import path from "path";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { QuizGovernanceRecord, QuizVersionSnapshot } from "../../src/lib/quizzes/governance";
import type { QuizV2 } from "../../src/lib/quizzes/types";

const tempDirs: string[] = [];
const originalQuizDbPath = process.env.QUIZ_DB_PATH;

function buildQuiz(quizId: string): QuizV2 {
  return {
    id: quizId,
    title: "Store Coverage Quiz",
    version: 2,
    source: {
      provider: "test",
      url: "test:quiz-store",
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
        image: `/images/quizzes/${quizId}/q1.jpg`,
      },
    ],
  };
}

async function loadStoreWithTempDb() {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "mq-quiz-store-"));
  tempDirs.push(tempDir);
  process.env.QUIZ_DB_PATH = path.join(tempDir, "quizzes.sqlite");
  vi.resetModules();
  return import("../../src/lib/quizzes/store");
}

afterEach(async () => {
  if (originalQuizDbPath === undefined) {
    delete process.env.QUIZ_DB_PATH;
  } else {
    process.env.QUIZ_DB_PATH = originalQuizDbPath;
  }

  for (const tempDir of tempDirs.splice(0)) {
    await fs.rm(tempDir, { recursive: true, force: true });
  }

  vi.resetModules();
});

describe("quiz store", () => {
  it("persists manifest metadata and usage statistics", async () => {
    const store = await loadStoreWithTempDb();
    const quizId = `coverage-${randomUUID().slice(0, 8)}-quiz-1`;
    const quiz = buildQuiz(quizId);
    const group = quizId.split("-quiz-")[0];

    await store.writeQuizToStore(quiz, {
      updatedAt: "2026-03-01T10:00:00.000Z",
    });

    expect(await store.quizExistsInStore(quizId)).toBe(true);
    expect(await store.readQuizFromStore(quizId)).toEqual(quiz);

    store.recordQuizStartInStore(quizId, "2026-03-02T10:00:00.000Z");
    store.recordQuizStartInStore(quizId, "2026-03-03T10:00:00.000Z");
    store.recordQuizCompletionInStore(quizId, "2026-03-04T10:00:00.000Z");

    const manifest = await store.listQuizManifestEntries();
    const manifestEntry = manifest.find((entry) => entry.id === quizId);

    expect(manifestEntry).toEqual({
      id: quizId,
      title: "Store Coverage Quiz",
      updatedAt: "2026-03-01T10:00:00.000Z",
      questionCount: 1,
      hasImages: true,
      group,
    });

    const usageStats = await store.listQuizUsageStatsFromStore();
    expect(usageStats).toContainEqual({
      quizId,
      startsAllTime: 2,
      completionsAllTime: 1,
      lastStartedAt: "2026-03-03T10:00:00.000Z",
      lastCompletedAt: "2026-03-04T10:00:00.000Z",
    });
  });

  it("persists governance records and versions, then purges the full quiz domain", async () => {
    const store = await loadStoreWithTempDb();
    const quizId = `governance-${randomUUID().slice(0, 8)}-quiz-1`;
    const quiz = buildQuiz(quizId);

    await store.writeQuizToStore(quiz);
    store.recordQuizStartInStore(quizId, "2026-03-05T10:00:00.000Z");
    store.recordQuizCompletionInStore(quizId, "2026-03-06T10:00:00.000Z");

    const record: QuizGovernanceRecord = {
      quizId,
      createdAt: "2026-03-05T10:00:00.000Z",
      updatedAt: "2026-03-06T10:00:00.000Z",
      state: "published",
      currentVersionId: "v1",
      publishedVersionId: "v1",
      versions: [
        {
          versionId: "v1",
          createdAt: "2026-03-05T10:00:00.000Z",
          actor: "test:editor",
          role: "editor",
          action: "quiz_create",
          note: "initial publish",
          validationErrors: [],
        },
      ],
      comments: [
        {
          id: "comment-1",
          createdAt: "2026-03-05T10:05:00.000Z",
          actor: "test:editor",
          role: "editor",
          message: "ready",
        },
      ],
      flags: [],
      audit: [
        {
          id: "audit-1",
          createdAt: "2026-03-05T10:00:00.000Z",
          action: "publish",
          actor: "test:editor",
          role: "editor",
          toState: "published",
          versionId: "v1",
        },
      ],
    };

    const version: QuizVersionSnapshot = {
      quizId,
      versionId: "v1",
      createdAt: "2026-03-05T10:00:00.000Z",
      actor: "test:editor",
      role: "editor",
      action: "quiz_create",
      note: "initial publish",
      validationErrors: [],
      quiz,
    };

    await store.writeGovernanceRecordToStore(record);
    await store.writeGovernanceVersionToStore(version);

    expect(await store.hasGovernanceRecordInStore(quizId)).toBe(true);
    expect(await store.readGovernanceRecordFromStore(quizId)).toEqual(record);
    expect(await store.readGovernanceVersionFromStore(quizId, "v1")).toEqual(version);
    expect(await store.listGovernanceRecordsFromStore()).toContainEqual(record);

    await store.purgeQuizDomainFromStore(quizId);

    expect(await store.quizExistsInStore(quizId)).toBe(false);
    expect(await store.readQuizFromStore(quizId)).toBeNull();
    expect(await store.readGovernanceRecordFromStore(quizId)).toBeNull();
    expect(await store.readGovernanceVersionFromStore(quizId, "v1")).toBeNull();
    expect((await store.listQuizUsageStatsFromStore()).some((entry) => entry.quizId === quizId)).toBe(
      false
    );
  });
});
