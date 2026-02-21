import { randomUUID } from "crypto";
import fs from "fs/promises";
import path from "path";
import { afterEach, describe, expect, it, vi } from "vitest";

const canonicalRoot = path.join(process.cwd(), "data", "quizzes");
const governanceRoot = path.join(process.cwd(), "data", "quiz-governance");
const legacyRoot = path.join(process.cwd(), "src", "app", "lib", "data", "games");

const createdFiles: string[] = [];
const createdDirs: string[] = [];

const originalQuizCacheCheckInterval = process.env.QUIZ_CACHE_CHECK_INTERVAL_MS;
const originalAdminToken = process.env.QUIZ_BUILDER_ADMIN_TOKEN;
const originalDebugToken = process.env.DEBUG_ADMIN_TOKEN;

async function writeCanonicalQuiz(quizId: string, title = "Canonical Test Quiz") {
  const quizPath = path.join(canonicalRoot, `${quizId}.json`);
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
            prompt: "Pergunta de teste",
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
  createdFiles.push(quizPath);
}

async function writeLegacyQuiz(topicId: string, localQuizId: string) {
  const topicDir = path.join(legacyRoot, topicId);
  const quizPath = path.join(topicDir, `${localQuizId}.json`);

  await fs.mkdir(topicDir, { recursive: true });
  createdDirs.push(topicDir);

  await fs.writeFile(
    quizPath,
    JSON.stringify(
      {
        id: localQuizId,
        title: "Legacy-only Quiz",
        questions: [
          {
            id: "q1",
            title: "Pergunta legacy",
            options: {
              A: "A",
              B: "B",
            },
            correct: "A",
          },
        ],
      },
      null,
      2
    ),
    "utf8"
  );
  createdFiles.push(quizPath);
}

afterEach(async () => {
  for (const filePath of createdFiles.splice(0)) {
    await fs.rm(filePath, { force: true });
  }

  // Remove temp directories after files are deleted.
  for (const dirPath of createdDirs.splice(0)) {
    await fs.rm(dirPath, { recursive: true, force: true });
  }

  if (originalQuizCacheCheckInterval === undefined) {
    delete process.env.QUIZ_CACHE_CHECK_INTERVAL_MS;
  } else {
    process.env.QUIZ_CACHE_CHECK_INTERVAL_MS = originalQuizCacheCheckInterval;
  }

  if (originalAdminToken === undefined) {
    delete process.env.QUIZ_BUILDER_ADMIN_TOKEN;
  } else {
    process.env.QUIZ_BUILDER_ADMIN_TOKEN = originalAdminToken;
  }

  if (originalDebugToken === undefined) {
    delete process.env.DEBUG_ADMIN_TOKEN;
  } else {
    process.env.DEBUG_ADMIN_TOKEN = originalDebugToken;
  }

  vi.resetModules();
});

