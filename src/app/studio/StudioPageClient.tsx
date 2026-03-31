"use client";

import Link from "next/link";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ComponentPropsWithoutRef,
} from "react";
import { FiImage, FiPlus, FiTrash2 } from "react-icons/fi";
import Button from "../../components/ui/Button";
import { useI18n } from "../../lib/i18n/provider";
import {
  MAX_OPTION_TEXT_LENGTH,
  MAX_QUESTION_PROMPT_LENGTH,
  MAX_QUIZ_QUESTIONS,
  MAX_QUIZ_TITLE_LENGTH,
} from "../../lib/quizzes/validate";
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
    catalogKind: "system" | "community";
    authoredBy: string | null;
    updatedAt: string | null;
    startsWindow: number;
    startsAllTime: number;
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
  catalogKind?: "system" | "community";
  questions: ParsedQuestion[];
};

type AdminSession = {
  actor: string;
  role: "viewer" | "editor" | "admin";
  capabilities: string[];
};

const TOPICS_PER_PAGE = 8;
const QUIZZES_PER_PAGE = 8;
const OPTION_IDS = ["A", "B", "C", "D", "E", "F"] as const;

function formatTopicTitle(id: string) {
  return id
    .replace(/[-_]+/g, " ")
    .replace(/\b\w/g, (match) => match.toUpperCase());
}

function isJpeg(file: File) {
  if (file.type === "image/jpeg") return true;
  const lowered = file.name.toLowerCase();
  return lowered.endsWith(".jpg") || lowered.endsWith(".jpeg");
}

function toLocaleTag(locale: "en" | "pt") {
  return locale === "pt" ? "pt-BR" : "en-US";
}

function sanitizeQuestionId(rawValue: string, index: number) {
  const normalized = slugify(rawValue || `q${index + 1}`);
  return normalized || `q${index + 1}`;
}

function makeOptionRecord(optionCount = 4) {
  return Object.fromEntries(OPTION_IDS.slice(0, optionCount).map((id) => [id, ""]));
}

function makeBlankQuestion(index: number): ParsedQuestion {
  return {
    id: `q${index + 1}`,
    title: "",
    options: makeOptionRecord(),
    correct: "A",
  };
}

function makeBlankQuiz(): ParsedQuiz {
  return {
    questions: [makeBlankQuestion(0)],
  };
}

function normalizeQuizPayload(quiz: ParsedQuiz | null | undefined): ParsedQuiz {
  if (!quiz || !Array.isArray(quiz.questions) || quiz.questions.length === 0) {
    return makeBlankQuiz();
  }

  return {
    title: typeof quiz.title === "string" ? quiz.title : undefined,
    catalogKind: quiz.catalogKind,
    questions: quiz.questions.map((question, index) => {
      const optionsSource =
        question.options && typeof question.options === "object"
          ? Object.entries(question.options)
          : [];
      const normalizedOptions = optionsSource.length
        ? Object.fromEntries(
            optionsSource
              .slice(0, OPTION_IDS.length)
              .map(([key, value], optionIndex) => [
                key.trim() || OPTION_IDS[optionIndex] || `O${optionIndex + 1}`,
                String(value ?? ""),
              ])
          )
        : makeOptionRecord();
      const firstOption = Object.keys(normalizedOptions)[0] ?? "A";
      return {
        id: sanitizeQuestionId(question.id, index),
        title: String(question.title ?? ""),
        options: normalizedOptions,
        correct:
          typeof question.correct === "string" &&
          Object.prototype.hasOwnProperty.call(normalizedOptions, question.correct)
            ? question.correct
            : firstOption,
        image: question.image,
      };
    }),
  };
}

function actorLabel(actor: string | null | undefined) {
  if (!actor) return "—";
  return actor.replace(/^account:/, "").replace(/^machine:/, "");
}

type AutoResizeTextareaProps = ComponentPropsWithoutRef<"textarea"> & {
  minHeight?: number;
};

function AutoResizeTextarea({
  className,
  minHeight = 96,
  style,
  value,
  ...props
}: AutoResizeTextareaProps) {
  const ref = useRef<HTMLTextAreaElement | null>(null);

  useEffect(() => {
    const node = ref.current;
    if (!node) return;
    node.style.height = "0px";
    node.style.height = `${Math.max(minHeight, node.scrollHeight)}px`;
  }, [minHeight, value]);

  return (
    <textarea
      {...props}
      ref={ref}
      value={value}
      className={className}
      style={style}
    />
  );
}

