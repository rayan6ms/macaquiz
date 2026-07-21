// @vitest-environment jsdom

import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import QuizPicker from "../../src/components/QuizPicker";
import { renderWithProviders } from "../helpers/render";

vi.mock("next/image", () => ({
  // eslint-disable-next-line @next/next/no-img-element
  default: ({ alt = "", ...props }: { alt?: string; src?: string }) => <img alt={alt} {...props} />,
}));

const topic = {
  id: "ciencia",
  title: "Ciência",
  categoryId: "ciencias",
  categoryTitle: "Ciências e natureza",
  description: "Descobertas, conceitos científicos e natureza.",
  questionCount: 50,
  packCount: 5,
  questionCountOptions: [5, 10, 15, 20],
  hasImages: false,
  catalogKind: "system" as const,
};

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("topic picker", () => {
  it("lets the host choose a topic and an allowed game length", async () => {
    const user = userEvent.setup();
    const onSelect = vi.fn(async () => true);
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        return new Response(
          JSON.stringify(
            url === "/api/topics"
              ? [topic]
              : { ...topic, sampleQuestionPrompt: "Qual é o maior planeta?" }
          ),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      })
    );

    renderWithProviders(
      <QuizPicker open onClose={vi.fn()} onSelect={onSelect} />
    );

    expect(await screen.findByRole("heading", { name: "Choose a topic" })).toBeVisible();
    expect(await screen.findByText(/Qual é o maior planeta/)).toBeVisible();

    await user.click(screen.getByRole("button", { name: "15" }));
    await user.click(screen.getByRole("button", { name: "Select" }));

    await waitFor(() => {
      expect(onSelect).toHaveBeenCalledWith("ciencia", 15);
    });
  });
});
