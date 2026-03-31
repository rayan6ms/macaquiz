import { NextResponse, type NextRequest } from "next/server";
import {
  authenticateMachineToken,
  authorizeAdminOrigin,
  buildAdminSessionCookie,
  clearAdminSessionCookie,
  createAdminSession,
  getAdminSession,
  type AdminCapability,
} from "../../../../lib/ops/adminAuth";
import { getIdentitySession } from "../../../../lib/identity/service";
import { getPlayerSessionId } from "../../../../lib/identity/sessionCookie";
import { opsLogger } from "../../../../lib/ops/logger";

export const runtime = "nodejs";

const LOGIN_CAPABILITIES: AdminCapability[] = ["quiz:mutate", "quiz:read", "ops:read"];

function parseAdminEmails() {
  return new Set(
    (process.env.ADMIN_EMAILS ?? "")
      .split(",")
      .map((value) => value.trim().toLowerCase())
      .filter(Boolean)
  );
}

async function resolveAdminIdentityFromPlayerSession(req: NextRequest) {
  const sessionId = getPlayerSessionId(req.headers);
  if (!sessionId) return null;

  const resolved = await getIdentitySession(sessionId);
  const email = resolved?.user.email?.trim().toLowerCase() ?? "";
  if (!email) return null;

  const adminEmails = parseAdminEmails();
  if (!adminEmails.has(email)) return null;

  return {
    actor: `account:${email}`,
    role: "admin" as const,
    capabilities: LOGIN_CAPABILITIES,
  };
}

function resolveAuthFromToken(token: string) {
  for (const capability of LOGIN_CAPABILITIES) {
    const auth = authenticateMachineToken(token, capability);
    if (auth.ok) return auth;
  }
  return authenticateMachineToken(token, "quiz:read");
}

export async function GET(req: NextRequest) {
  const session = getAdminSession(req);
  if (session.ok) {
    return NextResponse.json({
      ok: true,
      session: {
        actor: session.identity.actor,
        role: session.identity.role,
        capabilities: session.identity.capabilities,
      },
    });
  }

  const playerIdentity = await resolveAdminIdentityFromPlayerSession(req);
  if (playerIdentity) {
    const bootstrap = createAdminSession(playerIdentity);
    if (!bootstrap.ok) {
      return NextResponse.json(
        { ok: false, code: "SESSION_UNAVAILABLE", error: bootstrap.message },
        { status: bootstrap.status }
      );
    }

    const response = NextResponse.json({
      ok: true,
      session: playerIdentity,
    });
    response.headers.append(
      "Set-Cookie",
      buildAdminSessionCookie(bootstrap.value, bootstrap.ttlSeconds)
    );
    return response;
  }

  return NextResponse.json(
    {
      ok: false,
      code: "NOT_AUTHENTICATED",
      error: "No active admin session.",
    },
    { status: session.status }
  );
}

export async function POST(req: NextRequest) {
  const origin = authorizeAdminOrigin(req);
  if (!origin.ok) {
    return NextResponse.json(
      { ok: false, code: "INVALID_ORIGIN", error: origin.message },
      { status: origin.status }
    );
  }

  let body: { token?: unknown };
  try {
    body = (await req.json()) as { token?: unknown };
  } catch {
    return NextResponse.json(
      { ok: false, code: "INVALID_REQUEST", error: "Invalid JSON payload." },
      { status: 400 }
    );
  }

  const token = typeof body.token === "string" ? body.token.trim() : "";
  if (!token) {
    return NextResponse.json(
      { ok: false, code: "TOKEN_REQUIRED", error: "Admin token is required." },
      { status: 400 }
    );
  }

  const auth = resolveAuthFromToken(token);
  if (!auth.ok) {
    opsLogger.warn("admin_session_login_rejected", {
      reason: auth.reason,
      status: auth.status,
      ip: req.headers.get("x-forwarded-for") ?? req.headers.get("x-real-ip") ?? "unknown",
      userAgent: req.headers.get("user-agent") ?? "unknown",
    });
    return NextResponse.json(
      { ok: false, code: "NOT_AUTHORIZED", error: "Not authorized." },
      { status: auth.status }
    );
  }

  const session = createAdminSession(auth.identity);
  if (!session.ok) {
    return NextResponse.json(
      { ok: false, code: "SESSION_UNAVAILABLE", error: session.message },
      { status: session.status }
    );
  }

  const response = NextResponse.json({
    ok: true,
    session: {
      actor: auth.identity.actor,
      role: auth.identity.role,
      capabilities: auth.identity.capabilities,
    },
  });
  response.headers.append("Set-Cookie", buildAdminSessionCookie(session.value, session.ttlSeconds));

  opsLogger.info("admin_session_login_success", {
    actor: auth.identity.actor,
    role: auth.identity.role,
    capabilities: auth.identity.capabilities,
  });

  return response;
}

export async function DELETE(req: NextRequest) {
  const origin = authorizeAdminOrigin(req);
  if (!origin.ok) {
    return NextResponse.json(
      { ok: false, code: "INVALID_ORIGIN", error: origin.message },
      { status: origin.status }
    );
  }

  const response = NextResponse.json({ ok: true });
  response.headers.append("Set-Cookie", clearAdminSessionCookie());
  return response;
}
