import { NextResponse } from "next/server";
import { listQuizSummaries } from "../../../lib/quizzes";

export async function GET() {
  const quizzes = await listQuizSummaries();
  return NextResponse.json(quizzes, {
    headers: {
      "Cache-Control": "public, max-age=10, stale-while-revalidate=60",
    },
  });
}
