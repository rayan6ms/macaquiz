import type { QuizV2 } from "./types";
import { hasCachedQuiz, loadCachedQuizById } from "./cache";
import { isQuizPublished } from "./governance";
import { QUIZ_DB_PATH } from "./store";

export function getQuizPath(id: string) {
  void id;
  return QUIZ_DB_PATH;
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
