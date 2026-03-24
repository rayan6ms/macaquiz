import { afterEach, describe, expect, it, vi } from "vitest";
import type { NextRequest } from "next/server";

const ORIGINAL_ADMIN_VIEWER_TOKEN = process.env.ADMIN_VIEWER_TOKEN;
const ORIGINAL_ADMIN_EDITOR_TOKEN = process.env.ADMIN_EDITOR_TOKEN;
const ORIGINAL_ADMIN_SESSION_SECRET = process.env.ADMIN_SESSION_SECRET;

afterEach(() => {
  if (ORIGINAL_ADMIN_VIEWER_TOKEN === undefined) {
    delete process.env.ADMIN_VIEWER_TOKEN;
  } else {
    process.env.ADMIN_VIEWER_TOKEN = ORIGINAL_ADMIN_VIEWER_TOKEN;
  }

  if (ORIGINAL_ADMIN_EDITOR_TOKEN === undefined) {
    delete process.env.ADMIN_EDITOR_TOKEN;
  } else {
    process.env.ADMIN_EDITOR_TOKEN = ORIGINAL_ADMIN_EDITOR_TOKEN;
  }

  if (ORIGINAL_ADMIN_SESSION_SECRET === undefined) {
    delete process.env.ADMIN_SESSION_SECRET;
  } else {
    process.env.ADMIN_SESSION_SECRET = ORIGINAL_ADMIN_SESSION_SECRET;
  }

  vi.resetModules();
});

describe("admin RBAC", () => {
  it("blocks quiz mutations for viewer token and allows editor token", async () => {
    process.env.ADMIN_VIEWER_TOKEN = "viewer-token";
    process.env.ADMIN_EDITOR_TOKEN = "editor-token";
    process.env.ADMIN_SESSION_SECRET = "session-secret";
    vi.resetModules();

    const builderRoute = await import("../../src/app/api/quiz-builder/route");

    const viewerResponse = await builderRoute.POST(
      new Request("http://localhost/api/quiz-builder", {
        method: "POST",
        headers: {
          Authorization: "Bearer viewer-token",
        },
        body: new FormData(),
      })
    );
    expect(viewerResponse.status).toBe(403);

    const editorResponse = await builderRoute.POST(
      new Request("http://localhost/api/quiz-builder", {
        method: "POST",
        headers: {
          Authorization: "Bearer editor-token",
        },
        body: new FormData(),
      })
    );
    expect(editorResponse.status).toBe(400);
  });

  it("enforces role capabilities from authenticated admin sessions", async () => {
    process.env.ADMIN_VIEWER_TOKEN = "viewer-token";
    process.env.ADMIN_EDITOR_TOKEN = "editor-token";
    process.env.ADMIN_SESSION_SECRET = "session-secret";
    vi.resetModules();

    const sessionRoute = await import("../../src/app/api/admin/session/route");
    const builderRoute = await import("../../src/app/api/quiz-builder/route");

    const viewerLogin = await sessionRoute.POST(
      new Request("http://localhost/api/admin/session", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: "http://localhost",
        },
        body: JSON.stringify({ token: "viewer-token" }),
      }) as unknown as NextRequest
    );
    expect(viewerLogin.status).toBe(200);
    const viewerCookie = viewerLogin.headers.get("set-cookie");
    expect(viewerCookie).toContain("mq_admin_session=");
    const viewerSessionCookie = viewerCookie?.split(";")[0] ?? "";

    const readResponse = await builderRoute.GET(
      new Request("http://localhost/api/quiz-builder", {
        headers: {
          cookie: viewerSessionCookie,
        },
      })
    );
    expect(readResponse.status).toBe(200);

    const viewerMutation = await builderRoute.POST(
      new Request("http://localhost/api/quiz-builder", {
        method: "POST",
        headers: {
          cookie: viewerSessionCookie,
          Origin: "http://localhost",
        },
        body: new FormData(),
      })
    );
    expect(viewerMutation.status).toBe(403);

    const editorLogin = await sessionRoute.POST(
      new Request("http://localhost/api/admin/session", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: "http://localhost",
        },
        body: JSON.stringify({ token: "editor-token" }),
      }) as unknown as NextRequest
    );
    expect(editorLogin.status).toBe(200);
    const editorCookie = editorLogin.headers.get("set-cookie");
    expect(editorCookie).toContain("mq_admin_session=");
    const editorSessionCookie = editorCookie?.split(";")[0] ?? "";

    const editorMutation = await builderRoute.POST(
      new Request("http://localhost/api/quiz-builder", {
        method: "POST",
        headers: {
          cookie: editorSessionCookie,
          Origin: "http://localhost",
        },
        body: new FormData(),
      })
    );
    expect(editorMutation.status).toBe(400);
  });

  it("rejects cross-origin admin session login attempts", async () => {
    process.env.ADMIN_EDITOR_TOKEN = "editor-token";
    process.env.ADMIN_SESSION_SECRET = "session-secret";
    vi.resetModules();

    const sessionRoute = await import("../../src/app/api/admin/session/route");

    const response = await sessionRoute.POST(
      new Request("http://localhost/api/admin/session", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: "https://evil.example",
        },
        body: JSON.stringify({ token: "editor-token" }),
      }) as unknown as NextRequest
    );

    expect(response.status).toBe(403);
    await expect(response.json()).resolves.toMatchObject({
      code: "INVALID_ORIGIN",
    });
  });

  it("rejects cross-origin session-cookie quiz mutations while allowing machine-token calls", async () => {
    process.env.ADMIN_EDITOR_TOKEN = "editor-token";
    process.env.ADMIN_SESSION_SECRET = "session-secret";
    vi.resetModules();

    const sessionRoute = await import("../../src/app/api/admin/session/route");
    const builderRoute = await import("../../src/app/api/quiz-builder/route");

    const login = await sessionRoute.POST(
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
    const sessionCookie = login.headers.get("set-cookie")?.split(";")[0] ?? "";

    const sessionMutation = await builderRoute.POST(
      new Request("http://localhost/api/quiz-builder", {
        method: "POST",
        headers: {
          cookie: sessionCookie,
          Origin: "https://evil.example",
        },
        body: new FormData(),
      })
    );
    expect(sessionMutation.status).toBe(403);
    await expect(sessionMutation.json()).resolves.toMatchObject({
      code: "INVALID_ORIGIN",
    });

    const machineTokenMutation = await builderRoute.POST(
      new Request("http://localhost/api/quiz-builder", {
        method: "POST",
        headers: {
          Authorization: "Bearer editor-token",
        },
        body: new FormData(),
      })
    );
    expect(machineTokenMutation.status).toBe(400);
  });
});
