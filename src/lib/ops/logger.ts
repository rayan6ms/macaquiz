import { recordIncident } from "./reportingStore";

const REDACTED = "[redacted]";
const REDACT_KEYS = [
  "authorization",
  "cookie",
  "token",
  "secret",
  "password",
  "set-cookie",
  "x-admin-token",
  "api-key",
];

const MAX_DEPTH = 6;
const MAX_ARRAY_ITEMS = 30;
const MAX_STRING_LENGTH = 400;

type LogLevel = "debug" | "info" | "warn" | "error";

function shouldRedact(key: string) {
  const lowered = key.toLowerCase();
  return REDACT_KEYS.some((candidate) => lowered.includes(candidate));
}

function sanitize(value: unknown, depth = 0, keyHint?: string): unknown {
  if (keyHint && shouldRedact(keyHint)) {
    return REDACTED;
  }

  if (value === null || value === undefined) {
    return value;
  }

  if (typeof value === "string") {
    if (value.length <= MAX_STRING_LENGTH) return value;
    return `${value.slice(0, MAX_STRING_LENGTH)}...(truncated)`;
  }

  if (typeof value === "number" || typeof value === "boolean") {
    return value;
  }

  if (value instanceof Error) {
    return {
      name: value.name,
      message: value.message,
      stack: value.stack?.split("\n").slice(0, 6).join("\n"),
    };
  }

  if (depth >= MAX_DEPTH) {
    return "[max-depth]";
  }

  if (Array.isArray(value)) {
    return value.slice(0, MAX_ARRAY_ITEMS).map((entry) => sanitize(entry, depth + 1));
  }

  if (typeof value === "object") {
    const output: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
      output[key] = sanitize(entry, depth + 1, key);
    }
    return output;
  }

  return String(value);
}

function shouldLog(level: LogLevel) {
  const configured = (process.env.LOG_LEVEL ?? "info").toLowerCase();
  const ranking: Record<LogLevel, number> = {
    debug: 10,
    info: 20,
    warn: 30,
    error: 40,
  };
  const threshold = (configured in ranking ? configured : "info") as LogLevel;
  return ranking[level] >= ranking[threshold];
}

export function logStructured(level: LogLevel, event: string, context?: Record<string, unknown>) {
  if (!shouldLog(level)) return;
  const sanitizedContext = sanitize(context ?? {});
  const sanitizedRecord =
    typeof sanitizedContext === "object" && sanitizedContext !== null
      ? (sanitizedContext as Record<string, unknown>)
      : { context: sanitizedContext };
  const payload = {
    ts: new Date().toISOString(),
    level,
    event,
    ...sanitizedRecord,
  };

  const line = JSON.stringify(payload);
  if (level === "error") {
    try {
      const incidentMessage =
        typeof sanitizedRecord.message === "string"
          ? sanitizedRecord.message
          : typeof sanitizedRecord.error === "object" &&
              sanitizedRecord.error &&
              "message" in sanitizedRecord.error &&
              typeof sanitizedRecord.error.message === "string"
            ? sanitizedRecord.error.message
            : event;

      recordIncident({
        source: "server",
        event,
        message: incidentMessage,
        context: sanitizedRecord,
      });
    } catch {
    }

    console.error(line);
    return;
  }
  if (level === "warn") {
    console.warn(line);
    return;
  }
  console.log(line);
}

export const opsLogger = {
  debug: (event: string, context?: Record<string, unknown>) =>
    logStructured("debug", event, context),
  info: (event: string, context?: Record<string, unknown>) =>
    logStructured("info", event, context),
  warn: (event: string, context?: Record<string, unknown>) =>
    logStructured("warn", event, context),
  error: (event: string, context?: Record<string, unknown>) =>
    logStructured("error", event, context),
};
