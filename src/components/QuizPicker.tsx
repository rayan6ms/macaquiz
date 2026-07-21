"use client";

import Image from "next/image";
import { useEffect, useMemo, useState } from "react";
import { useDialogFocusTrap } from "../lib/a11y/useDialogFocusTrap";
import { useI18n } from "../lib/i18n/provider";
import type { TopicPreview, TopicSummary } from "../lib/quizzes/types";

export type QuizPickerProps = {
  open: boolean;
  selectedTopicId?: string | null;
  selectedQuestionCount?: number;
  onClose: () => void;
  onSelect: (topicId: string, questionCount: number) => Promise<boolean>;
};

type PreviewMap = Record<string, TopicPreview>;
type ErrorMap = Record<string, string>;

export default function QuizPicker({
  open,
  selectedTopicId,
  selectedQuestionCount = 10,
  onClose,
  onSelect,
}: QuizPickerProps) {
  const { t } = useI18n();
  const dialogRef = useDialogFocusTrap(open);
  const [topics, setTopics] = useState<TopicSummary[] | null>(null);
  const [topicsError, setTopicsError] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [category, setCategory] = useState("all");
  const [sortBy, setSortBy] = useState<"title" | "largest">("title");
  const [activeId, setActiveId] = useState<string | null>(null);
  const [questionCount, setQuestionCount] = useState(selectedQuestionCount);
  const [previews, setPreviews] = useState<PreviewMap>({});
  const [previewErrors, setPreviewErrors] = useState<ErrorMap>({});
  const [selecting, setSelecting] = useState(false);

  const categories = useMemo(() => {
    const byId = new Map<string, string>();
    for (const topic of topics ?? []) byId.set(topic.categoryId, topic.categoryTitle);
    return Array.from(byId.entries()).sort((a, b) => a[1].localeCompare(b[1]));
  }, [topics]);

  const filtered = useMemo(() => {
    const term = search.trim().toLocaleLowerCase();
    return (topics ?? [])
      .filter((topic) => {
        if (category !== "all" && topic.categoryId !== category) return false;
        if (!term) return true;
        return [topic.title, topic.categoryTitle, topic.description]
          .join(" ")
          .toLocaleLowerCase()
          .includes(term);
      })
      .sort((a, b) =>
        sortBy === "largest"
          ? b.questionCount - a.questionCount || a.title.localeCompare(b.title)
          : a.title.localeCompare(b.title)
      );
  }, [category, search, sortBy, topics]);

  const effectiveActiveId =
    activeId && filtered.some((topic) => topic.id === activeId)
      ? activeId
      : selectedTopicId && filtered.some((topic) => topic.id === selectedTopicId)
        ? selectedTopicId
        : filtered[0]?.id ?? null;
  const preview = effectiveActiveId ? previews[effectiveActiveId] ?? null : null;
  const previewError = effectiveActiveId ? previewErrors[effectiveActiveId] ?? null : null;
  const listLoading = open && topics === null && topicsError === null;
  const previewLoading = open && Boolean(effectiveActiveId) && !preview && !previewError;

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose, open]);

  useEffect(() => {
    if (!open || topics !== null) return;
    let cancelled = false;

    fetch("/api/topics")
      .then(async (response) => {
        if (!response.ok) throw new Error(t("room.quizPicker.loadFailed"));
        return (await response.json()) as TopicSummary[];
      })
      .then((data) => {
        if (cancelled) return;
        setTopics(data);
        setTopicsError(null);
      })
      .catch((error) => {
        if (cancelled) return;
        setTopicsError(
          error instanceof Error ? error.message : t("room.quizPicker.loadFailed")
        );
      });

    return () => {
      cancelled = true;
    };
  }, [open, selectedTopicId, t, topics]);

  useEffect(() => {
    if (
      !open ||
      !effectiveActiveId ||
      previews[effectiveActiveId] ||
      previewErrors[effectiveActiveId]
    ) return;
    let cancelled = false;
    const controller = new AbortController();

    fetch(`/api/topics/${encodeURIComponent(effectiveActiveId)}`, { signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) throw new Error(t("room.quizPicker.previewFailed"));
        return (await response.json()) as TopicPreview;
      })
      .then((data) => {
        if (cancelled) return;
        setPreviews((current) => ({ ...current, [effectiveActiveId]: data }));
        const preferred =
          effectiveActiveId === selectedTopicId &&
          data.questionCountOptions.includes(selectedQuestionCount)
            ? selectedQuestionCount
            : data.questionCountOptions.includes(10)
              ? 10
              : data.questionCountOptions.at(-1) ?? data.questionCount;
        setQuestionCount(preferred);
      })
      .catch((error) => {
        if (cancelled || error?.name === "AbortError") return;
        setPreviewErrors((current) => ({
          ...current,
          [effectiveActiveId]:
            error instanceof Error ? error.message : t("room.quizPicker.previewFailed"),
        }));
      });

    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [
    effectiveActiveId,
    open,
    previewErrors,
    previews,
    selectedQuestionCount,
    selectedTopicId,
    t,
  ]);

  async function handleSelect() {
    if (!preview || !preview.questionCountOptions.includes(questionCount)) return;
    setSelecting(true);
    const success = await onSelect(preview.id, questionCount);
    setSelecting(false);
    if (success) onClose();
  }

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-40 flex items-end justify-center bg-slate-900/60 px-4 py-6 backdrop-blur sm:items-center">
      <div
        ref={dialogRef}
        tabIndex={-1}
        className="flex max-h-[88vh] min-h-[min(34rem,88vh)] w-full max-w-5xl flex-col gap-4 overflow-hidden rounded-4xl bg-white p-6 shadow-2xl"
        role="dialog"
        aria-modal="true"
        aria-labelledby="topic-picker-title"
      >
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.3em] text-indigo-500">
              {t("room.quizPicker.library")}
            </p>
            <h2 id="topic-picker-title" className="mt-2 text-2xl font-semibold text-slate-900">
              {t("room.quizPicker.choose")}
            </h2>
            <p className="mt-1 max-w-2xl text-sm text-slate-500">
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
            className="min-w-52 flex-1 rounded-2xl border border-slate-200 bg-white px-4 py-2 text-sm shadow-sm outline-none transition focus:border-slate-400"
          />
          <select
            aria-label={t("room.quizPicker.category")}
            value={category}
            onChange={(event) => setCategory(event.target.value)}
            className="rounded-2xl border border-slate-200 bg-white px-3 py-2 text-sm"
          >
            <option value="all">{t("room.quizPicker.allCategories")}</option>
            {categories.map(([id, title]) => (
              <option key={id} value={id}>{title}</option>
            ))}
          </select>
          <select
            aria-label={t("room.quizPicker.sort.label")}
            value={sortBy}
            onChange={(event) => setSortBy(event.target.value as "title" | "largest")}
            className="rounded-2xl border border-slate-200 bg-white px-3 py-2 text-sm"
          >
            <option value="title">{t("room.quizPicker.sort.title")}</option>
            <option value="largest">{t("room.quizPicker.sort.largest")}</option>
          </select>
        </div>

        <div className="min-h-0 flex-1 overflow-auto">
          {listLoading ? (
            <div className="grid gap-3 sm:grid-cols-2">
              {Array.from({ length: 6 }).map((_, index) => (
                <div key={index} className="h-24 animate-pulse rounded-2xl bg-slate-100" />
              ))}
            </div>
          ) : topicsError ? (
            <div className="rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">
              {topicsError}
            </div>
          ) : filtered.length === 0 ? (
            <div className="rounded-2xl border border-slate-200 bg-slate-50 px-4 py-6 text-sm text-slate-500">
              {t("room.quizPicker.none")}
            </div>
          ) : (
            <div className="grid items-start gap-4 lg:grid-cols-[1.35fr_1fr]">
              <div className="grid auto-rows-max gap-3 sm:grid-cols-2 lg:grid-cols-1">
                {filtered.map((topic) => {
                  const active = topic.id === effectiveActiveId;
                  const selected = topic.id === selectedTopicId;
                  return (
                    <button
                      key={topic.id}
                      type="button"
                      onClick={() => setActiveId(topic.id)}
                      className={`rounded-2xl border px-4 py-3 text-left shadow-sm transition ${
                        active
                          ? "border-indigo-400 bg-indigo-50"
                          : "border-slate-200 bg-white hover:-translate-y-0.5"
                      }`}
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div>
                          <div className="text-sm font-semibold text-slate-900">{topic.title}</div>
                          <div className="mt-1 text-xs text-indigo-600">{topic.categoryTitle}</div>
                        </div>
                        {selected ? (
                          <span className="rounded-full bg-emerald-100 px-2 py-1 text-[10px] font-semibold uppercase tracking-wider text-emerald-700">
                            {t("room.quizPicker.current")}
                          </span>
                        ) : null}
                      </div>
                      <p className="mt-2 line-clamp-2 text-xs leading-relaxed text-slate-500">
                        {topic.description}
                      </p>
                      <div className="mt-2 text-xs font-medium text-slate-600">
                        {t("room.quizPicker.poolStats", {
                          questions: topic.questionCount,
                          packs: topic.packCount,
                        })}
                      </div>
                    </button>
                  );
                })}
              </div>

              <div className="sticky top-0 self-start rounded-2xl border border-slate-200 bg-slate-50 p-4">
                {previewLoading ? (
                  <div className="grid gap-3">
                    <div className="h-6 animate-pulse rounded bg-slate-200" />
                    <div className="h-40 animate-pulse rounded-2xl bg-slate-200" />
                    <div className="h-16 animate-pulse rounded-2xl bg-slate-200" />
                  </div>
                ) : previewError ? (
                  <div className="rounded-2xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
                    {previewError}
                  </div>
                ) : preview ? (
                  <div className="grid gap-4 text-sm text-slate-700">
                    <div>
                      <div className="text-xs font-semibold uppercase tracking-[0.26em] text-indigo-500">
                        {preview.categoryTitle}
                      </div>
                      <div className="mt-2 text-xl font-semibold text-slate-900">{preview.title}</div>
                      <p className="mt-2 text-sm leading-relaxed text-slate-600">{preview.description}</p>
                    </div>

                    {preview.sampleQuestionImage ? (
                      <div className="relative h-40 overflow-hidden rounded-2xl border border-slate-200 bg-white">
                        <Image
                          src={preview.sampleQuestionImage}
                          alt={t("room.quizPicker.imageAlt")}
                          fill
                          className="object-cover"
                          sizes="(max-width: 1024px) 100vw, 320px"
                        />
                      </div>
                    ) : null}

                    {preview.sampleQuestionPrompt ? (
                      <div className="rounded-2xl bg-white px-3 py-2 text-xs leading-relaxed text-slate-600">
                        “{preview.sampleQuestionPrompt}”
                      </div>
                    ) : null}

                    <fieldset>
                      <legend className="text-xs font-semibold uppercase tracking-[0.22em] text-slate-500">
                        {t("room.quizPicker.length")}
                      </legend>
                      <div className="mt-2 grid grid-cols-4 gap-2">
                        {preview.questionCountOptions.map((count) => (
                          <button
                            key={count}
                            type="button"
                            aria-pressed={questionCount === count}
                            onClick={() => setQuestionCount(count)}
                            className={`rounded-xl border px-2 py-2 text-sm font-semibold transition ${
                              questionCount === count
                                ? "border-indigo-500 bg-indigo-600 text-white"
                                : "border-slate-200 bg-white text-slate-700 hover:border-indigo-300"
                            }`}
                          >
                            {count}
                          </button>
                        ))}
                      </div>
                      <p className="mt-2 text-xs text-slate-500">
                        {t("room.quizPicker.randomHint", { count: questionCount })}
                      </p>
                    </fieldset>

                    <button
                      type="button"
                      onClick={handleSelect}
                      disabled={selecting}
                      className="rounded-2xl bg-slate-900 px-4 py-3 text-xs font-semibold uppercase tracking-[0.28em] text-white disabled:cursor-not-allowed disabled:opacity-70"
                    >
                      {selecting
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
