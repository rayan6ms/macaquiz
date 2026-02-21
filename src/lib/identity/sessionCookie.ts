export const PLAYER_SESSION_COOKIE = "mq_player_session";

function getCookie(headers: Headers, key: string) {
  const cookieHeader = headers.get("cookie");
  if (!cookieHeader) return "";

  for (const pair of cookieHeader.split(";")) {
    const trimmed = pair.trim();
    const sep = trimmed.indexOf("=");
    if (sep <= 0) continue;
    const name = trimmed.slice(0, sep).trim();
    if (name !== key) continue;
    return decodeURIComponent(trimmed.slice(sep + 1).trim());
  }

  return "";
}

export function getPlayerSessionId(headers: Headers) {
  return getCookie(headers, PLAYER_SESSION_COOKIE);
}

export function buildPlayerSessionCookie(sessionId: string, ttlSeconds: number) {
  const secure = process.env.NODE_ENV === "production";
  return `${PLAYER_SESSION_COOKIE}=${encodeURIComponent(sessionId)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${ttlSeconds}${secure ? "; Secure" : ""}`;
}

export function clearPlayerSessionCookie() {
  const secure = process.env.NODE_ENV === "production";
  return `${PLAYER_SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secure ? "; Secure" : ""}`;
}
