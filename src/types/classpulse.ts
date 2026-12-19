/**
 * Shared TypeScript interfaces for ClassPulse AI.
 *
 * Strict privacy separation:
 * - PublicQuestion omits correctAnswerIndex & explanation (encrypted inside sessions.encryptedAnswerKey).
 * - Optional student quiz nicknames stay strictly in ephemeral React state and are NEVER persisted.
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
  doubtDeadline?: string;
  doubtDurationHours?: number;
  questionSet: PublicQuestion[];
  encryptedAnswerKey: string;
  questionCount: number;
  parentSessionId?: string | null;
  joinCode?: string;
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

export interface QuizAttemptDoc {
  id: string;
  sessionId: string;
  attemptTokenHash: string;
  status: 'in_progress' | 'completed';
  questionCount: number;
  answeredCount: number;
  answers: number[];
  correctFlags: boolean[];
  score: number;
  startedAt: string;
  lastActiveAt: string;
  isDemo: boolean;
}

export interface ParticipationSummary {
  totalJoined: number;
  inProgressCount: number;
  activeNowCount: number;
  completedCount: number;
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
  concept?: string;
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

/** Semantic Gemini-grouped doubt cluster stored in Firestore doubtClusters */
export interface SemanticDoubtCluster {
  topic: string;
  doubtCount: number;
  representativeDoubts: string[];
  misconception: string;
  confusionReason: string;
  suppressed?: boolean;
}

export interface DoubtClustersDoc {
  id: string;
  sessionId: string;
  clusters: SemanticDoubtCluster[];
  suppressedClusterCount: number;
  suppressedDoubtCount: number;
  totalDoubtsAnalyzed: number;
  generatedAt: string;
  isDemo: boolean;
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
  questionCount: number;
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
  allClusters: DoubtCluster[];
  visibleClusters: DoubtCluster[];
  suppressedClustersCount: number;
  suppressedDoubtsCount: number;
}

export interface AiConfusingTopic {
  topic: string;
  doubtCount: number;
  sampleDoubts: string[];
  misconception: string;
  suggestion: string;
}

export interface AiWeakQuizConcept {
  concept: string;
  correctPercentage: number;
  explanation: string;
}

export interface AiRevisionStep {
  duration: string;
  topic: string;
  teachingActivity: string;
}

export interface AiTeacherReport {
  twoMinuteBrief: string;
  topConfusingTopics: AiConfusingTopic[];
  weakQuizConcepts: AiWeakQuizConcept[];
  overallClassUnderstanding: string;
  revisionPlan: AiRevisionStep[];
  nextClassSuggestion: string;
}

export interface ReportDoc {
  id: string;
  sessionId: string;
  generatedReport: AiTeacherReport;
  statsSnapshot: {
    questionCount: number;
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
  concept: string;
  topicTag: string;
  redactedSomething: boolean;
  unsure: boolean;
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
