"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from "react";
import { getStoredToken } from "../socket/client";
import { DEFAULT_LOCALE, type Locale, messages } from "./messages";
import {
  localeFromProfileLanguage,
  profileLanguageFromLocale,
} from "./localeSync";
import {
  buildLocaleCookie,
  getDocumentLang,
  LOCALE_STORAGE_KEY,
  normalizeLocale,
} from "./localePersistence";

type TranslateVars = Record<string, string | number | boolean | null | undefined>;
type SetLocaleOptions = {
  persistProfile?: boolean;
};

type I18nContextValue = {
  locale: Locale;
  setLocale: (locale: Locale, options?: SetLocaleOptions) => void;
  t: (key: string, vars?: TranslateVars) => string;
};

const I18nContext = createContext<I18nContextValue | null>(null);

function interpolate(template: string, vars?: TranslateVars) {
  if (!vars) return template;
  return template.replace(/\{\{(\w+)\}\}/g, (_, key: string) => {
    const value = vars[key];
    if (value === null || value === undefined) return "";
    return String(value);
  });
}

function readStoredLocale(): Locale {
  if (typeof window === "undefined") return DEFAULT_LOCALE;
  return normalizeLocale(window.localStorage.getItem(LOCALE_STORAGE_KEY));
}

export function I18nProvider({
  children,
  initialLocale = DEFAULT_LOCALE,
}: {
  children: React.ReactNode;
  initialLocale?: Locale;
}) {
  const [locale, setLocaleState] = useState<Locale>(initialLocale);

  const persistProfileLocale = useCallback(async (next: Locale) => {
    const playerToken = getStoredToken();

    try {
      await fetch("/api/player/profile", {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          "x-player-token": playerToken,
        },
        body: JSON.stringify({
          language: profileLanguageFromLocale(next),
        }),
      });
    } catch {
    }
  }, []);

  useEffect(() => {
    if (typeof window === "undefined") return;
    window.localStorage.setItem(LOCALE_STORAGE_KEY, locale);
    document.documentElement.lang = getDocumentLang(locale);
    document.cookie = buildLocaleCookie(locale);
  }, [locale]);

  useEffect(() => {
    const storedLocale = readStoredLocale();
    if (storedLocale === initialLocale) return;
    let cancelled = false;
    queueMicrotask(() => {
      if (!cancelled) {
        setLocaleState(storedLocale);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [initialLocale]);

  const setLocale = useCallback(
    (next: Locale, options?: SetLocaleOptions) => {
      setLocaleState(next);
      if (options?.persistProfile === false) return;
      void persistProfileLocale(next);
    },
    [persistProfileLocale]
  );

  useEffect(() => {
    let active = true;

    async function hydrateLocaleFromProfile() {
      try {
        const sessionResponse = await fetch("/api/player/session", {
          cache: "no-store",
        });
        if (!active) return;
        if (sessionResponse.ok) {
          const sessionPayload = (await sessionResponse.json()) as {
            authenticated?: boolean;
            session?: {
              profile?: {
                language?: string | null;
              } | null;
            } | null;
          };
          const sessionLanguage = sessionPayload.session?.profile?.language;
          if (sessionLanguage) {
            setLocale(localeFromProfileLanguage(sessionLanguage), {
              persistProfile: false,
            });
            return;
          }
        }

        const profileResponse = await fetch("/api/player/profile", {
          cache: "no-store",
          headers: {
            "x-player-token": getStoredToken(),
          },
        });
        if (!active || !profileResponse.ok) return;

        const profilePayload = (await profileResponse.json()) as {
          profile?: {
            profile?: {
              language?: string | null;
            } | null;
          } | null;
        };
        const profileLanguage = profilePayload.profile?.profile?.language;
        if (!profileLanguage) return;
        setLocale(localeFromProfileLanguage(profileLanguage), {
          persistProfile: false,
        });
      } catch {
      }
    }

    void hydrateLocaleFromProfile();

    return () => {
      active = false;
    };
  }, [setLocale]);

  const t = useCallback(
    (key: string, vars?: TranslateVars) => {
      const template = messages[locale][key] ?? messages.en[key] ?? key;
      return interpolate(template, vars);
    },
    [locale]
  );

  const value = useMemo(() => ({ locale, setLocale, t }), [locale, setLocale, t]);

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n() {
  const ctx = useContext(I18nContext);
  if (!ctx) {
    throw new Error("useI18n must be used within I18nProvider");
  }
  return ctx;
}
