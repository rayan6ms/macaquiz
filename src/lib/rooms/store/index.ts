import { createMemoryStore } from "./memoryStore";
import { createRedisStore } from "./redisStore";
import type { RoomStore } from "./types";

let store: RoomStore | null = null;

function initStore() {
  if (store) return store;
  const redisUrl = process.env.REDIS_URL;
  if (redisUrl) {
    store = createRedisStore(redisUrl);
    return store;
  }

  if (process.env.NODE_ENV !== "development") {
    throw new Error("[rooms] REDIS_URL is required when NODE_ENV is not development.");
  }

  console.warn("[rooms] REDIS_URL not set. Using in-memory store in development.");
  store = createMemoryStore();
  return store;
}

export function getRoomStore() {
  return initStore();
}

export const roomStore = initStore();

export type { RoomStore } from "./types";
