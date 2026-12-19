import type {
  ComparisonChartPoint,
  ConfidenceRating,
  DoubtCluster,
  DoubtDoc,
  PublicQuestion,
  QuestionStat,
  QuizResponseDoc,
  ScoreBucket,
  SessionStats,
} from '../types/classpulse';

export const MIN_CLUSTER_SIZE_FOR_TEACHER = 3;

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
    const key = d.clusterId || slugifyClusterId(d.topicTag || 'general');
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
      topicTag: sorted[0]?.topicTag || clusterId,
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
 * Gemini never computes these numbers — it only interprets them.
 */
export function calculateSessionStats(
  questions: PublicQuestion[],
  responses: QuizResponseDoc[],
  doubts: DoubtDoc[],
  minClusterSize: number = MIN_CLUSTER_SIZE_FOR_TEACHER
): SessionStats {
  const qCount = Math.max(questions.length, 5);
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
    suppressedClustersCount,
    suppressedDoubtsCount,
  } = groupDoubtsWithPrivacy(doubts, minClusterSize);

  return {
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
