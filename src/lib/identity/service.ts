import { randomBytes, randomUUID, scryptSync, timingSafeEqual } from "crypto";
import { TOKEN_TTL_SECONDS } from "../rooms/config";
import { roomStore } from "../rooms/store";
import { identityStore } from "./store";
import type {
  CompletedMatchInput,
  IdentitySession,
  MatchSummary,
  PlayerIdentity,
  PlayerProfile,
  PlayerStats,
  UserAccount,
} from "./types";

const DEFAULT_DISPLAY_NAME = "Player";
const DEFAULT_AVATAR = "macaw-red";
const DEFAULT_LANGUAGE = "en-US";
const DEFAULT_SESSION_TTL_SECONDS = 30 * 24 * 60 * 60;
const DEFAULT_HISTORY_MAX_ENTRIES = 100;
const DEFAULT_HISTORY_READ_LIMIT = 20;
const MAX_HISTORY_READ_LIMIT = 100;

export const PLAYER_AVATARS = [
  "macaw-red",
  "macaw-blue",
  "macaw-gold",
  "macaw-green",
  "macaw-night",
] as const;

export type PlayerAvatar = (typeof PLAYER_AVATARS)[number];

export type IdentityServiceResult<T> =
  | { ok: true; value: T }
  | { ok: false; status: number; code: string; message: string };

export type ResolvedIdentitySession = {
  session: IdentitySession;
  user: UserAccount;
  identity: PlayerIdentity;
};

function asPercent(value: number) {
  return Number.isFinite(value) ? Number(value.toFixed(4)) : 0;
}

function historyMaxEntries() {
  const parsed = Number.parseInt(process.env.PLAYER_HISTORY_MAX_ENTRIES ?? "", 10);
  if (Number.isFinite(parsed) && parsed > 0) return parsed;
  return DEFAULT_HISTORY_MAX_ENTRIES;
}

export function clampHistoryReadLimit(input: number | null | undefined) {
  if (!input || Number.isNaN(input)) return DEFAULT_HISTORY_READ_LIMIT;
  return Math.max(1, Math.min(MAX_HISTORY_READ_LIMIT, Math.floor(input)));
}

function sessionTtlSeconds() {
  const parsed = Number.parseInt(process.env.PLAYER_SESSION_TTL_SECONDS ?? "", 10);
  if (Number.isFinite(parsed) && parsed > 0) return parsed;
  return DEFAULT_SESSION_TTL_SECONDS;
}

function sanitizeDisplayName(value: string | undefined | null) {
  const trimmed = (value ?? "").trim();
  if (!trimmed) return DEFAULT_DISPLAY_NAME;
  return trimmed.slice(0, 32);
}

function sanitizeLanguage(value: string | undefined | null) {
  const trimmed = (value ?? "").trim();
  if (!trimmed) return DEFAULT_LANGUAGE;
  const safe = trimmed.slice(0, 12);
  if (!/^[a-z]{2}(?:-[A-Z]{2})?$/.test(safe)) {
    return DEFAULT_LANGUAGE;
  }
  return safe;
}

function sanitizeAvatar(value: string | undefined | null): PlayerAvatar {
  if (value && PLAYER_AVATARS.includes(value as PlayerAvatar)) {
    return value as PlayerAvatar;
  }
  return DEFAULT_AVATAR;
}

function normalizeEmail(email: string) {
  return email.trim().toLowerCase();
}

function validateEmail(email: string) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

function validatePassword(password: string) {
  return password.length >= 8 && password.length <= 128;
}

function createPasswordHash(password: string) {
  const salt = randomBytes(16).toString("base64url");
  const hash = scryptSync(password, salt, 64).toString("base64url");
  return { salt, hash };
}

function verifyPassword(password: string, salt: string, expectedHash: string) {
  const actualHash = scryptSync(password, salt, 64).toString("base64url");
  const expected = Buffer.from(expectedHash);
  const actual = Buffer.from(actualHash);
  if (expected.length !== actual.length) return false;
  return timingSafeEqual(expected, actual);
}

function createDefaultStats(): PlayerStats {
  return {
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
  };
}

