import { type NextRequest, NextResponse } from "next/server";
import { getSession } from "../../../../lib/rooms/engine";
import {
  createIdentitySession,
  getIdentitySession,
  getPlayerProfileSummary,
  loginUserForPlayer,
  registerUserForPlayer,
  deleteIdentitySession,
} from "../../../../lib/identity/service";
import {
  buildPlayerSessionCookie,
  clearPlayerSessionCookie,
  getPlayerSessionId,
} from "../../../../lib/identity/sessionCookie";

export const runtime = "nodejs";

type SessionPostBody = {
  mode?: unknown;
  email?: unknown;
  password?: unknown;
  displayName?: unknown;
  playerToken?: unknown;
};

function badRequest(code: string, message: string) {
  return NextResponse.json({ ok: false, code, error: message }, { status: 400 });
}

export async function GET(req: NextRequest) {
  const sessionId = getPlayerSessionId(req.headers);
  if (!sessionId) {
    return NextResponse.json({ ok: true, authenticated: false, session: null });
  }

  const resolved = await getIdentitySession(sessionId);
  if (!resolved) {
    const response = NextResponse.json({ ok: true, authenticated: false, session: null });
    response.headers.append("Set-Cookie", clearPlayerSessionCookie());
    return response;
  }

  const summary = await getPlayerProfileSummary(resolved.identity.playerId);

  return NextResponse.json({
    ok: true,
    authenticated: true,
    session: {
      playerId: summary.playerId,
      user: summary.user,
      profile: summary.profile,
      stats: summary.stats,
    },
  });
}

export async function POST(req: NextRequest) {
  let body: SessionPostBody;
  try {
    body = (await req.json()) as SessionPostBody;
  } catch {
    return badRequest("INVALID_REQUEST", "Invalid JSON payload.");
  }

  const mode = typeof body.mode === "string" ? body.mode.trim() : "";
  if (mode !== "register" && mode !== "login") {
    return badRequest("INVALID_MODE", "Mode must be 'register' or 'login'.");
  }

  const email = typeof body.email === "string" ? body.email.trim() : "";
  const password = typeof body.password === "string" ? body.password : "";
  const playerToken = typeof body.playerToken === "string" ? body.playerToken.trim() : "";
  const displayName = typeof body.displayName === "string" ? body.displayName : undefined;

  if (!email) {
    return badRequest("EMAIL_REQUIRED", "Email is required.");
  }
  if (!password) {
    return badRequest("PASSWORD_REQUIRED", "Password is required.");
  }
  if (!playerToken) {
    return badRequest("PLAYER_TOKEN_REQUIRED", "Player token is required.");
  }

  const playerSession = await getSession(playerToken);

  const authResult =
    mode === "register"
      ? await registerUserForPlayer({
          playerId: playerSession.playerId,
          email,
          password,
          displayName,
        })
      : await loginUserForPlayer({
          playerId: playerSession.playerId,
          playerToken,
          email,
          password,
        });

  if (!authResult.ok) {
    return NextResponse.json(
      {
        ok: false,
        code: authResult.code,
        error: authResult.message,
      },
      { status: authResult.status }
    );
  }

  const session = await createIdentitySession({
    userId: authResult.value.user.id,
    playerId: authResult.value.identity.playerId,
  });

  const summary = await getPlayerProfileSummary(authResult.value.identity.playerId);

  const response = NextResponse.json({
    ok: true,
    authenticated: true,
    session: {
      playerId: summary.playerId,
      user: summary.user,
      profile: summary.profile,
      stats: summary.stats,
    },
  });

  response.headers.append(
    "Set-Cookie",
    buildPlayerSessionCookie(session.session.id, session.ttlSeconds)
  );

  return response;
}

export async function DELETE(req: NextRequest) {
  const sessionId = getPlayerSessionId(req.headers);
  if (sessionId) {
    await deleteIdentitySession(sessionId);
  }

  const response = NextResponse.json({ ok: true });
  response.headers.append("Set-Cookie", clearPlayerSessionCookie());
  return response;
}
