import { type NextRequest, NextResponse } from "next/server";
import { resolveRequestPlayerContext } from "../../../../lib/identity/requestContext";
import { getPlayerProfileSummary, updatePlayerProfile } from "../../../../lib/identity/service";

export const runtime = "nodejs";

type ProfileBody = {
  displayName?: unknown;
  avatar?: unknown;
  language?: unknown;
};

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

  const summary = await getPlayerProfileSummary(context.playerId);

  return NextResponse.json({
    ok: true,
    profile: summary,
    auth: {
      authenticated: context.isAuthenticated,
      playerId: context.playerId,
      userId: context.userId,
    },
  });
}

export async function PUT(req: NextRequest) {
  const context = await resolveRequestPlayerContext(req.headers);
  if (!context) {
    return unauthorized();
  }

  let body: ProfileBody;
  try {
    body = (await req.json()) as ProfileBody;
  } catch {
    return NextResponse.json(
      { ok: false, code: "INVALID_REQUEST", error: "Invalid JSON payload." },
      { status: 400 }
    );
  }

  const updated = await updatePlayerProfile(context.playerId, {
    displayName: typeof body.displayName === "string" ? body.displayName : undefined,
    avatar: typeof body.avatar === "string" ? body.avatar : undefined,
    language: typeof body.language === "string" ? body.language : undefined,
  });

  const summary = await getPlayerProfileSummary(updated.playerId);

  return NextResponse.json({
    ok: true,
    profile: summary,
    auth: {
      authenticated: context.isAuthenticated,
      playerId: context.playerId,
      userId: context.userId,
    },
  });
}