function recomputeDerivedStats(stats: PlayerStats): PlayerStats {
  const gamesPlayed = Math.max(0, Math.floor(stats.gamesPlayed));
  const totalScore = Math.max(0, Math.floor(stats.totalScore));
  const totalAnswered = Math.max(0, Math.floor(stats.totalAnswered));
  const totalCorrectAnswers = Math.max(0, Math.floor(stats.totalCorrectAnswers));
  const safeCorrect = Math.min(totalCorrectAnswers, totalAnswered);

  return {
    ...stats,
    gamesPlayed,
    totalScore,
    totalAnswered,
    totalCorrectAnswers: safeCorrect,
    averageScore: gamesPlayed > 0 ? asPercent(totalScore / gamesPlayed) : 0,
    correctAnswerRate: totalAnswered > 0 ? asPercent(safeCorrect / totalAnswered) : 0,
    highestScore: Math.max(0, Math.floor(stats.highestScore)),
    wins: Math.max(0, Math.floor(stats.wins)),
    currentWinStreak: Math.max(0, Math.floor(stats.currentWinStreak)),
    bestWinStreak: Math.max(0, Math.floor(stats.bestWinStreak)),
    lastPlayedAt: stats.lastPlayedAt ?? null,
  };
}

function defaultProfile(displayName?: string): PlayerProfile {
  return {
    displayName: sanitizeDisplayName(displayName),
    avatar: DEFAULT_AVATAR,
    language: DEFAULT_LANGUAGE,
  };
}

export async function ensurePlayerIdentity(playerId: string, displayName?: string) {
  const existing = await identityStore.getPlayerIdentity(playerId);
  if (existing) {
    return existing;
  }

  const now = Date.now();
  const created: PlayerIdentity = {
    playerId,
    userId: null,
    kind: "guest",
    profile: defaultProfile(displayName),
    stats: createDefaultStats(),
    createdAt: now,
    updatedAt: now,
  };

  await identityStore.setPlayerIdentity(created);
  return created;
}

export async function getPlayerIdentity(playerId: string) {
  return ensurePlayerIdentity(playerId);
}

export async function updatePlayerProfile(
  playerId: string,
  patch: Partial<PlayerProfile>
): Promise<PlayerIdentity> {
  const existing = await ensurePlayerIdentity(playerId);
  const next: PlayerIdentity = {
    ...existing,
    profile: {
      displayName:
        patch.displayName === undefined
          ? existing.profile.displayName
          : sanitizeDisplayName(patch.displayName),
      avatar:
        patch.avatar === undefined
          ? existing.profile.avatar
          : sanitizeAvatar(patch.avatar),
      language:
        patch.language === undefined
          ? existing.profile.language
          : sanitizeLanguage(patch.language),
    },
    updatedAt: Date.now(),
  };

  await identityStore.setPlayerIdentity(next);
  return next;
}

export async function syncPlayerDisplayName(playerId: string, displayName: string) {
  const existing = await ensurePlayerIdentity(playerId, displayName);
  const nextName = sanitizeDisplayName(displayName);
  if (existing.profile.displayName === nextName) {
    return existing;
  }

  const next: PlayerIdentity = {
    ...existing,
    profile: {
      ...existing.profile,
      displayName: nextName,
    },
    updatedAt: Date.now(),
  };

  await identityStore.setPlayerIdentity(next);
  return next;
}

async function mergeGuestIntoCanonical(sourcePlayerId: string, targetPlayerId: string) {
  if (sourcePlayerId === targetPlayerId) return;

  const source = await identityStore.getPlayerIdentity(sourcePlayerId);
  if (!source) return;

  const target = await ensurePlayerIdentity(targetPlayerId);

  const pickSourceDisplayName =
    target.profile.displayName === DEFAULT_DISPLAY_NAME &&
    source.profile.displayName !== DEFAULT_DISPLAY_NAME;

  const sourceMatches = await identityStore.listMatches(sourcePlayerId, historyMaxEntries());
  for (const sourceMatch of sourceMatches.sort((a, b) => b.completedAt - a.completedAt)) {
    const migrated: MatchSummary = {
      ...sourceMatch,
      playerId: target.playerId,
      userId: target.userId,
    };
    await identityStore.appendMatch(targetPlayerId, migrated, historyMaxEntries());
  }

  const mergedStats: PlayerStats = recomputeDerivedStats({
    ...target.stats,
    gamesPlayed: target.stats.gamesPlayed + source.stats.gamesPlayed,
    totalScore: target.stats.totalScore + source.stats.totalScore,
    totalCorrectAnswers: target.stats.totalCorrectAnswers + source.stats.totalCorrectAnswers,
    totalAnswered: target.stats.totalAnswered + source.stats.totalAnswered,
    highestScore: Math.max(target.stats.highestScore, source.stats.highestScore),
    wins: target.stats.wins + source.stats.wins,
    currentWinStreak:
      (source.stats.lastPlayedAt ?? 0) > (target.stats.lastPlayedAt ?? 0)
        ? source.stats.currentWinStreak
        : target.stats.currentWinStreak,
    bestWinStreak: Math.max(target.stats.bestWinStreak, source.stats.bestWinStreak),
    lastPlayedAt: Math.max(target.stats.lastPlayedAt ?? 0, source.stats.lastPlayedAt ?? 0) || null,
    averageScore: target.stats.averageScore,
    correctAnswerRate: target.stats.correctAnswerRate,
  });

  const nextTarget: PlayerIdentity = {
    ...target,
    stats: mergedStats,
    profile: pickSourceDisplayName
      ? { ...target.profile, displayName: source.profile.displayName }
      : target.profile,
    updatedAt: Date.now(),
  };

  await identityStore.setPlayerIdentity(nextTarget);
}

