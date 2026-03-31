import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { QuizV2 } from "../../src/lib/quizzes/types";

const state = vi.hoisted(() => {
  const fs = {
    access: vi.fn(),
    mkdir: vi.fn(),
    writeFile: vi.fn(),
  };

  const opsLogger = {
    warn: vi.fn(),
    info: vi.fn(),
  };

  return {
    fs,
    opsLogger,
    authorizeAdminRequest: vi.fn(),
    authorizeAdminSessionMutation: vi.fn(),
    evaluateRateLimits: vi.fn(),
    invalidateQuizCache: vi.fn(),
    addQuizReviewComment: vi.fn(),
    captureQuizVersion: vi.fn(),
    flagQuiz: vi.fn(),
    getQuizGovernanceRecord: vi.fn(),
    getQuizLifecycleDetails: vi.fn(),
    listQuizLifecycleSummaries: vi.fn(),
    resolveQuizFlag: vi.fn(),
    rollbackQuizVersion: vi.fn(),
    transitionQuizLifecycle: vi.fn(),
    listQuizzesFromStore: vi.fn(),
    listGovernanceRecordsFromStore: vi.fn(),
    listQuizUsageStatsFromStore: vi.fn(),
    quizExistsInStore: vi.fn(),
    readQuizFromStore: vi.fn(),
    writeQuizToStore: vi.fn(),
    validateQuiz: vi.fn(),
    getProductAnalyticsSnapshot: vi.fn(),
  };
});

vi.mock("fs/promises", () => ({
  default: state.fs,
}));

vi.mock("../../src/lib/ops/logger", () => ({
  opsLogger: state.opsLogger,
}));

vi.mock("../../src/lib/ops/adminAuth", () => ({
  authorizeAdminRequest: state.authorizeAdminRequest,
  authorizeAdminSessionMutation: state.authorizeAdminSessionMutation,
}));

vi.mock("../../src/lib/security/distributedControls", () => ({
  evaluateRateLimits: state.evaluateRateLimits,
}));

vi.mock("../../src/lib/quizzes/cache", () => ({
  invalidateQuizCache: state.invalidateQuizCache,
}));

vi.mock("../../src/lib/quizzes/governance", () => ({
  addQuizReviewComment: state.addQuizReviewComment,
  captureQuizVersion: state.captureQuizVersion,
  flagQuiz: state.flagQuiz,
  getQuizGovernanceRecord: state.getQuizGovernanceRecord,
  getQuizLifecycleDetails: state.getQuizLifecycleDetails,
  listQuizLifecycleSummaries: state.listQuizLifecycleSummaries,
  resolveQuizFlag: state.resolveQuizFlag,
  rollbackQuizVersion: state.rollbackQuizVersion,
  transitionQuizLifecycle: state.transitionQuizLifecycle,
}));

vi.mock("../../src/lib/quizzes/store", () => ({
  listQuizzesFromStore: state.listQuizzesFromStore,
  listGovernanceRecordsFromStore: state.listGovernanceRecordsFromStore,
  listQuizUsageStatsFromStore: state.listQuizUsageStatsFromStore,
  quizExistsInStore: state.quizExistsInStore,
  readQuizFromStore: state.readQuizFromStore,
  writeQuizToStore: state.writeQuizToStore,
}));

vi.mock("../../src/lib/quizzes/validate", () => ({
  MAX_QUIZ_QUESTIONS: 20,
  validateQuiz: state.validateQuiz,
}));

vi.mock("../../src/lib/ops/analytics", () => ({
  getProductAnalyticsSnapshot: state.getProductAnalyticsSnapshot,
}));

function makeIdentity(overrides?: Partial<{
  actor: string;
  role: "viewer" | "editor" | "admin";
  authType: "session" | "machine_token";
}>) {
  return {
    actor: "editor-1",
    role: "editor" as const,
    capabilities: ["quiz:read", "quiz:mutate"],
    authType: "machine_token" as const,
    source: "test",
    ...overrides,
  };
}

