// @vitest-environment jsdom

import { fireEvent, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { mockNextNavigation } from "../helpers/nextNavigation";
import { renderWithProviders } from "../helpers/render";

const socketState = vi.hoisted(() => {
  const listeners = new Map<string, Set<(payload: unknown) => void>>();
  const socket = {
    emit: vi.fn(),
    on: vi.fn((event: string, listener: (payload: unknown) => void) => {
      const current = listeners.get(event) ?? new Set<(payload: unknown) => void>();
      current.add(listener);
      listeners.set(event, current);
      return socket;
    }),
    off: vi.fn((event: string, listener?: (payload: unknown) => void) => {
      if (!listener) {
        listeners.delete(event);
        return socket;
      }
      const current = listeners.get(event);
      if (!current) return socket;
      current.delete(listener);
      if (current.size === 0) {
        listeners.delete(event);
      }
      return socket;
    }),
  };

  return {
    listeners,
    socket,
    connectSocket: vi.fn(async () => socket),
    getStoredNickname: vi.fn(() => ""),
    setStoredNickname: vi.fn(),
    setStoredRoomCode: vi.fn(),
    reset() {
      listeners.clear();
      socket.emit.mockReset();
      socket.on.mockClear();
      socket.off.mockClear();
      this.connectSocket.mockClear();
      this.getStoredNickname.mockReset();
      this.getStoredNickname.mockReturnValue("");
      this.setStoredNickname.mockClear();
      this.setStoredRoomCode.mockClear();
    },
    emitServer(event: string, payload: unknown) {
      for (const listener of Array.from(listeners.get(event) ?? [])) {
        listener(payload);
      }
    },
  };
});

vi.mock("../../src/lib/socket/client", () => ({
  connectSocket: socketState.connectSocket,
  getStoredNickname: socketState.getStoredNickname,
  setStoredNickname: socketState.setStoredNickname,
  setStoredRoomCode: socketState.setStoredRoomCode,
}));

import CreatePage from "../../src/app/create/page";

describe("CreatePage", () => {
  beforeEach(() => {
    socketState.reset();
    mockNextNavigation();
  });

  it("validates an empty nickname before creating the room", async () => {
    renderWithProviders(<CreatePage />);

    fireEvent.click(screen.getByRole("button", { name: "Create room" }));

    await waitFor(() => {
      expect(screen.getAllByText("Enter a host nickname.")).toHaveLength(2);
    });
    expect(socketState.connectSocket).not.toHaveBeenCalled();
  });

  it("creates a room successfully and navigates to the host URL", async () => {
    const { router } = mockNextNavigation();
    const user = userEvent.setup();

    socketState.socket.emit.mockImplementation(
      (_event: string, _payload: unknown, ack: (response: unknown) => void) => {
        ack({
          ok: true,
          room: { code: "ABCD" },
        });
      }
    );

    renderWithProviders(<CreatePage />);

    await user.type(screen.getByPlaceholderText("e.g. Alex"), "  Alex  ");
    await user.click(screen.getByRole("button", { name: "Create room" }));

    await waitFor(() => {
      expect(socketState.connectSocket).toHaveBeenCalledWith({ nickname: "Alex" });
    });
    expect(socketState.socket.emit).toHaveBeenCalledWith(
      "room:create",
      expect.objectContaining({ nickname: "Alex", requestId: expect.any(String) }),
      expect.any(Function)
    );

    expect(socketState.setStoredNickname).toHaveBeenCalledWith("Alex");
    expect(socketState.setStoredRoomCode).toHaveBeenCalledWith("ABCD");
    expect(router.push).toHaveBeenCalledWith("/room/ABCD?host=1");
    expect(screen.getByText("Room created!")).toBeInTheDocument();
  });

  it("retries room creation once after 5 seconds with the same request id", async () => {
    vi.useFakeTimers();
    const { router } = mockNextNavigation();
    let requestId: string | null = null;
    let attempts = 0;

    socketState.socket.emit.mockImplementation(
      (event: string, payload: { requestId?: string }, ack?: (response: unknown) => void) => {
        if (event !== "room:create") return;
        attempts += 1;
        requestId ??= payload.requestId ?? null;
        expect(payload.requestId).toBe(requestId);
        if (attempts === 2) {
          ack?.({
            ok: true,
            room: { code: "RETRY" },
          });
        }
      }
    );

    renderWithProviders(<CreatePage />);

    fireEvent.change(screen.getByPlaceholderText("e.g. Alex"), {
      target: { value: "Alex" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Create room" }));

    await vi.advanceTimersByTimeAsync(5_020);
    await Promise.resolve();
    await Promise.resolve();

    expect(attempts).toBe(2);
    expect(router.push).toHaveBeenCalledWith("/room/RETRY?host=1");
  });

  it("uses the room:created event if the acknowledgement never arrives", async () => {
    const { router } = mockNextNavigation();
    const user = userEvent.setup();

    socketState.socket.emit.mockImplementation((event: string) => {
      if (event === "room:create") {
        queueMicrotask(() => {
          socketState.emitServer("room:created", { code: "EVENT" });
        });
      }
    });

    renderWithProviders(<CreatePage />);

    await user.type(screen.getByPlaceholderText("e.g. Alex"), "Alex");
    await user.click(screen.getByRole("button", { name: "Create room" }));

    await waitFor(() => {
      expect(router.push).toHaveBeenCalledWith("/room/EVENT?host=1");
    });
    expect(socketState.setStoredRoomCode).toHaveBeenCalledWith("EVENT");
  });

  it("surfaces socket creation errors inline and in the toast region", async () => {
    const user = userEvent.setup();

    socketState.socket.emit.mockImplementation(
      (_event: string, _payload: unknown, ack: (response: unknown) => void) => {
        ack({
          ok: false,
          error: { code: "ROOM_FULL", message: "Room creation failed." },
        });
      }
    );

    renderWithProviders(<CreatePage />);

    await user.type(screen.getByPlaceholderText("e.g. Alex"), "Alex");
    await user.click(screen.getByRole("button", { name: "Create room" }));

    await waitFor(() => {
      expect(screen.getAllByText("Room creation failed.")).toHaveLength(2);
    });
  });

  it("persists host tip dismissal", async () => {
    const user = userEvent.setup();

    renderWithProviders(<CreatePage />);

    expect(screen.getByText("First time hosting?")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Hide tips" }));

    await waitFor(() => {
      expect(screen.queryByText("First time hosting?")).not.toBeInTheDocument();
    });
    expect(JSON.parse(window.localStorage.getItem("mq_ui_prefs_v1") ?? "{}")).toMatchObject({
      hostTipsDismissed: true,
    });
  });
});