export async function registerUserForPlayer(input: {
  playerId: string;
  email: string;
  password: string;
  displayName?: string;
}): Promise<IdentityServiceResult<{ user: UserAccount; identity: PlayerIdentity }>> {
  const email = normalizeEmail(input.email);
  if (!validateEmail(email)) {
    return {
      ok: false,
      status: 400,
      code: "INVALID_EMAIL",
      message: "Enter a valid email address.",
    };
  }

  if (!validatePassword(input.password)) {
    return {
      ok: false,
      status: 400,
      code: "WEAK_PASSWORD",
      message: "Password must be between 8 and 128 characters.",
    };
  }

  const existingUser = await identityStore.getUserByEmail(email);
  if (existingUser) {
    return {
      ok: false,
      status: 409,
      code: "EMAIL_IN_USE",
      message: "An account with this email already exists.",
    };
  }

  const identity = await ensurePlayerIdentity(input.playerId, input.displayName);
  if (identity.userId) {
    const existing = await identityStore.getUserById(identity.userId);
    if (existing) {
      return {
        ok: false,
        status: 409,
        code: "ACCOUNT_ALREADY_LINKED",
        message: "This player identity is already linked to an account.",
      };
    }
  }

  const now = Date.now();
  const passwordParts = createPasswordHash(input.password);
  const user: UserAccount = {
    id: randomUUID(),
    email,
    passwordSalt: passwordParts.salt,
    passwordHash: passwordParts.hash,
    playerId: identity.playerId,
    createdAt: now,
    updatedAt: now,
    lastLoginAt: now,
  };

  const nextIdentity: PlayerIdentity = {
    ...identity,
    userId: user.id,
    kind: "authenticated",
    profile: {
      ...identity.profile,
      displayName: input.displayName
        ? sanitizeDisplayName(input.displayName)
        : identity.profile.displayName,
    },
    updatedAt: now,
  };

  await Promise.all([identityStore.setUser(user), identityStore.setPlayerIdentity(nextIdentity)]);

  return {
    ok: true,
    value: {
      user,
      identity: nextIdentity,
    },
  };
}

export async function loginUserForPlayer(input: {
  playerId: string;
  playerToken: string;
  email: string;
  password: string;
}): Promise<IdentityServiceResult<{ user: UserAccount; identity: PlayerIdentity }>> {
  const email = normalizeEmail(input.email);
  if (!validateEmail(email)) {
    return {
      ok: false,
      status: 400,
      code: "INVALID_EMAIL",
      message: "Enter a valid email address.",
    };
  }

  const user = await identityStore.getUserByEmail(email);
  if (!user || !verifyPassword(input.password, user.passwordSalt, user.passwordHash)) {
    return {
      ok: false,
      status: 401,
      code: "INVALID_CREDENTIALS",
      message: "Invalid email or password.",
    };
  }

  if (input.playerId !== user.playerId) {
    await mergeGuestIntoCanonical(input.playerId, user.playerId);
  }

  const existingToken = await roomStore.getPlayerByToken(input.playerToken);
  await roomStore.setPlayerTokenIndex(
    input.playerToken,
    { playerId: user.playerId, code: existingToken?.code ?? null },
    TOKEN_TTL_SECONDS
  );

  const currentIdentity = await ensurePlayerIdentity(user.playerId);
  const now = Date.now();

  const nextIdentity: PlayerIdentity = {
    ...currentIdentity,
    userId: user.id,
    kind: "authenticated",
    updatedAt: now,
  };
  const nextUser: UserAccount = {
    ...user,
    updatedAt: now,
    lastLoginAt: now,
  };

  await Promise.all([identityStore.setUser(nextUser), identityStore.setPlayerIdentity(nextIdentity)]);

  return {
    ok: true,
    value: {
      user: nextUser,
      identity: nextIdentity,
    },
  };
}

