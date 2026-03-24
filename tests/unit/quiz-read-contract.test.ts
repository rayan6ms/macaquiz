import { afterEach, describe, expect, it, vi } from "vitest";

const listQuizzesMock = vi.fn();
const getCachedQuizPreviewMock = vi.fn();
const hasCachedQuizMock = vi.fn();
const loadCachedQuizByIdMock = vi.fn();
const isQuizPublishedMock = vi.fn();

vi.mock("../../src/lib/quizzes/registry", () => ({
  listQuizzes: listQuizzesMock,
}));

vi.mock("../../src/lib/quizzes/cache", () => ({
  getCachedQuizPreview: getCachedQuizPreviewMock,
  hasCachedQuiz: hasCachedQuizMock,
  loadCachedQuizById: loadCachedQuizByIdMock,
}));

vi.mock("../../src/lib/quizzes/governance", () => ({
  isQuizPublished: isQuizPublishedMock,
}));

afterEach(() => {
  vi.clearAllMocks();
  vi.resetModules();
});

describe("quiz read contracts", () => {
  it("filters unpublished quizzes by default and bypasses gating when requested", async () => {
    listQuizzesMock.mockResolvedValue([
      { id: "published-quiz", title: "Published", questionCount: 3, hasImages: false },
      { id: "draft-quiz", title: "Draft", questionCount: 4, hasImages: true },
    ]);
    isQuizPublishedMock.mockImplementation(async (id: string) => id === "published-quiz");
    getCachedQuizPreviewMock.mockImplementation(async (id: string) =>
      id === "draft-quiz"
        ? {
            id,
            title: "Draft",
            questionCount: 4,
            hasImages: true,
            firstQuestionPrompt: "Draft prompt",
          }
        : {
            id,
            title: "Published",
            questionCount: 3,
            hasImages: false,
            firstQuestionPrompt: "Published prompt",
          }
    );

    const quizzes = await import("../../src/lib/quizzes");

    await expect(quizzes.listQuizSummaries()).resolves.toEqual([
      { id: "published-quiz", title: "Published", questionCount: 3, hasImages: false },
    ]);
    await expect(quizzes.listQuizSummaries({ includeUnpublished: true })).resolves.toEqual([
      { id: "published-quiz", title: "Published", questionCount: 3, hasImages: false },
      { id: "draft-quiz", title: "Draft", questionCount: 4, hasImages: true },
    ]);
    await expect(quizzes.getQuizPreview("published-quiz")).resolves.toEqual(
      expect.objectContaining({ id: "published-quiz" })
    );
    await expect(quizzes.getQuizPreview("draft-quiz")).resolves.toBeNull();
    await expect(
      quizzes.getQuizPreview("draft-quiz", { includeUnpublished: true })
    ).resolves.toEqual(expect.objectContaining({ id: "draft-quiz" }));
  });

  it("keeps exists and load behavior coherent for published, draft, and missing quizzes", async () => {
    hasCachedQuizMock.mockImplementation(async (id: string) =>
      id === "published-quiz" || id === "draft-quiz"
    );
    loadCachedQuizByIdMock.mockImplementation(async (id: string) =>
      id === "missing-quiz"
        ? null
        : {
            id,
            title: `Quiz ${id}`,
            version: 2,
            questions: [
              {
                id: "q1",
                prompt: "Prompt",
                options: [
                  { id: "A", text: "A" },
                  { id: "B", text: "B" },
                ],
                correctOptionId: "A",
                image: null,
              },
            ],
          }
    );
    isQuizPublishedMock.mockImplementation(async (id: string) => id === "published-quiz");

    const load = await import("../../src/lib/quizzes/load");

    await expect(load.quizExists("published-quiz")).resolves.toBe(true);
    await expect(load.quizExists("draft-quiz")).resolves.toBe(false);
    await expect(load.quizExists("draft-quiz", { includeUnpublished: true })).resolves.toBe(
      true
    );
    await expect(load.quizExists("missing-quiz")).resolves.toBe(false);

    await expect(load.loadQuizById("published-quiz")).resolves.toEqual(
      expect.objectContaining({ id: "published-quiz" })
    );
    await expect(load.loadQuizById("draft-quiz")).resolves.toBeNull();
    await expect(
      load.loadQuizById("draft-quiz", { includeUnpublished: true })
    ).resolves.toEqual(expect.objectContaining({ id: "draft-quiz" }));
    await expect(load.loadQuizById("missing-quiz")).resolves.toBeNull();
  });
});
