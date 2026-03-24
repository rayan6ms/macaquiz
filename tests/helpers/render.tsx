import type { ReactElement, ReactNode } from "react";
import { render, type RenderOptions } from "@testing-library/react";
import { ToastProvider } from "../../src/components/ToastProvider";
import { I18nProvider } from "../../src/lib/i18n/provider";
import type { Locale } from "../../src/lib/i18n/messages";
import { UiPreferencesProvider } from "../../src/lib/preferences/provider";

type ProvidersProps = {
  children: ReactNode;
  initialLocale?: Locale;
};

type RenderWithProvidersOptions = Omit<RenderOptions, "wrapper"> & {
  initialLocale?: Locale;
};

export function TestProviders({
  children,
  initialLocale = "en",
}: ProvidersProps) {
  return (
    <UiPreferencesProvider>
      <I18nProvider initialLocale={initialLocale}>
        <ToastProvider>{children}</ToastProvider>
      </I18nProvider>
    </UiPreferencesProvider>
  );
}

export function renderWithProviders(
  ui: ReactElement,
  options?: RenderWithProvidersOptions
) {
  const { initialLocale = "en", ...renderOptions } = options ?? {};

  return render(ui, {
    wrapper: ({ children }) => (
      <TestProviders initialLocale={initialLocale}>{children}</TestProviders>
    ),
    ...renderOptions,
  });
}
