import { randomUUID } from "crypto";
import { beforeEach, describe, expect, it } from "vitest";
import type { NextRequest } from "next/server";
import { getSession } from "../../src/lib/rooms/engine";
import { recordCompletedMatch, resetIdentityStoreForTests } from "../../src/lib/identity/service";

async function getRoutes() {
  const sessionRoute = await import("../../src/app/api/player/session/route");
  const profileRoute = await import("../../src/app/api/player/profile/route");
  const historyRoute = await import("../../src/app/api/player/history/route");
  return { sessionRoute, profileRoute, historyRoute };
}

beforeEach(async () => {
  await resetIdentityStoreForTests();
});

describe("player identity routes", () => {
  it("registers an account and authorizes profile access via session cookie", async () => {
    const { sessionRoute, profileRoute } = await getRoutes();
    const token = randomUUID();
    const email = `player-${randomUUID()}@example.com`;

    const register = await sessionRoute.POST(
      new Request("http://localhost/api/player/session", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          mode: "register",
          email,
          password: "strong-password-123",
          displayName: "Player One",
          playerToken: token,
        }),
      }) as unknown as NextRequest
    );

    expect(register.status).toBe(200);
    const cookie = register.headers.get("set-cookie")?.split(";")[0] ?? "";
    expect(cookie).toContain("mq_player_session=");

    const profile = await profileRoute.GET(
      new Request("http://localhost/api/player/profile", {
        headers: { cookie },
      }) as unknown as NextRequest
    );
    expect(profile.status).toBe(200);
    const payload = (await profile.json()) as {
      ok: boolean;
      profile: { kind: string; user: { email: string } | null; profile: { displayName: string } };
    };

    expect(payload.ok).toBe(true);
    expect(payload.profile.kind).toBe("authenticated");
    expect(payload.profile.user?.email).toBe(email);
    expect(payload.profile.profile.displayName).toBe("Player One");

    const update = await profileRoute.PUT(
      new Request("http://localhost/api/player/profile", {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          cookie,
        },
        body: JSON.stringify({
          displayName: "Player Prime",
          avatar: "macaw-blue",
          language: "pt-BR",
        }),
      }) as unknown as NextRequest
    );
    expect(update.status).toBe(200);
    const updated = (await update.json()) as {
      profile: { profile: { displayName: string; avatar: string; language: string } };
    };
    expect(updated.profile.profile.displayName).toBe("Player Prime");
    expect(updated.profile.profile.avatar).toBe("macaw-blue");
    expect(updated.profile.profile.language).toBe("pt-BR");
  });

  it("supports guest profile + history access through x-player-token", async () => {
    const { profileRoute, historyRoute } = await getRoutes();
    const token = randomUUID();

    const initialProfile = await profileRoute.GET(
      new Request("http://localhost/api/player/profile", {
        headers: { "x-player-token": token },
      }) as unknown as NextRequest
    );
    expect(initialProfile.status).toBe(200);
    const initialPayload = (await initialProfile.json()) as {
      profile: { kind: string; user: unknown; playerId: string };
    };
    expect(initialPayload.profile.kind).toBe("guest");
    expect(initialPayload.profile.user).toBeNull();

    const updatedProfile = await profileRoute.PUT(
      new Request("http://localhost/api/player/profile", {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          "x-player-token": token,
        },
        body: JSON.stringify({
          displayName: "Guest Hero",
          avatar: "macaw-green",
          language: "es-ES",
        }),
      }) as unknown as NextRequest
    );
    expect(updatedProfile.status).toBe(200);

    const session = await getSession(token);
    await recordCompletedMatch({
      id: `${randomUUID()}:${session.playerId}`,
      playerId: session.playerId,
      roomCode: "ABCD",
      quizId: "quiz-1",
      quizTitle: "Guest Quiz",
      completedAt: Date.now(),
      rank: 1,
      totalPlayers: 3,
      score: 1500,
      questionCount: 10,
      answeredCount: 10,
      correctCount: 8,
      accuracy: 0.8,
      winner: true,
    });

    const history = await historyRoute.GET(
      new Request("http://localhost/api/player/history?limit=5", {
        headers: { "x-player-token": token },
      }) as unknown as NextRequest
    );

    expect(history.status).toBe(200);
    const historyPayload = (await history.json()) as {
      matches: Array<{ score: number }>;
      summary: { stats: { gamesPlayed: number; wins: number } };
    };
    expect(historyPayload.matches.length).toBe(1);
    expect(historyPayload.matches[0]?.score).toBe(1500);
    expect(historyPayload.summary.stats.gamesPlayed).toBe(1);
    expect(historyPayload.summary.stats.wins).toBe(1);
  });
});
