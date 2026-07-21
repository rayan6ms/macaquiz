import { vi } from "vitest";

type MediaListener = (event: MediaQueryListEvent) => void;
type MutableMediaQueryList = MediaQueryList & { _setMatches: (next: boolean) => void };

let reducedMotion = false;
let objectUrlCounter = 0;
const mediaListeners = new Set<MediaListener>();
const mediaQueries = new Set<MutableMediaQueryList>();
const localStorageValues = new Map<string, string>();
const sessionStorageValues = new Map<string, string>();

function createStorage(values: Map<string, string>): Storage {
  return {
    get length() {
      return values.size;
    },
    clear() {
      values.clear();
    },
    getItem(key: string) {
      return values.get(key) ?? null;
    },
    key(index: number) {
      return Array.from(values.keys())[index] ?? null;
    },
    removeItem(key: string) {
      values.delete(key);
    },
    setItem(key: string, value: string) {
      values.set(key, String(value));
    },
  };
}

function createMediaQueryList(query: string): MutableMediaQueryList {
  let matches = query === "(prefers-reduced-motion: reduce)" ? reducedMotion : false;

  const mediaQueryList = {
    get matches() {
      return matches;
    },
    media: query,
    onchange: null,
    addListener(listener: MediaListener) {
      mediaListeners.add(listener);
    },
    removeListener(listener: MediaListener) {
      mediaListeners.delete(listener);
    },
    addEventListener(type: string, listener: EventListenerOrEventListenerObject) {
      if (type !== "change") return;
      if (typeof listener === "function") {
        mediaListeners.add(listener as MediaListener);
      }
    },
    removeEventListener(type: string, listener: EventListenerOrEventListenerObject) {
      if (type !== "change") return;
      if (typeof listener === "function") {
        mediaListeners.delete(listener as MediaListener);
      }
    },
    dispatchEvent(event: Event) {
      mediaListeners.forEach((listener) => {
        listener(event as MediaQueryListEvent);
      });
      return true;
    },
    _setMatches(next: boolean) {
      matches = next;
    },
  } as MutableMediaQueryList;

  mediaQueries.add(mediaQueryList);
  return mediaQueryList;
}

function defineGlobal(name: string, value: unknown) {
  Object.defineProperty(globalThis, name, {
    configurable: true,
    writable: true,
    value,
  });
}

function defineWindow(name: string, value: unknown) {
  Object.defineProperty(window, name, {
    configurable: true,
    writable: true,
    value,
  });
}

class MockResizeObserver {
  observe = vi.fn();
  unobserve = vi.fn();
  disconnect = vi.fn();
}

class MockIntersectionObserver {
  observe = vi.fn();
  unobserve = vi.fn();
  disconnect = vi.fn();
  takeRecords = vi.fn(() => []);
  root = null;
  rootMargin = "0px";
  thresholds = [0];
}

class MockAudio {
  currentTime = 0;
  src: string;

  constructor(src = "") {
    this.src = src;
  }

  play = vi.fn().mockResolvedValue(undefined);
  pause = vi.fn();
}

class MockAudioContext {
  currentTime = 0;
  destination = {};

  createOscillator() {
    return {
      type: "sine",
      frequency: {
        setValueAtTime: vi.fn(),
      },
      connect: vi.fn(),
      start: vi.fn(),
      stop: vi.fn(),
    };
  }

  createGain() {
    return {
      gain: {
        setValueAtTime: vi.fn(),
        exponentialRampToValueAtTime: vi.fn(),
      },
      connect: vi.fn(),
    };
  }
}

export function installBrowserMocks() {
  if (typeof window === "undefined") return;

  // Node 25 exposes an incomplete Storage object when --localstorage-file has
  // no path. JSDOM tests need the browser Storage contract in that runtime.
  if (typeof window.localStorage?.getItem !== "function") {
    defineWindow("localStorage", createStorage(localStorageValues));
  }
  if (typeof window.sessionStorage?.getItem !== "function") {
    defineWindow("sessionStorage", createStorage(sessionStorageValues));
  }

  defineWindow(
    "matchMedia",
    vi.fn((query: string) => createMediaQueryList(query))
  );
  defineWindow("scrollTo", vi.fn());
  defineGlobal("ResizeObserver", MockResizeObserver);
  defineGlobal("IntersectionObserver", MockIntersectionObserver);
  defineGlobal("Audio", MockAudio);
  defineGlobal("AudioContext", MockAudioContext);
  defineWindow("Audio", MockAudio);
  defineWindow("AudioContext", MockAudioContext);
  defineWindow("webkitAudioContext", MockAudioContext);

  Object.defineProperty(URL, "createObjectURL", {
    configurable: true,
    writable: true,
    value: vi.fn(() => {
      objectUrlCounter += 1;
      return `blob:mock-${objectUrlCounter}`;
    }),
  });

  Object.defineProperty(URL, "revokeObjectURL", {
    configurable: true,
    writable: true,
    value: vi.fn(),
  });
}

export function setReducedMotionPreference(next: boolean) {
  reducedMotion = next;
  mediaQueries.forEach((query) => {
    if (query.media === "(prefers-reduced-motion: reduce)") {
      query._setMatches(next);
    }
  });

  const event = {
    matches: reducedMotion,
    media: "(prefers-reduced-motion: reduce)",
  } as MediaQueryListEvent;

  mediaListeners.forEach((listener) => listener(event));
}

export function resetBrowserMocks() {
  if (typeof window === "undefined") return;

  reducedMotion = false;
  objectUrlCounter = 0;
  mediaListeners.clear();
  mediaQueries.clear();
  localStorageValues.clear();
  sessionStorageValues.clear();
}
