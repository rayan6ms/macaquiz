import { NextResponse, type NextRequest } from "next/server";
import { getOpsMetricsSnapshot } from "../../../../lib/ops/metrics";
import { authorizeAdminRequest } from "../../../../lib/ops/adminAuth";
import { roomStore } from "../../../../lib/rooms/store";

export async function GET(req: NextRequest) {
  const auth = authorizeAdminRequest(req, "ops:read");
  if (!auth.ok) {
    return new NextResponse("Not found", { status: 404 });
  }

  const rooms = await roomStore.listRooms();
  const totalPlayers = rooms.reduce((sum, room) => sum + room.players.length, 0);
  const connectedPlayers = rooms.reduce(
    (sum, room) => sum + room.players.filter((player) => player.connected).length,
    0
  );
  const info = await roomStore.getInfo();

  return NextResponse.json({
    activeRooms: rooms.length,
    totalPlayers,
    connectedPlayers,
    store: info.kind,
    redis: { connected: info.redisConnected },
    metrics: getOpsMetricsSnapshot(),
    build: process.env.BUILD_HASH ?? process.env.VERCEL_GIT_COMMIT_SHA ?? null,
    timestamp: new Date().toISOString(),
  });
}
