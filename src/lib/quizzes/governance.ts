import { randomUUID } from "crypto";
import type { AdminRole } from "../ops/adminAuth";
import type { QuizV2 } from "./types";
import {
  hasGovernanceRecordInStore,
  listGovernanceRecordsFromStore,
  listQuizIdsFromStore,
  readGovernanceRecordFromStore,
  readGovernanceVersionFromStore,
  readQuizFromStore,
  writeGovernanceRecordToStore,
  writeGovernanceVersionToStore,
  writeQuizToStore,
} from "./store";
import { validateQuiz } from "./validate";

export type QuizLifecycleState = "draft" | "in_review" | "published" | "archived";

export type QuizAuditAction =
  | "legacy_bootstrap"
  | "quiz_create"
  | "quiz_update"
  | "state_transition"
  | "publish"
  | "archive"
  | "rollback"
  | "review_comment"
  | "flag_create"
  | "flag_resolve";

export type QuizLifecycleIdentity = {
  actor: string;
  role: AdminRole;
};

export type QuizVersionSummary = {
  versionId: string;
  createdAt: string;
  actor: string;
  role: AdminRole;
  action: QuizAuditAction;
  note?: string;
  validationErrors: string[];
};

export type QuizVersionSnapshot = QuizVersionSummary & {
  quizId: string;
  quiz: QuizV2;
};

export type QuizReviewComment = {
  id: string;
  createdAt: string;
  actor: string;
  role: AdminRole;
  message: string;
};

export type QuizFlag = {
  id: string;
  reason: string;
  createdAt: string;
  createdBy: string;
  createdByRole: AdminRole;
  status: "open" | "resolved";
  resolvedAt?: string;
  resolvedBy?: string;
  resolutionNote?: string;
};

