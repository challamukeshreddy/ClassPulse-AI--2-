import crypto from 'node:crypto';
import { doc, getDoc, runTransaction } from 'firebase/firestore';
import { getServerFirestore } from './firestore.ts';
import type { ConfidenceRating, PublicQuestion } from '../src/types/classpulse.ts';

/**
 * Server-side multi-student quiz attempt & response persistence.
 *
 * Guarantees:
 * - Every student attempt is uniquely keyed by `${sessionId}_${sha256(attemptToken)}`.
 * - Concurrent writes from 2..80+ students touch completely independent documents.
 * - Retries / double-clicks are idempotent (completed responses are immutable).
 * - Zero PII stored; zero Gemini calls performed during answer checking or grading.
 */

export interface ServerSessionRecord {
  id: string;
  subject: string;
  topic: string;
  status: 'draft' | 'active' | 'completed';
  doubtDeadline?: string | null;
  questionSet: PublicQuestion[];
  encryptedAnswerKey: string;
  questionCount: number;
  isDemo: boolean;
}

export class SessionStateError extends Error {
  readonly statusCode: number;
  readonly code: string;

  constructor(statusCode: number, code: string, message: string) {
    super(message);
    this.name = 'SessionStateError';
    this.statusCode = statusCode;
    this.code = code;
  }
}

export function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value, 'utf8').digest('hex');
}

export function buildAttemptDocId(sessionId: string, tokenHash: string): string {
  return `${sessionId}_${tokenHash}`;
}

export function roundTimestampToTenMinutes(nowMs: number = Date.now()): string {
  const tenMin = 10 * 60 * 1000;
  return new Date(Math.floor(nowMs / tenMin) * tenMin).toISOString();
}

export function isValidAttemptToken(token?: string | null): token is string {
  return typeof token === 'string' && /^[a-f0-9]{64}$/.test(token.trim());
}

/**
 * Loads a session from Firestore and validates that students may answer it.
 * - 404: session does not exist
 * - 409: session is still a draft
 * - 410: non-demo session is completed or past its deadline
 * Demo sessions remain playable for practice/retakes.
 */
export async function loadAndValidateSession(sessionId: string): Promise<ServerSessionRecord> {
  const db = getServerFirestore();
  const snap = await getDoc(doc(db, 'sessions', sessionId));
  if (!snap.exists()) {
    throw new SessionStateError(
      404,
      'session_not_found',
      'This classroom session was not found. Please check the QR code or session link.'
    );
  }
  const data = snap.data() as Record<string, unknown>;
  const status = data.status === 'draft' || data.status === 'completed' ? data.status : 'active';
  const isDemo = Boolean(data.isDemo);
  const doubtDeadline = typeof data.doubtDeadline === 'string' ? data.doubtDeadline : null;

  if (status === 'draft') {
    throw new SessionStateError(
      409,
      'session_not_started',
      'This quiz session has not started yet. Ask your teacher to go live first.'
    );
  }

  if (!isDemo && status === 'completed') {
    throw new SessionStateError(
      410,
      'session_closed',
      'This quiz session has already closed and is no longer accepting answers.'
    );
  }

  if (!isDemo && doubtDeadline) {
    const deadlineMs = Date.parse(doubtDeadline);
    if (Number.isFinite(deadlineMs) && Date.now() > deadlineMs) {
      throw new SessionStateError(
        410,
        'session_expired',
        'This quiz session has expired and is no longer accepting answers.'
      );
    }
  }

  const questionSet = Array.isArray(data.questionSet) ? (data.questionSet as PublicQuestion[]) : [];
  const encryptedAnswerKey = typeof data.encryptedAnswerKey === 'string' ? data.encryptedAnswerKey : '';
  if (!encryptedAnswerKey) {
    throw new SessionStateError(
      500,
      'missing_answer_key',
      'This session is missing its verification key. Please ask your teacher to recreate it.'
    );
  }

  return {
    id: snap.id,
    subject: typeof data.subject === 'string' ? data.subject : '',
    topic: typeof data.topic === 'string' ? data.topic : '',
    status,
    doubtDeadline,
    questionSet,
    encryptedAnswerKey,
    questionCount: questionSet.length || (typeof data.questionCount === 'number' ? data.questionCount : 5),
    isDemo,
  };
}

