import { NextResponse } from "next/server";
import { listQuizSummaries } from "../../../lib/quizzes";
import { getProductAnalyticsSnapshot } from "../../../lib/ops/analytics";
import {
  listGovernanceRecordsFromStore,
  listQuizUsageStatsFromStore,
  listQuizzesFromStore,
} from "../../../lib/quizzes/store";
import type { QuizCatalogKind, QuizSummary, QuizUsageSummary } from "../../../lib/quizzes/types";

function deriveCatalogKind(provider?: string): QuizCatalogKind {
  if (provider === "quiz-builder-community" || provider === "quiz-builder") {
    return "community";
  }
  return "system";
}

export async function GET() {
  const quizzes = await listQuizSummaries();
  const [storedQuizzes, governanceRecords, usageStats] = await Promise.all([
    listQuizzesFromStore(),
    listGovernanceRecordsFromStore(),
    listQuizUsageStatsFromStore(),
  ]);
  const analytics = getProductAnalyticsSnapshot();

  const quizById = new Map(storedQuizzes.map((quiz) => [quiz.id, quiz]));
  const governanceById = new Map(governanceRecords.map((record) => [record.quizId, record]));
  const allTimeUsageByQuizId = new Map(usageStats.map((entry) => [entry.quizId, entry]));
  const windowUsageByQuizId = new Map(
    analytics.contentPerformance.quizzes.map((entry) => [entry.quizId, entry])
  );

  const enriched: QuizSummary[] = quizzes.map((summary) => {
    const storedQuiz = quizById.get(summary.id);
    const governance = governanceById.get(summary.id);
    const allTimeUsage = allTimeUsageByQuizId.get(summary.id);
    const windowUsage = windowUsageByQuizId.get(summary.id);
    const usage: QuizUsageSummary = {
      startsWindow: windowUsage?.startsWindow ?? 0,
      startsAllTime: allTimeUsage?.startsAllTime ?? 0,
      completionRateWindow: windowUsage?.completionRateWindow ?? 0,
      averageCorrectRateWindow: windowUsage?.averageCorrectRateWindow ?? 0,
      lastStartedAt: allTimeUsage?.lastStartedAt ?? null,
    };

    return {
      ...summary,
      catalogKind: deriveCatalogKind(storedQuiz?.source?.provider),
      lifecycleState: governance?.state ?? "published",
      authoredBy:
        governance?.versions[0]?.actor ??
        governance?.audit[0]?.actor ??
        null,
      updatedAt: governance?.updatedAt ?? null,
      usage,
    };
  });

  return NextResponse.json(enriched, {
    headers: {
      "Cache-Control": "public, max-age=10, stale-while-revalidate=60",
    },
  });
}
