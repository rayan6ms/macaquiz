import { randomUUID } from "crypto";
import fs from "fs/promises";
import os from "os";
import path from "path";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { QuizV2 } from "../../src/lib/quizzes/types";

const createdPaths: string[] = [];
const originalCwd = process.cwd();

async function loadFallbackStore() {
  vi.resetModules();
  vi.doMock("../../src/lib/sqlite/driver", () => ({
    getSqliteDriver: () => null,
    getSqliteDriverError: () => new Error("sqlite unavailable"),
  }));

  return import("../../src/lib/quizzes/store");
}

afterEach(async () => {
  process.chdir(originalCwd);

  for (const targetPath of createdPaths.splice(0).reverse()) {
    await fs.rm(targetPath, { recursive: true, force: true });
  }

  vi.doUnmock("../../src/lib/sqlite/driver");
  vi.resetModules();
});

describe("quiz store fallback loading", () => {
  it("loads canonical quiz json files before legacy bundled quizzes", async () => {
    const nonce = randomUUID().slice(0, 8);
    const workspaceRoot = await fs.mkdtemp(path.join(os.tmpdir(), "macaquiz-quiz-store-"));
    process.chdir(workspaceRoot);
    createdPaths.push(workspaceRoot);

    const rootDir = path.join(workspaceRoot, "data", "quizzes", `coverage-${nonce}`);
    const quizPath = path.join(rootDir, "topic", "quiz.json");
    const quizId = `canonical-${nonce}-quiz-1`;

    await fs.mkdir(path.dirname(quizPath), { recursive: true });
    await fs.writeFile(
      quizPath,
      JSON.stringify(
        {
          id: quizId,
          title: "Canonical Coverage Quiz",
          version: 2,
          questions: [
            {
              id: "q1",
              prompt: "Canonical prompt",
              options: [
                { id: "A", text: "A" },
                { id: "B", text: "B" },
              ],
              correctOptionId: "A",
              image: null,
            },
          ],
        },
        null,
        2
      ),
      "utf8"
    );

    const store = await loadFallbackStore();

    await expect(store.listQuizIdsFromStore()).resolves.toContain(quizId);
    await expect(store.listQuizzesFromStore()).resolves.toContainEqual({
      id: quizId,
      title: "Canonical Coverage Quiz",
      version: 2,
      questions: [
        {
          id: "q1",
          prompt: "Canonical prompt",
          options: [
            { id: "A", text: "A" },
            { id: "B", text: "B" },
          ],
          correctOptionId: "A",
          image: null,
        },
      ],
    });

    store.recordQuizStartInStore(quizId, "2026-03-07T10:00:00.000Z");
    store.recordQuizCompletionInStore(quizId, "2026-03-08T10:00:00.000Z");

    await expect(store.listQuizUsageStatsFromStore()).resolves.toEqual([
      {
        quizId,
        startsAllTime: 1,
        completionsAllTime: 1,
        lastStartedAt: "2026-03-07T10:00:00.000Z",
        lastCompletedAt: "2026-03-08T10:00:00.000Z",
      },
    ]);

    store.resetQuizUsageStatsForTests();
    await expect(store.listQuizUsageStatsFromStore()).resolves.toEqual([]);

    await store.deleteQuizFromStore(quizId);
    await expect(store.readQuizFromStore(quizId)).resolves.toBeNull();
  });

  it("normalizes legacy quiz files when sqlite is unavailable", async () => {
    const nonce = randomUUID().slice(0, 8);
    const topicId = `legacy-${nonce}`;
    const localQuizId = `quiz-${nonce}`;
    const workspaceRoot = await fs.mkdtemp(path.join(os.tmpdir(), "macaquiz-quiz-store-"));
    process.chdir(workspaceRoot);
    createdPaths.push(workspaceRoot);

    const rootDir = path.join(workspaceRoot, "src", "app", "lib", "data", "games", topicId);
    const quizPath = path.join(rootDir, `${localQuizId}.json`);
    const canonicalQuizId = `${topicId}-${localQuizId}`;

    await fs.mkdir(rootDir, { recursive: true });
    await fs.writeFile(
      quizPath,
      JSON.stringify(
        {
          questions: [
            {
              title: "Legacy prompt",
              options: [" Option A ", "Option B"],
              correct: "A",
              image: `/images/games/${topicId}/${localQuizId}/q1.jpg`,
            },
          ],
        },
        null,
        2
      ),
      "utf8"
    );

    const store = await loadFallbackStore();

    await expect(store.quizExistsInStore(canonicalQuizId)).resolves.toBe(true);
    await expect(store.readQuizFromStore(canonicalQuizId)).resolves.toEqual({
      id: canonicalQuizId,
      title: localQuizId,
      version: 2,
      questions: [
        {
          id: "q1",
          prompt: "Legacy prompt",
          options: [
            { id: "A", text: "Option A" },
            { id: "B", text: "Option B" },
          ],
          correctOptionId: "A",
          image: `/images/quizzes/${canonicalQuizId}/q1.jpg`,
        },
      ],
    });

    const manifest = await store.listQuizManifestEntries();
    expect(manifest).toContainEqual({
      id: canonicalQuizId,
      title: localQuizId,
      updatedAt: expect.any(String),
      questionCount: 1,
      hasImages: true,
      group: topicId,
    });

    await expect(
      store.writeQuizToStore({
        id: `${canonicalQuizId}-invalid`,
        title: "Invalid quiz",
        version: 1,
        questions: [],
      } as unknown as QuizV2)
    ).rejects.toThrow();
  });
});
