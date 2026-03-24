import { createHmac, timingSafeEqual } from "crypto";

export type AdminRole = "viewer" | "editor" | "admin";
export type AdminCapability = "ops:read" | "quiz:read" | "quiz:mutate";

export type AdminIdentity = {
  actor: string;
  role: AdminRole;
  capabilities: AdminCapability[];
  authType: "session" | "machine_token";
  source: string;
};

export type AdminAuthFailureReason =
  | "missing_credentials"
  | "invalid_credentials"
  | "forbidden"
  | "missing_session_secret"
  | "invalid_session";

export type AdminAuthResult =
  | {
      ok: true;
      identity: AdminIdentity;
    }
  | {
      ok: false;
      status: number;
      reason: AdminAuthFailureReason;
      message: string;
    };

type MachineTokenDefinition = {
  envKey: string;
  role: AdminRole;
  capabilities: AdminCapability[];
};

type MachineToken = {
  envKey: string;
  role: AdminRole;
  token: string;
  capabilities: Set<AdminCapability>;
};

type SessionPayload = {
  version: 1;
  sub: string;
  role: AdminRole;
  caps: AdminCapability[];
  iat: number;
  exp: number;
};

type RequestLike = {
  headers: Headers;
  method?: string;
  url?: string;
};

const DEFAULT_SESSION_TTL_SECONDS = 12 * 60 * 60;
const REQUIRED_ROLE_BY_CAPABILITY: Record<AdminCapability, AdminRole> = {
  "ops:read": "viewer",
  "quiz:read": "viewer",
  "quiz:mutate": "editor",
};
const ROLE_RANK: Record<AdminRole, number> = {
  viewer: 1,
  editor: 2,
  admin: 3,
};

const MACHINE_TOKEN_DEFINITIONS: MachineTokenDefinition[] = [
  {
    envKey: "ADMIN_VIEWER_TOKEN",
    role: "viewer",
    capabilities: ["ops:read", "quiz:read"],
  },
  {
    envKey: "ADMIN_EDITOR_TOKEN",
    role: "editor",
    capabilities: ["ops:read", "quiz:read", "quiz:mutate"],
  },
  {
    envKey: "ADMIN_ADMIN_TOKEN",
    role: "admin",
    capabilities: ["ops:read", "quiz:read", "quiz:mutate"],
  },
  {
    envKey: "OPS_ADMIN_TOKEN",
    role: "admin",
    capabilities: ["ops:read"],
  },
  {
    envKey: "QUIZ_BUILDER_ADMIN_TOKEN",
    role: "editor",
    capabilities: ["quiz:read", "quiz:mutate"],
  },
  {
    envKey: "DEBUG_ADMIN_TOKEN",
    role: "admin",
    capabilities: ["ops:read", "quiz:read", "quiz:mutate"],
  },
];

export const ADMIN_SESSION_COOKIE = "mq_admin_session";

function matchToken(expected: string, provided: string) {
  const expectedBuffer = Buffer.from(expected);
  const providedBuffer = Buffer.from(provided);
  if (expectedBuffer.length !== providedBuffer.length) return false;
  return timingSafeEqual(expectedBuffer, providedBuffer);
}

function canRoleAccess(role: AdminRole, requiredRole: AdminRole) {
  return ROLE_RANK[role] >= ROLE_RANK[requiredRole];
}

function getSessionTtlSeconds() {
  const parsed = Number.parseInt(process.env.ADMIN_SESSION_TTL_SECONDS ?? "", 10);
  if (Number.isFinite(parsed) && parsed > 0) return parsed;
  return DEFAULT_SESSION_TTL_SECONDS;
}

function getSessionSecret() {
  return (process.env.ADMIN_SESSION_SECRET ?? "").trim();
}

function getCookie(headers: Headers, key: string) {
  const cookieHeader = headers.get("cookie");
  if (!cookieHeader) return "";

  const pairs = cookieHeader.split(";").map((part) => part.trim());
  for (const pair of pairs) {
    const sep = pair.indexOf("=");
    if (sep <= 0) continue;
    const name = pair.slice(0, sep).trim();
    if (name !== key) continue;
    return decodeURIComponent(pair.slice(sep + 1).trim());
  }
  return "";
}

function signSessionPayload(payloadB64: string, secret: string) {
  return createHmac("sha256", secret).update(payloadB64).digest("base64url");
}

function sanitizeCapabilities(input: unknown) {
  if (!Array.isArray(input)) return [];
  const out = new Set<AdminCapability>();
  for (const entry of input) {
    if (entry === "ops:read" || entry === "quiz:read" || entry === "quiz:mutate") {
      out.add(entry);
    }
  }
  return Array.from(out.values());
}

