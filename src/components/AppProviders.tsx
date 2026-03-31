"use client";

import { ToastProvider } from "./ToastProvider";
import PreferencesDock from "./preferences/PreferencesDock";
import FeedbackDock from "./FeedbackDock";
import GlobalIncidentReporter from "./GlobalIncidentReporter";
import { I18nProvider } from "../lib/i18n/provider";
import { type Locale } from "../lib/i18n/messages";
import { UiPreferencesProvider } from "../lib/preferences/provider";

export default function AppProviders({
  children,
  initialLocale,
}: {
  children: React.ReactNode;
  initialLocale: Locale;
}) {
  return (
    <UiPreferencesProvider>
      <I18nProvider initialLocale={initialLocale}>
        <ToastProvider>
          <GlobalIncidentReporter />
          {children}
          <FeedbackDock />
          <PreferencesDock />
        </ToastProvider>
      </I18nProvider>
    </UiPreferencesProvider>
  );
}
