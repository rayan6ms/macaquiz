import "@testing-library/jest-dom/vitest";
import { cleanup } from "@testing-library/react";
import { afterEach, beforeEach, vi } from "vitest";
import { installBrowserMocks, resetBrowserMocks } from "./helpers/browser";
import { resetMockNextNavigation } from "./helpers/nextNavigation";
import { resetStorage } from "./helpers/storage";

Reflect.set(process.env, "NODE_ENV", "development");
Reflect.set(process.env, "LOG_LEVEL", "error");

beforeEach(() => {
  vi.restoreAllMocks();
  installBrowserMocks();

  if (typeof globalThis.fetch === "function") {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(null, { status: 404 }));
  } else {
    Reflect.set(
      globalThis,
      "fetch",
      vi.fn().mockResolvedValue(new Response(null, { status: 404 }))
    );
  }
});

afterEach(() => {
  if (typeof document !== "undefined") {
    cleanup();
  }

  resetStorage();
  resetBrowserMocks();
  resetMockNextNavigation();
  vi.useRealTimers();
  vi.clearAllMocks();
});
