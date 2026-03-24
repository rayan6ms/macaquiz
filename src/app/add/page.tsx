"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { FiImage } from "react-icons/fi";
import { useI18n } from "../../lib/i18n/provider";
import QuestionImage from "../components/QuestionImage";
import { isSlug, slugify } from "../lib/slug";

type TopicSummary = {
  id: string;
  title: string;
  quizzes: {
    id: string;
    title: string;
    questionCount: number;
    missingImages: number;
    state: QuizLifecycleState;
    currentVersionId: string | null;
    publishedVersionId: string | null;
    openFlags: number;
    commentsCount: number;
  }[];
};

type QuizLifecycleState = "draft" | "in_review" | "published" | "archived";

type QuizLifecycleVersion = {
  versionId: string;
  createdAt: string;
  actor: string;
  role: "viewer" | "editor" | "admin";
  action: string;
  note?: string;
  validationErrors: string[];
};

type QuizLifecycleComment = {
  id: string;
  createdAt: string;
  actor: string;
  role: "viewer" | "editor" | "admin";
  message: string;
};

type QuizLifecycleFlag = {
  id: string;
  reason: string;
  createdAt: string;
  createdBy: string;
  createdByRole: "viewer" | "editor" | "admin";
  status: "open" | "resolved";
  resolvedAt?: string;
  resolvedBy?: string;
  resolutionNote?: string;
};

type QuizAuditEntry = {
  id: string;
  createdAt: string;
  action: string;
  actor: string;
  role: "viewer" | "editor" | "admin";
  fromState?: QuizLifecycleState;
  toState?: QuizLifecycleState;
  versionId?: string;
  note?: string;
  changes?: {
    titleChanged: boolean;
    questionCountBefore: number;
    questionCountAfter: number;
    addedQuestionIds: string[];
    removedQuestionIds: string[];
    changedQuestionIds: string[];
    optionTextChangeCount: number;
    correctAnswerChangeCount: number;
    imageChangeCount: number;
  };
};

type QuizLifecycleRecord = {
  quizId: string;
  state: QuizLifecycleState;
  currentVersionId: string | null;
  publishedVersionId: string | null;
  versions: QuizLifecycleVersion[];
  comments: QuizLifecycleComment[];
  flags: QuizLifecycleFlag[];
  audit: QuizAuditEntry[];
};

type ParsedQuestion = {
  id: string;
  title: string;
  options: Record<string, string>;
  correct: string;
  image?: string;
};

type ParsedQuiz = {
  title?: string;
  questions: ParsedQuestion[];
};

type AdminSession = {
  actor: string;
  role: "viewer" | "editor" | "admin";
  capabilities: string[];
};

const TOPICS_PER_PAGE = 8;
const QUIZZES_PER_PAGE = 8;

function isJpeg(file: File) {
  if (file.type === "image/jpeg") return true;
  const lowered = file.name.toLowerCase();
  return lowered.endsWith(".jpg") || lowered.endsWith(".jpeg");
}

function toLocaleTag(locale: "en" | "pt") {
  return locale === "pt" ? "pt-BR" : "en-US";
}

