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

import JoinPage from "../../src/app/join/page";

function pasteRoomCode(value: string) {
  fireEvent.paste(screen.getByLabelText("Room code character 1"), {
    clipboardData: {
      getData: () => value,
    },
  });
}

describe("JoinPage", () => {
  beforeEach(() => {
    socketState.reset();
    mockNextNavigation();
  });

  it("blocks the step advance when the room code is invalid", async () => {
    renderWithProviders(<JoinPage />);

    fireEvent.click(screen.getByRole("button", { name: "Continue" }));

    await waitFor(() => {
      expect(screen.getAllByText("Enter a valid room code (4 to 6 characters).")).toHaveLength(2);
    });
    expect(screen.queryByPlaceholderText("e.g. Riley")).not.toBeInTheDocument();
  });

  it("advances to nickname entry once the room code is valid", async () => {
    const user = userEvent.setup();

    renderWithProviders(<JoinPage />);

    pasteRoomCode("ab12");
    await user.click(screen.getByRole("button", { name: "Continue" }));

    expect(await screen.findByPlaceholderText("e.g. Riley")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Change code" })).toBeInTheDocument();
  });

  it("joins the room successfully and navigates to the canonical room URL", async () => {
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

    renderWithProviders(<JoinPage />);

    pasteRoomCode("ab12");
    await user.click(screen.getByRole("button", { name: "Continue" }));
    await user.type(screen.getByPlaceholderText("e.g. Riley"), "Casey");
    await user.click(screen.getByRole("button", { name: "Join" }));

    await waitFor(() => {
      expect(socketState.connectSocket).toHaveBeenCalledWith({
        nickname: "Casey",
        code: "AB12",
      });
    });

    expect(socketState.setStoredNickname).toHaveBeenCalledWith("Casey");
    expect(socketState.setStoredRoomCode).toHaveBeenLastCalledWith("ABCD");
    expect(router.push).toHaveBeenCalledWith("/room/ABCD");
    expect(screen.getByText("You joined the room!")).toBeInTheDocument();
  });

  it("shows join failures inline and in the toast region", async () => {
    const user = userEvent.setup();

    socketState.socket.emit.mockImplementation(
      (_event: string, _payload: unknown, ack: (response: unknown) => void) => {
        ack({
          ok: false,
          error: { code: "ROOM_NOT_FOUND", message: "Room is closed." },
        });
      }
    );

    renderWithProviders(<JoinPage />);

    pasteRoomCode("ab12");
    await user.click(screen.getByRole("button", { name: "Continue" }));
    await user.type(screen.getByPlaceholderText("e.g. Riley"), "Casey");
    await user.click(screen.getByRole("button", { name: "Join" }));

    await waitFor(() => {
      expect(screen.getAllByText("Room is closed.")).toHaveLength(2);
    });
  });

  it("persists player tip dismissal", async () => {
    const user = userEvent.setup();

    renderWithProviders(<JoinPage />);

    expect(screen.getByText("First time joining?")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Hide tips" }));

    await waitFor(() => {
      expect(screen.queryByText("First time joining?")).not.toBeInTheDocument();
    });
    expect(JSON.parse(window.localStorage.getItem("mq_ui_prefs_v1") ?? "{}")).toMatchObject({
      playerTipsDismissed: true,
    });
  });
});
