import crypto from 'node:crypto';

/**
 * Centralized Gemini API traffic manager tailored for free-tier limits.
 *
 * Responsibilities:
 * - FIFO concurrency-limited queue with minimum inter-request spacing.
 * - Error classification: temporary 429 rate limit vs daily quota exhaustion vs auth vs timeout.
 * - Controlled exponential backoff + random jitter (respects Retry-After when present).
 * - Daily quota circuit-breaker so exhausted quotas fail fast instead of hammering the API.
 * - Bounded in-memory TTL cache + in-flight request deduplication.
 * - Lightweight metrics & privacy-safe structured logs (never logs API keys or raw doubts).
 */

export type GeminiErrorKind =
  | 'rate_limited'
  | 'quota_exhausted'
  | 'auth_error'
  | 'model_unavailable'
  | 'timeout'
  | 'validation_error'
  | 'provider_error';

export class GeminiApiError extends Error {
  readonly kind: GeminiErrorKind;
  readonly statusCode: number;
  readonly retryable: boolean;
  readonly quotaExhausted: boolean;
  readonly retryAfterSeconds?: number;

  constructor(params: {
    message: string;
    kind: GeminiErrorKind;
    statusCode: number;
    retryable: boolean;
    quotaExhausted?: boolean;
    retryAfterSeconds?: number;
  }) {
    super(params.message);
    this.name = 'GeminiApiError';
    this.kind = params.kind;
    this.statusCode = params.statusCode;
    this.retryable = params.retryable;
    this.quotaExhausted = Boolean(params.quotaExhausted);
    this.retryAfterSeconds = params.retryAfterSeconds;
  }
}

export interface GeminiQueueConfig {
  maxConcurrency: number;
  minIntervalMs: number;
  maxRetries: number;
  retryBaseMs: number;
  retryMaxMs: number;
  requestTimeoutMs: number;
  dailyQuotaCooldownMs: number;
  cacheMaxEntries: number;
  doubtBatchSize: number;
  doubtBatchWaitMs: number;
}

function readPositiveInt(envName: string, fallback: number, min: number, max: number): number {
  const raw = process.env[envName]?.trim();
  if (!raw) return fallback;
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.max(min, Math.min(max, parsed));
}

export function loadGeminiQueueConfig(): GeminiQueueConfig {
  return {
    maxConcurrency: readPositiveInt('GEMINI_MAX_CONCURRENCY', 1, 1, 4),
    // 15 RPM free tier = 1 request every 4,000 ms (first request dispatches immediately).
    minIntervalMs: readPositiveInt('GEMINI_MIN_INTERVAL_MS', 4000, 0, 30_000),
    // Maximum number of retries after the initial attempt (3 retries = 4 total attempts).
    maxRetries: readPositiveInt('GEMINI_MAX_RETRIES', 3, 0, 5),
    retryBaseMs: readPositiveInt('GEMINI_RETRY_BASE_MS', 2000, 100, 30_000),
    retryMaxMs: readPositiveInt('GEMINI_RETRY_MAX_MS', 16_000, 500, 60_000),
    requestTimeoutMs: readPositiveInt('GEMINI_REQUEST_TIMEOUT_MS', 35_000, 1000, 90_000),
    dailyQuotaCooldownMs: readPositiveInt('GEMINI_DAILY_QUOTA_COOLDOWN_MS', 30 * 60 * 1000, 10_000, 24 * 60 * 60 * 1000),
    cacheMaxEntries: readPositiveInt('GEMINI_CACHE_MAX_ENTRIES', 200, 10, 1000),
    doubtBatchSize: readPositiveInt('GEMINI_DOUBT_BATCH_SIZE', 5, 1, 10),
    doubtBatchWaitMs: readPositiveInt('GEMINI_DOUBT_BATCH_WAIT_MS', 350, 0, 2500),
  };
}

export function stableCacheKey(operation: string, payload: unknown): string {
  const canonical = JSON.stringify(payload);
  const hash = crypto.createHash('sha256').update(canonical).digest('hex');
  return `${operation}:${hash}`;
}

