import fs from "fs/promises";
import path from "path";
import { createClient } from "redis";
import type { QuizPreview, QuizSummary, QuizV2 } from "./types";
import { validateQuiz } from "./validate";

const QUIZ_ROOT = path.join(process.cwd(), "data", "quizzes");
const QUIZ_CACHE_CHECK_INTERVAL_MS = Number.parseInt(
  process.env.QUIZ_CACHE_CHECK_INTERVAL_MS ?? "3000",
  10
);
const QUIZ_CACHE_REDIS_CHECK_INTERVAL_MS = Number.parseInt(
  process.env.QUIZ_CACHE_REDIS_CHECK_INTERVAL_MS ?? "1000",
  10
);
const QUIZ_CACHE_REDIS_KEY = process.env.QUIZ_CACHE_REDIS_KEY ?? "macaquiz:quizzes:version";

type QuizFileMeta = {
  fileName: string;
  mtimeMs: number;
  size: number;
};

type CachedQuiz = QuizFileMeta & {
  id: string;
  quiz: QuizV2;
  summary: QuizSummary;
  preview: QuizPreview;
};

type QuizCacheState = {
  byId: Map<string, CachedQuiz>;
  byFileName: Map<string, CachedQuiz>;
  summaries: QuizSummary[];
  manifestSignature: string | null;
  lastCheckedAt: number;
  dirty: boolean;
  redisVersion: string | null;
  lastRedisCheckedAt: number;
};

const state: QuizCacheState = {
  byId: new Map(),
  byFileName: new Map(),
  summaries: [],
  manifestSignature: null,
  lastCheckedAt: 0,
  dirty: true,
  redisVersion: null,
  lastRedisCheckedAt: 0,
};

type RedisClient = ReturnType<typeof createClient>;

let redisClientPromise: Promise<RedisClient | null> | null = null;
let redisDisabled = false;

function getRedisUrl() {
  return process.env.REDIS_URL?.trim() || null;
}

async function getRedisClient() {
  if (redisDisabled) return null;

  const redisUrl = getRedisUrl();
  if (!redisUrl) return null;

  if (!redisClientPromise) {
    redisClientPromise = (async () => {
      const client = createClient({ url: redisUrl });
      client.on("error", (err) => {
        console.error("[quiz-cache] redis client error", err);
      });
      await client.connect();
      return client;
    })().catch((err) => {
      redisDisabled = true;
      console.error("[quiz-cache] failed to connect redis", err);
      return null;
    });
  }

  try {
    return await redisClientPromise;
  } catch {
    redisDisabled = true;
    return null;
  }
}

function deriveGroup(quizId: string) {
  if (quizId.includes("-quiz-")) {
    return quizId.split("-quiz-")[0] || undefined;
  }
  return undefined;
}

function buildSummary(quiz: QuizV2): QuizSummary {
  return {
    id: quiz.id,
    title: quiz.title,
    questionCount: quiz.questions.length,
    hasImages: quiz.questions.some((question) => Boolean(question.image)),
    group: deriveGroup(quiz.id),
  };
}

function buildPreview(quiz: QuizV2): QuizPreview {
  return {
    id: quiz.id,
    title: quiz.title,
    questionCount: quiz.questions.length,
    hasImages: quiz.questions.some((question) => Boolean(question.image)),
    group: deriveGroup(quiz.id),
    firstQuestionPrompt: quiz.questions[0]?.prompt ?? undefined,
    firstQuestionImage: quiz.questions[0]?.image ?? null,
  };
}

function manifestSignature(files: QuizFileMeta[]) {
  return files.map((file) => `${file.fileName}:${file.mtimeMs}:${file.size}`).join("|");
}

function normalizeQuizList(
  byId: Map<string, CachedQuiz>
): { summaries: QuizSummary[]; byFileName: Map<string, CachedQuiz> } {
  const byFileName = new Map<string, CachedQuiz>();
  const entries = Array.from(byId.values()).sort((a, b) =>
    a.summary.title.localeCompare(b.summary.title)
  );
  for (const entry of entries) {
    byFileName.set(entry.fileName, entry);
  }
  return {
    summaries: entries.map((entry) => ({ ...entry.summary })),
    byFileName,
  };
}

