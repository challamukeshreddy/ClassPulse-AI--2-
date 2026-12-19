import { GoogleGenAI } from '@google/genai';
import {
  aiReportResponseSchema,
  cleanedDoubtResponseSchema,
  compareVerdictResponseSchema,
  generatedQuizResponseSchema,
  groupDoubtsResponseSchema,
} from './validation.ts';
import type { z } from 'zod';

/**
 * ClassPulse AI — Server-Side Gemini Integration
 *
 * All Gemini calls run strictly on the server via @google/genai Interactions API
 * (ai.interactions.create) using structured JSON output (response_format).
 *
 * Model selection: 'gemini-helium' (fast, structured JSON, reliable for classroom workflows).
 * Privacy: store: false is set on every call so student doubts and classroom prompts
 * are not retained server-side.
 *
 * Functions:
 * 1. generateQuiz(subject, topic, questionCount, learningMaterial, isFollowUp, previousConcepts)
 * 2. cleanDoubt(rawDoubt, topic)
 * 3. groupDoubts(cleanedDoubts, topic)
 * 4. analyzeSession(stats, doubts, groupedDoubts, topic, subject)
 * 5. compareSessionResults(topic, parentStats, followUpStats)
 */

const GEMINI_MODEL = 'gemini-helium';
const REQUEST_TIMEOUT_MS = 35_000;

let sharedClient: GoogleGenAI | null = null;

function getAiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    throw new Error(
      'GEMINI_API_KEY is not configured. Please check Settings > Secrets before running AI features.'
    );
  }
  if (!sharedClient) {
    sharedClient = new GoogleGenAI({
      apiKey,
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    });
  }
  return sharedClient;
}

function mapGeminiError(error: unknown, fallbackLabel: string): Error {
  const msg = error instanceof Error ? error.message : String(error);
  if (msg.includes('API_KEY_INVALID') || msg.includes('PERMISSION_DENIED') || msg.includes('403')) {
    return new Error(
      'Gemini API access failed. Please verify the GEMINI_API_KEY in Settings > Secrets.'
    );
  }
  if (msg.includes('RESOURCE_EXHAUSTED') || msg.includes('429')) {
    return new Error('Gemini API rate limit reached. Please wait a moment and try again.');
  }
  if (msg.includes('timed out')) {
    return new Error(`${fallbackLabel} timed out. Please retry.`);
  }
  return new Error(`${fallbackLabel} failed: ${msg}`);
}

