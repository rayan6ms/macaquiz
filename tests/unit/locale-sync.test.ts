import { describe, expect, it } from "vitest";
import {
  localeFromProfileLanguage,
  profileLanguageFromLocale,
} from "../../src/lib/i18n/localeSync";

describe("locale sync helpers", () => {
  it("maps persisted profile languages to supported UI locales", () => {
    expect(localeFromProfileLanguage("pt-BR")).toBe("pt");
    expect(localeFromProfileLanguage("pt-PT")).toBe("pt");
    expect(localeFromProfileLanguage("en-US")).toBe("en");
    expect(localeFromProfileLanguage("es-ES")).toBe("en");
    expect(localeFromProfileLanguage("")).toBe("en");
  });

  it("maps UI locales back to persisted profile languages", () => {
    expect(profileLanguageFromLocale("en")).toBe("en-US");
    expect(profileLanguageFromLocale("pt")).toBe("pt-BR");
  });
});
