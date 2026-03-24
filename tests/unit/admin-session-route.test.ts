import { afterEach, describe, expect, it, vi } from "vitest";
import type { NextRequest } from "next/server";

const originalAdminEditorToken = process.env.ADMIN_EDITOR_TOKEN;
const originalAdminSessionSecret = process.env.ADMIN_SESSION_SECRET;
const mutableEnv = process.env as Record<string, string | undefined>;

async function getRoute() {
  return import("../../src/app/api/admin/session/route");
}

describe("/api/admin/session", () => {
  afterEach(() => {
    if (originalAdminEditorToken === undefined) {
      delete mutableEnv.ADMIN_EDITOR_TOKEN;
    } else {
      mutableEnv.ADMIN_EDITOR_TOKEN = originalAdminEditorToken;
    }

    if (originalAdminSessionSecret === undefined) {
      delete mutableEnv.ADMIN_SESSION_SECRET;
    } else {
      mutableEnv.ADMIN_SESSION_SECRET = originalAdminSessionSecret;
    }

    vi.resetModules();
  });

  it("returns not authenticated on GET without a session", async () => {
    mutableEnv.ADMIN_EDITOR_TOKEN = "editor-token";
    mutableEnv.ADMIN_SESSION_SECRET = "session-secret";
    vi.resetModules();
    const route = await getRoute();

    const response = await route.GET(
      new Request("http://localhost/api/admin/session") as unknown as NextRequest
    );

    expect(response.status).toBe(401);
    await expect(response.json()).resolves.toMatchObject({ code: "NOT_AUTHENTICATED" });
  });

  it("rejects POST for invalid origin and invalid token", async () => {
    mutableEnv.ADMIN_EDITOR_TOKEN = "editor-token";
    mutableEnv.ADMIN_SESSION_SECRET = "session-secret";
    vi.resetModules();
    const route = await getRoute();

    const invalidOrigin = await route.POST(
      new Request("http://localhost/api/admin/session", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: "https://evil.example",
        },
        body: JSON.stringify({ token: "editor-token" }),
      }) as unknown as NextRequest
    );
    expect(invalidOrigin.status).toBe(403);
    await expect(invalidOrigin.json()).resolves.toMatchObject({ code: "INVALID_ORIGIN" });

    const invalidToken = await route.POST(
      new Request("http://localhost/api/admin/session", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: "http://localhost",
        },
        body: JSON.stringify({ token: "wrong-token" }),
      }) as unknown as NextRequest
    );
    expect(invalidToken.status).toBe(401);
    await expect(invalidToken.json()).resolves.toMatchObject({ code: "NOT_AUTHORIZED" });
  });

  it("creates and clears admin sessions on success paths", async () => {
    mutableEnv.ADMIN_EDITOR_TOKEN = "editor-token";
    mutableEnv.ADMIN_SESSION_SECRET = "session-secret";
    vi.resetModules();
    const route = await getRoute();

    const login = await route.POST(
      new Request("http://localhost/api/admin/session", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: "http://localhost",
        },
        body: JSON.stringify({ token: "editor-token" }),
      }) as unknown as NextRequest
    );

    expect(login.status).toBe(200);
    expect(login.headers.get("set-cookie")).toContain("mq_admin_session=");
    await expect(login.json()).resolves.toMatchObject({
      ok: true,
      session: {
        role: "editor",
      },
    });

    const invalidDelete = await route.DELETE(
      new Request("http://localhost/api/admin/session", {
        method: "DELETE",
        headers: {
          Origin: "https://evil.example",
        },
      }) as unknown as NextRequest
    );
    expect(invalidDelete.status).toBe(403);
    await expect(invalidDelete.json()).resolves.toMatchObject({ code: "INVALID_ORIGIN" });

    const logout = await route.DELETE(
      new Request("http://localhost/api/admin/session", {
        method: "DELETE",
        headers: {
          Origin: "http://localhost",
        },
      }) as unknown as NextRequest
    );
    expect(logout.status).toBe(200);
    expect(logout.headers.get("set-cookie")).toContain("Max-Age=0");
    await expect(logout.json()).resolves.toEqual({ ok: true });
  });
});
