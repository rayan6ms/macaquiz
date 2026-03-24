import { randomUUID } from "crypto";
import { beforeEach, describe, expect, it } from "vitest";
import type { NextRequest } from "next/server";
import { getSession } from "../../src/lib/rooms/engine";
import { recordCompletedMatch, resetIdentityStoreForTests } from "../../src/lib/identity/service";

async function getRoute() {
  return import("../../src/app/api/player/history/route");
}

describe("/api/player/history", () => {
  beforeEach(async () => {
    await resetIdentityStoreForTests();
  });

  it("rejects unauthenticated access", async () => {
    const route = await getRoute();

    const response = await route.GET(
      new Request("http://localhost/api/player/history") as unknown as NextRequest
    );

    expect(response.status).toBe(401);
    await expect(response.json()).resolves.toMatchObject({ code: "NOT_AUTHENTICATED" });
  });

  it("clamps limit and returns a stable response shape", async () => {
    const route = await getRoute();
    const token = `token-${randomUUID()}`;
    const session = await getSession(token);

    await recordCompletedMatch({
      id: `match-${randomUUID()}`,
      playerId: session.playerId,
      roomCode: "ROOM1",
      quizId: "quiz-1",
      quizTitle: "Quiz One",
      completedAt: 1_000,
      rank: 1,
      totalPlayers: 3,
      score: 1000,
      questionCount: 10,
      answeredCount: 10,
      correctCount: 8,
      accuracy: 0.8,
      winner: true,
    });
    await recordCompletedMatch({
      id: `match-${randomUUID()}`,
      playerId: session.playerId,
      roomCode: "ROOM2",
      quizId: "quiz-2",
      quizTitle: "Quiz Two",
      completedAt: 2_000,
      rank: 2,
      totalPlayers: 3,
      score: 600,
      questionCount: 10,
      answeredCount: 8,
      correctCount: 4,
      accuracy: 0.5,
      winner: false,
    });

    const response = await route.GET(
      new Request("http://localhost/api/player/history?limit=999", {
        headers: { "x-player-token": token },
      }) as unknown as NextRequest
    );

    expect(response.status).toBe(200);
    const payload = (await response.json()) as {
      ok: boolean;
      playerId: string;
      authenticated: boolean;
      summary: { stats: { gamesPlayed: number } };
      matches: Array<{ roomCode: string; score: number }>;
    };

    expect(payload.ok).toBe(true);
    expect(payload.playerId).toBe(session.playerId);
    expect(payload.authenticated).toBe(false);
    expect(payload.summary.stats.gamesPlayed).toBe(2);
    expect(payload.matches).toHaveLength(2);
    expect(payload.matches[0]).toEqual(
      expect.objectContaining({
        roomCode: "ROOM2",
        score: 600,
      })
    );
  });
});
