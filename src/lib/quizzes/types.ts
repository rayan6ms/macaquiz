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

export type QuizV2 = {
  id: string;
  title: string;
  source?: QuizSource;
  version: 2;
  questions: QuizQuestion[];
};

export type QuizSummary = {
  id: string;
  title: string;
  questionCount: number;
  hasImages: boolean;
  group?: string;
};

export type QuizPreview = {
  id: string;
  title: string;
  questionCount: number;
  hasImages: boolean;
  group?: string;
  firstQuestionPrompt?: string;
  firstQuestionImage?: string | null;
};