async function readManifest() {
  let entries: string[] = [];
  try {
    entries = await fs.readdir(QUIZ_ROOT);
  } catch {
    return [] as QuizFileMeta[];
  }

  const files = entries.filter((entry) => entry.endsWith(".json")).sort();
  return Promise.all(
    files.map(async (fileName) => {
      try {
        const stat = await fs.stat(path.join(QUIZ_ROOT, fileName));
        return { fileName, mtimeMs: stat.mtimeMs, size: stat.size };
      } catch {
        return null;
      }
    })
  ).then((results) => results.filter((result): result is QuizFileMeta => Boolean(result)));
}

async function readRedisVersion() {
  const client = await getRedisClient();
  if (!client) return null;
  try {
    return await client.get(QUIZ_CACHE_REDIS_KEY);
  } catch {
    return null;
  }
}

async function publishRedisVersion(version: string) {
  const client = await getRedisClient();
  if (!client) return;
  try {
    await client.set(QUIZ_CACHE_REDIS_KEY, version);
  } catch {
    // best-effort
  }
}

async function syncRedisInvalidation(now: number) {
  if (now - state.lastRedisCheckedAt < QUIZ_CACHE_REDIS_CHECK_INTERVAL_MS) {
    return;
  }
  state.lastRedisCheckedAt = now;
  const remoteVersion = await readRedisVersion();
  if (remoteVersion !== state.redisVersion) {
    state.redisVersion = remoteVersion;
    state.dirty = true;
  }
}

async function parseQuizFile(fileMeta: QuizFileMeta): Promise<CachedQuiz | null> {
  const filePath = path.join(QUIZ_ROOT, fileMeta.fileName);
  let raw: string;
  try {
    raw = await fs.readFile(filePath, "utf8");
  } catch {
    return null;
  }

  let parsed: QuizV2;
  try {
    parsed = JSON.parse(raw) as QuizV2;
  } catch {
    return null;
  }

  const validation = validateQuiz(parsed);
  if (!validation.ok) {
    return null;
  }

  return {
    ...fileMeta,
    id: parsed.id,
    quiz: parsed,
    summary: buildSummary(parsed),
    preview: buildPreview(parsed),
  };
}

async function refreshCache(force = false) {
  const now = Date.now();
  await syncRedisInvalidation(now);

  if (
    !force &&
    !state.dirty &&
    now - state.lastCheckedAt < QUIZ_CACHE_CHECK_INTERVAL_MS
  ) {
    return;
  }

  const files = await readManifest();
  const nextManifestSignature = manifestSignature(files);
  state.lastCheckedAt = now;

  if (!state.dirty && nextManifestSignature === state.manifestSignature) {
    return;
  }

  const nextById = new Map<string, CachedQuiz>();
  const prevByFileName = state.byFileName;

  for (const fileMeta of files) {
    const previous = prevByFileName.get(fileMeta.fileName);
    const isSameAsPrevious =
      previous &&
      previous.fileName === fileMeta.fileName &&
      previous.mtimeMs === fileMeta.mtimeMs &&
      previous.size === fileMeta.size;

    if (isSameAsPrevious && previous) {
      nextById.set(previous.id, previous);
      continue;
    }

    const parsed = await parseQuizFile(fileMeta);
    if (parsed) {
      nextById.set(parsed.id, parsed);
    }
  }

  const normalized = normalizeQuizList(nextById);
  state.byId = nextById;
  state.byFileName = normalized.byFileName;
  state.summaries = normalized.summaries;
  state.manifestSignature = nextManifestSignature;
  state.dirty = false;

  const nextRedisVersion = nextManifestSignature || "__empty__";
  state.redisVersion = nextRedisVersion;
  await publishRedisVersion(nextRedisVersion);
}

export async function listCachedQuizSummaries(): Promise<QuizSummary[]> {
  await refreshCache();
  return state.summaries.map((summary) => ({ ...summary }));
}

export async function getCachedQuizPreview(id: string): Promise<QuizPreview | null> {
  await refreshCache();
  const entry = state.byId.get(id);
  if (!entry) return null;
  return { ...entry.preview };
}

export async function loadCachedQuizById(id: string): Promise<QuizV2 | null> {
  await refreshCache();
  const entry = state.byId.get(id);
  if (!entry) return null;
  return structuredClone(entry.quiz);
}

export async function hasCachedQuiz(id: string) {
  await refreshCache();
  return state.byId.has(id);
}

export async function invalidateQuizCache() {
  state.dirty = true;
  state.lastCheckedAt = 0;
  const nextVersion = `${Date.now()}`;
  state.redisVersion = nextVersion;
  await publishRedisVersion(nextVersion);
}

export async function forceRefreshQuizCache() {
  await refreshCache(true);
}
