import type { QuizOption, QuizQuestion, QuizV2 } from "../../src/lib/quizzes/types";

let quizSequence = 0;
let questionSequence = 0;

export function createQuizOption(overrides?: Partial<QuizOption>): QuizOption {
  return {
    id: `option-${questionSequence + 1}`,
    text: "Option text",
    ...overrides,
  };
}

export function createQuizQuestion(
  overrides?: Partial<QuizQuestion> & { options?: QuizOption[] }
): QuizQuestion {
  questionSequence += 1;

  return {
    id: `question-${questionSequence}`,
    prompt: `Prompt ${questionSequence}`,
    options: overrides?.options ?? [
      createQuizOption({ id: "A", text: "Option A" }),
      createQuizOption({ id: "B", text: "Option B" }),
    ],
    correctOptionId: overrides?.correctOptionId ?? "A",
    image: null,
    ...overrides,
  };
}

export function createQuiz(
  overrides?: Partial<QuizV2> & { questions?: QuizQuestion[] }
): QuizV2 {
  quizSequence += 1;

  return {
    id: `quiz-${quizSequence}`,
    title: `Quiz ${quizSequence}`,
    version: 2,
    questions: overrides?.questions ?? [createQuizQuestion()],
    ...overrides,
  };
}
