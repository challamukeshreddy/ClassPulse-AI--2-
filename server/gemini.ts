import { GoogleGenAI } from '@google/genai';
import type { z } from 'zod';
import {
  aiReportResponseSchema,
  cleanedDoubtBatchResponseSchema,
  compareVerdictResponseSchema,
  generatedQuizResponseSchema,
  groupDoubtsResponseSchema,
} from './validation.ts';
import {
  GeminiApiError,
  geminiManager,
  stableCacheKey,
} from './geminiQueue.ts';

/**
 * ClassPulse AI — Centralized Server-Side Gemini Service
 *
 * All Gemini API calls flow through this module and geminiManager:
 * - Single shared GoogleGenAI client instance (never re-created per request).
 * - Conservative free-tier concurrency queue + inter-request spacing.
 * - Controlled exponential backoff + jitter on temporary 429s; Retry-After honored.
 * - Daily quota circuit-breaker (fails fast without repeated retries).
 * - TTL caching + in-flight deduplication keyed by SHA-256 of normalized inputs.
 * - Micro-batched bilingual doubt cleanup (raw doubts are never logged or persisted).
 * - Compact prompts + per-operation max_output_tokens limits.
 * - Model selection centralized: 'gemini-3.1-flash-lite' (15 RPM / 250k TPM / 500 RPD free tier)
 *   with store: false and no silent fallback to another model.
 */

export const GEMINI_MODEL = process.env.GEMINI_MODEL?.trim() || 'gemini-3.1-flash-lite';

const CACHE_TTL_MS = {
  quiz: 30 * 60 * 1000, // 30 minutes
  doubt: 15 * 60 * 1000, // 15 minutes
  groupDoubts: 15 * 60 * 1000, // 15 minutes
  report: 15 * 60 * 1000, // 15 minutes
  comparison: 15 * 60 * 1000, // 15 minutes
} as const;

let sharedClient: GoogleGenAI | null = null;
let sharedClientKey: string | null = null;

function getAiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    throw new GeminiApiError({
      message: 'GEMINI_API_KEY is not configured. Please check your server environment variables.',
      kind: 'auth_error',
      statusCode: 403,
      retryable: false,
    });
  }
  if (!sharedClient || sharedClientKey !== apiKey) {
    sharedClient = new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: { 'User-Agent': 'aistudio-build' },
        // Disable SDK-internal retries so geminiManager enforces a single controlled
        // retry budget, respects Retry-After, and fails fast on daily quota exhaustion.
        retryOptions: { attempts: 1 },
      },
    });
    sharedClientKey = apiKey;
  }
  return sharedClient;
}

async function callStructuredGemini<T>(params: {
  label: string;
  systemInstruction: string;
  input: string;
  schema: Record<string, unknown>;
  validator: z.ZodType<T>;
  maxOutputTokens: number;
  thinkingLevel?: 'minimal' | 'low' | 'medium';
}): Promise<T> {
  const ai = getAiClient();
  let interaction;
  try {
    interaction = await ai.interactions.create(
      {
        model: GEMINI_MODEL,
        system_instruction: params.systemInstruction,
        input: params.input,
        store: false,
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: params.schema,
        },
        generation_config: {
          thinking_level: params.thinkingLevel ?? 'low',
          max_output_tokens: params.maxOutputTokens,
        },
      },
      { maxRetries: 0 }
    );
  } catch (err) {
    const status = (err as { status?: number; statusCode?: number })?.status
      ?? (err as { status?: number; statusCode?: number })?.statusCode;
    const msg = err instanceof Error ? err.message : String(err);
    if (status === 404 || msg.toLowerCase().includes('not_found')) {
      throw new GeminiApiError({
        message: `Configured model "${GEMINI_MODEL}" is unavailable for this API key or endpoint. No fallback model was used.`,
        kind: 'model_unavailable',
        statusCode: 404,
        retryable: false,
      });
    }
    throw err;
  }

  const rawText = interaction.output_text?.trim();
  if (!rawText) {
    throw new Error('Model returned an empty JSON response.');
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    throw new Error('Model returned malformed JSON that could not be parsed.');
  }

  const checked = params.validator.safeParse(parsed);
  if (!checked.success) {
    throw new Error(
      `Model response failed schema validation: ${checked.error.issues[0]?.message || 'invalid shape'}`
    );
  }
  return checked.data;
}

function normalizeText(value: string): string {
  return value.trim().replace(/\s+/g, ' ').toLowerCase();
}

/**
 * Function 1: Generate ALL N (1-10) MCQs (question, 4 options, answer, explanation, conceptTag, difficulty)
 * in a SINGLE structured Gemini request, cached by normalized session/topic configuration.
 */
