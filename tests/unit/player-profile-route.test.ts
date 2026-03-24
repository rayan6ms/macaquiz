import { randomUUID } from "crypto";
import { beforeEach, describe, expect, it } from "vitest";
import type { NextRequest } from "next/server";
import { getSession } from "../../src/lib/rooms/engine";
import { resetIdentityStoreForTests } from "../../src/lib/identity/service";

async function getRoute() {
  return import("../../src/app/api/player/profile/route");
}

describe("/api/player/profile", () => {
  beforeEach(async () => {
    await resetIdentityStoreForTests();
  });

  it("rejects unauthenticated access", async () => {
    const route = await getRoute();

    const response = await route.GET(
      new Request("http://localhost/api/player/profile") as unknown as NextRequest
    );

    expect(response.status).toBe(401);
    await expect(response.json()).resolves.toMatchObject({ code: "NOT_AUTHENTICATED" });
  });

  it("supports guest-token authenticated reads", async () => {
    const route = await getRoute();
    const token = `token-${randomUUID()}`;
    const session = await getSession(token);

    const response = await route.GET(
      new Request("http://localhost/api/player/profile", {
        headers: { "x-player-token": token },
      }) as unknown as NextRequest
    );

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({
      ok: true,
      profile: {
        playerId: session.playerId,
        kind: "guest",
      },
      auth: {
        authenticated: false,
        playerId: session.playerId,
      },
    });
  });

  it("rejects invalid json on PUT", async () => {
    const route = await getRoute();
    const token = `token-${randomUUID()}`;

    const response = await route.PUT(
      new Request("http://localhost/api/player/profile", {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          "x-player-token": token,
        },
        body: "{bad json",
      }) as unknown as NextRequest
    );

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toMatchObject({ code: "INVALID_REQUEST" });
  });

  it("persists sanitized update payloads", async () => {
    const route = await getRoute();
    const token = `token-${randomUUID()}`;

    const response = await route.PUT(
      new Request("http://localhost/api/player/profile", {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          "x-player-token": token,
        },
        body: JSON.stringify({
          displayName: " ".repeat(4),
          avatar: "unknown-avatar",
          language: "not-valid",
        }),
      }) as unknown as NextRequest
    );

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({
      ok: true,
      profile: {
        profile: {
          displayName: "Player",
          avatar: "macaw-red",
          language: "en-US",
        },
      },
    });
  });
});
