import { listQuizSummaries } from "./index";
import { loadQuizById } from "./load";
import type {
  QuizCatalogKind,
  QuizQuestion,
  QuizV2,
  TopicCatalogKind,
  TopicPreview,
  TopicSummary,
} from "./types";

export const QUESTION_COUNT_PRESETS = [5, 10, 15, 20] as const;

type TopicTaxonomyEntry = {
  title: string;
  categoryId: string;
  description: string;
};

const CATEGORY_TITLES: Record<string, string> = {
  ciencias: "Ciências e natureza",
  humanidades: "Humanidades",
  linguagens: "Linguagens",
  entretenimento: "Entretenimento",
  cultura: "Cultura e sociedade",
  tecnologia: "Tecnologia",
  variedades: "Variedades",
  comunidade: "Comunidade",
};

/**
 * Deliberate classification for every bundled content family. The topic is the
 * playable pool; the category is only a browsing aid and never mixes unrelated
 * questions into a match.
 */
export const TOPIC_TAXONOMY: Record<string, TopicTaxonomyEntry> = {
  abreviacoes: {
    title: "Abreviações",
    categoryId: "linguagens",
    description: "Siglas, abreviações e seus significados.",
  },
  ciencia: {
    title: "Ciência",
    categoryId: "ciencias",
    description: "Descobertas, conceitos científicos e natureza.",
  },
  "conhecimentos-gerais": {
    title: "Conhecimentos gerais",
    categoryId: "variedades",
    description: "Um repertório amplo de fatos e conhecimentos diversos.",
  },
  "curiosidades-animais": {
    title: "Curiosidades de animais",
    categoryId: "ciencias",
    description: "Biologia, comportamento e curiosidades do mundo animal.",
  },
  deuses: {
    title: "Mitologia e deuses",
    categoryId: "cultura",
    description: "Deuses, lendas e tradições mitológicas.",
  },
  "expressoes-em-latim": {
    title: "Expressões em latim",
    categoryId: "linguagens",
    description: "Expressões latinas, traduções e usos.",
  },
  filmes: {
    title: "Filmes",
    categoryId: "entretenimento",
    description: "Cinema, personagens, histórias e produções.",
  },
  filosofia: {
    title: "Filosofia",
    categoryId: "humanidades",
    description: "Pensadores, escolas e conceitos filosóficos.",
  },
  geografia: {
    title: "Geografia",
    categoryId: "humanidades",
    description: "Países, territórios, capitais e paisagens.",
  },
  gpt: {
    title: "Variedades",
    categoryId: "variedades",
    description: "Perguntas variadas de diferentes áreas do conhecimento.",
  },
  historia: {
    title: "História",
    categoryId: "humanidades",
    description: "Períodos, acontecimentos e personagens históricos.",
  },
  idiomas: {
    title: "Idiomas",
    categoryId: "linguagens",
    description: "Línguas, vocabulário, traduções e cultura linguística.",
  },
  ingles: {
    title: "Inglês",
    categoryId: "linguagens",
    description: "Vocabulário, gramática e compreensão da língua inglesa.",
  },
  literatura: {
    title: "Literatura",
    categoryId: "linguagens",
    description: "Obras, autores, personagens e movimentos literários.",
  },
  lugares: {
    title: "Lugares e pontos turísticos",
    categoryId: "humanidades",
    description: "Cidades, monumentos e lugares marcantes.",
  },
  musicas: {
    title: "Música",
    categoryId: "entretenimento",
    description: "Canções, artistas, letras e história da música.",
  },
  "palavras-dificeis": {
    title: "Palavras difíceis",
    categoryId: "linguagens",
    description: "Vocabulário, definições e usos de palavras incomuns.",
  },
  psicologia: {
    title: "Psicologia",
    categoryId: "humanidades",
    description: "Teorias, conceitos e história da psicologia.",
  },
  "quem-nao-pertence": {
    title: "Quem não pertence?",
    categoryId: "variedades",
    description: "Raciocínio por associação, padrões e exceções.",
  },
  "redes-sociais": {
    title: "Redes sociais",
    categoryId: "tecnologia",
    description: "Plataformas, cultura digital e história das redes.",
  },
  "super-herois": {
    title: "Super-heróis",
    categoryId: "entretenimento",
    description: "Heróis, vilões, quadrinhos e adaptações.",
  },
  universo: {
    title: "Universo e astronomia",
    categoryId: "ciencias",
    description: "Espaço, astronomia, planetas e exploração espacial.",
  },
};