function makeLifecycleRecord(
  overrides?: Partial<{
    quizId: string;
    state: "draft" | "in_review" | "published" | "archived";
    currentVersionId: string | null;
    publishedVersionId: string | null;
  }>
) {
  return {
    quizId: "science-quiz-1",
    createdAt: "2026-03-24T10:00:00.000Z",
    updatedAt: "2026-03-24T10:00:00.000Z",
    state: "draft" as const,
    currentVersionId: "version-1",
    publishedVersionId: null,
    versions: [],
    comments: [],
    flags: [],
    audit: [],
    ...overrides,
  };
}

function makeQuiz(overrides?: Partial<QuizV2>): QuizV2 {
  return {
    id: "science-quiz-1",
    title: "Science Quiz",
    version: 2,
    source: {
      provider: "quiz-builder",
      url: "topic:science",
    },
    questions: [
      {
        id: "q1",
        prompt: "Which planet is red?",
        options: [
          { id: "A", text: "Mars" },
          { id: "B", text: "Venus" },
        ],
        correctOptionId: "A",
      },
    ],
    ...overrides,
  };
}

function makeBuilderJson(overrides?: Record<string, unknown>) {
  return JSON.stringify({
    title: "Science Quiz",
    questions: [
      {
        id: "q1",
        title: "Which planet is red?",
        options: { A: "Mars", B: "Venus" },
        correct: "A",
      },
    ],
    ...overrides,
  });
}

function makeJsonFile(contents = makeBuilderJson(), name = "quiz.json") {
  return new File([contents], name, { type: "application/json" });
}

function makeJpegFile(name = "image.jpg", contents = "jpeg-binary") {
  return new File([contents], name, { type: "image/jpeg" });
}

function makePngFile(name = "image.png", contents = "png-binary") {
  return new File([contents], name, { type: "image/png" });
}

async function getRoute() {
  return import("../../src/app/api/quiz-builder/route");
}

beforeEach(() => {
  state.fs.access.mockResolvedValue(undefined);
  state.fs.mkdir.mockResolvedValue(undefined);
  state.fs.writeFile.mockResolvedValue(undefined);

  state.authorizeAdminRequest.mockReturnValue({
    ok: true,
    identity: makeIdentity(),
  });
  state.authorizeAdminSessionMutation.mockImplementation(
    (_request: Request, identity: ReturnType<typeof makeIdentity>) => ({
      ok: true,
      identity,
    })
  );
  state.evaluateRateLimits.mockResolvedValue({
    allowed: true,
    retryAfterMs: 0,
  });
  state.invalidateQuizCache.mockResolvedValue(undefined);

  state.addQuizReviewComment.mockResolvedValue(makeLifecycleRecord());
  state.captureQuizVersion.mockResolvedValue({
    record: makeLifecycleRecord(),
    version: { versionId: "version-1" },
  });
  state.flagQuiz.mockResolvedValue(makeLifecycleRecord());
  state.getQuizGovernanceRecord.mockResolvedValue(null);
  state.getQuizLifecycleDetails.mockResolvedValue(makeLifecycleRecord());
  state.listQuizLifecycleSummaries.mockResolvedValue([]);
  state.resolveQuizFlag.mockResolvedValue(makeLifecycleRecord());
  state.rollbackQuizVersion.mockResolvedValue(makeLifecycleRecord());
  state.transitionQuizLifecycle.mockResolvedValue(makeLifecycleRecord());

  state.listQuizzesFromStore.mockResolvedValue([]);
  state.listGovernanceRecordsFromStore.mockResolvedValue([]);
  state.listQuizUsageStatsFromStore.mockResolvedValue([]);
  state.quizExistsInStore.mockResolvedValue(false);
  state.readQuizFromStore.mockResolvedValue(null);
  state.writeQuizToStore.mockResolvedValue(undefined);
  state.validateQuiz.mockReturnValue({ ok: true, errors: [] });
  state.getProductAnalyticsSnapshot.mockReturnValue({
    contentPerformance: {
      quizzes: [],
    },
  });
});

afterEach(() => {
  vi.clearAllMocks();
});

