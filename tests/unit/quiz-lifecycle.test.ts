import { randomUUID } from "crypto";
import fs from "fs/promises";
import path from "path";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { QuizV2 } from "../../src/lib/quizzes/types";

const quizzesRoot = path.join(process.cwd(), "data", "quizzes");
const governanceRoot = path.join(process.cwd(), "data", "quiz-governance");

const createdFiles: string[] = [];
const createdDirs: string[] = [];

const ORIGINAL_ADMIN_VIEWER_TOKEN = process.env.ADMIN_VIEWER_TOKEN;
const ORIGINAL_ADMIN_EDITOR_TOKEN = process.env.ADMIN_EDITOR_TOKEN;
const ORIGINAL_ADMIN_ADMIN_TOKEN = process.env.ADMIN_ADMIN_TOKEN;
const ORIGINAL_QUIZ_BUILDER_ADMIN_TOKEN = process.env.QUIZ_BUILDER_ADMIN_TOKEN;
const ORIGINAL_DEBUG_ADMIN_TOKEN = process.env.DEBUG_ADMIN_TOKEN;
const ORIGINAL_QUIZ_CACHE_CHECK_INTERVAL_MS = process.env.QUIZ_CACHE_CHECK_INTERVAL_MS;

function quizPath(quizId: string) {
  return path.join(quizzesRoot, `${quizId}.json`);
}