export async function generateQuiz(input: {
  subject: string;
  topic: string;
  questionCount: number;
  learningMaterial?: string;
  isFollowUp?: boolean;
  previousConcepts?: string[];
  forceRegenerate?: boolean;
}) {
  const count = Math.min(10, Math.max(1, Math.round(input.questionCount || 5)));
  const material = (input.learningMaterial || '').trim().slice(0, 3000);
  const concepts = (input.previousConcepts || []).map((c) => c.trim()).filter(Boolean);

  const cacheKey = stableCacheKey('generateQuiz', {
    subject: normalizeText(input.subject),
    topic: normalizeText(input.topic),
    count,
    material: normalizeText(material),
    isFollowUp: Boolean(input.isFollowUp),
    previousConcepts: concepts.map(normalizeText).sort(),
  });

  const followUpNote = input.isFollowUp
    ? `Follow-up recovery quiz: write ${count} fresh questions testing these concepts: ${concepts.join(', ') || input.topic}.`
    : 'Progress from easy to medium/hard.';

  const materialNote = material ? `\nNotes: ${material}` : '';
  // Measured ~755 total tokens (569 output + 108 thought) for 5 MCQs on gemini-3.1-flash-lite.
  const maxOutputTokens = Math.min(3600, Math.max(700, count * 240 + 250));

  const { value, cacheHit, deduped } = await geminiManager.executeCached({
    operation: 'generateQuiz',
    label: 'Quiz generation',
    cacheKey,
    ttlMs: CACHE_TTL_MS.quiz,
    bypassCache: Boolean(input.forceRegenerate),
    execute: async () => {
      const result = await callStructuredGemini({
        label: 'Quiz generation',
        systemInstruction: `Generate exactly ${count} diagnostic MCQs as JSON. Each needs: question, 4 distinct options, 0-based correctAnswerIndex, concise 1-sentence explanation, 2-3 word conceptTag, and difficulty ("easy"|"medium"|"hard").`,
        input: `Subject: ${input.subject}\nTopic: ${input.topic}\nCount: ${count}\n${followUpNote}${materialNote}`,
        maxOutputTokens,
        validator: generatedQuizResponseSchema,
        schema: {
          type: 'object',
          properties: {
            questions: {
              type: 'array',
              minItems: count,
              maxItems: count,
              items: {
                type: 'object',
                properties: {
                  question: { type: 'string' },
                  options: {
                    type: 'array',
                    minItems: 4,
                    maxItems: 4,
                    items: { type: 'string' },
                  },
                  correctAnswerIndex: { type: 'integer', minimum: 0, maximum: 3 },
                  explanation: { type: 'string' },
                  conceptTag: { type: 'string' },
                  difficulty: { type: 'string', enum: ['easy', 'medium', 'hard'] },
                },
                required: ['question', 'options', 'correctAnswerIndex', 'explanation', 'conceptTag', 'difficulty'],
              },
            },
          },
          required: ['questions'],
        },
      });

      if (result.questions.length !== count) {
        throw new Error(`Quiz generation returned ${result.questions.length} questions instead of ${count}. Please retry.`);
      }
      return result;
    },
  });

  return { ...value, cacheHit, deduped };
}

export interface CleanedDoubtItem {
  cleanedDoubt: string;
  englishVersion: string;
  language: string;
  redactedSomething: boolean;
  unsure: boolean;
  concept: string;
  topicTag: string;
}

/**
 * Cleans 1..10 raw student doubts in a SINGLE Gemini request.
 * Raw student doubts are never logged or saved to Firestore.
 */
