"use client";

import { ToastProvider } from "./ToastProvider";
import PreferencesDock from "./preferences/PreferencesDock";
import { I18nProvider } from "../lib/i18n/provider";
import { UiPreferencesProvider } from "../lib/preferences/provider";

export default function AppProviders({ children }: { children: React.ReactNode }) {
  return (
    <UiPreferencesProvider>
      <I18nProvider>
        <ToastProvider>
          {children}
          <PreferencesDock />
        </ToastProvider>
      </I18nProvider>
    </UiPreferencesProvider>
  );
}
