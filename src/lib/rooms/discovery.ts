import type { QuizSummary } from "../quizzes/types";
import { getTopicMetadata } from "../quizzes/topics";
import type { GamePhase, LateJoinPolicy, RoomState } from "./types";

export type PublicRoomStatus = "waiting" | "in_game" | "finished";

export type PublicRoomSnapshot = {
  code: string;
  name: string;
  hostName: string;
  hostConnected: boolean;
  phase: GamePhase;
  status: PublicRoomStatus;
  playerCount: number;
  connectedPlayerCount: number;
  spectatorCount: number;
  capacity: number;
  questionDurationSec: number;
  revealDurationSec: number;
  lateJoinPolicy: LateJoinPolicy;
  hostApprovalRequired: boolean;
  createdAt: number;
  currentQuestionIndex: number;
  questionCount: number;
  quiz:
    | {
        id: string;
        title: string;
        topic: string | null;
        questionCount: number;
      }
    | null;
};

export type PublicRoomsResponse = {
  rooms: PublicRoomSnapshot[];
  snapshotTakenAt: number;
};

function titleCaseWord(word: string) {
  if (!word) return word;
  return word.charAt(0).toUpperCase() + word.slice(1);
}

export function humanizeTopicLabel(value: string | null | undefined) {
  if (!value) return null;
  return value
    .split(/[-_\s]+/)
    .filter(Boolean)
    .map((word) => titleCaseWord(word))
    .join(" ");
}

export function formatPublicRoomName(hostName: string) {
  const safeHost = hostName.trim() || "Host";
  return /s$/i.test(safeHost) ? `${safeHost}' room` : `${safeHost}'s room`;
}

export function getPublicRoomStatus(phase: GamePhase): PublicRoomStatus {
  if (phase === "lobby") return "waiting";
  if (phase === "finished") return "finished";
  return "in_game";
}

function deriveQuizTopic(
  quizId: string | null,
  quizSummariesById?: Map<string, QuizSummary>
) {
  if (!quizId) return null;

  const summary = quizSummariesById?.get(quizId);
  if (summary?.group) {
    return humanizeTopicLabel(summary.group);
  }

  if (quizId.includes("-quiz-")) {
    return humanizeTopicLabel(quizId.split("-quiz-")[0]);
  }

  return null;
}

export function buildPublicRoomSnapshot(
  room: RoomState,
  quizSummariesById?: Map<string, QuizSummary>
): PublicRoomSnapshot {
  const host = room.players.find((player) => player.id === room.hostId);
  const playerCount = room.players.filter((player) => player.role === "player").length;
  const connectedPlayerCount = room.players.filter(
    (player) => player.role === "player" && player.connected
  ).length;
  const spectatorCount = room.players.filter((player) => player.role === "spectator").length;
  const selectedTopicId = room.game.selectedTopicId;
  const quizId = room.game.quizId ?? room.game.selectedQuizId ?? null;
  const quizSummary = quizId ? quizSummariesById?.get(quizId) : undefined;
  const selectedTopic = selectedTopicId ? getTopicMetadata(selectedTopicId) : null;

  return {
    code: room.code,
    name: formatPublicRoomName(host?.nickname ?? "Host"),
    hostName: host?.nickname ?? "Host",
    hostConnected: host?.connected ?? false,
    phase: room.game.phase,
    status: getPublicRoomStatus(room.game.phase),
    playerCount,
    connectedPlayerCount,
    spectatorCount,
    capacity: room.capacity,
    questionDurationSec: room.game.questionDurationSec,
    revealDurationSec: room.game.revealDurationSec,
    lateJoinPolicy: room.game.lateJoinPolicy,
    hostApprovalRequired: room.game.hostApprovalRequired,
    createdAt: room.createdAt,
    currentQuestionIndex: room.game.currentQuestionIndex,
    questionCount: room.game.questionCount,
    quiz: selectedTopicId || quizId
      ? {
          id: selectedTopicId ?? quizId!,
          title:
            selectedTopic?.title ?? quizSummary?.title ?? humanizeTopicLabel(quizId) ?? quizId!,
          topic: selectedTopic?.title ?? deriveQuizTopic(quizId, quizSummariesById),
          questionCount:
            room.game.questionCount || room.game.selectedQuestionCount,
        }
      : null,
  };
}
