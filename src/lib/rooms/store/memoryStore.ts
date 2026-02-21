import type { PersistedRoom } from "../serialize";
import type { RoomStore, TokenIndex, UpdateResult, StoreInfo } from "./types";
import { ROOM_TTL_SECONDS, TOKEN_TTL_SECONDS } from "../config";

export function createMemoryStore(): RoomStore {
  const rooms = new Map<string, { room: PersistedRoom; expiresAt: number | null }>();
  const tokens = new Map<string, { data: TokenIndex; expiresAt: number | null }>();
  const roomIndex = new Set<string>();
  const schedulerLeases = new Map<string, { ownerId: string; expiresAt: number }>();
  const phaseBroadcastClaims = new Map<string, number>();

  function isExpired(expiresAt: number | null) {
    return expiresAt !== null && Date.now() > expiresAt;
  }

  function getRoomInternal(code: string) {
    const entry = rooms.get(code);
    if (!entry) return null;
    if (isExpired(entry.expiresAt)) {
      rooms.delete(code);
      roomIndex.delete(code);
      return null;
    }
    return entry.room;
  }

  function setRoomInternal(code: string, room: PersistedRoom, ttlSeconds?: number) {
    const ttl = ttlSeconds ?? ROOM_TTL_SECONDS;
    const expiresAt = ttl > 0 ? Date.now() + ttl * 1000 : null;
    rooms.set(code, { room, expiresAt });
    roomIndex.add(code);
  }

  function deleteRoomInternal(code: string) {
    rooms.delete(code);
    roomIndex.delete(code);
  }

  function getTokenInternal(token: string) {
    const entry = tokens.get(token);
    if (!entry) return null;
    if (isExpired(entry.expiresAt)) {
      tokens.delete(token);
      return null;
    }
    return entry.data;
  }

  function setTokenInternal(token: string, data: TokenIndex, ttlSeconds?: number) {
    const ttl = ttlSeconds ?? TOKEN_TTL_SECONDS;
    const expiresAt = ttl > 0 ? Date.now() + ttl * 1000 : null;
    tokens.set(token, { data, expiresAt });
  }

  function leaseKey(code: string) {
    return `scheduler:${code}`;
  }

  function phaseBroadcastKey(code: string, phaseChangeId: number) {
    return `phase:${code}:${phaseChangeId}`;
  }

  function clearExpiredClaims(now: number) {
    for (const [key, expiresAt] of phaseBroadcastClaims.entries()) {
      if (expiresAt <= now) {
        phaseBroadcastClaims.delete(key);
      }
    }
  }

  return {
    async getRoom(code) {
      return getRoomInternal(code);
    },
    async setRoom(code, room, ttlSeconds) {
      setRoomInternal(code, room, ttlSeconds);
    },
    async updateRoom<T>(code: string, updater: (room: PersistedRoom | null) => UpdateResult<T>, ttlSeconds?: number) {
      const current = getRoomInternal(code);
      const result = updater(current);
      if (result.room !== undefined) {
        if (result.room === null) {
          deleteRoomInternal(code);
        } else {
          setRoomInternal(code, result.room, ttlSeconds);
        }
      }
      return result.value;
    },
    async deleteRoom(code) {
      deleteRoomInternal(code);
    },
    async listRooms() {
      const roomsList: PersistedRoom[] = [];
      for (const code of Array.from(roomIndex.values())) {
        const room = getRoomInternal(code);
        if (room) roomsList.push(room);
      }
      return roomsList;
    },
    async listRoomCodes() {
      const codes: string[] = [];
      for (const code of Array.from(roomIndex.values())) {
        if (getRoomInternal(code)) codes.push(code);
      }
      return codes;
    },
    async acquireRoomSchedulerLease(code, ownerId, ttlMs) {
      const now = Date.now();
      const key = leaseKey(code);
      const current = schedulerLeases.get(key);
      if (!current || current.expiresAt <= now || current.ownerId === ownerId) {
        schedulerLeases.set(key, { ownerId, expiresAt: now + ttlMs });
        return true;
      }
      return false;
    },
    async releaseRoomSchedulerLease(code, ownerId) {
      const key = leaseKey(code);
      const current = schedulerLeases.get(key);
      if (current?.ownerId === ownerId) {
        schedulerLeases.delete(key);
      }
    },
    async claimPhaseBroadcast(code, phaseChangeId, ttlSeconds = 300) {
      const now = Date.now();
      clearExpiredClaims(now);
      const key = phaseBroadcastKey(code, phaseChangeId);
      const expiresAt = phaseBroadcastClaims.get(key) ?? 0;
      if (expiresAt > now) {
        return false;
      }
      phaseBroadcastClaims.set(key, now + ttlSeconds * 1000);
      return true;
    },
    async setPlayerTokenIndex(token, data, ttlSeconds) {
      setTokenInternal(token, data, ttlSeconds);
    },
    async getPlayerByToken(token) {
      return getTokenInternal(token);
    },
    async getInfo(): Promise<StoreInfo> {
      return { kind: "memory", redisConnected: false };
    },
  } satisfies RoomStore;
}
