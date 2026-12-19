/**
 * Client-side API wrapper communicating strictly with our Express server (/api/*).
 * Never imports @google/genai or reads GEMINI_API_KEY in browser code.
 */

import type {
  AiTeacherReport,
  AnswerKeyEntry,
  CleanedDoubtResult,
  ConfidenceRating,
  PublicQuestion,
  SemanticDoubtCluster,
} from '../types/classpulse';

export class ApiRequestError extends Error {
  readonly status: number;
  readonly code?: string;
  readonly retryable?: boolean;
  readonly quotaExhausted?: boolean;
  readonly retryAfterSeconds?: number;

  constructor(params: {
    message: string;
    status: number;
    code?: string;
    retryable?: boolean;
    quotaExhausted?: boolean;
    retryAfterSeconds?: number;
  }) {
    super(params.message);
    this.name = 'ApiRequestError';
    this.status = params.status;
    this.code = params.code;
    this.retryable = params.retryable;
    this.quotaExhausted = params.quotaExhausted;
    this.retryAfterSeconds = params.retryAfterSeconds;
  }
}

async function parseJsonOrThrow<T>(response: Response): Promise<T> {
  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    const isGateway = response.status === 502 || response.status === 503 || response.status === 504;
    throw new ApiRequestError({
      message: isGateway
        ? `Server temporarily unavailable (${response.status}). Please retry in a moment.`
        : `Request failed (${response.status}). Please try again.`,
      status: response.status,
      retryable: isGateway,
    });
  }
  if (!response.ok) {
    const body = typeof payload === 'object' && payload !== null ? (payload as Record<string, unknown>) : {};
    const errMsg = typeof body.error === 'string' ? body.error : `Request failed (${response.status}).`;
    throw new ApiRequestError({
      message: errMsg,
      status: response.status,
      code: typeof body.code === 'string' ? body.code : undefined,
      retryable: typeof body.retryable === 'boolean' ? body.retryable : undefined,
      quotaExhausted: typeof body.quotaExhausted === 'boolean' ? body.quotaExhausted : undefined,
      retryAfterSeconds: typeof body.retryAfterSeconds === 'number' ? body.retryAfterSeconds : undefined,
    });
  }
  return payload as T;
}

