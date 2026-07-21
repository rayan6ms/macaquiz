export type QuizSource = {
  provider: string;
  url?: string;
};

export type QuizOption = {
  id: string;
  text: string;
};

export type QuizQuestion = {
  id: string;
  prompt: string;
  options: QuizOption[];
  correctOptionId: string | null;
  image?: string | null;
};

export type QuizTopicRef = {
  id: string;
  title?: string;
  categoryId?: string;
};

export type QuizV2 = {
  id: string;
  title: string;
  /** Explicit classification for newly-authored content. Legacy packs are classified by the topic registry. */
  topic?: QuizTopicRef;
  source?: QuizSource;
  version: 2;
  questions: QuizQuestion[];
};

export type TopicCatalogKind = QuizCatalogKind | "mixed";

export type TopicSummary = {
  id: string;
  title: string;
  categoryId: string;
  categoryTitle: string;
  description: string;
  questionCount: number;
  packCount: number;
  questionCountOptions: number[];
  hasImages: boolean;
  catalogKind: TopicCatalogKind;
};

export type TopicPreview = TopicSummary & {
  sampleQuestionPrompt?: string;
  sampleQuestionImage?: string | null;
};

export type QuizCatalogKind = "system" | "community";

export type QuizCatalogState = "draft" | "in_review" | "published" | "archived";

export type QuizUsageSummary = {
  startsWindow: number;
  startsAllTime: number;
  completionRateWindow: number;
  averageCorrectRateWindow: number;
  lastStartedAt: string | null;
};

export type QuizSummary = {
  id: string;
  title: string;
  questionCount: number;
  hasImages: boolean;
  group?: string;
  catalogKind?: QuizCatalogKind;
  lifecycleState?: QuizCatalogState;
  authoredBy?: string | null;
  updatedAt?: string | null;
  usage?: QuizUsageSummary;
};

export type QuizPreview = {
  id: string;
  title: string;
  questionCount: number;
  hasImages: boolean;
  group?: string;
  catalogKind?: QuizCatalogKind;
  lifecycleState?: QuizCatalogState;
  authoredBy?: string | null;
  usage?: QuizUsageSummary;
  firstQuestionPrompt?: string;
  firstQuestionImage?: string | null;
};
