import { createClient } from "redis";
import { opsLogger } from "../ops/logger";
import type {
  IdentitySession,
  MatchSummary,
  PlayerIdentity,
  UserAccount,
} from "./types";

type IdentityStore = {
  getPlayerIdentity: (playerId: string) => Promise<PlayerIdentity | null>;
  setPlayerIdentity: (identity: PlayerIdentity) => Promise<void>;
  getUserById: (userId: string) => Promise<UserAccount | null>;
  getUserByEmail: (email: string) => Promise<UserAccount | null>;
  setUser: (user: UserAccount) => Promise<void>;
  setSession: (session: IdentitySession, ttlSeconds: number) => Promise<void>;
  getSession: (sessionId: string) => Promise<IdentitySession | null>;
  deleteSession: (sessionId: string) => Promise<void>;
  listMatches: (playerId: string, limit: number) => Promise<MatchSummary[]>;
  appendMatch: (playerId: string, match: MatchSummary, maxEntries: number) => Promise<boolean>;
  clearAll: () => Promise<void>;
};

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function identityKey(playerId: string) {
  return `identity:player:${playerId}`;
}

function userKey(userId: string) {
  return `identity:user:${userId}`;
}

function userEmailKey(email: string) {
  return `identity:user-email:${email}`;
}

function sessionKey(sessionId: string) {
  return `identity:session:${sessionId}`;
}

function matchesListKey(playerId: string) {
  return `identity:matches:${playerId}`;
}

function matchesSetKey(playerId: string) {
  return `identity:matches-ids:${playerId}`;
}

function createMemoryIdentityStore(): IdentityStore {
  const players = new Map<string, PlayerIdentity>();
  const users = new Map<string, UserAccount>();
  const usersByEmail = new Map<string, string>();
  const sessions = new Map<string, IdentitySession>();
  const matches = new Map<string, MatchSummary[]>();
  const matchIds = new Map<string, Set<string>>();

  function getSessionInternal(sessionId: string) {
    const session = sessions.get(sessionId);
    if (!session) return null;
    if (session.expiresAt <= Date.now()) {
      sessions.delete(sessionId);
      return null;
    }
    return session;
  }

  return {
    async getPlayerIdentity(playerId) {
      const value = players.get(playerId);
      return value ? clone(value) : null;
    },
    async setPlayerIdentity(identity) {
      players.set(identity.playerId, clone(identity));
    },
    async getUserById(userId) {
      const value = users.get(userId);
      return value ? clone(value) : null;
    },
    async getUserByEmail(email) {
      const userId = usersByEmail.get(email);
      if (!userId) return null;
      const user = users.get(userId);
      return user ? clone(user) : null;
    },
    async setUser(user) {
      users.set(user.id, clone(user));
      usersByEmail.set(user.email, user.id);
    },
    async setSession(session) {
      sessions.set(session.id, clone(session));
    },
    async getSession(sessionId) {
      const session = getSessionInternal(sessionId);
      return session ? clone(session) : null;
    },
    async deleteSession(sessionId) {
      sessions.delete(sessionId);
    },
    async listMatches(playerId, limit) {
      const list = matches.get(playerId) ?? [];
      return clone(list.slice(0, Math.max(0, limit)));
    },
    async appendMatch(playerId, match, maxEntries) {
      let ids = matchIds.get(playerId);
      if (!ids) {
        ids = new Set<string>();
        matchIds.set(playerId, ids);
      }
      if (ids.has(match.id)) {
        return false;
      }

      ids.add(match.id);
      const current = matches.get(playerId) ?? [];
      const next = [clone(match), ...current].sort((a, b) => b.completedAt - a.completedAt);
      if (next.length > maxEntries) {
        const overflow = next.slice(maxEntries);
        for (const stale of overflow) {
          ids.delete(stale.id);
        }
      }
      matches.set(playerId, next.slice(0, maxEntries));
      return true;
    },
    async clearAll() {
      players.clear();
      users.clear();
      usersByEmail.clear();
      sessions.clear();
      matches.clear();
      matchIds.clear();
    },
  };
}

type RedisClient = ReturnType<typeof createClient>;

let redisClientPromise: Promise<RedisClient> | null = null;