function extractRetryAfterSeconds(error: unknown): number | undefined {
  if (!error || typeof error !== 'object') return undefined;
  const errObj = error as {
    headers?: Headers | Record<string, string | undefined>;
    response?: { headers?: Headers | Record<string, string | undefined> };
    message?: string;
  };

  const rawHeader = (() => {
    const h = errObj.headers ?? errObj.response?.headers;
    if (!h) return undefined;
    if (typeof (h as Headers).get === 'function') {
      return (h as Headers).get('retry-after') ?? undefined;
    }
    const rec = h as Record<string, string | undefined>;
    return rec['retry-after'] ?? rec['Retry-After'];
  })();

  if (rawHeader) {
    const asNum = Number(rawHeader);
    if (Number.isFinite(asNum) && asNum > 0) {
      return Math.ceil(Math.min(asNum, 3600));
    }
    const asDate = Date.parse(rawHeader);
    if (Number.isFinite(asDate)) {
      const diffSec = Math.ceil((asDate - Date.now()) / 1000);
      if (diffSec > 0) return Math.min(diffSec, 3600);
    }
  }

  const msg = typeof errObj.message === 'string' ? errObj.message : '';
  const matchSec = msg.match(/retry(?:\s+after|\s+in|Delay["']?\s*[:=]\s*["']?)\s*(\d+(?:\.\d+)?)\s*s/i);
  if (matchSec) {
    const val = Number(matchSec[1]);
    if (Number.isFinite(val) && val > 0) {
      return Math.ceil(Math.min(val, 3600));
    }
  }
  return undefined;
}

export function classifyGeminiError(error: unknown, label: string): GeminiApiError {
  if (error instanceof GeminiApiError) return error;

  const rawMessage = error instanceof Error ? error.message : String(error);
  const status = (error as { status?: number; statusCode?: number })?.status
    ?? (error as { status?: number; statusCode?: number })?.statusCode;
  const lower = rawMessage.toLowerCase();
  const retryAfterSeconds = extractRetryAfterSeconds(error);

  // Auth / invalid API key / permission denied (never retry)
  if (
    status === 401 ||
    status === 403 ||
    lower.includes('api_key_invalid') ||
    lower.includes('api key not valid') ||
    lower.includes('permission_denied') ||
    lower.includes('unauthenticated') ||
    lower.includes('gemini_api_key is not configured')
  ) {
    return new GeminiApiError({
      message: 'Gemini API access failed. Please verify GEMINI_API_KEY in your server environment.',
      kind: 'auth_error',
      statusCode: status === 401 ? 401 : 403,
      retryable: false,
    });
  }

  // Daily quota exhaustion (must NOT retry continuously)
  const looksLikeDailyQuota =
    lower.includes('perday') ||
    lower.includes('per day') ||
    lower.includes('per_day') ||
    lower.includes('daily quota') ||
    lower.includes('daily limit') ||
    lower.includes('requestsperday') ||
    lower.includes('quota exhausted');

  if (looksLikeDailyQuota) {
    return new GeminiApiError({
      message:
        'The AI service has reached its available daily free-tier quota. Please try again after the quota resets.',
      kind: 'quota_exhausted',
      statusCode: 429,
      retryable: false,
      quotaExhausted: true,
      retryAfterSeconds,
    });
  }

  // Temporary rate limit / 429 / resource exhausted (retry with backoff + jitter)
  if (
    status === 429 ||
    lower.includes('resource_exhausted') ||
    lower.includes('too many requests') ||
    lower.includes('rate limit') ||
    lower.includes('429')
  ) {
    return new GeminiApiError({
      message: retryAfterSeconds
        ? `Gemini API rate limit reached. Please retry in about ${retryAfterSeconds} seconds.`
        : 'Gemini API rate limit reached. Please wait a moment and try again.',
      kind: 'rate_limited',
      statusCode: 429,
      retryable: true,
      retryAfterSeconds,
    });
  }

  // Model unavailable / 404 (fail fast, never silently switch models)
  if (
    status === 404 ||
    lower.includes('not_found') ||
    (lower.includes('model') && lower.includes('not found')) ||
    lower.includes('model is not available') ||
    lower.includes('unsupported model')
  ) {
    return new GeminiApiError({
      message: `${label} failed because the configured Gemini model is unavailable for this API key or endpoint.`,
      kind: 'model_unavailable',
      statusCode: 404,
      retryable: false,
    });
  }

  // Timeout
  if (lower.includes('timed out') || lower.includes('timeout') || status === 504) {
    return new GeminiApiError({
      message: `${label} timed out. Please retry.`,
      kind: 'timeout',
      statusCode: 504,
      retryable: true,
    });
  }

  // Schema / JSON validation errors
  if (lower.includes('schema validation') || lower.includes('malformed json') || lower.includes('empty json')) {
    return new GeminiApiError({
      message: `${label} returned an unexpected format. Please retry.`,
      kind: 'validation_error',
      statusCode: 502,
      retryable: false,
    });
  }

  // Transient upstream 503/500 errors
  const transient = status === 503 || status === 500 || status === 502 || lower.includes('unavailable') || lower.includes('overloaded');
  return new GeminiApiError({
    message: transient
      ? `${label} is temporarily unavailable. Please retry in a moment.`
      : `${label} failed. Please retry.`,
    kind: 'provider_error',
    statusCode: transient ? 503 : 502,
    retryable: transient,
  });
}

interface CacheEntry<T> {
  value: T;
  expiresAt: number;
}

interface QueueTask {
  run: () => Promise<void>;
}

export interface GeminiMetricsSnapshot {
  config: {
    maxConcurrency: number;
    minIntervalMs: number;
    maxRetries: number;
    doubtBatchSize: number;
    doubtBatchWaitMs: number;
  };
  totals: {
    requests: number;
    succeeded: number;
    failed: number;
    rateLimits: number;
    quotaExhausted: number;
    retries: number;
    cacheHits: number;
    cacheMisses: number;
    dedupHits: number;
  };
  byOperation: Record<string, {
    requests: number;
    succeeded: number;
    failed: number;
    cacheHits: number;
    cacheMisses: number;
    rateLimits: number;
    avgDurationMs: number;
  }>;
  queueDepth: number;
  activeCount: number;
  cacheSize: number;
  dailyQuotaBlockedUntil: string | null;
}

export interface GeminiQueueOptions {
  config?: Partial<GeminiQueueConfig>;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
  random?: () => number;
  quietLogs?: boolean;
}

export class GeminiRequestManager {
  private readonly config: GeminiQueueConfig;
  private readonly sleepFn: (ms: number) => Promise<void>;
  private readonly nowFn: () => number;
  private readonly randomFn: () => number;
  private readonly quietLogs: boolean;

  private readonly queue: QueueTask[] = [];
  private activeCount = 0;
  private lastDispatchAt = 0;
  private dailyQuotaBlockedUntilMs = 0;

  private readonly cache = new Map<string, CacheEntry<unknown>>();
  private readonly inFlight = new Map<string, Promise<unknown>>();

  private totals = {
    requests: 0,
    succeeded: 0,
    failed: 0,
    rateLimits: 0,
    quotaExhausted: 0,
    retries: 0,
    cacheHits: 0,
    cacheMisses: 0,
    dedupHits: 0,
  };
  private byOp = new Map<string, {
    requests: number;
    succeeded: number;
    failed: number;
    cacheHits: number;
    cacheMisses: number;
    rateLimits: number;
    totalDurationMs: number;
  }>();

  constructor(options: GeminiQueueOptions = {}) {
    this.config = { ...loadGeminiQueueConfig(), ...(options.config ?? {}) };
    this.sleepFn = options.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
    this.nowFn = options.now ?? (() => Date.now());
    this.randomFn = options.random ?? (() => Math.random());
    this.quietLogs = Boolean(options.quietLogs);
  }

  getConfig(): GeminiQueueConfig {
    return { ...this.config };
  }

  private getOpStats(op: string) {
    let entry = this.byOp.get(op);
    if (!entry) {
      entry = {
        requests: 0,
        succeeded: 0,
        failed: 0,
        cacheHits: 0,
        cacheMisses: 0,
        rateLimits: 0,
        totalDurationMs: 0,
      };
      this.byOp.set(op, entry);
    }
    return entry;
  }

  private logEvent(info: Record<string, unknown>): void {
    if (this.quietLogs) return;
    console.info('[gemini]', JSON.stringify(info));
  }

  private pruneCache(now: number): void {
    for (const [key, entry] of this.cache.entries()) {
      if (entry.expiresAt <= now) {
        this.cache.delete(key);
      }
    }
    while (this.cache.size >= this.config.cacheMaxEntries) {
      const oldestKey = this.cache.keys().next().value;
      if (!oldestKey) break;
      this.cache.delete(oldestKey);
    }
  }

  private scheduleDispatch(): void {
    while (this.activeCount < this.config.maxConcurrency && this.queue.length > 0) {
      const task = this.queue.shift();
      if (!task) break;
      this.activeCount += 1;
      task.run().finally(() => {
        this.activeCount -= 1;
        this.scheduleDispatch();
      });
    }
  }

  private enqueue<T>(fn: () => Promise<T>): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      this.queue.push({
        run: async () => {
          const waitMs = Math.max(0, this.lastDispatchAt + this.config.minIntervalMs - this.nowFn());
          if (waitMs > 0) {
            await this.sleepFn(waitMs);
          }
          this.lastDispatchAt = this.nowFn();
          try {
            const result = await fn();
            resolve(result);
          } catch (err) {
            reject(err);
          }
        },
      });
      this.scheduleDispatch();
    });
  }

  private computeBackoffMs(attempt: number, retryAfterSeconds?: number): number {
    if (retryAfterSeconds && retryAfterSeconds > 0) {
      const cappedSec = Math.min(retryAfterSeconds, 60);
      return cappedSec * 1000 + Math.floor(this.randomFn() * 350);
    }
    const exp = Math.min(this.config.retryMaxMs, this.config.retryBaseMs * 2 ** (attempt - 1));
    const jitter = Math.floor(this.randomFn() * Math.max(200, exp * 0.25));
    return exp + jitter;
  }

  private checkDailyQuotaBreaker(): void {
    const now = this.nowFn();
    if (this.dailyQuotaBlockedUntilMs > now) {
      const retryAfterSeconds = Math.max(1, Math.ceil((this.dailyQuotaBlockedUntilMs - now) / 1000));
      throw new GeminiApiError({
        message:
          'The AI service has reached its available daily free-tier quota. Please try again after the quota resets.',
        kind: 'quota_exhausted',
        statusCode: 429,
        retryable: false,
        quotaExhausted: true,
        retryAfterSeconds,
      });
    }
  }

  private async runWithTimeoutAndRetry<T>(params: {
    operation: string;
    label: string;
    execute: () => Promise<T>;
  }): Promise<T> {
    const opStats = this.getOpStats(params.operation);
    const startMs = this.nowFn();
    let lastError: GeminiApiError | null = null;

    const maxAttempts = this.config.maxRetries + 1;
    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      this.checkDailyQuotaBreaker();
      this.totals.requests += 1;
      opStats.requests += 1;

      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        const result = await Promise.race([
          params.execute(),
          new Promise<never>((_, reject) => {
            timer = setTimeout(() => {
              reject(new Error(`${params.label} timed out after ${Math.round(this.config.requestTimeoutMs / 1000)}s`));
            }, this.config.requestTimeoutMs);
          }),
        ]);
        const durationMs = this.nowFn() - startMs;
        this.totals.succeeded += 1;
        opStats.succeeded += 1;
        opStats.totalDurationMs += durationMs;
        this.logEvent({
          op: params.operation,
          status: 'ok',
          attempts: attempt,
          durationMs,
          cache: 'miss',
        });
        return result;
      } catch (err) {
        const classified = classifyGeminiError(err, params.label);
        lastError = classified;

        if (classified.kind === 'rate_limited') {
          this.totals.rateLimits += 1;
          opStats.rateLimits += 1;
        }
        if (classified.kind === 'quota_exhausted') {
          this.totals.quotaExhausted += 1;
          const cooldownMs = classified.retryAfterSeconds
            ? Math.max(this.config.dailyQuotaCooldownMs, classified.retryAfterSeconds * 1000)
            : this.config.dailyQuotaCooldownMs;
          this.dailyQuotaBlockedUntilMs = this.nowFn() + cooldownMs;
          this.totals.failed += 1;
          opStats.failed += 1;
          this.logEvent({
            op: params.operation,
            status: 'error',
            kind: classified.kind,
            attempts: attempt,
            durationMs: this.nowFn() - startMs,
            quotaBlockedUntil: new Date(this.dailyQuotaBlockedUntilMs).toISOString(),
          });
          throw classified;
        }

        const shouldRetry = classified.retryable && attempt < maxAttempts;
        if (!shouldRetry) {
          const durationMs = this.nowFn() - startMs;
          this.totals.failed += 1;
          opStats.failed += 1;
          opStats.totalDurationMs += durationMs;
          this.logEvent({
            op: params.operation,
            status: 'error',
            kind: classified.kind,
            attempts: attempt,
            durationMs,
          });
          throw classified;
        }

        this.totals.retries += 1;
        const waitMs = this.computeBackoffMs(attempt, classified.retryAfterSeconds);
        this.logEvent({
          op: params.operation,
          status: 'retry',
          kind: classified.kind,
          attempt,
          waitMs,
        });
        await this.sleepFn(waitMs);
      } finally {
        if (timer) clearTimeout(timer);
      }
    }

    throw (
      lastError ??
      new GeminiApiError({
        message: `${params.label} failed after retries. Please try again later.`,
        kind: 'provider_error',
        statusCode: 502,
        retryable: false,
      })
    );
  }

  async executeCached<T>(params: {
    operation: string;
    label: string;
    cacheKey: string;
    ttlMs: number;
    bypassCache?: boolean;
    execute: () => Promise<T>;
  }): Promise<{ value: T; cacheHit: boolean; deduped: boolean }> {
    const opStats = this.getOpStats(params.operation);
    const now = this.nowFn();

    if (!params.bypassCache) {
      const cached = this.cache.get(params.cacheKey);
      if (cached && cached.expiresAt > now) {
        this.totals.cacheHits += 1;
        opStats.cacheHits += 1;
        this.logEvent({ op: params.operation, status: 'ok', cache: 'hit', durationMs: 0 });
        return { value: cached.value as T, cacheHit: true, deduped: false };
      }
      if (cached) {
        this.cache.delete(params.cacheKey);
      }
    }

    const existingInFlight = this.inFlight.get(params.cacheKey);
    if (existingInFlight && !params.bypassCache) {
      this.totals.dedupHits += 1;
      this.logEvent({ op: params.operation, status: 'ok', cache: 'dedup', durationMs: 0 });
      const value = (await existingInFlight) as T;
      return { value, cacheHit: false, deduped: true };
    }

    this.totals.cacheMisses += 1;
    opStats.cacheMisses += 1;

    const promise = this.enqueue(() =>
      this.runWithTimeoutAndRetry({
        operation: params.operation,
        label: params.label,
        execute: params.execute,
      })
    ).then((value) => {
      this.pruneCache(this.nowFn());
      this.cache.set(params.cacheKey, {
        value,
        expiresAt: this.nowFn() + params.ttlMs,
      });
      return value;
    });

    if (!params.bypassCache) {
      this.inFlight.set(params.cacheKey, promise);
    }

    try {
      const value = await promise;
      return { value, cacheHit: false, deduped: false };
    } finally {
      if (!params.bypassCache && this.inFlight.get(params.cacheKey) === promise) {
        this.inFlight.delete(params.cacheKey);
      }
    }
  }

  getCached<T>(cacheKey: string, operation?: string): { hit: true; value: T } | { hit: false } {
    const now = this.nowFn();
    const cached = this.cache.get(cacheKey);
    if (cached && cached.expiresAt > now) {
      this.totals.cacheHits += 1;
      if (operation) {
        this.getOpStats(operation).cacheHits += 1;
        this.logEvent({ op: operation, status: 'ok', cache: 'hit', durationMs: 0 });
      }
      return { hit: true, value: cached.value as T };
    }
    if (cached) {
      this.cache.delete(cacheKey);
    }
    return { hit: false };
  }

  setCached<T>(cacheKey: string, value: T, ttlMs: number): void {
    const now = this.nowFn();
    this.pruneCache(now);
    this.cache.set(cacheKey, {
      value,
      expiresAt: now + ttlMs,
    });
  }

  getMetrics(): GeminiMetricsSnapshot {
    const byOperation: GeminiMetricsSnapshot['byOperation'] = {};
    for (const [op, stats] of this.byOp.entries()) {
      const completed = stats.succeeded + stats.failed;
      byOperation[op] = {
        requests: stats.requests,
        succeeded: stats.succeeded,
        failed: stats.failed,
        cacheHits: stats.cacheHits,
        cacheMisses: stats.cacheMisses,
        rateLimits: stats.rateLimits,
        avgDurationMs: completed > 0 ? Math.round(stats.totalDurationMs / completed) : 0,
      };
    }

    return {
      config: {
        maxConcurrency: this.config.maxConcurrency,
        minIntervalMs: this.config.minIntervalMs,
        maxRetries: this.config.maxRetries,
        doubtBatchSize: this.config.doubtBatchSize,
        doubtBatchWaitMs: this.config.doubtBatchWaitMs,
      },
      totals: { ...this.totals },
      byOperation,
      queueDepth: this.queue.length,
      activeCount: this.activeCount,
      cacheSize: this.cache.size,
      dailyQuotaBlockedUntil:
        this.dailyQuotaBlockedUntilMs > this.nowFn()
          ? new Date(this.dailyQuotaBlockedUntilMs).toISOString()
          : null,
    };
  }
}

export const geminiManager = new GeminiRequestManager();
