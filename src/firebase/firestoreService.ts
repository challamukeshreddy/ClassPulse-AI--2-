import {
  collection,
  doc,
  getDoc,
  getDocs,
  increment,
  limit,
  onSnapshot,
  query,
  runTransaction,
  setDoc,
  updateDoc,
  where,
  type Unsubscribe,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from './config';
import {
  computeDoubtDeadline,
  DEFAULT_DOUBT_DURATION_HOURS,
  roundTimestampToTenMinutes,
  slugifyClusterId,
} from '../utils/analytics';
import { sha256Hex } from '../utils/tokens';
import type {
  AiTeacherReport,
  CleanedDoubtResult,
  ComparisonDoc,
  ConfidenceRating,
  DoubtClustersDoc,
  DoubtDoc,
  PublicQuestion,
  QuizAttemptDoc,
  QuizResponseDoc,
  ReportDoc,
  SemanticDoubtCluster,
  SessionDoc,
  SessionStatus,
} from '../types/classpulse';

function makeDocId(prefix: string): string {
  const bytes = new Uint8Array(6);
  crypto.getRandomValues(bytes);
  const rand = Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
  return `${prefix}-${rand}`;
}

export async function createSessionDoc(params: {
  id?: string;
  subject: string;
  topic: string;
  learningMaterial?: string;
  doubtDurationHours?: number;
  status: SessionStatus;
  questionSet: PublicQuestion[];
  encryptedAnswerKey: string;
  parentSessionId?: string | null;
  isDemo?: boolean;
}): Promise<SessionDoc> {
  const id = params.id || makeDocId('cls');
  const now = roundTimestampToTenMinutes();
  const durationHours = Math.max(
    1,
    Math.min(168, Math.round(params.doubtDurationHours ?? DEFAULT_DOUBT_DURATION_HOURS))
  );
  const doubtDeadline = computeDoubtDeadline(durationHours, Date.now());
  const docData: Omit<SessionDoc, 'id'> = {
    subject: params.subject.trim().slice(0, 120),
    topic: params.topic.trim().slice(0, 160),
    learningMaterial: (params.learningMaterial || '').trim().slice(0, 5000),
    status: params.status,
    createdAt: now,
    updatedAt: now,
    doubtDurationHours: durationHours,
    doubtDeadline,
    questionSet: params.questionSet,
    encryptedAnswerKey: params.encryptedAnswerKey,
    questionCount: params.questionSet.length,
    parentSessionId: params.parentSessionId ?? null,
    isDemo: Boolean(params.isDemo),
  };

  try {
    await setDoc(doc(db, 'sessions', id), docData);
    return { id, ...docData };
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `sessions/${id}`);
  }
}

export async function updateSessionDraftQuestions(
  sessionId: string,
  questionSet: PublicQuestion[],
  encryptedAnswerKey: string,
  activate: boolean,
  doubtDurationHours?: number
): Promise<void> {
  try {
    const deadlinePatch =
      activate && doubtDurationHours !== undefined
        ? {
            doubtDurationHours: Math.max(1, Math.min(168, Math.round(doubtDurationHours))),
            doubtDeadline: computeDoubtDeadline(doubtDurationHours, Date.now()),
          }
        : {};
    await updateDoc(doc(db, 'sessions', sessionId), {
      questionSet,
      encryptedAnswerKey,
      questionCount: questionSet.length,
      ...(activate ? { status: 'active' } : {}),
      ...deadlinePatch,
      updatedAt: roundTimestampToTenMinutes(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `sessions/${sessionId}`);
  }
}

export async function setSessionStatus(sessionId: string, status: SessionStatus): Promise<void> {
  try {
    await updateDoc(doc(db, 'sessions', sessionId), {
      status,
      updatedAt: roundTimestampToTenMinutes(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `sessions/${sessionId}`);
  }
}

export async function getSessionById(sessionId: string): Promise<SessionDoc | null> {
  try {
    const snap = await getDoc(doc(db, 'sessions', sessionId));
    if (!snap.exists()) return null;
    return { id: snap.id, ...(snap.data() as Omit<SessionDoc, 'id'>) };
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, `sessions/${sessionId}`);
  }
}

export function subscribeSessions(
  onData: (sessions: SessionDoc[]) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  const q = query(
    collection(db, 'sessions'),
    where('status', 'in', ['draft', 'active', 'completed']),
    limit(50)
  );
  return onSnapshot(
    q,
    (snap) => {
      const list = snap.docs
        .map((d) => ({ id: d.id, ...(d.data() as Omit<SessionDoc, 'id'>) }))
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
      onData(list);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, 'sessions');
      } catch (wrapped) {
        onError?.(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
      }
    }
  );
}

export function subscribeSessionResponses(
  sessionId: string,
  onData: (responses: QuizResponseDoc[]) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  const q = query(
    collection(db, 'responses'),
    where('sessionId', '==', sessionId),
    limit(300)
  );
  return onSnapshot(
    q,
    (snap) => {
      const list = snap.docs.map((d) => ({
        id: d.id,
        ...(d.data() as Omit<QuizResponseDoc, 'id'>),
      }));
      onData(list);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, `responses?sessionId=${sessionId}`);
      } catch (wrapped) {
        onError?.(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
      }
    }
  );
}

export function subscribeSessionAttempts(
  sessionId: string,
  onData: (attempts: QuizAttemptDoc[]) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  const q = query(
    collection(db, 'attempts'),
    where('sessionId', '==', sessionId),
    limit(300)
  );
  return onSnapshot(
    q,
    (snap) => {
      const list = snap.docs.map((d) => ({
        id: d.id,
        ...(d.data() as Omit<QuizAttemptDoc, 'id'>),
      }));
      onData(list);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, `attempts?sessionId=${sessionId}`);
      } catch (wrapped) {
        onError?.(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
      }
    }
  );
}

