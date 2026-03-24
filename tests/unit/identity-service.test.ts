import { randomUUID } from "crypto";
import { beforeEach, describe, expect, it } from "vitest";
import { roomStore } from "../../src/lib/rooms/store";
import { identityStore } from "../../src/lib/identity/store";
import {
  clampHistoryReadLimit,
  createIdentitySession,
  deleteIdentitySession,
  ensurePlayerIdentity,
  getIdentitySession,
  getPlayerHistory,
  getPlayerProfileSummary,
  loginUserForPlayer,
  recordCompletedMatch,
  registerUserForPlayer,
  resetIdentityStoreForTests,
  updatePlayerProfile,
} from "../../src/lib/identity/service";

describe("identity service", () => {
  beforeEach(async () => {
    await resetIdentityStoreForTests();
  });

  it("rejects invalid registration inputs and duplicate or already-linked identities", async () => {
    const playerId = `player-${randomUUID()}`;

    await expect(
      registerUserForPlayer({
        playerId,
        email: "not-an-email",
        password: "strong-pass-123",
      })
    ).resolves.toMatchObject({
      ok: false,
      code: "INVALID_EMAIL",
      status: 400,
    });

    await expect(
      registerUserForPlayer({
        playerId,
        email: "user@example.com",
        password: "short",
      })
    ).resolves.toMatchObject({
      ok: false,
      code: "WEAK_PASSWORD",
      status: 400,
    });

    const first = await registerUserForPlayer({
      playerId,
      email: "user@example.com",
      password: "strong-pass-123",
      displayName: "Linked Player",
    });
    expect(first.ok).toBe(true);

    await expect(
      registerUserForPlayer({
        playerId: `other-${randomUUID()}`,
        email: "user@example.com",
        password: "strong-pass-123",
      })
    ).resolves.toMatchObject({
      ok: false,
      code: "EMAIL_IN_USE",
      status: 409,
    });

    await expect(
      registerUserForPlayer({
        playerId,
        email: `second-${randomUUID()}@example.com`,
        password: "strong-pass-123",
      })
    ).resolves.toMatchObject({
      ok: false,
      code: "ACCOUNT_ALREADY_LINKED",
      status: 409,
    });
  });

  it("rejects invalid login credentials", async () => {
    const playerId = `player-${randomUUID()}`;
    const email = `player-${randomUUID()}@example.com`;

    await registerUserForPlayer({
      playerId,
      email,
      password: "strong-pass-123",
    });

    await expect(
      loginUserForPlayer({
        playerId,
        playerToken: `token-${randomUUID()}`,
        email: "bad-email",
        password: "strong-pass-123",
      })
    ).resolves.toMatchObject({
      ok: false,
      code: "INVALID_EMAIL",
      status: 400,
    });

    await expect(
      loginUserForPlayer({
        playerId,
        playerToken: `token-${randomUUID()}`,
        email,
        password: "wrong-password",
      })
    ).resolves.toMatchObject({
      ok: false,
      code: "INVALID_CREDENTIALS",
      status: 401,
    });
  });

  it("merges guest progress into the canonical identity and remaps the player token on login", async () => {
    const canonicalPlayerId = `canonical-${randomUUID()}`;
    const guestPlayerId = `guest-${randomUUID()}`;
    const playerToken = `token-${randomUUID()}`;
    const email = `player-${randomUUID()}@example.com`;

    const canonical = await registerUserForPlayer({
      playerId: canonicalPlayerId,
      email,
      password: "strong-pass-123",
    });
    expect(canonical.ok).toBe(true);

    await ensurePlayerIdentity(guestPlayerId, "Guest Hero");
    await roomStore.setPlayerTokenIndex(playerToken, { playerId: guestPlayerId, code: "ROOM42" }, 60);

    await recordCompletedMatch({
      id: `match-${randomUUID()}`,
      playerId: guestPlayerId,
      roomCode: "ROOM42",
      quizId: "quiz-1",
      quizTitle: "Guest Quiz",
      completedAt: Date.now(),
      rank: 1,
      totalPlayers: 4,
      score: 900,
      questionCount: 10,
      answeredCount: 8,
      correctCount: 6,
      accuracy: 0.75,
      winner: true,
    });

    const login = await loginUserForPlayer({
      playerId: guestPlayerId,
      playerToken,
      email,
      password: "strong-pass-123",
    });

    expect(login).toMatchObject({
      ok: true,
      value: {
        user: { email },
        identity: { playerId: canonicalPlayerId, kind: "authenticated" },
      },
    });

    const summary = await getPlayerProfileSummary(canonicalPlayerId);
    expect(summary.profile.displayName).toBe("Guest Hero");
    expect(summary.stats.gamesPlayed).toBe(1);
    expect(summary.stats.wins).toBe(1);

    const history = await getPlayerHistory(canonicalPlayerId, 5);
    expect(history.matches).toHaveLength(1);
    expect(history.matches[0]?.playerId).toBe(canonicalPlayerId);

    await expect(roomStore.getPlayerByToken(playerToken)).resolves.toEqual({
      playerId: canonicalPlayerId,
      code: "ROOM42",
    });
  });

  it("creates, resolves, deletes, and purges stale sessions", async () => {
    const playerId = `player-${randomUUID()}`;
    const email = `player-${randomUUID()}@example.com`;
    const registered = await registerUserForPlayer({
      playerId,
      email,
      password: "strong-pass-123",
    });
    expect(registered.ok).toBe(true);
    if (!registered.ok) {
      throw new Error("expected registration to succeed");
    }

    const created = await createIdentitySession({
      userId: registered.value.user.id,
      playerId,
    });
    expect(created.ttlSeconds).toBeGreaterThan(0);

    await expect(getIdentitySession(created.session.id)).resolves.toMatchObject({
      session: { id: created.session.id },
      user: { id: registered.value.user.id, email },
      identity: { playerId },
    });

    await deleteIdentitySession(created.session.id);
    await expect(getIdentitySession(created.session.id)).resolves.toBeNull();

    const staleSessionId = `stale-${randomUUID()}`;
    await identityStore.setSession(
      {
        id: staleSessionId,
        userId: `missing-${randomUUID()}`,
        playerId: `missing-player-${randomUUID()}`,
        createdAt: Date.now(),
        expiresAt: Date.now() + 60_000,
      },
      60
    );

    await expect(getIdentitySession(staleSessionId)).resolves.toBeNull();
    await expect(identityStore.getSession(staleSessionId)).resolves.toBeNull();
  });

  it("sanitizes profile updates and recomputes deduped match stats", async () => {
    const playerId = `player-${randomUUID()}`;

    const updated = await updatePlayerProfile(playerId, {
      displayName: "  ".repeat(4),
      avatar: "invalid-avatar",
      language: "bad-lang",
    });
    expect(updated.profile).toEqual({
      displayName: "Player",
      avatar: "macaw-red",
      language: "en-US",
    });

    const sanitized = await updatePlayerProfile(playerId, {
      displayName: `  ${"Champion ".repeat(8)}  `,
      avatar: "macaw-blue",
      language: "pt-BR",
    });
    expect(sanitized.profile.displayName).toHaveLength(32);
    expect(sanitized.profile.avatar).toBe("macaw-blue");
    expect(sanitized.profile.language).toBe("pt-BR");

    const duplicateMatchId = `match-${randomUUID()}`;
    expect(
      await recordCompletedMatch({
        id: duplicateMatchId,
        playerId,
        roomCode: "ROOM1",
        quizId: "quiz-1",
        quizTitle: "Quiz One",
        completedAt: 1_000,
        rank: 1,
        totalPlayers: 3,
        score: 1200,
        questionCount: 10,
        answeredCount: 10,
        correctCount: 8,
        accuracy: 0.8,
        winner: true,
      })
    ).toBe(true);

    expect(
      await recordCompletedMatch({
        id: duplicateMatchId,
        playerId,
        roomCode: "ROOM1",
        quizId: "quiz-1",
        quizTitle: "Quiz One",
        completedAt: 1_001,
        rank: 1,
        totalPlayers: 3,
        score: 1200,
        questionCount: 10,
        answeredCount: 10,
        correctCount: 8,
        accuracy: 0.8,
        winner: true,
      })
    ).toBe(false);

    await recordCompletedMatch({
      id: `match-${randomUUID()}`,
      playerId,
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

    const summary = await getPlayerProfileSummary(playerId);
    expect(summary.stats.gamesPlayed).toBe(2);
    expect(summary.stats.wins).toBe(1);
    expect(summary.stats.currentWinStreak).toBe(0);
    expect(summary.stats.bestWinStreak).toBe(1);
    expect(summary.stats.totalScore).toBe(1800);
    expect(summary.stats.averageScore).toBe(900);
    expect(summary.stats.totalAnswered).toBe(18);
    expect(summary.stats.totalCorrectAnswers).toBe(12);
    expect(summary.stats.correctAnswerRate).toBeCloseTo(0.6667, 4);
    expect(summary.stats.highestScore).toBe(1200);
    expect(summary.stats.lastPlayedAt).toBe(2_000);
  });

  it("clamps history read limits", () => {
    expect(clampHistoryReadLimit(undefined)).toBe(20);
    expect(clampHistoryReadLimit(null)).toBe(20);
    expect(clampHistoryReadLimit(Number.NaN)).toBe(20);
    expect(clampHistoryReadLimit(0)).toBe(20);
    expect(clampHistoryReadLimit(5.8)).toBe(5);
    expect(clampHistoryReadLimit(500)).toBe(100);
  });
});
