import type { QuizSummary } from "./types";
import { listCachedQuizSummaries } from "./cache";

export async function listQuizzes(): Promise<QuizSummary[]> {
  return listCachedQuizSummaries();
}