function authHeaders(teacherToken: string): Record<string, string> {
  return {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${teacherToken}`,
  };
}

export async function loginTeacher(passcode: string): Promise<{
  token: string;
  expiresAt: number;
  usingCustomPasscode: boolean;
  demoNotice: string;
}> {
  const res = await fetch('/api/teacher/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ passcode }),
  });
  return parseJsonOrThrow(res);
}

export async function sealAnswerKeysApi(
  teacherToken: string,
  keys: AnswerKeyEntry[]
): Promise<{ encryptedAnswerKey: string }> {
  const res = await fetch('/api/quiz/seal-keys', {
    method: 'POST',
    headers: authHeaders(teacherToken),
    body: JSON.stringify({ keys }),
  });
  return parseJsonOrThrow(res);
}

export async function revealAnswerKeysApi(
  teacherToken: string,
  encryptedAnswerKey: string,
  sessionId?: string
): Promise<{ keys: AnswerKeyEntry[] }> {
  const res = await fetch('/api/quiz/reveal-keys', {
    method: 'POST',
    headers: authHeaders(teacherToken),
    body: JSON.stringify({ encryptedAnswerKey, sessionId }),
  });
  return parseJsonOrThrow(res);
}

export async function generateQuizApi(
  teacherToken: string,
  params: {
    subject: string;
    topic: string;
    questionCount?: number;
    learningMaterial?: string;
    isFollowUp?: boolean;
    previousConcepts?: string[];
    forceRegenerate?: boolean;
  }
): Promise<{
  publicQuestions: PublicQuestion[];
  answerKeys: AnswerKeyEntry[];
  encryptedAnswerKey: string;
  cacheHit?: boolean;
  deduped?: boolean;
}> {
  const res = await fetch('/api/ai/generate-quiz', {
    method: 'POST',
    headers: authHeaders(teacherToken),
    body: JSON.stringify(params),
  });
  return parseJsonOrThrow(res);
}

export async function getPublicConfigApi(): Promise<{ publicAppUrl: string | null }> {
  const res = await fetch('/api/config/public');
  return parseJsonOrThrow(res);
}

export async function startQuizAttemptApi(params: {
  sessionId: string;
  attemptToken: string;
  isDemoRetake?: boolean;
}): Promise<{
  attemptId: string | null;
  status: 'in_progress' | 'completed';
  alreadyCompleted: boolean;
}> {
  const res = await fetch('/api/quiz/attempt/start', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });
  return parseJsonOrThrow(res);
}

export async function checkAnswerApi(params: {
  encryptedAnswerKey?: string;
  sessionId?: string;
  questionId?: string;
  questionIndex: number;
  selectedIndex: number;
  attemptToken?: string;
  isDemoRetake?: boolean;
}): Promise<{
  isCorrect: boolean;
  correctAnswerIndex: number;
  explanation: string;
  questionId?: string;
  questionIndex?: number;
  attemptId?: string;
  answeredCount?: number;
}> {
  const res = await fetch('/api/quiz/check-answer', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });
  return parseJsonOrThrow(res);
}

export async function fetchJoinCodesApi(
  teacherToken: string
): Promise<{ codes: Record<string, string> }> {
  const res = await fetch('/api/sessions/join-codes', {
    headers: { Authorization: `Bearer ${teacherToken}` },
  });
  return parseJsonOrThrow(res);
}

export async function ensureJoinCodeApi(
  teacherToken: string,
  sessionId: string
): Promise<{ sessionId: string; joinCode: string }> {
  const res = await fetch('/api/sessions/join-code', {
    method: 'POST',
    headers: authHeaders(teacherToken),
    body: JSON.stringify({ sessionId }),
  });
  return parseJsonOrThrow(res);
}

export async function joinSessionByCodeApi(code: string): Promise<{
  sessionId: string;
  subject: string;
  topic: string;
  status: string;
}> {
  const res = await fetch('/api/sessions/join-by-code', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ code }),
  });
  return parseJsonOrThrow(res);
}

export async function fetchDemoSeedKeysApi(teacherToken: string): Promise<{
  class1: { keys: AnswerKeyEntry[]; encryptedAnswerKey: string };
  class2: { keys: AnswerKeyEntry[]; encryptedAnswerKey: string };
}> {
  const res = await fetch('/api/demo/seed-keys', {
    method: 'POST',
    headers: authHeaders(teacherToken),
  });
  return parseJsonOrThrow(res);
}

export async function resetDemoDataApi(teacherToken: string): Promise<{
  deletedCounts: Record<string, number>;
  totalDeleted: number;
}> {
  const res = await fetch('/api/demo/reset', {
    method: 'POST',
    headers: authHeaders(teacherToken),
  });
  return parseJsonOrThrow(res);
}

export async function gradeQuizApi(params: {
  encryptedAnswerKey?: string;
  sessionId?: string;
  answers: number[];
  confidenceRatings?: ConfidenceRating[];
  attemptToken?: string;
  isDemoRetake?: boolean;
}): Promise<{
  score: number;
  correctFlags: boolean[];
  explanations: { correctAnswerIndex: number; explanation: string }[];
  saved?: boolean;
  alreadySubmitted?: boolean;
  responseId?: string;
}> {
  const res = await fetch('/api/quiz/grade', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });
  return parseJsonOrThrow(res);
}

export async function cleanDoubtApi(params: {
  rawDoubt: string;
  topic: string;
}): Promise<CleanedDoubtResult> {
  const res = await fetch('/api/ai/clean-doubt', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });
  return parseJsonOrThrow(res);
}

export async function cleanDoubtBatchApi(params: {
  topic: string;
  rawDoubts: string[];
}): Promise<{ results: CleanedDoubtResult[] }> {
  const res = await fetch('/api/ai/clean-doubts-batch', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });
  return parseJsonOrThrow(res);
}

export async function groupDoubtsApi(
  teacherToken: string,
  params: {
    topic: string;
    forceRefresh?: boolean;
    doubts: {
      englishVersion: string;
      language?: string;
      concept?: string;
    }[];
  }
): Promise<{
  clusters: SemanticDoubtCluster[];
  suppressedClusterCount: number;
  suppressedDoubtCount: number;
  totalDoubtsAnalyzed: number;
  generatedAt: string;
  cacheHit?: boolean;
  deduped?: boolean;
}> {
  const res = await fetch('/api/ai/group-doubts', {
    method: 'POST',
    headers: authHeaders(teacherToken),
    body: JSON.stringify(params),
  });
  return parseJsonOrThrow(res);
}

export async function analyzeSessionApi(
  teacherToken: string,
  params: {
    topic: string;
    subject?: string;
    forceRefresh?: boolean;
    stats: {
      questionCount?: number;
      participantCount: number;
      averageScore: number;
      averageScorePercent: number;
      scoreDistribution: { label: string; count: number }[];
      questionStats: {
        label: string;
        conceptTag: string;
        difficulty: string;
        accuracyPercent: number;
        correctCount: number;
        totalCount: number;
      }[];
      hardestQuestionLabel?: string | null;
      totalDoubts: number;
      suppressedClustersCount: number;
      suppressedDoubtsCount: number;
    };
    doubts: {
      englishVersion: string;
      language: string;
      topicTag: string;
      upvoteCount: number;
    }[];
    groupedDoubts?: SemanticDoubtCluster[];
  }
): Promise<{ report: AiTeacherReport; generatedAt: string; cacheHit?: boolean; deduped?: boolean }> {
  const res = await fetch('/api/ai/analyze-session', {
    method: 'POST',
    headers: authHeaders(teacherToken),
    body: JSON.stringify(params),
  });
  return parseJsonOrThrow(res);
}

export async function compareSessionsApi(
  teacherToken: string,
  params: {
    topic: string;
    forceRefresh?: boolean;
    parentStats: {
      participantCount: number;
      averageScorePercent: number;
      questionStats: { label: string; conceptTag: string; accuracyPercent: number }[];
    };
    followUpStats: {
      participantCount: number;
      averageScorePercent: number;
      questionStats: { label: string; conceptTag: string; accuracyPercent: number }[];
    };
  }
): Promise<{ verdict: string; summary: string; generatedAt: string; cacheHit?: boolean; deduped?: boolean }> {
  const res = await fetch('/api/ai/compare-sessions', {
    method: 'POST',
    headers: authHeaders(teacherToken),
    body: JSON.stringify(params),
  });
  return parseJsonOrThrow(res);
}
