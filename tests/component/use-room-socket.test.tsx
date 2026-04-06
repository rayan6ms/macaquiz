// @vitest-environment jsdom

import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { RoomAck, RoomError, RoomState } from "../../src/lib/realtime/events";
import { createGameState, createRoomPlayer, createRoomState } from "../factories/room";

const state = vi.hoisted(() => {
  type Listener = (payload: unknown) => void;
  const listeners = new Map<string, Set<Listener>>();
  const socket = {
    emit: vi.fn(),
  };

  const connectSocket = vi.fn(async () => socket);
  const requestAuth = vi.fn(async () => ({
    playerId: "player-1",
    playerToken: "token-1",
    code: "ABCD",
    isHost: false,
  }));
  const getSocket = vi.fn(() => socket);
  const getStoredRoomCode = vi.fn(() => "");
  const getStoredNickname = vi.fn(() => "Saved Nick");
  const peekStoredToken = vi.fn(() => "token-1");
  const setStoredNickname = vi.fn();
  const setStoredRoomCode = vi.fn();

  function subscribe(event: string, handler: Listener) {
    const current = listeners.get(event) ?? new Set<Listener>();
    current.add(handler);
    listeners.set(event, current);
    return () => current.delete(handler);
  }

  const subscribeMock = vi.fn(subscribe);
  const subscribeConnectionStatus = vi.fn((onChange: (status: string) => void) => {
    onChange("disconnected");
    return () => undefined;
  });

  return {
    listeners,
    socket,
    connectSocket,
    requestAuth,
    getSocket,
    getStoredRoomCode,
    getStoredNickname,
    peekStoredToken,
    setStoredNickname,
    setStoredRoomCode,
    subscribeMock,
    subscribeConnectionStatus,
    emitSubscribed(event: string, payload: unknown) {
      for (const handler of Array.from(listeners.get(event) ?? [])) {
        handler(payload);
      }
    },
    reset() {
      listeners.clear();
      socket.emit.mockReset();
      connectSocket.mockClear();
      requestAuth.mockClear();
      getSocket.mockClear();
      getStoredRoomCode.mockClear();
      getStoredRoomCode.mockReturnValue("ABCD");
      getStoredNickname.mockClear();
      getStoredNickname.mockReturnValue("Saved Nick");
      peekStoredToken.mockClear();
      peekStoredToken.mockReturnValue("token-1");
      setStoredNickname.mockClear();
      setStoredRoomCode.mockClear();
      subscribeMock.mockClear();
      subscribeConnectionStatus.mockClear();
    },
  };
});

vi.mock("../../src/lib/socket/client", () => ({
  connectSocket: state.connectSocket,
  requestAuth: state.requestAuth,
  getSocket: state.getSocket,
  getStoredRoomCode: state.getStoredRoomCode,
  getStoredNickname: state.getStoredNickname,
  peekStoredToken: state.peekStoredToken,
  setStoredNickname: state.setStoredNickname,
  setStoredRoomCode: state.setStoredRoomCode,
  subscribe: state.subscribeMock,
  subscribeConnectionStatus: state.subscribeConnectionStatus,
}));

function createBaseRoom(): RoomState {
  const player = createRoomPlayer({ id: "player-1", nickname: "Player One" });
  const host = createRoomPlayer({ id: "host-1", nickname: "Host", isHost: true });
  return createRoomState({
    code: "ABCD",
    hostId: "host-1",
    players: [host, player],
    game: createGameState({
      phase: "lobby",
      phaseChangeId: 1,
      answeredBy: [],
    }),
  });
}

async function loadHook() {
  vi.resetModules();
  return import("../../src/lib/socket/useRoomSocket");
}

