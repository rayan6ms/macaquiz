"use client";

import { useState } from "react";
import { FiSettings } from "react-icons/fi";
import { useI18n } from "../../lib/i18n/provider";
import { LOCALE_LABELS, type Locale } from "../../lib/i18n/messages";
import { useUiPreferences, type MotionPreference } from "../../lib/preferences/provider";

export default function PreferencesDock() {
  const [open, setOpen] = useState(false);
  const { locale, setLocale, t } = useI18n();
  const {
    motionPreference,
    setMotionPreference,
    audioEnabled,
    setAudioEnabled,
    clickAudioEnabled,
    setClickAudioEnabled,
  } = useUiPreferences();

  return (
    <div className="pointer-events-none fixed bottom-3 right-3 z-40">
      <div className="pointer-events-auto">
        {open ? (
          <div className="w-[min(92vw,320px)] rounded-2xl border border-slate-200 bg-white/95 p-4 shadow-xl backdrop-blur">
            <div className="mb-3 flex items-center justify-between gap-3">
              <h2 className="text-sm font-semibold text-slate-900">{t("preferences.title")}</h2>
              <button
                type="button"
                onClick={() => setOpen(false)}
                className="rounded-full border border-slate-200 px-3 py-1 text-xs font-semibold text-slate-600"
              >
                {t("common.close")}
              </button>
            </div>

            <label className="grid gap-1 text-xs font-semibold uppercase tracking-wide text-slate-600">
              {t("preferences.language")}
              <select
                className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm normal-case tracking-normal text-slate-900"
                value={locale}
                onChange={(event) => setLocale(event.target.value as Locale)}
              >
                {Object.entries(LOCALE_LABELS).map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </select>
            </label>

            <label className="mt-3 grid gap-1 text-xs font-semibold uppercase tracking-wide text-slate-600">
              {t("preferences.motion")}
              <select
                className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm normal-case tracking-normal text-slate-900"
                value={motionPreference}
                onChange={(event) => setMotionPreference(event.target.value as MotionPreference)}
              >
                <option value="system">{t("preferences.motion.system")}</option>
                <option value="full">{t("preferences.motion.full")}</option>
                <option value="reduced">{t("preferences.motion.reduced")}</option>
                <option value="off">{t("preferences.motion.off")}</option>
              </select>
            </label>

            <label className="mt-3 flex items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-900">
              <span className="font-medium">{t("preferences.audio")}</span>
              <button
                type="button"
                onClick={() => setAudioEnabled(!audioEnabled)}
                className="rounded-lg border border-slate-200 bg-white px-3 py-1 text-xs font-semibold"
                aria-pressed={audioEnabled}
              >
                {audioEnabled ? t("preferences.audio.on") : t("preferences.audio.off")}
              </button>
            </label>

            <label className="mt-3 flex items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-900">
              <span className="font-medium">{t("preferences.clickAudio")}</span>
              <button
                type="button"
                onClick={() => setClickAudioEnabled(!clickAudioEnabled)}
                className="rounded-lg border border-slate-200 bg-white px-3 py-1 text-xs font-semibold"
                aria-pressed={clickAudioEnabled}
              >
                {clickAudioEnabled ? t("preferences.audio.on") : t("preferences.audio.off")}
              </button>
            </label>
          </div>
        ) : (
          <button
            type="button"
            onClick={() => setOpen(true)}
            aria-label={t("preferences.open")}
            className="flex h-11 w-11 items-center justify-center rounded-full border border-slate-200 bg-white/95 text-slate-700 shadow-lg backdrop-blur sm:min-h-11 sm:w-auto sm:px-4 sm:py-2 sm:text-xs sm:font-semibold sm:uppercase sm:tracking-[0.2em]"
          >
            <FiSettings aria-hidden="true" className="size-4 sm:hidden" />
            <span className="hidden sm:inline">{t("preferences.open")}</span>
          </button>
        )}
      </div>
    </div>
  );
}