export function subscribeSessionDoubts(
  sessionId: string,
  onData: (doubts: DoubtDoc[]) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  const q = query(
    collection(db, 'doubts'),
    where('sessionId', '==', sessionId),
    limit(300)
  );
  return onSnapshot(
    q,
    (snap) => {
      const list = snap.docs
        .map((d) => ({ id: d.id, ...(d.data() as Omit<DoubtDoc, 'id'>) }))
        .sort((a, b) => b.upvoteCount - a.upvoteCount || b.createdAt.localeCompare(a.createdAt));
      onData(list);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, `doubts?sessionId=${sessionId}`);
      } catch (wrapped) {
        onError?.(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
      }
    }
  );
}

export async function fetchSessionResponsesOnce(sessionId: string): Promise<QuizResponseDoc[]> {
  try {
    const q = query(
      collection(db, 'responses'),
      where('sessionId', '==', sessionId),
      limit(300)
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({
      id: d.id,
      ...(d.data() as Omit<QuizResponseDoc, 'id'>),
    }));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, `responses?sessionId=${sessionId}`);
  }
}

export async function submitQuizResponse(params: {
  sessionId: string;
  answers: number[];
  correctFlags: boolean[];
  score: number;
  confidenceRatings: ConfidenceRating[];
  rawSessionToken: string;
  isDemo: boolean;
}): Promise<QuizResponseDoc> {
  const tokenHash = await sha256Hex(params.rawSessionToken);
  const responseId = `${params.sessionId}_${tokenHash}`;
  const docData: Omit<QuizResponseDoc, 'id'> = {
    sessionId: params.sessionId,
    answers: params.answers.map((v) => Math.max(0, Math.min(3, Math.trunc(v)))),
    correctFlags: params.correctFlags.map(Boolean),
    score: Math.max(0, Math.min(params.answers.length || 10, Math.trunc(params.score))),
    confidenceRatings: params.confidenceRatings,
    submittedAt: roundTimestampToTenMinutes(),
    anonymousSessionTokenHash: tokenHash,
    isDemo: params.isDemo,
  };

  try {
    await setDoc(doc(db, 'responses', responseId), docData);
    return { id: responseId, ...docData };
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `responses/${responseId}`);
  }
}

export async function submitCleanedDoubt(params: {
  sessionId: string;
  cleaned: CleanedDoubtResult;
  isDemo: boolean;
  idempotencyId?: string;
}): Promise<DoubtDoc> {
  const safeCustomId =
    params.idempotencyId && /^dbt-[a-zA-Z0-9_-]{6,64}$/.test(params.idempotencyId)
      ? params.idempotencyId
      : null;
  const id = safeCustomId || makeDocId('dbt');
  const concept = (params.cleaned.concept || params.cleaned.topicTag || 'General').trim().slice(0, 80);
  const topicTag = (params.cleaned.topicTag || concept).trim().slice(0, 80) || 'General';
  const docData: Omit<DoubtDoc, 'id'> = {
    sessionId: params.sessionId,
    cleanedDoubt: params.cleaned.cleanedDoubt.trim().slice(0, 1000),
    englishVersion: params.cleaned.englishVersion.trim().slice(0, 1000),
    language: params.cleaned.language.trim().slice(0, 40) || 'English',
    redactedSomething: Boolean(params.cleaned.redactedSomething),
    unsure: Boolean(params.cleaned.unsure),
    topicTag,
    concept,
    clusterId: slugifyClusterId(concept),
    upvoteCount: 0,
    createdAt: roundTimestampToTenMinutes(),
    isDemo: params.isDemo,
  };

  try {
    await setDoc(doc(db, 'doubts', id), docData);
    return { id, ...docData };
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `doubts/${id}`);
  }
}

/**
 * Atomic upvote transaction ensuring a pseudonymous token can upvote each doubt at most once.
 */
