"use client";

import { useEffect, useMemo, useState } from "react";
import Image from "next/image";
import type { QuizPreview, QuizSummary } from "../lib/quizzes/types";
import { useI18n } from "../lib/i18n/provider";
import { useDialogFocusTrap } from "../lib/a11y/useDialogFocusTrap";

export type QuizPickerProps = {
  open: boolean;
  selectedQuizId?: string | null;
  onClose: () => void;
  onSelect: (quizId: string) => Promise<boolean>;
};

type PreviewMap = Record<string, QuizPreview>;
type ErrorMap = Record<string, string>;

export default function QuizPicker({ open, selectedQuizId, onClose, onSelect }: QuizPickerProps) {
  const { t } = useI18n();
  const dialogRef = useDialogFocusTrap(open);

  // Quizzes list: null means "not loaded yet"
  const [quizzes, setQuizzes] = useState<QuizSummary[] | null>(null);
  const [quizzesError, setQuizzesError] = useState<string | null>(null);

  const [search, setSearch] = useState("");
  const [group, setGroup] = useState("all");
  const [catalogKind, setCatalogKind] = useState<"all" | "system" | "community">("all");
  const [sortBy, setSortBy] = useState<"trending" | "top" | "title" | "recent">("trending");
  const [activeId, setActiveId] = useState<string | null>(null);

  // Preview cache keyed by quizId
  const [previews, setPreviews] = useState<PreviewMap>({});
  const [previewErrors, setPreviewErrors] = useState<ErrorMap>({});

  const [selecting, setSelecting] = useState<string | null>(null);

  // Derived loading states (NO setState needed in effects)
  const listLoading = open && quizzes === null && quizzesError === null;

  const preview = activeId ? previews[activeId] ?? null : null;
  const previewError = activeId ? previewErrors[activeId] ?? null : null;
  const previewLoading = open && !!activeId && !preview && !previewError;

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

  useEffect(() => {
    if (!open) return;
    if (quizzes !== null) return; // already loaded (cache in state)

    let cancelled = false;

    fetch("/api/quizzes")
      .then(async (res) => {
        if (!res.ok) throw new Error(t("room.quizPicker.loadFailed"));
        return (await res.json()) as QuizSummary[];
      })
      .then((data) => {
        if (cancelled) return;
        setQuizzes(data);
        setQuizzesError(null);

        // pick an initial active id (only once after load)
        if (!activeId) {
          const first = selectedQuizId ?? data[0]?.id ?? null;
          if (first) setActiveId(first);
        }
      })
      .catch((err) => {
        if (cancelled) return;
        setQuizzesError(err instanceof Error ? err.message : t("room.quizPicker.loadFailed"));
      });

    return () => {
      cancelled = true;
    };
    // NOTE: activeId intentionally NOT in deps: we only want to load quizzes once.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, quizzes, selectedQuizId, t]);

  useEffect(() => {
    if (!open) return;
    if (!activeId) return;

    if (previews[activeId] || previewErrors[activeId]) return;

    let cancelled = false;
    const controller = new AbortController();

    fetch(`/api/quizzes/${encodeURIComponent(activeId)}`, { signal: controller.signal })
      .then(async (res) => {
        if (!res.ok) throw new Error(t("room.quizPicker.previewFailed"));
        return (await res.json()) as QuizPreview;
      })
      .then((data) => {
        if (cancelled) return;
        setPreviews((prev) => ({ ...prev, [activeId]: data }));
      })
      .catch((err) => {
        if (cancelled) return;
        if (err?.name === "AbortError") return;
        setPreviewErrors((prev) => ({
          ...prev,
          [activeId]: err instanceof Error ? err.message : t("room.quizPicker.previewFailed"),
        }));
      });

    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [open, activeId, previews, previewErrors, t]);

  const groups = useMemo(() => {
    const list = quizzes ?? [];
    const values = new Set(list.map((q) => q.group).filter((g): g is string => Boolean(g)));
    return ["all", ...Array.from(values).sort()];
  }, [quizzes]);

  const filtered = useMemo(() => {
    const list = quizzes ?? [];
    const term = search.trim().toLowerCase();
    return list
      .filter((quiz) => {
        if (group !== "all" && quiz.group !== group) return false;
        if (catalogKind !== "all" && quiz.catalogKind !== catalogKind) return false;
        if (!term) return true;
        return (
          quiz.title.toLowerCase().includes(term) ||
          quiz.id.toLowerCase().includes(term) ||
          (quiz.authoredBy ?? "").toLowerCase().includes(term)
        );
      })
      .sort((a, b) => {
        if (sortBy === "trending") {
          if ((b.usage?.startsWindow ?? 0) !== (a.usage?.startsWindow ?? 0)) {
            return (b.usage?.startsWindow ?? 0) - (a.usage?.startsWindow ?? 0);
          }
          if ((b.usage?.startsAllTime ?? 0) !== (a.usage?.startsAllTime ?? 0)) {
            return (b.usage?.startsAllTime ?? 0) - (a.usage?.startsAllTime ?? 0);
          }
          return a.title.localeCompare(b.title);
        }
        if (sortBy === "top") {
          if ((b.usage?.startsAllTime ?? 0) !== (a.usage?.startsAllTime ?? 0)) {
            return (b.usage?.startsAllTime ?? 0) - (a.usage?.startsAllTime ?? 0);
          }
          return a.title.localeCompare(b.title);
        }
        if (sortBy === "recent") {
          return (b.updatedAt ?? "").localeCompare(a.updatedAt ?? "");
        }
        return a.title.localeCompare(b.title);
      });
  }, [catalogKind, group, quizzes, search, sortBy]);

  useEffect(() => {
    if (!open) return;
    if (filtered.length === 0) {
      setActiveId(null);
      return;
    }
    if (!activeId || !filtered.some((quiz) => quiz.id === activeId)) {
      setActiveId(selectedQuizId ?? filtered[0]?.id ?? null);
    }
  }, [activeId, filtered, open, selectedQuizId]);

  async function handleSelect(quizId: string) {
    setSelecting(quizId);
    const success = await onSelect(quizId);
    setSelecting(null);
    if (success) onClose();
  }

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-40 flex items-end justify-center bg-slate-900/60 px-4 py-6 backdrop-blur sm:items-center">
      <div
        ref={dialogRef}
        tabIndex={-1}
        className="flex max-h-[85vh] min-h-[min(32rem,85vh)] w-full max-w-5xl flex-col gap-4 overflow-hidden rounded-4xl bg-white p-6 shadow-2xl sm:min-h-[min(36rem,85vh)]"
        role="dialog"
        aria-modal="true"
        aria-labelledby="quiz-picker-title"
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.3em] text-indigo-500">
              {t("room.quizPicker.library")}
            </p>
            <h2 id="quiz-picker-title" className="mt-2 text-2xl font-semibold text-slate-900">
              {t("room.quizPicker.choose")}
            </h2>
            <p className="mt-1 text-sm text-slate-500">
              {t("room.quizPicker.subtitle")}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-full border border-slate-200 px-4 py-2 text-xs font-semibold uppercase tracking-[0.3em] text-slate-600"
          >
            {t("common.close")}
          </button>
        </div>

        <div className="flex flex-wrap gap-3">
          <input
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder={t("room.quizPicker.search")}
            className="flex-1 rounded-2xl border border-slate-200 bg-white px-4 py-2 text-sm shadow-sm outline-none transition focus:border-slate-400"
          />
          <select
            value={catalogKind}
            onChange={(event) =>
              setCatalogKind(event.target.value as "all" | "system" | "community")
            }
            className="rounded-2xl border border-slate-200 bg-white px-3 py-2 text-sm"
          >
            <option value="all">{t("room.quizPicker.allTypes")}</option>
            <option value="system">{t("room.quizPicker.system")}</option>
            <option value="community">{t("room.quizPicker.community")}</option>
          </select>
          {groups.length > 1 ? (
            <select
              value={group}
              onChange={(event) => setGroup(event.target.value)}
              className="rounded-2xl border border-slate-200 bg-white px-3 py-2 text-sm"
            >
              {groups.map((g) => (
                <option key={g} value={g}>
                  {g === "all" ? t("room.quizPicker.allGroups") : g}
                </option>
              ))}
            </select>
          ) : null}
          <select
            value={sortBy}
            onChange={(event) =>
              setSortBy(event.target.value as "trending" | "top" | "title" | "recent")
            }
            className="rounded-2xl border border-slate-200 bg-white px-3 py-2 text-sm"
          >
            <option value="trending">{t("room.quizPicker.sort.trending")}</option>
            <option value="top">{t("room.quizPicker.sort.top")}</option>
            <option value="recent">{t("room.quizPicker.sort.recent")}</option>
            <option value="title">{t("room.quizPicker.sort.title")}</option>
          </select>
        </div>

        <div className="min-h-0 flex-1 overflow-auto">
          {listLoading ? (
            <div className="grid gap-3 sm:grid-cols-2">
              {Array.from({ length: 6 }).map((_, idx) => (
                <div
                  key={`skeleton-${idx}`}
                  className="h-20 animate-pulse rounded-2xl border border-slate-200 bg-slate-100"
                />
              ))}
            </div>
          ) : quizzesError ? (
            <div className="rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">
              {quizzesError}
            </div>
          ) : filtered.length === 0 ? (
            <div className="rounded-2xl border border-slate-200 bg-slate-50 px-4 py-6 text-sm text-slate-500">
              {t("room.quizPicker.none")}
            </div>
          ) : (
            <div className="grid items-start gap-4 lg:grid-cols-[1.4fr_1fr]">
              <div className="grid auto-rows-max content-start gap-3 self-start">
                {filtered.map((quiz) => {
                  const isActive = quiz.id === activeId;
                  const isSelected = quiz.id === selectedQuizId;
                  return (
                    <button
                      key={quiz.id}
                      type="button"
                      onClick={() => setActiveId(quiz.id)}
                      className={`flex flex-col gap-2 rounded-2xl border px-4 py-3 text-left shadow-sm transition ${isActive
                        ? "border-indigo-400 bg-indigo-50"
                        : "border-slate-200 bg-white hover:-translate-y-0.5"
                        }`}
                    >
                      <div className="flex items-center justify-between">
                        <div className="text-sm font-semibold text-slate-900">{quiz.title}</div>
                        <div className="flex flex-wrap items-center justify-end gap-2">
                          <span
                            className={`rounded-full px-2 py-1 text-[10px] font-semibold uppercase tracking-[0.18em] ${
                              quiz.catalogKind === "community"
                                ? "bg-violet-100 text-violet-700"
                                : "bg-sky-100 text-sky-700"
                            }`}
                          >
                            {quiz.catalogKind === "community"
                              ? t("room.quizPicker.community")
                              : t("room.quizPicker.system")}
                          </span>
                          {isSelected ? (
                            <span className="rounded-full bg-emerald-100 px-2 py-1 text-xs font-semibold text-emerald-700">
                              {t("room.quizPicker.current")}
                            </span>
                          ) : null}
                        </div>
                      </div>
                      <div className="text-xs text-slate-500">
                        {t("room.quizPicker.questions", { count: quiz.questionCount })}
                        {quiz.group ? ` · ${quiz.group}` : ""}
                        {quiz.hasImages ? ` · ${t("room.quizPicker.images")}` : ""}
                      </div>
                      <div className="text-xs text-slate-500">
                        {t("room.quizPicker.usage", {
                          recent: quiz.usage?.startsWindow ?? 0,
                          total: quiz.usage?.startsAllTime ?? 0,
                        })}
                      </div>
                      {quiz.authoredBy ? (
                        <div className="text-[11px] text-slate-400">
                          {t("room.quizPicker.author", { actor: quiz.authoredBy })}
                        </div>
                      ) : null}
                    </button>
                  );
                })}
              </div>

              <div className="sticky top-0 self-start rounded-2xl border border-slate-200 bg-slate-50 p-4">
                {previewLoading ? (
                  <div className="grid gap-3">
                    <div className="h-44 animate-pulse rounded-2xl bg-slate-200" />
                    <div className="h-16 animate-pulse rounded-2xl bg-slate-200" />
                    <div className="h-10 animate-pulse rounded-2xl bg-slate-200" />
                  </div>
                ) : previewError ? (
                  <div className="rounded-2xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
                    {previewError}
                  </div>
                ) : preview ? (
                  <div className="grid gap-3 text-sm text-slate-700">
                    <div className="text-xs font-semibold uppercase tracking-[0.3em] text-slate-500">
                      {t("room.quizPicker.preview")}
                    </div>

                    <div className="text-lg font-semibold text-slate-900">{preview.title}</div>

                    <div>
                      {t("room.quizPicker.questions", { count: preview.questionCount })}
                      {preview.hasImages ? ` · ${t("room.quizPicker.includesImages")}` : ""}
                    </div>

                    <div className="flex flex-wrap gap-2">
                      <span
                        className={`rounded-full px-2 py-1 text-[10px] font-semibold uppercase tracking-[0.18em] ${
                          preview.catalogKind === "community"
                            ? "bg-violet-100 text-violet-700"
                            : "bg-sky-100 text-sky-700"
                        }`}
                      >
                        {preview.catalogKind === "community"
                          ? t("room.quizPicker.community")
                          : t("room.quizPicker.system")}
                      </span>
                      {preview.lifecycleState ? (
                        <span className="rounded-full bg-slate-200 px-2 py-1 text-[10px] font-semibold uppercase tracking-[0.18em] text-slate-600">
                          {preview.lifecycleState}
                        </span>
                      ) : null}
                    </div>

                    <div className="text-xs text-slate-500">
                      {t("room.quizPicker.usage", {
                        recent: preview.usage?.startsWindow ?? 0,
                        total: preview.usage?.startsAllTime ?? 0,
                      })}
                    </div>

                    {preview.authoredBy ? (
                      <div className="text-xs text-slate-500">
                        {t("room.quizPicker.author", { actor: preview.authoredBy })}
                      </div>
                    ) : null}

                    {preview.firstQuestionImage ? (
                      <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white">
                        <div className="relative h-44 w-full">
                          <Image
                            src={preview.firstQuestionImage}
                            alt={t("room.quizPicker.imageAlt")}
                            fill
                            className="object-cover"
                            sizes="(max-width: 1024px) 100vw, 320px"
                            priority={false}
                          />
                        </div>
                      </div>
                    ) : null}

                    {preview.firstQuestionPrompt ? (
                      <div className="rounded-2xl bg-white px-3 py-2 text-xs text-slate-600">
                        “{preview.firstQuestionPrompt}”
                      </div>
                    ) : null}

                    <button
                      type="button"
                      onClick={() => handleSelect(preview.id)}
                      disabled={selecting === preview.id}
                      className="mt-2 rounded-2xl bg-slate-900 px-4 py-2 text-xs font-semibold uppercase tracking-[0.3em] text-white disabled:cursor-not-allowed disabled:opacity-70"
                    >
                      {selecting === preview.id
                        ? t("room.quizPicker.selecting")
                        : t("room.quizPicker.select")}
                    </button>
                  </div>
                ) : (
                  <div className="text-sm text-slate-500">{t("room.quizPicker.selectPrompt")}</div>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
