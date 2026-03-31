import { beforeEach, describe, expect, it } from "vitest";
import {
  getReportingDashboardSnapshot,
  resetReportingStoreForTests,
} from "../../src/lib/ops/reportingStore";

describe("reporting routes", () => {
  beforeEach(() => {
    process.env.ADMIN_ADMIN_TOKEN = "ops-admin-token";
    resetReportingStoreForTests();
  });

  it("accepts public feedback submissions", async () => {
    const route = await import("../../src/app/api/reports/route");

    const response = await route.POST(
      new Request("http://localhost/api/reports", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "User-Agent": "vitest",
        },
        body: JSON.stringify({
          kind: "feedback",
          message: "This page is clear and fast.",
          pagePath: "/",
        }),
      }) as never
    );

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ ok: true });
    expect(getReportingDashboardSnapshot().feedback).toHaveLength(1);
  });

  it("accepts client incidents and exposes them on the admin dashboard endpoint", async () => {
    const incidentsRoute = await import("../../src/app/api/incidents/route");
    const adminRoute = await import("../../src/app/api/admin/reports/route");

    const incidentResponse = await incidentsRoute.POST(
      new Request("http://localhost/api/incidents", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: "Bearer ops-admin-token",
          "User-Agent": "vitest",
        },
        body: JSON.stringify({
          source: "client",
          event: "client_unhandled_rejection",
          message: "Promise rejected",
          pagePath: "/create",
          context: { detail: "boom" },
        }),
      }) as never
    );

    expect(incidentResponse.status).toBe(200);

    const dashboardResponse = await adminRoute.GET(
      new Request("http://localhost/api/admin/reports", {
        headers: {
          Authorization: "Bearer ops-admin-token",
        },
      }) as never
    );

    expect(dashboardResponse.status).toBe(200);
    expect(await dashboardResponse.json()).toMatchObject({
      summary: {
        incidentCount: 1,
      },
      incidents: [
        {
          event: "client_unhandled_rejection",
          message: "Promise rejected",
          pagePath: "/create",
        },
      ],
    });
  });
});
