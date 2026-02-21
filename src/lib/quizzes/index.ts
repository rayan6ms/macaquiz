import type { QuizPreview, QuizSummary } from "./types";
import { listQuizzes } from "./registry";
import { getCachedQuizPreview } from "./cache";
import { isQuizPublished } from "./governance";

type QuizReadOptions = {
  includeUnpublished?: boolean;
};

export async function listQuizSummaries(
  options: QuizReadOptions = {}
): Promise<QuizSummary[]> {
  const summaries = await listQuizzes();
  if (options.includeUnpublished) {
    return summaries;
  }

  const visibility = await Promise.all(
    summaries.map(async (summary) => ({
      summary,
      published: await isQuizPublished(summary.id),
    }))
  );
  return visibility
    .filter((entry) => entry.published)
    .map((entry) => entry.summary);
}

export async function getQuizPreview(
  id: string,
  options: QuizReadOptions = {}
): Promise<QuizPreview | null> {
  if (!options.includeUnpublished) {
    const published = await isQuizPublished(id);
    if (!published) return null;
  }
  return getCachedQuizPreview(id);
}