/**
 * Idempotently creates an in-progress attempt doc when a student starts the quiz.
 */
export async function startOrResumeAttempt(params: {
  sessionId: string;
  attemptToken: string;
  questionCount: number;
  isDemo: boolean;
}): Promise<{ attemptId: string; status: 'in_progress' | 'completed'; alreadyCompleted: boolean }> {
  const db = getServerFirestore();
  const tokenHash = sha256Hex(params.attemptToken.trim());
  const attemptId = buildAttemptDocId(params.sessionId, tokenHash);
  const attemptRef = doc(db, 'attempts', attemptId);
  const responseRef = doc(db, 'responses', attemptId);
  const nowIso = new Date().toISOString();

  return runTransaction(db, async (tx) => {
    const [attemptSnap, responseSnap] = await Promise.all([
      tx.get(attemptRef),
      tx.get(responseRef),
    ]);

    if (responseSnap.exists()) {
      return { attemptId, status: 'completed' as const, alreadyCompleted: true };
    }

    if (attemptSnap.exists()) {
      const existing = attemptSnap.data() as { status?: string };
      if (existing.status === 'completed') {
        return { attemptId, status: 'completed' as const, alreadyCompleted: true };
      }
      tx.update(attemptRef, { lastActiveAt: nowIso });
      return { attemptId, status: 'in_progress' as const, alreadyCompleted: false };
    }

    const qCount = Math.max(1, Math.min(10, params.questionCount));
    tx.set(attemptRef, {
      sessionId: params.sessionId,
      attemptTokenHash: tokenHash,
      status: 'in_progress',
      questionCount: qCount,
      answeredCount: 0,
      answers: new Array<number>(qCount).fill(-1),
      correctFlags: new Array<boolean>(qCount).fill(false),
      score: 0,
      startedAt: nowIso,
      lastActiveAt: nowIso,
      isDemo: params.isDemo,
    });

    return { attemptId, status: 'in_progress' as const, alreadyCompleted: false };
  });
}

/**
 * Atomically records a single verified answer on the student's own attempt doc.
 * Never modifies any other student's document and never overwrites a completed attempt.
 */
export async function recordAttemptAnswerProgress(params: {
  sessionId: string;
  attemptToken: string;
  questionCount: number;
  questionIndex: number;
  selectedIndex: number;
  isCorrect: boolean;
  isDemo: boolean;
}): Promise<{ attemptId: string; answeredCount: number; alreadyCompleted: boolean }> {
  const db = getServerFirestore();
  const tokenHash = sha256Hex(params.attemptToken.trim());
  const attemptId = buildAttemptDocId(params.sessionId, tokenHash);
  const attemptRef = doc(db, 'attempts', attemptId);
  const responseRef = doc(db, 'responses', attemptId);
  const nowIso = new Date().toISOString();
  const qCount = Math.max(1, Math.min(10, params.questionCount));

  return runTransaction(db, async (tx) => {
    const [attemptSnap, responseSnap] = await Promise.all([
      tx.get(attemptRef),
      tx.get(responseRef),
    ]);

    if (responseSnap.exists()) {
      return { attemptId, answeredCount: qCount, alreadyCompleted: true };
    }

    const existing = attemptSnap.exists() ? (attemptSnap.data() as Record<string, unknown>) : null;
    if (existing?.status === 'completed') {
      return { attemptId, answeredCount: qCount, alreadyCompleted: true };
    }

    const answers = Array.isArray(existing?.answers) && existing.answers.length === qCount
      ? existing.answers.map((v) => (typeof v === 'number' ? Math.trunc(v) : -1))
      : new Array<number>(qCount).fill(-1);
    const correctFlags = Array.isArray(existing?.correctFlags) && existing.correctFlags.length === qCount
      ? existing.correctFlags.map(Boolean)
      : new Array<boolean>(qCount).fill(false);

    if (params.questionIndex >= 0 && params.questionIndex < qCount) {
      // Preserve first locked answer for idempotency on retry/double-click
      if (answers[params.questionIndex] === -1) {
        answers[params.questionIndex] = Math.max(0, Math.min(3, Math.trunc(params.selectedIndex)));
        correctFlags[params.questionIndex] = Boolean(params.isCorrect);
      }
    }

    const answeredCount = answers.filter((v) => v >= 0).length;
    const score = answers.reduce((sum, val, idx) => sum + (val >= 0 && correctFlags[idx] ? 1 : 0), 0);

    if (existing) {
      tx.update(attemptRef, {
        answers,
        correctFlags,
        answeredCount,
        score,
        lastActiveAt: nowIso,
      });
    } else {
      tx.set(attemptRef, {
        sessionId: params.sessionId,
        attemptTokenHash: tokenHash,
        status: 'in_progress',
        questionCount: qCount,
        answeredCount,
        answers,
        correctFlags,
        score,
        startedAt: nowIso,
        lastActiveAt: nowIso,
        isDemo: params.isDemo,
      });
    }

    return { attemptId, answeredCount, alreadyCompleted: false };
  });
}

