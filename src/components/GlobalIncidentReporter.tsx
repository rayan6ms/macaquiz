"use client";

import { useEffect, useRef } from "react";
import { usePathname } from "next/navigation";
import { useI18n } from "../lib/i18n/provider";

const DEDUPE_WINDOW_MS = 30_000;

function getErrorMessage(error: unknown) {
  if (error instanceof Error) return error.message;
  if (typeof error === "string") return error;
  if (error && typeof error === "object" && "message" in error && typeof error.message === "string") {
    return error.message;
  }
  return "Unknown client error";
}

function getErrorStack(error: unknown) {
  if (error instanceof Error) return error.stack ?? null;
  if (error && typeof error === "object" && "stack" in error && typeof error.stack === "string") {
    return error.stack;
  }
  return null;
}

export default function GlobalIncidentReporter() {
  const pathname = usePathname();
  const { locale } = useI18n();
  const recentFingerprints = useRef<Map<string, number>>(new Map());

  useEffect(() => {
    function shouldSend(fingerprint: string) {
      const now = Date.now();
      for (const [entry, timestamp] of recentFingerprints.current.entries()) {
        if (now - timestamp > DEDUPE_WINDOW_MS) {
          recentFingerprints.current.delete(entry);
        }
      }

      const existing = recentFingerprints.current.get(fingerprint);
      if (existing && now - existing < DEDUPE_WINDOW_MS) {
        return false;
      }

      recentFingerprints.current.set(fingerprint, now);
      return true;
    }

    async function sendIncident(event: string, message: string, context: Record<string, unknown>) {
      const fingerprint = `${event}:${message}:${pathname}`;
      if (!shouldSend(fingerprint)) return;

      try {
        await fetch("/api/incidents", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            source: "client",
            event,
            message,
            pagePath: pathname,
            context: {
              locale,
              href: typeof window === "undefined" ? pathname : window.location.href,
              ...context,
            },
          }),
        });
      } catch {
      }
    }

    function handleWindowError(event: ErrorEvent) {
      const message = event.message || getErrorMessage(event.error);
      void sendIncident("client_runtime_error", message, {
        stack: getErrorStack(event.error),
        filename: event.filename || null,
        line: event.lineno || null,
        column: event.colno || null,
      });
    }

    function handleUnhandledRejection(event: PromiseRejectionEvent) {
      const message = getErrorMessage(event.reason);
      void sendIncident("client_unhandled_rejection", message, {
        stack: getErrorStack(event.reason),
      });
    }

    window.addEventListener("error", handleWindowError);
    window.addEventListener("unhandledrejection", handleUnhandledRejection);

    return () => {
      window.removeEventListener("error", handleWindowError);
      window.removeEventListener("unhandledrejection", handleUnhandledRejection);
    };
  }, [locale, pathname]);

  return null;
}
