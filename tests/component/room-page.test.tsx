// @vitest-environment jsdom

import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { RoomState } from "../../src/lib/realtime/events";
import { mockNextNavigation } from "../helpers/nextNavigation";
import { renderWithProviders } from "../helpers/render";
import { createGameState, createRoomPlayer, createRoomState, createTeamStanding } from "../factories/room";

const roomHarness = vi.hoisted(() => ({
  current: null as unknown,
  getStoredNickname: vi.fn(() => ""),
  setStoredNickname: vi.fn(),
  describeRecoveredRoomState: vi.fn(
    () => null as { key: string; vars?: Record<string, unknown> } | null
  ),
  buildRoom: null as unknown,
  buildHook: null as unknown,
  buildActions: null as unknown,
  reset: null as unknown,
}));

const originalSiteUrl = process.env.NEXT_PUBLIC_SITE_URL;

type RoomHookOverrides = {
  room?: RoomState | null;
  bootstrapped?: boolean;
  playerId?: string | null;
  snapshotVersion?: number;
  yourAnswer?: string | null;
  answerResult?: {
    correctKey: string | null;
    yourChoice: string | null;
    pointsEarned: number;
    isCorrect: boolean;
  } | null;
  leaderboard?: {
    topN: Array<{ playerId: string; nickname: string; score: number }>;
    full: Array<{ playerId: string; nickname: string; score: number }>;
    you: { rank: number; score: number } | null;
    teamTopN: Array<{ teamId: string; teamName: string; score: number }>;
    yourTeam: { teamId: string; teamName: string; rank: number; score: number } | null;
  } | null;
  roomError?: string | null;
  roomErrorCode?: string;
  gameError?: string | null;
  timeRemainingMs?: number;
  connectionStatus?: "connected" | "reconnecting" | "disconnected";
  me?: ReturnType<typeof createRoomPlayer> | null;
  isHost?: boolean;
  actions?: Partial<Omit<ReturnType<typeof buildActions>, "joinRoom">> & {
    joinRoom?: (...args: never[]) => Promise<unknown>;
  };
};

function buildRoom(overrides?: Partial<RoomState>): RoomState {
  const host = createRoomPlayer({ id: "host-1", nickname: "Host", isHost: true });
  const player = createRoomPlayer({ id: "player-1", nickname: "Player One" });
  return createRoomState({
    code: "ABCD",
    hostId: host.id,
    players: [host, player],
    capacity: 12,
    game: createGameState({
      phase: "lobby",
      phaseChangeId: 1,
      selectedQuizId: null,
      scores: {
        [host.id]: 120,
        [player.id]: 90,
      },
    }),
    ...overrides,
  });
}

function buildActions(room: RoomState | null) {
  return {
    joinRoom: vi.fn(async () => ({ ok: true, room: room ?? buildRoom() })),
    leaveRoom: vi.fn(async () => undefined),
    updateNickname: vi.fn(async () => ({ ok: true, room: room ?? buildRoom() })),
    kickPlayer: vi.fn(async () => ({ ok: true, room: room ?? buildRoom() })),
    banPlayer: vi.fn(async () => ({ ok: true, room: room ?? buildRoom() })),
    reviewJoinRequest: vi.fn(async () => ({ ok: true, room: room ?? buildRoom() })),
    assignTeam: vi.fn(async () => ({ ok: true, room: room ?? buildRoom() })),
    selectQuiz: vi.fn(async () => ({ ok: true, room: room ?? buildRoom() })),
    selectTopic: vi.fn(async () => ({ ok: true, room: room ?? buildRoom() })),
    updateSettings: vi.fn(async () => ({ ok: true, room: room ?? buildRoom() })),
    startGame: vi.fn(async () => ({ ok: true, room: room ?? buildRoom() })),
    submitAnswer: vi.fn(async () => ({ ok: true, room: room ?? buildRoom() })),
    clearAnswer: vi.fn(async () => ({ ok: true, room: room ?? buildRoom() })),
    nextPhase: vi.fn(async () => ({ ok: true, room: room ?? buildRoom() })),
    pauseGame: vi.fn(async () => ({ ok: true, room: room ?? buildRoom() })),
    resumeGame: vi.fn(async () => ({ ok: true, room: room ?? buildRoom() })),
    endGame: vi.fn(async () => ({ ok: true, room: room ?? buildRoom() })),
    restartGame: vi.fn(async () => ({ ok: true, room: room ?? buildRoom() })),
    quickResetGame: vi.fn(async () => ({ ok: true, room: room ?? buildRoom() })),
    voteRematch: vi.fn(async () => ({ ok: true, room: room ?? buildRoom() })),
    reconnect: vi.fn(async () => undefined),
  };
}

