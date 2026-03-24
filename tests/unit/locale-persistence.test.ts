import { describe, expect, it } from "vitest";
import {
  buildLocaleCookie,
  getDocumentLang,
  normalizeLocale,
} from "../../src/lib/i18n/localePersistence";

describe("locale persistence helpers", () => {
  it("normalizes persisted locale values to supported locales", () => {
    expect(normalizeLocale("pt")).toBe("pt");
    expect(normalizeLocale("en")).toBe("en");
    expect(normalizeLocale("es")).toBe("en");
    expect(normalizeLocale(undefined)).toBe("en");
  });

  it("maps locales to document lang values", () => {
    expect(getDocumentLang("en")).toBe("en-US");
    expect(getDocumentLang("pt")).toBe("pt-BR");
  });

  it("builds a durable locale cookie", () => {
    expect(buildLocaleCookie("pt")).toContain("mq_locale=pt");
    expect(buildLocaleCookie("pt")).toContain("Path=/");
    expect(buildLocaleCookie("pt")).toContain("Max-Age=31536000");
    expect(buildLocaleCookie("pt")).toContain("SameSite=Lax");
  });
});
