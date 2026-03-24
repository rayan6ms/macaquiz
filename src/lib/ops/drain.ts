const DEFAULT_GRACE_MS = Math.max(
  5_000,
  Number.parseInt(process.env.DRAIN_DEFAULT_GRACE_MS ?? "30000", 10)
);

type DrainState = {
  enabled: boolean;
  reason: string;
  graceMs: number;
  startedAt: number | null;
  forceDisconnectIssuedAt: number | null;
  updatedAt: number;
  activeSocketIds: Set<string>;
};

const state: DrainState = {
  enabled: false,
  reason: "",
  graceMs: DEFAULT_GRACE_MS,
  startedAt: null,
  forceDisconnectIssuedAt: null,
  updatedAt: Date.now(),
  activeSocketIds: new Set<string>(),
};

export function enableDrain(input?: { reason?: string; graceMs?: number }, now = Date.now()) {
  state.enabled = true;
  state.reason = (input?.reason ?? "manual").trim() || "manual";
  state.graceMs = Math.max(5_000, Math.round(input?.graceMs ?? DEFAULT_GRACE_MS));
  state.startedAt = now;
  state.forceDisconnectIssuedAt = null;
  state.updatedAt = now;
}

export function disableDrain(now = Date.now()) {
  state.enabled = false;
  state.reason = "";
  state.startedAt = null;
  state.forceDisconnectIssuedAt = null;
  state.updatedAt = now;
}

export function isDrainEnabled() {
  return state.enabled;
}

export function shouldForceDrainDisconnect(now = Date.now()) {
  if (!state.enabled || state.startedAt === null) {
    return false;
  }
  return now >= state.startedAt + state.graceMs;
}

export function markDrainForceDisconnectIssued(now = Date.now()) {
  if (state.forceDisconnectIssuedAt === null) {
    state.forceDisconnectIssuedAt = now;
    state.updatedAt = now;
  }
}

export function trackSocketConnected(socketId: string) {
  state.activeSocketIds.add(socketId);
  state.updatedAt = Date.now();
}

export function trackSocketDisconnected(socketId: string) {
  state.activeSocketIds.delete(socketId);
  state.updatedAt = Date.now();
}

export function getDrainStateSnapshot(now = Date.now()) {
  const startedAt = state.startedAt;
  const graceEndsAt = startedAt !== null ? startedAt + state.graceMs : null;
  const shouldDisconnectExistingSockets = shouldForceDrainDisconnect(now);
  return {
    enabled: state.enabled,
    reason: state.reason || null,
    graceMs: state.graceMs,
    startedAt,
    forceDisconnectIssuedAt: state.forceDisconnectIssuedAt,
    updatedAt: state.updatedAt,
    graceEndsAt,
    elapsedMs: startedAt !== null ? Math.max(0, now - startedAt) : 0,
    remainingGraceMs:
      startedAt !== null ? Math.max(0, startedAt + state.graceMs - now) : 0,
    activeSockets: state.activeSocketIds.size,
    mode: !state.enabled ? "idle" : shouldDisconnectExistingSockets ? "forced" : "grace",
    shouldRejectNewConnections: state.enabled,
    shouldDisconnectExistingSockets,
  };
}

export function resetDrainStateForTests(now = Date.now()) {
  state.enabled = false;
  state.reason = "";
  state.startedAt = null;
  state.forceDisconnectIssuedAt = null;
  state.updatedAt = now;
  state.activeSocketIds.clear();
}
