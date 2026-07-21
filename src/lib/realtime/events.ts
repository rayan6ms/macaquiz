import type {
  AuthAck,
  AuthHello,
  LateJoinPolicy,
  RoomAck,
  RoomCode,
  RoomError,
  RoomPrivacy,
  RoomState,
  ScoringMode,
  TeamId,
} from "../rooms/types";

export type {
  AuthAck,
  AuthHello,
  LateJoinPolicy,
  RoomAck,
  RoomCode,
  RoomError,
  RoomPrivacy,
  RoomState,
  ScoringMode,
  TeamId,
} from "../rooms/types";

export type ClientToServerEvents = {
  "auth:hello": (payload: AuthHello, ack?: (res: AuthAck) => void) => void;

  "room:create": (
    payload: { nickname: string; asSpectator?: boolean; requestId?: string },
    ack?: (res: RoomAck) => void
  ) => void;
  "room:join": (
    payload: {
      code: RoomCode;
      nickname: string;
      inviteCode?: string;
      asSpectator?: boolean;
    },
    ack?: (res: RoomAck) => void
  ) => void;
  "room:reviewJoinRequest": (
    payload: { code: RoomCode; playerId: string; approve: boolean },
    ack?: (res: RoomAck) => void
  ) => void;
  "room:leave": (payload: { code: RoomCode }, ack?: (res: { ok: true }) => void) => void;
  "room:kick": (
    payload: { code: RoomCode; playerId: string },
    ack?: (res: RoomAck) => void
  ) => void;
  "room:ban": (
    payload: { code: RoomCode; playerId: string },
    ack?: (res: RoomAck) => void
  ) => void;
  "room:ping": (payload: Record<string, never>) => void;

  "player:updateNickname": (
    payload: { code: RoomCode; nickname: string },
    ack?: (res: RoomAck) => void
  ) => void;

  "quiz:select": (
    payload: { code: RoomCode; quizId: string },
    ack?: (res: RoomAck) => void
  ) => void;
  "topic:select": (
    payload: { code: RoomCode; topicId: string; questionCount: number },
    ack?: (res: RoomAck) => void
  ) => void;
  "game:updateSettings": (
    payload: {
      code: RoomCode;
      questionDurationSec: number;
      revealDurationSec: number;
      scoringMode: ScoringMode;
      minPlayersToStart: number;
      lateJoinPolicy: LateJoinPolicy;
      roomPrivacy: RoomPrivacy;
      hostApprovalRequired: boolean;
      inviteCode?: string;
      teamModeEnabled: boolean;
      teamCount: number;
    },
    ack?: (res: RoomAck) => void
  ) => void;
  "team:assign": (
    payload: { code: RoomCode; playerId: string; teamId: TeamId | null },
    ack?: (res: RoomAck) => void
  ) => void;
  "game:start": (payload: { code: RoomCode }, ack?: (res: RoomAck) => void) => void;
  "game:pause": (payload: { code: RoomCode }, ack?: (res: RoomAck) => void) => void;
  "game:resume": (payload: { code: RoomCode }, ack?: (res: RoomAck) => void) => void;
  "game:next": (payload: { code: RoomCode }, ack?: (res: RoomAck) => void) => void;
  "game:end": (payload: { code: RoomCode }, ack?: (res: RoomAck) => void) => void;
  "game:quickReset": (payload: { code: RoomCode }, ack?: (res: RoomAck) => void) => void;
  "game:restart": (payload: { code: RoomCode }, ack?: (res: RoomAck) => void) => void;
  "game:rematchVote": (
    payload: { code: RoomCode; vote: boolean },
    ack?: (res: RoomAck) => void
  ) => void;
  "answer:submit": (
    payload: { code: RoomCode; questionIndex: number; optionKey: string },
    ack?: (res: RoomAck) => void
  ) => void;
  "answer:clear": (
    payload: { code: RoomCode; questionIndex: number },
    ack?: (res: RoomAck) => void
  ) => void;
};

export type ServerToClientEvents = {
  "auth:ack": (payload: AuthAck) => void;
  "room:created": (payload: { code: RoomCode }) => void;
  "room:joined": (payload: { code: RoomCode }) => void;
  "room:snapshot": (payload: {
    room: RoomState;
    timeRemainingMs: number;
    yourAnswer?: { optionKey: string | null; submitted: boolean };
  }) => void;
  "room:players": (payload: { players: RoomState["players"] }) => void;
  "room:error": (payload: RoomError) => void;
  "room:pong": (payload: Record<string, never>) => void;

  "game:error": (payload: RoomError) => void;
  "quiz:selected": (payload: { quiz: { id: string; title: string; questionCount: number } }) => void;
  "topic:selected": (payload: {
    topic: { id: string; title: string; questionCount: number; poolSize: number };
  }) => void;
  "game:phase": (payload: {
    phase: RoomState["game"]["phase"];
    questionIndex: number;
    endsAtMs: number | null;
    durationMs: number | null;
    paused: boolean;
  }) => void;
  "game:tick": (payload: { timeRemainingMs: number }) => void;
  "answer:accepted": (payload: { questionIndex: number }) => void;
  "answer:result": (payload: {
    correctKey: string | null;
    yourChoice: string | null;
    pointsEarned: number;
    isCorrect: boolean;
  }) => void;
  "leaderboard:update": (payload: {
    topN: Array<{ playerId: string; nickname: string; avatar: string; score: number }>;
    you: { rank: number; score: number } | null;
    teamTopN?: Array<{ teamId: TeamId; teamName: string; score: number }>;
    yourTeam?: { teamId: TeamId; teamName: string; rank: number; score: number } | null;
    full?: Array<{ playerId: string; nickname: string; avatar: string; score: number }>;
  }) => void;
  "game:finished": (payload: {
    podium: Array<{ playerId: string; nickname: string; score: number }>;
    teamPodium?: Array<{ teamId: TeamId; teamName: string; score: number }>;
    stats: { totalQuestions: number; playersCount: number };
  }) => void;
};
