import { describe, expect, it } from "vitest";
import {
  MAX_OPTION_TEXT_LENGTH,
  MAX_QUESTION_PROMPT_LENGTH,
  MAX_QUIZ_TITLE_LENGTH,
  validateQuiz,
} from "../../src/lib/quizzes/validate";
import { createQuiz, createQuizOption, createQuizQuestion } from "../factories/quiz";

describe("validateQuiz", () => {
  it("accepts a minimal valid quiz", () => {
    const result = validateQuiz(
      createQuiz({
        questions: [
          createQuizQuestion({
            id: "question-1",
            options: [
              createQuizOption({ id: "A", text: "Option A" }),
              createQuizOption({ id: "B", text: "Option B" }),
            ],
            correctOptionId: "A",
            image: "/images/quizzes/question-1.jpg",
          }),
        ],
      })
    );

    expect(result).toEqual({ ok: true });
  });

  it("rejects missing quiz metadata and wrong version", () => {
    const result = validateQuiz(
      createQuiz({
        id: "   ",
        title: "",
        version: 1 as 2,
      })
    );

    expect(result.ok).toBe(false);
    expect(result.ok ? [] : result.errors).toEqual(
      expect.arrayContaining([
        "Quiz id is required.",
        "Quiz title is required.",
        "Quiz version must be 2.",
      ])
    );
  });

  it("rejects duplicate question ids and empty options", () => {
    const result = validateQuiz(
      createQuiz({
        questions: [
          createQuizQuestion({ id: "dup-question" }),
          createQuizQuestion({ id: "dup-question", options: [] }),
        ],
      })
    );

    expect(result.ok).toBe(false);
    expect(result.ok ? [] : result.errors).toEqual(
      expect.arrayContaining([
        "Duplicate question id: dup-question.",
        "Question dup-question must have options.",
      ])
    );
  });

  it("rejects duplicate option ids and invalid correctOptionId values", () => {
    const result = validateQuiz(
      createQuiz({
        questions: [
          createQuizQuestion({
            id: "question-1",
            options: [
              createQuizOption({ id: "A", text: "Option A" }),
              createQuizOption({ id: "A", text: "Option A duplicate" }),
            ],
            correctOptionId: "B",
          }),
        ],
      })
    );

    expect(result.ok).toBe(false);
    expect(result.ok ? [] : result.errors).toEqual(
      expect.arrayContaining([
        "Question question-1 has duplicate option id A.",
        "Question question-1 correctOptionId B not found in options.",
      ])
    );
  });

  it("rejects image paths outside the quiz image directory", () => {
    const result = validateQuiz(
      createQuiz({
        questions: [
          createQuizQuestion({
            id: "question-1",
            image: "/uploads/question-1.jpg",
          }),
        ],
      })
    );

    expect(result.ok).toBe(false);
    expect(result.ok ? [] : result.errors).toContain(
      "Question question-1 has image path outside /images/quizzes/."
    );
  });

  it("rejects titles and texts that exceed the editor limits", () => {
    const result = validateQuiz(
      createQuiz({
        title: "T".repeat(MAX_QUIZ_TITLE_LENGTH + 1),
        questions: [
          createQuizQuestion({
            id: "question-1",
            prompt: "P".repeat(MAX_QUESTION_PROMPT_LENGTH + 1),
            options: [
              createQuizOption({ id: "A", text: "A".repeat(MAX_OPTION_TEXT_LENGTH + 1) }),
              createQuizOption({ id: "B", text: "Option B" }),
            ],
            correctOptionId: "B",
          }),
        ],
      })
    );

    expect(result.ok).toBe(false);
    expect(result.ok ? [] : result.errors).toEqual(
      expect.arrayContaining([
        `Quiz title must be at most ${MAX_QUIZ_TITLE_LENGTH} characters.`,
        `Question question-1 prompt must be at most ${MAX_QUESTION_PROMPT_LENGTH} characters.`,
        `Question question-1 option A must be at most ${MAX_OPTION_TEXT_LENGTH} characters.`,
      ])
    );
  });
});
