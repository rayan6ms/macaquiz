"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";

const PREFS_KEY = "mq_ui_prefs_v1";

export type MotionPreference = "system" | "full" | "reduced" | "off";

type StoredPrefs = {
  motionPreference: MotionPreference;
  audioEnabled: boolean;
  clickAudioEnabled: boolean;
  hostTipsDismissed: boolean;
  playerTipsDismissed: boolean;
};

type UiPreferencesContextValue = {
  motionPreference: MotionPreference;
  effectiveMotion: "full" | "reduced" | "off";
  setMotionPreference: (next: MotionPreference) => void;
  audioEnabled: boolean;
  setAudioEnabled: (next: boolean) => void;
  clickAudioEnabled: boolean;
  setClickAudioEnabled: (next: boolean) => void;
  hostTipsDismissed: boolean;
  dismissHostTips: () => void;
  playerTipsDismissed: boolean;
  dismissPlayerTips: () => void;
  playSfx: (tone?: "soft" | "success" | "warning") => void;
};

const DEFAULT_PREFS: StoredPrefs = {
  motionPreference: "system",
  audioEnabled: true,
  clickAudioEnabled: true,
  hostTipsDismissed: false,
  playerTipsDismissed: false,
};

const UiPreferencesContext = createContext<UiPreferencesContextValue | null>(null);

function readPrefs(): StoredPrefs {
  if (typeof window === "undefined") return DEFAULT_PREFS;
  try {
    const raw = window.localStorage.getItem(PREFS_KEY);
    if (!raw) return DEFAULT_PREFS;
    const parsed = JSON.parse(raw) as Partial<StoredPrefs>;
    return {
      motionPreference:
        parsed.motionPreference === "full" ||
        parsed.motionPreference === "reduced" ||
        parsed.motionPreference === "off"
          ? parsed.motionPreference
          : "system",
      audioEnabled: parsed.audioEnabled ?? true,
      clickAudioEnabled: parsed.clickAudioEnabled ?? true,
      hostTipsDismissed: parsed.hostTipsDismissed ?? false,
      playerTipsDismissed: parsed.playerTipsDismissed ?? false,
    };
  } catch {
    return DEFAULT_PREFS;
  }
}

function resolveMotion(preference: MotionPreference, prefersReduced: boolean) {
  if (preference === "full") return "full" as const;
  if (preference === "reduced") return "reduced" as const;
  if (preference === "off") return "off" as const;
  return prefersReduced ? ("reduced" as const) : ("full" as const);
}

export function UiPreferencesProvider({ children }: { children: React.ReactNode }) {
  const [prefs, setPrefs] = useState<StoredPrefs>(() => readPrefs());
  const [prefersReducedMotion, setPrefersReducedMotion] = useState(() => {
    if (typeof window === "undefined") return false;
    return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  });
  const audioCtxRef = useRef<AudioContext | null>(null);
  const clickAudioRef = useRef<HTMLAudioElement | null>(null);
  const {
    motionPreference,
    audioEnabled,
    clickAudioEnabled,
    hostTipsDismissed,
    playerTipsDismissed,
  } = prefs;

  const setMotionPreference = useCallback((next: MotionPreference) => {
    setPrefs((prev) => ({ ...prev, motionPreference: next }));
  }, []);

  const setAudioEnabled = useCallback((next: boolean) => {
    setPrefs((prev) => ({ ...prev, audioEnabled: next }));
  }, []);
  const setClickAudioEnabled = useCallback((next: boolean) => {
    setPrefs((prev) => ({ ...prev, clickAudioEnabled: next }));
  }, []);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const query = window.matchMedia("(prefers-reduced-motion: reduce)");
    const update = () => setPrefersReducedMotion(query.matches);
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);

  useEffect(() => {
    if (typeof window === "undefined") return;
    window.localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
  }, [prefs]);

  const effectiveMotion = useMemo(
    () => resolveMotion(motionPreference, prefersReducedMotion),
    [motionPreference, prefersReducedMotion]
  );

  useEffect(() => {
    document.documentElement.dataset.motion = effectiveMotion;
  }, [effectiveMotion]);

  useEffect(() => {
    if (typeof window === "undefined") return;

    const handleButtonClick = (event: MouseEvent) => {
      if (!clickAudioEnabled) return;
      if (audioEnabled === false) return;

      const target = event.target;
      if (!(target instanceof Element)) return;
      const button = target.closest("button");
      if (!button) return;
      if (button.closest("[data-click-sfx='off']")) return;

      const audio = clickAudioRef.current ?? new Audio("/sfx/click.mp3");
      clickAudioRef.current = audio;
      audio.currentTime = 0;
      void audio.play().catch(() => {});
    };

    window.addEventListener("click", handleButtonClick, { capture: true });
    return () => {
      window.removeEventListener("click", handleButtonClick, { capture: true });
    };
  }, [audioEnabled, clickAudioEnabled]);

  const dismissHostTips = useCallback(() => {
    setPrefs((prev) => ({ ...prev, hostTipsDismissed: true }));
  }, []);
  const dismissPlayerTips = useCallback(() => {
    setPrefs((prev) => ({ ...prev, playerTipsDismissed: true }));
  }, []);

  const playSfx = useCallback(
    (tone: "soft" | "success" | "warning" = "soft") => {
      if (!audioEnabled) return;
      if (typeof window === "undefined") return;
      const maybeWindow = window as typeof window & {
        webkitAudioContext?: typeof AudioContext;
      };
      const AudioCtor = maybeWindow.AudioContext ?? maybeWindow.webkitAudioContext;
      if (!AudioCtor) return;
      const ctx = audioCtxRef.current ?? new AudioCtor();
      audioCtxRef.current = ctx;
      const now = ctx.currentTime;

      const oscillator = ctx.createOscillator();
      const gain = ctx.createGain();
      oscillator.connect(gain);
      gain.connect(ctx.destination);

      const settings =
        tone === "success"
          ? { freq: 880, time: 0.1 }
          : tone === "warning"
            ? { freq: 240, time: 0.14 }
            : { freq: 620, time: 0.06 };

      oscillator.type = "sine";
      oscillator.frequency.setValueAtTime(settings.freq, now);
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.exponentialRampToValueAtTime(0.03, now + 0.01);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + settings.time);
      oscillator.start(now);
      oscillator.stop(now + settings.time + 0.01);
    },
    [audioEnabled]
  );

  const value = useMemo(
    () => ({
      motionPreference,
      effectiveMotion,
      setMotionPreference,
      audioEnabled,
      setAudioEnabled,
      clickAudioEnabled,
      setClickAudioEnabled,
      hostTipsDismissed,
      dismissHostTips,
      playerTipsDismissed,
      dismissPlayerTips,
      playSfx,
    }),
    [
      motionPreference,
      effectiveMotion,
      setMotionPreference,
      audioEnabled,
      setAudioEnabled,
      clickAudioEnabled,
      setClickAudioEnabled,
      hostTipsDismissed,
      dismissHostTips,
      playerTipsDismissed,
      dismissPlayerTips,
      playSfx,
    ]
  );

  return <UiPreferencesContext.Provider value={value}>{children}</UiPreferencesContext.Provider>;
}

export function useUiPreferences() {
  const ctx = useContext(UiPreferencesContext);
  if (!ctx) {
    throw new Error("useUiPreferences must be used within UiPreferencesProvider");
  }
  return ctx;
}
