import { describe, expect, it } from "vitest";
import { listTopicSummaries, TOPIC_TAXONOMY } from "../../src/lib/quizzes/topics";

describe("bundled topic taxonomy", () => {
  it("classifies every playable bundled pool and combines multi-pack topics", async () => {
    const topics = await listTopicSummaries();
    const classifiedBundledTopics = topics.filter((topic) => Boolean(TOPIC_TAXONOMY[topic.id]));

    expect(topics.length).toBeGreaterThan(0);
    // Other tests may add temporary community quizzes to the shared test store.
    expect(classifiedBundledTopics.length).toBeGreaterThanOrEqual(20);
    expect(topics.every((topic) => topic.questionCount > 0)).toBe(true);

    const universe = topics.find((topic) => topic.id === "universo");
    expect(universe).toMatchObject({
      categoryId: "ciencias",
      packCount: 5,
      questionCountOptions: [5, 10, 15, 20],
    });
    expect(universe?.questionCount).toBeGreaterThanOrEqual(40);
  });
});
