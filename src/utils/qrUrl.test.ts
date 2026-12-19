import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  isInternalOrPreviewOrigin,
  isValidPublicAppUrl,
  resolveStudentJoinUrl,
} from './qrUrl.ts';
import { deduplicateResponses, summarizeParticipation } from './analytics.ts';
import type { QuizAttemptDoc, QuizResponseDoc } from '../types/classpulse.ts';

describe('qrUrl helpers', () => {
  it('flags localhost and AI Studio preview origins as internal/preview', () => {
    assert.equal(isInternalOrPreviewOrigin('http://localhost:3000'), true);
    assert.equal(isInternalOrPreviewOrigin('http://127.0.0.1:8080'), true);
    assert.equal(isInternalOrPreviewOrigin('https://ais-dev-abc123.asia-southeast1.run.app'), true);
    assert.equal(isInternalOrPreviewOrigin('https://ais-pre-abc123.asia-southeast1.run.app'), true);
    assert.equal(isInternalOrPreviewOrigin('https://classpulse-ai-9733.ai.studio'), false);
  });

  it('requires https public origins for configured public app URL', () => {
    assert.equal(isValidPublicAppUrl('http://classpulse.example.com'), false);
    assert.equal(isValidPublicAppUrl('https://ais-dev-xyz.run.app'), false);
    assert.equal(isValidPublicAppUrl('https://classpulse-ai-9733.ai.studio/'), true);
  });

  it('prefers current public HTTPS origin and falls back to configured public URL from preview', () => {
    const onProd = resolveStudentJoinUrl(
      'cls-abc',
      'https://classpulse-ai-9733.ai.studio',
      'https://other.example.com'
    );
    assert.equal(onProd.url, 'https://classpulse-ai-9733.ai.studio/s/cls-abc');
    assert.equal(onProd.isPreviewOnly, false);

    const onPreviewWithPublic = resolveStudentJoinUrl(
      'cls-abc',
      'https://ais-dev-123.run.app',
      'https://classpulse-ai-9733.ai.studio'
    );
    assert.equal(onPreviewWithPublic.url, 'https://classpulse-ai-9733.ai.studio/s/cls-abc');
    assert.equal(onPreviewWithPublic.isPreviewOnly, false);

    const onPreviewNoPublic = resolveStudentJoinUrl(
      'cls-abc',
      'http://localhost:3000',
      null
    );
    assert.equal(onPreviewNoPublic.url, 'http://localhost:3000/s/cls-abc');
    assert.equal(onPreviewNoPublic.isPreviewOnly, true);
  });
});

describe('multi-student participation deduplication', () => {
  it('deduplicates responses with identical anonymousSessionTokenHash', () => {
    const base: QuizResponseDoc = {
      id: 's1_aaa',
      sessionId: 's1',
      answers: [0, 1],
      correctFlags: [true, true],
      score: 2,
      confidenceRatings: ['very_confident', 'skipped'],
      submittedAt: '2026-12-19T00:00:00.000Z',
      anonymousSessionTokenHash: 'a'.repeat(64),
      isDemo: false,
    };
    const dup: QuizResponseDoc = { ...base, id: 's1_aaa_dup' };
    const other: QuizResponseDoc = { ...base, id: 's1_bbb', anonymousSessionTokenHash: 'b'.repeat(64), score: 1 };
    assert.equal(deduplicateResponses([base, dup, other]).length, 2);
  });

  it('counts joined, completed, in-progress, and active-now without double counting', () => {
    const nowMs = Date.parse('2026-12-19T00:10:00.000Z');
    const tokenDone = 'a'.repeat(64);
    const tokenActive = 'b'.repeat(64);
    const tokenStale = 'c'.repeat(64);
    const tokenLegacy = 'd'.repeat(64);

    const attempts: QuizAttemptDoc[] = [
      {
        id: `s1_${tokenDone}`,
        sessionId: 's1',
        attemptTokenHash: tokenDone,
        status: 'in_progress', // stale attempt doc even though response exists
        questionCount: 2,
        answeredCount: 2,
        answers: [0, 1],
        correctFlags: [true, true],
        score: 2,
        startedAt: '2026-12-19T00:00:00.000Z',
        lastActiveAt: '2026-12-19T00:08:00.000Z',
        isDemo: false,
      },
      {
        id: `s1_${tokenActive}`,
        sessionId: 's1',
        attemptTokenHash: tokenActive,
        status: 'in_progress',
        questionCount: 2,
        answeredCount: 1,
        answers: [1, -1],
        correctFlags: [true, false],
        score: 1,
        startedAt: '2026-12-19T00:05:00.000Z',
        lastActiveAt: '2026-12-19T00:09:00.000Z',
        isDemo: false,
      },
      {
        id: `s1_${tokenStale}`,
        sessionId: 's1',
        attemptTokenHash: tokenStale,
        status: 'in_progress',
        questionCount: 2,
        answeredCount: 0,
        answers: [-1, -1],
        correctFlags: [false, false],
        score: 0,
        startedAt: '2026-12-18T23:00:00.000Z',
        lastActiveAt: '2026-12-18T23:00:00.000Z',
        isDemo: false,
      },
    ];
    const responses: QuizResponseDoc[] = [
      {
        id: `s1_${tokenDone}`,
        sessionId: 's1',
        answers: [0, 1],
        correctFlags: [true, true],
        score: 2,
        confidenceRatings: ['skipped', 'skipped'],
        submittedAt: '2026-12-19T00:00:00.000Z',
        anonymousSessionTokenHash: tokenDone,
        isDemo: false,
      },
      {
        id: `s1_${tokenLegacy}`,
        sessionId: 's1',
        answers: [0, 0],
        correctFlags: [true, false],
        score: 1,
        confidenceRatings: ['skipped', 'skipped'],
        submittedAt: '2026-12-19T00:00:00.000Z',
        anonymousSessionTokenHash: tokenLegacy,
        isDemo: false,
      },
    ];

    const summary = summarizeParticipation(attempts, responses, nowMs);
    assert.deepEqual(summary, {
      totalJoined: 4,
      completedCount: 2,
      inProgressCount: 2,
      activeNowCount: 1,
    });
  });
});