export default function AddPage() {
  const { locale, t } = useI18n();
  const [topics, setTopics] = useState<TopicSummary[]>([]);
  const [topicsError, setTopicsError] = useState<string | null>(null);
  const [isLoadingTopics, setIsLoadingTopics] = useState(true);
  const [step, setStep] = useState(0);

  const [topicDraft, setTopicDraft] = useState("");
  const [selectedTopic, setSelectedTopic] = useState<{
    id: string;
    isNew: boolean;
  } | null>(null);
  const [topicsPage, setTopicsPage] = useState(0);
  const [quizzesPage, setQuizzesPage] = useState(0);

  const [quizMode, setQuizMode] = useState<"new" | "existing">("new");
  const [selectedQuizId, setSelectedQuizId] = useState<string | null>(null);
  const [isLoadingQuiz, setIsLoadingQuiz] = useState(false);

  const [quizDraft, setQuizDraft] = useState("");
  const [quizTitle, setQuizTitle] = useState("");
  const [quizFile, setQuizFile] = useState<File | null>(null);
  const [quizError, setQuizError] = useState<string | null>(null);
  const [quizData, setQuizData] = useState<ParsedQuiz | null>(null);

  const [imageFiles, setImageFiles] = useState<Array<File | null>>([]);
  const [imagePreviews, setImagePreviews] = useState<string[]>([]);
  const previewsRef = useRef<string[]>([]);
  const [revealedAnswers, setRevealedAnswers] = useState<Record<string, boolean>>(
    {}
  );

  const [isSaving, setIsSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saveSuccess, setSaveSuccess] = useState<string | null>(null);
  const [lifecycle, setLifecycle] = useState<QuizLifecycleRecord | null>(null);
  const [lifecycleError, setLifecycleError] = useState<string | null>(null);
  const [lifecycleBusyAction, setLifecycleBusyAction] = useState<string | null>(null);
  const [lifecycleComment, setLifecycleComment] = useState("");
  const [flagReason, setFlagReason] = useState("");
  const [adminSession, setAdminSession] = useState<AdminSession | null>(null);
  const [isCheckingSession, setIsCheckingSession] = useState(true);
  const [authToken, setAuthToken] = useState("");
  const [authError, setAuthError] = useState<string | null>(null);
  const [isAuthSubmitting, setIsAuthSubmitting] = useState(false);

  const topicSlug = useMemo(() => slugify(topicDraft), [topicDraft]);
  const topicDuplicate = useMemo(
    () => topics.some((topic) => topic.id === topicSlug),
    [topics, topicSlug]
  );
  const topicNameOk = useMemo(() => topicDraft.trim().length > 3, [topicDraft]);
  const topicSlugOk = useMemo(() => isSlug(topicSlug), [topicSlug]);

  const quizSlug = useMemo(() => slugify(quizDraft), [quizDraft]);
  const quizNameOk = useMemo(() => quizDraft.trim().length > 3, [quizDraft]);
  const quizSlugOk = useMemo(() => isSlug(quizSlug), [quizSlug]);
  const quizDuplicate = useMemo(() => {
    if (!selectedTopic) return false;
    const topic = topics.find((t) => t.id === selectedTopic.id);
    if (!topic) return false;
    return topic.quizzes.some((q) => q.id === quizSlug);
  }, [topics, quizSlug, selectedTopic]);
  const canMutate = useMemo(
    () => Boolean(adminSession?.capabilities.includes("quiz:mutate")),
    [adminSession]
  );
  const stepLabels = useMemo(
    () => [t("add.step.topic"), t("add.step.quiz"), t("add.step.images")],
    [t]
  );
  const lifecycleLabels = useMemo<Record<QuizLifecycleState, string>>(
    () => ({
      draft: t("add.state.draft"),
      in_review: t("add.state.inReview"),
      published: t("add.state.published"),
      archived: t("add.state.archived"),
    }),
    [t]
  );
  const roleLabels = useMemo<Record<AdminSession["role"], string>>(
    () => ({
      viewer: t("add.role.viewer"),
      editor: t("add.role.editor"),
      admin: t("add.role.admin"),
    }),
    [t]
  );
  const flagStatusLabels = useMemo<Record<QuizLifecycleFlag["status"], string>>(
    () => ({
      open: t("add.governance.flagOpen"),
      resolved: t("add.governance.flagResolved"),
    }),
    [t]
  );
  const auditActionLabels = useMemo<Record<QuizAuditEntry["action"], string>>(
    () => ({
      legacy_bootstrap: t("add.auditAction.legacyBootstrap"),
      quiz_create: t("add.auditAction.quizCreate"),
      quiz_update: t("add.auditAction.quizUpdate"),
      state_transition: t("add.auditAction.stateTransition"),
      publish: t("add.auditAction.publish"),
      archive: t("add.auditAction.archive"),
      rollback: t("add.auditAction.rollback"),
      review_comment: t("add.auditAction.reviewComment"),
      flag_create: t("add.auditAction.flagCreate"),
      flag_resolve: t("add.auditAction.flagResolve"),
    }),
    [t]
  );
  const localeTag = useMemo(() => toLocaleTag(locale), [locale]);

  const loadTopics = useCallback(async () => {
    setIsLoadingTopics(true);
    setTopicsError(null);
    try {
      const res = await fetch("/api/quiz-builder", { cache: "no-store" });
      if (res.status === 401 || res.status === 403) {
        setTopics([]);
        setTopicsError(t("add.error.loginRequired"));
        return;
      }
      if (!res.ok) throw new Error(t("add.error.loadTopics"));
      const data = (await res.json()) as { topics: TopicSummary[] };
      setTopics(data.topics ?? []);
    } catch {
      setTopicsError(t("add.error.loadTopics"));
    } finally {
      setIsLoadingTopics(false);
    }
  }, [t]);

  useEffect(() => {
    let active = true;

    async function bootstrapSession() {
      setIsCheckingSession(true);
      setAuthError(null);
      try {
        const res = await fetch("/api/admin/session", { cache: "no-store" });
        if (!active) return;
        if (!res.ok) {
          setAdminSession(null);
          setTopics([]);
          return;
        }
        const data = (await res.json()) as { session?: AdminSession };
        if (!active) return;
        if (!data.session) {
          setAdminSession(null);
          setTopics([]);
          return;
        }
        setAdminSession(data.session);
        await loadTopics();
      } catch {
        if (!active) return;
        setAdminSession(null);
        setTopics([]);
      } finally {
        if (active) setIsCheckingSession(false);
      }
    }

    void bootstrapSession();
    return () => {
      active = false;
    };
  }, [loadTopics]);

  useEffect(() => {
    previewsRef.current = imagePreviews;
  }, [imagePreviews]);

  useEffect(() => {
    setTopicsPage(0);
  }, [topics.length]);

  useEffect(() => {
    setQuizzesPage(0);
  }, [selectedTopic?.id]);

  useEffect(() => {
    return () => {
      previewsRef.current.forEach((url) => URL.revokeObjectURL(url));
    };
  }, []);

  function clearPreviews() {
    previewsRef.current.forEach((url) => URL.revokeObjectURL(url));
    previewsRef.current = [];
    setImagePreviews([]);
  }

  async function handleAdminLogin() {
    if (!authToken.trim()) {
      setAuthError(t("add.error.adminTokenRequired"));
      return;
    }

    setIsAuthSubmitting(true);
    setAuthError(null);
    try {
      const response = await fetch("/api/admin/session", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ token: authToken.trim() }),
      });

      const data = (await response.json()) as {
        ok?: boolean;
        error?: string;
        session?: AdminSession;
      };

      if (!response.ok || !data.session) {
        setAuthError(data.error ?? t("add.error.authFailed"));
        return;
      }

      setAdminSession(data.session);
      setAuthToken("");
      await loadTopics();
    } catch {
      setAuthError(t("add.error.authFailed"));
    } finally {
      setIsAuthSubmitting(false);
    }
  }

  async function handleAdminLogout() {
    try {
      await fetch("/api/admin/session", { method: "DELETE" });
    } finally {
      setAdminSession(null);
      setTopics([]);
      setTopicsError(null);
      setStep(0);
      setSelectedTopic(null);
      setSaveError(null);
      setSaveSuccess(null);
      setLifecycle(null);
      setLifecycleError(null);
      setLifecycleComment("");
      setFlagReason("");
    }
  }

  function selectExistingTopic(topicId: string) {
    setSelectedTopic({ id: topicId, isNew: false });
    setQuizzesPage(0);
    setSaveSuccess(null);
    setQuizMode("existing");
    setSelectedQuizId(null);
    setQuizDraft("");
    setQuizTitle("");
    setQuizFile(null);
    setQuizData(null);
    setRevealedAnswers({});
    setImageFiles([]);
    clearPreviews();
    setLifecycle(null);
    setLifecycleError(null);
    setLifecycleComment("");
    setFlagReason("");
  }

  function useNewTopic() {
    if (!topicNameOk || !topicSlugOk || topicDuplicate) return;
    setSelectedTopic({ id: topicSlug, isNew: true });
    setQuizzesPage(0);
    setSaveSuccess(null);
    setQuizMode("new");
    setSelectedQuizId(null);
    setQuizDraft("");
    setQuizTitle("");
    setQuizFile(null);
    setQuizData(null);
    setRevealedAnswers({});
    setImageFiles([]);
    clearPreviews();
    setLifecycle(null);
    setLifecycleError(null);
    setLifecycleComment("");
    setFlagReason("");
  }

  async function loadExistingQuiz(quizId: string) {
    if (!selectedTopic) return;
    setIsLoadingQuiz(true);
    setQuizError(null);
    try {
      const res = await fetch(
        `/api/quiz-builder?topicId=${selectedTopic.id}&quizId=${quizId}`
      );
      if (res.status === 401 || res.status === 403) {
        setQuizError(t("add.error.invalidSession"));
        setAdminSession(null);
        setLifecycle(null);
        return;
      }
      if (!res.ok) throw new Error(t("add.error.loadQuiz"));
      const data = (await res.json()) as {
        quiz?: ParsedQuiz;
        lifecycle?: QuizLifecycleRecord;
      };
      if (!data.quiz || !Array.isArray(data.quiz.questions)) {
        throw new Error(t("add.error.invalidQuiz"));
      }
      setSelectedQuizId(quizId);
      setQuizDraft(quizId);
      setQuizTitle(String(data.quiz.title ?? ""));
      setQuizData({
        title: data.quiz.title,
        questions: data.quiz.questions.map((question, idx) => ({
          id: String(question?.id ?? `q${idx + 1}`),
          title: String(question?.title ?? ""),
          options: (question as ParsedQuestion).options ?? {},
          correct: String((question as ParsedQuestion).correct ?? ""),
          image: (question as ParsedQuestion).image,
        })),
      });
      setRevealedAnswers({});
      setImageFiles(new Array(data.quiz.questions.length).fill(null));
      clearPreviews();
      setLifecycle(data.lifecycle ?? null);
      setLifecycleError(null);
    } catch (err) {
      setQuizError(err instanceof Error ? err.message : t("add.error.loadQuiz"));
      setLifecycle(null);
    } finally {
      setIsLoadingQuiz(false);
    }
  }

  async function handleQuizFile(file: File | null) {
    setQuizMode("new");
    setQuizFile(file);
    setQuizError(null);
    setQuizData(null);
    setLifecycle(null);
    setLifecycleError(null);
    setRevealedAnswers({});
    if (!file) return;

    try {
      const text = await file.text();
      let parsed: ParsedQuiz;
      try {
        parsed = JSON.parse(text) as ParsedQuiz;
      } catch {
        setQuizError(t("add.error.invalidJson"));
        return;
      }
      if (!Array.isArray(parsed.questions) || parsed.questions.length === 0) {
        setQuizError(t("add.error.questionsRequired"));
        return;
      }

      const normalized = parsed.questions.map((question, idx) => {
        const id = String(question?.id ?? `q${idx + 1}`);
        const title = String(question?.title ?? "").trim();
        if (!title) {
          throw new Error(t("add.error.questionTitleMissing", { index: idx + 1 }));
        }
        if (!question?.options || typeof question.options !== "object") {
          throw new Error(t("add.error.questionOptionsInvalid", { index: idx + 1 }));
        }
        return {
          id,
          title,
          options: question.options ?? {},
          correct: String(question?.correct ?? ""),
        };
      });

      setQuizData({ title: parsed.title, questions: normalized });
      setRevealedAnswers({});
      setImageFiles(new Array(normalized.length).fill(null));
      clearPreviews();
    } catch (err) {
      setQuizError(err instanceof Error ? err.message : t("add.error.invalidJson"));
    }
  }

  function setQuestionImage(index: number, file: File | null) {
    setSaveSuccess(null);
    setSaveError(null);
    setImageFiles((prev) => {
      const next = [...prev];
      next[index] = file;
      return next;
    });
    setImagePreviews((prev) => {
      const next = [...prev];
      if (next[index]) URL.revokeObjectURL(next[index]);
      next[index] = file ? URL.createObjectURL(file) : "";
      return next;
    });
  }

  async function runLifecycleAction(
    action:
      | "submit_review"
      | "request_changes"
      | "publish"
      | "archive"
      | "restore_draft"
      | "rollback"
      | "comment"
      | "flag"
      | "resolve_flag",
    extra?: { versionId?: string; flagId?: string; reason?: string; comment?: string }
  ) {
    if (!selectedTopic || !selectedQuizId) {
      setLifecycleError(t("add.error.governanceQuizRequired"));
      return;
    }

    setLifecycleBusyAction(action);
    setLifecycleError(null);
    try {
      const response = await fetch("/api/quiz-builder", {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          action,
          topicId: selectedTopic.id,
          quizId: selectedQuizId,
          versionId: extra?.versionId,
          flagId: extra?.flagId,
          reason: extra?.reason,
          comment: extra?.comment,
        }),
      });

      const data = (await response.json()) as {
        error?: string;
        lifecycle?: QuizLifecycleRecord;
      };

      if (!response.ok || !data.lifecycle) {
        setLifecycleError(data.error ?? t("add.error.governanceActionFailed"));
        if (response.status === 401 || response.status === 403) {
          setAdminSession(null);
        }
        return;
      }

      setLifecycle(data.lifecycle);
      setLifecycleComment("");
      if (action === "flag") {
        setFlagReason("");
      }

      await loadTopics();

      if (["rollback", "publish"].includes(action)) {
        await loadExistingQuiz(selectedQuizId);
      }
    } catch {
      setLifecycleError(t("add.error.governanceActionFailed"));
    } finally {
      setLifecycleBusyAction(null);
    }
  }

  async function handleSave() {
    if (
      !canMutate ||
      !selectedTopic ||
      !quizData ||
      (!quizSlug && quizMode === "new") ||
      (quizMode === "new" && (!quizFile || !quizSlugOk || quizDuplicate))
    ) {
      return;
    }
    setIsSaving(true);
    setSaveError(null);
    setSaveSuccess(null);

    try {
      const form = new FormData();
      form.append("topicId", selectedTopic.id);
      const quizId = quizMode === "existing" ? selectedQuizId : quizSlug;
      if (!quizId) throw new Error(t("add.error.invalidQuiz"));
      form.append("quizId", quizId);
      if (quizMode === "new") {
        if (quizTitle.trim()) form.append("quizTitle", quizTitle.trim());
        if (quizFile) form.append("quizFile", quizFile);
      }

      imageFiles.forEach((file, idx) => {
        if (file) form.append(`image_${idx}`, file);
      });

      const res = await fetch("/api/quiz-builder", {
        method: quizMode === "new" ? "POST" : "PUT",
        body: form,
      });

      if (!res.ok) {
        const data = (await res.json()) as {
          error?: string;
          code?: string;
          retryAfterMs?: number;
        };
        if (res.status === 401 || res.status === 403) {
          setAdminSession(null);
        }
        if (data.code === "RATE_LIMITED" && data.retryAfterMs) {
          setSaveError(
            t("add.error.rateLimited", {
              seconds: Math.ceil(data.retryAfterMs / 1000),
            })
          );
          return;
        }
        setSaveError(data?.error ?? t("add.error.saveQuiz"));
        return;
      }

      setSaveSuccess(t("add.success.saveQuiz"));
      setStep(0);
      setTopicDraft("");
      setSelectedTopic(null);
      setQuizMode("new");
      setSelectedQuizId(null);
      setQuizDraft("");
      setQuizTitle("");
      setQuizFile(null);
      setQuizData(null);
      setRevealedAnswers({});
      setImageFiles([]);
      clearPreviews();
      setLifecycle(null);
      setLifecycleError(null);
      setLifecycleComment("");
      setFlagReason("");

      await loadTopics();
    } catch {
      setSaveError(t("add.error.saveQuiz"));
    } finally {
      setIsSaving(false);
    }
  }

  const canAdvanceTopic =
    Boolean(selectedTopic) ||
    (topicNameOk && topicSlugOk && !topicDuplicate && topicSlug);
  const canAdvanceQuiz =
    canMutate &&
    (quizMode === "new"
      ? Boolean(quizData) &&
        Boolean(quizFile) &&
        quizNameOk &&
        quizSlugOk &&
        !quizDuplicate
      : Boolean(quizData) && Boolean(selectedQuizId));

  const currentTopic = selectedTopic
    ? topics.find((t) => t.id === selectedTopic.id) ?? null
    : null;

  const topicsPageCount = Math.max(
    1,
    Math.ceil(topics.length / TOPICS_PER_PAGE)
  );
  const topicsPageSafe = Math.min(topicsPage, topicsPageCount - 1);
  const pagedTopics = topics.slice(
    topicsPageSafe * TOPICS_PER_PAGE,
    (topicsPageSafe + 1) * TOPICS_PER_PAGE
  );

  const quizzes = currentTopic?.quizzes ?? [];
  const quizzesPageCount = Math.max(
    1,
    Math.ceil(quizzes.length / QUIZZES_PER_PAGE)
  );
  const quizzesPageSafe = Math.min(quizzesPage, quizzesPageCount - 1);
  const pagedQuizzes = quizzes.slice(
    quizzesPageSafe * QUIZZES_PER_PAGE,
    (quizzesPageSafe + 1) * QUIZZES_PER_PAGE
  );

  if (isCheckingSession) {
    return (
      <main className="min-h-screen bg-gradient-to-br from-slate-950 via-indigo-950 to-slate-950 p-4 sm:p-8 text-white">
        <div className="mx-auto w-full max-w-3xl rounded-3xl border border-white/10 bg-black/30 p-8 text-center">
          {t("add.session.checking")}
        </div>
      </main>
    );
  }

  if (!adminSession) {
    return (
      <main className="min-h-screen bg-gradient-to-br from-slate-950 via-indigo-950 to-slate-950 p-4 sm:p-8 text-white">
        <div className="mx-auto w-full max-w-3xl rounded-3xl border border-white/10 bg-black/30 p-8">
          <div className="text-sm opacity-70">{t("add.auth.badge")}</div>
          <div className="text-3xl font-semibold">{t("add.auth.title")}</div>
          <div className="mt-2 text-sm opacity-70">
            {t("add.auth.subtitle")}
          </div>
          <div className="mt-6 space-y-3">
            <label className="block text-sm opacity-80" htmlFor="admin-login-token">
              {t("add.auth.token")}
            </label>
            <input
              id="admin-login-token"
              type="password"
              value={authToken}
              onChange={(e) => setAuthToken(e.target.value)}
              placeholder={t("add.auth.placeholder")}
              className="w-full rounded-xl border border-white/10 bg-black/40 px-3 py-2 text-white focus:outline-none focus:ring-2 focus:ring-white/20"
            />
            {authError && <div className="text-sm text-rose-200">{authError}</div>}
            <button
              type="button"
              onClick={handleAdminLogin}
              disabled={isAuthSubmitting}
              className="rounded-xl bg-emerald-500/30 px-4 py-2 text-sm font-semibold hover:bg-emerald-500/40 disabled:opacity-40 transition"
            >
              {isAuthSubmitting ? t("add.auth.submitting") : t("add.auth.submit")}
            </button>
          </div>
        </div>
      </main>
    );
  }

  return (
    <main className="min-h-screen bg-gradient-to-br from-slate-950 via-indigo-950 to-slate-950 p-4 sm:p-8 text-white">
      <div className="mx-auto w-full max-w-5xl">
        <div className="mb-6 flex flex-wrap items-start justify-between gap-4">
          <div>
            <div className="text-sm opacity-70">{t("add.badge")}</div>
            <div className="text-3xl font-semibold">{t("add.title")}</div>
            <div className="mt-2 text-sm opacity-70">
              {t("add.subtitle")}
            </div>
            <div className="mt-2 text-xs opacity-70">
              {t("add.sessionRole")}{" "}
              <span className="font-semibold">
                {roleLabels[adminSession.role] ?? adminSession.role}
              </span>
            </div>
          </div>
          <button
            type="button"
            onClick={handleAdminLogout}
            className="rounded-xl bg-white/10 px-4 py-2 text-xs font-semibold hover:bg-white/20 transition"
          >
            {t("add.logout")}
          </button>
        </div>

        {!canMutate && (
          <div className="mb-4 rounded-2xl bg-amber-500/15 p-4 text-amber-100">
            {t("add.readonly")}
          </div>
        )}

        <div className="mb-6 flex flex-wrap gap-2">
          {stepLabels.map((label, idx) => (
            <div
              key={label}
              className={[
                "rounded-full px-4 py-1 text-sm font-semibold",
                idx === step ? "bg-white/20" : "bg-black/30 opacity-70",
              ].join(" ")}
            >
              {idx + 1}. {label}
            </div>
          ))}
        </div>

        {saveSuccess && (
          <div className="mb-4 rounded-2xl bg-emerald-500/15 p-4 text-emerald-100">
            {saveSuccess}
          </div>
        )}

        {step === 0 && (
          <section className="rounded-3xl bg-white/10 p-6 backdrop-blur">
            <div className="text-xl font-semibold">{t("add.topic.title")}</div>
            <div className="mt-2 text-sm opacity-80">
              {t("add.topic.subtitle")}
            </div>

            <div className="mt-5 grid gap-4">
              <div className="rounded-2xl border border-white/10 bg-black/30 p-4">
                <div className="text-sm opacity-70">{t("add.topic.new")}</div>
                <input
                  value={topicDraft}
                  onChange={(e) => setTopicDraft(e.target.value)}
                  placeholder={t("add.topic.placeholder")}
                  className="mt-2 w-full rounded-xl border border-white/10 bg-black/40 px-3 py-2 text-white focus:outline-none focus:ring-2 focus:ring-white/20"
                />
                <div className="mt-2 text-xs opacity-70">
                  {t("add.slug")}{" "}
                  <span className="font-semibold">{topicSlug || "—"}</span>
                </div>
                {topicDuplicate && (
                  <div className="mt-2 text-xs text-rose-200">
                    {t("add.topic.duplicate")}
                  </div>
                )}
                {!topicSlugOk && topicDraft.trim() && (
                  <div className="mt-2 text-xs text-rose-200">
                    {t("add.slug.invalid")}
                  </div>
                )}
                <button
                  type="button"
                  onClick={useNewTopic}
                  disabled={!topicNameOk || !topicSlugOk || topicDuplicate}
                  className="mt-3 rounded-xl bg-white/10 px-3 py-2 text-sm font-semibold hover:bg-white/20 disabled:opacity-40 transition"
                >
                  {t("add.topic.use")}
                </button>
              </div>

              <div className="rounded-2xl border border-white/10 bg-black/30 p-4">
                <div className="text-sm opacity-70">{t("add.topic.existing")}</div>
                {isLoadingTopics ? (
                  <div className="mt-3 text-sm opacity-80">{t("common.loading")}</div>
                ) : topicsError ? (
                  <div className="mt-3 text-sm text-rose-200">{topicsError}</div>
                ) : (
                  <>
                    <div className="mt-3 grid gap-2 sm:grid-cols-2">
                      {pagedTopics.map((topic) => {
                        const missingImages = topic.quizzes.reduce(
                          (sum, quiz) => sum + quiz.missingImages,
                          0
                        );
                        return (
                          <button
                            key={topic.id}
                            type="button"
                            onClick={() => selectExistingTopic(topic.id)}
                            className={[
                              "rounded-xl border px-3 py-2 text-left text-sm transition",
                              selectedTopic?.id === topic.id
                                ? "border-emerald-300/70 bg-emerald-500/20"
                                : "border-white/10 bg-white/5 hover:border-white/20",
                            ].join(" ")}
                          >
                            <div className="font-semibold">{topic.title}</div>
                            <div className="text-xs opacity-70">
                              {t("add.topic.quizCount", { count: topic.quizzes.length })}
                            </div>
                            <div className="text-xs opacity-70">
                              {missingImages === 0
                                ? t("add.topic.imagesComplete")
                                : t("add.topic.imagesMissing", {
                                    count: missingImages,
                                  })}
                            </div>
                          </button>
                        );
                      })}
                    </div>
                    {topicsPageCount > 1 && (
                      <div className="mt-4 flex items-center justify-between text-xs opacity-80">
                        <button
                          type="button"
                          onClick={() =>
                            setTopicsPage((prev) => Math.max(0, prev - 1))
                          }
                          disabled={topicsPageSafe === 0}
                          className="rounded-lg bg-white/10 px-3 py-1 font-semibold hover:bg-white/20 disabled:opacity-40 transition"
                        >
                          {`← ${t("add.pagination.previous")}`}
                        </button>
                        <div>
                          {t("add.pagination.pageOf", {
                            current: topicsPageSafe + 1,
                            total: topicsPageCount,
                          })}
                        </div>
                        <button
                          type="button"
                          onClick={() =>
                            setTopicsPage((prev) =>
                              Math.min(topicsPageCount - 1, prev + 1)
                            )
                          }
                          disabled={topicsPageSafe >= topicsPageCount - 1}
                          className="rounded-lg bg-white/10 px-3 py-1 font-semibold hover:bg-white/20 disabled:opacity-40 transition"
                        >
                          {`${t("add.pagination.next")} →`}
                        </button>
                      </div>
                    )}
                  </>
                )}
              </div>
            </div>

            <div className="mt-6 flex items-center justify-between">
              <div className="text-sm opacity-70">
                {selectedTopic ? (
                  <>
                    {t("add.topic.selected")}{" "}
                    <span className="font-semibold">{selectedTopic.id}</span>
                  </>
                ) : (
                  t("add.topic.selectPrompt")
                )}
              </div>
              <button
                type="button"
                disabled={!canAdvanceTopic}
                onClick={() => {
                  if (!selectedTopic && topicNameOk && topicSlugOk && !topicDuplicate) {
                    setSelectedTopic({ id: topicSlug, isNew: true });
                  }
                  setStep(1);
                }}
                className="rounded-xl bg-emerald-500/30 px-4 py-2 text-sm font-semibold hover:bg-emerald-500/40 disabled:opacity-40 transition"
              >
                {`${t("add.next")} →`}
              </button>
            </div>
          </section>
        )}

        {step === 1 && (
          <section className="rounded-3xl bg-white/10 p-6 backdrop-blur">
            <div className="text-xl font-semibold">{t("add.quiz.title")}</div>
            <div className="mt-2 text-sm opacity-80">
              {t("add.quiz.subtitle")}
            </div>

            <div
              className={[
                "mt-5 grid gap-4",
                quizMode === "existing" ? "" : "lg:grid-cols-[1.1fr_1fr]",
              ].join(" ")}
            >
              <div className="rounded-2xl border border-white/10 bg-black/30 p-4">
                <div className="mb-3 flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setQuizMode("new");
                      setSelectedQuizId(null);
                      setQuizDraft("");
                      setQuizTitle("");
                      setQuizFile(null);
                      setQuizData(null);
                      setLifecycle(null);
                      setLifecycleError(null);
                      setLifecycleComment("");
                      setFlagReason("");
                      setRevealedAnswers({});
                      setImageFiles([]);
                      clearPreviews();
                    }}
                    className={[
                      "rounded-full px-3 py-1 text-xs font-semibold transition",
                      quizMode === "new"
                        ? "bg-emerald-500/30"
                        : "bg-white/10 hover:bg-white/20",
                    ].join(" ")}
                  >
                    {t("add.quiz.mode.new")}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setQuizMode("existing");
                      setSelectedQuizId(null);
                      setQuizDraft("");
                      setQuizTitle("");
                      setQuizFile(null);
                      setQuizData(null);
                      setLifecycle(null);
                      setLifecycleError(null);
                      setLifecycleComment("");
                      setFlagReason("");
                      setRevealedAnswers({});
                      setImageFiles([]);
                      clearPreviews();
                    }}
                    className={[
                      "rounded-full px-3 py-1 text-xs font-semibold transition",
                      quizMode === "existing"
                        ? "bg-emerald-500/30"
                        : "bg-white/10 hover:bg-white/20",
                    ].join(" ")}
                  >
                    {t("add.quiz.mode.existing")}
                  </button>
                </div>

                {quizMode === "existing" ? (
                  <>
                    <div className="text-sm opacity-70">{t("add.quiz.selectExisting")}</div>
                    {currentTopic && currentTopic.quizzes.length > 0 ? (
                      <>
                        <div className="mt-3 grid gap-2 sm:grid-cols-2">
                          {pagedQuizzes.map((quiz) => {
                            const imageCount =
                              quiz.questionCount - quiz.missingImages;
                            return (
                              <button
                                key={quiz.id}
                                type="button"
                                onClick={() => loadExistingQuiz(quiz.id)}
                                className={[
                                  "rounded-xl border px-3 py-2 text-left text-sm transition",
                                  selectedQuizId === quiz.id
                                    ? "border-emerald-300/70 bg-emerald-500/20"
                                    : "border-white/10 bg-white/5 hover:border-white/20",
                                ].join(" ")}
                              >
                                <div className="font-semibold">{quiz.title}</div>
                                <div className="text-xs opacity-70">
                                  {t("add.quiz.questionCount", {
                                    count: quiz.questionCount,
                                  })}
                                </div>
                                <div className="text-xs opacity-70">
                                  {t("add.quiz.imageCount", {
                                    current: imageCount,
                                    total: quiz.questionCount,
                                  })}
                                </div>
                                <div className="text-xs opacity-80">
                                  {t("add.quiz.state")}{" "}
                                  <span className="font-semibold">
                                    {lifecycleLabels[quiz.state] ?? quiz.state}
                                  </span>
                                </div>
                                <div className="text-xs opacity-70">
                                  {t("add.quiz.flagCommentSummary", {
                                    flags: quiz.openFlags,
                                    comments: quiz.commentsCount,
                                  })}
                                </div>
                              </button>
                            );
                          })}
                        </div>
                        {quizzesPageCount > 1 && (
                          <div className="mt-4 flex items-center justify-between text-xs opacity-80">
                            <button
                              type="button"
                              onClick={() =>
                                setQuizzesPage((prev) => Math.max(0, prev - 1))
                              }
                              disabled={quizzesPageSafe === 0}
                              className="rounded-lg bg-white/10 px-3 py-1 font-semibold hover:bg-white/20 disabled:opacity-40 transition"
                            >
                              {`← ${t("add.pagination.previous")}`}
                            </button>
                            <div>
                              {t("add.pagination.pageOf", {
                                current: quizzesPageSafe + 1,
                                total: quizzesPageCount,
                              })}
                            </div>
                            <button
                              type="button"
                              onClick={() =>
                                setQuizzesPage((prev) =>
                                  Math.min(quizzesPageCount - 1, prev + 1)
                                )
                              }
                              disabled={quizzesPageSafe >= quizzesPageCount - 1}
                              className="rounded-lg bg-white/10 px-3 py-1 font-semibold hover:bg-white/20 disabled:opacity-40 transition"
                            >
                              {`${t("add.pagination.next")} →`}
                            </button>
                          </div>
                        )}
                      </>
                    ) : (
                      <div className="mt-3 text-sm opacity-70">
                        {t("add.quiz.noneAvailable")}
                      </div>
                    )}
                    {isLoadingQuiz && (
                      <div className="mt-3 text-sm opacity-70">
                        {t("add.quiz.loading")}
                      </div>
                    )}
                  </>
                ) : (
                  <>
                    <div className="text-sm opacity-70">{t("add.quiz.name")}</div>
                    <input
                      value={quizDraft}
                      onChange={(e) => setQuizDraft(e.target.value)}
                      placeholder={t("add.quiz.placeholder")}
                      className="mt-2 w-full rounded-xl border border-white/10 bg-black/40 px-3 py-2 text-white focus:outline-none focus:ring-2 focus:ring-white/20"
                    />
                    <div className="mt-2 text-xs opacity-70">
                      {t("add.slug")}{" "}
                      <span className="font-semibold">{quizSlug || "—"}</span>
                    </div>
                    {quizDuplicate && (
                      <div className="mt-2 text-xs text-rose-200">
                        {t("add.quiz.duplicate")}
                      </div>
                    )}
                    {!quizSlugOk && quizDraft.trim() && (
                      <div className="mt-2 text-xs text-rose-200">
                        {t("add.slug.invalid")}
                      </div>
                    )}
                    <div className="mt-4 text-sm opacity-70">
                      {t("add.quiz.optionalTitle")}
                    </div>
                    <input
                      value={quizTitle}
                      onChange={(e) => setQuizTitle(e.target.value)}
                      placeholder={t("add.quiz.titlePlaceholder")}
                      className="mt-2 w-full rounded-xl border border-white/10 bg-black/40 px-3 py-2 text-white focus:outline-none focus:ring-2 focus:ring-white/20"
                    />
                    <div className="mt-4 text-sm opacity-70">{t("add.quiz.jsonFile")}</div>
                    <div className="mt-2 flex flex-wrap items-center gap-3">
                      <label
                        htmlFor="quiz-json-file"
                        className="cursor-pointer rounded-xl bg-white/10 px-4 py-2 text-sm font-semibold transition hover:bg-white/20"
                      >
                        {t("add.quiz.selectFile")}
                      </label>
                      <input
                        id="quiz-json-file"
                        type="file"
                        accept="application/json"
                        onChange={(e) => handleQuizFile(e.target.files?.[0] ?? null)}
                        className="hidden"
                      />
                      <div className="text-xs opacity-70">
                        {quizFile ? quizFile.name : t("add.quiz.noFile")}
                      </div>
                    </div>
                  </>
                )}
                {quizError && (
                  <div className="mt-2 text-xs text-rose-200">{quizError}</div>
                )}
              </div>
              {quizMode !== "existing" && (
                <div className="rounded-2xl border border-white/10 bg-black/30 p-4">
                  <div className="text-sm opacity-70">{t("add.preview.title")}</div>
                  {quizData ? (
                    <div className="mt-3 space-y-2 text-sm">
                      <div>
                        <span className="opacity-70">{t("add.preview.quizTitle")}</span>{" "}
                        <span className="font-semibold">
                          {quizData.title ||
                            quizTitle ||
                            selectedQuizId ||
                            quizSlug}
                        </span>
                      </div>
                      <div>
                        <span className="opacity-70">{t("add.preview.questions")}</span>{" "}
                        <span className="font-semibold">
                          {quizData.questions.length}
                        </span>
                      </div>
                    </div>
                  ) : (
                    <div className="mt-3 text-sm opacity-70">
                      {t("add.preview.empty")}
                    </div>
                  )}

                  {currentTopic && (
                    <div className="mt-4 text-xs opacity-70">
                      {t("add.preview.currentTopic")}{" "}
                      <span className="font-semibold">
                        {currentTopic.title}
                      </span>
                    </div>
                  )}
                </div>
              )}
            </div>

            {quizMode === "existing" && (
              <div className="mt-4 rounded-2xl border border-white/10 bg-black/30 p-4">
                <div className="text-sm opacity-70">{t("add.preview.title")}</div>
                {quizData ? (
                  <div className="mt-3 space-y-2 text-sm">
                    <div>
                      <span className="opacity-70">{t("add.preview.quizTitle")}</span>{" "}
                      <span className="font-semibold">
                        {quizData.title || quizTitle || selectedQuizId || quizSlug}
                      </span>
                    </div>
                    <div>
                      <span className="opacity-70">{t("add.preview.questions")}</span>{" "}
                      <span className="font-semibold">
                        {quizData.questions.length}
                      </span>
                    </div>
                  </div>
                ) : (
                  <div className="mt-3 text-sm opacity-70">
                    {t("add.preview.empty")}
                  </div>
                )}

                {currentTopic && (
                  <div className="mt-4 text-xs opacity-70">
                    {t("add.preview.currentTopic")}{" "}
                    <span className="font-semibold">{currentTopic.title}</span>
                  </div>
                )}
              </div>
            )}

            {quizMode === "existing" && selectedQuizId && lifecycle && (
              <div className="mt-4 rounded-2xl border border-white/10 bg-black/30 p-4">
                <div className="text-sm opacity-70">{t("add.governance.title")}</div>
                <div className="mt-2 text-sm">
                  {t("add.governance.currentState")}{" "}
                  <span className="font-semibold">
                    {lifecycleLabels[lifecycle.state] ?? lifecycle.state}
                  </span>
                </div>
                <div className="mt-1 text-xs opacity-70">
                  {t("add.governance.versionLine", {
                    current: lifecycle.currentVersionId ?? "—",
                    published: lifecycle.publishedVersionId ?? "—",
                  })}
                </div>

                <div className="mt-4 grid gap-3 sm:grid-cols-2">
                  <button
                    type="button"
                    onClick={() => runLifecycleAction("submit_review", { comment: lifecycleComment })}
                    disabled={lifecycleBusyAction !== null || lifecycle.state !== "draft"}
                    className="rounded-xl bg-white/10 px-3 py-2 text-xs font-semibold hover:bg-white/20 disabled:opacity-40 transition"
                  >
                    {lifecycleBusyAction === "submit_review"
                      ? t("add.governance.submittingReview")
                      : t("add.governance.submitReview")}
                  </button>
                  <button
                    type="button"
                    onClick={() => runLifecycleAction("request_changes", { comment: lifecycleComment })}
                    disabled={lifecycleBusyAction !== null || lifecycle.state !== "in_review"}
                    className="rounded-xl bg-white/10 px-3 py-2 text-xs font-semibold hover:bg-white/20 disabled:opacity-40 transition"
                  >
                    {lifecycleBusyAction === "request_changes"
                      ? t("add.governance.requestingChanges")
                      : t("add.governance.requestChanges")}
                  </button>
                  <button
                    type="button"
                    onClick={() => runLifecycleAction("publish", { comment: lifecycleComment })}
                    disabled={lifecycleBusyAction !== null || lifecycle.state !== "in_review"}
                    className="rounded-xl bg-emerald-500/30 px-3 py-2 text-xs font-semibold hover:bg-emerald-500/40 disabled:opacity-40 transition"
                  >
                    {lifecycleBusyAction === "publish"
                      ? t("add.governance.publishing")
                      : t("add.governance.publish")}
                  </button>
                  <button
                    type="button"
                    onClick={() => runLifecycleAction("archive", { comment: lifecycleComment })}
                    disabled={lifecycleBusyAction !== null || lifecycle.state !== "published"}
                    className="rounded-xl bg-amber-500/30 px-3 py-2 text-xs font-semibold hover:bg-amber-500/40 disabled:opacity-40 transition"
                  >
                    {lifecycleBusyAction === "archive"
                      ? t("add.governance.archiving")
                      : t("add.governance.archive")}
                  </button>
                </div>

                <div className="mt-3">
                  <button
                    type="button"
                    onClick={() => runLifecycleAction("restore_draft", { comment: lifecycleComment })}
                    disabled={lifecycleBusyAction !== null || lifecycle.state !== "archived"}
                    className="rounded-xl bg-white/10 px-3 py-2 text-xs font-semibold hover:bg-white/20 disabled:opacity-40 transition"
                  >
                    {lifecycleBusyAction === "restore_draft"
                      ? t("add.governance.restoringDraft")
                      : t("add.governance.restoreDraft")}
                  </button>
                </div>

                <div className="mt-4 text-xs opacity-80">
                  {t("add.governance.commentLabel")}
                </div>
                <textarea
                  value={lifecycleComment}
                  onChange={(e) => setLifecycleComment(e.target.value)}
                  rows={2}
                  className="mt-1 w-full rounded-xl border border-white/10 bg-black/40 px-3 py-2 text-sm text-white focus:outline-none focus:ring-2 focus:ring-white/20"
                  placeholder={t("add.governance.commentPlaceholder")}
                />
                <div className="mt-2">
                  <button
                    type="button"
                    onClick={() => runLifecycleAction("comment", { comment: lifecycleComment })}
                    disabled={lifecycleBusyAction !== null || !lifecycleComment.trim()}
                    className="rounded-xl bg-white/10 px-3 py-2 text-xs font-semibold hover:bg-white/20 disabled:opacity-40 transition"
                  >
                    {lifecycleBusyAction === "comment"
                      ? t("add.governance.savingComment")
                      : t("add.governance.addComment")}
                  </button>
                </div>

                <div className="mt-4 text-xs opacity-80">{t("add.governance.flagLabel")}</div>
                <input
                  value={flagReason}
                  onChange={(e) => setFlagReason(e.target.value)}
                  placeholder={t("add.governance.flagPlaceholder")}
                  className="mt-1 w-full rounded-xl border border-white/10 bg-black/40 px-3 py-2 text-sm text-white focus:outline-none focus:ring-2 focus:ring-white/20"
                />
                <div className="mt-2">
                  <button
                    type="button"
                    onClick={() => runLifecycleAction("flag", { reason: flagReason })}
                    disabled={lifecycleBusyAction !== null || !flagReason.trim()}
                    className="rounded-xl bg-rose-500/30 px-3 py-2 text-xs font-semibold hover:bg-rose-500/40 disabled:opacity-40 transition"
                  >
                    {lifecycleBusyAction === "flag"
                      ? t("add.governance.creatingFlag")
                      : t("add.governance.createFlag")}
                  </button>
                </div>

                <div className="mt-4 text-xs opacity-80">{t("add.governance.versions")}</div>
                <div className="mt-2 max-h-44 space-y-2 overflow-auto pr-1">
                  {lifecycle.versions.length === 0 ? (
                    <div className="text-xs opacity-70">{t("add.governance.noVersions")}</div>
                  ) : (
                    lifecycle.versions
                      .slice()
                      .reverse()
                      .map((version) => (
                        <div
                          key={version.versionId}
                          className="rounded-xl border border-white/10 bg-white/5 p-2 text-xs"
                        >
                          <div className="font-semibold">{version.versionId}</div>
                          <div className="opacity-70">
                            {new Intl.DateTimeFormat(localeTag, {
                              dateStyle: "medium",
                              timeStyle: "short",
                            }).format(new Date(version.createdAt))}{" "}
                            • {roleLabels[version.role] ?? version.role}
                          </div>
                          <div className="opacity-70">
                            {t("add.governance.action")}{" "}
                            {auditActionLabels[version.action] ?? version.action}
                          </div>
                          {version.note && <div className="opacity-80">{version.note}</div>}
                          <button
                            type="button"
                            onClick={() =>
                              runLifecycleAction("rollback", {
                                versionId: version.versionId,
                                comment: lifecycleComment,
                              })
                            }
                            disabled={lifecycleBusyAction !== null}
                            className="mt-2 rounded-lg bg-white/10 px-2 py-1 text-[11px] font-semibold hover:bg-white/20 disabled:opacity-40 transition"
                          >
                            {lifecycleBusyAction === "rollback" &&
                            lifecycle.currentVersionId !== version.versionId
                              ? t("add.governance.rollingBack")
                              : t("add.governance.rollback")}
                          </button>
                        </div>
                      ))
                  )}
                </div>

                <div className="mt-4 text-xs opacity-80">{t("add.governance.flags")}</div>
                <div className="mt-2 space-y-2">
                  {lifecycle.flags.length === 0 ? (
                    <div className="text-xs opacity-70">{t("add.governance.noFlags")}</div>
                  ) : (
                    lifecycle.flags.map((flag) => (
                      <div
                        key={flag.id}
                        className="rounded-xl border border-white/10 bg-white/5 p-2 text-xs"
                      >
                        <div className="font-semibold">{flag.reason}</div>
                        <div className="opacity-70">
                          {flagStatusLabels[flag.status] ?? flag.status} • {flag.createdBy}
                        </div>
                        {flag.status === "open" && (
                          <button
                            type="button"
                            onClick={() =>
                              runLifecycleAction("resolve_flag", {
                                flagId: flag.id,
                                comment: lifecycleComment,
                              })
                            }
                            disabled={lifecycleBusyAction !== null}
                            className="mt-2 rounded-lg bg-white/10 px-2 py-1 text-[11px] font-semibold hover:bg-white/20 disabled:opacity-40 transition"
                          >
                            {t("add.governance.resolveFlag")}
                          </button>
                        )}
                      </div>
                    ))
                  )}
                </div>

                <div className="mt-4 text-xs opacity-80">{t("add.governance.audit")}</div>
                <div className="mt-2 max-h-52 space-y-2 overflow-auto pr-1">
                  {lifecycle.audit.length === 0 ? (
                    <div className="text-xs opacity-70">{t("add.governance.noAudit")}</div>
                  ) : (
                    lifecycle.audit
                      .slice()
                      .reverse()
                      .map((entry) => (
                        <div
                          key={entry.id}
                          className="rounded-xl border border-white/10 bg-white/5 p-2 text-xs"
                        >
                          <div className="font-semibold">
                            {auditActionLabels[entry.action] ?? entry.action} • {entry.actor}
                          </div>
                          <div className="opacity-70">
                            {new Intl.DateTimeFormat(localeTag, {
                              dateStyle: "medium",
                              timeStyle: "short",
                            }).format(new Date(entry.createdAt))}{" "}
                            • {roleLabels[entry.role] ?? entry.role}
                          </div>
                          {entry.fromState || entry.toState ? (
                            <div className="opacity-70">
                              {t("add.audit.stateChange", {
                                from:
                                  (entry.fromState &&
                                    (lifecycleLabels[entry.fromState] ?? entry.fromState)) ||
                                  "—",
                                to:
                                  (entry.toState &&
                                    (lifecycleLabels[entry.toState] ?? entry.toState)) ||
                                  "—",
                              })}
                            </div>
                          ) : null}
                          {entry.versionId ? (
                            <div className="opacity-70">
                              {t("add.audit.version", { version: entry.versionId })}
                            </div>
                          ) : null}
                          {entry.note ? <div className="opacity-80">{entry.note}</div> : null}
                          {entry.changes ? (
                            <div className="mt-2 rounded-lg bg-black/30 px-2 py-2 text-[11px] opacity-90">
                              <div>
                                {t("add.audit.questionCount", {
                                  before: entry.changes.questionCountBefore,
                                  after: entry.changes.questionCountAfter,
                                })}
                              </div>
                              {entry.changes.titleChanged ? (
                                <div>{t("add.audit.titleChanged")}</div>
                              ) : null}
                              {entry.changes.addedQuestionIds.length > 0 ? (
                                <div>
                                  {t("add.audit.addedQuestions", {
                                    ids: entry.changes.addedQuestionIds.join(", "),
                                  })}
                                </div>
                              ) : null}
                              {entry.changes.removedQuestionIds.length > 0 ? (
                                <div>
                                  {t("add.audit.removedQuestions", {
                                    ids: entry.changes.removedQuestionIds.join(", "),
                                  })}
                                </div>
                              ) : null}
                              {entry.changes.changedQuestionIds.length > 0 ? (
                                <div>
                                  {t("add.audit.changedQuestions", {
                                    ids: entry.changes.changedQuestionIds.join(", "),
                                  })}
                                </div>
                              ) : null}
                              {entry.changes.optionTextChangeCount > 0 ? (
                                <div>
                                  {t("add.audit.optionChanges", {
                                    count: entry.changes.optionTextChangeCount,
                                  })}
                                </div>
                              ) : null}
                              {entry.changes.correctAnswerChangeCount > 0 ? (
                                <div>
                                  {t("add.audit.correctChanges", {
                                    count: entry.changes.correctAnswerChangeCount,
                                  })}
                                </div>
                              ) : null}
                              {entry.changes.imageChangeCount > 0 ? (
                                <div>
                                  {t("add.audit.imageChanges", {
                                    count: entry.changes.imageChangeCount,
                                  })}
                                </div>
                              ) : null}
                            </div>
                          ) : null}
                        </div>
                      ))
                  )}
                </div>

                {lifecycleError && (
                  <div className="mt-3 rounded-xl bg-rose-500/15 p-3 text-xs text-rose-100">
                    {lifecycleError}
                  </div>
                )}
              </div>
            )}

            <div className="mt-6 flex items-center justify-between">
              <button
                type="button"
                onClick={() => setStep(0)}
                className="rounded-xl bg-white/10 px-4 py-2 text-sm font-semibold hover:bg-white/20 transition"
              >
                {`← ${t("common.back")}`}
              </button>
              <button
                type="button"
                disabled={!canAdvanceQuiz}
                onClick={() => setStep(2)}
                className="rounded-xl bg-emerald-500/30 px-4 py-2 text-sm font-semibold hover:bg-emerald-500/40 disabled:opacity-40 transition"
              >
                {`${t("add.next")} →`}
              </button>
            </div>
          </section>
        )}

        {step === 2 && quizData && (
          <section className="rounded-3xl bg-white/10 p-6 backdrop-blur">
            <div className="text-xl font-semibold">{t("add.images.title")}</div>
            <div className="mt-2 text-sm opacity-80">
              {t("add.images.subtitle")}
            </div>

            <div className="mt-5 grid gap-4">
              {quizData.questions.map((question, idx) => {
                const preview = imagePreviews[idx];
                const existingImage = question.image;
                const isAnswerRevealed = Boolean(revealedAnswers[question.id]);
                const selectedImageName = imageFiles[idx]?.name ?? null;
                return (
                  <div
                    key={question.id}
                    className="rounded-2xl border border-white/10 bg-black/30 p-4"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div>
                        <div className="text-sm opacity-70">
                          {t("add.images.questionLabel", {
                            index: idx + 1,
                            id: question.id,
                          })}
                        </div>
                        <div className="text-lg font-semibold">{question.title}</div>
                        <div className="text-xs opacity-70">
                          {t("add.images.fileName", { index: idx + 1 })}
                        </div>
                      </div>
                    </div>

                    <div className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-5">
                      {Object.entries(question.options).map(([key, value]) => (
                        <div
                          key={key}
                          className={[
                            "rounded-xl border px-3 py-2 text-xs",
                            key === question.correct && isAnswerRevealed
                              ? "border-emerald-300/70 bg-emerald-500/20"
                              : "border-white/10 bg-white/5",
                          ].join(" ")}
                        >
                          <div className="font-semibold">{key}</div>
                          <div className="opacity-80">{value}</div>
                        </div>
                      ))}
                    </div>

                    <div className="mt-4 flex flex-wrap items-center gap-3">
                      <div className="flex flex-wrap items-center gap-3">
                        <label
                          htmlFor={`question-image-${idx}`}
                          className="cursor-pointer rounded-xl bg-white/10 px-4 py-2 text-xs font-semibold transition hover:bg-white/20"
                        >
                          {t("add.images.pick")}
                        </label>
                        <input
                          id={`question-image-${idx}`}
                          type="file"
                          accept="image/jpeg"
                          onChange={(e) => {
                            const file = e.target.files?.[0] ?? null;
                            if (file && !isJpeg(file)) {
                              setSaveError(
                                t("add.images.jpgOnly", { index: idx + 1 })
                              );
                              return;
                            }
                            setQuestionImage(idx, file);
                          }}
                          className="hidden"
                        />
                        <div
                          className="max-w-[220px] truncate text-xs opacity-70"
                          title={selectedImageName ?? undefined}
                        >
                          {selectedImageName ?? t("add.quiz.noFile")}
                        </div>
                      </div>
                      <QuestionImage
                        src={preview || existingImage}
                        alt=""
                        className="h-20 w-32 rounded-xl object-cover"
                        placeholderLabel={t("add.images.missing")}
                        placeholderIcon={<FiImage className="h-6 w-6 text-white/80" />}
                        placeholderClassName="bg-gradient-to-br from-sky-500/30 via-blue-500/20 to-slate-950/20 text-white/80 border-sky-200/20"
                      />
                      {imageFiles[idx] && (
                        <button
                          type="button"
                          onClick={() => setQuestionImage(idx, null)}
                          className="rounded-xl bg-white/10 px-3 py-1 text-xs font-semibold hover:bg-white/20 transition"
                        >
                          {t("add.images.remove")}
                        </button>
                      )}
                      {existingImage && imageFiles[idx] && (
                        <div className="text-xs text-amber-200">
                          {t("add.images.overwrite")}
                        </div>
                      )}
                      {!existingImage && !imageFiles[idx] && (
                        <div className="text-xs opacity-70">{t("add.images.noImage")}</div>
                      )}
                    </div>

                    <div className="mt-3 flex flex-wrap items-center gap-2">
                      {isAnswerRevealed && (
                        <div className="text-xs text-emerald-200">
                          {t("add.images.correctAnswer")}{" "}
                          <span className="font-semibold">{question.correct}</span>
                        </div>
                      )}
                      <button
                        type="button"
                        onClick={() =>
                          setRevealedAnswers((prev) => ({
                            ...prev,
                            [question.id]: !prev[question.id],
                          }))
                        }
                        className="ml-auto rounded-xl bg-white/10 px-3 py-1 text-xs font-semibold hover:bg-white/20 transition"
                      >
                        {isAnswerRevealed
                          ? t("add.images.hideAnswer")
                          : t("add.images.showAnswer")}
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>

            {saveError && (
              <div className="mt-4 rounded-2xl bg-rose-500/15 p-4 text-rose-100">
                {saveError}
              </div>
            )}

            <div className="mt-6 flex items-center justify-between">
              <button
                type="button"
                onClick={() => setStep(1)}
                className="rounded-xl bg-white/10 px-4 py-2 text-sm font-semibold hover:bg-white/20 transition"
              >
                {`← ${t("common.back")}`}
              </button>
              <button
                type="button"
                disabled={isSaving || !canMutate}
                onClick={handleSave}
                className="rounded-xl bg-emerald-500/30 px-4 py-2 text-sm font-semibold hover:bg-emerald-500/40 disabled:opacity-40 transition"
              >
                {isSaving
                  ? t("add.saving")
                  : canMutate
                    ? t("add.save")
                    : t("add.noPermission")}
              </button>
            </div>
          </section>
        )}
      </div>
    </main>
  );
}