async function getRedisClient(url: string): Promise<RedisClient> {
  if (!redisClientPromise) {
    redisClientPromise = (async () => {
      const client = createClient({ url });
      client.on("error", (err) => {
        opsLogger.error("identity_redis_error", { error: err });
      });
      await client.connect();
      return client;
    })();
  }
  return redisClientPromise;
}

function safeJsonParse<T>(raw: string | null): T | null {
  if (!raw) return null;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

function createRedisIdentityStore(url: string): IdentityStore {
  return {
    async getPlayerIdentity(playerId) {
      const client = await getRedisClient(url);
      const raw = await client.get(identityKey(playerId));
      return safeJsonParse<PlayerIdentity>(raw);
    },
    async setPlayerIdentity(identity) {
      const client = await getRedisClient(url);
      await client.set(identityKey(identity.playerId), JSON.stringify(identity));
    },
    async getUserById(userId) {
      const client = await getRedisClient(url);
      const raw = await client.get(userKey(userId));
      return safeJsonParse<UserAccount>(raw);
    },
    async getUserByEmail(email) {
      const client = await getRedisClient(url);
      const userId = await client.get(userEmailKey(email));
      if (!userId) return null;
      const raw = await client.get(userKey(userId));
      return safeJsonParse<UserAccount>(raw);
    },
    async setUser(user) {
      const client = await getRedisClient(url);
      await Promise.all([
        client.set(userKey(user.id), JSON.stringify(user)),
        client.set(userEmailKey(user.email), user.id),
      ]);
    },
    async setSession(session, ttlSeconds) {
      const client = await getRedisClient(url);
      await client.set(sessionKey(session.id), JSON.stringify(session), { EX: ttlSeconds });
    },
    async getSession(sessionId) {
      const client = await getRedisClient(url);
      const raw = await client.get(sessionKey(sessionId));
      const session = safeJsonParse<IdentitySession>(raw);
      if (!session) return null;
      if (session.expiresAt <= Date.now()) {
        await client.del(sessionKey(sessionId));
        return null;
      }
      return session;
    },
    async deleteSession(sessionId) {
      const client = await getRedisClient(url);
      await client.del(sessionKey(sessionId));
    },
    async listMatches(playerId, limit) {
      if (limit <= 0) return [];
      const client = await getRedisClient(url);
      const rawMatches = await client.lRange(matchesListKey(playerId), 0, Math.max(0, limit - 1));
      const matches: MatchSummary[] = [];
      for (const raw of rawMatches) {
        const parsed = safeJsonParse<MatchSummary>(raw);
        if (parsed) matches.push(parsed);
      }
      return matches;
    },
    async appendMatch(playerId, match, maxEntries) {
      const client = await getRedisClient(url);
      const wasAdded = await client.sAdd(matchesSetKey(playerId), match.id);
      if (!wasAdded) {
        return false;
      }

      await client.lPush(matchesListKey(playerId), JSON.stringify(match));
      await client.lTrim(matchesListKey(playerId), 0, Math.max(0, maxEntries - 1));

      const currentIds = await client.sMembers(matchesSetKey(playerId));
      if (currentIds.length > maxEntries) {
        const kept = await client.lRange(matchesListKey(playerId), 0, Math.max(0, maxEntries - 1));
        const keptIds = new Set<string>();
        for (const raw of kept) {
          const parsed = safeJsonParse<MatchSummary>(raw);
          if (parsed) keptIds.add(parsed.id);
        }
        const staleIds = currentIds.filter((id) => !keptIds.has(id));
        if (staleIds.length > 0) {
          await client.sRem(matchesSetKey(playerId), staleIds);
        }
      }

      return true;
    },
    async clearAll() {
      const client = await getRedisClient(url);
      const keys = await client.keys("identity:*");
      if (keys.length > 0) {
        await client.del(keys);
      }
    },
  };
}

let store: IdentityStore | null = null;

function initIdentityStore() {
  if (store) return store;
  const redisUrl = process.env.REDIS_URL;
  if (redisUrl) {
    store = createRedisIdentityStore(redisUrl);
    return store;
  }

  if (process.env.NODE_ENV !== "development") {
    throw new Error("[identity] REDIS_URL is required when NODE_ENV is not development.");
  }

  store = createMemoryIdentityStore();
  return store;
}

export const identityStore = initIdentityStore();
