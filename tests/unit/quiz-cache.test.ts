import { randomUUID } from "crypto";
import fs from "fs/promises";
import path from "path";
import { afterEach, describe, expect, it, vi } from "vitest";

const originalCacheCheckInterval = process.env.QUIZ_CACHE_CHECK_INTERVAL_MS;
const originalRedisUrl = process.env.REDIS_URL;

const quizId = `cache-test-${randomUUID()}`;
const quizPath = path.join(process.cwd(), "data", "quizzes", `${quizId}.json`);

async function writeQuiz(title: string, prompt: string) {
  await fs.writeFile(
    quizPath,
    JSON.stringify(
      {
        id: quizId,
        title,
        version: 2,
        questions: [
          {
            id: "q1",
            prompt,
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
}

afterEach(async () => {
  await fs.rm(quizPath, { force: true });

  if (originalCacheCheckInterval === undefined) {
    delete process.env.QUIZ_CACHE_CHECK_INTERVAL_MS;
  } else {
    process.env.QUIZ_CACHE_CHECK_INTERVAL_MS = originalCacheCheckInterval;
  }

  if (originalRedisUrl === undefined) {
    delete process.env.REDIS_URL;
  } else {
    process.env.REDIS_URL = originalRedisUrl;
  }

  vi.resetModules();
});

describe("quiz cache invalidation", () => {
  it("refreshes summary and preview when the quiz file changes", async () => {
    process.env.QUIZ_CACHE_CHECK_INTERVAL_MS = "0";
    delete process.env.REDIS_URL;
    vi.resetModules();

    await writeQuiz("Cache Test Title 1", "Prompt one");

    const quizzes = await import("../../src/lib/quizzes");

    const firstSummaries = await quizzes.listQuizSummaries();
    const firstSummary = firstSummaries.find((summary) => summary.id === quizId);
    expect(firstSummary?.title).toBe("Cache Test Title 1");

    const firstPreview = await quizzes.getQuizPreview(quizId);
    expect(firstPreview?.firstQuestionPrompt).toBe("Prompt one");

    await writeQuiz("Cache Test Title 2", "Prompt two");

    const secondSummaries = await quizzes.listQuizSummaries();
    const secondSummary = secondSummaries.find((summary) => summary.id === quizId);
    expect(secondSummary?.title).toBe("Cache Test Title 2");

    const secondPreview = await quizzes.getQuizPreview(quizId);
    expect(secondPreview?.firstQuestionPrompt).toBe("Prompt two");
  });

  it("drops deleted quizzes from cached summaries", async () => {
    process.env.QUIZ_CACHE_CHECK_INTERVAL_MS = "0";
    delete process.env.REDIS_URL;
    vi.resetModules();

    await writeQuiz("Cache Test Title", "Prompt one");
    const quizzes = await import("../../src/lib/quizzes");

    const beforeDelete = await quizzes.listQuizSummaries();
    expect(beforeDelete.some((summary) => summary.id === quizId)).toBe(true);

    await fs.rm(quizPath, { force: true });

    const afterDelete = await quizzes.listQuizSummaries();
    expect(afterDelete.some((summary) => summary.id === quizId)).toBe(false);
  });
});
