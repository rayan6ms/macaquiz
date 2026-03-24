import { DEFAULT_LOCALE, type Locale } from "./messages";

export const LOCALE_STORAGE_KEY = "mq_locale";
export const LOCALE_COOKIE_NAME = LOCALE_STORAGE_KEY;

export function normalizeLocale(value: string | null | undefined): Locale {
  return value === "pt" ? "pt" : DEFAULT_LOCALE;
}

export function getDocumentLang(locale: Locale) {
  return locale === "pt" ? "pt-BR" : "en-US";
}

export function buildLocaleCookie(locale: Locale) {
  const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";
  return `${LOCALE_COOKIE_NAME}=${encodeURIComponent(locale)}; Path=/; Max-Age=31536000; SameSite=Lax${secure}`;
}