function parseAndVerifySession(value: string): SessionPayload | null {
  const secret = getSessionSecret();
  if (!secret || !value) return null;

  const parts = value.split(".");
  if (parts.length !== 2) return null;
  const [payloadB64, signature] = parts;
  if (!payloadB64 || !signature) return null;

  const expectedSignature = signSessionPayload(payloadB64, secret);
  if (!matchToken(expectedSignature, signature)) return null;

  let parsed: SessionPayload;
  try {
    parsed = JSON.parse(Buffer.from(payloadB64, "base64url").toString("utf8")) as SessionPayload;
  } catch {
    return null;
  }

  parsed.caps = sanitizeCapabilities(parsed.caps);

  const now = Math.floor(Date.now() / 1000);
  if (
    parsed.version !== 1 ||
    !parsed.sub ||
    !["viewer", "editor", "admin"].includes(parsed.role) ||
    parsed.caps.length === 0 ||
    parsed.exp <= now ||
    parsed.iat > now
  ) {
    return null;
  }

  return parsed;
}

function resolveMachineTokens() {
  const merged = new Map<string, MachineToken>();

  for (const definition of MACHINE_TOKEN_DEFINITIONS) {
    const token = (process.env[definition.envKey] ?? "").trim();
    if (!token) continue;

    const existing = merged.get(token);
    if (existing) {
      if (ROLE_RANK[definition.role] > ROLE_RANK[existing.role]) {
        existing.role = definition.role;
      }
      for (const capability of definition.capabilities) {
        existing.capabilities.add(capability);
      }
      continue;
    }

    merged.set(token, {
      envKey: definition.envKey,
      role: definition.role,
      token,
      capabilities: new Set(definition.capabilities),
    });
  }

  return Array.from(merged.values());
}

function verifyMachineToken(providedToken: string) {
  if (!providedToken) return null;
  const candidates = resolveMachineTokens();
  for (const token of candidates) {
    if (!matchToken(token.token, providedToken)) continue;
    return {
      actor: `machine:${token.envKey.toLowerCase()}`,
      role: token.role,
      authType: "machine_token" as const,
      source: token.envKey,
      capabilities: Array.from(token.capabilities.values()),
    };
  }
  return null;
}

function sessionIdentityFromRequest(request: RequestLike): AdminIdentity | null {
  const rawSession = getCookie(request.headers, ADMIN_SESSION_COOKIE);
  if (!rawSession) return null;
  const session = parseAndVerifySession(rawSession);
  if (!session) return null;
  return {
    actor: session.sub,
    role: session.role,
    capabilities: session.caps,
    authType: "session",
    source: ADMIN_SESSION_COOKIE,
  };
}

function firstForwardedValue(value: string | null) {
  return value?.split(",")[0]?.trim() ?? "";
}

function getRequestOrigin(request: RequestLike) {
  const requestUrl = request.url ? new URL(request.url) : null;
  const host =
    firstForwardedValue(request.headers.get("x-forwarded-host")) ||
    request.headers.get("host")?.trim() ||
    requestUrl?.host ||
    "";
  const protocol =
    firstForwardedValue(request.headers.get("x-forwarded-proto")) ||
    requestUrl?.protocol.replace(/:$/, "") ||
    "";

  if (!host || !protocol) return null;
  return `${protocol}://${host}`;
}

function getSourceOrigin(request: RequestLike) {
  const origin = request.headers.get("origin")?.trim();
  if (origin) return origin;

  const referer = request.headers.get("referer")?.trim();
  if (!referer) return "";

  try {
    return new URL(referer).origin;
  } catch {
    return "";
  }
}

export function authorizeAdminOrigin(
  request: RequestLike
):
  | { ok: true }
  | { ok: false; status: number; reason: "invalid_origin"; message: string } {
  const expectedOrigin = getRequestOrigin(request);
  if (!expectedOrigin) {
    return {
      ok: false,
      status: 403,
      reason: "invalid_origin",
      message: "Origin validation failed.",
    };
  }

  const sourceOrigin = getSourceOrigin(request);
  if (!sourceOrigin) {
    return {
      ok: false,
      status: 403,
      reason: "invalid_origin",
      message: "Origin header is required for this request.",
    };
  }

  if (sourceOrigin !== expectedOrigin) {
    return {
      ok: false,
      status: 403,
      reason: "invalid_origin",
      message: "Cross-origin admin request denied.",
    };
  }

  return { ok: true };
}

export function authorizeAdminSessionMutation(
  request: RequestLike,
  identity: AdminIdentity
): AdminAuthResult {
  if (identity.authType !== "session") {
    return { ok: true, identity };
  }

  const origin = authorizeAdminOrigin(request);
  if (!origin.ok) {
    return {
      ok: false,
      status: origin.status,
      reason: "forbidden",
      message: origin.message,
    };
  }

  return { ok: true, identity };
}

