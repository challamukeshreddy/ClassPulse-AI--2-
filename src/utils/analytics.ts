import type {
  ComparisonChartPoint,
  ConfidenceRating,
  DoubtCluster,
  DoubtDoc,
  ParticipationSummary,
  PublicQuestion,
  QuestionStat,
  QuizAttemptDoc,
  QuizResponseDoc,
  ScoreBucket,
  SessionStats,
} from '../types/classpulse';

export const MIN_CLUSTER_SIZE_FOR_TEACHER = 3;
export const DEFAULT_DOUBT_DURATION_HOURS = 24;

/**
 * Normalizes a human topic tag into a safe Firestore clusterId slug.
 */
export function slugifyClusterId(tag: string): string {
  const cleaned = tag
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 72);
  return cleaned || 'general';
}

/**
 * Rounds any timestamp down to the nearest 10-minute boundary to support
 * coarse timestamp privacy rules.
 */
export function roundTimestampToTenMinutes(dateInput: Date | string | number = new Date()): string {
  const ms = typeof dateInput === 'number' ? dateInput : new Date(dateInput).getTime();
  const safeMs = Number.isFinite(ms) ? ms : Date.now();
  const tenMinutesMs = 10 * 60 * 1000;
  const rounded = Math.floor(safeMs / tenMinutesMs) * tenMinutesMs;
  return new Date(rounded).toISOString();
}

/**
 * Computes an ISO deadline string `durationHours` from a starting timestamp.
 */
export function computeDoubtDeadline(
  durationHours: number = DEFAULT_DOUBT_DURATION_HOURS,
  fromMs: number = Date.now()
): string {
  const safeHours = Math.max(1, Math.min(168, Number.isFinite(durationHours) ? durationHours : DEFAULT_DOUBT_DURATION_HOURS));
  return new Date(fromMs + safeHours * 60 * 60 * 1000).toISOString();
}

/**
 * Returns whether the anonymous doubt portal is currently open.
 * Legacy sessions without a doubtDeadline remain open by default.
 */
export function isDoubtPortalOpen(doubtDeadline?: string | null, nowMs: number = Date.now()): boolean {
  if (!doubtDeadline) return true;
  const deadlineMs = new Date(doubtDeadline).getTime();
  if (!Number.isFinite(deadlineMs)) return true;
  return nowMs < deadlineMs;
}

/**
 * Formats a human-friendly countdown for the doubt portal deadline.
 * Example: "Doubt submission closes in 18 hours 32 minutes."
 */
export function formatDoubtCountdown(doubtDeadline?: string | null, nowMs: number = Date.now()): string {
  if (!doubtDeadline) return 'Doubt portal is open.';
  const deadlineMs = new Date(doubtDeadline).getTime();
  if (!Number.isFinite(deadlineMs)) return 'Doubt portal is open.';
  const diffMs = deadlineMs - nowMs;
  if (diffMs <= 0) {
    return 'Doubt submission is now closed. Previous doubts remain preserved.';
  }
  const totalMinutes = Math.ceil(diffMs / (60 * 1000));
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  if (hours >= 24) {
    const days = Math.floor(hours / 24);
    const remHours = hours % 24;
    return `Doubt submission closes in ${days} ${days === 1 ? 'day' : 'days'} ${remHours} ${remHours === 1 ? 'hour' : 'hours'}.`;
  }
  if (hours > 0) {
    return `Doubt submission closes in ${hours} ${hours === 1 ? 'hour' : 'hours'} ${minutes} ${minutes === 1 ? 'minute' : 'minutes'}.`;
  }
  return `Doubt submission closes in ${minutes} ${minutes === 1 ? 'minute' : 'minutes'}.`;
}

/**
 * Formats a coarse ISO timestamp for clean human display without seconds.
 */
