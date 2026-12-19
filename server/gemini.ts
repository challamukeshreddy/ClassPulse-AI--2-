import { GoogleGenAI } from '@google/genai';
import {
  aiReportResponseSchema,
  cleanedDoubtResponseSchema,
  compareVerdictResponseSchema,
  generatedQuizResponseSchema,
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
 * 1. generateQuiz(subject, topic, learningMaterial, isFollowUp, previousConcepts)
 * 2. cleanDoubt(rawDoubt, topic)
 * 3. analyzeSession(stats, doubts, topic, subject)
 * 4. compareSessionResults(topic, parentStats, followUpStats)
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
    return new Error(
      'Gemini API rate limit reached. Please wait a moment and try again.'
    );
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
      throw new Error(`Model response failed schema validation: ${checked.error.issues[0]?.message || 'invalid shape'}`);
    }

    return checked.data;
  } catch (err) {
    throw mapGeminiError(err, params.label);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/**
 * Function 1: Generate 5 topic-specific MCQs with explanations, concept tags, and difficulty.
 */
export async function generateQuiz(input: {
  subject: string;
  topic: string;
  learningMaterial?: string;
  isFollowUp?: boolean;
  previousConcepts?: string[];
}) {
  const followUpNote = input.isFollowUp
    ? `This is a FOLLOW-UP Learning Recovery quiz to measure whether understanding improved after revision. Write 5 fresh, conceptually parallel questions covering these key concepts: ${(input.previousConcepts || []).join(', ') || input.topic}. Do not repeat identical wording from an earlier quiz.`
    : 'Progress gently from foundational understanding (easy) to deeper conceptual reasoning (medium/hard).';

  const materialNote = input.learningMaterial?.trim()
    ? `\nTeacher's optional notes/material:\n${input.learningMaterial.trim().slice(0, 4000)}`
    : '';

  return runStructuredInteraction({
    label: 'Quiz generation',
    systemInstruction:
      'You are an experienced educator designing crisp diagnostic multiple-choice questions for a live classroom quiz. Produce exactly 5 unambiguous MCQs with exactly 4 distinct options each, one clearly correct answer (0-based correctAnswerIndex), a concise 1-2 sentence explanation, a short conceptTag (2-3 words, e.g., "Base Case", "Call Stack"), and difficulty ("easy", "medium", or "hard"). Output strictly valid JSON matching the schema.',
    input: `Subject: ${input.subject}\nTopic: ${input.topic}\n${followUpNote}${materialNote}`,
    validator: generatedQuizResponseSchema,
    schema: {
      type: 'object',
      properties: {
        questions: {
          type: 'array',
          minItems: 5,
          maxItems: 5,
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
}

/**
 * Function 2: Clean, de-identify, translate (Telugu/English/mixed), and classify a student doubt.
 * Raw doubts are NEVER persisted to Firestore.
 */
export async function cleanDoubt(input: { rawDoubt: string; topic: string }) {
  return runStructuredInteraction({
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
      '7. Assign a short 2-3 word topicTag suitable for grouping similar doubts (e.g. "Base Case", "Call Stack", "Stack Overflow", "Time Complexity", "Tail Recursion").',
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
        topicTag: { type: 'string' },
      },
      required: ['cleanedDoubt', 'englishVersion', 'language', 'redactedSomething', 'unsure', 'topicTag'],
    },
  });
}

/**
 * Function 3: Interpret app-calculated statistics and privacy-filtered doubts
 * into a structured teacher insight report.
 */
export async function analyzeSession(input: {
  topic: string;
  subject?: string;
  stats: {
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
}) {
  return runStructuredInteraction({
    label: 'AI teacher report',
    systemInstruction: [
      'You are a thoughtful instructional coach interpreting classroom quiz statistics and privacy-filtered student doubts.',
      'CRITICAL ACCURACY RULES:',
      '- Never recalculate, alter, or invent quiz numbers. Reference only the exact calculated statistics provided in the input.',
      '- Do not present assumptions as verified facts; use grounded phrases like "responses suggest" or "doubts point to".',
      '- Only cite sampleDoubts verbatim from the privacy-approved doubts provided. Suppressed small clusters (< 3 doubts) are intentionally excluded.',
      '- Produce a crisp twoMinuteBrief first (2-4 sentences a teacher can read in 30 seconds before speaking to the class).',
      '- Group topTopics (up to 4) with topic, studentCount (count of matching provided doubts), sampleDoubts (up to 2 short strings), and misconception.',
      '- List weakConcepts (concise phrases tied to low-accuracy questions).',
      '- Give a practical revisionPlan (3-4 timed steps totaling ~10-15 minutes) with duration, activity, and objective.',
      '- Give one actionable nextClassSuggestion.',
    ].join('\n'),
    input: JSON.stringify(input, null, 2),
    validator: aiReportResponseSchema,
    schema: {
      type: 'object',
      properties: {
        topTopics: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              topic: { type: 'string' },
              studentCount: { type: 'integer' },
              sampleDoubts: { type: 'array', items: { type: 'string' } },
              misconception: { type: 'string' },
            },
            required: ['topic', 'studentCount', 'sampleDoubts', 'misconception'],
          },
        },
        weakConcepts: { type: 'array', items: { type: 'string' } },
        revisionPlan: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              duration: { type: 'string' },
              activity: { type: 'string' },
              objective: { type: 'string' },
            },
            required: ['duration', 'activity', 'objective'],
          },
        },
        twoMinuteBrief: { type: 'string' },
        nextClassSuggestion: { type: 'string' },
      },
      required: ['topTopics', 'weakConcepts', 'revisionPlan', 'twoMinuteBrief', 'nextClassSuggestion'],
    },
  });
}

/**
 * Function 4: Generate a concise Learning Recovery Loop verdict comparing Class 1 vs Class 2.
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
