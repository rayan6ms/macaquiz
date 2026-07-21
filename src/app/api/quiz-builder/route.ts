import { randomUUID } from "crypto";
import fs from "fs/promises";
import path from "path";
import { NextResponse } from "next/server";
import { isSlug, slugify } from "../../lib/slug";
import { opsLogger } from "../../../lib/ops/logger";
import {
  authorizeAdminSessionMutation,
  authorizeAdminRequest,
  type AdminCapability,
  type AdminIdentity,
  type AdminRole,
} from "../../../lib/ops/adminAuth";
import { evaluateRateLimits } from "../../../lib/security/distributedControls";
import { invalidateQuizCache } from "../../../lib/quizzes/cache";
import {
  addQuizReviewComment,
  captureQuizVersion,
  flagQuiz,
  getQuizGovernanceRecord,
  getQuizLifecycleDetails,
  listQuizLifecycleSummaries,
  resolveQuizFlag,
  rollbackQuizVersion,
  transitionQuizLifecycle,
  type QuizLifecycleState,
} from "../../../lib/quizzes/governance";
import {
  listQuizzesFromStore,
  listGovernanceRecordsFromStore,
  listQuizUsageStatsFromStore,
  quizExistsInStore,
  readQuizFromStore,
  writeQuizToStore,
} from "../../../lib/quizzes/store";
import type { QuizOption, QuizQuestion, QuizV2 } from "../../../lib/quizzes/types";
import { MAX_QUIZ_QUESTIONS, validateQuiz } from "../../../lib/quizzes/validate";
import { getProductAnalyticsSnapshot } from "../../../lib/ops/analytics";

export const runtime = "nodejs";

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

type BuilderQuestion = {
  id: string;
  title: string;
  options: Record<string, string>;
  correct: string;
  image?: string;
};

type BuilderQuiz = {
  id: string;
  title: string;
  catalogKind?: "system" | "community";
  questions: BuilderQuestion[];
};

type LifecycleAction =
  | "submit_review"
  | "request_changes"
  | "publish"
  | "archive"
  | "restore_draft"
  | "rollback"
  | "comment"
  | "flag"
  | "resolve_flag";

const IMAGE_ROOT = path.join(
  /* turbopackIgnore: true */ process.cwd(),
  "public",
  "images",
  "quizzes"
);
const PUBLIC_ROOT = path.join(/* turbopackIgnore: true */ process.cwd(), "public");

const QUIZ_TOPIC_MARKER = "-quiz-";
const OPTION_LETTERS = ["A", "B", "C", "D", "E", "F", "G", "H"];

const MAX_MUTATION_BYTES = 12 * 1024 * 1024; // 12 MB
const MAX_JSON_BYTES = 512 * 1024; // 512 KB
const MAX_IMAGE_BYTES = 4 * 1024 * 1024; // 4 MB per image
const MAX_IMAGE_FILES = 64;
const MUTATION_RATE_LIMIT_WINDOW_MS = Number.parseInt(
  process.env.ADMIN_MUTATION_RATE_WINDOW_MS ?? "60000",
  10
);
const MUTATION_RATE_LIMIT_MAX = Number.parseInt(
  process.env.ADMIN_MUTATION_RATE_LIMIT ?? "20",
  10
);

function formatTopicTitle(id: string) {
  return id
    .replace(/[-_]+/g, " ")
    .replace(/\b\w/g, (match) => match.toUpperCase());
}

function deriveCatalogKind(provider?: string) {
  if (provider === "quiz-builder-community" || provider === "quiz-builder") {
    return "community" as const;
  }
  return "system" as const;
}

function parseCatalogKind(rawValue: string | null | undefined) {
  if (rawValue === "community" || rawValue === "system") {
    return rawValue;
  }
  return "system" as const;
}

function clientIp(req: Request) {
  const forwardedFor = req.headers.get("x-forwarded-for");
  const xRealIp = req.headers.get("x-real-ip");
  return forwardedFor?.split(",")[0]?.trim() || xRealIp?.trim() || "unknown";
}

function auditContext(req: Request) {
  const ip = clientIp(req);
  return {
    requestId:
      req.headers.get("x-request-id") ??
      req.headers.get("x-correlation-id") ??
      randomUUID(),
    method: req.method,
    ip,
    userAgent: req.headers.get("user-agent") ?? "unknown",
  };
}

function typedError(
  status: number,
  code: string,
  message: string,
  retryAfterMs?: number
) {
  const headers: Record<string, string> = {};
  if (retryAfterMs && retryAfterMs > 0) {
    headers["Retry-After"] = String(Math.max(1, Math.ceil(retryAfterMs / 1000)));
  }
  return NextResponse.json(
    {
      ok: false,
      code,
      error: message,
      ...(retryAfterMs && retryAfterMs > 0 ? { retryAfterMs } : {}),
    },
    { status, headers }
  );
}

