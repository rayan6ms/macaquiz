import { NextResponse } from "next/server";
import { getQuizPreview } from "../../../../lib/quizzes";

export async function GET(
  _req: Request,
  context: { params: Promise<{ id: string }> }
) {
  const { id } = await context.params;

  const quiz = await getQuizPreview(id);
  if (!quiz) {
    return NextResponse.json({ error: "Quiz not found." }, { status: 404 });
  }
  return NextResponse.json(quiz, {
    headers: {
      "Cache-Control": "public, max-age=10, stale-while-revalidate=60",
    },
  });
}