describe("useRoomSocket", () => {
  beforeEach(() => {
    state.reset();
  });

  it("shows ROOM_NOT_FOUND when the existence probe says the room is missing", async () => {
    vi.mocked(globalThis.fetch).mockResolvedValue(
      new Response(JSON.stringify({ exists: false }), { status: 200 })
    );

    const { useRoomSocket } = await loadHook();
    const { result } = renderHook(() => useRoomSocket("ABCD"));

    await waitFor(() => {
      expect(result.current.state.roomErrorCode).toBe("ROOM_NOT_FOUND");
    });

    expect(result.current.state.roomError).toBe("This room no longer exists.");
    expect(state.connectSocket).not.toHaveBeenCalled();
  });

  it("skips automatic socket restore for a cold room-link visit", async () => {
    vi.mocked(globalThis.fetch).mockRejectedValue(new Error("probe failed"));
    state.peekStoredToken.mockReturnValue("");
    state.getStoredRoomCode.mockReturnValue("");

    const { useRoomSocket } = await loadHook();
    const { result } = renderHook(() => useRoomSocket("ABCD"));

    await waitFor(() => {
      expect(result.current.bootstrapped).toBe(true);
    });

    expect(result.current.state.playerId).toBeNull();
    expect(state.connectSocket).not.toHaveBeenCalled();
    expect(state.requestAuth).not.toHaveBeenCalled();
  });

  it("continues websocket bootstrap for an existing same-room session and reconnect re-authenticates", async () => {
    vi.mocked(globalThis.fetch).mockRejectedValue(new Error("probe failed"));
    state.peekStoredToken.mockReturnValue("token-1");
    state.getStoredRoomCode.mockReturnValue("ABCD");

    const { useRoomSocket } = await loadHook();
    const { result } = renderHook(() => useRoomSocket("ABCD"));

    await waitFor(() => {
      expect(result.current.state.playerId).toBe("player-1");
    });

    expect(state.connectSocket).toHaveBeenCalledWith({ code: "ABCD", nickname: "Saved Nick" });
    expect(state.requestAuth).toHaveBeenCalledWith({ code: "ABCD" });

    await act(async () => {
      await result.current.actions.reconnect();
    });

    expect(state.connectSocket).toHaveBeenLastCalledWith({
      code: "ABCD",
      nickname: "Saved Nick",
    });
    expect(state.requestAuth).toHaveBeenLastCalledWith({ code: "ABCD" });
  });

  it("handles snapshots, derived answers, leaderboard resets, and room/game errors", async () => {
    vi.mocked(globalThis.fetch).mockResolvedValue(
      new Response(JSON.stringify({ exists: true }), { status: 200 })
    );

    const { useRoomSocket } = await loadHook();
    const { result } = renderHook(() => useRoomSocket("ABCD"));

    await waitFor(() => {
      expect(result.current.state.playerId).toBe("player-1");
    });

    const leaderboardPayload = {
      topN: [{ playerId: "player-1", nickname: "Player One", score: 100 }],
      full: [{ playerId: "player-1", nickname: "Player One", score: 100 }],
      you: { rank: 1, score: 100 },
      teamTopN: [],
      yourTeam: null,
    };

    act(() => {
      state.emitSubscribed("answer:result", {
        correctKey: "A",
        yourChoice: "A",
        pointsEarned: 100,
        isCorrect: true,
      });
      state.emitSubscribed("leaderboard:update", leaderboardPayload);
    });

    expect(result.current.state.answerResult).toMatchObject({ correctKey: "A" });
    expect(result.current.state.leaderboard).toMatchObject({ topN: leaderboardPayload.topN });

    const questionRoom = createRoomState({
      ...createBaseRoom(),
      game: createGameState({
        phase: "question",
        phaseChangeId: 2,
        answeredBy: ["player-1"],
      }),
    });

    act(() => {
      state.emitSubscribed("room:snapshot", {
        room: questionRoom,
        timeRemainingMs: 15000,
        yourAnswer: { optionKey: "B", submitted: true },
      });
    });

    expect(result.current.state.room?.game.phase).toBe("question");
    expect(result.current.state.timeRemainingMs).toBe(15000);
    expect(result.current.state.yourAnswer).toBe("B");
    expect(result.current.state.answerResult).toBeNull();
    expect(result.current.state.leaderboard).toBeNull();
    expect(result.current.me?.id).toBe("player-1");

    const countdownRoom = createRoomState({
      ...createBaseRoom(),
      game: createGameState({
        phase: "countdown",
        phaseChangeId: 3,
        answeredBy: [],
      }),
    });

    act(() => {
      state.emitSubscribed("room:snapshot", {
        room: countdownRoom,
        timeRemainingMs: 3000,
      });
      state.emitSubscribed("room:error", {
        code: "ROOM_FULL",
        message: "Room is full",
      } satisfies RoomError);
      state.emitSubscribed("game:error", {
        code: "FORBIDDEN",
        message: "Game error",
      } satisfies RoomError);
    });

    expect(result.current.state.yourAnswer).toBeNull();
    expect(result.current.state.roomErrorCode).toBe("ROOM_FULL");
    expect(result.current.state.roomError).toBe("Room is full");
    expect(result.current.state.gameError).toBe("Game error");

    act(() => {
      state.emitSubscribed("room:snapshot", {
        room: questionRoom,
        timeRemainingMs: 12000,
        yourAnswer: { optionKey: "B", submitted: true },
      });
    });

    expect(result.current.state.gameError).toBeNull();
  });

  it("ignores stale QUESTION_CLOSED errors after the room has already left question phase", async () => {
    vi.mocked(globalThis.fetch).mockResolvedValue(
      new Response(JSON.stringify({ exists: true }), { status: 200 })
    );

    const { useRoomSocket } = await loadHook();
    const { result } = renderHook(() => useRoomSocket("ABCD"));

    await waitFor(() => {
      expect(result.current.state.playerId).toBe("player-1");
    });

    const lockedRoom = createRoomState({
      ...createBaseRoom(),
      game: createGameState({
        phase: "locked",
        phaseChangeId: 2,
        answeredBy: ["player-1"],
      }),
    });

    act(() => {
      state.emitSubscribed("room:snapshot", {
        room: lockedRoom,
        timeRemainingMs: 5000,
        yourAnswer: { optionKey: "E", submitted: true },
      });
      state.emitSubscribed("game:error", {
        code: "QUESTION_CLOSED",
        message: "Question is closed.",
      } satisfies RoomError);
    });

    expect(result.current.state.room?.game.phase).toBe("locked");
    expect(result.current.state.gameError).toBeNull();
  });

  it("sends socket actions and updates local state on successful acknowledgements", async () => {
    vi.mocked(globalThis.fetch).mockResolvedValue(
      new Response(JSON.stringify({ exists: true }), { status: 200 })
    );

    const joinedRoom = createBaseRoom();
    const countdownRoom = createRoomState({
      ...joinedRoom,
      game: createGameState({
        ...joinedRoom.game,
        phase: "countdown",
        phaseChangeId: 2,
      }),
    });
    const settingsRoom = createRoomState({
      ...joinedRoom,
      game: createGameState({
        ...joinedRoom.game,
        questionDurationSec: 30,
      }),
    });
    const answeredRoom = createRoomState({
      ...joinedRoom,
      game: createGameState({
        ...joinedRoom.game,
        answeredBy: ["player-1"],
      }),
    });

    state.socket.emit.mockImplementation(
      (
        event: string,
        payload: unknown,
        ack?: (response: RoomAck | { ok: true }) => void
      ) => {
        if (event === "room:join") {
          ack?.({ ok: true, room: joinedRoom });
        } else if (event === "game:start") {
          ack?.({ ok: true, room: countdownRoom });
        } else if (event === "game:updateSettings") {
          ack?.({ ok: true, room: settingsRoom });
        } else if (event === "answer:submit") {
          ack?.({ ok: true, room: answeredRoom });
        } else if (event === "answer:clear") {
          ack?.({ ok: true, room: joinedRoom });
        } else if (event === "room:leave") {
          ack?.({ ok: true });
        }
      }
    );

    const { useRoomSocket } = await loadHook();
    const { result } = renderHook(() => useRoomSocket("ABCD"));

    await waitFor(() => {
      expect(result.current.state.playerId).toBe("player-1");
    });

    await act(async () => {
      const rejected = await result.current.actions.joinRoom("   ");
      expect(rejected).toEqual({
        ok: false,
        error: { code: "NICKNAME_REQUIRED", message: "Enter a nickname." },
      });
    });

    await act(async () => {
      const joined = await result.current.actions.joinRoom("  Riley  ");
      expect(joined.ok).toBe(true);
    });
    expect(state.connectSocket).toHaveBeenLastCalledWith({
      code: "ABCD",
      nickname: "Riley",
    });
    expect(state.requestAuth).toHaveBeenLastCalledWith({
      code: "ABCD",
      nickname: "Riley",
    });

    await act(async () => {
      const started = await result.current.actions.startGame();
      expect(started.ok).toBe(true);
    });

    expect(result.current.state.room?.game.phase).toBe("countdown");

    expect(state.setStoredNickname).toHaveBeenCalledWith("Riley");
    expect(state.setStoredRoomCode).toHaveBeenCalledWith("ABCD");
    expect(result.current.state.room?.code).toBe("ABCD");

    await act(async () => {
      await result.current.actions.updateSettings({
        questionDurationSec: 30,
        revealDurationSec: 5,
        scoringMode: "speed",
        minPlayersToStart: 2,
        lateJoinPolicy: "spectator",
        roomPrivacy: "public",
        hostApprovalRequired: false,
        teamModeEnabled: false,
        teamCount: 2,
      });
    });
    expect(result.current.state.room?.game.questionDurationSec).toBe(30);

    await act(async () => {
      await result.current.actions.submitAnswer(0, "A");
    });
    expect(result.current.state.yourAnswer).toBe("A");

    await act(async () => {
      await result.current.actions.clearAnswer(0);
    });
    expect(result.current.state.yourAnswer).toBeNull();

    await act(async () => {
      await result.current.actions.leaveRoom();
    });
    expect(state.setStoredRoomCode).toHaveBeenLastCalledWith("");
    expect(result.current.state.room).toBeNull();
  });
});