async function runStructuredInteraction<T>(params: {
  label: string;
  systemInstruction: string;
  input: string;
  schema: Record<string, unknown>;
  validator: z.ZodType<T>;
}): Promise<T> {
  const ai = getAiClient();

  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeoutPromise = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      reject(new Error(`${params.label} timed out after ${REQUEST_TIMEOUT_MS / 1000}s`));
    }, REQUEST_TIMEOUT_MS);
  });

  try {
    const interaction = await Promise.race([
      ai.interactions.create({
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
          thinking_level: 'low',
        },
      }),
      timeoutPromise,
    ]);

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
  } catch (err) {
    throw mapGeminiError(err, params.label);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/**
 * Function 1: Generate N (1-10) topic-specific MCQs with explanations, concept tags, and difficulty.
 */
export async function generateQuiz(input: {
  subject: string;
  topic: string;
  questionCount: number;
  learningMaterial?: string;
  isFollowUp?: boolean;
  previousConcepts?: string[];
}) {
  const count = Math.min(10, Math.max(1, Math.round(input.questionCount || 5)));

  const followUpNote = input.isFollowUp
    ? `This is a FOLLOW-UP Learning Recovery quiz to measure whether understanding improved after revision. Write exactly ${count} fresh, conceptually parallel questions covering these key concepts: ${(input.previousConcepts || []).join(', ') || input.topic}. Do not repeat identical wording from an earlier quiz.`
    : 'Progress gently from foundational understanding (easy) to deeper conceptual reasoning (medium/hard).';

  const materialNote = input.learningMaterial?.trim()
    ? `\nTeacher's optional notes/material:\n${input.learningMaterial.trim().slice(0, 4000)}`
    : '';

  const result = await runStructuredInteraction({
    label: 'Quiz generation',
    systemInstruction: `You are an experienced educator designing crisp diagnostic multiple-choice questions for a live classroom quiz. Produce exactly ${count} unambiguous MCQs with exactly 4 distinct options each, one clearly correct answer (0-based correctAnswerIndex), a concise 1-2 sentence explanation, a short conceptTag (2-3 words, e.g., "Base Case", "Call Stack"), and difficulty ("easy", "medium", or "hard"). Output strictly valid JSON matching the schema.`,
    input: `Subject: ${input.subject}\nTopic: ${input.topic}\nNumber of questions: ${count}\n${followUpNote}${materialNote}`,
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
}

/**
 * Function 2: Clean, de-identify, translate (Telugu/English/mixed), and classify a student doubt.
 * Raw doubts are NEVER persisted to Firestore.
 */
export async function cleanDoubt(input: { rawDoubt: string; topic: string }) {
  const result = await runStructuredInteraction({
    label: 'Doubt privacy cleanup',
    systemInstruction: [
      'You are a privacy-first bilingual classroom doubt cleaner supporting English, Telugu, and mixed Telugu-English (Tenglish/Tanglish).',
      'For the given student doubt:',
      '1. Detect the language ("English", "Telugu", or "Telugu-English").',
      '2. Remove any personal names, roll numbers, phone numbers, emails, seat/location clues (e.g. "I sit near the window", "back bench red shirt"), or phrases revealing who the student is.',
      '3. Set redactedSomething to true if ANY identifying detail was removed or masked, otherwise false.',
      '4. Rewrite vague wording into a clear, respectful academic question WITHOUT changing the student’s intended meaning.',
      '5. Preserve the original language in cleanedDoubt (for Telugu script keep Telugu; for mixed keep natural mixed wording; for English keep English).',
      '6. Provide an accurate englishVersion translation.',
      '7. Assign a short 2-3 word concept name suitable for grouping similar doubts (e.g. "Base Case", "Call Stack", "Stack Overflow", "Time Complexity", "Tail Recursion").',
      '8. If the doubt is ambiguous, incomplete, or you are unsure of the intended meaning, set unsure to true rather than inventing meaning.',
      'Return strictly valid JSON matching the schema.',
    ].join('\n'),
    input: `Class topic: ${input.topic}\nRaw student doubt: ${input.rawDoubt}`,
    validator: cleanedDoubtResponseSchema,
    schema: {
      type: 'object',
      properties: {
        cleanedDoubt: { type: 'string' },
        englishVersion: { type: 'string' },
        language: { type: 'string' },
        redactedSomething: { type: 'boolean' },
        unsure: { type: 'boolean' },
        concept: { type: 'string' },
      },
      required: ['cleanedDoubt', 'englishVersion', 'language', 'redactedSomething', 'unsure', 'concept'],
    },
  });

  // Mirror concept into topicTag for backwards compatibility with existing analytics and Firestore rules
  return {
    ...result,
    topicTag: result.concept,
  };
}

/**
 * Function 3: Semantically group privacy-cleaned doubts into confusion clusters.
 * Ranked highest doubtCount to lowest; ambiguous entries placed in "Other / Needs Review".
 * Privacy Guard (< 3 doubt submissions) is enforced in server.ts before returning/saving.
 */
export async function groupDoubts(input: {
  topic: string;
  doubts: { englishVersion: string; language?: string; concept?: string }[];
}) {
  const result = await runStructuredInteraction({
    label: 'Semantic doubt grouping',
    systemInstruction: [
      'You are an academic analyst grouping anonymous, privacy-cleaned student doubts by underlying conceptual confusion.',
      'STRICT RULES:',
      '- Group similar doubts semantically even when phrased differently.',
      '- Count EVERY provided doubt in exactly one cluster so the sum of doubtCount equals the exact total number of input doubts.',
      '- Never invent or fabricate doubts that were not provided in the input.',
      '- Rank clusters from highest doubtCount to lowest.',
      '- For each cluster, pick up to 2 short representativeDoubts copied verbatim from the provided englishVersion values.',
      '- Write a concise misconception (what students likely misunderstand) and confusionReason (why this concept trips learners up). Use grounded language like "doubts suggest" rather than claiming certainty.',
      '- Place vague, off-topic, or ambiguous doubts into a cluster titled exactly "Other / Needs Review".',
      'Return strictly valid JSON matching the schema.',
    ].join('\n'),
    input: JSON.stringify(
      {
        topic: input.topic,
        totalDoubts: input.doubts.length,
        doubts: input.doubts.map((d, idx) => ({
          id: idx + 1,
          text: d.englishVersion,
          conceptHint: d.concept || '',
        })),
      },
      null,
      2
    ),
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

  // Sort deterministically highest to lowest
  const sorted = [...result.clusters].sort((a, b) => b.doubtCount - a.doubtCount);
  return { clusters: sorted };
}

/**
 * Function 4: Interpret app-calculated statistics, grouped doubt clusters, and privacy-filtered doubts
 * into a concise 5-minute AI teacher report.
 */
export async function analyzeSession(input: {
  topic: string;
  subject?: string;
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
  return runStructuredInteraction({
    label: 'AI teacher report',
    systemInstruction: [
      'You are a thoughtful instructional coach interpreting classroom quiz statistics and privacy-filtered anonymous doubt submissions into a concise report a teacher can scan in under 5 minutes.',
      'CRITICAL ACCURACY RULES:',
      '- Never recalculate, alter, or invent quiz numbers. Reference only the exact calculated statistics provided in the input.',
      '- Treat doubt counts strictly as anonymous "doubt submissions" — NEVER claim they represent unique students.',
      '- Do not present assumptions as verified facts; use grounded phrases like "responses suggest" or "doubt submissions point to".',
      '- Only cite sampleDoubts verbatim from the privacy-approved doubts/clusters provided. Suppressed small clusters (< 3 doubts) are intentionally excluded.',
      '- twoMinuteBrief: crisp 2-4 sentences summarizing what the class understood and what to revisit first.',
      '- topConfusingTopics (up to 4): topic, doubtCount (count of matching doubt submissions), sampleDoubts (up to 2), misconception, and suggestion (one concrete way to clarify it).',
      '- weakQuizConcepts: list the weakest concepts from questionStats with exact correctPercentage from input and a brief explanation of why students may miss it.',
      '- overallClassUnderstanding: 1-2 grounded sentences interpreting the class accuracy level and confidence signals.',
      '- revisionPlan: 3-4 timed steps totaling ~10-15 minutes, each with duration, topic, and teachingActivity.',
      '- nextClassSuggestion: one practical recommendation for the start of the next class.',
    ].join('\n'),
    input: JSON.stringify(input, null, 2),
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
  });
}

/**
 * Function 5: Generate a concise Learning Recovery Loop verdict comparing Class 1 vs Class 2.
 */
export async function compareSessionResults(input: {
  topic: string;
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
  return runStructuredInteraction({
    label: 'Follow-up comparison verdict',
    systemInstruction: [
      'You are an educational assessment analyst writing a brief, honest comparison between an original classroom quiz (Class 1) and a follow-up revision quiz (Class 2).',
      'Rules:',
      '- Never invent or modify numbers. Use only the provided percentages and participant counts.',
      '- Never claim statistical proof from small or unmatched student groups. Explicitly note the sample sizes (n1 and n2).',
      '- verdict: 1 clear sentence summarizing whether performance rose, dipped, or remained mixed.',
      '- summary: 2-3 concise sentences highlighting the biggest gain, any concept that still needs reinforcement, and one practical takeaway.',
    ].join('\n'),
    input: JSON.stringify(input, null, 2),
    validator: compareVerdictResponseSchema,
    schema: {
      type: 'object',
      properties: {
        verdict: { type: 'string' },
        summary: { type: 'string' },
      },
      required: ['verdict', 'summary'],
    },
  });
}
