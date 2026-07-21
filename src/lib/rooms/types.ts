export type RoomCode = string;

export type ScoringMode = "none" | "flat" | "speed";
export type PlayerRole = "player" | "spectator";
export type LateJoinPolicy = "spectator" | "next_question" | "blocked";
export type RoomPrivacy = "public" | "private" | "invite_only";
export type TeamId = "A" | "B" | "C" | "D";

export type PendingJoinRequest = {
  playerId: string;
  nickname: string;
  avatar: string;
  requestedAt: number;
};

export type TeamStanding = {
  teamId: TeamId;
  teamName: string;
  score: number;
  memberIds: string[];
};

export type RoomPlayer = {
  id: string;
  nickname: string;
  avatar: string;
  role: PlayerRole;
  teamId: TeamId | null;
  isHost: boolean;
  connected: boolean;
  lastSeen: number;
  joinedAt: number;
};

export type GamePhase =
  | "lobby"
  | "countdown"
  | "question"
  | "locked"
  | "reveal"
  | "leaderboard"
  | "finished";

export type GameQuestionOption = {
  id: string;
  text: string;
};

export type GameQuestion = {
  id: string;
  prompt: string;
  options: GameQuestionOption[];
  image?: string | null;
};

export type GameState = {
  phase: GamePhase;
  phaseChangeId: number;
  selectedTopicId: string | null;
  selectedQuestionCount: number;
  /** @deprecated Kept for active-room and client compatibility during the topic-pool rollout. */
  selectedQuizId: string | null;
  quizId: string | null;
  currentQuestionIndex: number;
  questionCount: number;
  question: GameQuestion | null;
  correctOptionId: string | null;
  answeredBy: string[];
  scores: Record<string, number>;
  lastPoints: Record<string, number>;
  phaseEndsAt: number | null;
  paused: boolean;
  pauseRemainingMs: number | null;
  questionDurationSec: number;
  revealDurationSec: number;
  leaderboardDurationSec: number;
  countdownDurationSec: number;
  lockDurationSec: number;
  scoringMode: ScoringMode;
  minPlayersToStart: number;
  lateJoinPolicy: LateJoinPolicy;
  waitingForNextQuestionBy: string[];
  roomPrivacy: RoomPrivacy;
  inviteCode: string | null;
  hostApprovalRequired: boolean;
  pendingJoinRequests: PendingJoinRequest[];
  teamModeEnabled: boolean;
  teamCount: number;
  teamStandings: TeamStanding[];
  rematchVotes: string[];
  rematchVotesRequired: number;
};

export type RoomState = {
  code: RoomCode;
  hostId: string;
  players: RoomPlayer[];
  capacity: number;
  createdAt: number;
  game: GameState;
};

export type RoomErrorCode =
  | "INVALID_CODE"
  | "ROOM_NOT_FOUND"
  | "ROOM_FULL"
  | "NICKNAME_REQUIRED"
  | "ALREADY_IN_ROOM"
  | "QUESTION_CLOSED"
  | "NOT_AUTHENTICATED"
  | "TOO_EARLY"
  | "RATE_LIMITED"
  | "TEMPORARY_LOCKED"
  | "INVITE_REQUIRED"
  | "JOIN_APPROVAL_PENDING"
  | "LATE_JOIN_BLOCKED"
  | "FORBIDDEN"
  | "SERVER_ERROR";

export type RoomError = {
  code: RoomErrorCode;
  message: string;
  details?: string;
  retryAfterMs?: number;
};

export type RoomAck =
  | { ok: true; room: RoomState }
  | { ok: false; error: RoomError };

export type AuthHello = {
  playerToken: string;
  nickname?: string;
  code?: RoomCode;
};

export type AuthAck = {
  playerId: string | null;
  playerToken: string;
  code?: RoomCode;
  isHost: boolean;
};
