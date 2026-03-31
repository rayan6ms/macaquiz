import type { QuizV2 } from "./types";

export type QuizValidationResult =
  | { ok: true }
  | { ok: false; errors: string[] };

export const MAX_QUIZ_QUESTIONS = 20;

export function validateQuiz(quiz: QuizV2): QuizValidationResult {
  const errors: string[] = [];

  if (!quiz.id?.trim()) {
    errors.push("Quiz id is required.");
  }

  if (!quiz.title?.trim()) {
    errors.push("Quiz title is required.");
  }

  if (quiz.version !== 2) {
    errors.push("Quiz version must be 2.");
  }

  if (quiz.questions.length > MAX_QUIZ_QUESTIONS) {
    errors.push(`Quiz must have at most ${MAX_QUIZ_QUESTIONS} questions.`);
  }

  const questionIds = new Set<string>();
  for (const [index, question] of quiz.questions.entries()) {
    if (!question.id?.trim()) {
      errors.push(`Question at index ${index} is missing id.`);
    } else if (questionIds.has(question.id)) {
      errors.push(`Duplicate question id: ${question.id}.`);
    } else {
      questionIds.add(question.id);
    }

    if (!question.prompt?.trim()) {
      errors.push(`Question ${question.id || index} missing prompt.`);
    }

    const optionIds = new Set<string>();
    if (!Array.isArray(question.options) || question.options.length === 0) {
      errors.push(`Question ${question.id || index} must have options.`);
    } else {
      for (const option of question.options) {
        if (!option.id?.trim()) {
          errors.push(`Question ${question.id || index} has option without id.`);
          continue;
        }
        if (optionIds.has(option.id)) {
          errors.push(`Question ${question.id || index} has duplicate option id ${option.id}.`);
        } else {
          optionIds.add(option.id);
        }
        if (!option.text?.trim()) {
          errors.push(
            `Question ${question.id || index} option ${option.id} is missing text.`
          );
        }
      }
    }

    if (question.correctOptionId !== null) {
      if (!question.correctOptionId?.trim()) {
        errors.push(`Question ${question.id || index} has invalid correct option.`);
      } else if (!optionIds.has(question.correctOptionId)) {
        errors.push(
          `Question ${question.id || index} correctOptionId ${question.correctOptionId} not found in options.`
        );
      }
    }

    if (question.image && !question.image.startsWith("/images/quizzes/")) {
      errors.push(
        `Question ${question.id || index} has image path outside /images/quizzes/.`
      );
    }
  }

  if (errors.length > 0) {
    return { ok: false, errors };
  }

  return { ok: true };
}
