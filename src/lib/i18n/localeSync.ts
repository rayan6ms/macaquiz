import type { Locale } from "./messages";

export function localeFromProfileLanguage(language: string | null | undefined): Locale {
  const normalized = (language ?? "").trim().toLowerCase();
  if (normalized.startsWith("pt")) {
    return "pt";
  }
  return "en";
}

export function profileLanguageFromLocale(locale: Locale): string {
  return locale === "pt" ? "pt-BR" : "en-US";
}
