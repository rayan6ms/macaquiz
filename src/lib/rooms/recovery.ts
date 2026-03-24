import type { RoomState } from "./types";

export type RecoveryNotice = {
  key: string;
  vars?: Record<string, string | number>;
};

export function describeRecoveredRoomState(input: {
  room: RoomState | null;
  playerId: string | null;
  timeRemainingMs: number;
}): RecoveryNotice | null {
  const { room, playerId, timeRemainingMs } = input;
  if (!room || !playerId) return null;

  const me = room.players.find((player) => player.id === playerId);
  if (!me) return null;

  if (room.game.waitingForNextQuestionBy.includes(playerId)) {
    return { key: "room.notice.recoveredWaitingNextQuestion" };
  }

  if (me.role === "spectator") {
    return { key: "room.notice.recoveredSpectator" };
  }

  const seconds = Math.max(1, Math.ceil(timeRemainingMs / 1000));
  const answered = room.game.answeredBy.includes(playerId);

  if (room.game.phase === "countdown") {
    return {
      key: "room.notice.recoveredCountdown",
      vars: { seconds },
    };
  }

  if (room.game.phase === "question") {
    return answered
      ? {
          key: "room.notice.recoveredAnswerSaved",
          vars: { seconds },
        }
      : {
          key: "room.notice.recoveredAnswerWindow",
          vars: { seconds },
        };
  }

  return { key: "room.notice.recovered" };
}
