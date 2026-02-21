import { createClient } from "redis";
import { opsLogger } from "../ops/logger";

type CounterValue = {
  count: number;
  expiresAt: number;
};

type LockValue = {
  value: string;
  expiresAt: number;
};

type RedisClient = ReturnType<typeof createClient>;

export type RateLimitRule = {
  namespace: string;
  key: string;
  limit: number;
  windowMs: number;
};

export type RateLimitResult = {
  namespace: string;
  key: string;
  limit: number;
  windowMs: number;
  count: number;
  remaining: number;
  retryAfterMs: number;
  allowed: boolean;
};

export type RateLimitDecision = {
  allowed: boolean;
  retryAfterMs: number;
  results: RateLimitResult[];
};

const KEY_PREFIX = "mq:security";

const memoryCounters = new Map<string, CounterValue>();
const memoryLocks = new Map<string, LockValue>();

let redisClientPromise: Promise<RedisClient> | null = null;
let redisDisabled = false;

const COUNTER_SCRIPT = `
  local current = redis.call("INCR", KEYS[1])
  if current == 1 then
    redis.call("PEXPIRE", KEYS[1], ARGV[1])
  end
  local ttl = redis.call("PTTL", KEYS[1])
  return { current, ttl }
`;

function normalizeSegment(value: string) {
  return value.trim().replace(/\s+/g, "_");
}

function counterKey(namespace: string, key: string) {
  return `${KEY_PREFIX}:counter:${normalizeSegment(namespace)}:${normalizeSegment(key)}`;
}

function lockKey(namespace: string, key: string) {
  return `${KEY_PREFIX}:lock:${normalizeSegment(namespace)}:${normalizeSegment(key)}`;
}

function clearExpiredMemory(now: number) {
  for (const [key, value] of memoryCounters.entries()) {
    if (value.expiresAt <= now) {
      memoryCounters.delete(key);
    }
  }
  for (const [key, value] of memoryLocks.entries()) {
    if (value.expiresAt <= now) {
      memoryLocks.delete(key);
    }
  }
}

async function getRedisClient(): Promise<RedisClient | null> {
  if (redisDisabled) return null;
  const redisUrl = process.env.REDIS_URL?.trim();
  if (!redisUrl) return null;

  if (!redisClientPromise) {
    redisClientPromise = (async () => {
      const client = createClient({ url: redisUrl });
      client.on("error", (err) => {
        opsLogger.error("security_redis_error", { error: err });
      });
      await client.connect();
      return client;
    })();
  }

  try {
    return await redisClientPromise;
  } catch (error) {
    redisDisabled = true;
    opsLogger.error("security_redis_connect_failed", { error });
    return null;
  }
}

function parseRedisCounterResult(result: unknown): { count: number; retryAfterMs: number } {
  if (!Array.isArray(result) || result.length < 2) {
    return { count: 1, retryAfterMs: 0 };
  }

  const count = Number(result[0]);
  const ttlMs = Number(result[1]);
  return {
    count: Number.isFinite(count) ? count : 1,
    retryAfterMs: Number.isFinite(ttlMs) && ttlMs > 0 ? ttlMs : 0,
  };
}

async function incrementCounterWithRedis(
  client: RedisClient,
  namespace: string,
  key: string,
  windowMs: number
) {
  const raw = await client.eval(COUNTER_SCRIPT, {
    keys: [counterKey(namespace, key)],
    arguments: [String(windowMs)],
  });
  return parseRedisCounterResult(raw);
}

async function incrementCounterWithMemory(namespace: string, key: string, windowMs: number) {
  const now = Date.now();
  clearExpiredMemory(now);
  const mapKey = counterKey(namespace, key);
  const current = memoryCounters.get(mapKey);

  if (!current || current.expiresAt <= now) {
    memoryCounters.set(mapKey, { count: 1, expiresAt: now + windowMs });
    return { count: 1, retryAfterMs: windowMs };
  }

  current.count += 1;
  return { count: current.count, retryAfterMs: Math.max(0, current.expiresAt - now) };
}

export async function incrementCounter(namespace: string, key: string, windowMs: number) {
  const client = await getRedisClient();
  if (client) {
    try {
      return await incrementCounterWithRedis(client, namespace, key, windowMs);
    } catch (error) {
      opsLogger.error("security_counter_redis_failed", { namespace, key, error });
    }
  }
  return incrementCounterWithMemory(namespace, key, windowMs);
}

async function getLockWithRedis(client: RedisClient, namespace: string, key: string) {
  const redisKey = lockKey(namespace, key);
  const value = await client.get(redisKey);
  if (!value) return null;
  const ttlMs = await client.pTTL(redisKey);
  if (!Number.isFinite(ttlMs) || ttlMs <= 0) return null;
  return { value, retryAfterMs: ttlMs };
}

function getLockWithMemory(namespace: string, key: string) {
  const now = Date.now();
  clearExpiredMemory(now);
  const current = memoryLocks.get(lockKey(namespace, key));
  if (!current || current.expiresAt <= now) return null;
  return { value: current.value, retryAfterMs: Math.max(0, current.expiresAt - now) };
}

export async function getTemporaryLock(namespace: string, key: string) {
  const client = await getRedisClient();
  if (client) {
    try {
      return await getLockWithRedis(client, namespace, key);
    } catch (error) {
      opsLogger.error("security_lock_read_redis_failed", { namespace, key, error });
    }
  }
  return getLockWithMemory(namespace, key);
}

async function setLockWithRedis(
  client: RedisClient,
  namespace: string,
  key: string,
  value: string,
  ttlMs: number
) {
  await client.set(lockKey(namespace, key), value, { PX: ttlMs });
}

function setLockWithMemory(namespace: string, key: string, value: string, ttlMs: number) {
  memoryLocks.set(lockKey(namespace, key), { value, expiresAt: Date.now() + ttlMs });
}

export async function setTemporaryLock(
  namespace: string,
  key: string,
  value: string,
  ttlMs: number
) {
  const client = await getRedisClient();
  if (client) {
    try {
      await setLockWithRedis(client, namespace, key, value, ttlMs);
      return;
    } catch (error) {
      opsLogger.error("security_lock_write_redis_failed", { namespace, key, error });
    }
  }
  setLockWithMemory(namespace, key, value, ttlMs);
}

export async function evaluateRateLimits(rules: RateLimitRule[]): Promise<RateLimitDecision> {
  const checks = await Promise.all(
    rules.map(async (rule): Promise<RateLimitResult> => {
      const result = await incrementCounter(rule.namespace, rule.key, rule.windowMs);
      const allowed = result.count <= rule.limit;
      return {
        namespace: rule.namespace,
        key: rule.key,
        limit: rule.limit,
        windowMs: rule.windowMs,
        count: result.count,
        remaining: Math.max(0, rule.limit - result.count),
        retryAfterMs: allowed ? 0 : result.retryAfterMs,
        allowed,
      };
    })
  );

  const blocked = checks.filter((entry) => !entry.allowed);
  if (blocked.length === 0) {
    return { allowed: true, retryAfterMs: 0, results: checks };
  }

  return {
    allowed: false,
    retryAfterMs: blocked.reduce((max, entry) => Math.max(max, entry.retryAfterMs), 0),
    results: checks,
  };
}

export async function resetDistributedControlsForTests() {
  memoryCounters.clear();
  memoryLocks.clear();
}
