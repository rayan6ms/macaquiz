// @vitest-environment jsdom

import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import ProfilePage from "../../src/app/profile/page";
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

function buildProfile(overrides?: Record<string, unknown>) {
  return {
    playerId: "player-1",
    kind: "authenticated",
    profile: {
      displayName: "Sky",
      avatar: "macaw-blue",
      language: "en-US",
    },
    stats: {
      gamesPlayed: 10,
      averageScore: 1400,
      correctAnswerRate: 0.8,
      currentWinStreak: 3,
      bestWinStreak: 6,
      highestScore: 1800,
      wins: 4,
    },
    user: { id: "user-1", email: "player@example.com", lastLoginAt: 1700000000000 },
    ...overrides,
  };
}

function buildHistory(matches: Array<Record<string, unknown>>) {
  return {
    ok: true,
    matches,
  };
}

describe("ProfilePage", () => {
  beforeEach(() => {
    socketState.reset();
    resetMockNextNavigation();
    mockNextNavigation();
  });

  it("loads profile and history together and renders recent matches", async () => {
    vi.mocked(globalThis.fetch).mockImplementation(async (input, init) => {
      const url = String(input);
      if (url === "/api/player/session") {
        return new Response(JSON.stringify({ authenticated: false, session: null }));
      }
      if (url === "/api/player/profile" && (!init?.method || init.method === "GET")) {
        return new Response(JSON.stringify({ ok: true, profile: buildProfile() }));
      }
      if (url === "/api/player/history?limit=25") {
        return new Response(
          JSON.stringify(
            buildHistory([
              {
                id: "match-1",
                quizTitle: "Animals",
                roomCode: "ABCD",
                completedAt: Date.UTC(2026, 2, 24, 12, 0, 0),
                rank: 1,
                totalPlayers: 8,
                score: 1700,
                correctCount: 8,
                answeredCount: 10,
                accuracy: 0.8,
                winner: true,
              },
            ])
          )
        );
      }
      return new Response(JSON.stringify({ ok: false }), { status: 404 });
    });

    renderWithProviders(<ProfilePage />);

    expect(await screen.findByDisplayValue("Sky")).toBeInTheDocument();
    expect(screen.getAllByText("Split Pop")).toHaveLength(2);
    expect(screen.getByText("Identity type: authenticated")).toBeInTheDocument();
    expect(screen.getByText("Animals")).toBeInTheDocument();
    const row = screen.getByRole("row", { name: /Animals/ });
    expect(within(row).getByText("1700")).toBeInTheDocument();
    expect(within(row).getByText("1/8")).toBeInTheDocument();
    expect(within(row).getByText("80%")).toBeInTheDocument();
  });

  it("shows an error when the profile request fails", async () => {
    vi.mocked(globalThis.fetch).mockImplementation(async (input) => {
      const url = String(input);
      if (url === "/api/player/session") {
        return new Response(JSON.stringify({ authenticated: false, session: null }));
      }
      if (url === "/api/player/profile") {
        return new Response(JSON.stringify({ ok: false }), { status: 500 });
      }
      if (url === "/api/player/history?limit=25") {
        return new Response(JSON.stringify(buildHistory([])));
      }
      return new Response(JSON.stringify({ ok: false }), { status: 404 });
    });

    renderWithProviders(<ProfilePage />);

    expect(await screen.findByText("Unable to load profile.")).toBeInTheDocument();
  });

  it("saves profile changes, updates local state, and syncs locale", async () => {
    const user = userEvent.setup();

    vi.mocked(globalThis.fetch).mockImplementation(async (input, init) => {
      const url = String(input);
      if (url === "/api/player/session") {
        return new Response(JSON.stringify({ authenticated: false, session: null }));
      }
      if (url === "/api/player/profile" && (!init?.method || init.method === "GET")) {
        return new Response(JSON.stringify({ ok: true, profile: buildProfile() }));
      }
      if (url === "/api/player/history?limit=25") {
        return new Response(JSON.stringify(buildHistory([])));
      }
      if (url === "/api/player/profile" && init?.method === "PUT") {
        return new Response(
          JSON.stringify({
            ok: true,
            profile: buildProfile({
              profile: {
                displayName: "Riley",
                avatar: "macaw-green",
                language: "pt-BR",
              },
            }),
          })
        );
      }
      return new Response(JSON.stringify({ ok: false }), { status: 404 });
    });

    renderWithProviders(<ProfilePage />);

    const displayNameInput = await screen.findByDisplayValue("Sky");
    await user.clear(displayNameInput);
    await user.type(displayNameInput, "Riley");
    await user.click(screen.getByRole("radio", { name: "macaw-green" }));
    await user.selectOptions(screen.getByDisplayValue("en-US"), "pt-BR");
    await user.click(screen.getByRole("button", { name: "Save profile" }));

    expect(await screen.findByText("Profile updated.")).toBeInTheDocument();
    expect(socketState.setStoredNickname).toHaveBeenCalledWith("Riley");
    expect(screen.getByDisplayValue("Riley")).toBeInTheDocument();
    expect(screen.getAllByText("Plantain")).toHaveLength(2);
    await waitFor(() => {
      expect(document.documentElement.lang).toBe("pt-BR");
    });
  });

  it("shows the account-created handoff message when redirected from registration", async () => {
    mockNextNavigation({ searchParams: { welcome: "account-created" } });

    vi.mocked(globalThis.fetch).mockImplementation(async (input, init) => {
      const url = String(input);
      if (url === "/api/player/profile" && (!init?.method || init.method === "GET")) {
        return new Response(JSON.stringify({ ok: true, profile: buildProfile() }));
      }
      if (url === "/api/player/history?limit=25") {
        return new Response(JSON.stringify(buildHistory([])));
      }
      return new Response(JSON.stringify({ ok: false }), { status: 404 });
    });

    renderWithProviders(<ProfilePage />);

    expect(
      await screen.findByText("Account created. Finish your profile and pick an avatar.")
    ).toBeInTheDocument();
  });

  it("renders the empty-state message when there is no match history", async () => {
    vi.mocked(globalThis.fetch).mockImplementation(async (input, init) => {
      const url = String(input);
      if (url === "/api/player/session") {
        return new Response(JSON.stringify({ authenticated: false, session: null }));
      }
      if (url === "/api/player/profile" && (!init?.method || init.method === "GET")) {
        return new Response(JSON.stringify({ ok: true, profile: buildProfile() }));
      }
      if (url === "/api/player/history?limit=25") {
        return new Response(JSON.stringify(buildHistory([])));
      }
      return new Response(JSON.stringify({ ok: false }), { status: 404 });
    });

    renderWithProviders(<ProfilePage />);

    expect(await screen.findByText("No completed matches yet.")).toBeInTheDocument();
  });
});
