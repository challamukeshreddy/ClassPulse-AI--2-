import assert from 'node:assert/strict';
import test from 'node:test';
import {
  classifyGeminiError,
  GeminiApiError,
  GeminiRequestManager,
  stableCacheKey,
} from './geminiQueue.ts';

function makeManager(overrides: Partial<ConstructorParameters<typeof GeminiRequestManager>[0]> = {}) {
  const sleeps: number[] = [];
  let clock = 1_000_000;
  const manager = new GeminiRequestManager({
    config: {
      maxConcurrency: 1,
      minIntervalMs: 0,
      maxRetries: 3,
      retryBaseMs: 100,
      retryMaxMs: 500,
      requestTimeoutMs: 2_000,
      dailyQuotaCooldownMs: 60_000,
      cacheMaxEntries: 50,
      doubtBatchSize: 5,
      doubtBatchWaitMs: 0,
      ...(overrides.config ?? {}),
    },
    sleep: async (ms) => {
      sleeps.push(ms);
      clock += ms;
    },
    now: () => clock,
    random: () => 0.5,
    quietLogs: true,
    ...overrides,
  });
  return { manager, sleeps, advance: (ms: number) => { clock += ms; } };
}

test('retries temporary 429 errors with exponential backoff and succeeds', async () => {
  const { manager, sleeps } = makeManager();
  let calls = 0;

  const { value, cacheHit } = await manager.executeCached({
    operation: 'generateQuiz',
    label: 'Quiz generation',
    cacheKey: stableCacheKey('quiz', { topic: 'retry-test' }),
    ttlMs: 10_000,
    execute: async () => {
      calls += 1;
      if (calls < 3) {
        throw Object.assign(new Error('429 RESOURCE_EXHAUSTED: rate limit'), { status: 429 });
      }
      return { ok: true, count: 3 };
    },
  });

  assert.deepEqual(value, { ok: true, count: 3 });
  assert.equal(cacheHit, false);
  assert.equal(calls, 3);
  assert.equal(sleeps.length, 2);
  assert.ok(sleeps[0] >= 100, `first backoff ${sleeps[0]} should be >= 100ms`);
  assert.ok(sleeps[1] >= 200, `second backoff ${sleeps[1]} should be >= 200ms`);

  const metrics = manager.getMetrics();
  assert.equal(metrics.totals.rateLimits, 2);
  assert.equal(metrics.totals.retries, 2);
  assert.equal(metrics.totals.succeeded, 1);
});

test('respects Retry-After header on temporary 429 errors', async () => {
  const { manager, sleeps } = makeManager();
  let calls = 0;

  await manager.executeCached({
    operation: 'cleanDoubt',
    label: 'Doubt cleanup',
    cacheKey: 'k-retry-after',
    ttlMs: 10_000,
    execute: async () => {
      calls += 1;
      if (calls === 1) {
        throw {
          message: '429 Too Many Requests',
          status: 429,
          headers: { 'retry-after': '4' },
        };
      }
      return 'cleaned';
    },
  });

  assert.equal(calls, 2);
  assert.equal(sleeps.length, 1);
  assert.ok(sleeps[0] >= 4000 && sleeps[0] <= 4400, `expected ~4s Retry-After sleep, got ${sleeps[0]}ms`);
});

test('stops immediately on daily quota exhaustion and opens circuit breaker', async () => {
  const { manager, sleeps } = makeManager();
  let calls = 0;

  await assert.rejects(
    () =>
      manager.executeCached({
        operation: 'generateQuiz',
        label: 'Quiz generation',
        cacheKey: 'k-daily-1',
        ttlMs: 10_000,
        execute: async () => {
          calls += 1;
          throw new Error('429 RESOURCE_EXHAUSTED: GenerateRequestsPerDayPerProjectPerModel-FreeTier exceeded');
        },
      }),
    (err: unknown) =>
      err instanceof GeminiApiError &&
      err.kind === 'quota_exhausted' &&
      err.quotaExhausted === true &&
      err.retryable === false &&
      err.statusCode === 429
  );

  assert.equal(calls, 1, 'must NOT retry daily quota exhaustion');
  assert.equal(sleeps.length, 0);

  // Subsequent request must fail fast without invoking Gemini
  await assert.rejects(
    () =>
      manager.executeCached({
        operation: 'analyzeSession',
        label: 'AI teacher report',
        cacheKey: 'k-daily-2',
        ttlMs: 10_000,
        execute: async () => {
          calls += 1;
          return 'should-not-run';
        },
      }),
    (err: unknown) => err instanceof GeminiApiError && err.kind === 'quota_exhausted'
  );

  assert.equal(calls, 1, 'circuit breaker must block calls while daily quota is exhausted');
  assert.ok(manager.getMetrics().dailyQuotaBlockedUntil !== null);
});

