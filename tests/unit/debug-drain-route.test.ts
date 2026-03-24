import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { NextRequest } from "next/server";
import { GET, PATCH } from "../../src/app/api/debug/drain/route";
import { getDrainStateSnapshot, resetDrainStateForTests } from "../../src/lib/ops/drain";

beforeEach(() => {
  delete process.env.ADMIN_VIEWER_TOKEN;
  delete process.env.ADMIN_ADMIN_TOKEN;
  delete process.env.OPS_ADMIN_TOKEN;
  resetDrainStateForTests();
});

afterEach(() => {
  delete process.env.ADMIN_VIEWER_TOKEN;
  delete process.env.ADMIN_ADMIN_TOKEN;
  delete process.env.OPS_ADMIN_TOKEN;
  resetDrainStateForTests();
});

describe("debug drain endpoint", () => {
  it("returns 404 when unauthorized", async () => {
    const response = await GET(
      new Request("http://localhost/api/debug/drain") as unknown as NextRequest
    );
    expect(response.status).toBe(404);
  });

  it("allows read with viewer token but blocks mutation", async () => {
    process.env.ADMIN_VIEWER_TOKEN = "viewer-token";

    const read = await GET(
      new Request("http://localhost/api/debug/drain", {
        headers: { Authorization: "Bearer viewer-token" },
      }) as unknown as NextRequest
    );
    expect(read.status).toBe(200);

    const mutate = await PATCH(
      new Request("http://localhost/api/debug/drain", {
        method: "PATCH",
        headers: {
          Authorization: "Bearer viewer-token",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ enabled: true, reason: "test", graceMs: 15000 }),
      }) as unknown as NextRequest
    );
    expect(mutate.status).toBe(403);
  });

  it("toggles drain state for admin role", async () => {
    process.env.ADMIN_ADMIN_TOKEN = "admin-token";

    const enable = await PATCH(
      new Request("http://localhost/api/debug/drain", {
        method: "PATCH",
        headers: {
          Authorization: "Bearer admin-token",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ enabled: true, reason: "deploy", graceMs: 20000 }),
      }) as unknown as NextRequest
    );
    expect(enable.status).toBe(200);
    expect(getDrainStateSnapshot()).toMatchObject({
      enabled: true,
      mode: "grace",
      shouldRejectNewConnections: true,
      shouldDisconnectExistingSockets: false,
    });

    const disable = await PATCH(
      new Request("http://localhost/api/debug/drain", {
        method: "PATCH",
        headers: {
          Authorization: "Bearer admin-token",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ enabled: false }),
      }) as unknown as NextRequest
    );
    expect(disable.status).toBe(200);
    expect(getDrainStateSnapshot()).toMatchObject({
      enabled: false,
      mode: "idle",
      shouldRejectNewConnections: false,
      shouldDisconnectExistingSockets: false,
    });
  });
});
