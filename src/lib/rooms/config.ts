export const ROOM_TTL_SECONDS = Number.parseInt(process.env.ROOM_TTL_SECONDS ?? "1800", 10);
export const TOKEN_TTL_SECONDS = Number.parseInt(process.env.TOKEN_TTL_SECONDS ?? "7200", 10);
export const LOCK_RETRY_COUNT = Number.parseInt(process.env.LOCK_RETRY_COUNT ?? "5", 10);

export const ROOM_CAPACITY = 20;
export const ROOM_CODE_LENGTH = 6;
export const ROOM_CHARS = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";

export const DEFAULT_QUESTION_DURATION_SEC = 20;
export const DEFAULT_REVEAL_DURATION_SEC = 5;
export const DEFAULT_LEADERBOARD_DURATION_SEC = 6;
export const DEFAULT_COUNTDOWN_DURATION_SEC = 3;
export const DEFAULT_LOCK_DURATION_SEC = 6;
export const ALL_ANSWERED_GRACE_MS = Number.parseInt(
  process.env.ALL_ANSWERED_GRACE_MS ?? "6000",
  10
);
export const DEFAULT_SCORING_MODE = "speed" as const;
export const DEFAULT_MIN_PLAYERS_TO_START = 2;
export const DEFAULT_LATE_JOIN_POLICY = "next_question" as const;
export const DEFAULT_ROOM_PRIVACY = "public" as const;
export const DEFAULT_HOST_APPROVAL_REQUIRED = false;
export const DEFAULT_TEAM_MODE_ENABLED = false;
export const DEFAULT_TEAM_COUNT = 2;

export const DISCONNECT_GRACE_MS = 2 * 60 * 1000;
export const EMPTY_ROOM_TTL_MS = 10 * 60 * 1000;
