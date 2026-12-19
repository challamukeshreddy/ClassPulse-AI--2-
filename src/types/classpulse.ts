/**
 * Shared TypeScript interfaces for ClassPulse AI.
 *
 * Notice the strict separation between PublicQuestion (safe to store in Firestore
 * and send to students before submission) and FullQuestion (contains answer key
 * & explanation, encrypted inside sessions.encryptedAnswerKey).
 */

export type SessionStatus = 'draft' | 'active' | 'completed';

export type QuestionDifficulty = 'easy' | 'medium' | 'hard';

export type ConfidenceRating =
  | 'not_confident'
  | 'somewhat_confident'
  | 'very_confident'
  | 'skipped';

export interface PublicQuestion {
  id: string;
  question: string;
  options: string[];
  conceptTag: string;
  difficulty: QuestionDifficulty;
}

export interface AnswerKeyEntry {
  id: string;
  correctAnswerIndex: number;
  explanation: string;
}

export interface FullQuestion extends PublicQuestion {
  correctAnswerIndex: number;
  explanation: string;
}

export interface SessionDoc {
  id: string;
  subject: string;
  topic: string;
  learningMaterial?: string;
  status: SessionStatus;
  createdAt: string;
  updatedAt: string;
  questionSet: PublicQuestion[];
  encryptedAnswerKey: string;
  questionCount: number;
  parentSessionId?: string | null;
  isDemo: boolean;
}

export interface QuizResponseDoc {
  id: string;
  sessionId: string;
  answers: number[];
  correctFlags: boolean[];
  score: number;
  confidenceRatings: ConfidenceRating[];
  submittedAt: string;
  anonymousSessionTokenHash: string;
  isDemo: boolean;
}

export interface DoubtDoc {
  id: string;
  sessionId: string;
  cleanedDoubt: string;
  englishVersion: string;
  language: string;
  redactedSomething: boolean;
  unsure: boolean;
  topicTag: string;
  clusterId: string;
  upvoteCount: number;
  createdAt: string;
  isDemo: boolean;
}

export interface DoubtCluster {
  clusterId: string;
  topicTag: string;
  count: number;
  totalUpvotes: number;
  sampleDoubts: DoubtDoc[];
  languages: string[];
  suppressed: boolean;
}

export interface ScoreBucket {
  label: string;
  score: number;
  count: number;
}

export interface QuestionStat {
  questionIndex: number;
  questionId: string;
  label: string;
  conceptTag: string;
  difficulty: QuestionDifficulty;
  correctCount: number;
  totalCount: number;
  accuracyPercent: number;
  confidenceBreakdown: {
    not_confident: number;
    somewhat_confident: number;
    very_confident: number;
    skipped: number;
  };
}

export interface SessionStats {
  participantCount: number;
  averageScore: number;
  averageScorePercent: number;
  scoreDistribution: ScoreBucket[];
  questionStats: QuestionStat[];
  hardestQuestion: QuestionStat | null;
  totalDoubts: number;
  redactedDoubtCount: number;
  unsureDoubtCount: number;
  languageCounts: Record<string, number>;
  visibleClusters: DoubtCluster[];
  suppressedClustersCount: number;
  suppressedDoubtsCount: number;
}

export interface AiReportTopic {
  topic: string;
  studentCount: number;
  sampleDoubts: string[];
  misconception: string;
}

export interface AiRevisionStep {
  duration: string;
  activity: string;
  objective: string;
}

export interface AiTeacherReport {
  topTopics: AiReportTopic[];
  weakConcepts: string[];
  revisionPlan: AiRevisionStep[];
  twoMinuteBrief: string;
  nextClassSuggestion: string;
}

export interface ReportDoc {
  id: string;
  sessionId: string;
  generatedReport: AiTeacherReport;
  statsSnapshot: {
    participantCount: number;
    averageScore: number;
    averageScorePercent: number;
    totalDoubts: number;
  };
  generatedAt: string;
  isDemo: boolean;
}

export interface ComparisonDoc {
  id: string;
  parentSessionId: string;
  followUpSessionId: string;
  verdict: string;
  summary: string;
  parentResponseCount: number;
  followUpResponseCount: number;
  generatedAt: string;
}

export interface CleanedDoubtResult {
  cleanedDoubt: string;
  englishVersion: string;
  language: string;
  redactedSomething: boolean;
  unsure: boolean;
  topicTag: string;
}

export interface ComparisonChartPoint {
  label: string;
  questionIndex: number;
  class1Accuracy: number;
  class2Accuracy: number;
  deltaPercent: number;
  class1Concept: string;
  class2Concept: string;
}