export function formatCoarseTime(isoString: string): string {
  const d = new Date(isoString);
  if (Number.isNaN(d.getTime())) return 'Recent';
  return d.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

/**
 * Groups doubts by clusterId and enforces Privacy Guard k-anonymity threshold (< 3 suppressed).
 */
export function groupDoubtsWithPrivacy(
  doubts: DoubtDoc[],
  minClusterSize: number = MIN_CLUSTER_SIZE_FOR_TEACHER
): {
  visibleClusters: DoubtCluster[];
  allClusters: DoubtCluster[];
  suppressedClustersCount: number;
  suppressedDoubtsCount: number;
} {
  const map = new Map<string, DoubtDoc[]>();
  for (const d of doubts) {
    const key = d.clusterId || slugifyClusterId(d.concept || d.topicTag || 'general');
    const existing = map.get(key);
    if (existing) {
      existing.push(d);
    } else {
      map.set(key, [d]);
    }
  }

  const allClusters: DoubtCluster[] = [];
  for (const [clusterId, items] of map.entries()) {
    const sorted = [...items].sort((a, b) => b.upvoteCount - a.upvoteCount);
    const totalUpvotes = sorted.reduce((acc, item) => acc + (item.upvoteCount || 0), 0);
    const langSet = new Set(sorted.map((item) => item.language || 'English'));
    const suppressed = sorted.length < minClusterSize;
    allClusters.push({
      clusterId,
      topicTag: sorted[0]?.concept || sorted[0]?.topicTag || clusterId,
      count: sorted.length,
      totalUpvotes,
      sampleDoubts: suppressed ? [] : sorted,
      languages: Array.from(langSet),
      suppressed,
    });
  }

  allClusters.sort((a, b) => b.count - a.count || b.totalUpvotes - a.totalUpvotes);

  const visibleClusters = allClusters.filter((c) => !c.suppressed);
  const suppressedClusters = allClusters.filter((c) => c.suppressed);
  const suppressedDoubtsCount = suppressedClusters.reduce((acc, c) => acc + c.count, 0);

  return {
    visibleClusters,
    allClusters,
    suppressedClustersCount: suppressedClusters.length,
    suppressedDoubtsCount,
  };
}

/**
 * Deterministic application-side quiz & doubt statistics calculator.
 * Supports variable question counts (e.g., 3, 5, 7, 10).
 * Gemini never computes these numbers — it only interprets them.
 */
export function deduplicateResponses(responses: QuizResponseDoc[]): QuizResponseDoc[] {
  const seen = new Set<string>();
  const unique: QuizResponseDoc[] = [];
  for (const r of responses) {
    const key = r.anonymousSessionTokenHash || r.id;
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(r);
  }
  return unique;
}

export const ACTIVE_ATTEMPT_WINDOW_MS = 10 * 60 * 1000;

/**
 * Combines live attempt docs and immutable completed responses without double-counting.
 */
export function summarizeParticipation(
  attempts: QuizAttemptDoc[],
  responses: QuizResponseDoc[],
  nowMs: number = Date.now(),
  activeWindowMs: number = ACTIVE_ATTEMPT_WINDOW_MS
): ParticipationSummary {
  const uniqueResponses = deduplicateResponses(responses);
  const completedKeys = new Set<string>(
    uniqueResponses.map((r) => r.anonymousSessionTokenHash || r.id)
  );
  const joinedKeys = new Set<string>(completedKeys);
  let inProgressCount = 0;
  let activeNowCount = 0;

  for (const a of attempts) {
    const key = a.attemptTokenHash || a.id;
    if (joinedKeys.has(key) && completedKeys.has(key)) {
      continue;
    }
    const isNewJoin = !joinedKeys.has(key);
    joinedKeys.add(key);
    if (a.status === 'in_progress' && !completedKeys.has(key) && isNewJoin) {
      inProgressCount += 1;
      const lastMs = Date.parse(a.lastActiveAt || a.startedAt);
      if (Number.isFinite(lastMs) && nowMs - lastMs <= activeWindowMs) {
        activeNowCount += 1;
      }
    }
  }

  return {
    totalJoined: joinedKeys.size,
    inProgressCount,
    activeNowCount,
    completedCount: uniqueResponses.length,
  };
}

export function calculateSessionStats(
  questions: PublicQuestion[],
  rawResponses: QuizResponseDoc[],
  doubts: DoubtDoc[],
  minClusterSize: number = MIN_CLUSTER_SIZE_FOR_TEACHER
): SessionStats {
  const responses = deduplicateResponses(rawResponses);
  const qCount = questions.length > 0 ? questions.length : 5;
  const participantCount = responses.length;

  const distributionCounts = new Array<number>(qCount + 1).fill(0);
  let totalScore = 0;

  for (const r of responses) {
    const clampedScore = Math.max(0, Math.min(qCount, Math.round(r.score)));
    distributionCounts[clampedScore] += 1;
    totalScore += clampedScore;
  }

  const averageScore =
    participantCount > 0 ? Math.round((totalScore / participantCount) * 100) / 100 : 0;
  const averageScorePercent =
    participantCount > 0 ? Math.round((averageScore / qCount) * 100) : 0;

  const scoreDistribution: ScoreBucket[] = distributionCounts.map((count, score) => ({
    label: `${score}/${qCount}`,
    score,
    count,
  }));

  const questionStats: QuestionStat[] = questions.map((q, idx) => {
    let correctCount = 0;
    const confidenceBreakdown = {
      not_confident: 0,
      somewhat_confident: 0,
      very_confident: 0,
      skipped: 0,
    };

    for (const r of responses) {
      if (r.correctFlags?.[idx] === true) {
        correctCount += 1;
      }
      const conf = (r.confidenceRatings?.[idx] ?? 'skipped') as ConfidenceRating;
      if (conf in confidenceBreakdown) {
        confidenceBreakdown[conf] += 1;
      } else {
        confidenceBreakdown.skipped += 1;
      }
    }

    const accuracyPercent =
      participantCount > 0 ? Math.round((correctCount / participantCount) * 100) : 0;

    return {
      questionIndex: idx,
      questionId: q.id,
      label: `Q${idx + 1}`,
      conceptTag: q.conceptTag,
      difficulty: q.difficulty,
      correctCount,
      totalCount: participantCount,
      accuracyPercent,
      confidenceBreakdown,
    };
  });

  const hardestQuestion =
    participantCount > 0 && questionStats.length > 0
      ? questionStats.reduce((hardest, current) =>
          current.accuracyPercent < hardest.accuracyPercent ? current : hardest
        )
      : null;

  const languageCounts: Record<string, number> = {};
  let redactedDoubtCount = 0;
  let unsureDoubtCount = 0;

  for (const d of doubts) {
    if (d.redactedSomething) redactedDoubtCount += 1;
    if (d.unsure) unsureDoubtCount += 1;
    const lang = d.language || 'Unknown';
    languageCounts[lang] = (languageCounts[lang] || 0) + 1;
  }

  const {
    visibleClusters,
    allClusters,
    suppressedClustersCount,
    suppressedDoubtsCount,
  } = groupDoubtsWithPrivacy(doubts, minClusterSize);

  // Build teacher-facing cluster list containing every group (>= 1 doubt) with all cleaned doubts
  const groupedByCluster = new Map<string, DoubtDoc[]>();
  for (const d of doubts) {
    const key = d.clusterId || slugifyClusterId(d.concept || d.topicTag || 'general');
    const list = groupedByCluster.get(key);
    if (list) list.push(d);
    else groupedByCluster.set(key, [d]);
  }
  const teacherClusters: DoubtCluster[] = allClusters.map((c) => ({
    ...c,
    sampleDoubts: (groupedByCluster.get(c.clusterId) || c.sampleDoubts).slice().sort(
      (a, b) => b.createdAt.localeCompare(a.createdAt) || b.upvoteCount - a.upvoteCount
    ),
  }));

  return {
    questionCount: qCount,
    participantCount,
    averageScore,
    averageScorePercent,
    scoreDistribution,
    questionStats,
    hardestQuestion,
    totalDoubts: doubts.length,
    redactedDoubtCount,
    unsureDoubtCount,
    languageCounts,
    allClusters: teacherClusters,
    visibleClusters,
    suppressedClustersCount,
    suppressedDoubtsCount,
  };
}

/**
 * Builds question-by-question comparison series for the Learning Recovery Loop.
 */
export function buildRecoveryComparison(
  parentStats: SessionStats,
  followUpStats: SessionStats
): ComparisonChartPoint[] {
  const maxLen = Math.max(parentStats.questionStats.length, followUpStats.questionStats.length);
  const points: ComparisonChartPoint[] = [];

  for (let i = 0; i < maxLen; i += 1) {
    const p = parentStats.questionStats[i];
    const f = followUpStats.questionStats[i];
    const c1 = p?.accuracyPercent ?? 0;
    const c2 = f?.accuracyPercent ?? 0;
    points.push({
      label: `Q${i + 1}`,
      questionIndex: i,
      class1Accuracy: c1,
      class2Accuracy: c2,
      deltaPercent: c2 - c1,
      class1Concept: p?.conceptTag || `Concept ${i + 1}`,
      class2Concept: f?.conceptTag || `Concept ${i + 1}`,
    });
  }

  return points;
}

/**
 * Returns only privacy-approved doubts (belonging to visible clusters >= 3)
 * so suppressed small clusters are never sent to Gemini report generation.
 */
export function getSafeDoubtsForReport(stats: SessionStats): DoubtDoc[] {
  return stats.visibleClusters.flatMap((cluster) => cluster.sampleDoubts);
}