/**
 * Atomically and idempotently persists a student's completed quiz response and
 * transitions their attempt document to 'completed'.
 */
export async function saveFinalResponseIdempotent(params: {
  sessionId: string;
  attemptToken: string;
  answers: number[];
  correctFlags: boolean[];
  score: number;
  confidenceRatings?: ConfidenceRating[];
  isDemo: boolean;
}): Promise<{ responseId: string; saved: boolean; alreadySubmitted: boolean }> {
  const db = getServerFirestore();
  const tokenHash = sha256Hex(params.attemptToken.trim());
  const docId = buildAttemptDocId(params.sessionId, tokenHash);
  const responseRef = doc(db, 'responses', docId);
  const attemptRef = doc(db, 'attempts', docId);
  const qCount = Math.max(1, Math.min(10, params.answers.length));
  const cleanAnswers = params.answers.map((v) => Math.max(0, Math.min(3, Math.trunc(v))));
  const cleanFlags = params.correctFlags.map(Boolean);
  const cleanScore = Math.max(0, Math.min(qCount, Math.trunc(params.score)));
  const cleanConfidence: ConfidenceRating[] =
    params.confidenceRatings && params.confidenceRatings.length === qCount
      ? params.confidenceRatings
      : new Array<ConfidenceRating>(qCount).fill('skipped');
  const nowIso = new Date().toISOString();

  return runTransaction(db, async (tx) => {
    const [responseSnap, attemptSnap] = await Promise.all([
      tx.get(responseRef),
      tx.get(attemptRef),
    ]);

    if (responseSnap.exists()) {
      // Idempotent retry: never overwrite or duplicate an immutable response
      if (attemptSnap.exists() && attemptSnap.data()?.status !== 'completed') {
        tx.update(attemptRef, { status: 'completed', lastActiveAt: nowIso });
      }
      return { responseId: docId, saved: false, alreadySubmitted: true };
    }

    tx.set(responseRef, {
      sessionId: params.sessionId,
      answers: cleanAnswers,
      correctFlags: cleanFlags,
      score: cleanScore,
      confidenceRatings: cleanConfidence,
      submittedAt: roundTimestampToTenMinutes(),
      anonymousSessionTokenHash: tokenHash,
      isDemo: params.isDemo,
    });

    if (attemptSnap.exists()) {
      tx.update(attemptRef, {
        status: 'completed',
        answeredCount: qCount,
        answers: cleanAnswers,
        correctFlags: cleanFlags,
        score: cleanScore,
        lastActiveAt: nowIso,
      });
    } else {
      tx.set(attemptRef, {
        sessionId: params.sessionId,
        attemptTokenHash: tokenHash,
        status: 'completed',
        questionCount: qCount,
        answeredCount: qCount,
        answers: cleanAnswers,
        correctFlags: cleanFlags,
        score: cleanScore,
        startedAt: nowIso,
        lastActiveAt: nowIso,
        isDemo: params.isDemo,
      });
    }

    return { responseId: docId, saved: true, alreadySubmitted: false };
  });
}
