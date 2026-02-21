import { getSession } from "../rooms/engine";
import { getPlayerSessionId } from "./sessionCookie";
import { getIdentitySession, getPlayerProfileSummary } from "./service";

export type RequestPlayerContext = {
  playerId: string;
  userId: string | null;
  isAuthenticated: boolean;
  sessionId: string | null;
};

export async function resolveRequestPlayerContext(
  headers: Headers
): Promise<RequestPlayerContext | null> {
  const sessionId = getPlayerSessionId(headers);
  if (sessionId) {
    const resolvedSession = await getIdentitySession(sessionId);
    if (resolvedSession) {
      return {
        playerId: resolvedSession.identity.playerId,
        userId: resolvedSession.user.id,
        isAuthenticated: true,
        sessionId,
      };
    }
  }

  const token = (headers.get("x-player-token") ?? "").trim();
  if (!token) {
    return null;
  }

  const playerSession = await getSession(token);
  const summary = await getPlayerProfileSummary(playerSession.playerId);

  return {
    playerId: summary.playerId,
    userId: summary.user?.id ?? null,
    isAuthenticated: Boolean(summary.user),
    sessionId: null,
  };
}
