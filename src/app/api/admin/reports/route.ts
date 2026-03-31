import { NextResponse, type NextRequest } from "next/server";
import { authorizeAdminRequest } from "../../../../lib/ops/adminAuth";
import { getReportingDashboardSnapshot } from "../../../../lib/ops/reportingStore";

export const runtime = "nodejs";

export async function GET(req: NextRequest) {
  const auth = authorizeAdminRequest(req, "ops:read");
  if (!auth.ok) {
    return new NextResponse("Not found", { status: 404 });
  }

  return NextResponse.json(getReportingDashboardSnapshot());
}