function buildQuiz(quizId: string, title: string): QuizV2 {
  return {
    id: quizId,
    title,
    version: 2,
    source: {
      provider: "test",
      url: "test:quiz-lifecycle",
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

async function writeQuizFile(quiz: QuizV2) {
  const filePath = quizPath(quiz.id);
  await fs.mkdir(quizzesRoot, { recursive: true });
  await fs.writeFile(filePath, `${JSON.stringify(quiz, null, 2)}\n`, "utf8");
  createdFiles.push(filePath);
}

afterEach(async () => {
  for (const filePath of createdFiles.splice(0)) {
    await fs.rm(filePath, { force: true });
  }

  for (const dirPath of createdDirs.splice(0)) {
    await fs.rm(dirPath, { recursive: true, force: true });
  }

  if (ORIGINAL_ADMIN_VIEWER_TOKEN === undefined) {
    delete process.env.ADMIN_VIEWER_TOKEN;
  } else {
    process.env.ADMIN_VIEWER_TOKEN = ORIGINAL_ADMIN_VIEWER_TOKEN;
  }

  if (ORIGINAL_ADMIN_EDITOR_TOKEN === undefined) {
    delete process.env.ADMIN_EDITOR_TOKEN;
  } else {
    process.env.ADMIN_EDITOR_TOKEN = ORIGINAL_ADMIN_EDITOR_TOKEN;
  }

  if (ORIGINAL_ADMIN_ADMIN_TOKEN === undefined) {
    delete process.env.ADMIN_ADMIN_TOKEN;
  } else {
    process.env.ADMIN_ADMIN_TOKEN = ORIGINAL_ADMIN_ADMIN_TOKEN;
  }

  if (ORIGINAL_QUIZ_BUILDER_ADMIN_TOKEN === undefined) {
    delete process.env.QUIZ_BUILDER_ADMIN_TOKEN;
  } else {
    process.env.QUIZ_BUILDER_ADMIN_TOKEN = ORIGINAL_QUIZ_BUILDER_ADMIN_TOKEN;
  }

  if (ORIGINAL_DEBUG_ADMIN_TOKEN === undefined) {
    delete process.env.DEBUG_ADMIN_TOKEN;
  } else {
    process.env.DEBUG_ADMIN_TOKEN = ORIGINAL_DEBUG_ADMIN_TOKEN;
  }

  if (ORIGINAL_QUIZ_CACHE_CHECK_INTERVAL_MS === undefined) {
    delete process.env.QUIZ_CACHE_CHECK_INTERVAL_MS;
  } else {
    process.env.QUIZ_CACHE_CHECK_INTERVAL_MS = ORIGINAL_QUIZ_CACHE_CHECK_INTERVAL_MS;
  }

  vi.resetModules();
});

describe("quiz lifecycle governance", () => {
  it("enforces role checks for lifecycle actions and published-only runtime", async () => {
    process.env.ADMIN_VIEWER_TOKEN = "viewer-token";
    process.env.ADMIN_EDITOR_TOKEN = "editor-token";
    process.env.ADMIN_ADMIN_TOKEN = "admin-token";
    process.env.QUIZ_CACHE_CHECK_INTERVAL_MS = "0";
    vi.resetModules();

    const builderRoute = await import("../../src/app/api/quiz-builder/route");
    const quizListRoute = await import("../../src/app/api/quizzes/route");

    const nonce = randomUUID().slice(0, 8);
    const topicId = `lifecycle-${nonce}`;
    const localQuizId = `quiz-${nonce}`;
    const canonicalQuizId = `${topicId}-${localQuizId}`;

    const form = new FormData();
    form.append("topicId", topicId);
    form.append("quizId", localQuizId);
    form.append("quizTitle", "Lifecycle Draft Quiz");
    form.append(
      "quizFile",
      new File(
        [
          JSON.stringify({
            title: "Lifecycle Draft Quiz",
            questions: [
              {
                id: "q1",
                title: "Question one",
                options: {
                  A: "A",
                  B: "B",
                },
                correct: "A",
              },
            ],
          }),
        ],
        "quiz.json",
        { type: "application/json" }
      )
    );

    const createResponse = await builderRoute.POST(
      new Request("http://localhost/api/quiz-builder", {
        method: "POST",
        headers: {
          Authorization: "Bearer editor-token",
        },
        body: form,
      })
    );

    expect(createResponse.status).toBe(200);
    const createPayload = (await createResponse.json()) as {
      quizId?: string;
      lifecycle?: { state?: string };
    };
    expect(createPayload.quizId).toBe(canonicalQuizId);
    expect(createPayload.lifecycle?.state).toBe("draft");

    createdFiles.push(path.join(governanceRoot, "records", `${canonicalQuizId}.json`));
    createdDirs.push(path.join(governanceRoot, "versions", canonicalQuizId));
    createdFiles.push(quizPath(canonicalQuizId));

    const runtimeBeforePublish = await quizListRoute.GET();
    const runtimeBeforePayload = (await runtimeBeforePublish.json()) as Array<{ id: string }>;
    expect(runtimeBeforePayload.some((quiz) => quiz.id === canonicalQuizId)).toBe(false);

    const reviewResponse = await builderRoute.PATCH(
      new Request("http://localhost/api/quiz-builder", {
        method: "PATCH",
        headers: {
          Authorization: "Bearer editor-token",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          action: "submit_review",
          topicId,
          quizId: localQuizId,
        }),
      })
    );
    expect(reviewResponse.status).toBe(200);

    const viewerPublishResponse = await builderRoute.PATCH(
      new Request("http://localhost/api/quiz-builder", {
        method: "PATCH",
        headers: {
          Authorization: "Bearer viewer-token",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          action: "publish",
          topicId,
          quizId: localQuizId,
        }),
      })
    );
    expect(viewerPublishResponse.status).toBe(403);

    const editorPublishResponse = await builderRoute.PATCH(
      new Request("http://localhost/api/quiz-builder", {
        method: "PATCH",
        headers: {
          Authorization: "Bearer editor-token",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          action: "publish",
          topicId,
          quizId: localQuizId,
        }),
      })
    );
    expect(editorPublishResponse.status).toBe(200);

    const runtimeAfterPublish = await quizListRoute.GET();
    const runtimeAfterPayload = (await runtimeAfterPublish.json()) as Array<{ id: string }>;
    expect(runtimeAfterPayload.some((quiz) => quiz.id === canonicalQuizId)).toBe(true);

    const editorArchiveResponse = await builderRoute.PATCH(
      new Request("http://localhost/api/quiz-builder", {
        method: "PATCH",
        headers: {
          Authorization: "Bearer editor-token",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          action: "archive",
          topicId,
          quizId: localQuizId,
        }),
      })
    );
    expect(editorArchiveResponse.status).toBe(403);

    const adminArchiveResponse = await builderRoute.PATCH(
      new Request("http://localhost/api/quiz-builder", {
        method: "PATCH",
        headers: {
          Authorization: "Bearer admin-token",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          action: "archive",
          topicId,
          quizId: localQuizId,
        }),
      })
    );
    expect(adminArchiveResponse.status).toBe(200);

    const runtimeAfterArchive = await quizListRoute.GET();
    const runtimeAfterArchivePayload = (await runtimeAfterArchive.json()) as Array<{ id: string }>;
    expect(runtimeAfterArchivePayload.some((quiz) => quiz.id === canonicalQuizId)).toBe(false);
  });

  it("rolls back to a previous immutable version", async () => {
    vi.resetModules();

    const governance = await import("../../src/lib/quizzes/governance");

    const nonce = randomUUID().slice(0, 8);
    const quizId = `rollback-${nonce}-quiz-1`;
    const quizV1 = buildQuiz(quizId, "Rollback Version 1");
    const quizV2 = buildQuiz(quizId, "Rollback Version 2");

    await writeQuizFile(quizV1);

    const first = await governance.captureQuizVersion({
      quiz: quizV1,
      identity: {
        actor: "test:admin",
        role: "admin",
      },
      action: "quiz_create",
      nextState: "published",
      note: "baseline",
    });

    await writeQuizFile(quizV2);
    const second = await governance.captureQuizVersion({
      quiz: quizV2,
      identity: {
        actor: "test:admin",
        role: "admin",
      },
      action: "quiz_update",
      nextState: "published",
      note: "updated",
    });

    createdFiles.push(path.join(governanceRoot, "records", `${quizId}.json`));
    createdDirs.push(path.join(governanceRoot, "versions", quizId));

    const rolledBack = await governance.rollbackQuizVersion({
      quizId,
      versionId: first.version.versionId,
      identity: {
        actor: "test:admin",
        role: "admin",
      },
      comment: "rollback",
    });

    expect(rolledBack.publishedVersionId).toBe(first.version.versionId);
    expect(rolledBack.currentVersionId).toBe(first.version.versionId);
    expect(rolledBack.state).toBe("published");

    const runtimeRaw = await fs.readFile(quizPath(quizId), "utf8");
    const runtimeQuiz = JSON.parse(runtimeRaw) as QuizV2;
    expect(runtimeQuiz.title).toBe("Rollback Version 1");

    const record = await governance.getQuizGovernanceRecord(quizId);
    expect(record?.versions.length).toBeGreaterThanOrEqual(2);
    expect(second.record.currentVersionId).toBe(second.version.versionId);
  });
});
