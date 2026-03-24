import { afterEach, describe, expect, it, vi } from "vitest";

describe("player session cookie helpers", () => {
  const originalNodeEnv = process.env.NODE_ENV;
  const mutableEnv = process.env as Record<string, string | undefined>;

  afterEach(() => {
    if (originalNodeEnv === undefined) {
      delete mutableEnv.NODE_ENV;
    } else {
      mutableEnv.NODE_ENV = originalNodeEnv;
    }
    vi.resetModules();
  });

  it("parses the correct cookie among multiple cookie values", async () => {
    const { getPlayerSessionId } = await import("../../src/lib/identity/sessionCookie");

    const headers = new Headers({
      cookie: "a=1; mq_player_session=session%20value; another=two",
    });

    expect(getPlayerSessionId(headers)).toBe("session value");
  });

  it("adds Secure only in production when building cookies", async () => {
    mutableEnv.NODE_ENV = "development";
    vi.resetModules();
    let cookies = await import("../../src/lib/identity/sessionCookie");

    expect(cookies.buildPlayerSessionCookie("session-1", 60)).toContain("Max-Age=60");
    expect(cookies.buildPlayerSessionCookie("session-1", 60)).not.toContain("Secure");
    expect(cookies.clearPlayerSessionCookie()).not.toContain("Secure");

    mutableEnv.NODE_ENV = "production";
    vi.resetModules();
    cookies = await import("../../src/lib/identity/sessionCookie");

    expect(cookies.buildPlayerSessionCookie("session-1", 60)).toContain("Secure");
    expect(cookies.clearPlayerSessionCookie()).toContain("Secure");
  });
});
