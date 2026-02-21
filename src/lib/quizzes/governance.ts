import { randomUUID } from "crypto";
import fs from "fs/promises";
import path from "path";
import type { AdminRole } from "../ops/adminAuth";
import type { QuizV2 } from "./types";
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

export const GOVERNANCE_ROOT = path.join(process.cwd(), "data", "quiz-governance");
const RECORDS_ROOT = path.join(GOVERNANCE_ROOT, "records");
const VERSIONS_ROOT = path.join(GOVERNANCE_ROOT, "versions");
const QUIZ_ROOT = path.join(process.cwd(), "data", "quizzes");

const QUIZ_TOPIC_MARKER = "-quiz-";

function nowIso() {
  return new Date().toISOString();
}

function makeId(prefix: string) {
  return `${prefix}_${Date.now()}_${randomUUID().slice(0, 8)}`;
}

function quizRecordPath(quizId: string) {
  return path.join(RECORDS_ROOT, `${quizId}.json`);
}

function quizVersionDir(quizId: string) {
  return path.join(VERSIONS_ROOT, quizId);
}

function quizVersionPath(quizId: string, versionId: string) {
  return path.join(quizVersionDir(quizId), `${versionId}.json`);
}

function runtimeQuizPath(quizId: string) {
  return path.join(QUIZ_ROOT, `${quizId}.json`);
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

async function pathExists(filePath: string) {
  try {
    await fs.access(filePath);
    return true;
  } catch {
    return false;
  }
}

async function readJsonFile<T>(filePath: string): Promise<T | null> {
  let raw: string;
  try {
    raw = await fs.readFile(filePath, "utf8");
  } catch {
    return null;
  }

  try {
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

async function writeJsonFile(filePath: string, value: unknown) {
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  await fs.writeFile(filePath, `${JSON.stringify(value, null, 2)}\n`, "utf8");
}

async function ensureGovernanceDirs() {
  await fs.mkdir(RECORDS_ROOT, { recursive: true });
  await fs.mkdir(VERSIONS_ROOT, { recursive: true });
}

export async function readRuntimeQuiz(quizId: string): Promise<QuizV2 | null> {
  const parsed = await readJsonFile<QuizV2>(runtimeQuizPath(quizId));
  if (!parsed) return null;
  const validation = validateQuiz(parsed);
  if (!validation.ok) return null;
  return parsed;
}

async function writeRuntimeQuiz(quiz: QuizV2) {
  await fs.mkdir(QUIZ_ROOT, { recursive: true });
  await fs.writeFile(runtimeQuizPath(quiz.id), `${JSON.stringify(quiz, null, 2)}\n`, "utf8");
}

export async function getQuizGovernanceRecord(quizId: string): Promise<QuizGovernanceRecord | null> {
  const parsed = await readJsonFile<QuizGovernanceRecord>(quizRecordPath(quizId));
  if (!parsed) return null;
  return normalizeRecord(parsed);
}

async function saveQuizGovernanceRecord(record: QuizGovernanceRecord) {
  await ensureGovernanceDirs();
  await writeJsonFile(quizRecordPath(record.quizId), record);
}

export async function readQuizVersion(
  quizId: string,
  versionId: string
): Promise<QuizVersionSnapshot | null> {
  const parsed = await readJsonFile<QuizVersionSnapshot>(quizVersionPath(quizId, versionId));
  if (!parsed) return null;
  const validation = validateQuiz(parsed.quiz);
  if (!validation.ok) return null;
  return parsed;
}

async function writeQuizVersion(snapshot: QuizVersionSnapshot) {
  await ensureGovernanceDirs();
  await fs.mkdir(quizVersionDir(snapshot.quizId), { recursive: true });
  await writeJsonFile(quizVersionPath(snapshot.quizId, snapshot.versionId), snapshot);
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
  const initialState: QuizLifecycleState = existing ? existing.state : "draft";
  const nextState = input.nextState ?? initialState;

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
  let entries: string[] = [];
  try {
    entries = await fs.readdir(QUIZ_ROOT);
  } catch {
    return [] as string[];
  }
  return entries
    .filter((entry) => entry.endsWith(".json"))
    .map((entry) => entry.slice(0, -".json".length));
}

export async function listQuizGovernanceRecords() {
  let entries: string[] = [];
  try {
    entries = await fs.readdir(RECORDS_ROOT);
  } catch {
    return [] as QuizGovernanceRecord[];
  }

  const records = await Promise.all(
    entries
      .filter((entry) => entry.endsWith(".json"))
      .map(async (entry) => {
        const parsed = await readJsonFile<QuizGovernanceRecord>(path.join(RECORDS_ROOT, entry));
        if (!parsed) return null;
        return normalizeRecord(parsed);
      })
  );

  return records.filter((entry): entry is QuizGovernanceRecord => Boolean(entry));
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
  return pathExists(quizRecordPath(quizId));
}