type GuardResult =
  | {
      ok: true;
      identity: AdminIdentity;
      audit: ReturnType<typeof auditContext>;
    }
  | {
      ok: false;
      response: NextResponse;
    };

async function guardAdminRequest(
  req: Request,
  capability: AdminCapability,
  withMutationRateLimit: boolean
): Promise<GuardResult> {
  const audit = auditContext(req);
  const auth = authorizeAdminRequest(req, capability);
  if (!auth.ok) {
    opsLogger.warn("admin_quiz_mutation_rejected", {
      ...audit,
      reason: auth.reason,
      status: auth.status,
      capability,
    });
    const code = auth.status === 403 ? "FORBIDDEN" : "NOT_AUTHORIZED";
    return { ok: false, response: typedError(auth.status, code, auth.message) };
  }

  if (withMutationRateLimit) {
    const origin = authorizeAdminSessionMutation(req, auth.identity);
    if (!origin.ok) {
      opsLogger.warn("admin_quiz_mutation_rejected", {
        ...audit,
        reason: "invalid_origin",
        capability,
        actor: auth.identity.actor,
        role: auth.identity.role,
      });
      return {
        ok: false,
        response: typedError(origin.status, "INVALID_ORIGIN", origin.message),
      };
    }
  }

  if (withMutationRateLimit) {
    const limitDecision = await evaluateRateLimits([
      {
        namespace: "admin:quiz-builder:ip",
        key: `${audit.ip}:${req.method}`,
        limit: MUTATION_RATE_LIMIT_MAX,
        windowMs: MUTATION_RATE_LIMIT_WINDOW_MS,
      },
      {
        namespace: "admin:quiz-builder:actor",
        key: `${auth.identity.actor}:${req.method}`,
        limit: MUTATION_RATE_LIMIT_MAX,
        windowMs: MUTATION_RATE_LIMIT_WINDOW_MS,
      },
    ]);

    if (!limitDecision.allowed) {
      opsLogger.warn("admin_quiz_mutation_rejected", {
        ...audit,
        reason: "rate_limited",
        capability,
        actor: auth.identity.actor,
        role: auth.identity.role,
        retryAfterMs: limitDecision.retryAfterMs,
      });
      return {
        ok: false,
        response: typedError(
          429,
          "RATE_LIMITED",
          "Too many mutation requests. Please retry later.",
          limitDecision.retryAfterMs
        ),
      };
    }
  }

  if (withMutationRateLimit) {
    const contentLength = Number.parseInt(req.headers.get("content-length") ?? "", 10);
    if (Number.isFinite(contentLength) && contentLength > MAX_MUTATION_BYTES) {
      opsLogger.warn("admin_quiz_mutation_rejected", {
        ...audit,
        reason: "payload_too_large",
        contentLength,
        actor: auth.identity.actor,
        role: auth.identity.role,
      });
      return {
        ok: false,
        response: typedError(413, "PAYLOAD_TOO_LARGE", "Payload too large."),
      };
    }
  }

  return { ok: true, identity: auth.identity, audit };
}

const ROLE_RANK: Record<AdminRole, number> = {
  viewer: 1,
  editor: 2,
  admin: 3,
};

function hasMinimumRole(identity: AdminIdentity, minimumRole: AdminRole) {
  return ROLE_RANK[identity.role] >= ROLE_RANK[minimumRole];
}

function isJpeg(file: File) {
  if (file.type === "image/jpeg") return true;
  const lowered = file.name.toLowerCase();
  return lowered.endsWith(".jpg") || lowered.endsWith(".jpeg");
}

