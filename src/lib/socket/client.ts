"use client";

import { io, type Socket } from "socket.io-client";
import type {
  AuthAck,
  AuthHello,
  ClientToServerEvents,
  ServerToClientEvents,
} from "../realtime/events";

const TOKEN_KEY = "mq_player_token";
const NICKNAME_KEY = "mq_nickname";
const ROOM_CODE_KEY = "mq_room_code";

let socket: Socket<ServerToClientEvents, ClientToServerEvents> | null = null;
let authInFlight: Promise<AuthAck> | null = null;

function randomToken() {
  if (typeof window !== "undefined") {
    const c = window.crypto;
    if (c?.randomUUID) return c.randomUUID();
    if (c?.getRandomValues) {
      const bytes = new Uint8Array(16);
      c.getRandomValues(bytes);
      bytes[6] = (bytes[6] & 0x0f) | 0x40;
      bytes[8] = (bytes[8] & 0x3f) | 0x80;
      const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
      return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
    }
  }
  return `token_${Math.random().toString(36).slice(2)}_${Date.now().toString(36)}`;
}

export function getStoredToken() {
  if (typeof window === "undefined") return "";
  const existing = window.localStorage.getItem(TOKEN_KEY);
  if (existing) return existing;
  const token = randomToken();
  window.localStorage.setItem(TOKEN_KEY, token);
  return token;
}

export function peekStoredToken() {
  if (typeof window === "undefined") return "";
  return window.localStorage.getItem(TOKEN_KEY) ?? "";
}

export function getStoredNickname() {
  if (typeof window === "undefined") return "";
  return window.localStorage.getItem(NICKNAME_KEY) ?? "";
}

export function setStoredNickname(nickname: string) {
  if (typeof window === "undefined") return;
  window.localStorage.setItem(NICKNAME_KEY, nickname);
}

export function getStoredRoomCode() {
  if (typeof window === "undefined") return "";
  return window.localStorage.getItem(ROOM_CODE_KEY) ?? "";
}

export function setStoredRoomCode(code: string) {
  if (typeof window === "undefined") return;
  if (!code) {
    window.localStorage.removeItem(ROOM_CODE_KEY);
    return;
  }
  window.localStorage.setItem(ROOM_CODE_KEY, code);
}

function buildAuthPayload(overrides?: Partial<AuthHello>): AuthHello {
  return {
    playerToken: getStoredToken(),
    code: getStoredRoomCode() || undefined,
    nickname: getStoredNickname() || undefined,
    ...overrides,
  };
}

export function getSocket() {
  if (!socket) {
    socket = io({
      path: "/api/socket",
      transports: ["websocket", "polling"],
      autoConnect: true,
      reconnection: true,
    });

    socket.on("auth:ack", (payload) => {
      if (payload.playerToken) {
        if (typeof window !== "undefined") {
          window.localStorage.setItem(TOKEN_KEY, payload.playerToken);
        }
      }
      if (payload.code) {
        setStoredRoomCode(payload.code);
      }
    });

    socket.on("room:created", (payload) => {
      if (payload.code) {
        setStoredRoomCode(payload.code);
      }
    });

    socket.on("room:joined", (payload) => {
      if (payload.code) {
        setStoredRoomCode(payload.code);
      }
    });

    socket.on("connect", () => {
      void requestAuth();
    });
  }
  return socket;
}

export async function requestAuth(overrides?: Partial<AuthHello>) {
  if (authInFlight) {
    if (!overrides || Object.keys(overrides).length === 0) return authInFlight;
    await authInFlight;
  }
  const s = getSocket();
  authInFlight = new Promise((resolve) => {
    const payload = buildAuthPayload(overrides);
    s.emit("auth:hello", payload, (res) => {
      authInFlight = null;
      if (res.code) setStoredRoomCode(res.code);
      resolve(res);
    });
  });
  return authInFlight;
}

export async function connectSocket(overrides?: Partial<AuthHello>) {
  await fetch("/api/socket");
  const s = getSocket();
  if (!s.connected) {
    await new Promise<void>((resolve) => {
      s.once("connect", () => resolve());
      s.connect();
    });
  }
  await requestAuth(overrides);
  return s;
}

export function subscribe<Event extends keyof ServerToClientEvents & string>(
  event: Event,
  handler: ServerToClientEvents[Event]
) {
  const s = getSocket();

  type LooseSocket = {
    on: (event: string, listener: (...args: unknown[]) => void) => void;
    off: (event: string, listener: (...args: unknown[]) => void) => void;
  };

  const loose = s as unknown as LooseSocket;
  const listener = handler as unknown as (...args: unknown[]) => void;

  loose.on(event, listener);

  return () => {
    loose.off(event, listener);
  };
}

export function subscribeConnectionStatus(
  onChange: (status: "connected" | "reconnecting" | "disconnected") => void
) {
  const s = getSocket();

  onChange(s.connected ? "connected" : "disconnected");

  const handleConnect = () => onChange("connected");

  const handleDisconnect = (reason: string) => {
    if (reason === "io client disconnect") onChange("disconnected");
    else onChange("reconnecting");
  };

  const handleReconnectAttempt = () => onChange("reconnecting");
  const handleReconnect = () => onChange("connected");
  const handleConnectError = () => onChange("reconnecting");

  s.on("connect", handleConnect);
  s.on("disconnect", handleDisconnect);
  s.io.on("reconnect_attempt", handleReconnectAttempt);
  s.io.on("reconnect", handleReconnect);
  s.on("connect_error", handleConnectError);

  return () => {
    s.off("connect", handleConnect);
    s.off("disconnect", handleDisconnect);
    s.io.off("reconnect_attempt", handleReconnectAttempt);
    s.io.off("reconnect", handleReconnect);
    s.off("connect_error", handleConnectError);
  };
}
