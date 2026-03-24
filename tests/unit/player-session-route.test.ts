import { randomUUID } from "crypto";
import { beforeEach, describe, expect, it } from "vitest";
import type { NextRequest } from "next/server";
import { registerUserForPlayer, resetIdentityStoreForTests } from "../../src/lib/identity/service";
import { getSession } from "../../src/lib/rooms/engine";

async function getRoute() {
  return import("../../src/app/api/player/session/route");
}

describe("/api/player/session", () => {
  beforeEach(async () => {
    await resetIdentityStoreForTests();
  });

  it("returns unauthenticated when no cookie is present", async () => {
    const route = await getRoute();

    const response = await route.GET(
      new Request("http://localhost/api/player/session") as unknown as NextRequest
    );

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({
      ok: true,
      authenticated: false,
      session: null,
    });
  });

  it("returns authenticated session details for a valid cookie", async () => {
    const route = await getRoute();
    const token = `token-${randomUUID()}`;
    const email = `player-${randomUUID()}@example.com`;

    const registered = await route.POST(
      new Request("http://localhost/api/player/session", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          mode: "register",
          email,
          password: "strong-pass-123",
          playerToken: token,
        }),
      }) as unknown as NextRequest
    );

    const cookie = registered.headers.get("set-cookie")?.split(";")[0] ?? "";
    const response = await route.GET(
      new Request("http://localhost/api/player/session", {
        headers: { cookie },
      }) as unknown as NextRequest
    );

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({
      ok: true,
      authenticated: true,
      session: {
        user: { email },
      },
    });
  });

  it("rejects invalid json and missing required fields", async () => {
    const route = await getRoute();

    const invalidJson = await route.POST(
      new Request("http://localhost/api/player/session", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "{bad json",
      }) as unknown as NextRequest
    );
    expect(invalidJson.status).toBe(400);
    await expect(invalidJson.json()).resolves.toMatchObject({ code: "INVALID_REQUEST" });

    const invalidMode = await route.POST(
      new Request("http://localhost/api/player/session", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: "user@example.com", password: "strong-pass-123" }),
      }) as unknown as NextRequest
    );
    expect(invalidMode.status).toBe(400);
    await expect(invalidMode.json()).resolves.toMatchObject({ code: "INVALID_MODE" });

    const missingEmail = await route.POST(
      new Request("http://localhost/api/player/session", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          mode: "register",
          password: "strong-pass-123",
          playerToken: "token-1",
        }),
      }) as unknown as NextRequest
    );
    expect(missingEmail.status).toBe(400);
    await expect(missingEmail.json()).resolves.toMatchObject({ code: "EMAIL_REQUIRED" });

    const missingPassword = await route.POST(
      new Request("http://localhost/api/player/session", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          mode: "register",
          email: "user@example.com",
          playerToken: "token-1",
        }),
      }) as unknown as NextRequest
    );
    expect(missingPassword.status).toBe(400);
    await expect(missingPassword.json()).resolves.toMatchObject({ code: "PASSWORD_REQUIRED" });

    const missingToken = await route.POST(
      new Request("http://localhost/api/player/session", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          mode: "register",
          email: "user@example.com",
          password: "strong-pass-123",
        }),
      }) as unknown as NextRequest
    );
    expect(missingToken.status).toBe(400);
    await expect(missingToken.json()).resolves.toMatchObject({
      code: "PLAYER_TOKEN_REQUIRED",
    });
  });

  it("returns a validation error for weak registration passwords", async () => {
    const route = await getRoute();

    const response = await route.POST(
      new Request("http://localhost/api/player/session", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          mode: "register",
          email: "user@example.com",
          password: "short",
          playerToken: "token-1",
        }),
      }) as unknown as NextRequest
    );

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toMatchObject({
      code: "WEAK_PASSWORD",
      error: "Password must be between 8 and 128 characters.",
    });
  });

  it("supports register and login success flows", async () => {
    const route = await getRoute();
    const registerToken = `register-${randomUUID()}`;
    const email = `player-${randomUUID()}@example.com`;

    const register = await route.POST(
      new Request("http://localhost/api/player/session", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          mode: "register",
          email,
          password: "strong-pass-123",
          displayName: "Route Register",
          playerToken: registerToken,
        }),
      }) as unknown as NextRequest
    );

    expect(register.status).toBe(200);
    expect(register.headers.get("set-cookie")).toContain("mq_player_session=");
    await expect(register.json()).resolves.toMatchObject({
      ok: true,
      authenticated: true,
      session: {
        user: { email },
        profile: { displayName: "Route Register" },
      },
    });

    const loginToken = `login-${randomUUID()}`;
    const guestSession = await getSession(loginToken);
    await registerUserForPlayer({
      playerId: guestSession.playerId,
      email: `other-${randomUUID()}@example.com`,
      password: "strong-pass-123",
    });

    const login = await route.POST(
      new Request("http://localhost/api/player/session", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          mode: "login",
          email,
          password: "strong-pass-123",
          playerToken: loginToken,
        }),
      }) as unknown as NextRequest
    );

    expect(login.status).toBe(200);
    expect(login.headers.get("set-cookie")).toContain("mq_player_session=");
    await expect(login.json()).resolves.toMatchObject({
      ok: true,
      authenticated: true,
      session: {
        user: { email },
      },
    });
  });

  it("clears the session cookie on logout", async () => {
    const route = await getRoute();

    const response = await route.DELETE(
      new Request("http://localhost/api/player/session", {
        method: "DELETE",
        headers: { cookie: "mq_player_session=session-1" },
      }) as unknown as NextRequest
    );

    expect(response.status).toBe(200);
    expect(response.headers.get("set-cookie")).toContain("Max-Age=0");
    await expect(response.json()).resolves.toEqual({ ok: true });
  });
});