function buildHook(overrides?: RoomHookOverrides) {
  const room = overrides?.room === undefined ? buildRoom() : overrides.room;
  const playerId = overrides?.playerId ?? "player-1";
  const me =
    overrides?.me === undefined
      ? room?.players.find((player) => player.id === playerId) ?? null
      : overrides.me;

  const actions = {
    ...buildActions(room),
    ...overrides?.actions,
  };

  return {
    state: {
      room,
      playerId,
      timeRemainingMs: overrides?.timeRemainingMs ?? 0,
      snapshotVersion: overrides?.snapshotVersion ?? 1,
      yourAnswer: overrides?.yourAnswer ?? null,
      answerResult: overrides?.answerResult ?? null,
      leaderboard: overrides?.leaderboard ?? null,
      roomError: overrides?.roomError ?? null,
      roomErrorCode: overrides?.roomErrorCode,
      gameError: overrides?.gameError ?? null,
    },
    me,
    isHost: overrides?.isHost ?? Boolean(room?.hostId && room.hostId === playerId),
    connectionStatus: overrides?.connectionStatus ?? "connected",
    bootstrapped: overrides?.bootstrapped ?? true,
    actions,
  };
}

function resetHarness() {
  roomHarness.current = buildHook();
  roomHarness.getStoredNickname.mockReset();
  roomHarness.getStoredNickname.mockReturnValue("");
  roomHarness.setStoredNickname.mockClear();
  roomHarness.describeRecoveredRoomState.mockReset();
  roomHarness.describeRecoveredRoomState.mockReturnValue(null);
}

roomHarness.buildRoom = buildRoom;
roomHarness.buildHook = buildHook;
roomHarness.buildActions = buildActions;
roomHarness.reset = resetHarness;
roomHarness.current = buildHook();

vi.mock("../../src/lib/socket/useRoomSocket", () => ({
  useRoomSocket: () => roomHarness.current,
}));

vi.mock("../../src/lib/socket/client", () => ({
  getStoredNickname: roomHarness.getStoredNickname,
  setStoredNickname: roomHarness.setStoredNickname,
}));

vi.mock("../../src/lib/rooms/recovery", () => ({
  describeRecoveredRoomState: roomHarness.describeRecoveredRoomState,
}));

vi.mock("../../src/components/QuizPicker", () => ({
  default: () => null,
}));

vi.mock("qrcode.react", () => ({
  QRCodeSVG: ({ value }: { value: string }) => (
    <div data-testid="room-qr" data-value={value}>
      QR code
    </div>
  ),
}));

vi.mock("next/image", () => ({
  // eslint-disable-next-line @next/next/no-img-element
  default: ({ alt = "", ...props }: { alt?: string; src?: string }) => <img alt={alt} {...props} />,
}));

vi.mock("../../src/lib/a11y/useDialogFocusTrap", () => ({
  useDialogFocusTrap: () => ({ current: null }),
}));

async function renderRoomPage() {
  const { default: RoomPage } = await import("../../src/app/room/[code]/page");
  return renderWithProviders(<RoomPage />);
}

