import type { PersistedRoom } from "../serialize";

export type TokenIndex = {
  playerId: string;
  code: string | null;
};

export type StoreInfo = {
  kind: "memory" | "redis";
  redisConnected: boolean;
};

export type UpdateResult<T> = {
  value: T;
  room?: PersistedRoom | null;
};

export type RoomStore = {
  getRoom: (code: string) => Promise<PersistedRoom | null>;
  setRoom: (code: string, room: PersistedRoom, ttlSeconds?: number) => Promise<void>;
  updateRoom: <T>(
    code: string,
    updater: (room: PersistedRoom | null) => UpdateResult<T>,
    ttlSeconds?: number
  ) => Promise<T>;
  deleteRoom: (code: string) => Promise<void>;
  listRooms: () => Promise<PersistedRoom[]>;
  listRoomCodes: () => Promise<string[]>;
  acquireRoomSchedulerLease: (code: string, ownerId: string, ttlMs: number) => Promise<boolean>;
  releaseRoomSchedulerLease: (code: string, ownerId: string) => Promise<void>;
  claimPhaseBroadcast: (code: string, phaseChangeId: number, ttlSeconds?: number) => Promise<boolean>;
  setPlayerTokenIndex: (token: string, data: TokenIndex, ttlSeconds?: number) => Promise<void>;
  getPlayerByToken: (token: string) => Promise<TokenIndex | null>;
  getInfo: () => Promise<StoreInfo>;
};
