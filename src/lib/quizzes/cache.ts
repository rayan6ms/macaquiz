import { createClient } from "redis";
import { opsLogger } from "../ops/logger";
import type { QuizPreview, QuizSummary, QuizV2 } from "./types";
import {
  listQuizManifestEntries,
  readQuizFromStore,
  type QuizStoreManifestEntry,
} from "./store";

const QUIZ_CACHE_CHECK_INTERVAL_MS = Number.parseInt(
  process.env.QUIZ_CACHE_CHECK_INTERVAL_MS ?? "3000",
  10
);
const QUIZ_CACHE_REDIS_CHECK_INTERVAL_MS = Number.parseInt(
  process.env.QUIZ_CACHE_REDIS_CHECK_INTERVAL_MS ?? "1000",
  10
);
const QUIZ_CACHE_REDIS_KEY = process.env.QUIZ_CACHE_REDIS_KEY ?? "macaquiz:quizzes:version";

type CachedQuiz = {
  id: string;
  updatedAt: string;
  quiz: QuizV2;
  summary: QuizSummary;
  preview: QuizPreview;
};

type QuizCacheState = {
  byId: Map<string, CachedQuiz>;
  summaries: QuizSummary[];
  manifestSignature: string | null;
  lastCheckedAt: number;
  dirty: boolean;
  redisVersion: string | null;
  lastRedisCheckedAt: number;
};

const state: QuizCacheState = {
  byId: new Map(),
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
        opsLogger.error("quiz_cache_redis_error", { error: err });
      });
      await client.connect();
      return client;
    })().catch((err) => {
      redisDisabled = true;
      opsLogger.error("quiz_cache_redis_connect_failed", { error: err });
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

function deriveQuizTopicId(quiz: QuizV2) {
  const explicit = quiz.topic?.id?.trim();
  if (explicit) return explicit;
  const sourceTopic = quiz.source?.url?.startsWith("topic:")
    ? quiz.source.url.slice("topic:".length).trim()
    : "";
  return sourceTopic || deriveGroup(quiz.id);
}

function buildSummary(quiz: QuizV2): QuizSummary {
  return {
    id: quiz.id,
    title: quiz.title,
    questionCount: quiz.questions.length,
    hasImages: quiz.questions.some((question) => Boolean(question.image)),
    group: deriveQuizTopicId(quiz),
  };
}

function buildPreview(quiz: QuizV2): QuizPreview {
  return {
    id: quiz.id,
    title: quiz.title,
    questionCount: quiz.questions.length,
    hasImages: quiz.questions.some((question) => Boolean(question.image)),
    group: deriveQuizTopicId(quiz),
    firstQuestionPrompt: quiz.questions[0]?.prompt ?? undefined,
    firstQuestionImage: quiz.questions[0]?.image ?? null,
  };
}

function manifestSignature(entries: QuizStoreManifestEntry[]) {
  return entries.map((entry) => `${entry.id}:${entry.updatedAt}`).join("|");
}

function normalizeQuizList(byId: Map<string, CachedQuiz>) {
  const entries = Array.from(byId.values()).sort((a, b) =>
    a.summary.title.localeCompare(b.summary.title)
  );
  return {
    summaries: entries.map((entry) => ({ ...entry.summary })),
  };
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

async function parseQuizEntry(entry: QuizStoreManifestEntry): Promise<CachedQuiz | null> {
  const parsed = await readQuizFromStore(entry.id);
  if (!parsed) return null;

  return {
    id: entry.id,
    updatedAt: entry.updatedAt,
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

  const entries = await listQuizManifestEntries();
  const nextManifestSignature = manifestSignature(entries);
  state.lastCheckedAt = now;

  if (!state.dirty && nextManifestSignature === state.manifestSignature) {
    return;
  }

  const nextById = new Map<string, CachedQuiz>();
  const previousById = state.byId;

  for (const entry of entries) {
    const previous = previousById.get(entry.id);
    if (previous && previous.updatedAt === entry.updatedAt) {
      nextById.set(previous.id, previous);
      continue;
    }

    const parsed = await parseQuizEntry(entry);
    if (parsed) {
      nextById.set(parsed.id, parsed);
    }
  }

  const normalized = normalizeQuizList(nextById);
  state.byId = nextById;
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
