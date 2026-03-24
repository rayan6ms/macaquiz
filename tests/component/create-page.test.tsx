// @vitest-environment jsdom

import { fireEvent, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { mockNextNavigation } from "../helpers/nextNavigation";
import { renderWithProviders } from "../helpers/render";

const socketState = vi.hoisted(() => {
  const socket = {
    emit: vi.fn(),
  };

  return {
    socket,
    connectSocket: vi.fn(async () => socket),
    getStoredNickname: vi.fn(() => ""),
    setStoredNickname: vi.fn(),
    setStoredRoomCode: vi.fn(),
    reset() {
      socket.emit.mockReset();
      this.connectSocket.mockClear();
      this.getStoredNickname.mockReset();
      this.getStoredNickname.mockReturnValue("");
      this.setStoredNickname.mockClear();
      this.setStoredRoomCode.mockClear();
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

    expect(socketState.setStoredNickname).toHaveBeenCalledWith("Alex");
    expect(socketState.setStoredRoomCode).toHaveBeenCalledWith("ABCD");
    expect(router.push).toHaveBeenCalledWith("/room/ABCD?host=1");
    expect(screen.getByText("Room created!")).toBeInTheDocument();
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
