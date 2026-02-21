import type { NextApiRequest, NextApiResponse } from "next";
import { getRoomState, normalizeRoomCode } from "../../../../lib/rooms/engine";

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== "GET") {
    res.status(405).json({ ok: false });
    return;
  }

  const raw = String(req.query.code ?? "");
  const code = normalizeRoomCode(raw);

  const state = await getRoomState(code);

  res.status(200).json({ exists: Boolean(state) });
}
