import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildRecoveryComparison,
  calculateSessionStats,
  computeDoubtDeadline,
  formatDoubtCountdown,
  getSafeDoubtsForReport,
  groupDoubtsWithPrivacy,
  isDoubtPortalOpen,
  roundTimestampToTenMinutes,
  slugifyClusterId,
} from './analytics';
import type { DoubtDoc, PublicQuestion, QuizResponseDoc } from '../types/classpulse';

const sampleQuestions: PublicQuestion[] = [
  { id: 'q1', question: 'Q1', options: ['A', 'B', 'C', 'D'], conceptTag: 'Base Case', difficulty: 'easy' },
  { id: 'q2', question: 'Q2', options: ['A', 'B', 'C', 'D'], conceptTag: 'Call Stack', difficulty: 'medium' },
  { id: 'q3', question: 'Q3', options: ['A', 'B', 'C', 'D'], conceptTag: 'Stack Overflow', difficulty: 'medium' },
  { id: 'q4', question: 'Q4', options: ['A', 'B', 'C', 'D'], conceptTag: 'Time Complexity', difficulty: 'hard' },
  { id: 'q5', question: 'Q5', options: ['A', 'B', 'C', 'D'], conceptTag: 'Tail Recursion', difficulty: 'hard' },
];

const sampleResponses: QuizResponseDoc[] = [
  {
    id: 'r1',
    sessionId: 's1',
    answers: [0, 1, 2, 0, 1],
    correctFlags: [true, true, true, false, false],
    score: 3,
    confidenceRatings: ['very_confident', 'somewhat_confident', 'not_confident', 'not_confident', 'skipped'],
    submittedAt: '2026-01-01T10:00:00.000Z',
    anonymousSessionTokenHash: 'a'.repeat(64),
    isDemo: true,
  },
  {
    id: 'r2',
    sessionId: 's1',
    answers: [0, 0, 2, 1, 1],
    correctFlags: [true, false, false, false, true],
    score: 2,
    confidenceRatings: ['very_confident', 'not_confident', 'not_confident', 'very_confident', 'somewhat_confident'],
    submittedAt: '2026-01-01T10:10:00.000Z',
    anonymousSessionTokenHash: 'b'.repeat(64),
    isDemo: true,
  },
];

function makeDoubt(id: string, topicTag: string, clusterId: string, redacted = false, upvotes = 0): DoubtDoc {
  return {
    id,
    sessionId: 's1',
    cleanedDoubt: `Doubt ${id}`,
    englishVersion: `English ${id}`,
    language: 'English',
    redactedSomething: redacted,
    unsure: false,
    topicTag,
    concept: topicTag,
    clusterId,
    upvoteCount: upvotes,
    createdAt: '2026-01-01T10:00:00.000Z',
    isDemo: true,
  };
}

test('roundTimestampToTenMinutes floors timestamp to 10-minute boundary', () => {
  const result = roundTimestampToTenMinutes('2026-05-10T14:37:45.123Z');
  assert.equal(result, '2026-05-10T14:30:00.000Z');
});

test('doubt deadline countdown formats open, under-hour, and closed states accurately', () => {
  const base = Date.parse('2026-05-10T10:00:00.000Z');
  const deadline = computeDoubtDeadline(24, base);
  assert.equal(isDoubtPortalOpen(deadline, base + 1000), true);
  assert.equal(isDoubtPortalOpen(deadline, base + 25 * 60 * 60 * 1000), false);

  const openMsg = formatDoubtCountdown(deadline, base + (5 * 60 + 28) * 60 * 1000);
  assert.equal(openMsg, 'Doubt submission closes in 18 hours 32 minutes.');

  const closedMsg = formatDoubtCountdown(deadline, base + 24 * 60 * 60 * 1000);
  assert.ok(closedMsg.includes('closed'));
});

test('calculateSessionStats supports dynamic question counts (e.g. 3 questions)', () => {
  const threeQs = sampleQuestions.slice(0, 3);
  const threeRes: QuizResponseDoc[] = [
    { ...sampleResponses[0], answers: [0, 1, 2], correctFlags: [true, true, false], score: 2, confidenceRatings: ['very_confident', 'very_confident', 'not_confident'] },
    { ...sampleResponses[1], answers: [0, 0, 2], correctFlags: [true, false, false], score: 1, confidenceRatings: ['very_confident', 'not_confident', 'not_confident'] },
  ];
  const stats = calculateSessionStats(threeQs, threeRes, []);
  assert.equal(stats.questionCount, 3);
  assert.equal(stats.scoreDistribution.length, 4); // 0..3
  assert.equal(stats.averageScore, 1.5);
  assert.equal(stats.averageScorePercent, 50);
  assert.equal(stats.hardestQuestion?.label, 'Q3');
});

