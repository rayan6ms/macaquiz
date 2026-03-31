import { NextResponse } from "next/server";
import { getQuizPreview } from "../../../../lib/quizzes";
import { getProductAnalyticsSnapshot } from "../../../../lib/ops/analytics";
import {
  listGovernanceRecordsFromStore,
  listQuizUsageStatsFromStore,
  readQuizFromStore,
} from "../../../../lib/quizzes/store";
import type { QuizCatalogKind } from "../../../../lib/quizzes/types";

function deriveCatalogKind(provider?: string): QuizCatalogKind {
  if (provider === "quiz-builder-community" || provider === "quiz-builder") {
    return "community";
  }
  return "system";
}

export async function GET(
  _req: Request,
  context: { params: Promise<{ id: string }> }
) {
  const { id } = await context.params;

  const [quiz, storedQuiz, governanceRecords, usageStats] = await Promise.all([
    getQuizPreview(id),
    readQuizFromStore(id),
    listGovernanceRecordsFromStore(),
    listQuizUsageStatsFromStore(),
  ]);
  if (!quiz) {
    return NextResponse.json({ error: "Quiz not found." }, { status: 404 });
  }
  const analytics = getProductAnalyticsSnapshot();
  const governance = governanceRecords.find((record) => record.quizId === id) ?? null;
  const allTimeUsage = usageStats.find((entry) => entry.quizId === id) ?? null;
  const windowUsage =
    analytics.contentPerformance.quizzes.find((entry) => entry.quizId === id) ?? null;
  const payload = {
    ...quiz,
    catalogKind: deriveCatalogKind(storedQuiz?.source?.provider),
    lifecycleState: governance?.state ?? "published",
    authoredBy:
      governance?.versions[0]?.actor ??
      governance?.audit[0]?.actor ??
      null,
    usage: {
      startsWindow: windowUsage?.startsWindow ?? 0,
      startsAllTime: allTimeUsage?.startsAllTime ?? 0,
      completionRateWindow: windowUsage?.completionRateWindow ?? 0,
      averageCorrectRateWindow: windowUsage?.averageCorrectRateWindow ?? 0,
      lastStartedAt: allTimeUsage?.lastStartedAt ?? null,
    },
  };

  return NextResponse.json(payload, {
    headers: {
      "Cache-Control": "public, max-age=10, stale-while-revalidate=60",
    },
  });
}
