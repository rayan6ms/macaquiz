// @vitest-environment jsdom

import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/image", () => ({
  default: (props: Record<string, unknown>) => <img {...props} />,
}));

describe("QuestionImage", () => {
  it("renders the placeholder when no src is provided", async () => {
    const { default: QuestionImage } = await import("../../src/app/components/QuestionImage");

    render(<QuestionImage placeholderLabel="No image" />);

    expect(screen.getByText("No image")).toBeInTheDocument();
    expect(screen.queryByRole("img")).not.toBeInTheDocument();
  });

  it("falls back to the placeholder after an image error", async () => {
    const { default: QuestionImage } = await import("../../src/app/components/QuestionImage");

    render(<QuestionImage src="/images/quizzes/q1.jpg" alt="Question" placeholderLabel="Broken" />);

    fireEvent.error(screen.getByAltText("Question"));

    expect(screen.getByText("Broken")).toBeInTheDocument();
  });
});
