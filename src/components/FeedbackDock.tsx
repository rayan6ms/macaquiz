"use client";

import { useEffect, useState, type ComponentProps } from "react";
import { usePathname } from "next/navigation";
import { FiMessageSquare } from "react-icons/fi";
import Button from "./ui/Button";
import { useToast } from "./ToastProvider";
import { useI18n } from "../lib/i18n/provider";
import { useDialogFocusTrap } from "../lib/a11y/useDialogFocusTrap";

type ReportKind = "feedback" | "issue";
type FormSubmitEvent = Parameters<NonNullable<ComponentProps<"form">["onSubmit"]>>[0];

export default function FeedbackDock() {
  const { locale, t } = useI18n();
  const { pushToast } = useToast();
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  const [kind, setKind] = useState<ReportKind>("feedback");
  const [message, setMessage] = useState("");
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const activeDialogRef = useDialogFocusTrap(open);

  useEffect(() => {
    if (!open) return;

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setOpen(false);
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open]);

  async function handleSubmit(event: FormSubmitEvent) {
    event.preventDefault();
    setSubmitError(null);

    if (!message.trim()) {
      setSubmitError(t("feedback.error.messageRequired"));
      return;
    }

    setIsSubmitting(true);

    try {
      const response = await fetch("/api/reports", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          kind,
          message,
          pagePath: pathname,
          locale,
          metadata: {
            href: typeof window === "undefined" ? pathname : window.location.href,
          },
        }),
      });

      const payload = (await response.json().catch(() => null)) as
        | { ok?: boolean; error?: string }
        | null;

      if (!response.ok || !payload?.ok) {
        setSubmitError(payload?.error ?? t("feedback.error.submitFailed"));
        return;
      }

      setOpen(false);
      setKind("feedback");
      setMessage("");
      setSubmitError(null);
      pushToast(
        kind === "feedback" ? t("feedback.toast.feedbackSent") : t("feedback.toast.issueSent"),
        "success"
      );
    } catch {
      setSubmitError(t("feedback.error.submitFailed"));
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <>
      <div className="pointer-events-none fixed bottom-3 left-3 z-40">
        <div className="pointer-events-auto">
          <button
            type="button"
            onClick={() => {
              setSubmitError(null);
              setOpen(true);
            }}
            aria-label={t("feedback.open")}
            className="flex h-11 w-11 items-center justify-center rounded-full border border-slate-200 bg-white/95 text-slate-700 shadow-lg backdrop-blur sm:min-h-11 sm:w-auto sm:px-4 sm:py-2 sm:text-xs sm:font-semibold sm:uppercase sm:tracking-[0.2em]"
          >
            <FiMessageSquare aria-hidden="true" className="size-4 sm:hidden" />
            <span className="hidden sm:inline">{t("feedback.open")}</span>
          </button>
        </div>
      </div>

      {open ? (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-slate-900/55 px-4 py-6 backdrop-blur sm:items-center">
          <div
            ref={activeDialogRef}
            tabIndex={-1}
            className="flex max-h-[min(100dvh-2rem,48rem)] w-full max-w-2xl flex-col overflow-hidden rounded-[28px] border border-white/60 bg-white/95 p-5 shadow-2xl shadow-slate-900/20 sm:p-6"
            role="dialog"
            aria-modal="true"
            aria-labelledby="feedback-dialog-title"
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="text-xs font-semibold uppercase tracking-[0.3em] text-sky-600">
                  {t("feedback.badge")}
                </p>
                <h2 id="feedback-dialog-title" className="mt-2 text-2xl font-semibold text-slate-900">
                  {t("feedback.title")}
                </h2>
                <p className="mt-1 text-sm text-slate-500">{t("feedback.subtitle")}</p>
              </div>
              <button
                type="button"
                onClick={() => setOpen(false)}
                className="shrink-0 rounded-full border border-slate-200 px-4 py-2 text-xs font-semibold uppercase tracking-[0.2em] text-slate-600"
              >
                {t("common.close")}
              </button>
            </div>

            <form className="mt-6 grid min-h-0 flex-1 gap-4 overflow-y-auto pr-1" onSubmit={handleSubmit}>
              <div className="grid gap-2">
                <span className="text-xs font-semibold uppercase tracking-[0.2em] text-slate-500">
                  {t("feedback.kind.label")}
                </span>
                <div className="grid gap-3 sm:grid-cols-2">
                  {(["feedback", "issue"] as ReportKind[]).map((option) => {
                    const active = option === kind;
                    return (
                      <button
                        key={option}
                        type="button"
                        onClick={() => setKind(option)}
                        className={`rounded-2xl border px-4 py-3 text-left transition ${
                          active
                            ? "border-sky-300 bg-sky-50 text-slate-900"
                            : "border-slate-200 bg-white text-slate-600"
                        }`}
                        aria-pressed={active}
                      >
                        <div className="text-sm font-semibold">
                          {option === "feedback"
                            ? t("feedback.kind.feedback")
                            : t("feedback.kind.issue")}
                        </div>
                        <div className="mt-1 text-xs text-slate-500">
                          {option === "feedback"
                            ? t("feedback.kind.feedbackHint")
                            : t("feedback.kind.issueHint")}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              <label className="grid gap-2">
                <span className="text-xs font-semibold uppercase tracking-[0.2em] text-slate-500">
                  {t("feedback.message.label")}
                </span>
                <textarea
                  value={message}
                  onChange={(event) => setMessage(event.target.value)}
                  placeholder={
                    kind === "feedback"
                      ? t("feedback.message.feedbackPlaceholder")
                      : t("feedback.message.issuePlaceholder")
                  }
                  rows={6}
                  className="min-h-36 rounded-3xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm text-slate-900 outline-none transition focus:border-slate-400"
                />
              </label>

              <div className="rounded-2xl border border-slate-200 bg-slate-50 px-4 py-3 text-xs text-slate-500">
                {t("feedback.context", { path: pathname || "/" })}
              </div>

              {submitError ? (
                <div className="rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">
                  {submitError}
                </div>
              ) : null}

              <div className="flex flex-wrap justify-end gap-3">
                <Button type="button" variant="secondary" onClick={() => setOpen(false)}>
                  {t("common.cancel")}
                </Button>
                <Button type="submit" disabled={isSubmitting}>
                  {isSubmitting ? t("feedback.submitting") : t("feedback.submit")}
                </Button>
              </div>
            </form>
          </div>
        </div>
      ) : null}
    </>
  );
}
