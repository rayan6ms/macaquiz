import { afterEach, describe, expect, it, vi } from "vitest";

const getRoomStateMock = vi.fn();
const normalizeRoomCodeMock = vi.fn((code: string) => code.trim().toUpperCase());

vi.mock("../../src/lib/rooms/engine", () => ({
  getRoomState: getRoomStateMock,
  normalizeRoomCode: normalizeRoomCodeMock,
}));

describe("/api/rooms/[code]/exists", () => {
  afterEach(() => {
    vi.clearAllMocks();
  });

  it("normalizes the room code before lookup", async () => {
    getRoomStateMock.mockResolvedValue({ code: "ABCD" });

    const route = await import("../../src/app/api/rooms/[code]/exists/route");
    const response = await route.GET(new Request("http://localhost/api/rooms/ abcd /exists"), {
      params: Promise.resolve({ code: " abcd " }),
    });

    expect(normalizeRoomCodeMock).toHaveBeenCalledWith(" abcd ");
    expect(getRoomStateMock).toHaveBeenCalledWith("ABCD");
    await expect(response.json()).resolves.toEqual({ exists: true });
  });
});
