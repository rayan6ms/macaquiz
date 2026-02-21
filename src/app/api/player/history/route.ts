import { type NextRequest, NextResponse } from "next/server";
import { resolveRequestPlayerContext } from "../../../../lib/identity/requestContext";
import { clampHistoryReadLimit, getPlayerHistory } from "../../../../lib/identity/service";

export const runtime = "nodejs";

function unauthorized() {
  return NextResponse.json(
    {
      ok: false,
      code: "NOT_AUTHENTICATED",
      error: "Provide an authenticated session or x-player-token.",
    },
    { status: 401 }
  );
}

export async function GET(req: NextRequest) {
  const context = await resolveRequestPlayerContext(req.headers);
  if (!context) {
    return unauthorized();
  }

  const params = new URL(req.url).searchParams;
  const requestedLimit = Number.parseInt(params.get("limit") ?? "", 10);
  const limit = clampHistoryReadLimit(Number.isFinite(requestedLimit) ? requestedLimit : null);

  const history = await getPlayerHistory(context.playerId, limit);

  return NextResponse.json({
    ok: true,
    playerId: context.playerId,
    authenticated: context.isAuthenticated,
    summary: history.summary,
    matches: history.matches,
  });
}