export async function cleanDoubtBatch(input: { topic: string; rawDoubts: string[] }): Promise<CleanedDoubtItem[]> {
  const items = input.rawDoubts.map((d) => d.trim());
  if (items.length === 0) return [];

  const maxOutputTokens = Math.min(2200, Math.max(260, items.length * 220));
  const cacheKey = stableCacheKey('cleanDoubtBatch', {
    topic: normalizeText(input.topic),
    doubts: items.map(normalizeText),
  });

  const { value } = await geminiManager.executeCached({
    operation: 'cleanDoubtBatch',
    label: 'Doubt privacy cleanup',
    cacheKey,
    ttlMs: CACHE_TTL_MS.doubt,
    execute: async () => {
      const result = await callStructuredGemini({
        label: 'Doubt privacy cleanup',
        thinkingLevel: 'minimal',
        systemInstruction: [
          'Privacy-first bilingual doubt cleaner for English, Telugu, and mixed Telugu-English.',
          'Return one result per input item preserving exact index (0..N-1):',
          '- language: "English", "Telugu", or "Telugu-English".',
          '- Remove names, roll numbers, phone numbers, emails, seat/location/appearance clues. Set redactedSomething=true if anything was removed.',
          '- cleanedDoubt: clear respectful question keeping original language/script.',
          '- englishVersion: accurate English translation.',
          '- concept: short 2-3 word topic tag (e.g. "Base Case", "Call Stack").',
          '- unsure: true if ambiguous/incomplete.',
        ].join('\n'),
        input: JSON.stringify({
          topic: input.topic,
          items: items.map((text, index) => ({ index, text })),
        }),
        maxOutputTokens,
        validator: cleanedDoubtBatchResponseSchema,
        schema: {
          type: 'object',
          properties: {
            results: {
              type: 'array',
              minItems: items.length,
              maxItems: items.length,
              items: {
                type: 'object',
                properties: {
                  index: { type: 'integer', minimum: 0 },
                  cleanedDoubt: { type: 'string' },
                  englishVersion: { type: 'string' },
                  language: { type: 'string' },
                  redactedSomething: { type: 'boolean' },
                  unsure: { type: 'boolean' },
                  concept: { type: 'string' },
                },
                required: ['index', 'cleanedDoubt', 'englishVersion', 'language', 'redactedSomething', 'unsure', 'concept'],
              },
            },
          },
          required: ['results'],
        },
      });

      const byIndex = new Map<number, CleanedDoubtItem>();
      for (const r of result.results) {
        byIndex.set(r.index, {
          cleanedDoubt: r.cleanedDoubt,
          englishVersion: r.englishVersion,
          language: r.language,
          redactedSomething: r.redactedSomething,
          unsure: r.unsure,
          concept: r.concept,
          topicTag: r.concept,
        });
      }

      const ordered: CleanedDoubtItem[] = [];
      for (let i = 0; i < items.length; i += 1) {
        const entry = byIndex.get(i) ?? (result.results[i]
          ? {
              cleanedDoubt: result.results[i].cleanedDoubt,
              englishVersion: result.results[i].englishVersion,
              language: result.results[i].language,
              redactedSomething: result.results[i].redactedSomething,
              unsure: result.results[i].unsure,
              concept: result.results[i].concept,
              topicTag: result.results[i].concept,
            }
          : undefined);
        if (!entry) {
          throw new Error('Model response failed schema validation: missing doubt batch item.');
        }
        ordered.push(entry);
      }
      return ordered;
    },
  });

  return value;
}

/**
 * In-memory micro-batching queue for concurrent /api/ai/clean-doubt calls.
 * Collects doubts arriving within GEMINI_DOUBT_BATCH_WAIT_MS (up to GEMINI_DOUBT_BATCH_SIZE)
 * for the same topic and processes them in ONE Gemini call, reducing free-tier RPM spikes.
 */
interface PendingDoubtEntry {
  rawDoubt: string;
  normalizedRaw: string;
  singleCacheKey: string;
  waiters: {
    resolve: (result: CleanedDoubtItem) => void;
    reject: (err: unknown) => void;
  }[];
}

const pendingDoubtBatches = new Map<string, {
  topic: string;
  entries: PendingDoubtEntry[];
  timer: ReturnType<typeof setTimeout> | null;
}>();

function flushDoubtBatch(topicKey: string): void {
  const bucket = pendingDoubtBatches.get(topicKey);
  if (!bucket || bucket.entries.length === 0) return;
  if (bucket.timer) {
    clearTimeout(bucket.timer);
    bucket.timer = null;
  }
  const entries = bucket.entries.splice(0, geminiManager.getConfig().doubtBatchSize);
  if (bucket.entries.length === 0) {
    pendingDoubtBatches.delete(topicKey);
  } else {
    bucket.timer = setTimeout(() => flushDoubtBatch(topicKey), geminiManager.getConfig().doubtBatchWaitMs);
  }

  cleanDoubtBatch({
    topic: bucket.topic,
    rawDoubts: entries.map((e) => e.rawDoubt),
  })
    .then((results) => {
      entries.forEach((entry, idx) => {
        const cleaned = results[idx];
        if (cleaned) {
          geminiManager.setCached(entry.singleCacheKey, cleaned, CACHE_TTL_MS.doubt);
          for (const w of entry.waiters) w.resolve(cleaned);
        } else {
          const err = new Error('Doubt cleanup returned incomplete batch result. Please retry.');
          for (const w of entry.waiters) w.reject(err);
        }
      });
    })
    .catch((err) => {
      entries.forEach((entry) => {
        for (const w of entry.waiters) w.reject(err);
      });
    });
}