export type QuizContentChangeSummary = {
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

export type QuizAuditEntry = {
  id: string;
  createdAt: string;
  action: QuizAuditAction;
  actor: string;
  role: AdminRole;
  fromState?: QuizLifecycleState;
  toState?: QuizLifecycleState;
  versionId?: string;
  note?: string;
  changes?: QuizContentChangeSummary;
};

export type QuizGovernanceRecord = {
  quizId: string;
  createdAt: string;
  updatedAt: string;
  state: QuizLifecycleState;
  currentVersionId: string | null;
  publishedVersionId: string | null;
  versions: QuizVersionSummary[];
  comments: QuizReviewComment[];
  flags: QuizFlag[];
  audit: QuizAuditEntry[];
};

export type QuizLifecycleSummary = {
  quizId: string;
  topicId: string;
  localQuizId: string;
  title: string;
  questionCount: number;
  state: QuizLifecycleState;
  currentVersionId: string | null;
  publishedVersionId: string | null;
  versionCount: number;
  openFlags: number;
  commentsCount: number;
  updatedAt: string;
};

const QUIZ_TOPIC_MARKER = "-quiz-";

function nowIso() {
  return new Date().toISOString();
}

function makeId(prefix: string) {
  return `${prefix}_${Date.now()}_${randomUUID().slice(0, 8)}`;
}

function normalizeRecord(input: QuizGovernanceRecord): QuizGovernanceRecord {
  return {
    quizId: input.quizId,
    createdAt: input.createdAt,
    updatedAt: input.updatedAt,
    state: input.state,
    currentVersionId: input.currentVersionId ?? null,
    publishedVersionId: input.publishedVersionId ?? null,
    versions: Array.isArray(input.versions) ? input.versions : [],
    comments: Array.isArray(input.comments) ? input.comments : [],
    flags: Array.isArray(input.flags) ? input.flags : [],
    audit: Array.isArray(input.audit) ? input.audit : [],
  };
}

function deriveTopicAndLocalQuizId(canonicalQuizId: string) {
  const markerIndex = canonicalQuizId.indexOf(QUIZ_TOPIC_MARKER);
  if (markerIndex > 0) {
    return {
      topicId: canonicalQuizId.slice(0, markerIndex),
      localQuizId: canonicalQuizId.slice(markerIndex + 1),
    };
  }

  const firstDash = canonicalQuizId.indexOf("-");
  if (firstDash > 0) {
    return {
      topicId: canonicalQuizId.slice(0, firstDash),
      localQuizId: canonicalQuizId.slice(firstDash + 1),
    };
  }

  return {
    topicId: canonicalQuizId,
    localQuizId: canonicalQuizId,
  };
}

export async function readRuntimeQuiz(quizId: string): Promise<QuizV2 | null> {
  return readQuizFromStore(quizId);
}

async function writeRuntimeQuiz(quiz: QuizV2) {
  await writeQuizToStore(quiz);
}

export async function getQuizGovernanceRecord(quizId: string): Promise<QuizGovernanceRecord | null> {
  const parsed = await readGovernanceRecordFromStore(quizId);
  if (!parsed) return null;
  return normalizeRecord(parsed);
}

async function saveQuizGovernanceRecord(record: QuizGovernanceRecord) {
  await writeGovernanceRecordToStore(record);
}

export async function readQuizVersion(
  quizId: string,
  versionId: string
): Promise<QuizVersionSnapshot | null> {
  return readGovernanceVersionFromStore(quizId, versionId);
}

async function writeQuizVersion(snapshot: QuizVersionSnapshot) {
  await writeGovernanceVersionToStore(snapshot);
}

function withAudit(
  record: QuizGovernanceRecord,
  entry: Omit<QuizAuditEntry, "id" | "createdAt">
) {
  record.audit.push({
    id: makeId("audit"),
    createdAt: nowIso(),
    ...entry,
  });
}

function addComment(record: QuizGovernanceRecord, identity: QuizLifecycleIdentity, message: string) {
  const text = message.trim();
  if (!text) return;
  record.comments.push({
    id: makeId("comment"),
    createdAt: nowIso(),
    actor: identity.actor,
    role: identity.role,
    message: text,
  });
}

function compareOptions(
  previous: QuizV2["questions"][number]["options"],
  next: QuizV2["questions"][number]["options"]
) {
  const previousMap = new Map(previous.map((option) => [option.id, option.text]));
  const nextMap = new Map(next.map((option) => [option.id, option.text]));
  const ids = new Set([...previousMap.keys(), ...nextMap.keys()]);
  let changed = 0;

  for (const id of ids) {
    if ((previousMap.get(id) ?? null) !== (nextMap.get(id) ?? null)) {
      changed += 1;
    }
  }

  return changed;
}

function buildQuizContentChangeSummary(previous: QuizV2 | null, next: QuizV2): QuizContentChangeSummary {
  const previousQuestions = previous?.questions ?? [];
  const nextQuestions = next.questions;
  const previousById = new Map(previousQuestions.map((question) => [question.id, question]));
  const nextById = new Map(nextQuestions.map((question) => [question.id, question]));

  const addedQuestionIds = nextQuestions
    .filter((question) => !previousById.has(question.id))
    .map((question) => question.id);
  const removedQuestionIds = previousQuestions
    .filter((question) => !nextById.has(question.id))
    .map((question) => question.id);

  const changedQuestionIds: string[] = [];
  let optionTextChangeCount = 0;
  let correctAnswerChangeCount = 0;
  let imageChangeCount = 0;

  for (const question of nextQuestions) {
    const previousQuestion = previousById.get(question.id);
    if (!previousQuestion) continue;

    const optionsChanged = compareOptions(previousQuestion.options, question.options);
    const correctChanged =
      (previousQuestion.correctOptionId ?? null) !== (question.correctOptionId ?? null);
    const imageChanged = (previousQuestion.image ?? null) !== (question.image ?? null);
    const promptChanged = previousQuestion.prompt !== question.prompt;

    if (optionsChanged > 0) {
      optionTextChangeCount += optionsChanged;
    }
    if (correctChanged) {
      correctAnswerChangeCount += 1;
    }
    if (imageChanged) {
      imageChangeCount += 1;
    }

    if (promptChanged || optionsChanged > 0 || correctChanged || imageChanged) {
      changedQuestionIds.push(question.id);
    }
  }

  return {
    titleChanged: previous ? previous.title !== next.title : false,
    questionCountBefore: previousQuestions.length,
    questionCountAfter: nextQuestions.length,
    addedQuestionIds,
    removedQuestionIds,
    changedQuestionIds,
    optionTextChangeCount,
    correctAnswerChangeCount,
    imageChangeCount,
  };
}

async function createLegacyPublishedBaseline(quizId: string): Promise<QuizGovernanceRecord | null> {
  const runtimeQuiz = await readRuntimeQuiz(quizId);
  if (!runtimeQuiz) return null;

  const createdAt = nowIso();
  const versionId = makeId("version");
  const snapshot: QuizVersionSnapshot = {
    quizId,
    versionId,
    createdAt,
    actor: "system:legacy-bootstrap",
    role: "admin",
    action: "legacy_bootstrap",
    note: "Bootstrapped governance from existing published quiz.",
    validationErrors: [],
    quiz: runtimeQuiz,
  };

  await writeQuizVersion(snapshot);

  const record: QuizGovernanceRecord = {
    quizId,
    createdAt,
    updatedAt: createdAt,
    state: "published",
    currentVersionId: versionId,
    publishedVersionId: versionId,
    versions: [
      {
        versionId,
        createdAt,
        actor: snapshot.actor,
        role: snapshot.role,
        action: snapshot.action,
        note: snapshot.note,
        validationErrors: [],
      },
    ],
    comments: [],
    flags: [],
    audit: [],
  };

  withAudit(record, {
    action: "legacy_bootstrap",
    actor: "system:legacy-bootstrap",
    role: "admin",
    fromState: "published",
    toState: "published",
    versionId,
    note: "Auto-created governance baseline.",
  });

  await saveQuizGovernanceRecord(record);
  return record;
}

export async function ensureQuizGovernanceRecord(quizId: string) {
  const existing = await getQuizGovernanceRecord(quizId);
  if (existing) return existing;
  return createLegacyPublishedBaseline(quizId);
}

export async function getQuizLifecycleState(quizId: string): Promise<QuizLifecycleState> {
  const record = await getQuizGovernanceRecord(quizId);
  if (!record) return "published";
  return record.state;
}

export async function isQuizPublished(quizId: string) {
  const state = await getQuizLifecycleState(quizId);
  return state === "published";
}

export async function captureQuizVersion(input: {
  quiz: QuizV2;
  identity: QuizLifecycleIdentity;
  action: QuizAuditAction;
  note?: string;
  nextState?: QuizLifecycleState;
  validationErrors?: string[];
}) {
  const validation = validateQuiz(input.quiz);
  const validationErrors = validation.ok
    ? input.validationErrors ?? []
    : Array.from(new Set([...(input.validationErrors ?? []), ...validation.errors]));

  const now = nowIso();
  const versionId = makeId("version");

  const snapshot: QuizVersionSnapshot = {
    quizId: input.quiz.id,
    versionId,
    createdAt: now,
    actor: input.identity.actor,
    role: input.identity.role,
    action: input.action,
    note: input.note,
    validationErrors,
    quiz: structuredClone(input.quiz),
  };

  await writeQuizVersion(snapshot);

  const existing = await getQuizGovernanceRecord(input.quiz.id);
  const previousVersion =
    existing?.currentVersionId ? await readQuizVersion(input.quiz.id, existing.currentVersionId) : null;
  const initialState: QuizLifecycleState = existing ? existing.state : "draft";
  const nextState = input.nextState ?? initialState;
  const changes =
    input.action === "quiz_create" || input.action === "quiz_update"
      ? buildQuizContentChangeSummary(previousVersion?.quiz ?? null, input.quiz)
      : undefined;

  const record: QuizGovernanceRecord = existing
    ? normalizeRecord(existing)
    : {
      quizId: input.quiz.id,
      createdAt: now,
      updatedAt: now,
      state: nextState,
      currentVersionId: null,
      publishedVersionId: null,
      versions: [],
      comments: [],
      flags: [],
      audit: [],
    };

  record.updatedAt = now;
  record.currentVersionId = versionId;
  record.state = nextState;
  if (nextState === "published") {
    record.publishedVersionId = versionId;
  }

  record.versions.push({
    versionId,
    createdAt: now,
    actor: input.identity.actor,
    role: input.identity.role,
    action: input.action,
    note: input.note,
    validationErrors,
  });

  withAudit(record, {
    action: input.action,
    actor: input.identity.actor,
    role: input.identity.role,
    fromState: existing?.state,
    toState: nextState,
    versionId,
    note: input.note,
    changes,
  });

  await saveQuizGovernanceRecord(record);

  return {
    record,
    version: {
      versionId,
      createdAt: now,
      actor: input.identity.actor,
      role: input.identity.role,
      action: input.action,
      note: input.note,
      validationErrors,
    },
  };
}

const ALLOWED_TRANSITIONS: Record<QuizLifecycleState, QuizLifecycleState[]> = {
  draft: ["in_review"],
  in_review: ["draft", "published"],
  published: ["archived"],
  archived: ["draft"],
};

export function canTransitionLifecycle(from: QuizLifecycleState, to: QuizLifecycleState) {
  return ALLOWED_TRANSITIONS[from].includes(to);
}

async function requireRecordOrThrow(quizId: string) {
  const record = await ensureQuizGovernanceRecord(quizId);
  if (!record) {
    throw new Error("Quiz governance record not found.");
  }
  return record;
}

export async function transitionQuizLifecycle(input: {
  quizId: string;
  nextState: QuizLifecycleState;
  identity: QuizLifecycleIdentity;
  comment?: string;
}) {
  const record = await requireRecordOrThrow(input.quizId);

  if (record.state === input.nextState) {
    return record;
  }

  if (!canTransitionLifecycle(record.state, input.nextState)) {
    throw new Error(`Invalid lifecycle transition: ${record.state} -> ${input.nextState}`);
  }

  if (input.nextState === "published") {
    if (!record.currentVersionId) {
      throw new Error("Cannot publish without a current version.");
    }
    const currentVersion = await readQuizVersion(record.quizId, record.currentVersionId);
    if (!currentVersion) {
      throw new Error("Current version not found.");
    }
    const validation = validateQuiz(currentVersion.quiz);
    if (!validation.ok) {
      throw new Error("Cannot publish invalid quiz version.");
    }
    await writeRuntimeQuiz(currentVersion.quiz);
    record.publishedVersionId = currentVersion.versionId;
  }

  const previousState = record.state;
  record.state = input.nextState;
  record.updatedAt = nowIso();

  if (input.comment?.trim()) {
    addComment(record, input.identity, input.comment);
  }

  withAudit(record, {
    action:
      input.nextState === "published"
        ? "publish"
        : input.nextState === "archived"
          ? "archive"
          : "state_transition",
    actor: input.identity.actor,
    role: input.identity.role,
    fromState: previousState,
    toState: input.nextState,
    versionId: record.currentVersionId ?? undefined,
    note: input.comment,
  });

  await saveQuizGovernanceRecord(record);
  return record;
}

export async function rollbackQuizVersion(input: {
  quizId: string;
  versionId: string;
  identity: QuizLifecycleIdentity;
  comment?: string;
}) {
  const record = await requireRecordOrThrow(input.quizId);
  const version = await readQuizVersion(input.quizId, input.versionId);
  const currentVersion =
    record.currentVersionId ? await readQuizVersion(input.quizId, record.currentVersionId) : null;
  if (!version) {
    throw new Error("Version not found.");
  }

  const validation = validateQuiz(version.quiz);
  if (!validation.ok) {
    throw new Error("Cannot rollback to invalid version.");
  }

  await writeRuntimeQuiz(version.quiz);

  const previousState = record.state;
  record.currentVersionId = version.versionId;
  record.publishedVersionId = version.versionId;
  record.state = "published";
  record.updatedAt = nowIso();

  if (input.comment?.trim()) {
    addComment(record, input.identity, input.comment);
  }

  withAudit(record, {
    action: "rollback",
    actor: input.identity.actor,
    role: input.identity.role,
    fromState: previousState,
    toState: "published",
    versionId: version.versionId,
    note: input.comment,
    changes: buildQuizContentChangeSummary(currentVersion?.quiz ?? null, version.quiz),
  });

  await saveQuizGovernanceRecord(record);
  return record;
}

export async function addQuizReviewComment(input: {
  quizId: string;
  identity: QuizLifecycleIdentity;
  message: string;
}) {
  const record = await requireRecordOrThrow(input.quizId);
  addComment(record, input.identity, input.message);
  record.updatedAt = nowIso();

  withAudit(record, {
    action: "review_comment",
    actor: input.identity.actor,
    role: input.identity.role,
    fromState: record.state,
    toState: record.state,
    versionId: record.currentVersionId ?? undefined,
    note: input.message,
  });

  await saveQuizGovernanceRecord(record);
  return record;
}

export async function flagQuiz(input: {
  quizId: string;
  identity: QuizLifecycleIdentity;
  reason: string;
}) {
  const record = await requireRecordOrThrow(input.quizId);
  const reason = input.reason.trim();
  if (!reason) {
    throw new Error("Flag reason is required.");
  }

  record.flags.push({
    id: makeId("flag"),
    reason,
    createdAt: nowIso(),
    createdBy: input.identity.actor,
    createdByRole: input.identity.role,
    status: "open",
  });
  record.updatedAt = nowIso();

  withAudit(record, {
    action: "flag_create",
    actor: input.identity.actor,
    role: input.identity.role,
    fromState: record.state,
    toState: record.state,
    versionId: record.currentVersionId ?? undefined,
    note: reason,
  });

  await saveQuizGovernanceRecord(record);
  return record;
}

export async function resolveQuizFlag(input: {
  quizId: string;
  flagId: string;
  identity: QuizLifecycleIdentity;
  note?: string;
}) {
  const record = await requireRecordOrThrow(input.quizId);
  const flag = record.flags.find((entry) => entry.id === input.flagId);
  if (!flag) {
    throw new Error("Flag not found.");
  }

  flag.status = "resolved";
  flag.resolvedAt = nowIso();
  flag.resolvedBy = input.identity.actor;
  flag.resolutionNote = input.note?.trim() || undefined;

  record.updatedAt = nowIso();

  withAudit(record, {
    action: "flag_resolve",
    actor: input.identity.actor,
    role: input.identity.role,
    fromState: record.state,
    toState: record.state,
    versionId: record.currentVersionId ?? undefined,
    note: input.note,
  });

  await saveQuizGovernanceRecord(record);
  return record;
}

async function listRuntimeQuizIds() {
  return listQuizIdsFromStore();
}

export async function listQuizGovernanceRecords() {
  return listGovernanceRecordsFromStore();
}

async function deriveQuizStats(quizId: string, record: QuizGovernanceRecord | undefined) {
  if (record?.currentVersionId) {
    const version = await readQuizVersion(quizId, record.currentVersionId);
    if (version) {
      return {
        title: version.quiz.title,
        questionCount: version.quiz.questions.length,
      };
    }
  }

  const runtime = await readRuntimeQuiz(quizId);
  return {
    title: runtime?.title ?? quizId,
    questionCount: runtime?.questions.length ?? 0,
  };
}

export async function listQuizLifecycleSummaries(state?: QuizLifecycleState) {
  const records = await listQuizGovernanceRecords();
  const recordMap = new Map(records.map((record) => [record.quizId, record]));
  const runtimeIds = await listRuntimeQuizIds();
  const ids = Array.from(new Set([...runtimeIds, ...recordMap.keys()]));

  const entries = await Promise.all(
    ids.map(async (quizId) => {
      const record = recordMap.get(quizId);
      const lifecycleState = record?.state ?? "published";
      if (state && lifecycleState !== state) return null;

      const stats = await deriveQuizStats(quizId, record);
      const derived = deriveTopicAndLocalQuizId(quizId);

      return {
        quizId,
        topicId: derived.topicId,
        localQuizId: derived.localQuizId,
        title: stats.title,
        questionCount: stats.questionCount,
        state: lifecycleState,
        currentVersionId: record?.currentVersionId ?? null,
        publishedVersionId: record?.publishedVersionId ?? null,
        versionCount: record?.versions.length ?? 0,
        openFlags: record?.flags.filter((flag) => flag.status === "open").length ?? 0,
        commentsCount: record?.comments.length ?? 0,
        updatedAt: record?.updatedAt ?? "",
      } satisfies QuizLifecycleSummary;
    })
  );

  return entries
    .filter((entry): entry is QuizLifecycleSummary => Boolean(entry))
    .sort((a, b) => {
      if (a.updatedAt && b.updatedAt) {
        return b.updatedAt.localeCompare(a.updatedAt);
      }
      return a.title.localeCompare(b.title);
    });
}

export async function getQuizLifecycleDetails(quizId: string) {
  const record = await getQuizGovernanceRecord(quizId);
  if (record) return record;

  const runtime = await readRuntimeQuiz(quizId);
  if (!runtime) return null;

  const now = nowIso();
  return {
    quizId,
    createdAt: now,
    updatedAt: now,
    state: "published" as QuizLifecycleState,
    currentVersionId: null,
    publishedVersionId: null,
    versions: [],
    comments: [],
    flags: [],
    audit: [],
  };
}

export async function hasQuizGovernanceRecord(quizId: string) {
  return hasGovernanceRecordInStore(quizId);
}
