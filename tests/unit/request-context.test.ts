import { afterEach, describe, expect, it, vi } from "vitest";

const getSessionMock = vi.fn();
const getIdentitySessionMock = vi.fn();
const getPlayerProfileSummaryMock = vi.fn();

vi.mock("../../src/lib/rooms/engine", () => ({
  getSession: getSessionMock,
}));

vi.mock("../../src/lib/identity/service", () => ({
  getIdentitySession: getIdentitySessionMock,
  getPlayerProfileSummary: getPlayerProfileSummaryMock,
}));

describe("resolveRequestPlayerContext", () => {
  afterEach(() => {
    vi.clearAllMocks();
  });

  it("prefers a valid authenticated cookie over x-player-token", async () => {
    getIdentitySessionMock.mockResolvedValue({
      session: { id: "session-1" },
      user: { id: "user-1" },
      identity: { playerId: "player-auth" },
    });

    const { resolveRequestPlayerContext } = await import(
      "../../src/lib/identity/requestContext"
    );

    const result = await resolveRequestPlayerContext(
      new Headers({
        cookie: "other=1; mq_player_session=session-1; extra=2",
        "x-player-token": "guest-token",
      })
    );

    expect(result).toEqual({
      playerId: "player-auth",
      userId: "user-1",
      isAuthenticated: true,
      sessionId: "session-1",
    });
    expect(getSessionMock).not.toHaveBeenCalled();
  });

  it("falls back to x-player-token when the cookie is invalid", async () => {
    getIdentitySessionMock.mockResolvedValue(null);
    getSessionMock.mockResolvedValue({ playerId: "player-guest" });
    getPlayerProfileSummaryMock.mockResolvedValue({
      playerId: "player-guest",
      user: null,
    });

    const { resolveRequestPlayerContext } = await import(
      "../../src/lib/identity/requestContext"
    );

    const result = await resolveRequestPlayerContext(
      new Headers({
        cookie: "mq_player_session=stale-session",
        "x-player-token": "guest-token",
      })
    );

    expect(result).toEqual({
      playerId: "player-guest",
      userId: null,
      isAuthenticated: false,
      sessionId: null,
    });
    expect(getSessionMock).toHaveBeenCalledWith("guest-token");
  });

  it("returns null when neither cookie nor token resolve a player", async () => {
    getIdentitySessionMock.mockResolvedValue(null);

    const { resolveRequestPlayerContext } = await import(
      "../../src/lib/identity/requestContext"
    );

    await expect(resolveRequestPlayerContext(new Headers())).resolves.toBeNull();
    expect(getSessionMock).not.toHaveBeenCalled();
  });
});