/**
 * Function 2: Clean, de-identify, translate (Telugu/English/mixed), and classify a student doubt.
 * Checks TTL cache outside the queue (avoiding re-entrant deadlock when maxConcurrency=1),
 * deduplicates identical pending doubts, and micro-batches concurrent submissions into ONE Gemini call.
 */
export async function cleanDoubt(input: { rawDoubt: string; topic: string }): Promise<CleanedDoubtItem> {
  const cleanedRaw = input.rawDoubt.trim();
  const topicKey = normalizeText(input.topic);
  const normalizedRaw = normalizeText(cleanedRaw);
  const singleCacheKey = stableCacheKey('cleanDoubtSingle', {
    topic: topicKey,
    raw: normalizedRaw,
  });

  // Fast cache check outside the concurrency queue (prevents re-entrant deadlock)
  const cached = geminiManager.getCached<CleanedDoubtItem>(singleCacheKey, 'cleanDoubt');
  if (cached.hit) {
    return cached.value;
  }

  return new Promise<CleanedDoubtItem>((resolve, reject) => {
    const cfg = geminiManager.getConfig();
    let bucket = pendingDoubtBatches.get(topicKey);
    if (!bucket) {
      bucket = { topic: input.topic, entries: [], timer: null };
      pendingDoubtBatches.set(topicKey, bucket);
    }

    // Deduplicate identical doubts already queued in this batch window
    const existing = bucket.entries.find((e) => e.normalizedRaw === normalizedRaw);
    if (existing) {
      existing.waiters.push({ resolve, reject });
      return;
    }

    bucket.entries.push({
      rawDoubt: cleanedRaw,
      normalizedRaw,
      singleCacheKey,
      waiters: [{ resolve, reject }],
    });

    if (bucket.entries.length >= cfg.doubtBatchSize || cfg.doubtBatchWaitMs === 0) {
      flushDoubtBatch(topicKey);
    } else if (!bucket.timer) {
      bucket.timer = setTimeout(() => flushDoubtBatch(topicKey), cfg.doubtBatchWaitMs);
    }
  });
}

/**
 * Function 3: Semantically group privacy-cleaned doubts into confusion clusters.
 * Cached by topic + exact normalized doubt list so repeated clicks never re-call Gemini.
 */
export async function groupDoubts(input: {
  topic: string;
  doubts: { englishVersion: string; language?: string; concept?: string }[];
  forceRefresh?: boolean;
}) {
  const normalizedDoubts = input.doubts.map((d) => ({
    text: d.englishVersion.trim(),
    concept: (d.concept || '').trim(),
  }));

  const cacheKey = stableCacheKey('groupDoubts', {
    topic: normalizeText(input.topic),
    doubts: normalizedDoubts
      .map((d) => `${normalizeText(d.text)}|${normalizeText(d.concept)}`)
      .sort(),
  });

  const maxOutputTokens = Math.min(2048, Math.max(550, normalizedDoubts.length * 95 + 250));

  const { value, cacheHit, deduped } = await geminiManager.executeCached({
    operation: 'groupDoubts',
    label: 'Semantic doubt grouping',
    cacheKey,
    ttlMs: CACHE_TTL_MS.groupDoubts,
    bypassCache: Boolean(input.forceRefresh),
    execute: async () => {
      const result = await callStructuredGemini({
        label: 'Semantic doubt grouping',
        systemInstruction: [
          'Group anonymous student doubts semantically by underlying confusion.',
          'Rules: every input doubt belongs to exactly one cluster (sum of doubtCount equals totalDoubts). Never invent doubts. Rank highest doubtCount first.',
          'Each cluster needs: topic, doubtCount, representativeDoubts (1-2 verbatim excerpts), misconception, confusionReason. Put vague/off-topic doubts in "Other / Needs Review".',
        ].join('\n'),
        input: JSON.stringify({
          topic: input.topic,
          totalDoubts: normalizedDoubts.length,
          doubts: normalizedDoubts.map((d, idx) => ({
            id: idx + 1,
            text: d.text,
            hint: d.concept,
          })),
        }),
        maxOutputTokens,
        validator: groupDoubtsResponseSchema,
        schema: {
          type: 'object',
          properties: {
            clusters: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  topic: { type: 'string' },
                  doubtCount: { type: 'integer', minimum: 1 },
                  representativeDoubts: {
                    type: 'array',
                    minItems: 1,
                    maxItems: 2,
                    items: { type: 'string' },
                  },
                  misconception: { type: 'string' },
                  confusionReason: { type: 'string' },
                },
                required: ['topic', 'doubtCount', 'representativeDoubts', 'misconception', 'confusionReason'],
              },
            },
          },
          required: ['clusters'],
        },
      });

      const sorted = [...result.clusters].sort((a, b) => b.doubtCount - a.doubtCount);
      return { clusters: sorted };
    },
  });

  return { ...value, cacheHit, deduped };
}

