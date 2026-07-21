import { afterEach, describe, expect, it, vi } from "vitest";

const listTopicSummariesMock = vi.fn();
const getTopicPreviewMock = vi.fn();

vi.mock("../../src/lib/quizzes/topics", () => ({
  listTopicSummaries: listTopicSummariesMock,
  getTopicPreview: getTopicPreviewMock,
}));

afterEach(() => {
  vi.clearAllMocks();
});

describe("topic routes", () => {
  it("lists playable topic pools with cache headers", async () => {
    listTopicSummariesMock.mockResolvedValue([
      {
        id: "ciencia",
        title: "Ciência",
        categoryId: "ciencias",
        categoryTitle: "Ciências e natureza",
        description: "Descobertas e conceitos.",
        questionCount: 50,
        packCount: 5,
        questionCountOptions: [5, 10, 15, 20],
        hasImages: true,
        catalogKind: "system",
      },
    ]);
    const route = await import("../../src/app/api/topics/route");
    const response = await route.GET();

    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe(
      "public, max-age=10, stale-while-revalidate=60"
    );
    await expect(response.json()).resolves.toEqual([
      expect.objectContaining({ id: "ciencia", questionCountOptions: [5, 10, 15, 20] }),
    ]);
  });

  it("returns a topic preview and a 404 for an unknown topic", async () => {
    getTopicPreviewMock.mockImplementation(async (id: string) =>
      id === "ciencia" ? { id, title: "Ciência", questionCount: 50 } : null
    );
    const route = await import("../../src/app/api/topics/[id]/route");

    const found = await route.GET(new Request("http://localhost/api/topics/ciencia"), {
      params: Promise.resolve({ id: "ciencia" }),
    });
    expect(found.status).toBe(200);

    const missing = await route.GET(new Request("http://localhost/api/topics/missing"), {
      params: Promise.resolve({ id: "missing" }),
    });
    expect(missing.status).toBe(404);
    await expect(missing.json()).resolves.toEqual({ error: "Topic not found." });
  });
});
