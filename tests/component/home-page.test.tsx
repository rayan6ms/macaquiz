// @vitest-environment jsdom

import { screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import HomePage from "../../src/app/page";
import { renderWithProviders } from "../helpers/render";

describe("HomePage", () => {
  it("renders localized CTAs and navigation links", () => {
    renderWithProviders(<HomePage />, { initialLocale: "en" });

    expect(screen.getByText("MacaQuiz Live")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Join a room" })).toHaveAttribute("href", "/join");
    expect(screen.getByRole("link", { name: "Create a room" })).toHaveAttribute("href", "/create");
    expect(screen.getByRole("link", { name: "Account" })).toHaveAttribute("href", "/account");
    expect(screen.getByRole("link", { name: "Profile" })).toHaveAttribute("href", "/profile");
  });

  it("switches CTA copy with the active locale", () => {
    renderWithProviders(<HomePage />, { initialLocale: "pt" });

    expect(screen.getByRole("link", { name: "Entrar em sala" })).toHaveAttribute("href", "/join");
    expect(screen.getByRole("link", { name: "Criar sala" })).toHaveAttribute("href", "/create");
  });
});
