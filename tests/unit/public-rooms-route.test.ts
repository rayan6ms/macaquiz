import { afterEach, describe, expect, it, vi } from "vitest";
import { createGameState, createRoomPlayer, createRoomState } from "../factories/room";

const roomStoreMock = {
  listRoomCodes: vi.fn(),
};

const getRoomStateMock = vi.fn();
const listQuizSummariesMock = vi.fn();

vi.mock("../../src/lib/rooms/store", () => ({
  roomStore: roomStoreMock,
}));

vi.mock("../../src/lib/rooms/engine", () => ({
  getRoomState: getRoomStateMock,
}));

vi.mock("../../src/lib/quizzes", () => ({
  listQuizSummaries: listQuizSummariesMock,
}));

describe("/api/rooms/public", () => {
  afterEach(() => {
    vi.clearAllMocks();
  });

  it("returns only connected public rooms with sanitized quiz details", async () => {
    roomStoreMock.listRoomCodes.mockResolvedValue(["PUB1", "PRIV1", "EMPTY1"]);
    listQuizSummariesMock.mockResolvedValue([
      {
        id: "history-quiz-1",
        title: "World History",
        questionCount: 10,
        hasImages: false,
        group: "history",
      },
    ]);

    const publicHost = createRoomPlayer({
      id: "host-1",
      nickname: "Alex",
      isHost: true,
      connected: true,
    });
    const publicRoom = createRoomState({
      code: "PUB1",
      hostId: publicHost.id,
      players: [publicHost, createRoomPlayer({ id: "player-2", nickname: "Casey" })],
      game: createGameState({
        roomPrivacy: "public",
        phase: "lobby",
        selectedQuizId: "history-quiz-1",
        quizId: "history-quiz-1",
        questionCount: 10,
        questionDurationSec: 20,
      }),
    });

    const privateHost = createRoomPlayer({
      id: "host-2",
      nickname: "Morgan",
      isHost: true,
      connected: true,
    });
    const privateRoom = createRoomState({
      code: "PRIV1",
      hostId: privateHost.id,
      players: [privateHost],
      game: createGameState({
        roomPrivacy: "private",
      }),
    });

    const disconnectedHost = createRoomPlayer({
      id: "host-3",
      nickname: "Taylor",
      isHost: true,
      connected: false,
    });
    const emptyRoom = createRoomState({
      code: "EMPTY1",
      hostId: disconnectedHost.id,
      players: [disconnectedHost],
      game: createGameState({
        roomPrivacy: "public",
      }),
    });

    getRoomStateMock.mockImplementation(async (code: string) => {
      if (code === "PUB1") return publicRoom;
      if (code === "PRIV1") return privateRoom;
      if (code === "EMPTY1") return emptyRoom;
      return null;
    });

    const route = await import("../../src/app/api/rooms/public/route");
    const response = await route.GET();
    const payload = (await response.json()) as {
      rooms: Array<{
        code: string;
        name: string;
        hostName: string;
        quiz: { title: string; topic: string | null } | null;
      }>;
    };

    expect(roomStoreMock.listRoomCodes).toHaveBeenCalled();
    expect(getRoomStateMock).toHaveBeenCalledTimes(3);
    expect(payload.rooms).toHaveLength(1);
    expect(payload.rooms[0]).toMatchObject({
      code: "PUB1",
      name: "Alex's room",
      hostName: "Alex",
      quiz: {
        title: "World History",
        topic: "History",
      },
    });
    expect(response.headers.get("Cache-Control")).toBe("no-store");
  });
});
