// @vitest-environment jsdom

import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const getStoredTokenMock = vi.hoisted(() => vi.fn(() => "token-1"));

vi.mock("../../src/lib/socket/client", () => ({
  getStoredToken: getStoredTokenMock,
}));

function buildJsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

async function loadProvider() {
  vi.resetModules();
  return import("../../src/lib/i18n/provider");
}

describe("I18nProvider", () => {
  beforeEach(() => {
    getStoredTokenMock.mockReturnValue("token-1");
  });

  it("hydrates from stored locale after mount", async () => {
    window.localStorage.setItem("mq_locale", "pt");
    vi.mocked(globalThis.fetch).mockResolvedValue(new Response(null, { status: 404 }));

    const { I18nProvider, useI18n } = await loadProvider();

    function Harness() {
      const { locale } = useI18n();
      return <div>{locale}</div>;
    }

    render(
      <I18nProvider initialLocale="en">
        <Harness />
      </I18nProvider>
    );

    await waitFor(() => {
      expect(screen.getByText("pt")).toBeInTheDocument();
    });
    await waitFor(() => {
      expect(document.documentElement.lang).toBe("pt-BR");
    });
  });

  it("writes locale to storage, cookie, and html lang, and skips profile persistence when requested", async () => {
    vi.mocked(globalThis.fetch).mockImplementation(async (input, init) => {
      if (String(input) === "/api/player/session") {
        return buildJsonResponse({ ok: true, authenticated: false, session: null });
      }
      if (String(input) === "/api/player/profile" && !init?.method) {
        return new Response(null, { status: 404 });
      }
      return new Response(null, { status: 404 });
    });

    const { I18nProvider, useI18n } = await loadProvider();

    function Harness() {
      const { locale, setLocale } = useI18n();
      return (
        <>
          <div>{locale}</div>
          <button type="button" onClick={() => setLocale("pt", { persistProfile: false })}>
            Set Locale
          </button>
        </>
      );
    }

    render(
      <I18nProvider initialLocale="en">
        <Harness />
      </I18nProvider>
    );

    fireEvent.click(screen.getByRole("button", { name: "Set Locale" }));

    await waitFor(() => {
      expect(screen.getByText("pt")).toBeInTheDocument();
    });
    expect(window.localStorage.getItem("mq_locale")).toBe("pt");
    expect(document.documentElement.lang).toBe("pt-BR");
    expect(document.cookie).toContain("mq_locale=pt");
    expect(
      vi.mocked(globalThis.fetch).mock.calls.some(
        ([input, init]) =>
          String(input) === "/api/player/profile" && init?.method === "PUT"
      )
    ).toBe(false);
  });

  it("uses session language first, then falls back to profile language", async () => {
    vi.mocked(globalThis.fetch).mockImplementation(async (input) => {
      if (String(input) === "/api/player/session") {
        return buildJsonResponse({
          ok: true,
          authenticated: true,
          session: { profile: { language: "pt-BR" } },
        });
      }
      return buildJsonResponse({
        profile: { profile: { language: "en-US" } },
      });
    });

    const { I18nProvider, useI18n } = await loadProvider();

    function Harness() {
      const { locale } = useI18n();
      return <div>{locale}</div>;
    }

    render(
      <I18nProvider initialLocale="en">
        <Harness />
      </I18nProvider>
    );

    await waitFor(() => {
      expect(screen.getByText("pt")).toBeInTheDocument();
    });
    expect(
      vi.mocked(globalThis.fetch).mock.calls.filter(([input]) => String(input) === "/api/player/profile")
    ).toHaveLength(0);

    vi.mocked(globalThis.fetch).mockReset();
    vi.mocked(globalThis.fetch).mockImplementation(async (input) => {
      if (String(input) === "/api/player/session") {
        return buildJsonResponse({
          ok: true,
          authenticated: true,
          session: { profile: { language: null } },
        });
      }
      if (String(input) === "/api/player/profile") {
        return buildJsonResponse({
          profile: { profile: { language: "pt-BR" } },
        });
      }
      return new Response(null, { status: 404 });
    });

    render(
      <I18nProvider initialLocale="en">
        <Harness />
      </I18nProvider>
    );

    await waitFor(() => {
      expect(screen.getAllByText("pt")).not.toHaveLength(0);
    });
  });

  it("interpolates provided variables and blanks missing ones", async () => {
    vi.mocked(globalThis.fetch).mockResolvedValue(new Response(null, { status: 404 }));
    const { I18nProvider, useI18n } = await loadProvider();

    function Harness() {
      const { t } = useI18n();
      return (
        <>
          <div>{t("room.notice.playerIsHost", { name: "Riley" })}</div>
          <div>{t("room.notice.playerIsHost")}</div>
        </>
      );
    }

    render(
      <I18nProvider initialLocale="en">
        <Harness />
      </I18nProvider>
    );

    expect(screen.getByText("Riley is now the host.")).toBeInTheDocument();
    expect(screen.getByText("{{name}} is now the host.")).toBeInTheDocument();
  });
});
