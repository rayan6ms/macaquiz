// @vitest-environment jsdom

import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import AccountPage from "../../src/app/account/page";
import { mockNextNavigation, resetMockNextNavigation } from "../helpers/nextNavigation";
import { renderWithProviders } from "../helpers/render";

const socketState = vi.hoisted(() => ({
  getStoredToken: vi.fn(() => "player-token"),
  setStoredNickname: vi.fn(),
  reset() {
    this.getStoredToken.mockClear();
    this.getStoredToken.mockReturnValue("player-token");
    this.setStoredNickname.mockClear();
  },
}));

vi.mock("../../src/lib/socket/client", () => ({
  getStoredToken: socketState.getStoredToken,
  setStoredNickname: socketState.setStoredNickname,
}));

function buildSession(overrides?: Record<string, unknown>) {
  return {
    playerId: "player-1",
    user: { id: "user-1", email: "player@example.com", lastLoginAt: 1700000000000 },
    profile: { displayName: "Sky", avatar: "macaw-blue", language: "en-US" },
    stats: {
      gamesPlayed: 8,
      averageScore: 1250,
      correctAnswerRate: 0.75,
      currentWinStreak: 2,
      bestWinStreak: 4,
    },
    ...overrides,
  };
}

describe("AccountPage", () => {
  beforeEach(() => {
    socketState.reset();
    resetMockNextNavigation();
    mockNextNavigation();
  });

  it("loads the current session on mount and shows the signed-in state", async () => {
    vi.mocked(globalThis.fetch).mockImplementation(async (input) => {
      const url = String(input);
      if (url === "/api/player/session") {
        return new Response(JSON.stringify({ authenticated: true, session: buildSession() }));
      }
      return new Response(JSON.stringify({ ok: false }), { status: 404 });
    });

    renderWithProviders(<AccountPage />);

    expect(await screen.findByText("You are signed in")).toBeInTheDocument();
    expect(screen.getByText("Sky")).toBeInTheDocument();
    expect(screen.getByText("player@example.com")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Open profile" })).toBeInTheDocument();
  });

  it("registers successfully, updates session state, and redirects to profile", async () => {
    const user = userEvent.setup();
    const { router } = mockNextNavigation();

    vi.mocked(globalThis.fetch).mockImplementation(async (input, init) => {
      const url = String(input);
      if (url === "/api/player/session" && (!init?.method || init.method === "GET")) {
        return new Response(JSON.stringify({ authenticated: false, session: null }));
      }
      if (url === "/api/player/profile") {
        return new Response(JSON.stringify({ ok: false }), { status: 404 });
      }
      if (url === "/api/player/session" && init?.method === "POST") {
        return new Response(
          JSON.stringify({
            ok: true,
            authenticated: true,
            session: buildSession({
              profile: { displayName: "Riley", avatar: "macaw-gold", language: "pt-BR" },
            }),
          })
        );
      }
      return new Response(JSON.stringify({ ok: false }), { status: 404 });
    });

    renderWithProviders(<AccountPage />);

    await user.type(await screen.findByPlaceholderText("you@example.com"), "riley@example.com");
    await user.type(screen.getByPlaceholderText("Minimum 8 characters"), "supersecret");
    await user.type(screen.getByPlaceholderText("How you appear in the game"), "Riley");
    await user.click(screen.getByRole("button", { name: "Create account" }));

    expect(socketState.setStoredNickname).toHaveBeenCalledWith("Riley");
    await waitFor(() => {
      expect(document.documentElement.lang).toBe("pt-BR");
    });
    expect(router.push).toHaveBeenCalledWith("/profile?welcome=account-created");
  });

  it("shows the server message when sign-in fails", async () => {
    const user = userEvent.setup();

    vi.mocked(globalThis.fetch).mockImplementation(async (input, init) => {
      const url = String(input);
      if (url === "/api/player/session" && (!init?.method || init.method === "GET")) {
        return new Response(JSON.stringify({ authenticated: false, session: null }));
      }
      if (url === "/api/player/profile") {
        return new Response(JSON.stringify({ ok: false }), { status: 404 });
      }
      if (url === "/api/player/session" && init?.method === "POST") {
        return new Response(JSON.stringify({ ok: false, error: "Invalid credentials." }), {
          status: 401,
        });
      }
      return new Response(JSON.stringify({ ok: false }), { status: 404 });
    });

    renderWithProviders(<AccountPage />);

    await user.click(await screen.findByRole("button", { name: "Sign in" }));
    await user.type(screen.getByPlaceholderText("you@example.com"), "player@example.com");
    await user.type(screen.getByPlaceholderText("Minimum 8 characters"), "wrongpass");
    await user.click(screen.getAllByRole("button", { name: "Sign in" }).at(-1)!);

    expect(await screen.findByText("Invalid credentials.")).toBeInTheDocument();
  });

  it("blocks weak passwords on register before sending the POST request", async () => {
    const user = userEvent.setup();

    vi.mocked(globalThis.fetch).mockImplementation(async (input, init) => {
      const url = String(input);
      if (url === "/api/player/session" && (!init?.method || init.method === "GET")) {
        return new Response(JSON.stringify({ authenticated: false, session: null }));
      }
      return new Response(JSON.stringify({ ok: false }), { status: 404 });
    });

    renderWithProviders(<AccountPage />);

    await user.type(await screen.findByPlaceholderText("you@example.com"), "player@example.com");
    await user.type(screen.getByPlaceholderText("Minimum 8 characters"), "short");

    const submit = screen.getByRole("button", { name: "Create account" });
    expect(submit).toBeDisabled();
    expect(screen.getByText("Use 8 to 128 characters.")).toBeInTheDocument();

    expect(
      vi.mocked(globalThis.fetch).mock.calls.filter(([, init]) => init?.method === "POST")
    ).toHaveLength(0);
  });

  it("signs out and clears the current session state", async () => {
    const user = userEvent.setup();

    vi.mocked(globalThis.fetch).mockImplementation(async (input, init) => {
      const url = String(input);
      if (url === "/api/player/session" && (!init?.method || init.method === "GET")) {
        return new Response(JSON.stringify({ authenticated: true, session: buildSession() }));
      }
      if (url === "/api/player/session" && init?.method === "DELETE") {
        return new Response(null, { status: 204 });
      }
      return new Response(JSON.stringify({ ok: false }), { status: 404 });
    });

    renderWithProviders(<AccountPage />);

    expect(await screen.findByText("You are signed in")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Sign out" }));

    expect(await screen.findByText("Signed out.")).toBeInTheDocument();
    expect(screen.queryByText("You are signed in")).not.toBeInTheDocument();
  });
});