export async function upvoteDoubtAtomic(params: {
  sessionId: string;
  doubtId: string;
  rawVoteToken: string;
  isDemo: boolean;
}): Promise<'upvoted' | 'already_voted'> {
  const voteTokenHash = await sha256Hex(params.rawVoteToken);
  const voteId = `${params.sessionId}_${params.doubtId}_${voteTokenHash}`;
  const voteRef = doc(db, 'votes', voteId);
  const doubtRef = doc(db, 'doubts', params.doubtId);

  try {
    return await runTransaction(db, async (tx) => {
      const existingVote = await tx.get(voteRef);
      if (existingVote.exists()) {
        return 'already_voted';
      }
      const doubtSnap = await tx.get(doubtRef);
      if (!doubtSnap.exists()) {
        throw new Error('This doubt is no longer available.');
      }
      tx.set(voteRef, {
        sessionId: params.sessionId,
        doubtId: params.doubtId,
        voteTokenHash,
        createdAt: roundTimestampToTenMinutes(),
        isDemo: params.isDemo,
      });
      tx.update(doubtRef, {
        upvoteCount: increment(1),
      });
      return 'upvoted';
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `votes/${voteId}`);
  }
}

export async function saveSessionReport(params: {
  sessionId: string;
  report: AiTeacherReport;
  statsSnapshot: ReportDoc['statsSnapshot'];
  generatedAt: string;
  isDemo: boolean;
}): Promise<ReportDoc> {
  const id = `rep-${params.sessionId}`;
  const docData: Omit<ReportDoc, 'id'> = {
    sessionId: params.sessionId,
    generatedReport: params.report,
    statsSnapshot: params.statsSnapshot,
    generatedAt: params.generatedAt,
    isDemo: params.isDemo,
  };
  try {
    await setDoc(doc(db, 'reports', id), docData);
    return { id, ...docData };
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `reports/${id}`);
  }
}

export async function getSessionReport(sessionId: string): Promise<ReportDoc | null> {
  try {
    const snap = await getDoc(doc(db, 'reports', `rep-${sessionId}`));
    if (!snap.exists()) return null;
    return { id: snap.id, ...(snap.data() as Omit<ReportDoc, 'id'>) };
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, `reports/rep-${sessionId}`);
  }
}

export async function saveComparisonVerdict(params: {
  parentSessionId: string;
  followUpSessionId: string;
  verdict: string;
  summary: string;
  parentResponseCount: number;
  followUpResponseCount: number;
  generatedAt: string;
}): Promise<ComparisonDoc> {
  const id = `${params.parentSessionId}_${params.followUpSessionId}`;
  const docData: Omit<ComparisonDoc, 'id'> = {
    parentSessionId: params.parentSessionId,
    followUpSessionId: params.followUpSessionId,
    verdict: params.verdict.slice(0, 600),
    summary: params.summary.slice(0, 1200),
    parentResponseCount: params.parentResponseCount,
    followUpResponseCount: params.followUpResponseCount,
    generatedAt: params.generatedAt,
  };
  try {
    await setDoc(doc(db, 'comparisons', id), docData);
    return { id, ...docData };
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `comparisons/${id}`);
  }
}

export async function saveDoubtClustersDoc(params: {
  sessionId: string;
  clusters: SemanticDoubtCluster[];
  suppressedClusterCount: number;
  suppressedDoubtCount: number;
  totalDoubtsAnalyzed: number;
  generatedAt: string;
  isDemo: boolean;
}): Promise<DoubtClustersDoc> {
  const id = `grp-${params.sessionId}`;
  // Preserve all semantic clusters for the teacher dashboard; < 3 clusters remain flagged as teacher-only
  const normalizedClusters = params.clusters.map((c) => ({
    ...c,
    suppressed: c.doubtCount < 3,
  }));
  const docData: Omit<DoubtClustersDoc, 'id'> = {
    sessionId: params.sessionId,
    clusters: normalizedClusters,
    suppressedClusterCount: Math.max(0, params.suppressedClusterCount),
    suppressedDoubtCount: Math.max(0, params.suppressedDoubtCount),
    totalDoubtsAnalyzed: Math.max(0, params.totalDoubtsAnalyzed),
    generatedAt: params.generatedAt,
    isDemo: params.isDemo,
  };
  try {
    await setDoc(doc(db, 'doubtClusters', id), docData);
    return { id, ...docData };
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `doubtClusters/${id}`);
  }
}

export async function getDoubtClustersDoc(sessionId: string): Promise<DoubtClustersDoc | null> {
  try {
    const snap = await getDoc(doc(db, 'doubtClusters', `grp-${sessionId}`));
    if (!snap.exists()) return null;
    return { id: snap.id, ...(snap.data() as Omit<DoubtClustersDoc, 'id'>) };
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, `doubtClusters/grp-${sessionId}`);
  }
}

export async function getComparisonVerdict(
  parentSessionId: string,
  followUpSessionId: string
): Promise<ComparisonDoc | null> {
  const id = `${parentSessionId}_${followUpSessionId}`;
  try {
    const snap = await getDoc(doc(db, 'comparisons', id));
    if (!snap.exists()) return null;
    return { id: snap.id, ...(snap.data() as Omit<ComparisonDoc, 'id'>) };
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, `comparisons/${id}`);
  }
}
