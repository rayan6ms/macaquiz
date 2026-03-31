// @vitest-environment jsdom

import { beforeEach, describe, expect, it, vi } from "vitest";
import { createSocketHarness } from "../helpers/socketHarness";

const state = vi.hoisted(() => {
  const container: {
    harness: ReturnType<typeof createSocketHarness> | null;
    ioMock: ReturnType<typeof vi.fn>;
  } = {
    harness: null,
    ioMock: vi.fn(() => {
      if (!container.harness) {
        throw new Error("socket harness not initialized");
      }
      return container.harness.socket;
    }),
  };
  return container;
});

vi.mock("socket.io-client", () => ({
  io: state.ioMock,
}));

async function loadClientModule() {
  vi.resetModules();
  return import("../../src/lib/socket/client");
}

describe("socket client", () => {
  beforeEach(() => {
    state.harness = createSocketHarness();
  });

  it("generates and persists the player token, nickname, and room code", async () => {
    const client = await loadClientModule();

    const firstToken = client.getStoredToken();
    const secondToken = client.getStoredToken();

    expect(firstToken).toBeTruthy();
    expect(secondToken).toBe(firstToken);
    expect(window.localStorage.getItem("mq_player_token")).toBe(firstToken);

    client.setStoredNickname("Riley");
    expect(client.getStoredNickname()).toBe("Riley");

    client.setStoredRoomCode("ABCD");
    expect(client.getStoredRoomCode()).toBe("ABCD");
    client.setStoredRoomCode("");
    expect(client.getStoredRoomCode()).toBe("");
  });

  it("dedupes concurrent auth requests", async () => {
    const client = await loadClientModule();
    const acknowledgers: Array<(value: unknown) => void> = [];

    state.harness?.setEmitHandler("auth:hello", (_payload, ack) => {
      if (ack) acknowledgers.push(ack);
    });

    const first = client.requestAuth();
    const second = client.requestAuth();

    expect(state.harness?.emitted.filter((entry) => entry.event === "auth:hello")).toHaveLength(1);

    acknowledgers[0]?.({
      playerId: "player-1",
      playerToken: "token-1",
      code: "ROOM1",
      isHost: false,
    });

    await expect(Promise.all([first, second])).resolves.toEqual([
      {
        playerId: "player-1",
        playerToken: "token-1",
        code: "ROOM1",
        isHost: false,
      },
      {
        playerId: "player-1",
        playerToken: "token-1",
        code: "ROOM1",
        isHost: false,
      },
    ]);
    expect(window.localStorage.getItem("mq_room_code")).toBe("ROOM1");
  });

  it("bootstraps /api/socket, waits for connect, and authenticates", async () => {
    const client = await loadClientModule();
    const fetchMock = vi.mocked(globalThis.fetch);

    fetchMock.mockResolvedValue(new Response(null, { status: 200 }));
    state.harness?.setEmitHandler("auth:hello", (_payload, ack) => {
      ack?.({
        playerId: "player-1",
        playerToken: "token-1",
        code: "ROOM2",
        isHost: false,
      });
    });

    const socket = await client.connectSocket();

    expect(fetchMock).toHaveBeenCalledWith("/api/socket");
    expect(state.ioMock).toHaveBeenCalledWith({
      path: "/api/socket",
      transports: ["websocket", "polling"],
      autoConnect: true,
      reconnection: true,
    });
    expect(socket).toBe(state.harness?.socket);
    expect(state.harness?.emitted.some((entry) => entry.event === "auth:hello")).toBe(true);
  });

  it("updates local storage from auth acknowledgements", async () => {
    const client = await loadClientModule();

    client.getSocket();
    state.harness?.emitServer("auth:ack", {
      playerId: "player-1",
      playerToken: "replacement-token",
      code: "ROOM3",
      isHost: false,
    });

    expect(window.localStorage.getItem("mq_player_token")).toBe("replacement-token");
    expect(window.localStorage.getItem("mq_room_code")).toBe("ROOM3");
  });

  it("persists room codes from room lifecycle events", async () => {
    const client = await loadClientModule();

    client.getSocket();
    state.harness?.emitServer("room:created", { code: "ROOM4" });
    expect(window.localStorage.getItem("mq_room_code")).toBe("ROOM4");

    state.harness?.emitServer("room:joined", { code: "ROOM5" });
    expect(window.localStorage.getItem("mq_room_code")).toBe("ROOM5");
  });

  it("subscribes and unsubscribes listeners cleanly", async () => {
    const client = await loadClientModule();
    const handler = vi.fn();

    const unsubscribe = client.subscribe("room:error", handler);
    state.harness?.emitServer("room:error", { code: "ROOM_NOT_FOUND", message: "Missing room" });

    expect(handler).toHaveBeenCalledWith({
      code: "ROOM_NOT_FOUND",
      message: "Missing room",
    });

    unsubscribe();
    state.harness?.emitServer("room:error", { code: "ROOM_FULL", message: "Full room" });
    expect(handler).toHaveBeenCalledTimes(1);
  });

  it("tracks connection status changes and detaches them on cleanup", async () => {
    const client = await loadClientModule();
    const onChange = vi.fn();

    const unsubscribe = client.subscribeConnectionStatus(onChange);

    expect(onChange).toHaveBeenNthCalledWith(1, "disconnected");

    state.harness?.socket.connect();
    state.harness?.socket.disconnect("transport close");
    state.harness?.emitManager("reconnect_attempt");
    state.harness?.emitManager("reconnect");
    state.harness?.emitServer("connect_error");

    expect(onChange).toHaveBeenNthCalledWith(2, "connected");
    expect(onChange).toHaveBeenNthCalledWith(3, "reconnecting");
    expect(onChange).toHaveBeenNthCalledWith(4, "reconnecting");
    expect(onChange).toHaveBeenNthCalledWith(5, "connected");
    expect(onChange).toHaveBeenNthCalledWith(6, "reconnecting");

    unsubscribe();
    state.harness?.socket.connect();

    expect(onChange).toHaveBeenCalledTimes(6);
  });
});