export function extractAdminToken(headers: Headers) {
  const authHeader = headers.get("authorization");
  if (authHeader?.startsWith("Bearer ")) {
    return authHeader.slice("Bearer ".length).trim();
  }
  return (headers.get("x-admin-token") ?? "").trim();
}

export function resolveAdminToken(keys: string[]) {
  for (const key of keys) {
    const value = (process.env[key] ?? "").trim();
    if (value) {
      return value;
    }
  }
  return "";
}

export function validateAdminRequest(headers: Headers, tokenEnvKeys: string[]) {
  const provided = extractAdminToken(headers);
  if (!provided) {
    return { ok: false as const, reason: "invalid" as const };
  }

  for (const key of tokenEnvKeys) {
    const expected = (process.env[key] ?? "").trim();
    if (!expected) continue;
    if (matchToken(expected, provided)) {
      return { ok: true as const };
    }
  }

  return { ok: false as const, reason: "invalid" as const };
}

export function createAdminSession(identity: Pick<AdminIdentity, "actor" | "role" | "capabilities">) {
  const secret = getSessionSecret();
  if (!secret) {
    return {
      ok: false as const,
      status: 503,
      reason: "missing_session_secret" as const,
      message: "Admin session is unavailable.",
    };
  }

  const ttlSeconds = getSessionTtlSeconds();
  const now = Math.floor(Date.now() / 1000);
  const payload: SessionPayload = {
    version: 1,
    sub: identity.actor,
    role: identity.role,
    caps: sanitizeCapabilities(identity.capabilities),
    iat: now,
    exp: now + ttlSeconds,
  };

  if (payload.caps.length === 0) {
    return {
      ok: false as const,
      status: 403,
      reason: "forbidden" as const,
      message: "Insufficient permissions.",
    };
  }

  const payloadB64 = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  const signature = signSessionPayload(payloadB64, secret);
  const value = `${payloadB64}.${signature}`;

  return {
    ok: true as const,
    value,
    ttlSeconds,
    expiresAt: payload.exp,
  };
}

export function clearAdminSessionCookie() {
  const secure = process.env.NODE_ENV === "production";
  return `${ADMIN_SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secure ? "; Secure" : ""}`;
}

export function buildAdminSessionCookie(value: string, ttlSeconds: number) {
  const secure = process.env.NODE_ENV === "production";
  return `${ADMIN_SESSION_COOKIE}=${encodeURIComponent(value)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${ttlSeconds}${secure ? "; Secure" : ""}`;
}

export function getAdminSession(request: RequestLike) {
  const secret = getSessionSecret();
  if (!secret) {
    return {
      ok: false as const,
      status: 503,
      reason: "missing_session_secret" as const,
      message: "Admin session is unavailable.",
    };
  }

  const identity = sessionIdentityFromRequest(request);
  if (!identity) {
    return {
      ok: false as const,
      status: 401,
      reason: "invalid_session" as const,
      message: "No active admin session.",
    };
  }

  return { ok: true as const, identity };
}

export function authenticateMachineToken(
  token: string,
  capability: AdminCapability
): AdminAuthResult {
  const matched = verifyMachineToken(token.trim());
  if (!matched) {
    return {
      ok: false,
      status: 401,
      reason: "invalid_credentials",
      message: "Not authorized.",
    };
  }

  if (!matched.capabilities.includes(capability)) {
    return {
      ok: false,
      status: 403,
      reason: "forbidden",
      message: "Insufficient permissions.",
    };
  }

  if (!canRoleAccess(matched.role, REQUIRED_ROLE_BY_CAPABILITY[capability])) {
    return {
      ok: false,
      status: 403,
      reason: "forbidden",
      message: "Insufficient permissions.",
    };
  }

  return {
    ok: true,
    identity: {
      actor: matched.actor,
      role: matched.role,
      capabilities: matched.capabilities,
      authType: matched.authType,
      source: matched.source,
    },
  };
}

export function authorizeAdminRequest(
  request: RequestLike,
  capability: AdminCapability
): AdminAuthResult {
  const requiredRole = REQUIRED_ROLE_BY_CAPABILITY[capability];
  const sessionIdentity = sessionIdentityFromRequest(request);

  if (sessionIdentity) {
    if (!sessionIdentity.capabilities.includes(capability) || !canRoleAccess(sessionIdentity.role, requiredRole)) {
      return {
        ok: false,
        status: 403,
        reason: "forbidden",
        message: "Insufficient permissions.",
      };
    }

    return {
      ok: true,
      identity: sessionIdentity,
    };
  }

  const token = extractAdminToken(request.headers);
  if (!token) {
    return {
      ok: false,
      status: 401,
      reason: "missing_credentials",
      message: "Not authorized.",
    };
  }

  return authenticateMachineToken(token, capability);
}
