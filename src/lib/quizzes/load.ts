import path from "path";
import type { QuizV2 } from "./types";
import { hasCachedQuiz, loadCachedQuizById } from "./cache";
import { isQuizPublished } from "./governance";

const QUIZ_ROOT = path.join(process.cwd(), "data", "quizzes");

export function getQuizPath(id: string) {
  return path.join(QUIZ_ROOT, `${id}.json`);
}

type QuizLoadOptions = {
  includeUnpublished?: boolean;
};

export async function quizExists(id: string, options: QuizLoadOptions = {}) {
  const exists = await hasCachedQuiz(id);
  if (!exists) return false;
  if (options.includeUnpublished) return true;
  return isQuizPublished(id);
}

export async function loadQuizById(
  id: string,
  options: QuizLoadOptions = {}
): Promise<QuizV2 | null> {
  if (!options.includeUnpublished) {
    const published = await isQuizPublished(id);
    if (!published) return null;
  }
  return loadCachedQuizById(id);
}