test('slugifyClusterId sanitizes spaces and symbols', () => {
  assert.equal(slugifyClusterId('  Base Case & Exit! '), 'base-case-exit');
  assert.equal(slugifyClusterId(''), 'general');
});

test('calculateSessionStats computes averages, distribution, and hardest question deterministically', () => {
  const doubts = [
    makeDoubt('d1', 'Call Stack', 'call-stack', true, 4),
    makeDoubt('d2', 'Call Stack', 'call-stack', false, 2),
    makeDoubt('d3', 'Call Stack', 'call-stack', false, 1),
    makeDoubt('d4', 'Tail Recursion', 'tail-recursion', true, 5),
    makeDoubt('d5', 'Tail Recursion', 'tail-recursion', false, 1),
  ];

  const stats = calculateSessionStats(sampleQuestions, sampleResponses, doubts);

  assert.equal(stats.participantCount, 2);
  assert.equal(stats.averageScore, 2.5);
  assert.equal(stats.averageScorePercent, 50);
  assert.equal(stats.scoreDistribution[2].count, 1);
  assert.equal(stats.scoreDistribution[3].count, 1);
  assert.equal(stats.questionStats[0].accuracyPercent, 100);
  assert.equal(stats.questionStats[3].accuracyPercent, 0);
  assert.equal(stats.hardestQuestion?.label, 'Q4');
  assert.equal(stats.redactedDoubtCount, 2);
  assert.equal(stats.visibleClusters.length, 1);
  assert.equal(stats.visibleClusters[0].clusterId, 'call-stack');
  assert.equal(stats.suppressedClustersCount, 1);
  assert.equal(stats.suppressedDoubtsCount, 2);
});

test('groupDoubtsWithPrivacy hides sample doubts for clusters below threshold', () => {
  const doubts = [
    makeDoubt('d1', 'Rare Topic', 'rare-topic'),
    makeDoubt('d2', 'Rare Topic', 'rare-topic'),
  ];
  const grouped = groupDoubtsWithPrivacy(doubts, 3);
  assert.equal(grouped.visibleClusters.length, 0);
  assert.equal(grouped.allClusters[0].suppressed, true);
  assert.equal(grouped.allClusters[0].sampleDoubts.length, 0);
});

test('getSafeDoubtsForReport excludes suppressed cluster doubts', () => {
  const doubts = [
    makeDoubt('d1', 'Base Case', 'base-case'),
    makeDoubt('d2', 'Base Case', 'base-case'),
    makeDoubt('d3', 'Base Case', 'base-case'),
    makeDoubt('d4', 'Unique Hint', 'unique-hint'),
  ];
  const stats = calculateSessionStats(sampleQuestions, sampleResponses, doubts);
  const safe = getSafeDoubtsForReport(stats);
  assert.equal(safe.length, 3);
  assert.ok(safe.every((d) => d.clusterId === 'base-case'));
});

test('calculateSessionStats exposes single-doubt clusters in allClusters for teacher view without exposing them in visibleClusters', () => {
  const doubts = [
    makeDoubt('d1', 'Base Case', 'base-case'),
    makeDoubt('d2', 'Base Case', 'base-case'),
    makeDoubt('d3', 'Base Case', 'base-case'),
    makeDoubt('d4', 'Unique Hint', 'unique-hint'),
  ];
  const stats = calculateSessionStats(sampleQuestions, sampleResponses, doubts);
  assert.equal(stats.visibleClusters.length, 1);
  assert.equal(stats.visibleClusters[0].clusterId, 'base-case');
  assert.equal(stats.allClusters.length, 2);
  const single = stats.allClusters.find((c) => c.clusterId === 'unique-hint');
  assert.ok(single);
  assert.equal(single.suppressed, true);
  assert.equal(single.count, 1);
  assert.equal(single.sampleDoubts.length, 1);
  assert.equal(single.sampleDoubts[0].id, 'd4');
  assert.equal(stats.suppressedClustersCount, 1);
  assert.equal(stats.suppressedDoubtsCount, 1);
});

test('buildRecoveryComparison calculates per-question accuracy delta', () => {
  const s1 = calculateSessionStats(sampleQuestions, sampleResponses, []);
  const improvedResponses: QuizResponseDoc[] = [
    { ...sampleResponses[0], id: 'r3', correctFlags: [true, true, true, true, true], score: 5 },
    { ...sampleResponses[1], id: 'r4', correctFlags: [true, true, true, true, false], score: 4 },
  ];
  const s2 = calculateSessionStats(sampleQuestions, improvedResponses, []);
  const comparison = buildRecoveryComparison(s1, s2);
  assert.equal(comparison.length, 5);
  assert.equal(comparison[3].class1Accuracy, 0);
  assert.equal(comparison[3].class2Accuracy, 100);
  assert.equal(comparison[3].deltaPercent, 100);
});
