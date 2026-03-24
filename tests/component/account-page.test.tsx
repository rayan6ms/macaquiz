// @vitest-environment jsdom

import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import AccountPage from "../../src/app/account/page";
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
  });

  it("loads the current session on mount", async () => {
    vi.mocked(globalThis.fetch).mockImplementation(async (input) => {
      const url = String(input);
      if (url === "/api/player/session") {
        return new Response(JSON.stringify({ authenticated: true, session: buildSession() }));
      }
      return new Response(JSON.stringify({ ok: false }), { status: 404 });
    });

    renderWithProviders(<AccountPage />);

    expect(await screen.findByText("Signed in as player@example.com")).toBeInTheDocument();
    expect(screen.getByText("Display name: Sky")).toBeInTheDocument();
    expect(screen.getByText("Games played: 8")).toBeInTheDocument();
  });

  it("registers successfully, updates session state, and stores the nickname", async () => {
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

    await user.type(screen.getByPlaceholderText("you@example.com"), "riley@example.com");
    await user.type(screen.getByPlaceholderText("Minimum 8 characters"), "supersecret");
    await user.type(screen.getByPlaceholderText("How you appear in the game"), "Riley");
    await user.click(screen.getByRole("button", { name: "Create account" }));

    expect(await screen.findByText("Account created.")).toBeInTheDocument();
    expect(socketState.setStoredNickname).toHaveBeenCalledWith("Riley");
    expect(screen.getByText("Signed in as player@example.com")).toBeInTheDocument();
    await waitFor(() => {
      expect(document.documentElement.lang).toBe("pt-BR");
    });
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

    await user.click(screen.getByRole("button", { name: "Sign in" }));
    await user.type(screen.getByPlaceholderText("you@example.com"), "player@example.com");
    await user.type(screen.getByPlaceholderText("Minimum 8 characters"), "wrongpass");
    await user.click(screen.getAllByRole("button", { name: "Sign in" }).at(-1)!);

    expect(await screen.findByText("Invalid credentials.")).toBeInTheDocument();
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

    expect(await screen.findByText("Signed in as player@example.com")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Sign out" }));

    expect(await screen.findByText("Signed out.")).toBeInTheDocument();
    expect(screen.queryByText("Signed in as player@example.com")).not.toBeInTheDocument();
  });
});
