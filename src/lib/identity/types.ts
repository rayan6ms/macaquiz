export type PlayerKind = "guest" | "authenticated";

export type PlayerProfile = {
  displayName: string;
  avatar: string;
  language: string;
};

export type PlayerStats = {
  gamesPlayed: number;
  totalScore: number;
  averageScore: number;
  totalCorrectAnswers: number;
  totalAnswered: number;
  correctAnswerRate: number;
  highestScore: number;
  wins: number;
  currentWinStreak: number;
  bestWinStreak: number;
  lastPlayedAt: number | null;
};

export type PlayerIdentity = {
  playerId: string;
  userId: string | null;
  kind: PlayerKind;
  profile: PlayerProfile;
  stats: PlayerStats;
  createdAt: number;
  updatedAt: number;
};

export type UserAccount = {
  id: string;
  email: string;
  passwordSalt: string;
  passwordHash: string;
  playerId: string;
  createdAt: number;
  updatedAt: number;
  lastLoginAt: number | null;
};

export type IdentitySession = {
  id: string;
  userId: string;
  playerId: string;
  createdAt: number;
  expiresAt: number;
};

export type MatchSummary = {
  id: string;
  playerId: string;
  userId: string | null;
  roomCode: string;
  quizId: string | null;
  quizTitle: string | null;
  completedAt: number;
  rank: number;
  totalPlayers: number;
  score: number;
  questionCount: number;
  answeredCount: number;
  correctCount: number;
  accuracy: number;
  winner: boolean;
};

export type CompletedMatchInput = {
  id: string;
  playerId: string;
  roomCode: string;
  quizId: string | null;
  quizTitle: string | null;
  completedAt: number;
  rank: number;
  totalPlayers: number;
  score: number;
  questionCount: number;
  answeredCount: number;
  correctCount: number;
  accuracy: number;
  winner: boolean;
};