/**
 * Function 4: Interpret app-calculated statistics, grouped doubt clusters, and privacy-filtered doubts
 * into a concise 5-minute AI teacher report. Cached against exact stats & doubts hash.
 */
export async function analyzeSession(input: {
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
  groupedDoubts?: {
    topic: string;
    doubtCount: number;
    representativeDoubts: string[];
    misconception: string;
    confusionReason: string;
  }[];
}) {
  const { forceRefresh, ...payload } = input;
  const cacheKey = stableCacheKey('analyzeSession', payload);

  const { value, cacheHit, deduped } = await geminiManager.executeCached({
    operation: 'analyzeSession',
    label: 'AI teacher report',
    cacheKey,
    ttlMs: CACHE_TTL_MS.report,
    bypassCache: Boolean(forceRefresh),
    execute: () =>
      callStructuredGemini({
        label: 'AI teacher report',
        systemInstruction: [
          'Instructional coach turning calculated quiz stats and privacy-approved doubts into a concise 5-minute teacher report.',
          'Rules: never alter or invent numbers; call doubts "doubt submissions" (never unique students); use grounded language; cite only verbatim sampleDoubts from input.',
          'Fields: twoMinuteBrief (2-4 sentences), topConfusingTopics (<=4), weakQuizConcepts (exact correctPercentage), overallClassUnderstanding (1-2 sentences), revisionPlan (3-4 steps totaling ~10-15 min), nextClassSuggestion.',
        ].join('\n'),
        input: JSON.stringify(payload),
        maxOutputTokens: 1500,
        validator: aiReportResponseSchema,
        schema: {
          type: 'object',
          properties: {
            twoMinuteBrief: { type: 'string' },
            topConfusingTopics: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  topic: { type: 'string' },
                  doubtCount: { type: 'integer', minimum: 0 },
                  sampleDoubts: { type: 'array', items: { type: 'string' }, maxItems: 2 },
                  misconception: { type: 'string' },
                  suggestion: { type: 'string' },
                },
                required: ['topic', 'doubtCount', 'sampleDoubts', 'misconception', 'suggestion'],
              },
            },
            weakQuizConcepts: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  concept: { type: 'string' },
                  correctPercentage: { type: 'number', minimum: 0, maximum: 100 },
                  explanation: { type: 'string' },
                },
                required: ['concept', 'correctPercentage', 'explanation'],
              },
            },
            overallClassUnderstanding: { type: 'string' },
            revisionPlan: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  duration: { type: 'string' },
                  topic: { type: 'string' },
                  teachingActivity: { type: 'string' },
                },
                required: ['duration', 'topic', 'teachingActivity'],
              },
            },
            nextClassSuggestion: { type: 'string' },
          },
          required: [
            'twoMinuteBrief',
            'topConfusingTopics',
            'weakQuizConcepts',
            'overallClassUnderstanding',
            'revisionPlan',
            'nextClassSuggestion',
          ],
        },
      }),
  });

  return { report: value, cacheHit, deduped };
}

/**
 * Function 5: Generate a concise Learning Recovery Loop verdict comparing Class 1 vs Class 2.
 */
export async function compareSessionResults(input: {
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
}) {
  const { forceRefresh, ...payload } = input;
  const cacheKey = stableCacheKey('compareSessions', payload);

  const { value, cacheHit, deduped } = await geminiManager.executeCached({
    operation: 'compareSessions',
    label: 'Follow-up comparison verdict',
    cacheKey,
    ttlMs: CACHE_TTL_MS.comparison,
    bypassCache: Boolean(forceRefresh),
    execute: () =>
      callStructuredGemini({
        label: 'Follow-up comparison verdict',
        systemInstruction: [
          'Compare Class 1 vs follow-up Class 2 honestly using only provided stats.',
          'Explicitly mention n1 and n2 without claiming statistical proof. Return verdict (1 sentence) and summary (2-3 sentences: biggest gain, remaining gap, takeaway).',
        ].join('\n'),
        input: JSON.stringify(payload),
        maxOutputTokens: 420,
        validator: compareVerdictResponseSchema,
        schema: {
          type: 'object',
          properties: {
            verdict: { type: 'string' },
            summary: { type: 'string' },
          },
          required: ['verdict', 'summary'],
        },
      }),
  });

  return { ...value, cacheHit, deduped };
}

export { geminiManager, GeminiApiError };
