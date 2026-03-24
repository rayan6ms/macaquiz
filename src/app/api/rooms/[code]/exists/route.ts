import { NextResponse } from "next/server";
import { getRoomState, normalizeRoomCode } from "../../../../../lib/rooms/engine";

export async function GET(
  _req: Request,
  context: { params: Promise<{ code: string }> }
) {
  const { code: rawCode } = await context.params;
  const code = normalizeRoomCode(rawCode);
  const state = await getRoomState(code);

  return NextResponse.json({ exists: Boolean(state) });
}