describe("RoomPage", () => {
  beforeEach(() => {
    (roomHarness.reset as () => void)();
    mockNextNavigation({ params: { code: "abcd" } });
  });

  afterEach(() => {
    if (originalSiteUrl === undefined) {
      delete process.env.NEXT_PUBLIC_SITE_URL;
    } else {
      process.env.NEXT_PUBLIC_SITE_URL = originalSiteUrl;
    }
  });

  it("uses a browser-openable absolute join URL for QR and copy-link actions", async () => {
    const user = userEvent.setup();
    const writeText = vi.fn(async () => undefined);

    process.env.NEXT_PUBLIC_SITE_URL = "https://join.example.com/app";
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText },
    });

    await renderRoomPage();

    expect(screen.getByTestId("room-qr")).toHaveAttribute(
      "data-value",
      "https://join.example.com/room/ABCD"
    );

    await user.click(screen.getByRole("button", { name: "Copy link" }));

    await waitFor(() => {
      expect(writeText).toHaveBeenCalledWith("https://join.example.com/room/ABCD");
    });
  });

  it("auto-joins with the stored nickname when the player has auth but is not yet in the room", async () => {
    const room = (roomHarness.buildRoom as typeof buildRoom)({
      players: [createRoomPlayer({ id: "host-1", nickname: "Host", isHost: true })],
    });
    const joinRoom = vi.fn(async () => ({ ok: true, room }));

    roomHarness.getStoredNickname.mockReturnValue("Saved Player");
    roomHarness.current = (roomHarness.buildHook as typeof buildHook)({
      room,
      playerId: "player-1",
      me: null,
      isHost: false,
      actions: { joinRoom },
    });

    await renderRoomPage();

    await waitFor(() => {
      expect(joinRoom).toHaveBeenCalledWith("Saved Player");
    });
  });

  it("validates the join overlay and passes spectator + invite options through to joinRoom", async () => {
    const user = userEvent.setup();
    const room = (roomHarness.buildRoom as typeof buildRoom)({
      players: [createRoomPlayer({ id: "host-1", nickname: "Host", isHost: true })],
      game: createGameState({
        phase: "lobby",
        phaseChangeId: 1,
        roomPrivacy: "invite_only",
        hostApprovalRequired: true,
      }),
    });
    const joinRoom = vi.fn(async () => ({ ok: true, room }));

    roomHarness.current = (roomHarness.buildHook as typeof buildHook)({
      room,
      playerId: "player-1",
      me: null,
      isHost: false,
      actions: { joinRoom },
    });

    await renderRoomPage();

    expect(screen.getByText("Join room")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Join" }));
    await waitFor(() => {
      expect(screen.getAllByText("Enter a nickname to join.")).toHaveLength(2);
    });

    await user.type(screen.getByPlaceholderText("Nickname"), "Casey");
    await user.click(screen.getByRole("button", { name: "Join" }));
    await waitFor(() => {
      expect(screen.getAllByText("Enter the invite code shared by the host.")).toHaveLength(2);
    });

    await user.click(screen.getByLabelText("Join as spectator"));
    await user.type(screen.getByPlaceholderText("Invite code"), "inv123");
    await user.click(screen.getByRole("button", { name: "Join" }));

    await waitFor(() => {
      expect(joinRoom).toHaveBeenCalledWith("Casey", {
        asSpectator: true,
        inviteCode: "INV123",
      });
    });
    expect(screen.getByText("Host approval is required before you can join this room.")).toBeInTheDocument();
  });

  it("shows the join overlay for direct links before any room snapshot is loaded", async () => {
    const user = userEvent.setup();
    const joinRoom = vi.fn(async () => ({ ok: true, room: buildRoom() }));

    roomHarness.current = (roomHarness.buildHook as typeof buildHook)({
      room: null,
      bootstrapped: true,
      playerId: null,
      me: null,
      isHost: false,
      actions: { joinRoom },
    });

    await renderRoomPage();

    expect(screen.getAllByText("Join room")).toHaveLength(2);
    expect(screen.queryByText("Connecting...")).not.toBeInTheDocument();

    await user.type(screen.getByPlaceholderText("Nickname"), "Casey");
    await user.click(screen.getByRole("button", { name: "Join" }));

    await waitFor(() => {
      expect(joinRoom).toHaveBeenCalledWith("Casey", {
        asSpectator: false,
        inviteCode: undefined,
      });
    });
  });

  it("keeps the connecting view visible while an existing session is still restoring", async () => {
    roomHarness.current = (roomHarness.buildHook as typeof buildHook)({
      room: null,
      bootstrapped: false,
      playerId: null,
      me: null,
      isHost: false,
    });

    await renderRoomPage();

    expect(screen.getByText("Connecting...")).toBeInTheDocument();
    expect(screen.queryByText("Join room")).not.toBeInTheDocument();
  });

  it("does not show the join overlay while an authenticated cached user is auto-joining", async () => {
    const joinRoom = vi.fn(() => new Promise(() => undefined));
    roomHarness.getStoredNickname.mockReturnValue("Saved Player");
    roomHarness.current = (roomHarness.buildHook as typeof buildHook)({
      room: null,
      bootstrapped: true,
      playerId: "player-1",
      me: null,
      isHost: false,
      actions: { joinRoom },
    });

    await renderRoomPage();

    expect(joinRoom).toHaveBeenCalledWith("Saved Player");
    expect(screen.getByText("Connecting...")).toBeInTheDocument();
    expect(screen.queryByText("Join room")).not.toBeInTheDocument();
  });

  it("reveals the invite code field after an invite-required join failure without a snapshot", async () => {
    const user = userEvent.setup();
    const joinRoom = vi.fn(async () => ({
      ok: false as const,
      error: { code: "INVITE_REQUIRED" as const, message: "Enter the invite code shared by the host." },
    }));

    roomHarness.current = (roomHarness.buildHook as typeof buildHook)({
      room: null,
      playerId: "player-1",
      me: null,
      isHost: false,
      actions: { joinRoom },
    });

    await renderRoomPage();

    expect(screen.queryByPlaceholderText("Invite code")).not.toBeInTheDocument();

    await user.type(screen.getByPlaceholderText("Nickname"), "Casey");
    await user.click(screen.getByRole("button", { name: "Join" }));

    await waitFor(() => {
      expect(screen.getByPlaceholderText("Invite code")).toBeInTheDocument();
    });
  });

  it("shows kick and ban controls for the host and wires the ban action", async () => {
    const user = userEvent.setup();
    const banPlayer = vi.fn(async () => ({ ok: true, room: buildRoom() }));

    roomHarness.current = (roomHarness.buildHook as typeof buildHook)({
      playerId: "host-1",
      isHost: true,
      actions: { banPlayer },
    });

    await renderRoomPage();

    expect(screen.getByRole("button", { name: "Kick" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Ban" })).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Ban" }));

    expect(banPlayer).toHaveBeenCalledWith("player-1");
  });

  it("shows a host-change notice when host ownership moves to the current player", async () => {
    const baseRoom = (roomHarness.buildRoom as typeof buildRoom)();
    const { rerender } = await renderRoomPage();

    const { default: RoomPage } = await import("../../src/app/room/[code]/page");

    roomHarness.current = (roomHarness.buildHook as typeof buildHook)({
      room: (roomHarness.buildRoom as typeof buildRoom)({
        hostId: "player-1",
        players: [
          createRoomPlayer({ id: "host-1", nickname: "Host", isHost: false }),
          createRoomPlayer({ id: "player-1", nickname: "Player One", isHost: true }),
        ],
      }),
      playerId: "player-1",
      me: createRoomPlayer({ id: "player-1", nickname: "Player One", isHost: true }),
      isHost: true,
      snapshotVersion: 2,
    });

    rerender(<RoomPage />);

    await waitFor(() => {
      expect(screen.getAllByText("You are now the host.").length).toBeGreaterThan(0);
    });

    expect(baseRoom.hostId).toBe("host-1");
  });

  it("renders reconnect and recovery notices using describeRecoveredRoomState", async () => {
    const room = (roomHarness.buildRoom as typeof buildRoom)();
    roomHarness.describeRecoveredRoomState.mockReturnValue({
      key: "room.notice.recoveredAnswerSaved",
      vars: { seconds: 9 },
    });

    const { rerender } = await renderRoomPage();
    const { default: RoomPage } = await import("../../src/app/room/[code]/page");

    roomHarness.current = (roomHarness.buildHook as typeof buildHook)({
      room,
      playerId: "player-1",
      connectionStatus: "reconnecting",
      snapshotVersion: 1,
      timeRemainingMs: 9000,
    });
    rerender(<RoomPage />);

    expect(await screen.findByText("Reconnecting to the room...")).toBeInTheDocument();

    roomHarness.current = (roomHarness.buildHook as typeof buildHook)({
      room,
      playerId: "player-1",
      connectionStatus: "connected",
      snapshotVersion: 2,
      timeRemainingMs: 9000,
    });
    rerender(<RoomPage />);

    await waitFor(() => {
      expect(
        screen.getAllByText(
          "Connection restored. Your answer is saved with 9 seconds left in the round."
        ).length
      ).toBeGreaterThan(0);
    });
    expect(roomHarness.describeRecoveredRoomState).toHaveBeenCalledWith({
      room,
      playerId: "player-1",
      timeRemainingMs: 9000,
    });
  });

  it("submits and clears answers through the room actions", async () => {
    const user = userEvent.setup();
    const room = (roomHarness.buildRoom as typeof buildRoom)({
      game: createGameState({
        phase: "question",
        phaseChangeId: 2,
        currentQuestionIndex: 0,
        questionCount: 1,
        answeredBy: [],
        question: {
          id: "q1",
          prompt: "Which macaw is blue?",
          options: [
            { id: "A", text: "Hyacinth" },
            { id: "B", text: "Scarlet" },
          ],
        },
      }),
    });
    const submitAnswer = vi.fn(async () => ({ ok: true, room }));
    const clearAnswer = vi.fn(async () => ({ ok: true, room }));

    roomHarness.current = (roomHarness.buildHook as typeof buildHook)({
      room,
      playerId: "player-1",
      actions: { submitAnswer, clearAnswer },
    });

    const { rerender } = await renderRoomPage();
    const { default: RoomPage } = await import("../../src/app/room/[code]/page");

    await user.click(screen.getByRole("radio", { name: /A Hyacinth/i }));

    await waitFor(() => {
      expect(submitAnswer).toHaveBeenCalledWith(0, "A");
    });
    expect(screen.getByText("Answer saved. You can still change it.")).toBeInTheDocument();

    roomHarness.current = (roomHarness.buildHook as typeof buildHook)({
      room: (roomHarness.buildRoom as typeof buildRoom)({
        ...room,
        game: createGameState({
          ...room.game,
          answeredBy: ["player-1"],
          question: room.game.question,
        }),
      }),
      playerId: "player-1",
      yourAnswer: "A",
      actions: { submitAnswer, clearAnswer },
    });
    rerender(<RoomPage />);

    await user.click(screen.getByRole("button", { name: "Clear answer" }));

    await waitFor(() => {
      expect(clearAnswer).toHaveBeenCalledWith(0);
    });
  });

  it("clears the local submitting state when the question locks before a clear request resolves", async () => {
    const user = userEvent.setup();
    let resolveClear: ((value: { ok: false; error: { code: string; message: string } }) => void) | null =
      null;
    const answeredRoom = (roomHarness.buildRoom as typeof buildRoom)({
      game: createGameState({
        phase: "question",
        phaseChangeId: 2,
        currentQuestionIndex: 0,
        questionCount: 1,
        answeredBy: ["player-1"],
        question: {
          id: "q1",
          prompt: "Which macaw is blue?",
          options: [
            { id: "A", text: "Hyacinth" },
            { id: "B", text: "Scarlet" },
          ],
        },
      }),
    });
    const clearAnswer = vi.fn(
      () =>
        new Promise<{ ok: false; error: { code: string; message: string } }>((resolve) => {
          resolveClear = resolve;
        })
    );

    roomHarness.current = (roomHarness.buildHook as typeof buildHook)({
      room: answeredRoom,
      playerId: "player-1",
      yourAnswer: "A",
      actions: {
        clearAnswer: clearAnswer as unknown as ReturnType<typeof buildActions>["clearAnswer"],
      },
    });

    const { rerender } = await renderRoomPage();
    const { default: RoomPage } = await import("../../src/app/room/[code]/page");

    await user.click(screen.getByRole("button", { name: "Clear answer" }));

    expect(await screen.findByText("Submitting your answer...")).toBeInTheDocument();

    roomHarness.current = (roomHarness.buildHook as typeof buildHook)({
      room: (roomHarness.buildRoom as typeof buildRoom)({
        ...answeredRoom,
        game: createGameState({
          ...answeredRoom.game,
          phase: "locked",
          phaseChangeId: 3,
          answeredBy: ["player-1"],
          question: answeredRoom.game.question,
        }),
      }),
      playerId: "player-1",
      yourAnswer: "A",
      actions: {
        clearAnswer: clearAnswer as unknown as ReturnType<typeof buildActions>["clearAnswer"],
      },
    });
    rerender(<RoomPage />);

    await waitFor(() => {
      expect(screen.queryByText("Submitting your answer...")).not.toBeInTheDocument();
    });

    await act(async () => {
      resolveClear?.({
        ok: false,
        error: { code: "QUESTION_CLOSED", message: "Question is closed." },
      });
    });

    expect(screen.queryByText("Question is closed.")).not.toBeInTheDocument();
  });

  it("tracks dirty settings and saves the normalized draft through updateSettings", async () => {
    const user = userEvent.setup();
    const room = (roomHarness.buildRoom as typeof buildRoom)();
    const savedRoom = (roomHarness.buildRoom as typeof buildRoom)({
      game: createGameState({
        ...room.game,
        questionDurationSec: 25,
      }),
    });
    const updateSettings = vi.fn(async () => ({ ok: true, room: savedRoom }));

    roomHarness.current = (roomHarness.buildHook as typeof buildHook)({
      room,
      playerId: "host-1",
      me: createRoomPlayer({ id: "host-1", nickname: "Host", isHost: true }),
      isHost: true,
      actions: { updateSettings },
    });

    await renderRoomPage();

    fireEvent.change(screen.getAllByRole("slider")[0], {
      target: { value: "25" },
    });

    expect(screen.getByText("Unsaved changes")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Apply changes" }));

    await waitFor(() => {
      expect(updateSettings).toHaveBeenCalledWith(
        expect.objectContaining({
          questionDurationSec: 25,
        })
      );
    });
    expect(await screen.findByText("Saved")).toBeInTheDocument();
  });

  it("renders leaderboard rows, your rank, and team standings", async () => {
    const room = (roomHarness.buildRoom as typeof buildRoom)({
      game: createGameState({
        phase: "leaderboard",
        phaseChangeId: 3,
        teamModeEnabled: true,
        teamStandings: [
          createTeamStanding({ teamId: "A", teamName: "Team A", score: 200 }),
          createTeamStanding({ teamId: "B", teamName: "Team B", score: 150 }),
        ],
      }),
    });

    roomHarness.current = (roomHarness.buildHook as typeof buildHook)({
      room,
      playerId: "player-1",
      leaderboard: {
        topN: [
          { playerId: "host-1", nickname: "Host", score: 120 },
          { playerId: "player-1", nickname: "Player One", score: 90 },
        ],
        full: [
          { playerId: "host-1", nickname: "Host", score: 120 },
          { playerId: "player-1", nickname: "Player One", score: 90 },
        ],
        you: { rank: 2, score: 90 },
        teamTopN: [
          { teamId: "A", teamName: "Team A", score: 200 },
          { teamId: "B", teamName: "Team B", score: 150 },
        ],
        yourTeam: { teamId: "B", teamName: "Team B", rank: 2, score: 150 },
      },
    });

    await renderRoomPage();

    expect(screen.getByRole("heading", { level: 2, name: "Leaderboard" })).toBeInTheDocument();
    expect(screen.getByText("Host")).toBeInTheDocument();
    expect(screen.getByText("Player One")).toBeInTheDocument();
    expect(screen.getByText("Your rank: #2 - 90 points")).toBeInTheDocument();
    expect(screen.getByText("Team #1: Team A - 200 pts")).toBeInTheDocument();
    expect(screen.getByText("Team #2: Team B - 150 pts")).toBeInTheDocument();
  });

  it("uses the emitted leaderboard snapshot during reveal", async () => {
    const room = (roomHarness.buildRoom as typeof buildRoom)({
      game: createGameState({
        phase: "reveal",
        phaseChangeId: 4,
        correctOptionId: "A",
        question: {
          id: "q1",
          prompt: "Which macaw is blue?",
          options: [
            { id: "A", text: "Hyacinth" },
            { id: "B", text: "Scarlet" },
          ],
        },
        scores: {
          "host-1": 120,
          "player-1": 90,
        },
      }),
    });

    roomHarness.current = (roomHarness.buildHook as typeof buildHook)({
      room,
      playerId: "player-1",
      answerResult: {
        correctKey: "A",
        yourChoice: "A",
        pointsEarned: 50,
        isCorrect: true,
      },
      leaderboard: {
        topN: [
          { playerId: "player-1", nickname: "Player One", score: 140 },
          { playerId: "host-1", nickname: "Host", score: 120 },
        ],
        full: [
          { playerId: "player-1", nickname: "Player One", score: 140 },
          { playerId: "host-1", nickname: "Host", score: 120 },
        ],
        you: { rank: 1, score: 140 },
        teamTopN: [],
        yourTeam: null,
      },
    });

    await renderRoomPage();

    expect(screen.getByRole("heading", { level: 2, name: "Reveal" })).toBeInTheDocument();
    expect(screen.getByText("Your rank: #1 - 140 points")).toBeInTheDocument();
    expect(screen.getByText("140")).toBeInTheDocument();
  });

  it("renders room-not-found and game error states", async () => {
    roomHarness.current = (roomHarness.buildHook as typeof buildHook)({
      room: null,
      playerId: "player-1",
      roomErrorCode: "ROOM_NOT_FOUND",
      roomError: "This room no longer exists.",
    });

    const { rerender } = await renderRoomPage();
    const { default: RoomPage } = await import("../../src/app/room/[code]/page");

    expect(await screen.findByText(/We couldn't find room/)).toBeInTheDocument();
    expect(screen.getByText("ABCD")).toBeInTheDocument();

    roomHarness.current = (roomHarness.buildHook as typeof buildHook)({
      room: (roomHarness.buildRoom as typeof buildRoom)({
        game: createGameState({
          phase: "question",
          phaseChangeId: 2,
          currentQuestionIndex: 0,
          questionCount: 1,
          question: {
            id: "q1",
            prompt: "Which macaw is blue?",
            options: [
              { id: "A", text: "Hyacinth" },
              { id: "B", text: "Scarlet" },
            ],
          },
        }),
      }),
      playerId: "player-1",
      gameError: "Game error.",
    });
    rerender(<RoomPage />);

    expect(await screen.findByText("Game error.")).toBeInTheDocument();
  });
});