function toCanonicalQuizId(topicId: string, localQuizId: string) {
  if (localQuizId.startsWith(`${topicId}-`)) {
    return localQuizId;
  }
  if (localQuizId.startsWith("quiz-")) {
    return `${topicId}-${localQuizId}`;
  }
  return `${topicId}-quiz-${localQuizId}`;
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

function imageFileNameForQuestion(question: QuizQuestion, index: number) {
  const slugged = slugify(question.id);
  return `${slugged || `q${index + 1}`}.jpg`;
}

function canonicalImageWebPath(canonicalQuizId: string, question: QuizQuestion, index: number) {
  return `/images/quizzes/${canonicalQuizId}/${imageFileNameForQuestion(question, index)}`;
}

function imageWebPathToFsPath(webPath: string) {
  if (!webPath.startsWith("/images/quizzes/")) {
    return null;
  }
  return path.join(PUBLIC_ROOT, webPath.replace(/^\/+/, ""));
}

async function pathExists(filePath: string) {
  try {
    await fs.access(filePath);
    return true;
  } catch {
    return false;
  }
}

function toBuilderQuiz(quiz: QuizV2): BuilderQuiz {
  return {
    id: quiz.id,
    title: quiz.title,
    catalogKind: deriveCatalogKind(quiz.source?.provider),
    questions: quiz.questions.map((question) => ({
      id: question.id,
      title: question.prompt,
      options: Object.fromEntries(question.options.map((option) => [option.id, option.text])),
      correct: question.correctOptionId ?? "",
      ...(question.image ? { image: question.image } : {}),
    })),
  };
}

function normalizeOptions(rawOptions: unknown): QuizOption[] {
  if (Array.isArray(rawOptions)) {
    return rawOptions
      .map((rawOption, index) => {
        if (rawOption && typeof rawOption === "object") {
          const candidate = rawOption as { id?: unknown; text?: unknown };
          const id = String(candidate.id ?? "").trim();
          return {
            id: id || OPTION_LETTERS[index] || `opt-${index + 1}`,
            text: String(candidate.text ?? "").trim(),
          };
        }

        return {
          id: OPTION_LETTERS[index] || `opt-${index + 1}`,
          text: String(rawOption ?? "").trim(),
        };
      })
      .filter((option) => option.id);
  }

  if (rawOptions && typeof rawOptions === "object") {
    return Object.entries(rawOptions as Record<string, unknown>).map(([key, value], index) => ({
      id: key.trim() || OPTION_LETTERS[index] || `opt-${index + 1}`,
      text: String(value ?? "").trim(),
    }));
  }

  return [];
}

function normalizeCorrectOptionId(rawCorrect: unknown, options: QuizOption[]) {
  if (typeof rawCorrect !== "string") return null;
  const normalized = rawCorrect.trim();
  if (!normalized) return null;

  const exact = options.find((option) => option.id === normalized);
  if (exact) return exact.id;

  const insensitive = options.find(
    (option) => option.id.toUpperCase() === normalized.toUpperCase()
  );
  if (insensitive) return insensitive.id;

  return normalized;
}

function normalizeQuestion(rawQuestion: unknown, index: number): QuizQuestion {
  const candidate = (rawQuestion ?? {}) as {
    id?: unknown;
    prompt?: unknown;
    title?: unknown;
    options?: unknown;
    correctOptionId?: unknown;
    correct?: unknown;
  };

  const id = String(candidate.id ?? `q${index + 1}`).trim() || `q${index + 1}`;
  const prompt = String(candidate.prompt ?? candidate.title ?? "").trim();
  const options = normalizeOptions(candidate.options);

  const correctOptionId = normalizeCorrectOptionId(
    candidate.correctOptionId ?? candidate.correct,
    options
  );

  return {
    id,
    prompt,
    options,
    correctOptionId,
  };
}

function normalizeIncomingQuiz(
  rawQuiz: unknown,
  topicId: string,
  localQuizId: string,
  titleOverride: string,
  catalogKind: "system" | "community"
): { ok: true; quiz: QuizV2; canonicalQuizId: string } | { ok: false; error: string } {
  const candidate = (rawQuiz ?? {}) as {
    title?: unknown;
    questions?: unknown;
  };

  if (!Array.isArray(candidate.questions) || candidate.questions.length === 0) {
    return { ok: false, error: "O JSON precisa de uma lista de perguntas." };
  }

  if (candidate.questions.length > MAX_QUIZ_QUESTIONS) {
    return {
      ok: false,
      error: `O quiz pode ter no máximo ${MAX_QUIZ_QUESTIONS} perguntas.`,
    };
  }

  const canonicalQuizId = toCanonicalQuizId(topicId, localQuizId);
  const normalizedTitle =
    titleOverride ||
    (typeof candidate.title === "string" && candidate.title.trim()
      ? candidate.title.trim()
      : canonicalQuizId);

  const questions = candidate.questions.map((question, index) =>
    normalizeQuestion(question, index)
  );

  return {
    ok: true,
    canonicalQuizId,
    quiz: {
      id: canonicalQuizId,
      title: normalizedTitle,
      topic: {
        id: topicId,
        title: formatTopicTitle(topicId),
      },
      version: 2,
      source: {
        provider:
          catalogKind === "community" ? "quiz-builder-community" : "quiz-builder-system",
        url: `topic:${topicId}`,
      },
      questions,
    },
  };
}

async function readIncomingQuizPayload(form: FormData) {
  const quizDataValue = form.get("quizData");
  if (typeof quizDataValue === "string" && quizDataValue.trim()) {
    try {
      return {
        ok: true as const,
        payload: JSON.parse(quizDataValue),
      };
    } catch {
      return {
        ok: false as const,
        response: NextResponse.json({ error: "Quiz data inválido." }, { status: 400 }),
      };
    }
  }

  const quizFile = form.get("quizFile");
  if (!(quizFile instanceof File)) {
    return {
      ok: false as const,
      response: NextResponse.json({ error: "Dados do quiz ausentes." }, { status: 400 }),
    };
  }

  if (quizFile.size > MAX_JSON_BYTES) {
    return {
      ok: false as const,
      response: NextResponse.json(
        { error: `Arquivo JSON excede o limite de ${MAX_JSON_BYTES} bytes.` },
        { status: 413 }
      ),
    };
  }

  try {
    return {
      ok: true as const,
      payload: JSON.parse(await quizFile.text()),
    };
  } catch {
    return {
      ok: false as const,
      response: NextResponse.json({ error: "JSON inválido." }, { status: 400 }),
    };
  }
}

function quizPathCandidates(topicId: string, localQuizId: string) {
  const canonical = toCanonicalQuizId(topicId, localQuizId);
  const prefixed = `${topicId}-${localQuizId}`;
  const raw = localQuizId;
  return Array.from(new Set([canonical, prefixed, raw]));
}

async function findQuizByTopicAndLocalId(topicId: string, localQuizId: string) {
  for (const candidate of quizPathCandidates(topicId, localQuizId)) {
    const quiz = await readQuizFromStore(candidate);
    if (!quiz) continue;
    return {
      canonicalQuizId: candidate,
      quiz,
    };
  }

  return null;
}

function parseLifecycleState(rawState: string | null): QuizLifecycleState | null {
  if (
    rawState === "draft" ||
    rawState === "in_review" ||
    rawState === "published" ||
    rawState === "archived"
  ) {
    return rawState;
  }
  return null;
}

async function readTopics(stateFilter?: QuizLifecycleState): Promise<TopicSummary[]> {
  const [lifecycleSummaries, governanceRecords, usageStats] = await Promise.all([
    listQuizLifecycleSummaries(),
    listGovernanceRecordsFromStore(),
    listQuizUsageStatsFromStore(),
  ]);
  const analytics = getProductAnalyticsSnapshot();
  const lifecycleByQuizId = new Map(
    lifecycleSummaries.map((summary) => [summary.quizId, summary])
  );
  const governanceByQuizId = new Map(
    governanceRecords.map((record) => [record.quizId, record])
  );
  const usageByQuizId = new Map(usageStats.map((entry) => [entry.quizId, entry]));
  const windowUsageByQuizId = new Map(
    analytics.contentPerformance.quizzes.map((entry) => [entry.quizId, entry])
  );

  const topicsMap = new Map<string, TopicSummary>();
  const quizzes = await listQuizzesFromStore();

  for (const quiz of quizzes) {

    const { topicId, localQuizId } = deriveTopicAndLocalQuizId(quiz.id);

    const missingChecks = await Promise.all(
      quiz.questions.map(async (question) => {
        if (!question.image) return true;
        const imagePath = imageWebPathToFsPath(question.image);
        if (!imagePath) return true;
        return !(await pathExists(imagePath));
      })
    );

    const missingImages = missingChecks.filter(Boolean).length;
    const lifecycle = lifecycleByQuizId.get(quiz.id);
    const state = lifecycle?.state ?? "published";
    if (stateFilter && state !== stateFilter) {
      continue;
    }

    const topic =
      topicsMap.get(topicId) ??
      {
        id: topicId,
        title: formatTopicTitle(topicId),
        quizzes: [],
      };

    topic.quizzes.push({
      id: localQuizId,
      title: quiz.title,
      questionCount: quiz.questions.length,
      missingImages,
      catalogKind: deriveCatalogKind(quiz.source?.provider),
      authoredBy:
        governanceByQuizId.get(quiz.id)?.versions[0]?.actor ??
        governanceByQuizId.get(quiz.id)?.audit[0]?.actor ??
        null,
      updatedAt: governanceByQuizId.get(quiz.id)?.updatedAt ?? null,
      startsWindow: windowUsageByQuizId.get(quiz.id)?.startsWindow ?? 0,
      startsAllTime: usageByQuizId.get(quiz.id)?.startsAllTime ?? 0,
      state,
      currentVersionId: lifecycle?.currentVersionId ?? null,
      publishedVersionId: lifecycle?.publishedVersionId ?? null,
      openFlags: lifecycle?.openFlags ?? 0,
      commentsCount: lifecycle?.commentsCount ?? 0,
    });

    topicsMap.set(topicId, topic);
  }

  const topics = Array.from(topicsMap.values());
  topics.forEach((topic) => {
    topic.quizzes.sort((a, b) => a.title.localeCompare(b.title));
  });
  topics.sort((a, b) => a.title.localeCompare(b.title));

  return topics;
}

function parseImageUploads(form: FormData):
  | { ok: true; files: Map<number, File>; count: number }
  | { ok: false; response: NextResponse } {
  const files = new Map<number, File>();
  let count = 0;

  for (const [key, value] of form.entries()) {
    if (!key.startsWith("image_")) continue;
    if (!(value instanceof File) || value.size <= 0) continue;

    count += 1;
    if (count > MAX_IMAGE_FILES) {
      return {
        ok: false,
        response: NextResponse.json(
          { error: `Too many uploaded images. Limit is ${MAX_IMAGE_FILES}.` },
          { status: 400 }
        ),
      };
    }

    if (!isJpeg(value)) {
      return {
        ok: false,
        response: NextResponse.json(
          { error: "All uploaded images must be JPG/JPEG files." },
          { status: 400 }
        ),
      };
    }

    if (value.size > MAX_IMAGE_BYTES) {
      return {
        ok: false,
        response: NextResponse.json(
          { error: `Image file too large. Max is ${MAX_IMAGE_BYTES} bytes.` },
          { status: 413 }
        ),
      };
    }

    const indexRaw = key.slice("image_".length);
    const index = Number.parseInt(indexRaw, 10);
    if (!Number.isInteger(index) || index < 0) {
      return {
        ok: false,
        response: NextResponse.json(
          { error: "Invalid image field name." },
          { status: 400 }
        ),
      };
    }

    files.set(index, value);
  }

  return { ok: true, files, count };
}

function hasOutOfBoundsImageIndex(imageFiles: Map<number, File>, questionCount: number) {
  for (const index of imageFiles.keys()) {
    if (index >= questionCount) return true;
  }
  return false;
}

export async function GET(req: Request) {
  const auth = await guardAdminRequest(req, "quiz:read", false);
  if (!auth.ok) return auth.response;

  const reqUrl = new URL(req.url);
  const stateRaw = reqUrl.searchParams.get("state");
  const stateFilter = parseLifecycleState(stateRaw);
  if (stateRaw && !stateFilter) {
    return NextResponse.json({ error: "Invalid lifecycle state filter." }, { status: 400 });
  }

  if (reqUrl.searchParams.get("lifecycle") === "1") {
    const quizzes = await listQuizLifecycleSummaries(stateFilter ?? undefined);
    return NextResponse.json({ quizzes });
  }

  const topicId = reqUrl.searchParams.get("topicId");
  const localQuizId = reqUrl.searchParams.get("quizId");

  if (topicId && localQuizId) {
    if (!isSlug(topicId) || !isSlug(localQuizId)) {
      return NextResponse.json({ error: "Slug inválido para tema ou quiz." }, { status: 400 });
    }

    const loaded = await findQuizByTopicAndLocalId(topicId, localQuizId);
    if (!loaded) {
      return NextResponse.json({ error: "Quiz não encontrado." }, { status: 404 });
    }

    const lifecycle = await getQuizLifecycleDetails(loaded.canonicalQuizId);
    return NextResponse.json({ quiz: toBuilderQuiz(loaded.quiz), lifecycle });
  }

  const topics = await readTopics(stateFilter ?? undefined);
  return NextResponse.json({ topics });
}

export async function POST(req: Request) {
  const guard = await guardAdminRequest(req, "quiz:mutate", true);
  if (!guard.ok) return guard.response;

  const form = await req.formData();
  const topicId = String(form.get("topicId") ?? "").trim();
  const localQuizId = String(form.get("quizId") ?? "").trim();
  const quizTitle = String(form.get("quizTitle") ?? "").trim();
  const quizKind = parseCatalogKind(String(form.get("quizKind") ?? "").trim() || null);

  if (!isSlug(topicId) || !isSlug(localQuizId)) {
    return NextResponse.json(
      { error: "Slug inválido para tema ou quiz." },
      { status: 400 }
    );
  }

  const incoming = await readIncomingQuizPayload(form);
  if (!incoming.ok) return incoming.response;

  const normalized = normalizeIncomingQuiz(
    incoming.payload,
    topicId,
    localQuizId,
    quizTitle,
    quizKind
  );
  if (!normalized.ok) {
    return NextResponse.json(
      { error: normalized.error },
      { status: 400 }
    );
  }

  if (await quizExistsInStore(normalized.canonicalQuizId)) {
    return NextResponse.json(
      { error: "Já existe um quiz com este nome." },
      { status: 409 }
    );
  }

  const imageUploadResult = parseImageUploads(form);
  if (!imageUploadResult.ok) {
    return imageUploadResult.response;
  }

  if (
    imageUploadResult.count > normalized.quiz.questions.length ||
    hasOutOfBoundsImageIndex(imageUploadResult.files, normalized.quiz.questions.length)
  ) {
    return NextResponse.json(
      { error: "Número de imagens inválido para este quiz." },
      { status: 400 }
    );
  }

  const quizWithCanonicalImages: QuizV2 = {
    ...normalized.quiz,
    questions: normalized.quiz.questions.map((question, index) => ({
      ...question,
      ...(imageUploadResult.files.has(index)
        ? {
            image: canonicalImageWebPath(normalized.canonicalQuizId, question, index),
          }
        : {}),
    })),
  };

  const validation = validateQuiz(quizWithCanonicalImages);
  if (!validation.ok) {
    return NextResponse.json(
      { error: validation.errors.join(" ") },
      { status: 400 }
    );
  }

  await writeQuizToStore(quizWithCanonicalImages);

  if (imageUploadResult.files.size > 0) {
    const imageDir = path.join(IMAGE_ROOT, normalized.canonicalQuizId);
    await fs.mkdir(imageDir, { recursive: true });

    for (const [index, imageFile] of imageUploadResult.files.entries()) {
      const question = quizWithCanonicalImages.questions[index];
      const targetPath = path.join(imageDir, imageFileNameForQuestion(question, index));
      const buffer = Buffer.from(await imageFile.arrayBuffer());
      await fs.writeFile(targetPath, buffer);
    }
  }

  const captured = await captureQuizVersion({
    quiz: quizWithCanonicalImages,
    identity: {
      actor: guard.identity.actor,
      role: guard.identity.role,
    },
    action: "quiz_create",
    nextState: "draft",
    note: "Created quiz draft from studio editor.",
  });

  await invalidateQuizCache();

  opsLogger.info("admin_quiz_mutation_applied", {
    ...guard.audit,
    actor: guard.identity.actor,
    role: guard.identity.role,
    action: "quiz_create",
    topicId,
    localQuizId,
    canonicalQuizId: normalized.canonicalQuizId,
    questionCount: quizWithCanonicalImages.questions.length,
    uploadedImages: imageUploadResult.files.size,
    lifecycleState: captured.record.state,
    versionId: captured.version.versionId,
  });

  return NextResponse.json({
    ok: true,
    quizId: normalized.canonicalQuizId,
    lifecycle: {
      state: captured.record.state,
      currentVersionId: captured.record.currentVersionId,
      publishedVersionId: captured.record.publishedVersionId,
    },
  });
}

export async function PUT(req: Request) {
  const guard = await guardAdminRequest(req, "quiz:mutate", true);
  if (!guard.ok) return guard.response;

  const form = await req.formData();
  const topicId = String(form.get("topicId") ?? "").trim();
  const localQuizId = String(form.get("quizId") ?? "").trim();
  const quizTitle = String(form.get("quizTitle") ?? "").trim();

  if (!isSlug(topicId) || !isSlug(localQuizId)) {
    return NextResponse.json(
      { error: "Slug inválido para tema ou quiz." },
      { status: 400 }
    );
  }

  const loaded = await findQuizByTopicAndLocalId(topicId, localQuizId);
  if (!loaded) {
    return NextResponse.json(
      { error: "Quiz não encontrado." },
      { status: 404 }
    );
  }

  const quizKind = parseCatalogKind(
    String(form.get("quizKind") ?? "").trim() || deriveCatalogKind(loaded.quiz.source?.provider)
  );
  const incoming = await readIncomingQuizPayload(form);
  if (!incoming.ok) return incoming.response;

  const normalized = normalizeIncomingQuiz(
    incoming.payload,
    topicId,
    localQuizId,
    quizTitle || loaded.quiz.title,
    quizKind
  );
  if (!normalized.ok) {
    return NextResponse.json({ error: normalized.error }, { status: 400 });
  }

  const imageUploadResult = parseImageUploads(form);
  if (!imageUploadResult.ok) {
    return imageUploadResult.response;
  }

  if (
    imageUploadResult.count > normalized.quiz.questions.length ||
    hasOutOfBoundsImageIndex(imageUploadResult.files, normalized.quiz.questions.length)
  ) {
    return NextResponse.json(
      { error: "Número de imagens inválido para este quiz." },
      { status: 400 }
    );
  }

  const imageDir = path.join(IMAGE_ROOT, loaded.canonicalQuizId);
  await fs.mkdir(imageDir, { recursive: true });

  const previousQuestionsById = new Map(
    loaded.quiz.questions.map((question, index) => [question.id, { question, index }])
  );
  const updatedQuestions: QuizQuestion[] = [];
  for (let index = 0; index < normalized.quiz.questions.length; index += 1) {
    const question = normalized.quiz.questions[index];
    const imageFile = imageUploadResult.files.get(index);
    const matchedPrevious = previousQuestionsById.get(question.id);
    const previousByIndex = loaded.quiz.questions[index];
    let nextImage =
      matchedPrevious?.question.image ?? previousByIndex?.image ?? null;

    if (imageFile) {
      const targetPath = path.join(imageDir, imageFileNameForQuestion(question, index));
      nextImage = canonicalImageWebPath(loaded.canonicalQuizId, question, index);
      const buffer = Buffer.from(await imageFile.arrayBuffer());
      await fs.writeFile(targetPath, buffer);
    } else if (nextImage && !nextImage.startsWith(`/images/quizzes/${loaded.canonicalQuizId}/`)) {
      nextImage = canonicalImageWebPath(loaded.canonicalQuizId, question, index);
    }

    updatedQuestions.push({
      ...question,
      ...(nextImage ? { image: nextImage } : {}),
    });
  }

  const output: QuizV2 = {
    ...normalized.quiz,
    questions: updatedQuestions,
  };

  const validation = validateQuiz(output);
  if (!validation.ok) {
    return NextResponse.json(
      { error: validation.errors.join(" ") },
      { status: 400 }
    );
  }

  const previousLifecycle = await getQuizGovernanceRecord(loaded.canonicalQuizId);
  const nextLifecycleState: QuizLifecycleState = previousLifecycle
    ? previousLifecycle.state === "published"
      ? "draft"
      : previousLifecycle.state
    : "published";

  await writeQuizToStore(output);

  const captured = await captureQuizVersion({
    quiz: output,
    identity: {
      actor: guard.identity.actor,
      role: guard.identity.role,
    },
    action: "quiz_update",
    nextState: nextLifecycleState,
    note:
      nextLifecycleState === "draft"
        ? "Updated quiz content and moved published content back to draft for review."
        : "Updated quiz content in studio.",
  });

  await invalidateQuizCache();

  opsLogger.info("admin_quiz_mutation_applied", {
    ...guard.audit,
    actor: guard.identity.actor,
    role: guard.identity.role,
    action: "quiz_update",
    topicId,
    localQuizId,
    canonicalQuizId: loaded.canonicalQuizId,
    questionCount: output.questions.length,
    updatedImages: imageUploadResult.files.size,
    lifecycleState: captured.record.state,
    versionId: captured.version.versionId,
  });

  return NextResponse.json({
    ok: true,
    quizId: loaded.canonicalQuizId,
    lifecycle: {
      state: captured.record.state,
      currentVersionId: captured.record.currentVersionId,
      publishedVersionId: captured.record.publishedVersionId,
    },
  });
}

type LifecycleMutationBody = {
  action?: unknown;
  topicId?: unknown;
  quizId?: unknown;
  comment?: unknown;
  reason?: unknown;
  versionId?: unknown;
  flagId?: unknown;
};

function requireLifecycleRole(identity: AdminIdentity, minimumRole: AdminRole) {
  if (!hasMinimumRole(identity, minimumRole)) {
    return typedError(403, "FORBIDDEN", "Insufficient lifecycle permissions.");
  }
  return null;
}

async function resolveCanonicalLifecycleQuizId(topicId: string, localQuizId: string) {
  const loaded = await findQuizByTopicAndLocalId(topicId, localQuizId);
  if (loaded) return loaded.canonicalQuizId;
  const fallback = toCanonicalQuizId(topicId, localQuizId);
  const lifecycle = await getQuizLifecycleDetails(fallback);
  if (!lifecycle) return null;
  return fallback;
}

export async function PATCH(req: Request) {
  const guard = await guardAdminRequest(req, "quiz:mutate", true);
  if (!guard.ok) return guard.response;

  let body: LifecycleMutationBody;
  try {
    body = (await req.json()) as LifecycleMutationBody;
  } catch {
    return NextResponse.json({ error: "Invalid JSON payload." }, { status: 400 });
  }

  const action = String(body.action ?? "").trim() as LifecycleAction;
  if (
    ![
      "submit_review",
      "request_changes",
      "publish",
      "archive",
      "restore_draft",
      "rollback",
      "comment",
      "flag",
      "resolve_flag",
    ].includes(action)
  ) {
    return NextResponse.json({ error: "Unsupported lifecycle action." }, { status: 400 });
  }

  const topicId = String(body.topicId ?? "").trim();
  const localQuizId = String(body.quizId ?? "").trim();
  if (!isSlug(topicId) || !isSlug(localQuizId)) {
    return NextResponse.json({ error: "Invalid topic or quiz id." }, { status: 400 });
  }

  const canonicalQuizId = await resolveCanonicalLifecycleQuizId(topicId, localQuizId);
  if (!canonicalQuizId) {
    return NextResponse.json({ error: "Quiz not found." }, { status: 404 });
  }

  const identity = {
    actor: guard.identity.actor,
    role: guard.identity.role,
  };

  try {
    if (action === "submit_review") {
      const permissionError = requireLifecycleRole(guard.identity, "editor");
      if (permissionError) return permissionError;
      const comment = String(body.comment ?? "").trim();
      const record = await transitionQuizLifecycle({
        quizId: canonicalQuizId,
        nextState: "in_review",
        identity,
        comment: comment || undefined,
      });
      await invalidateQuizCache();
      return NextResponse.json({ ok: true, lifecycle: record });
    }

    if (action === "request_changes") {
      const permissionError = requireLifecycleRole(guard.identity, "editor");
      if (permissionError) return permissionError;
      const comment = String(body.comment ?? "").trim();
      const record = await transitionQuizLifecycle({
        quizId: canonicalQuizId,
        nextState: "draft",
        identity,
        comment: comment || "Changes requested.",
      });
      await invalidateQuizCache();
      return NextResponse.json({ ok: true, lifecycle: record });
    }

    if (action === "publish") {
      const permissionError = requireLifecycleRole(guard.identity, "editor");
      if (permissionError) return permissionError;
      const comment = String(body.comment ?? "").trim();
      const record = await transitionQuizLifecycle({
        quizId: canonicalQuizId,
        nextState: "published",
        identity,
        comment: comment || undefined,
      });
      await invalidateQuizCache();
      return NextResponse.json({ ok: true, lifecycle: record });
    }

    if (action === "archive") {
      const permissionError = requireLifecycleRole(guard.identity, "admin");
      if (permissionError) return permissionError;
      const comment = String(body.comment ?? "").trim();
      const record = await transitionQuizLifecycle({
        quizId: canonicalQuizId,
        nextState: "archived",
        identity,
        comment: comment || undefined,
      });
      await invalidateQuizCache();
      return NextResponse.json({ ok: true, lifecycle: record });
    }

    if (action === "restore_draft") {
      const permissionError = requireLifecycleRole(guard.identity, "admin");
      if (permissionError) return permissionError;
      const comment = String(body.comment ?? "").trim();
      const record = await transitionQuizLifecycle({
        quizId: canonicalQuizId,
        nextState: "draft",
        identity,
        comment: comment || "Archived quiz moved back to draft.",
      });
      await invalidateQuizCache();
      return NextResponse.json({ ok: true, lifecycle: record });
    }

    if (action === "rollback") {
      const permissionError = requireLifecycleRole(guard.identity, "admin");
      if (permissionError) return permissionError;
      const versionId = String(body.versionId ?? "").trim();
      if (!versionId) {
        return NextResponse.json({ error: "versionId is required for rollback." }, { status: 400 });
      }
      const comment = String(body.comment ?? "").trim();
      const record = await rollbackQuizVersion({
        quizId: canonicalQuizId,
        versionId,
        identity,
        comment: comment || undefined,
      });
      await invalidateQuizCache();
      return NextResponse.json({ ok: true, lifecycle: record });
    }

    if (action === "comment") {
      const permissionError = requireLifecycleRole(guard.identity, "editor");
      if (permissionError) return permissionError;
      const comment = String(body.comment ?? "").trim();
      if (!comment) {
        return NextResponse.json({ error: "comment is required." }, { status: 400 });
      }
      const record = await addQuizReviewComment({
        quizId: canonicalQuizId,
        identity,
        message: comment,
      });
      return NextResponse.json({ ok: true, lifecycle: record });
    }

    if (action === "flag") {
      const permissionError = requireLifecycleRole(guard.identity, "editor");
      if (permissionError) return permissionError;
      const reason = String(body.reason ?? "").trim();
      if (!reason) {
        return NextResponse.json({ error: "reason is required." }, { status: 400 });
      }
      const record = await flagQuiz({
        quizId: canonicalQuizId,
        identity,
        reason,
      });
      return NextResponse.json({ ok: true, lifecycle: record });
    }

    if (action === "resolve_flag") {
      const permissionError = requireLifecycleRole(guard.identity, "admin");
      if (permissionError) return permissionError;
      const flagId = String(body.flagId ?? "").trim();
      if (!flagId) {
        return NextResponse.json({ error: "flagId is required." }, { status: 400 });
      }
      const note = String(body.comment ?? "").trim();
      const record = await resolveQuizFlag({
        quizId: canonicalQuizId,
        flagId,
        identity,
        note: note || undefined,
      });
      return NextResponse.json({ ok: true, lifecycle: record });
    }

    return NextResponse.json({ error: "Unsupported lifecycle action." }, { status: 400 });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Lifecycle action failed.";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
