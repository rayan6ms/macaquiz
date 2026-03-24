import { randomUUID } from "crypto";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { NextRequest } from "next/server";
import { GET } from "../../src/app/api/debug/status/route";
import { createRoom } from "../../src/lib/rooms/engine";
import { roomStore } from "../../src/lib/rooms/store";

async function clearRooms() {
  const codes = await roomStore.listRoomCodes();
  await Promise.all(codes.map((code) => roomStore.deleteRoom(code)));
}

beforeEach(async () => {
  await clearRooms();
  delete process.env.OPS_ADMIN_TOKEN;
  delete process.env.DEBUG_ADMIN_TOKEN;
});

afterEach(async () => {
  await clearRooms();
  delete process.env.OPS_ADMIN_TOKEN;
  delete process.env.DEBUG_ADMIN_TOKEN;
});

describe("debug status endpoint", () => {
  it("returns 404 when no valid admin token is provided", async () => {
    const response = await GET(
      new Request("http://localhost/api/debug/status") as unknown as NextRequest
    );

    expect(response.status).toBe(404);
  });

  it("returns operational metrics when authorized", async () => {
    process.env.OPS_ADMIN_TOKEN = "ops-test-token";

    const create = await createRoom(randomUUID(), "Host");
    expect(create.ok).toBe(true);

    const response = await GET(
      new Request("http://localhost/api/debug/status", {
        headers: {
          Authorization: "Bearer ops-test-token",
        },
      }) as unknown as NextRequest
    );

    expect(response.status).toBe(200);
    const payload = await response.json();

    expect(payload.activeRooms).toBe(1);
    expect(payload.totalPlayers).toBe(1);
    expect(payload.metrics).toBeTruthy();
    expect(payload.analytics).toBeTruthy();
    expect(payload.slo).toBeTruthy();
    expect(payload.drain).toBeTruthy();
    expect(payload.drain.mode).toBe("idle");
    expect(payload.metrics.reconnects).toBeTruthy();
    expect(Array.isArray(payload.metrics.socketEvents.byEvent)).toBe(true);
  });
});
