import { NextResponse, type NextRequest } from "next/server";
import { recordIncident } from "../../../lib/ops/reportingStore";

export const runtime = "nodejs";

function isIncidentSource(value: unknown): value is "client" | "server" {
  return value === "client" || value === "server";
}

export async function POST(req: NextRequest) {
  let body: {
    source?: unknown;
    event?: unknown;
    message?: unknown;
    pagePath?: unknown;
    context?: unknown;
  };

  try {
    body = (await req.json()) as typeof body;
  } catch {
    return NextResponse.json(
      { ok: false, code: "INVALID_REQUEST", error: "Invalid JSON payload." },
      { status: 400 }
    );
  }

  if (!isIncidentSource(body.source)) {
    return NextResponse.json(
      { ok: false, code: "INVALID_SOURCE", error: "Incident source must be client or server." },
      { status: 400 }
    );
  }

  if (typeof body.event !== "string" || body.event.trim().length === 0) {
    return NextResponse.json(
      { ok: false, code: "EVENT_REQUIRED", error: "Incident event is required." },
      { status: 400 }
    );
  }

  const incident = recordIncident({
    source: body.source,
    event: body.event,
    message: typeof body.message === "string" ? body.message : undefined,
    pagePath: typeof body.pagePath === "string" ? body.pagePath : null,
    userAgent: req.headers.get("user-agent"),
    context:
      body.context && typeof body.context === "object" && !Array.isArray(body.context)
        ? (body.context as Record<string, unknown>)
        : undefined,
  });

  return NextResponse.json({
    ok: true,
    incident: {
      id: incident.id,
      event: incident.event,
      createdAt: incident.createdAt,
    },
  });
}