export default function StudioPageClient() {
  const { locale, t } = useI18n();
  const [topics, setTopics] = useState<TopicSummary[]>([]);
  const [topicsError, setTopicsError] = useState<string | null>(null);
  const [isLoadingTopics, setIsLoadingTopics] = useState(true);
  const [step, setStep] = useState(0);

  const [topicDraft, setTopicDraft] = useState("");
  const [topicSearch, setTopicSearch] = useState("");
  const [selectedTopic, setSelectedTopic] = useState<{ id: string; isNew: boolean } | null>(
    null
  );
  const [topicsPage, setTopicsPage] = useState(0);
  const [quizzesPage, setQuizzesPage] = useState(0);

  const [quizMode, setQuizMode] = useState<"new" | "existing">("new");
  const [selectedQuizId, setSelectedQuizId] = useState<string | null>(null);
  const [isLoadingQuiz, setIsLoadingQuiz] = useState(false);
  const [quizKind, setQuizKind] = useState<"system" | "community">("system");
  const [quizSearch, setQuizSearch] = useState("");
  const [quizFilter, setQuizFilter] = useState<
    "all" | "system" | "community" | "mine" | "review"
  >("all");
  const [quizSort, setQuizSort] = useState<"trending" | "top" | "recent" | "alpha">(
    "trending"
  );

  const [quizTitle, setQuizTitle] = useState("");
  const [quizError, setQuizError] = useState<string | null>(null);
  const [quizData, setQuizData] = useState<ParsedQuiz>(makeBlankQuiz);
  const [activeQuestionIndex, setActiveQuestionIndex] = useState(0);

  const [imageFiles, setImageFiles] = useState<Array<File | null>>([null]);
  const [imagePreviews, setImagePreviews] = useState<string[]>([""]);
  const previewsRef = useRef<string[]>([""]);
  const [revealedAnswers, setRevealedAnswers] = useState<Record<string, boolean>>({});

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

  const topicSlug = useMemo(() => slugify(topicDraft), [topicDraft]);
  const topicDuplicate = useMemo(
    () => topics.some((topic) => topic.id === topicSlug),
    [topics, topicSlug]
  );
  const topicNameOk = useMemo(() => topicDraft.trim().length > 3, [topicDraft]);
  const topicSlugOk = useMemo(() => isSlug(topicSlug), [topicSlug]);

  const quizSlug = useMemo(() => slugify(quizTitle), [quizTitle]);
  const quizNameOk = useMemo(() => quizTitle.trim().length > 3, [quizTitle]);
  const quizSlugOk = useMemo(() => isSlug(quizSlug), [quizSlug]);
  const quizDuplicate = useMemo(() => {
    if (!selectedTopic) return false;
    const topic = topics.find((entry) => entry.id === selectedTopic.id);
    if (!topic) return false;
    return topic.quizzes.some((quiz) => quiz.id === quizSlug && quiz.id !== selectedQuizId);
  }, [quizSlug, selectedQuizId, selectedTopic, topics]);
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
      try {
        const res = await fetch("/api/admin/session", { cache: "no-store" });
        if (!active) return;
        if (!res.ok) {
          setAdminSession(null);
          setTopics([]);
          return;
        }

        const data = (await res.json()) as { session?: AdminSession };
        if (!active || !data.session) {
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
  }, [topicSearch, topics.length]);

  useEffect(() => {
    setQuizzesPage(0);
  }, [selectedTopic?.id, quizFilter, quizSearch, quizSort]);

  useEffect(() => {
    setActiveQuestionIndex((prev) =>
      Math.min(prev, Math.max(0, quizData.questions.length - 1))
    );
  }, [quizData.questions.length]);

  useEffect(() => {
    return () => {
      previewsRef.current.forEach((url) => {
        if (url) URL.revokeObjectURL(url);
      });
    };
  }, []);

  const clearPreviews = useCallback(() => {
    previewsRef.current.forEach((url) => {
      if (url) URL.revokeObjectURL(url);
    });
    previewsRef.current = [];
    setImagePreviews([]);
  }, []);

  const resetLifecycleState = useCallback(() => {
    setLifecycle(null);
    setLifecycleError(null);
    setLifecycleComment("");
    setFlagReason("");
  }, []);

  const resetQuizEditor = useCallback(
    (nextMode: "new" | "existing", nextKind: "system" | "community" = "system") => {
      setQuizMode(nextMode);
      setSelectedQuizId(null);
      setQuizKind(nextKind);
      setQuizTitle("");
      setQuizError(null);
      setQuizData(makeBlankQuiz());
      setActiveQuestionIndex(0);
      setRevealedAnswers({});
      clearPreviews();
      setImageFiles([null]);
      setImagePreviews([""]);
      resetLifecycleState();
    },
    [clearPreviews, resetLifecycleState]
  );

  function resizeImageState(questionCount: number) {
    setImageFiles((prev) => {
      const next = prev.slice(0, questionCount);
      while (next.length < questionCount) next.push(null);
      return next;
    });
    setImagePreviews((prev) => {
      const trimmed = prev.slice(0, questionCount);
      prev.slice(questionCount).forEach((url) => {
        if (url) URL.revokeObjectURL(url);
      });
      while (trimmed.length < questionCount) trimmed.push("");
      return trimmed;
    });
  }

  function selectExistingTopic(topicId: string) {
    setSelectedTopic({ id: topicId, isNew: false });
    setQuizzesPage(0);
    setSaveSuccess(null);
    resetQuizEditor("existing");
  }

  function useNewTopic() {
    if (!topicNameOk || !topicSlugOk || topicDuplicate) return;
    setSelectedTopic({ id: topicSlug, isNew: true });
    setQuizzesPage(0);
    setSaveSuccess(null);
    resetQuizEditor("new");
  }

  function initializeNewQuiz() {
    setQuizMode("new");
    setQuizKind("system");
    setSelectedQuizId(null);
    setQuizTitle("");
    setQuizError(null);
    const nextQuiz = makeBlankQuiz();
    setQuizData(nextQuiz);
    setActiveQuestionIndex(0);
    setRevealedAnswers({});
    clearPreviews();
    setImageFiles(new Array(nextQuiz.questions.length).fill(null));
    setImagePreviews(new Array(nextQuiz.questions.length).fill(""));
    resetLifecycleState();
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

      const normalizedQuiz = normalizeQuizPayload(data.quiz);
      setQuizMode("existing");
      setSelectedQuizId(quizId);
      setQuizKind(data.quiz.catalogKind ?? "system");
      setQuizTitle(String(data.quiz.title ?? ""));
      setQuizData(normalizedQuiz);
      setActiveQuestionIndex(0);
      setRevealedAnswers({});
      clearPreviews();
      resizeImageState(normalizedQuiz.questions.length);
      setLifecycle(data.lifecycle ?? null);
      setLifecycleError(null);
    } catch (error) {
      setQuizError(error instanceof Error ? error.message : t("add.error.loadQuiz"));
      setLifecycle(null);
    } finally {
      setIsLoadingQuiz(false);
    }
  }

  function updateQuestion(
    index: number,
    updater: (question: ParsedQuestion) => ParsedQuestion
  ) {
    setQuizData((prev) => ({
      ...prev,
      questions: prev.questions.map((question, questionIndex) =>
        questionIndex === index ? updater(question) : question
      ),
    }));
    setSaveSuccess(null);
    setSaveError(null);
  }

  function addQuestion() {
    if (quizData.questions.length >= MAX_QUIZ_QUESTIONS) return;

    setQuizData((prev) => {
      const nextIndex = prev.questions.length;
      return {
        ...prev,
        questions: [...prev.questions, makeBlankQuestion(nextIndex)],
      };
    });
    setActiveQuestionIndex(quizData.questions.length);
    setImageFiles((prev) => [...prev, null]);
    setImagePreviews((prev) => [...prev, ""]);
    setSaveSuccess(null);
    setSaveError(null);
  }

  function removeQuestion(index: number) {
    if (quizData.questions.length <= 1) return;

    setQuizData((prev) => ({
      ...prev,
      questions: prev.questions
        .filter((_, questionIndex) => questionIndex !== index)
        .map((question, questionIndex) => ({
          ...question,
          id: sanitizeQuestionId(question.id, questionIndex),
        })),
    }));

    setImageFiles((prev) => prev.filter((_, questionIndex) => questionIndex !== index));
    setImagePreviews((prev) => {
      const next = [...prev];
      const removed = next.splice(index, 1)[0];
      if (removed) URL.revokeObjectURL(removed);
      return next;
    });
    setActiveQuestionIndex((prev) =>
      Math.min(prev, Math.max(0, quizData.questions.length - 2))
    );
    setSaveSuccess(null);
    setSaveError(null);
  }

  function addOption(questionIndex: number) {
    updateQuestion(questionIndex, (question) => {
      const currentOptionIds = Object.keys(question.options);
      if (currentOptionIds.length >= OPTION_IDS.length) return question;
      const nextOptionId = OPTION_IDS[currentOptionIds.length];
      return {
        ...question,
        options: {
          ...question.options,
          [nextOptionId]: "",
        },
      };
    });
  }

  function removeOption(questionIndex: number, optionId: string) {
    updateQuestion(questionIndex, (question) => {
      const currentOptionIds = Object.keys(question.options);
      if (currentOptionIds.length <= 2) return question;
      const nextOptions = Object.fromEntries(
        currentOptionIds
          .filter((id) => id !== optionId)
          .map((id) => [id, question.options[id] ?? ""])
      );
      const nextCorrect =
        optionId === question.correct
          ? (Object.keys(nextOptions)[0] ?? "")
          : question.correct;
      return {
        ...question,
        options: nextOptions,
        correct: nextCorrect,
      };
    });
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
      if (action === "flag") setFlagReason("");

      await loadTopics();

      if (selectedQuizId && ["rollback", "publish"].includes(action)) {
        await loadExistingQuiz(selectedQuizId);
      }
    } catch {
      setLifecycleError(t("add.error.governanceActionFailed"));
    } finally {
      setLifecycleBusyAction(null);
    }
  }

  const quizIssues = useMemo(() => {
    const issues: string[] = [];

    if (!quizTitle.trim()) {
      issues.push(t("add.quiz.validation.title"));
    }
    if (quizTitle.length > MAX_QUIZ_TITLE_LENGTH) {
      issues.push(
        t("add.quiz.validation.titleLength", {
          count: MAX_QUIZ_TITLE_LENGTH,
        })
      );
    }

    if (!quizData.questions.length) {
      issues.push(t("add.quiz.validation.questions"));
      return issues;
    }

    if (quizData.questions.length > MAX_QUIZ_QUESTIONS) {
      issues.push(
        t("add.quiz.validation.maxQuestions", {
          count: MAX_QUIZ_QUESTIONS,
        })
      );
    }

    quizData.questions.forEach((question, index) => {
      if (!question.title.trim()) {
        issues.push(t("add.quiz.validation.questionPrompt", { index: index + 1 }));
      }
      if (question.title.length > MAX_QUESTION_PROMPT_LENGTH) {
        issues.push(
          t("add.quiz.validation.questionPromptLength", {
            index: index + 1,
            count: MAX_QUESTION_PROMPT_LENGTH,
          })
        );
      }

      const optionEntries = Object.entries(question.options);
      if (optionEntries.length < 2) {
        issues.push(t("add.quiz.validation.optionCount", { index: index + 1 }));
      }

      optionEntries.forEach(([optionId, value]) => {
        if (!value.trim()) {
          issues.push(
            t("add.quiz.validation.optionText", {
              index: index + 1,
              option: optionId,
            })
          );
        }
        if (value.length > MAX_OPTION_TEXT_LENGTH) {
          issues.push(
            t("add.quiz.validation.optionTextLength", {
              index: index + 1,
              option: optionId,
              count: MAX_OPTION_TEXT_LENGTH,
            })
          );
        }
      });

      if (!optionEntries.some(([optionId]) => optionId === question.correct)) {
        issues.push(t("add.quiz.validation.correctAnswer", { index: index + 1 }));
      }
    });

    return issues;
  }, [quizData, quizTitle, t]);

  async function handleSave() {
    if (
      !canMutate ||
      !selectedTopic ||
      !quizData ||
      quizIssues.length > 0 ||
      (!quizSlug && quizMode === "new") ||
      (quizMode === "new" && (!quizNameOk || !quizSlugOk || quizDuplicate))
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
      form.append("quizKind", quizKind);
      form.append("quizTitle", quizTitle.trim());
      form.append(
        "quizData",
        JSON.stringify({
          title: quizTitle.trim(),
          questions: quizData.questions.map((question, index) => ({
            id: sanitizeQuestionId(question.id, index),
            title: question.title.trim(),
            options: Object.fromEntries(
              Object.entries(question.options).map(([optionId, value]) => [
                optionId,
                value.trim(),
              ])
            ),
            correct: question.correct,
          })),
        })
      );

      imageFiles.forEach((file, index) => {
        if (file) form.append(`image_${index}`, file);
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
        setSaveError(data.error ?? t("add.error.saveQuiz"));
        return;
      }

      setSaveSuccess(t("add.success.saveQuiz"));
      setStep(0);
      setTopicDraft("");
      setSelectedTopic(null);
      initializeNewQuiz();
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
    quizIssues.length === 0 &&
    (quizMode === "new"
      ? Boolean(quizTitle.trim()) && quizNameOk && quizSlugOk && !quizDuplicate
      : Boolean(selectedQuizId));

  const currentTopic = selectedTopic
    ? topics.find((topic) => topic.id === selectedTopic.id) ?? null
    : null;
  const currentTopicLabel = currentTopic?.title ?? formatTopicTitle(selectedTopic?.id ?? "");
  const quizzes = useMemo(() => currentTopic?.quizzes ?? [], [currentTopic?.quizzes]);
  const filteredTopics = useMemo(() => {
    const term = topicSearch.trim().toLowerCase();
    if (!term) return topics;
    return topics.filter(
      (topic) =>
        topic.title.toLowerCase().includes(term) || topic.id.toLowerCase().includes(term)
    );
  }, [topicSearch, topics]);

  const topicsPageCount = Math.max(1, Math.ceil(filteredTopics.length / TOPICS_PER_PAGE));
  const topicsPageSafe = Math.min(topicsPage, topicsPageCount - 1);
  const pagedTopics = filteredTopics.slice(
    topicsPageSafe * TOPICS_PER_PAGE,
    (topicsPageSafe + 1) * TOPICS_PER_PAGE
  );

  const filteredQuizzes = useMemo(() => {
    const actor = adminSession?.actor ?? null;
    const term = quizSearch.trim().toLowerCase();

    return quizzes
      .filter((quiz) => {
        if (quizFilter === "system" && quiz.catalogKind !== "system") return false;
        if (quizFilter === "community" && quiz.catalogKind !== "community") return false;
        if (quizFilter === "mine" && (!actor || quiz.authoredBy !== actor)) return false;
        if (
          quizFilter === "review" &&
          !["draft", "in_review", "archived"].includes(quiz.state)
        ) {
          return false;
        }

        if (!term) return true;
        return (
          quiz.title.toLowerCase().includes(term) ||
          quiz.id.toLowerCase().includes(term) ||
          (quiz.authoredBy ?? "").toLowerCase().includes(term)
        );
      })
      .sort((a, b) => {
        if (quizSort === "trending") {
          if (b.startsWindow !== a.startsWindow) return b.startsWindow - a.startsWindow;
          if (b.startsAllTime !== a.startsAllTime) return b.startsAllTime - a.startsAllTime;
          return a.title.localeCompare(b.title);
        }
        if (quizSort === "top") {
          if (b.startsAllTime !== a.startsAllTime) return b.startsAllTime - a.startsAllTime;
          if (b.startsWindow !== a.startsWindow) return b.startsWindow - a.startsWindow;
          return a.title.localeCompare(b.title);
        }
        if (quizSort === "recent") {
          return (b.updatedAt ?? "").localeCompare(a.updatedAt ?? "");
        }
        return a.title.localeCompare(b.title);
      });
  }, [adminSession?.actor, quizFilter, quizSearch, quizSort, quizzes]);
  const quizzesPageCount = Math.max(
    1,
    Math.ceil(filteredQuizzes.length / QUIZZES_PER_PAGE)
  );
  const quizzesPageSafe = Math.min(quizzesPage, quizzesPageCount - 1);
  const pagedQuizzes = filteredQuizzes.slice(
    quizzesPageSafe * QUIZZES_PER_PAGE,
    (quizzesPageSafe + 1) * QUIZZES_PER_PAGE
  );

  const summaryStats = useMemo(() => {
    const withImages = quizData.questions.filter((question, index) =>
      Boolean(imageFiles[index] || question.image)
    ).length;
    return {
      questionCount: quizData.questions.length,
      imageCount: withImages,
      issueCount: quizIssues.length,
    };
  }, [imageFiles, quizData.questions, quizIssues.length]);
  const activeQuestion = quizData.questions[activeQuestionIndex] ?? quizData.questions[0] ?? null;

  if (isCheckingSession) {
    return (
      <main className="min-h-screen bg-[radial-gradient(circle_at_top,_#f8fafc,_#dbeafe_36%,_#93c5fd_68%,_#e0f2fe)] px-6 py-16 text-slate-900">
        <div className="mx-auto max-w-3xl rounded-[32px] border border-white/70 bg-white/90 p-10 text-center shadow-xl shadow-sky-950/10">
          {t("add.session.checking")}
        </div>
      </main>
    );
  }

  if (!adminSession) {
    return (
      <main className="min-h-screen bg-[radial-gradient(circle_at_top,_#f8fafc,_#dbeafe_36%,_#93c5fd_68%,_#e0f2fe)] px-6 py-16 text-slate-900">
        <div className="mx-auto max-w-3xl rounded-[32px] border border-white/70 bg-white/92 p-8 shadow-xl shadow-sky-950/10 sm:p-10">
          <p className="text-xs font-semibold uppercase tracking-[0.35em] text-sky-600">
            {t("add.auth.badge")}
          </p>
          <h1 className="mt-4 text-title font-display font-semibold text-slate-900">
            {t("add.auth.title")}
          </h1>
          <p className="mt-3 text-body text-slate-600">{t("add.auth.subtitle")}</p>
          <div className="mt-8 flex flex-col gap-3 sm:flex-row">
            <Link href="/account" className="w-full sm:w-auto">
              <Button className="w-full">{t("add.auth.accountCta")}</Button>
            </Link>
            <Link href="/" className="w-full sm:w-auto">
              <Button variant="secondary" className="w-full">
                {t("add.auth.homeCta")}
              </Button>
            </Link>
          </div>
        </div>
      </main>
    );
  }

  return (
    <main className="min-h-screen bg-[radial-gradient(circle_at_top,_#f8fafc,_#dbeafe_26%,_#93c5fd_62%,_#e0f2fe)] px-6 py-12 text-slate-900">
      <div className="mx-auto flex max-w-6xl flex-col gap-6">
        <section className="rounded-[32px] border border-white/70 bg-white/88 p-6 shadow-xl shadow-sky-950/10 backdrop-blur sm:p-8">
          <div className="flex flex-col gap-6 lg:flex-row lg:items-start lg:justify-between">
            <div className="max-w-3xl">
              <p className="text-xs font-semibold uppercase tracking-[0.35em] text-sky-600">
                {t("add.badge")}
              </p>
              <h1 className="mt-4 text-title font-display font-semibold text-slate-900">
                {t("add.title")}
              </h1>
              <p className="mt-3 text-body text-slate-600">{t("add.subtitle")}</p>
            </div>
            <div className="grid gap-2 rounded-[24px] border border-sky-100 bg-sky-50/80 p-4 text-sm text-slate-700 sm:min-w-[280px]">
              <div>
                <span className="font-semibold text-slate-900">{t("add.sessionRole")}</span>{" "}
                {roleLabels[adminSession.role] ?? adminSession.role}
              </div>
              <div>
                <span className="font-semibold text-slate-900">{t("add.sessionActor")}</span>{" "}
                {actorLabel(adminSession.actor)}
              </div>
            </div>
          </div>
        </section>

        {!canMutate ? (
          <div className="rounded-[24px] border border-amber-200 bg-amber-50 px-5 py-4 text-sm text-amber-800">
            {t("add.readonly")}
          </div>
        ) : null}

        {saveSuccess ? (
          <div className="rounded-[24px] border border-emerald-200 bg-emerald-50 px-5 py-4 text-sm text-emerald-800">
            {saveSuccess}
          </div>
        ) : null}

        <div className="flex flex-wrap gap-2">
          {stepLabels.map((label, index) => (
            <div
              key={label}
              className={[
                "rounded-full px-4 py-2 text-sm font-semibold shadow-sm",
                index === step
                  ? "bg-slate-900 text-white"
                  : "border border-white/80 bg-white/80 text-slate-600",
              ].join(" ")}
            >
              {index + 1}. {label}
            </div>
          ))}
        </div>

        {step === 0 ? (
          <section className="rounded-[32px] border border-white/70 bg-white/88 p-6 shadow-xl shadow-sky-950/10 sm:p-8">
            <h2 className="text-xl font-semibold text-slate-900">{t("add.topic.title")}</h2>
            <p className="mt-2 text-sm text-slate-600">{t("add.topic.subtitle")}</p>

            <div className="mt-6 grid gap-4 xl:grid-cols-[0.95fr_1.05fr]">
              <div className="rounded-[28px] border border-slate-100 bg-white p-5 shadow-sm shadow-slate-900/5">
                <p className="text-sm font-semibold text-slate-900">{t("add.topic.new")}</p>
                <p className="mt-1 text-sm text-slate-500">{t("add.topic.newHint")}</p>
                <input
                  value={topicDraft}
                  onChange={(event) => setTopicDraft(event.target.value)}
                  placeholder={t("add.topic.placeholder")}
                  className="mt-4 w-full rounded-2xl border border-slate-200 bg-white px-4 py-3 text-slate-900 shadow-sm outline-none transition focus:border-sky-300 focus:ring-2 focus:ring-sky-100"
                />
                <div className="mt-3 text-xs font-medium text-slate-500">
                  {t("add.slug")} <span className="font-semibold text-slate-900">{topicSlug || "—"}</span>
                </div>
                {topicDuplicate ? (
                  <div className="mt-2 text-sm text-rose-700">{t("add.topic.duplicate")}</div>
                ) : null}
                {!topicSlugOk && topicDraft.trim() ? (
                  <div className="mt-2 text-sm text-rose-700">{t("add.slug.invalid")}</div>
                ) : null}
                <Button
                  type="button"
                  variant="secondary"
                  className="mt-5"
                  disabled={!topicNameOk || !topicSlugOk || topicDuplicate}
                  onClick={useNewTopic}
                >
                  {t("add.topic.use")}
                </Button>
              </div>

              <div className="rounded-[28px] border border-slate-100 bg-white p-5 shadow-sm shadow-slate-900/5">
                <div className="flex items-start justify-between gap-4">
                  <div>
                    <p className="text-sm font-semibold text-slate-900">{t("add.topic.existing")}</p>
                    <p className="mt-1 text-sm text-slate-500">{t("add.topic.existingHint")}</p>
                  </div>
                  <div className="shrink-0 rounded-full bg-slate-100 px-3 py-1 text-xs font-semibold text-slate-600">
                    {t("add.topic.matchCount", { count: filteredTopics.length })}
                  </div>
                </div>

                {isLoadingTopics ? (
                  <div className="mt-4 text-sm text-slate-500">{t("common.loading")}</div>
                ) : topicsError ? (
                  <div className="mt-4 rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">
                    {topicsError}
                  </div>
                ) : (
                  <>
                    <input
                      value={topicSearch}
                      onChange={(event) => setTopicSearch(event.target.value)}
                      placeholder={t("add.topic.searchPlaceholder")}
                      className="mt-4 w-full rounded-2xl border border-slate-200 bg-white px-4 py-3 text-sm text-slate-900 shadow-sm outline-none transition focus:border-sky-300 focus:ring-2 focus:ring-sky-100"
                    />
                    <div className="mt-4 grid gap-3 sm:grid-cols-2">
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
                              "rounded-[24px] border p-4 text-left transition",
                              selectedTopic?.id === topic.id
                                ? "border-sky-300 bg-sky-50 shadow-sm"
                                : "border-slate-200 bg-white hover:-translate-y-0.5 hover:border-sky-200",
                            ].join(" ")}
                          >
                            <div className="font-semibold text-slate-900">{topic.title}</div>
                            <div className="mt-2 text-xs text-slate-500">
                              {t("add.topic.quizCount", { count: topic.quizzes.length })}
                            </div>
                            <div className="mt-1 text-xs text-slate-500">
                              {missingImages === 0
                                ? t("add.topic.imagesComplete")
                                : t("add.topic.imagesMissing", { count: missingImages })}
                            </div>
                          </button>
                        );
                      })}
                    </div>

                    {filteredTopics.length === 0 ? (
                      <div className="mt-4 rounded-2xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm text-slate-600">
                        {t("add.topic.noMatches")}
                      </div>
                    ) : null}

                    {topicsPageCount > 1 ? (
                      <div className="mt-5 flex items-center justify-between gap-3 text-xs text-slate-500">
                        <Button
                          type="button"
                          variant="secondary"
                          size="sm"
                          disabled={topicsPageSafe === 0}
                          onClick={() => setTopicsPage((prev) => Math.max(0, prev - 1))}
                        >
                          {`← ${t("add.pagination.previous")}`}
                        </Button>
                        <div>
                          {t("add.pagination.pageOf", {
                            current: topicsPageSafe + 1,
                            total: topicsPageCount,
                          })}
                        </div>
                        <Button
                          type="button"
                          variant="secondary"
                          size="sm"
                          disabled={topicsPageSafe >= topicsPageCount - 1}
                          onClick={() =>
                            setTopicsPage((prev) => Math.min(topicsPageCount - 1, prev + 1))
                          }
                        >
                          {`${t("add.pagination.next")} →`}
                        </Button>
                      </div>
                    ) : null}
                  </>
                )}
              </div>
            </div>

            <div className="mt-6 flex flex-col gap-3 border-t border-slate-100 pt-6 sm:flex-row sm:items-center sm:justify-between">
              <div className="text-sm text-slate-600">
                {selectedTopic ? (
                  <>
                    {t("add.topic.selected")}{" "}
                    <span className="font-semibold text-slate-900">
                      {currentTopicLabel || selectedTopic.id}
                    </span>
                  </>
                ) : (
                  t("add.topic.selectPrompt")
                )}
              </div>
              <Button
                type="button"
                disabled={!canAdvanceTopic}
                onClick={() => {
                  if (!selectedTopic && topicNameOk && topicSlugOk && !topicDuplicate) {
                    setSelectedTopic({ id: topicSlug, isNew: true });
                  }
                  setStep(1);
                }}
              >
                {`${t("common.continue")} →`}
              </Button>
            </div>
          </section>
        ) : null}

        {step === 1 ? (
          <section className="rounded-[32px] border border-white/70 bg-white/88 p-6 shadow-xl shadow-sky-950/10 sm:p-8">
            <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
              <div>
                <h2 className="text-xl font-semibold text-slate-900">{t("add.quiz.title")}</h2>
                <p className="mt-2 text-sm text-slate-600">{t("add.quiz.subtitle")}</p>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button
                  type="button"
                  variant={quizMode === "new" ? "primary" : "secondary"}
                  size="sm"
                  onClick={initializeNewQuiz}
                >
                  {t("add.quiz.mode.new")}
                </Button>
                <Button
                  type="button"
                  variant={quizMode === "existing" ? "primary" : "secondary"}
                  size="sm"
                  onClick={() => resetQuizEditor("existing")}
                >
                  {t("add.quiz.mode.existing")}
                </Button>
              </div>
            </div>

            {selectedTopic ? (
              <div className="mt-6 flex flex-col gap-4 rounded-[28px] border border-sky-100 bg-sky-50/80 p-5 lg:flex-row lg:items-center lg:justify-between">
                <div>
                  <div className="text-xs font-semibold uppercase tracking-[0.18em] text-sky-700">
                    {t("add.topic.contextLabel")}
                  </div>
                  <div className="mt-2 text-lg font-semibold text-slate-900">
                    {currentTopicLabel || selectedTopic.id}
                  </div>
                  <div className="mt-1 text-sm text-slate-600">
                    {t("add.topic.contextBody", {
                      count: currentTopic?.quizzes.length ?? 0,
                    })}
                  </div>
                  <div className="mt-2 text-xs font-medium text-slate-500">
                    {t("add.slug")}{" "}
                    <span className="font-semibold text-slate-900">{selectedTopic.id}</span>
                  </div>
                </div>
                <Button type="button" variant="secondary" size="sm" onClick={() => setStep(0)}>
                  {t("add.topic.change")}
                </Button>
              </div>
            ) : null}

            <div className="mt-6 space-y-5">
              <div className="space-y-5">
                {quizMode === "existing" ? (
                  <div className="rounded-[28px] border border-slate-100 bg-white p-5 shadow-sm shadow-slate-900/5">
                    <p className="text-sm font-semibold text-slate-900">
                      {t("add.quiz.selectExisting")}
                    </p>
                    <p className="mt-1 text-sm text-slate-500">
                      {t("add.quiz.topicScope", {
                        topic: currentTopicLabel || selectedTopic?.id || "—",
                      })}
                    </p>
                    {currentTopic && currentTopic.quizzes.length > 0 ? (
                      <>
                        <div className="mt-4 grid gap-3 lg:grid-cols-[1.25fr_auto_auto]">
                          <input
                            value={quizSearch}
                            onChange={(event) => setQuizSearch(event.target.value)}
                            placeholder={t("add.library.searchPlaceholder")}
                            className="w-full rounded-2xl border border-slate-200 bg-white px-4 py-3 text-sm text-slate-900 shadow-sm outline-none transition focus:border-sky-300 focus:ring-2 focus:ring-sky-100"
                          />
                          <select
                            value={quizFilter}
                            onChange={(event) =>
                              setQuizFilter(
                                event.target.value as
                                  | "all"
                                  | "system"
                                  | "community"
                                  | "mine"
                                  | "review"
                              )
                            }
                            className="rounded-2xl border border-slate-200 bg-white px-4 py-3 text-sm text-slate-900 shadow-sm outline-none"
                          >
                            <option value="all">{t("add.library.filter.all")}</option>
                            <option value="system">{t("add.library.filter.system")}</option>
                            <option value="community">{t("add.library.filter.community")}</option>
                            <option value="mine">{t("add.library.filter.mine")}</option>
                            <option value="review">{t("add.library.filter.review")}</option>
                          </select>
                          <select
                            value={quizSort}
                            onChange={(event) =>
                              setQuizSort(
                                event.target.value as "trending" | "top" | "recent" | "alpha"
                              )
                            }
                            className="rounded-2xl border border-slate-200 bg-white px-4 py-3 text-sm text-slate-900 shadow-sm outline-none"
                          >
                            <option value="trending">{t("add.library.sort.trending")}</option>
                            <option value="top">{t("add.library.sort.top")}</option>
                            <option value="recent">{t("add.library.sort.recent")}</option>
                            <option value="alpha">{t("add.library.sort.alpha")}</option>
                          </select>
                        </div>

                        <div className="mt-3 text-xs font-medium text-slate-500">
                          {t("add.library.count", { count: filteredQuizzes.length })}
                        </div>

                        <div className="mt-4 grid gap-3 sm:grid-cols-2">
                          {pagedQuizzes.map((quiz) => {
                            const imageCount = quiz.questionCount - quiz.missingImages;
                            return (
                              <button
                                key={quiz.id}
                                type="button"
                                onClick={() => loadExistingQuiz(quiz.id)}
                                className={[
                                  "rounded-[24px] border p-4 text-left transition",
                                  selectedQuizId === quiz.id
                                    ? "border-sky-300 bg-sky-50 shadow-sm"
                                    : "border-slate-200 bg-white hover:-translate-y-0.5 hover:border-sky-200",
                                ].join(" ")}
                              >
                                <div className="flex items-start justify-between gap-3">
                                  <div className="font-semibold text-slate-900">{quiz.title}</div>
                                  <span className="rounded-full bg-slate-100 px-2.5 py-1 text-[10px] font-semibold uppercase tracking-[0.18em] text-slate-600">
                                    {quiz.catalogKind === "system"
                                      ? t("add.library.filter.system")
                                      : t("add.library.filter.community")}
                                  </span>
                                </div>
                                <div className="mt-2 text-xs text-slate-500">
                                  {t("add.quiz.questionCount", { count: quiz.questionCount })}
                                </div>
                                <div className="mt-1 text-xs text-slate-500">
                                  {t("add.quiz.imageCount", {
                                    current: imageCount,
                                    total: quiz.questionCount,
                                  })}
                                </div>
                                <div className="mt-1 text-xs text-slate-500">
                                  {t("add.quiz.state")}{" "}
                                  <span className="font-semibold text-slate-700">
                                    {lifecycleLabels[quiz.state] ?? quiz.state}
                                  </span>
                                </div>
                                <div className="mt-1 text-xs text-slate-500">
                                  {t("add.library.author", {
                                    actor: actorLabel(quiz.authoredBy),
                                  })}
                                </div>
                                <div className="mt-1 text-xs text-slate-500">
                                  {t("add.library.usage", {
                                    recent: quiz.startsWindow,
                                    total: quiz.startsAllTime,
                                  })}
                                </div>
                                <div className="mt-1 text-xs text-slate-500">
                                  {t("add.quiz.flagCommentSummary", {
                                    flags: quiz.openFlags,
                                    comments: quiz.commentsCount,
                                  })}
                                </div>
                              </button>
                            );
                          })}
                        </div>

                        {filteredQuizzes.length === 0 ? (
                          <div className="mt-4 rounded-2xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm text-slate-600">
                            {t("room.quizPicker.none")}
                          </div>
                        ) : null}

                        {quizzesPageCount > 1 ? (
                          <div className="mt-5 flex items-center justify-between gap-3 text-xs text-slate-500">
                            <Button
                              type="button"
                              variant="secondary"
                              size="sm"
                              disabled={quizzesPageSafe === 0}
                              onClick={() => setQuizzesPage((prev) => Math.max(0, prev - 1))}
                            >
                              {`← ${t("add.pagination.previous")}`}
                            </Button>
                            <div>
                              {t("add.pagination.pageOf", {
                                current: quizzesPageSafe + 1,
                                total: quizzesPageCount,
                              })}
                            </div>
                            <Button
                              type="button"
                              variant="secondary"
                              size="sm"
                              disabled={quizzesPageSafe >= quizzesPageCount - 1}
                              onClick={() =>
                                setQuizzesPage((prev) => Math.min(quizzesPageCount - 1, prev + 1))
                              }
                            >
                              {`${t("add.pagination.next")} →`}
                            </Button>
                          </div>
                        ) : null}
                      </>
                    ) : (
                      <div className="mt-4 rounded-2xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm text-slate-600">
                        {t("add.quiz.noneAvailable")}
                      </div>
                    )}

                    {isLoadingQuiz ? (
                      <div className="mt-4 text-sm text-slate-500">{t("add.quiz.loading")}</div>
                    ) : null}
                  </div>
                ) : null}

                <div className="rounded-[28px] border border-slate-100 bg-white p-5 shadow-sm shadow-slate-900/5">
                  <label className="grid gap-2 text-sm font-semibold text-slate-700">
                    {t("add.quiz.displayTitle")}
                    <input
                      value={quizTitle}
                      onChange={(event) => {
                        const nextTitle = event.target.value;
                        setQuizTitle(nextTitle);
                        setQuizData((prev) => ({ ...prev, title: nextTitle }));
                      }}
                      maxLength={MAX_QUIZ_TITLE_LENGTH}
                      placeholder={t("add.quiz.titlePlaceholder")}
                      className="w-full rounded-2xl border border-slate-200 bg-white px-4 py-3 text-slate-900 shadow-sm outline-none transition focus:border-sky-300 focus:ring-2 focus:ring-sky-100"
                    />
                  </label>
                  <div className="mt-2 text-xs text-slate-500">
                    {quizTitle.length} / {MAX_QUIZ_TITLE_LENGTH}
                  </div>

                  <div className="mt-3 text-xs font-medium text-slate-500">
                    {t("add.slug")}{" "}
                    <span className="font-semibold text-slate-900">
                      {quizMode === "existing" ? selectedQuizId ?? "—" : quizSlug || "—"}
                    </span>
                  </div>
                  {quizMode === "new" ? (
                    <div className="mt-1 text-xs text-slate-500">{t("add.quiz.slugAuto")}</div>
                  ) : null}
                  {quizDuplicate ? (
                    <div className="mt-2 text-sm text-rose-700">{t("add.quiz.duplicate")}</div>
                  ) : null}
                  {!quizSlugOk && quizTitle.trim() && quizMode === "new" ? (
                    <div className="mt-2 text-sm text-rose-700">{t("add.slug.invalid")}</div>
                  ) : null}

                  <div className="mt-5">
                    <div className="text-sm font-semibold text-slate-700">{t("add.quiz.kind")}</div>
                    <div className="mt-3 grid gap-3 sm:grid-cols-2">
                      <button
                        type="button"
                        onClick={() => setQuizKind("system")}
                        className={[
                          "rounded-[24px] border p-4 text-left transition",
                          quizKind === "system"
                            ? "border-sky-300 bg-sky-50"
                            : "border-slate-200 bg-white hover:-translate-y-0.5 hover:border-sky-200",
                        ].join(" ")}
                      >
                        <div className="font-semibold text-slate-900">
                          {t("add.library.filter.system")}
                        </div>
                        <div className="mt-1 text-xs text-slate-500">
                          {t("add.quiz.kind.systemHint")}
                        </div>
                      </button>
                      <button
                        type="button"
                        onClick={() => setQuizKind("community")}
                        className={[
                          "rounded-[24px] border p-4 text-left transition",
                          quizKind === "community"
                            ? "border-sky-300 bg-sky-50"
                            : "border-slate-200 bg-white hover:-translate-y-0.5 hover:border-sky-200",
                        ].join(" ")}
                      >
                        <div className="font-semibold text-slate-900">
                          {t("add.library.filter.community")}
                        </div>
                        <div className="mt-1 text-xs text-slate-500">
                          {t("add.quiz.kind.communityHint")}
                        </div>
                      </button>
                    </div>
                  </div>

                  <div className="mt-6 border-t border-slate-100 pt-6">
                    <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                      <div>
                        <h3 className="text-base font-semibold text-slate-900">
                          {t("add.quiz.editorTitle")}
                        </h3>
                        <p className="mt-1 text-sm text-slate-500">
                          {t("add.quiz.editorSubtitle")}
                        </p>
                        <p className="mt-2 text-xs font-medium text-slate-500">
                          {t("add.quiz.questionLimit", {
                            current: quizData.questions.length,
                            total: MAX_QUIZ_QUESTIONS,
                          })}
                        </p>
                      </div>
                      <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        disabled={quizData.questions.length >= MAX_QUIZ_QUESTIONS}
                        onClick={addQuestion}
                      >
                        <FiPlus className="mr-2 h-4 w-4" />
                        {t("add.quiz.addQuestion")}
                      </Button>
                    </div>

                    <div className="mt-5 space-y-4">
                      <div className="flex flex-col gap-3 rounded-[24px] border border-slate-200 bg-slate-50/80 p-4 sm:flex-row sm:items-center sm:justify-between">
                        <div className="text-sm font-semibold text-slate-900">
                          {t("add.quiz.questionPagination", {
                            current: activeQuestionIndex + 1,
                            total: quizData.questions.length,
                          })}
                        </div>
                        <div className="flex flex-wrap gap-2">
                          <Button
                            type="button"
                            variant="secondary"
                            size="sm"
                            disabled={activeQuestionIndex === 0}
                            onClick={() =>
                              setActiveQuestionIndex((prev) => Math.max(0, prev - 1))
                            }
                          >
                            {`← ${t("add.quiz.previousQuestion")}`}
                          </Button>
                          <Button
                            type="button"
                            variant="secondary"
                            size="sm"
                            disabled={activeQuestionIndex >= quizData.questions.length - 1}
                            onClick={() =>
                              setActiveQuestionIndex((prev) =>
                                Math.min(quizData.questions.length - 1, prev + 1)
                              )
                            }
                          >
                            {`${t("add.quiz.nextQuestion")} →`}
                          </Button>
                        </div>
                      </div>

                      {activeQuestion ? (() => {
                        const optionEntries = Object.entries(activeQuestion.options);
                        return (
                          <div
                            key={`${activeQuestion.id}-${activeQuestionIndex}`}
                            className="rounded-[28px] border border-slate-200 bg-slate-50/80 p-4"
                          >
                            <div className="flex flex-wrap items-start justify-between gap-3">
                              <div className="text-xs font-semibold uppercase tracking-[0.2em] text-slate-500">
                                {t("add.images.questionLabel", {
                                  index: activeQuestionIndex + 1,
                                  id: activeQuestion.id,
                                })}
                              </div>
                              <Button
                                type="button"
                                variant="destructive"
                                size="sm"
                                disabled={quizData.questions.length <= 1}
                                onClick={() => removeQuestion(activeQuestionIndex)}
                              >
                                <FiTrash2 className="mr-2 h-4 w-4" />
                                {t("add.quiz.removeQuestion")}
                              </Button>
                            </div>

                            <label className="mt-4 block text-sm font-semibold text-slate-700">
                              {t("add.quiz.questionPrompt")}
                              <AutoResizeTextarea
                                value={activeQuestion.title}
                                rows={3}
                                minHeight={128}
                                maxLength={MAX_QUESTION_PROMPT_LENGTH}
                                onChange={(event) =>
                                  updateQuestion(activeQuestionIndex, (current) => ({
                                    ...current,
                                    title: event.target.value,
                                  }))
                                }
                                placeholder={t("add.quiz.questionPromptPlaceholder")}
                                className="mt-2 block w-full resize-none overflow-hidden rounded-2xl border border-slate-200 bg-white px-4 py-3 text-slate-900 shadow-sm outline-none transition focus:border-sky-300 focus:ring-2 focus:ring-sky-100"
                              />
                            </label>
                            <div className="mt-2 text-right text-xs text-slate-500">
                              {activeQuestion.title.length} / {MAX_QUESTION_PROMPT_LENGTH}
                            </div>

                            <div className="mt-4 grid gap-3 xl:grid-cols-2">
                              {optionEntries.map(([optionId, value]) => (
                                <div
                                  key={optionId}
                                  className="rounded-2xl border border-slate-200 bg-white p-3 shadow-sm shadow-slate-900/5"
                                >
                                  <div className="flex items-center justify-between gap-3">
                                    <label className="text-xs font-semibold uppercase tracking-[0.18em] text-slate-500">
                                      {optionId}
                                    </label>
                                    <button
                                      type="button"
                                      onClick={() => removeOption(activeQuestionIndex, optionId)}
                                      disabled={optionEntries.length <= 2}
                                      className="inline-flex items-center gap-1 text-xs font-semibold text-slate-500 transition hover:text-slate-900 disabled:opacity-40"
                                    >
                                      <FiTrash2 className="h-3.5 w-3.5" />
                                      {t("add.quiz.removeOption")}
                                    </button>
                                  </div>
                                  <AutoResizeTextarea
                                    value={value}
                                    rows={2}
                                    minHeight={84}
                                    maxLength={MAX_OPTION_TEXT_LENGTH}
                                    onChange={(event) =>
                                      updateQuestion(activeQuestionIndex, (current) => ({
                                        ...current,
                                        options: {
                                          ...current.options,
                                          [optionId]: event.target.value,
                                        },
                                      }))
                                    }
                                    placeholder={t("add.quiz.optionPlaceholder", {
                                      option: optionId,
                                    })}
                                    className="mt-2 w-full resize-none overflow-hidden rounded-2xl border border-slate-200 bg-white px-4 py-3 text-sm text-slate-900 shadow-sm outline-none transition focus:border-sky-300 focus:ring-2 focus:ring-sky-100"
                                  />
                                  <div className="mt-2 text-right text-[11px] text-slate-500">
                                    {value.length} / {MAX_OPTION_TEXT_LENGTH}
                                  </div>
                                </div>
                              ))}
                            </div>

                            <div className="mt-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                              <label className="grid gap-2 text-sm font-semibold text-slate-700 sm:max-w-[220px]">
                                {t("add.quiz.correctOption")}
                                <select
                                  value={activeQuestion.correct}
                                  onChange={(event) =>
                                    updateQuestion(activeQuestionIndex, (current) => ({
                                      ...current,
                                      correct: event.target.value,
                                    }))
                                  }
                                  className="rounded-2xl border border-slate-200 bg-white px-4 py-3 text-sm text-slate-900 shadow-sm outline-none"
                                >
                                  {optionEntries.map(([optionId]) => (
                                    <option key={optionId} value={optionId}>
                                      {optionId}
                                    </option>
                                  ))}
                                </select>
                              </label>
                              <Button
                                type="button"
                                variant="secondary"
                                size="sm"
                                disabled={optionEntries.length >= OPTION_IDS.length}
                                onClick={() => addOption(activeQuestionIndex)}
                              >
                                <FiPlus className="mr-2 h-4 w-4" />
                                {t("add.quiz.addOption")}
                              </Button>
                            </div>
                          </div>
                        );
                      })() : null}
                    </div>
                  </div>

                  {quizError ? (
                    <div className="mt-4 rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">
                      {quizError}
                    </div>
                  ) : null}
                </div>

                {quizMode === "existing" && selectedQuizId && lifecycle ? (
                  <div className="rounded-[28px] border border-slate-100 bg-white p-5 shadow-sm shadow-slate-900/5">
                    <div className="text-sm font-semibold text-slate-900">{t("add.governance.title")}</div>
                    <div className="mt-2 text-sm text-slate-600">
                      {t("add.governance.currentState")}{" "}
                      <span className="font-semibold text-slate-900">
                        {lifecycleLabels[lifecycle.state] ?? lifecycle.state}
                      </span>
                    </div>
                    <div className="mt-1 text-xs text-slate-500">
                      {t("add.governance.versionLine", {
                        current: lifecycle.currentVersionId ?? "—",
                        published: lifecycle.publishedVersionId ?? "—",
                      })}
                    </div>

                    <div className="mt-4 grid gap-3 sm:grid-cols-2">
                      <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        onClick={() =>
                          runLifecycleAction("submit_review", { comment: lifecycleComment })
                        }
                        disabled={lifecycleBusyAction !== null || lifecycle.state !== "draft"}
                      >
                        {lifecycleBusyAction === "submit_review"
                          ? t("add.governance.submittingReview")
                          : t("add.governance.submitReview")}
                      </Button>
                      <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        onClick={() =>
                          runLifecycleAction("request_changes", { comment: lifecycleComment })
                        }
                        disabled={lifecycleBusyAction !== null || lifecycle.state !== "in_review"}
                      >
                        {lifecycleBusyAction === "request_changes"
                          ? t("add.governance.requestingChanges")
                          : t("add.governance.requestChanges")}
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        onClick={() => runLifecycleAction("publish", { comment: lifecycleComment })}
                        disabled={lifecycleBusyAction !== null || lifecycle.state !== "in_review"}
                      >
                        {lifecycleBusyAction === "publish"
                          ? t("add.governance.publishing")
                          : t("add.governance.publish")}
                      </Button>
                      <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        onClick={() => runLifecycleAction("archive", { comment: lifecycleComment })}
                        disabled={lifecycleBusyAction !== null || lifecycle.state !== "published"}
                      >
                        {lifecycleBusyAction === "archive"
                          ? t("add.governance.archiving")
                          : t("add.governance.archive")}
                      </Button>
                    </div>

                    <div className="mt-3">
                      <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        onClick={() =>
                          runLifecycleAction("restore_draft", { comment: lifecycleComment })
                        }
                        disabled={lifecycleBusyAction !== null || lifecycle.state !== "archived"}
                      >
                        {lifecycleBusyAction === "restore_draft"
                          ? t("add.governance.restoringDraft")
                          : t("add.governance.restoreDraft")}
                      </Button>
                    </div>

                    <div className="mt-5 text-xs font-semibold uppercase tracking-[0.18em] text-slate-500">
                      {t("add.governance.commentLabel")}
                    </div>
                    <textarea
                      value={lifecycleComment}
                      onChange={(event) => setLifecycleComment(event.target.value)}
                      rows={2}
                      className="mt-2 w-full rounded-2xl border border-slate-200 bg-white px-4 py-3 text-sm text-slate-900 shadow-sm outline-none transition focus:border-sky-300 focus:ring-2 focus:ring-sky-100"
                      placeholder={t("add.governance.commentPlaceholder")}
                    />
                    <div className="mt-3">
                      <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        onClick={() => runLifecycleAction("comment", { comment: lifecycleComment })}
                        disabled={lifecycleBusyAction !== null || !lifecycleComment.trim()}
                      >
                        {lifecycleBusyAction === "comment"
                          ? t("add.governance.savingComment")
                          : t("add.governance.addComment")}
                      </Button>
                    </div>

                    <div className="mt-5 text-xs font-semibold uppercase tracking-[0.18em] text-slate-500">
                      {t("add.governance.flagLabel")}
                    </div>
                    <input
                      value={flagReason}
                      onChange={(event) => setFlagReason(event.target.value)}
                      placeholder={t("add.governance.flagPlaceholder")}
                      className="mt-2 w-full rounded-2xl border border-slate-200 bg-white px-4 py-3 text-sm text-slate-900 shadow-sm outline-none transition focus:border-sky-300 focus:ring-2 focus:ring-sky-100"
                    />
                    <div className="mt-3">
                      <Button
                        type="button"
                        variant="destructive"
                        size="sm"
                        onClick={() => runLifecycleAction("flag", { reason: flagReason })}
                        disabled={lifecycleBusyAction !== null || !flagReason.trim()}
                      >
                        {lifecycleBusyAction === "flag"
                          ? t("add.governance.creatingFlag")
                          : t("add.governance.createFlag")}
                      </Button>
                    </div>

                    <div className="mt-5 grid gap-5 xl:grid-cols-3">
                      <div>
                        <div className="text-xs font-semibold uppercase tracking-[0.18em] text-slate-500">
                          {t("add.governance.versions")}
                        </div>
                        <div className="mt-3 max-h-52 space-y-2 overflow-auto pr-1">
                          {lifecycle.versions.length === 0 ? (
                            <div className="text-xs text-slate-500">
                              {t("add.governance.noVersions")}
                            </div>
                          ) : (
                            lifecycle.versions
                              .slice()
                              .reverse()
                              .map((version) => (
                                <div
                                  key={version.versionId}
                                  className="rounded-2xl border border-slate-200 bg-slate-50 p-3 text-xs"
                                >
                                  <div className="font-semibold text-slate-900">
                                    {version.versionId}
                                  </div>
                                  <div className="mt-1 text-slate-500">
                                    {new Intl.DateTimeFormat(localeTag, {
                                      dateStyle: "medium",
                                      timeStyle: "short",
                                    }).format(new Date(version.createdAt))}{" "}
                                    • {roleLabels[version.role] ?? version.role}
                                  </div>
                                  <div className="mt-1 text-slate-500">
                                    {t("add.governance.action")}{" "}
                                    {auditActionLabels[version.action] ?? version.action}
                                  </div>
                                  {version.note ? (
                                    <div className="mt-1 text-slate-700">{version.note}</div>
                                  ) : null}
                                  <Button
                                    type="button"
                                    variant="secondary"
                                    size="sm"
                                    className="mt-3"
                                    onClick={() =>
                                      runLifecycleAction("rollback", {
                                        versionId: version.versionId,
                                        comment: lifecycleComment,
                                      })
                                    }
                                    disabled={lifecycleBusyAction !== null}
                                  >
                                    {lifecycleBusyAction === "rollback" &&
                                    lifecycle.currentVersionId !== version.versionId
                                      ? t("add.governance.rollingBack")
                                      : t("add.governance.rollback")}
                                  </Button>
                                </div>
                              ))
                          )}
                        </div>
                      </div>

                      <div>
                        <div className="text-xs font-semibold uppercase tracking-[0.18em] text-slate-500">
                          {t("add.governance.flags")}
                        </div>
                        <div className="mt-3 space-y-2">
                          {lifecycle.flags.length === 0 ? (
                            <div className="text-xs text-slate-500">
                              {t("add.governance.noFlags")}
                            </div>
                          ) : (
                            lifecycle.flags.map((flag) => (
                              <div
                                key={flag.id}
                                className="rounded-2xl border border-slate-200 bg-slate-50 p-3 text-xs"
                              >
                                <div className="font-semibold text-slate-900">{flag.reason}</div>
                                <div className="mt-1 text-slate-500">
                                  {flagStatusLabels[flag.status] ?? flag.status} •{" "}
                                  {actorLabel(flag.createdBy)}
                                </div>
                                {flag.status === "open" ? (
                                  <Button
                                    type="button"
                                    variant="secondary"
                                    size="sm"
                                    className="mt-3"
                                    onClick={() =>
                                      runLifecycleAction("resolve_flag", {
                                        flagId: flag.id,
                                        comment: lifecycleComment,
                                      })
                                    }
                                    disabled={lifecycleBusyAction !== null}
                                  >
                                    {t("add.governance.resolveFlag")}
                                  </Button>
                                ) : null}
                              </div>
                            ))
                          )}
                        </div>
                      </div>

                      <div>
                        <div className="text-xs font-semibold uppercase tracking-[0.18em] text-slate-500">
                          {t("add.governance.audit")}
                        </div>
                        <div className="mt-3 max-h-52 space-y-2 overflow-auto pr-1">
                          {lifecycle.audit.length === 0 ? (
                            <div className="text-xs text-slate-500">
                              {t("add.governance.noAudit")}
                            </div>
                          ) : (
                            lifecycle.audit
                              .slice()
                              .reverse()
                              .map((entry) => (
                                <div
                                  key={entry.id}
                                  className="rounded-2xl border border-slate-200 bg-slate-50 p-3 text-xs"
                                >
                                  <div className="font-semibold text-slate-900">
                                    {auditActionLabels[entry.action] ?? entry.action} •{" "}
                                    {actorLabel(entry.actor)}
                                  </div>
                                  <div className="mt-1 text-slate-500">
                                    {new Intl.DateTimeFormat(localeTag, {
                                      dateStyle: "medium",
                                      timeStyle: "short",
                                    }).format(new Date(entry.createdAt))}{" "}
                                    • {roleLabels[entry.role] ?? entry.role}
                                  </div>
                                  {entry.fromState || entry.toState ? (
                                    <div className="mt-1 text-slate-500">
                                      {t("add.audit.stateChange", {
                                        from:
                                          (entry.fromState &&
                                            (lifecycleLabels[entry.fromState] ??
                                              entry.fromState)) ||
                                          "—",
                                        to:
                                          (entry.toState &&
                                            (lifecycleLabels[entry.toState] ?? entry.toState)) ||
                                          "—",
                                      })}
                                    </div>
                                  ) : null}
                                  {entry.versionId ? (
                                    <div className="mt-1 text-slate-500">
                                      {t("add.audit.version", { version: entry.versionId })}
                                    </div>
                                  ) : null}
                                  {entry.note ? (
                                    <div className="mt-1 text-slate-700">{entry.note}</div>
                                  ) : null}
                                  {entry.changes ? (
                                    <div className="mt-2 rounded-xl bg-white px-3 py-2 text-[11px] text-slate-700 shadow-sm">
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
                      </div>
                    </div>

                    {lifecycleError ? (
                      <div className="mt-4 rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">
                        {lifecycleError}
                      </div>
                    ) : null}
                  </div>
                ) : null}
              </div>

              <div className="grid gap-5 lg:grid-cols-2">
                <div className="rounded-[28px] border border-slate-100 bg-white p-5 shadow-sm shadow-slate-900/5">
                  <div className="text-sm font-semibold text-slate-900">{t("add.preview.title")}</div>
                  <div className="mt-4 space-y-3 text-sm text-slate-600">
                    <div>
                      <span className="font-semibold text-slate-900">{t("add.preview.quizTitle")}</span>{" "}
                      {quizTitle.trim() || t("add.preview.emptyTitle")}
                    </div>
                    <div>
                      <span className="font-semibold text-slate-900">{t("add.quiz.kind")}</span>{" "}
                      {t(
                        quizKind === "community"
                          ? "add.library.filter.community"
                          : "add.library.filter.system"
                      )}
                    </div>
                    <div>
                      <span className="font-semibold text-slate-900">{t("add.preview.questions")}</span>{" "}
                      {summaryStats.questionCount}
                    </div>
                    <div>
                      <span className="font-semibold text-slate-900">{t("add.preview.images")}</span>{" "}
                      {summaryStats.imageCount}
                    </div>
                    {selectedTopic ? (
                      <div>
                        <span className="font-semibold text-slate-900">
                          {t("add.preview.currentTopic")}
                        </span>{" "}
                        {currentTopicLabel || selectedTopic.id}
                      </div>
                    ) : null}
                  </div>

                  {quizIssues.length > 0 ? (
                    <div className="mt-5 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3">
                      <div className="text-sm font-semibold text-amber-800">
                        {t("add.preview.issuesTitle", { count: quizIssues.length })}
                      </div>
                      <div className="mt-2 space-y-1 text-sm text-amber-700">
                        {quizIssues.slice(0, 6).map((issue) => (
                          <div key={issue}>• {issue}</div>
                        ))}
                      </div>
                    </div>
                  ) : (
                    <div className="mt-5 rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">
                      {t("add.preview.ready")}
                    </div>
                  )}
                </div>

                <div className="rounded-[28px] border border-slate-100 bg-white p-5 shadow-sm shadow-slate-900/5">
                  <div className="text-sm font-semibold text-slate-900">
                    {t("add.preview.nextStepTitle")}
                  </div>
                  <p className="mt-2 text-sm text-slate-600">{t("add.preview.nextStepBody")}</p>
                </div>
              </div>
            </div>

            <div className="mt-6 flex flex-col gap-3 border-t border-slate-100 pt-6 sm:flex-row sm:items-center sm:justify-between">
              <Button type="button" variant="secondary" onClick={() => setStep(0)}>
                {`← ${t("common.back")}`}
              </Button>
              <Button type="button" disabled={!canAdvanceQuiz} onClick={() => setStep(2)}>
                {`${t("common.continue")} →`}
              </Button>
            </div>
          </section>
        ) : null}

        {step === 2 ? (
          <section className="rounded-[32px] border border-white/70 bg-white/88 p-6 shadow-xl shadow-sky-950/10 sm:p-8">
            <h2 className="text-xl font-semibold text-slate-900">{t("add.images.title")}</h2>
            <p className="mt-2 text-sm text-slate-600">{t("add.images.subtitle")}</p>

            <div className="mt-6 space-y-4">
              {quizData.questions.map((question, index) => {
                const preview = imagePreviews[index];
                const existingImage = question.image;
                const isAnswerRevealed = Boolean(revealedAnswers[question.id]);
                const selectedImageName = imageFiles[index]?.name ?? null;

                return (
                  <div
                    key={`${question.id}-${index}`}
                    className="rounded-[28px] border border-slate-100 bg-white p-5 shadow-sm shadow-slate-900/5"
                  >
                    <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
                      <div className="max-w-3xl">
                        <div className="text-xs font-semibold uppercase tracking-[0.2em] text-slate-500">
                          {t("add.images.questionLabel", {
                            index: index + 1,
                            id: question.id,
                          })}
                        </div>
                        <div className="mt-2 text-lg font-semibold text-slate-900">
                          {question.title}
                        </div>
                        <div className="mt-2 text-xs text-slate-500">
                          {t("add.images.fileName", { index: index + 1 })}
                        </div>
                      </div>
                      <QuestionImage
                        src={preview || existingImage}
                        alt=""
                        className="h-24 w-40 rounded-2xl object-cover"
                        placeholderLabel={t("add.images.missing")}
                        placeholderIcon={<FiImage className="h-6 w-6 text-sky-700/80" />}
                        placeholderClassName="border border-sky-100 bg-gradient-to-br from-sky-100 via-white to-blue-100 text-sky-700"
                      />
                    </div>

                    <div className="mt-4 grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
                      {Object.entries(question.options).map(([optionId, value]) => (
                        <div
                          key={optionId}
                          className={[
                            "rounded-2xl border px-3 py-3 text-xs",
                            optionId === question.correct && isAnswerRevealed
                              ? "border-emerald-300 bg-emerald-50"
                              : "border-slate-200 bg-slate-50",
                          ].join(" ")}
                        >
                          <div className="font-semibold text-slate-900">{optionId}</div>
                          <div className="mt-1 text-slate-600">{value}</div>
                        </div>
                      ))}
                    </div>

                    <div className="mt-4 flex flex-wrap items-center gap-3">
                      <label
                        htmlFor={`question-image-${index}`}
                        className="inline-flex min-h-10 cursor-pointer touch-manipulation items-center justify-center rounded-2xl border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-800 shadow-sm transition hover:-translate-y-0.5"
                      >
                        {t("add.images.pick")}
                      </label>
                      <input
                        id={`question-image-${index}`}
                        type="file"
                        accept="image/jpeg"
                        onChange={(event) => {
                          const file = event.target.files?.[0] ?? null;
                          if (file && !isJpeg(file)) {
                            setSaveError(t("add.images.jpgOnly", { index: index + 1 }));
                            return;
                          }
                          setQuestionImage(index, file);
                        }}
                        className="hidden"
                      />
                      <div
                        className="max-w-[260px] truncate text-xs text-slate-500"
                        title={selectedImageName ?? undefined}
                      >
                        {selectedImageName ?? t("add.images.noImageSelected")}
                      </div>
                      {imageFiles[index] ? (
                        <Button
                          type="button"
                          variant="secondary"
                          size="sm"
                          onClick={() => setQuestionImage(index, null)}
                        >
                          {t("add.images.remove")}
                        </Button>
                      ) : null}
                      {!existingImage && !imageFiles[index] ? (
                        <div className="text-xs text-slate-500">{t("add.images.noImage")}</div>
                      ) : null}
                      {existingImage && imageFiles[index] ? (
                        <div className="text-xs text-amber-700">{t("add.images.overwrite")}</div>
                      ) : null}
                      <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        className="ml-auto"
                        onClick={() =>
                          setRevealedAnswers((prev) => ({
                            ...prev,
                            [question.id]: !prev[question.id],
                          }))
                        }
                      >
                        {isAnswerRevealed
                          ? t("add.images.hideAnswer")
                          : t("add.images.showAnswer")}
                      </Button>
                    </div>

                    {isAnswerRevealed ? (
                      <div className="mt-3 text-sm text-emerald-700">
                        {t("add.images.correctAnswer")}{" "}
                        <span className="font-semibold">{question.correct}</span>
                      </div>
                    ) : null}
                  </div>
                );
              })}
            </div>

            {saveError ? (
              <div className="mt-5 rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">
                {saveError}
              </div>
            ) : null}

            <div className="mt-6 flex flex-col gap-3 border-t border-slate-100 pt-6 sm:flex-row sm:items-center sm:justify-between">
              <Button type="button" variant="secondary" onClick={() => setStep(1)}>
                {`← ${t("common.back")}`}
              </Button>
              <Button
                type="button"
                disabled={isSaving || !canMutate || quizIssues.length > 0}
                onClick={handleSave}
              >
                {isSaving
                  ? t("add.saving")
                  : canMutate
                    ? t("add.save")
                    : t("add.noPermission")}
              </Button>
            </div>
          </section>
        ) : null}
      </div>
    </main>
  );
}