type PoolQuestion = QuizQuestion & {
  sourceQuizId: string;
};

type TopicPool = {
  summary: TopicSummary;
  questions: PoolQuestion[];
};

type TopicPoolCache = {
  signature: string;
  expiresAt: number;
  pools: Map<string, TopicPool>;
};

const TOPIC_POOL_CACHE_TTL_MS = 3_000;
let topicPoolCache: TopicPoolCache | null = null;
let pendingTopicPoolBuild: {
  signature: string;
  promise: Promise<Map<string, TopicPool>>;
} | null = null;

function humanize(value: string) {
  return value
    .split(/[-_\s]+/)
    .filter(Boolean)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(" ");
}

export function getTopicIdForQuiz(quiz: QuizV2) {
  const explicit = quiz.topic?.id?.trim();
  if (explicit) return explicit;

  const sourceTopic = quiz.source?.url?.startsWith("topic:")
    ? quiz.source.url.slice("topic:".length).trim()
    : "";
  if (sourceTopic) return sourceTopic;

  const markerIndex = quiz.id.indexOf("-quiz-");
  if (markerIndex > 0) return quiz.id.slice(0, markerIndex);
  return quiz.id;
}

export function getTopicMetadata(topicId: string, quiz?: QuizV2) {
  const registered = TOPIC_TAXONOMY[topicId];
  const title = quiz?.topic?.title?.trim() || registered?.title || humanize(topicId);
  const categoryId =
    quiz?.topic?.categoryId?.trim() || registered?.categoryId || "comunidade";
  return {
    title,
    categoryId,
    categoryTitle: CATEGORY_TITLES[categoryId] ?? humanize(categoryId),
    description:
      registered?.description || `Perguntas da comunidade sobre ${title.toLocaleLowerCase()}.`,
  };
}

export function getQuestionCountOptions(availableQuestionCount: number) {
  const available = Math.max(0, Math.floor(availableQuestionCount));
  const presets = QUESTION_COUNT_PRESETS.filter((count) => count <= available);
  if (presets.length > 0) return [...presets];
  return available > 0 ? [available] : [];
}

export function isAllowedQuestionCount(requested: number, available: number) {
  return getQuestionCountOptions(available).includes(Math.floor(requested));
}

function normalizePrompt(prompt: string) {
  return prompt.trim().toLocaleLowerCase().replace(/\s+/g, " ");
}

function deriveCatalogKind(kinds: Set<QuizCatalogKind>): TopicCatalogKind {
  if (kinds.size > 1) return "mixed";
  return kinds.has("community") ? "community" : "system";
}

function quizCatalogKind(quiz: QuizV2): QuizCatalogKind {
  return quiz.source?.provider === "quiz-builder-community" ||
    quiz.source?.provider === "quiz-builder"
    ? "community"
    : "system";
}

