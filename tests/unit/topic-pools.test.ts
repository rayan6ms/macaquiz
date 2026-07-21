import { afterEach, describe, expect, it, vi } from "vitest";
import type { QuizV2 } from "../../src/lib/quizzes/types";

const listQuizSummariesMock = vi.fn();
const loadQuizByIdMock = vi.fn();

vi.mock("../../src/lib/quizzes/index", () => ({
  listQuizSummaries: listQuizSummariesMock,
}));

vi.mock("../../src/lib/quizzes/load", () => ({
  loadQuizById: loadQuizByIdMock,
}));

function makeQuiz(id: string, prompts: string[]): QuizV2 {
  return {
    id,
    title: id,
    version: 2,
    questions: prompts.map((prompt, index) => ({
      id: `q${index + 1}`,
      prompt,
      options: [
        { id: "A", text: "A" },
        { id: "B", text: "B" },
      ],
      correctOptionId: "A",
      image: index === 0 ? `/images/quizzes/${id}/q1.jpg` : null,
    })),
  };
}

afterEach(() => {
  vi.clearAllMocks();
});

describe("topic question pools", () => {
  it("offers only capped, pre-made game lengths", async () => {
    const { getQuestionCountOptions, isAllowedQuestionCount } = await import(
      "../../src/lib/quizzes/topics"
    );

    expect(getQuestionCountOptions(3)).toEqual([3]);
    expect(getQuestionCountOptions(12)).toEqual([5, 10]);
    expect(getQuestionCountOptions(50)).toEqual([5, 10, 15, 20]);
    expect(isAllowedQuestionCount(10, 50)).toBe(true);
    expect(isAllowedQuestionCount(12, 50)).toBe(false);
  });

  it("combines packs by topic and removes exact repeated prompts", async () => {
    const quizzes = [
      makeQuiz("universo-quiz-1", ["Qual é o maior planeta?", "Pergunta única 1"]),
      makeQuiz("universo-quiz-2", ["  QUAL É O MAIOR PLANETA? ", "Pergunta única 2"]),
    ];
    listQuizSummariesMock.mockResolvedValue(
      quizzes.map((quiz) => ({
        id: quiz.id,
        title: quiz.title,
        questionCount: quiz.questions.length,
        hasImages: true,
        group: "universo",
      }))
    );
    loadQuizByIdMock.mockImplementation(async (id: string) =>
      quizzes.find((quiz) => quiz.id === id) ?? null
    );

    const { getTopicPreview, listTopicSummaries } = await import(
      "../../src/lib/quizzes/topics"
    );
    await expect(listTopicSummaries()).resolves.toEqual([
      expect.objectContaining({
        id: "universo",
        title: "Universo e astronomia",
        categoryId: "ciencias",
        questionCount: 3,
        packCount: 2,
        questionCountOptions: [3],
      }),
    ]);
    await expect(getTopicPreview("universo")).resolves.toMatchObject({
      sampleQuestionPrompt: "Qual é o maior planeta?",
      sampleQuestionImage: "/images/quizzes/universo-quiz-1/q1.jpg",
    });
  });

  it("builds a fresh match snapshot with namespaced, unique questions", async () => {
    const quiz = makeQuiz(
      "ciencia-quiz-1",
      Array.from({ length: 10 }, (_, index) => `Pergunta ${index + 1}`)
    );
    listQuizSummariesMock.mockResolvedValue([
      {
        id: quiz.id,
        title: quiz.title,
        questionCount: quiz.questions.length,
        hasImages: true,
        group: "ciencia",
      },
    ]);
    loadQuizByIdMock.mockResolvedValue(quiz);

    const { createQuizFromTopic } = await import("../../src/lib/quizzes/topics");
    const generated = await createQuizFromTopic("ciencia", 5, () => 0);

    expect(generated).toMatchObject({
      id: "topic:ciencia",
      title: "Ciência",
      topic: { id: "ciencia", categoryId: "ciencias" },
      source: { provider: "topic-pool", url: "topic:ciencia" },
      version: 2,
    });
    expect(generated?.questions).toHaveLength(5);
    expect(new Set(generated?.questions.map((question) => question.id)).size).toBe(5);
    expect(generated?.questions.every((question) => question.id.startsWith("ciencia-quiz-1:"))).toBe(
      true
    );
    await expect(createQuizFromTopic("ciencia", 7)).resolves.toBeNull();
  });

  it("has an explicit taxonomy entry for every bundled content family", async () => {
    const { TOPIC_TAXONOMY } = await import("../../src/lib/quizzes/topics");
    const bundledTopics = [
      "abreviacoes",
      "ciencia",
      "conhecimentos-gerais",
      "curiosidades-animais",
      "deuses",
      "expressoes-em-latim",
      "filmes",
      "filosofia",
      "geografia",
      "gpt",
      "historia",
      "idiomas",
      "ingles",
      "literatura",
      "lugares",
      "musicas",
      "palavras-dificeis",
      "psicologia",
      "quem-nao-pertence",
      "redes-sociais",
      "super-herois",
      "universo",
    ];

    expect(Object.keys(TOPIC_TAXONOMY).sort()).toEqual(bundledTopics.sort());
  });
});