export async function createIdentitySession(input: {
  userId: string;
  playerId: string;
}) {
  const ttlSeconds = sessionTtlSeconds();
  const now = Date.now();
  const session: IdentitySession = {
    id: randomUUID(),
    userId: input.userId,
    playerId: input.playerId,
    createdAt: now,
    expiresAt: now + ttlSeconds * 1000,
  };

  await identityStore.setSession(session, ttlSeconds);

  return {
    session,
    ttlSeconds,
  };
}

export async function getIdentitySession(sessionId: string): Promise<ResolvedIdentitySession | null> {
  if (!sessionId) return null;
  const session = await identityStore.getSession(sessionId);
  if (!session) return null;

  const user = await identityStore.getUserById(session.userId);
  if (!user) {
    await identityStore.deleteSession(sessionId);
    return null;
  }

  const identity = await ensurePlayerIdentity(session.playerId);
  return { session, user, identity };
}

export async function deleteIdentitySession(sessionId: string) {
  if (!sessionId) return;
  await identityStore.deleteSession(sessionId);
}

function applyMatchToStats(stats: PlayerStats, match: MatchSummary): PlayerStats {
  const updated: PlayerStats = {
    ...stats,
    gamesPlayed: stats.gamesPlayed + 1,
    totalScore: stats.totalScore + match.score,
    totalCorrectAnswers: stats.totalCorrectAnswers + match.correctCount,
    totalAnswered: stats.totalAnswered + match.answeredCount,
    highestScore: Math.max(stats.highestScore, match.score),
    wins: stats.wins + (match.winner ? 1 : 0),
    currentWinStreak: match.winner ? stats.currentWinStreak + 1 : 0,
    bestWinStreak: match.winner
      ? Math.max(stats.bestWinStreak, stats.currentWinStreak + 1)
      : stats.bestWinStreak,
    lastPlayedAt: match.completedAt,
    averageScore: stats.averageScore,
    correctAnswerRate: stats.correctAnswerRate,
  };

  return recomputeDerivedStats(updated);
}

export async function recordCompletedMatch(input: CompletedMatchInput) {
  const identity = await ensurePlayerIdentity(input.playerId);
  const match: MatchSummary = {
    ...input,
    userId: identity.userId,
  };

  const added = await identityStore.appendMatch(input.playerId, match, historyMaxEntries());
  if (!added) {
    return false;
  }

  const nextIdentity: PlayerIdentity = {
    ...identity,
    stats: applyMatchToStats(identity.stats, match),
    updatedAt: Date.now(),
  };

  await identityStore.setPlayerIdentity(nextIdentity);
  return true;
}

export async function recordCompletedMatches(matches: CompletedMatchInput[]) {
  for (const match of matches) {
    await recordCompletedMatch(match);
  }
}

export async function getPlayerProfileSummary(playerId: string) {
  const identity = await ensurePlayerIdentity(playerId);
  const user = identity.userId ? await identityStore.getUserById(identity.userId) : null;
  return {
    playerId: identity.playerId,
    kind: identity.kind,
    profile: identity.profile,
    stats: identity.stats,
    updatedAt: identity.updatedAt,
    createdAt: identity.createdAt,
    user: user ? { id: user.id, email: user.email, lastLoginAt: user.lastLoginAt } : null,
  };
}

export async function getPlayerHistory(playerId: string, limit: number) {
  const safeLimit = clampHistoryReadLimit(limit);
  const matches = await identityStore.listMatches(playerId, safeLimit);
  const summary = await getPlayerProfileSummary(playerId);
  return {
    summary,
    matches,
  };
}

export async function resetIdentityStoreForTests() {
  await identityStore.clearAll();
}
