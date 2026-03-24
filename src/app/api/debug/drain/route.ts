import { NextResponse, type NextRequest } from "next/server";
import {
  authorizeAdminRequest,
  authorizeAdminSessionMutation,
} from "../../../../lib/ops/adminAuth";
import { disableDrain, enableDrain, getDrainStateSnapshot } from "../../../../lib/ops/drain";
import { opsLogger } from "../../../../lib/ops/logger";

export const runtime = "nodejs";

function unauthorizedNotFound() {
  return new NextResponse("Not found", { status: 404 });
}

export async function GET(req: NextRequest) {
  const auth = authorizeAdminRequest(req, "ops:read");
  if (!auth.ok) {
    return unauthorizedNotFound();
  }
  return NextResponse.json({
    ok: true,
    drain: getDrainStateSnapshot(),
  });
}

export async function PATCH(req: NextRequest) {
  const auth = authorizeAdminRequest(req, "ops:read");
  if (!auth.ok) {
    return unauthorizedNotFound();
  }

  const origin = authorizeAdminSessionMutation(req, auth.identity);
  if (!origin.ok) {
    return NextResponse.json(
      { ok: false, code: "INVALID_ORIGIN", error: origin.message },
      { status: origin.status }
    );
  }

  if (auth.identity.role !== "admin") {
    return NextResponse.json(
      { ok: false, code: "FORBIDDEN", error: "Admin role required to mutate drain state." },
      { status: 403 }
    );
  }

  let body: { enabled?: unknown; reason?: unknown; graceMs?: unknown };
  try {
    body = (await req.json()) as { enabled?: unknown; reason?: unknown; graceMs?: unknown };
  } catch {
    return NextResponse.json(
      { ok: false, code: "INVALID_REQUEST", error: "Invalid JSON payload." },
      { status: 400 }
    );
  }

  if (typeof body.enabled !== "boolean") {
    return NextResponse.json(
      { ok: false, code: "INVALID_REQUEST", error: "`enabled` must be a boolean." },
      { status: 400 }
    );
  }

  if (body.enabled) {
    enableDrain({
      reason: typeof body.reason === "string" ? body.reason : undefined,
      graceMs: typeof body.graceMs === "number" ? body.graceMs : undefined,
    });
    opsLogger.warn("node_drain_enabled", {
      actor: auth.identity.actor,
      role: auth.identity.role,
      reason: typeof body.reason === "string" ? body.reason : "manual",
      graceMs: typeof body.graceMs === "number" ? body.graceMs : undefined,
    });
  } else {
    disableDrain();
    opsLogger.info("node_drain_disabled", {
      actor: auth.identity.actor,
      role: auth.identity.role,
    });
  }

  return NextResponse.json({
    ok: true,
    drain: getDrainStateSnapshot(),
  });
}