test('does not retry invalid API key errors', async () => {
  const { manager, sleeps } = makeManager();
  let calls = 0;

  await assert.rejects(
    () =>
      manager.executeCached({
        operation: 'generateQuiz',
        label: 'Quiz generation',
        cacheKey: 'k-auth',
        ttlMs: 10_000,
        execute: async () => {
          calls += 1;
          throw Object.assign(new Error('API_KEY_INVALID'), { status: 403 });
        },
      }),
    (err: unknown) =>
      err instanceof GeminiApiError &&
      err.kind === 'auth_error' &&
      err.retryable === false &&
      err.statusCode === 403
  );

  assert.equal(calls, 1);
  assert.equal(sleeps.length, 0);
});

test('caches identical requests and deduplicates concurrent in-flight requests', async () => {
  const { manager } = makeManager();
  let calls = 0;

  const exec = () =>
    manager.executeCached({
      operation: 'analyzeSession',
      label: 'AI teacher report',
      cacheKey: 'k-shared',
      ttlMs: 30_000,
      execute: async () => {
        calls += 1;
        await new Promise((r) => setTimeout(r, 15));
        return { summary: 'cached-ok' };
      },
    });

  // 3 concurrent identical requests -> 1 upstream Gemini call
  const [r1, r2, r3] = await Promise.all([exec(), exec(), exec()]);
  assert.equal(calls, 1);
  assert.equal(r1.deduped, false);
  assert.equal(r2.deduped, true);
  assert.equal(r3.deduped, true);

  // Subsequent identical call -> cache hit, still 1 upstream Gemini call
  const r4 = await exec();
  assert.equal(calls, 1);
  assert.equal(r4.cacheHit, true);

  // Explicit bypass -> 2nd upstream call
  const r5 = await manager.executeCached({
    operation: 'analyzeSession',
    label: 'AI teacher report',
    cacheKey: 'k-shared',
    ttlMs: 30_000,
    bypassCache: true,
    execute: async () => {
      calls += 1;
      return { summary: 'fresh' };
    },
  });
  assert.equal(calls, 2);
  assert.deepEqual(r5.value, { summary: 'fresh' });
});

test('enforces conservative maxConcurrency limit on distinct parallel calls', async () => {
  const { manager } = makeManager({ config: { maxConcurrency: 1, minIntervalMs: 0 } });
  let active = 0;
  let peakActive = 0;

  await Promise.all(
    ['a', 'b', 'c'].map((id) =>
      manager.executeCached({
        operation: 'groupDoubts',
        label: 'Grouping',
        cacheKey: `k-conc-${id}`,
        ttlMs: 10_000,
        execute: async () => {
          active += 1;
          peakActive = Math.max(peakActive, active);
          await new Promise((r) => setTimeout(r, 10));
          active -= 1;
          return id;
        },
      })
    )
  );

  assert.equal(peakActive, 1, 'maxConcurrency=1 must serialize outgoing Gemini calls');
});

test('classifies daily quota vs temporary rate limit accurately', () => {
  const temp = classifyGeminiError({ status: 429, message: 'Too Many Requests' }, 'Quiz generation');
  assert.equal(temp.kind, 'rate_limited');
  assert.equal(temp.retryable, true);
  assert.equal(temp.quotaExhausted, false);

  const daily = classifyGeminiError(new Error('Quota exceeded for quota metric per day'), 'Quiz generation');
  assert.equal(daily.kind, 'quota_exhausted');
  assert.equal(daily.retryable, false);
  assert.equal(daily.quotaExhausted, true);
});

test('caps temporary 429 retries at maxRetries=3 (4 total attempts)', async () => {
  const { manager, sleeps } = makeManager({ config: { maxRetries: 3 } });
  let calls = 0;

  await assert.rejects(
    () =>
      manager.executeCached({
        operation: 'generateQuiz',
        label: 'Quiz generation',
        cacheKey: 'k-max-retries',
        ttlMs: 10_000,
        execute: async () => {
          calls += 1;
          throw Object.assign(new Error('429 RESOURCE_EXHAUSTED'), { status: 429 });
        },
      }),
    (err: unknown) => err instanceof GeminiApiError && err.kind === 'rate_limited'
  );

  assert.equal(calls, 4, '1 initial attempt + 3 retries = 4 total attempts');
  assert.equal(sleeps.length, 3, 'must perform at most 3 retry sleeps');
});

test('does not retry unavailable model 404 errors', async () => {
  const { manager, sleeps } = makeManager();
  let calls = 0;

  await assert.rejects(
    () =>
      manager.executeCached({
        operation: 'generateQuiz',
        label: 'Quiz generation',
        cacheKey: 'k-model-404',
        ttlMs: 10_000,
        execute: async () => {
          calls += 1;
          throw Object.assign(new Error('NOT_FOUND: model not found'), { status: 404 });
        },
      }),
    (err: unknown) =>
      err instanceof GeminiApiError &&
      err.kind === 'model_unavailable' &&
      err.retryable === false &&
      err.statusCode === 404
  );

  assert.equal(calls, 1);
  assert.equal(sleeps.length, 0);
});
