import { createClient } from "redis";
import { opsLogger } from "../../ops/logger";
import type { PersistedRoom } from "../serialize";
import { safeJsonParse } from "../serialize";
import { LOCK_RETRY_COUNT, ROOM_TTL_SECONDS, TOKEN_TTL_SECONDS } from "../config";
import type { RoomStore, TokenIndex, StoreInfo, UpdateResult } from "./types";

const LOCK_TTL_MS = 2000;
const ROOM_INDEX_KEY = "roomIndex";

type RedisClient = ReturnType<typeof createClient>;

function roomKey(code: string) {
  return `room:${code}`;
}

function tokenKey(token: string) {
  return `token:${token}`;
}

function lockKey(code: string) {
  return `lock:room:${code}`;
}

function schedulerLeaseKey(code: string) {
  return `lease:room:${code}`;
}

function phaseBroadcastKey(code: string, phaseChangeId: number) {
  return `phase:emit:${code}:${phaseChangeId}`;
}

function sleep(ms: number) {
  return new Promise<void>((resolve) => setTimeout(resolve, ms));
}

async function acquireLock(client: RedisClient, code: string): Promise<string | null> {
  const key = lockKey(code);
  const value = `${Date.now()}_${Math.random().toString(36).slice(2)}`;
  for (let i = 0; i < LOCK_RETRY_COUNT; i += 1) {
    const ok = await client.set(key, value, { NX: true, PX: LOCK_TTL_MS });
    if (ok) return value;
    const jitter = 50 + Math.floor(Math.random() * 100);
    await sleep(jitter);
  }
  return null;
}

async function releaseLock(client: RedisClient, code: string, value: string): Promise<void> {
  const key = lockKey(code);
  const script = `
    if redis.call("get", KEYS[1]) == ARGV[1] then
      return redis.call("del", KEYS[1])
    else
      return 0
    end
  `;
  try {
    await client.eval(script, { keys: [key], arguments: [value] });
  } catch {
    // best-effort
  }
}

let clientPromise: Promise<RedisClient> | null = null;

async function getClient(url: string): Promise<RedisClient> {
  if (!clientPromise) {
    clientPromise = (async () => {
      const client = createClient({ url });
      client.on("error", (err) => {
        opsLogger.error("room_store_redis_error", { error: err });
      });
      await client.connect();
      return client;
    })();
  }
  return clientPromise;
}

export function createRedisStore(url: string): RoomStore {
  return {
    async getRoom(code) {
      const client = await getClient(url);
      const raw = await client.get(roomKey(code));
      return safeJsonParse<PersistedRoom | null>(raw, null);
    },
    async setRoom(code, room, ttlSeconds) {
      const client = await getClient(url);
      const ttl = ttlSeconds ?? ROOM_TTL_SECONDS;
      const key = roomKey(code);
      const raw = JSON.stringify(room);
      if (ttl > 0) {
        await client.set(key, raw, { EX: ttl });
      } else {
        await client.set(key, raw);
      }
      await client.sAdd(ROOM_INDEX_KEY, code);
    },
    async updateRoom<T>(
      code: string,
      updater: (room: PersistedRoom | null) => UpdateResult<T>,
      ttlSeconds?: number
    ): Promise<T> {
      const client = await getClient(url);
      const lock = await acquireLock(client, code);
      if (!lock) {
        throw new Error("LOCK_TIMEOUT");
      }
      try {
        const raw = await client.get(roomKey(code));
        const current = safeJsonParse<PersistedRoom | null>(raw, null);
        const result = updater(current);
        if (result.room !== undefined) {
          if (result.room === null) {
            await client.del(roomKey(code));
            await client.sRem(ROOM_INDEX_KEY, code);
          } else {
            const ttl = ttlSeconds ?? ROOM_TTL_SECONDS;
            const rawRoom = JSON.stringify(result.room);
            if (ttl > 0) {
              await client.set(roomKey(code), rawRoom, { EX: ttl });
            } else {
              await client.set(roomKey(code), rawRoom);
            }
            await client.sAdd(ROOM_INDEX_KEY, code);
          }
        } else if (!current) {
          await client.sRem(ROOM_INDEX_KEY, code);
        }
        return result.value;
      } finally {
        await releaseLock(client, code, lock);
      }
    },
    async deleteRoom(code) {
      const client = await getClient(url);
      await client.del(roomKey(code));
      await client.sRem(ROOM_INDEX_KEY, code);
    },
    async listRoomCodes() {
      const client = await getClient(url);
      return client.sMembers(ROOM_INDEX_KEY);
    },
    async listRooms() {
      const client = await getClient(url);
      const codes = await client.sMembers(ROOM_INDEX_KEY);
      if (codes.length === 0) return [];
      const keys = codes.map((code) => roomKey(code));
      const rawRooms = await client.mGet(keys);
      const rooms: PersistedRoom[] = [];
      const staleCodes: string[] = [];
      rawRooms.forEach((raw, idx) => {
        const parsed = safeJsonParse<PersistedRoom | null>(raw, null);
        if (parsed) {
          rooms.push(parsed);
        } else {
          staleCodes.push(codes[idx]);
        }
      });
      if (staleCodes.length > 0) {
        await client.sRem(ROOM_INDEX_KEY, staleCodes);
      }
      return rooms;
    },
    async acquireRoomSchedulerLease(code, ownerId, ttlMs) {
      const client = await getClient(url);
      const key = schedulerLeaseKey(code);
      const setResult = await client.set(key, ownerId, { NX: true, PX: ttlMs });
      if (setResult) return true;

      const script = `
        if redis.call("get", KEYS[1]) == ARGV[1] then
          redis.call("pexpire", KEYS[1], ARGV[2])
          return 1
        else
          return 0
        end
      `;

      try {
        const result = await client.eval(script, {
          keys: [key],
          arguments: [ownerId, String(ttlMs)],
        });
        return Number(result) === 1;
      } catch {
        return false;
      }
    },
    async releaseRoomSchedulerLease(code, ownerId) {
      const client = await getClient(url);
      const key = schedulerLeaseKey(code);
      const script = `
        if redis.call("get", KEYS[1]) == ARGV[1] then
          return redis.call("del", KEYS[1])
        else
          return 0
        end
      `;
      try {
        await client.eval(script, { keys: [key], arguments: [ownerId] });
      } catch {
        // best-effort
      }
    },
    async claimPhaseBroadcast(code, phaseChangeId, ttlSeconds = 300) {
      const client = await getClient(url);
      const key = phaseBroadcastKey(code, phaseChangeId);
      try {
        const claimed = await client.set(key, "1", { NX: true, EX: ttlSeconds });
        return Boolean(claimed);
      } catch {
        return false;
      }
    },
    async setPlayerTokenIndex(token, data, ttlSeconds) {
      const client = await getClient(url);
      const ttl = ttlSeconds ?? TOKEN_TTL_SECONDS;
      const raw = JSON.stringify(data);
      if (ttl > 0) {
        await client.set(tokenKey(token), raw, { EX: ttl });
      } else {
        await client.set(tokenKey(token), raw);
      }
    },
    async getPlayerByToken(token) {
      const client = await getClient(url);
      const raw = await client.get(tokenKey(token));
      return safeJsonParse<TokenIndex | null>(raw, null);
    },
    async getInfo(): Promise<StoreInfo> {
      const client = await getClient(url);
      return { kind: "redis", redisConnected: client.isOpen };
    },
  } satisfies RoomStore;
}
