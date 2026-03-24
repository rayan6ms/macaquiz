import { describe, expect, it } from "vitest";
import { isSlug, slugify } from "../../src/app/lib/slug";

describe("slug helpers", () => {
  it("slugify removes accents, trims separators, lowercases, and collapses repeated punctuation", () => {
    expect(slugify("  Olá,,, Maca___Quiz!!! 2026  ")).toBe("ola-maca-quiz-2026");
    expect(slugify("---Round...Two___Now---")).toBe("round-two-now");
  });

  it("isSlug accepts canonical slugs and rejects invalid values", () => {
    expect(isSlug("maca-quiz-2026")).toBe(true);
    expect(isSlug("quiz2")).toBe(true);

    expect(isSlug("")).toBe(false);
    expect(isSlug("Maca-Quiz")).toBe(false);
    expect(isSlug("maca_quiz")).toBe(false);
    expect(isSlug("-maca-quiz")).toBe(false);
    expect(isSlug("maca-quiz-")).toBe(false);
  });
});
