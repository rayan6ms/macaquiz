import { NextResponse } from "next/server";
import { listTopicSummaries } from "../../../lib/quizzes/topics";

export async function GET() {
  const topics = await listTopicSummaries();
  return NextResponse.json(topics, {
    headers: {
      "Cache-Control": "public, max-age=10, stale-while-revalidate=60",
    },
  });
}