describe("quiz content source unification", () => {
  it("serves topic summaries from canonical quizzes and ignores legacy-only files", async () => {
    const nonce = randomUUID().slice(0, 8);
    const topicId = `source-${nonce}`;
    const canonicalLocalQuizId = `quiz-${nonce}`;
    const legacyOnlyLocalQuizId = `quiz-legacy-${nonce}`;

    const canonicalQuizId = `${topicId}-${canonicalLocalQuizId}`;
    await writeCanonicalQuiz(canonicalQuizId);
    await writeLegacyQuiz(topicId, legacyOnlyLocalQuizId);

    process.env.QUIZ_CACHE_CHECK_INTERVAL_MS = "0";
    process.env.QUIZ_BUILDER_ADMIN_TOKEN = "builder-token";
    vi.resetModules();

    const builderRoute = await import("../../src/app/api/quiz-builder/route");
    const quizListRoute = await import("../../src/app/api/quizzes/route");

    const builderResponse = await builderRoute.GET(
      new Request("http://localhost/api/quiz-builder", {
        headers: {
          Authorization: "Bearer builder-token",
        },
      })
    );
    expect(builderResponse.status).toBe(200);

    const builderPayload = (await builderResponse.json()) as {
      topics: Array<{ id: string; quizzes: Array<{ id: string }> }>;
    };

    const topic = builderPayload.topics.find((entry) => entry.id === topicId);
    expect(topic).toBeTruthy();
    expect(topic?.quizzes.some((quiz) => quiz.id === canonicalLocalQuizId)).toBe(true);
    expect(topic?.quizzes.some((quiz) => quiz.id === legacyOnlyLocalQuizId)).toBe(false);

    const quizzesResponse = await quizListRoute.GET();
    expect(quizzesResponse.status).toBe(200);

    const quizzesPayload = (await quizzesResponse.json()) as Array<{ id: string }>;
    expect(quizzesPayload.some((quiz) => quiz.id === canonicalQuizId)).toBe(true);
    expect(
      quizzesPayload.some((quiz) => quiz.id === `${topicId}-${legacyOnlyLocalQuizId}`)
    ).toBe(false);
  });

  it("writes new quizzes as draft and only exposes after review/publish", async () => {
    const nonce = randomUUID().slice(0, 8);
    const topicId = `builder-${nonce}`;
    const localQuizId = `quiz-${nonce}`;
    const canonicalQuizId = `${topicId}-${localQuizId}`;

    process.env.QUIZ_CACHE_CHECK_INTERVAL_MS = "0";
    process.env.QUIZ_BUILDER_ADMIN_TOKEN = "builder-token";
    delete process.env.DEBUG_ADMIN_TOKEN;
    vi.resetModules();

    const builderRoute = await import("../../src/app/api/quiz-builder/route");
    const quizListRoute = await import("../../src/app/api/quizzes/route");

    const form = new FormData();
    form.append("topicId", topicId);
    form.append("quizId", localQuizId);
    form.append("quizTitle", "Builder Canonical Quiz");
    form.append(
      "quizFile",
      new File(
        [
          JSON.stringify({
            title: "Arquivo base",
            questions: [
              {
                id: "q1",
                title: "Pergunta criada pelo builder",
                options: {
                  A: "Alternativa A",
                  B: "Alternativa B",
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

    const postResponse = await builderRoute.POST(
      new Request("http://localhost/api/quiz-builder", {
        method: "POST",
        headers: {
          Authorization: "Bearer builder-token",
        },
        body: form,
      })
    );

    expect(postResponse.status).toBe(200);
    const postPayload = (await postResponse.json()) as {
      ok: boolean;
      quizId?: string;
      lifecycle?: { state?: string };
    };
    expect(postPayload.ok).toBe(true);
    expect(postPayload.quizId).toBe(canonicalQuizId);
    expect(postPayload.lifecycle?.state).toBe("draft");

    const canonicalPath = path.join(canonicalRoot, `${canonicalQuizId}.json`);
    createdFiles.push(canonicalPath);
    createdFiles.push(path.join(governanceRoot, "records", `${canonicalQuizId}.json`));
    createdDirs.push(path.join(governanceRoot, "versions", canonicalQuizId));

    const persisted = JSON.parse(await fs.readFile(canonicalPath, "utf8")) as {
      id: string;
      version: number;
      questions: Array<{ prompt: string; correctOptionId: string; image: string }>;
    };

    expect(persisted.id).toBe(canonicalQuizId);
    expect(persisted.version).toBe(2);
    expect(persisted.questions[0]?.prompt).toBe("Pergunta criada pelo builder");
    expect(persisted.questions[0]?.correctOptionId).toBe("A");
    expect(persisted.questions[0]?.image).toBe(
      `/images/quizzes/${canonicalQuizId}/q1.jpg`
    );

    const quizzesResponse = await quizListRoute.GET();
    expect(quizzesResponse.status).toBe(200);

    const quizzesPayload = (await quizzesResponse.json()) as Array<{ id: string }>;
    expect(quizzesPayload.some((quiz) => quiz.id === canonicalQuizId)).toBe(false);

    const submitReview = await builderRoute.PATCH(
      new Request("http://localhost/api/quiz-builder", {
        method: "PATCH",
        headers: {
          Authorization: "Bearer builder-token",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          action: "submit_review",
          topicId,
          quizId: localQuizId,
          comment: "ready for review",
        }),
      })
    );
    expect(submitReview.status).toBe(200);

    const publish = await builderRoute.PATCH(
      new Request("http://localhost/api/quiz-builder", {
        method: "PATCH",
        headers: {
          Authorization: "Bearer builder-token",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          action: "publish",
          topicId,
          quizId: localQuizId,
          comment: "approved",
        }),
      })
    );
    expect(publish.status).toBe(200);

    const quizzesAfterPublishResponse = await quizListRoute.GET();
    expect(quizzesAfterPublishResponse.status).toBe(200);
    const quizzesAfterPublish = (await quizzesAfterPublishResponse.json()) as Array<{ id: string }>;
    expect(quizzesAfterPublish.some((quiz) => quiz.id === canonicalQuizId)).toBe(true);
  });
});
