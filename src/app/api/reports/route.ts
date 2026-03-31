import { NextResponse, type NextRequest } from "next/server";
import { createUserReport } from "../../../lib/ops/reportingStore";

export const runtime = "nodejs";

function isReportKind(value: unknown): value is "feedback" | "issue" {
  return value === "feedback" || value === "issue";
}

export async function POST(req: NextRequest) {
  let body: {
    kind?: unknown;
    message?: unknown;
    pagePath?: unknown;
    locale?: unknown;
    metadata?: unknown;
  };

  try {
    body = (await req.json()) as typeof body;
  } catch {
    return NextResponse.json(
      { ok: false, code: "INVALID_REQUEST", error: "Invalid JSON payload." },
      { status: 400 }
    );
  }

  if (!isReportKind(body.kind)) {
    return NextResponse.json(
      { ok: false, code: "INVALID_KIND", error: "Report kind must be feedback or issue." },
      { status: 400 }
    );
  }

  if (typeof body.message !== "string" || body.message.trim().length === 0) {
    return NextResponse.json(
      { ok: false, code: "MESSAGE_REQUIRED", error: "Report message is required." },
      { status: 400 }
    );
  }

  const report = createUserReport({
    kind: body.kind,
    message: body.message,
    pagePath: typeof body.pagePath === "string" ? body.pagePath : null,
    locale: typeof body.locale === "string" ? body.locale : null,
    userAgent: req.headers.get("user-agent"),
    metadata:
      body.metadata && typeof body.metadata === "object" && !Array.isArray(body.metadata)
        ? (body.metadata as Record<string, unknown>)
        : undefined,
  });

  return NextResponse.json({
    ok: true,
    report: {
      id: report.id,
      kind: report.kind,
      createdAt: report.createdAt,
    },
  });
}
