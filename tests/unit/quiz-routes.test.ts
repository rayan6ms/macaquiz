import { afterEach, describe, expect, it, vi } from "vitest";

const listQuizSummariesMock = vi.fn();
const getQuizPreviewMock = vi.fn();
const listQuizzesFromStoreMock = vi.fn();
const listGovernanceRecordsFromStoreMock = vi.fn();
const listQuizUsageStatsFromStoreMock = vi.fn();
const readQuizFromStoreMock = vi.fn();
const getProductAnalyticsSnapshotMock = vi.fn();

vi.mock("../../src/lib/quizzes", () => ({
  listQuizSummaries: listQuizSummariesMock,
  getQuizPreview: getQuizPreviewMock,
}));

vi.mock("../../src/lib/quizzes/store", () => ({
  listQuizzesFromStore: listQuizzesFromStoreMock,
  listGovernanceRecordsFromStore: listGovernanceRecordsFromStoreMock,
  listQuizUsageStatsFromStore: listQuizUsageStatsFromStoreMock,
  readQuizFromStore: readQuizFromStoreMock,
}));

vi.mock("../../src/lib/ops/analytics", () => ({
  getProductAnalyticsSnapshot: getProductAnalyticsSnapshotMock,
}));

describe("quiz routes", () => {
  afterEach(() => {
    vi.clearAllMocks();
  });

  it("returns quiz summaries with cache headers", async () => {
    listQuizzesFromStoreMock.mockResolvedValue([
      {
        id: "quiz-1",
        title: "Quiz One",
        version: 2,
        questions: [],
        source: { provider: "quiz-builder-system" },
      },
    ]);
    listGovernanceRecordsFromStoreMock.mockResolvedValue([]);
    listQuizUsageStatsFromStoreMock.mockResolvedValue([]);
    getProductAnalyticsSnapshotMock.mockReturnValue({
      contentPerformance: { quizzes: [] },
    });
    listQuizSummariesMock.mockResolvedValue([
      { id: "quiz-1", title: "Quiz One", questionCount: 3, hasImages: false },
    ]);

    const route = await import("../../src/app/api/quizzes/route");
    const response = await route.GET();

    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe(
      "public, max-age=10, stale-while-revalidate=60"
    );
    await expect(response.json()).resolves.toEqual([
      {
        id: "quiz-1",
        title: "Quiz One",
        questionCount: 3,
        hasImages: false,
        catalogKind: "system",
        lifecycleState: "published",
        authoredBy: null,
        updatedAt: null,
        usage: {
          startsWindow: 0,
          startsAllTime: 0,
          completionRateWindow: 0,
          averageCorrectRateWindow: 0,
          lastStartedAt: null,
        },
      },
    ]);
  });

  it("returns preview payloads with cache headers and hides missing or unpublished quizzes", async () => {
    readQuizFromStoreMock.mockResolvedValue({
      id: "published-quiz",
      title: "Published Quiz",
      version: 2,
      questions: [],
      source: { provider: "quiz-builder-community" },
    });
    listGovernanceRecordsFromStoreMock.mockResolvedValue([]);
    listQuizUsageStatsFromStoreMock.mockResolvedValue([]);
    getProductAnalyticsSnapshotMock.mockReturnValue({
      contentPerformance: { quizzes: [] },
    });
    getQuizPreviewMock.mockImplementation(async (id: string) =>
      id === "published-quiz"
        ? {
            id,
            title: "Published Quiz",
            questionCount: 4,
            hasImages: true,
            firstQuestionPrompt: "Prompt",
          }
        : null
    );

    const route = await import("../../src/app/api/quizzes/[id]/route");

    const found = await route.GET(new Request("http://localhost/api/quizzes/published-quiz"), {
      params: Promise.resolve({ id: "published-quiz" }),
    });
    expect(found.status).toBe(200);
    expect(found.headers.get("cache-control")).toBe(
      "public, max-age=10, stale-while-revalidate=60"
    );
    await expect(found.json()).resolves.toMatchObject({
      id: "published-quiz",
      catalogKind: "community",
      lifecycleState: "published",
    });

    const missing = await route.GET(new Request("http://localhost/api/quizzes/missing-quiz"), {
      params: Promise.resolve({ id: "missing-quiz" }),
    });
    expect(missing.status).toBe(404);
    await expect(missing.json()).resolves.toEqual({ error: "Quiz not found." });

    const unpublished = await route.GET(
      new Request("http://localhost/api/quizzes/draft-quiz"),
      {
        params: Promise.resolve({ id: "draft-quiz" }),
      }
    );
    expect(unpublished.status).toBe(404);
    await expect(unpublished.json()).resolves.toEqual({ error: "Quiz not found." });
  });
});
