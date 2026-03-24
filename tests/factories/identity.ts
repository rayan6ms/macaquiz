import type {
  IdentitySession,
  MatchSummary,
  PlayerIdentity,
  UserAccount,
} from "../../src/lib/identity/types";

let identitySequence = 0;

export function createPlayerIdentity(
  overrides?: Partial<PlayerIdentity>
): PlayerIdentity {
  identitySequence += 1;
  const now = Date.now();

  return {
    playerId: `player-${identitySequence}`,
    userId: null,
    kind: "guest",
    profile: {
      displayName: `Player ${identitySequence}`,
      avatar: "macaw-default",
      language: "en-US",
    },
    stats: {
      gamesPlayed: 0,
      totalScore: 0,
      averageScore: 0,
      totalCorrectAnswers: 0,
      totalAnswered: 0,
      correctAnswerRate: 0,
      highestScore: 0,
      wins: 0,
      currentWinStreak: 0,
      bestWinStreak: 0,
      lastPlayedAt: null,
    },
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

export function createUserAccount(overrides?: Partial<UserAccount>): UserAccount {
  identitySequence += 1;
  const now = Date.now();

  return {
    id: `user-${identitySequence}`,
    email: `player-${identitySequence}@example.com`,
    passwordSalt: "salt",
    passwordHash: "hash",
    playerId: `player-${identitySequence}`,
    createdAt: now,
    updatedAt: now,
    lastLoginAt: null,
    ...overrides,
  };
}

export function createIdentitySession(
  overrides?: Partial<IdentitySession>
): IdentitySession {
  const now = Date.now();

  return {
    id: `session-${identitySequence + 1}`,
    userId: `user-${identitySequence + 1}`,
    playerId: `player-${identitySequence + 1}`,
    createdAt: now,
    expiresAt: now + 1000 * 60 * 60,
    ...overrides,
  };
}

export function createMatchSummary(overrides?: Partial<MatchSummary>): MatchSummary {
  identitySequence += 1;

  return {
    id: `match-${identitySequence}`,
    playerId: `player-${identitySequence}`,
    userId: null,
    roomCode: "ABCD",
    quizId: "quiz-1",
    quizTitle: "Quiz title",
    completedAt: Date.now(),
    rank: 1,
    totalPlayers: 4,
    score: 1200,
    questionCount: 10,
    answeredCount: 10,
    correctCount: 8,
    accuracy: 0.8,
    winner: true,
    ...overrides,
  };
}
