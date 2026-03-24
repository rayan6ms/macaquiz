import { describe, expect, it } from "vitest";
import { createRoomSocketTracker } from "../../src/lib/socket/roomSocketTracker";

describe("room socket tracker", () => {
  it("tracks incremental room membership by socket id", () => {
    const tracker = createRoomSocketTracker();

    tracker.setSocketRoom("socket-1", "ABCD");
    tracker.setSocketRoom("socket-2", "ABCD");
    tracker.setSocketRoom("socket-3", "WXYZ");

    expect(tracker.getRoomSocketCount("ABCD")).toBe(2);
    expect(tracker.getRoomSocketCount("WXYZ")).toBe(1);
    expect(tracker.getTrackedRoomCodes().sort()).toEqual(["ABCD", "WXYZ"]);
  });

  it("moves sockets between rooms and removes empty room counts", () => {
    const tracker = createRoomSocketTracker();

    tracker.setSocketRoom("socket-1", "ABCD");
    tracker.setSocketRoom("socket-1", "WXYZ");

    expect(tracker.getRoomSocketCount("ABCD")).toBe(0);
    expect(tracker.getRoomSocketCount("WXYZ")).toBe(1);
    expect(tracker.getTrackedRoomCodes()).toEqual(["WXYZ"]);

    tracker.clearSocket("socket-1");

    expect(tracker.getRoomSocketCount("WXYZ")).toBe(0);
    expect(tracker.getTrackedRoomCodes()).toEqual([]);
  });
});