async function buildTopicPools(): Promise<Map<string, TopicPool>> {
  const summaries = await listQuizSummaries();
  const signature = summaries
    .map((summary) =>
      [summary.id, summary.title, summary.group ?? "", summary.questionCount, summary.hasImages].join(
        ":"
      )
    )
    .join("|");
  const now = Date.now();
  if (
    topicPoolCache &&
    topicPoolCache.signature === signature &&
    topicPoolCache.expiresAt > now
  ) {
    return topicPoolCache.pools;
  }
  if (pendingTopicPoolBuild?.signature === signature) {
    return pendingTopicPoolBuild.promise;
  }

  const promise = (async () => {
    const quizzes = await Promise.all(summaries.map((summary) => loadQuizById(summary.id)));
    const draft = new Map<
      string,
      {
        metadata: ReturnType<typeof getTopicMetadata>;
        questions: PoolQuestion[];
        seenPrompts: Set<string>;
        packIds: Set<string>;
        kinds: Set<QuizCatalogKind>;
        hasImages: boolean;
      }
    >();

    for (const quiz of quizzes) {
      if (!quiz) continue;
      const topicId = getTopicIdForQuiz(quiz);
      const current = draft.get(topicId) ?? {
        metadata: getTopicMetadata(topicId, quiz),
        questions: [],
        seenPrompts: new Set<string>(),
        packIds: new Set<string>(),
        kinds: new Set<QuizCatalogKind>(),
        hasImages: false,
      };

      current.packIds.add(quiz.id);
      current.kinds.add(quizCatalogKind(quiz));
      for (const question of quiz.questions) {
        const fingerprint = normalizePrompt(question.prompt);
        if (!fingerprint || current.seenPrompts.has(fingerprint)) continue;
        current.seenPrompts.add(fingerprint);
        current.hasImages ||= Boolean(question.image);
        current.questions.push({
          ...structuredClone(question),
          id: `${quiz.id}:${question.id}`,
          sourceQuizId: quiz.id,
        });
      }
      draft.set(topicId, current);
    }

    const pools = new Map(
      Array.from(draft.entries()).map(([id, entry]) => {
        const summary: TopicSummary = {
          id,
          ...entry.metadata,
          questionCount: entry.questions.length,
          packCount: entry.packIds.size,
          questionCountOptions: getQuestionCountOptions(entry.questions.length),
          hasImages: entry.hasImages,
          catalogKind: deriveCatalogKind(entry.kinds),
        };
        return [id, { summary, questions: entry.questions }] as const;
      })
    );
    topicPoolCache = {
      signature,
      expiresAt: Date.now() + TOPIC_POOL_CACHE_TTL_MS,
      pools,
    };
    return pools;
  })();

  pendingTopicPoolBuild = { signature, promise };
  try {
    return await promise;
  } finally {
    if (pendingTopicPoolBuild?.promise === promise) {
      pendingTopicPoolBuild = null;
    }
  }
}

export async function listTopicSummaries(): Promise<TopicSummary[]> {
  const pools = await buildTopicPools();
  return Array.from(pools.values())
    .map((pool) => structuredClone(pool.summary))
    .sort(
      (a, b) =>
        a.categoryTitle.localeCompare(b.categoryTitle) || a.title.localeCompare(b.title)
    );
}

export async function getTopicPreview(topicId: string): Promise<TopicPreview | null> {
  const pool = (await buildTopicPools()).get(topicId);
  if (!pool) return null;
  const sample = pool.questions.find((question) => question.image) ?? pool.questions[0];
  return {
    ...structuredClone(pool.summary),
    sampleQuestionPrompt: sample?.prompt,
    sampleQuestionImage: sample?.image ?? null,
  };
}

function shuffled<T>(values: T[], random: () => number) {
  const output = [...values];
  for (let index = output.length - 1; index > 0; index -= 1) {
    const swapIndex = Math.floor(random() * (index + 1));
    [output[index], output[swapIndex]] = [output[swapIndex], output[index]];
  }
  return output;
}

export async function createQuizFromTopic(
  topicId: string,
  questionCount: number,
  random: () => number = Math.random
): Promise<QuizV2 | null> {
  const pool = (await buildTopicPools()).get(topicId);
  if (!pool || !isAllowedQuestionCount(questionCount, pool.questions.length)) return null;

  const questions = shuffled(pool.questions, random)
    .slice(0, questionCount)
    .map((question) => ({
      id: question.id,
      prompt: question.prompt,
      options: question.options,
      correctOptionId: question.correctOptionId,
      image: question.image,
    }));

  return {
    id: `topic:${topicId}`,
    title: pool.summary.title,
    topic: {
      id: topicId,
      title: pool.summary.title,
      categoryId: pool.summary.categoryId,
    },
    source: { provider: "topic-pool", url: `topic:${topicId}` },
    version: 2,
    questions,
  };
}