describe("/api/quiz-builder", () => {
  it("rejects unauthorized reads and mutations", async () => {
    const route = await getRoute();

    state.authorizeAdminRequest.mockReturnValueOnce({
      ok: false,
      status: 401,
      reason: "missing_credentials",
      message: "Missing credentials.",
    });

    const readResponse = await route.GET(new Request("http://localhost/api/quiz-builder"));
    expect(readResponse.status).toBe(401);
    await expect(readResponse.json()).resolves.toMatchObject({
      ok: false,
      code: "NOT_AUTHORIZED",
    });

    state.authorizeAdminRequest.mockReturnValueOnce({
      ok: false,
      status: 403,
      reason: "forbidden",
      message: "Forbidden.",
    });

    const mutationResponse = await route.POST(
      new Request("http://localhost/api/quiz-builder", {
        method: "POST",
        body: new FormData(),
      })
    );
    expect(mutationResponse.status).toBe(403);
    await expect(mutationResponse.json()).resolves.toMatchObject({
      ok: false,
      code: "FORBIDDEN",
    });
  });

  it("rejects session-backed mutations from an invalid origin", async () => {
    const route = await getRoute();

    state.authorizeAdminRequest.mockReturnValue({
      ok: true,
      identity: makeIdentity({ authType: "session" }),
    });
    state.authorizeAdminSessionMutation.mockReturnValue({
      ok: false,
      status: 403,
      reason: "forbidden",
      message: "Invalid origin.",
    });

    const response = await route.POST(
      new Request("http://localhost/api/quiz-builder", {
        method: "POST",
        headers: { Origin: "https://evil.example" },
        body: new FormData(),
      })
    );

    expect(response.status).toBe(403);
    await expect(response.json()).resolves.toMatchObject({
      ok: false,
      code: "INVALID_ORIGIN",
      error: "Invalid origin.",
    });
  });

  it("returns 429 with retry-after metadata when mutations are rate limited", async () => {
    const route = await getRoute();

    state.evaluateRateLimits.mockResolvedValue({
      allowed: false,
      retryAfterMs: 2500,
    });

    const response = await route.POST(
      new Request("http://localhost/api/quiz-builder", {
        method: "POST",
        body: new FormData(),
      })
    );

    expect(response.status).toBe(429);
    expect(response.headers.get("Retry-After")).toBe("3");
    await expect(response.json()).resolves.toMatchObject({
      ok: false,
      code: "RATE_LIMITED",
      retryAfterMs: 2500,
    });
  });

  it("rejects invalid JSON lifecycle payloads, malformed ids, and unsupported actions", async () => {
    const route = await getRoute();

    const invalidJson = await route.PATCH(
      new Request("http://localhost/api/quiz-builder", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: "{bad",
      })
    );
    expect(invalidJson.status).toBe(400);
    await expect(invalidJson.json()).resolves.toEqual({
      error: "Invalid JSON payload.",
    });

    const invalidIds = await route.PATCH(
      new Request("http://localhost/api/quiz-builder", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "comment",
          topicId: "bad topic",
          quizId: "quiz 1",
          comment: "Needs work",
        }),
      })
    );
    expect(invalidIds.status).toBe(400);
    await expect(invalidIds.json()).resolves.toEqual({
      error: "Invalid topic or quiz id.",
    });

    const invalidAction = await route.PATCH(
      new Request("http://localhost/api/quiz-builder", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "explode",
          topicId: "science",
          quizId: "quiz-1",
        }),
      })
    );
    expect(invalidAction.status).toBe(400);
    await expect(invalidAction.json()).resolves.toEqual({
      error: "Unsupported lifecycle action.",
    });
  });

  it("rejects oversized JSON uploads, too many images, non-JPEG images, and malformed slugs", async () => {
    const route = await getRoute();

    const largeForm = new FormData();
    largeForm.append("topicId", "science");
    largeForm.append("quizId", "quiz-1");
    largeForm.append("quizFile", makeJsonFile("x".repeat(512 * 1024 + 1)));

    const oversized = await route.POST(
      new Request("http://localhost/api/quiz-builder", {
        method: "POST",
        body: largeForm,
      })
    );
    expect(oversized.status).toBe(413);
    await expect(oversized.json()).resolves.toMatchObject({
      error: expect.stringContaining("Arquivo JSON excede o limite"),
    });

    const tooManyImagesForm = new FormData();
    tooManyImagesForm.append("topicId", "science");
    tooManyImagesForm.append("quizId", "quiz-1");
    tooManyImagesForm.append("quizFile", makeJsonFile());
    for (let index = 0; index < 65; index += 1) {
      tooManyImagesForm.append(`image_${index}`, makeJpegFile(`img-${index}.jpg`));
    }

    const tooManyImages = await route.POST(
      new Request("http://localhost/api/quiz-builder", {
        method: "POST",
        body: tooManyImagesForm,
      })
    );
    expect(tooManyImages.status).toBe(400);
    await expect(tooManyImages.json()).resolves.toEqual({
      error: "Too many uploaded images. Limit is 64.",
    });

    const pngForm = new FormData();
    pngForm.append("topicId", "science");
    pngForm.append("quizId", "quiz-1");
    pngForm.append("quizFile", makeJsonFile());
    pngForm.append("image_0", makePngFile());

    const pngResponse = await route.POST(
      new Request("http://localhost/api/quiz-builder", {
        method: "POST",
        body: pngForm,
      })
    );
    expect(pngResponse.status).toBe(400);
    await expect(pngResponse.json()).resolves.toEqual({
      error: "All uploaded images must be JPG/JPEG files.",
    });

    const badSlugForm = new FormData();
    badSlugForm.append("topicId", "bad topic");
    badSlugForm.append("quizId", "quiz-1");
    badSlugForm.append("quizFile", makeJsonFile());

    const badSlug = await route.POST(
      new Request("http://localhost/api/quiz-builder", {
        method: "POST",
        body: badSlugForm,
      })
    );
    expect(badSlug.status).toBe(400);
    await expect(badSlug.json()).resolves.toEqual({
      error: "Slug inválido para tema ou quiz.",
    });
  });

  it("rejects builder payloads that exceed the maximum question count", async () => {
    const route = await getRoute();
    const form = new FormData();
    form.append("topicId", "science");
    form.append("quizId", "quiz-1");
    form.append(
      "quizData",
      JSON.stringify({
        title: "Science Quiz",
        questions: Array.from({ length: 21 }, (_, index) => ({
          id: `q${index + 1}`,
          title: `Question ${index + 1}`,
          options: { A: "Alpha", B: "Beta" },
          correct: "A",
        })),
      })
    );

    const response = await route.POST(
      new Request("http://localhost/api/quiz-builder", {
        method: "POST",
        body: form,
      })
    );

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({
      error: "O quiz pode ter no máximo 20 perguntas.",
    });
  });

  it("creates a draft quiz from builder JSON and invalidates cache", async () => {
    const route = await getRoute();
    const form = new FormData();
    form.append("topicId", "science");
    form.append("quizId", "quiz-9");
    form.append("quizTitle", "Planets");
    form.append("quizFile", makeJsonFile());
    form.append("image_0", makeJpegFile());

    const response = await route.POST(
      new Request("http://localhost/api/quiz-builder", {
        method: "POST",
        body: form,
      })
    );

    expect(response.status).toBe(200);
    expect(state.writeQuizToStore).toHaveBeenCalledWith(
      expect.objectContaining({
        id: "science-quiz-9",
        title: "Planets",
        questions: [
          expect.objectContaining({
            image: "/images/quizzes/science-quiz-9/q1.jpg",
          }),
        ],
      })
    );
    expect(state.fs.mkdir).toHaveBeenCalled();
    expect(state.fs.writeFile).toHaveBeenCalled();
    expect(state.captureQuizVersion).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "quiz_create",
        nextState: "draft",
      })
    );
    expect(state.invalidateQuizCache).toHaveBeenCalled();
    await expect(response.json()).resolves.toMatchObject({
      ok: true,
      quizId: "science-quiz-9",
    });
  });

  it("does not assign image urls when a new builder quiz has no uploaded images", async () => {
    const route = await getRoute();
    const form = new FormData();
    form.append("topicId", "science");
    form.append("quizId", "quiz-10");
    form.append("quizTitle", "No Images");
    form.append("quizFile", makeJsonFile());

    const response = await route.POST(
      new Request("http://localhost/api/quiz-builder", {
        method: "POST",
        body: form,
      })
    );

    expect(response.status).toBe(200);
    expect(state.writeQuizToStore).toHaveBeenCalledWith(
      expect.objectContaining({
        id: "science-quiz-10",
        title: "No Images",
        questions: [
          expect.not.objectContaining({
            image: expect.any(String),
          }),
        ],
      })
    );
    expect(state.fs.writeFile).not.toHaveBeenCalled();
  });

  it("updates an existing quiz and moves published content back to draft", async () => {
    const route = await getRoute();
    const existingQuiz = makeQuiz({
      id: "science-quiz-1",
      questions: [
        {
          id: "q1",
          prompt: "Which planet is red?",
          options: [
            { id: "A", text: "Mars" },
            { id: "B", text: "Venus" },
          ],
          correctOptionId: "A",
          image: "/legacy/path/q1.jpg",
        },
      ],
    });

    state.readQuizFromStore.mockImplementation(async (quizId: string) =>
      quizId === "science-quiz-1" ? existingQuiz : null
    );
    state.getQuizGovernanceRecord.mockResolvedValue(
      makeLifecycleRecord({ state: "published", publishedVersionId: "version-1" })
    );

    const form = new FormData();
    form.append("topicId", "science");
    form.append("quizId", "quiz-1");
    form.append(
      "quizData",
      makeBuilderJson({
        title: "Science Quiz",
        questions: [
          {
            id: "q1",
            title: "Which planet is red?",
            options: { A: "Mars", B: "Venus" },
            correct: "A",
          },
        ],
      })
    );
    form.append("image_0", makeJpegFile("replacement.jpg"));

    const response = await route.PUT(
      new Request("http://localhost/api/quiz-builder", {
        method: "PUT",
        body: form,
      })
    );

    expect(response.status).toBe(200);
    expect(state.writeQuizToStore).toHaveBeenCalledWith(
      expect.objectContaining({
        id: "science-quiz-1",
        questions: [
          expect.objectContaining({
            image: "/images/quizzes/science-quiz-1/q1.jpg",
          }),
        ],
      })
    );
    expect(state.captureQuizVersion).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "quiz_update",
        nextState: "draft",
      })
    );
    expect(state.invalidateQuizCache).toHaveBeenCalled();
    await expect(response.json()).resolves.toMatchObject({
      ok: true,
      quizId: "science-quiz-1",
    });
  });

  it("returns stable missing-quiz error shapes for lookups", async () => {
    const route = await getRoute();

    const missingRead = await route.GET(
      new Request("http://localhost/api/quiz-builder?topicId=science&quizId=quiz-404")
    );
    expect(missingRead.status).toBe(404);
    await expect(missingRead.json()).resolves.toEqual({
      error: "Quiz não encontrado.",
    });

    const form = new FormData();
    form.append("topicId", "science");
    form.append("quizId", "quiz-404");

    const missingUpdate = await route.PUT(
      new Request("http://localhost/api/quiz-builder", {
        method: "PUT",
        body: form,
      })
    );
    expect(missingUpdate.status).toBe(404);
    await expect(missingUpdate.json()).resolves.toEqual({
      error: "Quiz não encontrado.",
    });
  });

  it("lists lifecycle summaries with the requested filter", async () => {
    const route = await getRoute();

    state.listQuizLifecycleSummaries.mockResolvedValue([
      {
        quizId: "science-quiz-1",
        topicId: "science",
        localQuizId: "quiz-1",
        title: "Science Quiz",
        questionCount: 1,
        state: "draft",
        currentVersionId: "version-1",
        publishedVersionId: null,
        versionCount: 1,
        openFlags: 0,
        commentsCount: 0,
        updatedAt: "2026-03-24T10:00:00.000Z",
      },
    ]);

    const response = await route.GET(
      new Request("http://localhost/api/quiz-builder?lifecycle=1&state=draft")
    );

    expect(response.status).toBe(200);
    expect(state.listQuizLifecycleSummaries).toHaveBeenCalledWith("draft");
    await expect(response.json()).resolves.toEqual({
      quizzes: [
        expect.objectContaining({
          quizId: "science-quiz-1",
          state: "draft",
        }),
      ],
    });
  });

  it("supports comment and flag governance mutations", async () => {
    const route = await getRoute();
    const lifecycle = makeLifecycleRecord({ state: "in_review" });

    state.readQuizFromStore.mockResolvedValue(makeQuiz());
    state.addQuizReviewComment.mockResolvedValue(lifecycle);
    state.flagQuiz.mockResolvedValue(lifecycle);

    const commentResponse = await route.PATCH(
      new Request("http://localhost/api/quiz-builder", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "comment",
          topicId: "science",
          quizId: "quiz-1",
          comment: "Looks good.",
        }),
      })
    );
    expect(commentResponse.status).toBe(200);
    expect(state.addQuizReviewComment).toHaveBeenCalledWith({
      quizId: "science-quiz-1",
      identity: { actor: "editor-1", role: "editor" },
      message: "Looks good.",
    });

    const flagResponse = await route.PATCH(
      new Request("http://localhost/api/quiz-builder", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "flag",
          topicId: "science",
          quizId: "quiz-1",
          reason: "Source needs verification.",
        }),
      })
    );
    expect(flagResponse.status).toBe(200);
    expect(state.flagQuiz).toHaveBeenCalledWith({
      quizId: "science-quiz-1",
      identity: { actor: "editor-1", role: "editor" },
      reason: "Source needs verification.",
    });
  });

  it("supports resolve-flag and rollback governance mutations", async () => {
    const route = await getRoute();

    state.authorizeAdminRequest.mockReturnValue({
      ok: true,
      identity: makeIdentity({ role: "admin" }),
    });
    state.readQuizFromStore.mockResolvedValue(makeQuiz());
    state.resolveQuizFlag.mockResolvedValue(makeLifecycleRecord({ state: "draft" }));
    state.rollbackQuizVersion.mockResolvedValue(makeLifecycleRecord({ state: "draft" }));

    const resolveResponse = await route.PATCH(
      new Request("http://localhost/api/quiz-builder", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "resolve_flag",
          topicId: "science",
          quizId: "quiz-1",
          flagId: "flag-1",
          comment: "Resolved after review.",
        }),
      })
    );
    expect(resolveResponse.status).toBe(200);
    expect(state.resolveQuizFlag).toHaveBeenCalledWith({
      quizId: "science-quiz-1",
      flagId: "flag-1",
      identity: { actor: "editor-1", role: "admin" },
      note: "Resolved after review.",
    });

    const rollbackResponse = await route.PATCH(
      new Request("http://localhost/api/quiz-builder", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "rollback",
          topicId: "science",
          quizId: "quiz-1",
          versionId: "version-1",
          comment: "Revert to previous draft.",
        }),
      })
    );
    expect(rollbackResponse.status).toBe(200);
    expect(state.rollbackQuizVersion).toHaveBeenCalledWith({
      quizId: "science-quiz-1",
      versionId: "version-1",
      identity: { actor: "editor-1", role: "admin" },
      comment: "Revert to previous draft.",
    });
    expect(state.invalidateQuizCache).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["publish", "published", "editor"],
    ["request_changes", "draft", "editor"],
    ["archive", "archived", "admin"],
  ] as const)(
    "transitions lifecycle for %s actions and invalidates cache",
    async (action, nextState, role) => {
      const route = await getRoute();

      state.authorizeAdminRequest.mockReturnValue({
        ok: true,
        identity: makeIdentity({ role }),
      });
      state.readQuizFromStore.mockResolvedValue(makeQuiz());
      state.transitionQuizLifecycle.mockResolvedValue(
        makeLifecycleRecord({ state: nextState })
      );

      const response = await route.PATCH(
        new Request("http://localhost/api/quiz-builder", {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action,
            topicId: "science",
            quizId: "quiz-1",
            comment: `${action} note`,
          }),
        })
      );

      expect(response.status).toBe(200);
      expect(state.transitionQuizLifecycle).toHaveBeenCalledWith({
        quizId: "science-quiz-1",
        nextState,
        identity: { actor: "editor-1", role },
        comment: `${action} note`,
      });
      expect(state.invalidateQuizCache).toHaveBeenCalled();
      await expect(response.json()).resolves.toEqual({
        ok: true,
        lifecycle: expect.objectContaining({ state: nextState }),
      });
    }
  );
});
