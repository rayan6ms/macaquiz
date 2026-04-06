import { NextResponse } from "next/server";
import { listQuizSummaries } from "../../../../lib/quizzes";
import { buildPublicRoomSnapshot, type PublicRoomsResponse } from "../../../../lib/rooms/discovery";
import { getRoomState } from "../../../../lib/rooms/engine";
import { roomStore } from "../../../../lib/rooms/store";
import type { QuizSummary } from "../../../../lib/quizzes/types";

const STATUS_ORDER = {
  waiting: 0,
  in_game: 1,
  finished: 2,
} as const;

export async function GET() {
  const snapshotTakenAt = Date.now();
  const roomCodes = await roomStore.listRoomCodes();

  const roomResults = await Promise.allSettled(roomCodes.map((code) => getRoomState(code)));
  const quizSummaries = await listQuizSummaries({ includeUnpublished: true }).catch(
    () => [] as QuizSummary[]
  );
  const quizSummariesById = new Map(quizSummaries.map((summary) => [summary.id, summary]));

  const rooms = roomResults
    .flatMap((result) => (result.status === "fulfilled" && result.value ? [result.value] : []))
    .filter((room) => room.game.roomPrivacy === "public")
    .filter((room) => room.players.some((player) => player.connected))
    .map((room) => buildPublicRoomSnapshot(room, quizSummariesById))
    .sort((a, b) => {
      return (
        STATUS_ORDER[a.status] - STATUS_ORDER[b.status] ||
        b.connectedPlayerCount - a.connectedPlayerCount ||
        b.playerCount - a.playerCount ||
        b.createdAt - a.createdAt
      );
    });

  const response: PublicRoomsResponse = {
    rooms,
    snapshotTakenAt,
  };

  return NextResponse.json(response, {
    headers: {
      "Cache-Control": "no-store",
    },
  });
}
