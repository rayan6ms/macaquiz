// @vitest-environment jsdom

import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

vi.mock("../../src/components/preferences/PreferencesDock", () => ({
  default: () => <div>Preferences Dock</div>,
}));

describe("AppProviders", () => {
  it("composes providers and renders children", async () => {
    const { default: AppProviders } = await import("../../src/components/AppProviders");
    const { useI18n } = await import("../../src/lib/i18n/provider");
    const { useUiPreferences } = await import("../../src/lib/preferences/provider");
    const { useToast } = await import("../../src/components/ToastProvider");

    function Harness() {
      const { locale } = useI18n();
      const { effectiveMotion } = useUiPreferences();
      const { pushToast } = useToast();

      return (
        <>
          <div>
            {locale}:{effectiveMotion}
          </div>
          <button type="button" onClick={() => pushToast("Provider toast", "info")}>
            Push Toast
          </button>
        </>
      );
    }

    render(
      <AppProviders initialLocale="en">
        <Harness />
      </AppProviders>
    );

    expect(screen.getByText("en:full")).toBeInTheDocument();
    expect(screen.getByText("Preferences Dock")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Push Toast" }));
    expect(screen.getByText("Provider toast")).toBeInTheDocument();
  });
});
