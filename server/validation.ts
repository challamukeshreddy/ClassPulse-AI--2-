import { z } from 'zod';

/**
 * Strict server-side request & Gemini response validation schemas using Zod.
 */

export const generateQuizRequestSchema = z.object({
  subject: z.string().trim().min(2).max(120),
  topic: z.string().trim().min(2).max(160),
  questionCount: z.number().int().min(1).max(10).optional().default(5),
  learningMaterial: z.string().trim().max(5000).optional().default(''),
  isFollowUp: z.boolean().optional().default(false),
  previousConcepts: z.array(z.string().max(100)).max(10).optional().default([]),
  forceRegenerate: z.boolean().optional().default(false),
});

export const generatedQuestionSchema = z.object({
  question: z.string().trim().min(5).max(500),
  options: z.array(z.string().trim().min(1).max(240)).length(4),
  correctAnswerIndex: z.number().int().min(0).max(3),
  explanation: z.string().trim().min(5).max(500),
  conceptTag: z.string().trim().min(2).max(80),
  difficulty: z.enum(['easy', 'medium', 'hard']),
});

export const generatedQuizResponseSchema = z.object({
  questions: z.array(generatedQuestionSchema).min(1).max(10),
});

export const cleanDoubtRequestSchema = z.object({
  rawDoubt: z.string().trim().min(3).max(1200),
  topic: z.string().trim().min(1).max(160),
});

export const cleanDoubtBatchRequestSchema = z.object({
  topic: z.string().trim().min(1).max(160),
  rawDoubts: z.array(z.string().trim().min(3).max(1200)).min(1).max(10),
});

export const cleanedDoubtBatchResponseSchema = z.object({
  results: z.array(
    z.object({
      index: z.number().int().min(0),
      cleanedDoubt: z.string().trim().min(1).max(1000),
      englishVersion: z.string().trim().min(1).max(1000),
      language: z.string().trim().min(1).max(40),
      redactedSomething: z.boolean(),
      unsure: z.boolean(),
      concept: z.string().trim().min(2).max(80),
    })
  ).min(1).max(10),
});

export const cleanedDoubtResponseSchema = z.object({
  cleanedDoubt: z.string().trim().min(1).max(1000),
  englishVersion: z.string().trim().min(1).max(1000),
  language: z.string().trim().min(1).max(40),
  redactedSomething: z.boolean(),
  unsure: z.boolean(),
  concept: z.string().trim().min(2).max(80),
});

export const groupDoubtsRequestSchema = z.object({
  topic: z.string().trim().min(1).max(160),
  forceRefresh: z.boolean().optional().default(false),
  doubts: z
    .array(
      z.object({
        englishVersion: z.string().trim().min(1).max(600),
        language: z.string().max(40).optional().default('English'),
        concept: z.string().max(80).optional().default(''),
      })
    )
    .min(1)
    .max(100),
});

export const semanticClusterSchema = z.object({
  topic: z.string().trim().min(1).max(120),
  doubtCount: z.number().int().min(1),
  representativeDoubts: z.array(z.string().trim().min(1).max(300)).min(1).max(2),
  misconception: z.string().trim().min(1).max(400),
  confusionReason: z.string().trim().min(1).max(400),
});

export const groupDoubtsResponseSchema = z.object({
  clusters: z.array(semanticClusterSchema).min(1).max(15),
});

export const analyzeSessionRequestSchema = z.object({
  topic: z.string().trim().min(1).max(160),
  forceRefresh: z.boolean().optional().default(false),
  subject: z.string().trim().max(120).optional().default(''),
  stats: z.object({
    questionCount: z.number().int().min(1).max(10).optional().default(5),
    participantCount: z.number().int().min(0),
    averageScore: z.number().min(0),
    averageScorePercent: z.number().min(0).max(100),
    scoreDistribution: z
      .array(
        z.object({
          label: z.string().max(30),
          count: z.number().int().min(0),
        })
      )
      .max(12),
    questionStats: z
      .array(
        z.object({
          label: z.string().max(10),
          conceptTag: z.string().max(80),
          difficulty: z.string().max(20),
          accuracyPercent: z.number().min(0).max(100),
          correctCount: z.number().int().min(0),
          totalCount: z.number().int().min(0),
        })
      )
      .max(10),
    hardestQuestionLabel: z.string().max(100).nullable().optional(),
    totalDoubts: z.number().int().min(0),
    suppressedClustersCount: z.number().int().min(0),
    suppressedDoubtsCount: z.number().int().min(0),
  }),
  doubts: z
    .array(
      z.object({
        englishVersion: z.string().max(500),
        language: z.string().max(40),
        topicTag: z.string().max(80),
        upvoteCount: z.number().int().min(0),
      })
    )
    .max(100),
  groupedDoubts: z
    .array(
      z.object({
        topic: z.string().max(120),
        doubtCount: z.number().int().min(1),
        representativeDoubts: z.array(z.string().max(300)).max(2),
        misconception: z.string().max(400),
        confusionReason: z.string().max(400),
      })
    )
    .max(15)
    .optional()
    .default([]),
});

export const aiReportResponseSchema = z.object({
  twoMinuteBrief: z.string().trim().min(10).max(900),
  topConfusingTopics: z
    .array(
      z.object({
        topic: z.string().trim().min(1).max(120),
        doubtCount: z.number().int().min(0),
        sampleDoubts: z.array(z.string().trim().min(1).max(300)).max(2),
        misconception: z.string().trim().min(1).max(400),
        suggestion: z.string().trim().min(1).max(400),
      })
    )
    .max(6),
  weakQuizConcepts: z
    .array(
      z.object({
        concept: z.string().trim().min(1).max(120),
        correctPercentage: z.number().min(0).max(100),
        explanation: z.string().trim().min(1).max(350),
      })
    )
    .max(10),
  overallClassUnderstanding: z.string().trim().min(5).max(500),
  revisionPlan: z
    .array(
      z.object({
        duration: z.string().trim().min(1).max(40),
        topic: z.string().trim().min(1).max(120),
        teachingActivity: z.string().trim().min(1).max(350),
      })
    )
    .max(6),
  nextClassSuggestion: z.string().trim().min(5).max(500),
});

export const compareSessionsRequestSchema = z.object({
  topic: z.string().trim().min(1).max(160),
  forceRefresh: z.boolean().optional().default(false),
  parentStats: z.object({
    participantCount: z.number().int().min(0),
    averageScorePercent: z.number().min(0).max(100),
    questionStats: z
      .array(
        z.object({
          label: z.string().max(10),
          conceptTag: z.string().max(80),
          accuracyPercent: z.number().min(0).max(100),
        })
      )
      .max(10),
  }),
  followUpStats: z.object({
    participantCount: z.number().int().min(0),
    averageScorePercent: z.number().min(0).max(100),
    questionStats: z
      .array(
        z.object({
          label: z.string().max(10),
          conceptTag: z.string().max(80),
          accuracyPercent: z.number().min(0).max(100),
        })
      )
      .max(10),
  }),
});

export const compareVerdictResponseSchema = z.object({
  verdict: z.string().trim().min(5).max(500),
  summary: z.string().trim().min(5).max(1000),
});

export const startAttemptRequestSchema = z.object({
  sessionId: z.string().trim().min(1).max(128).regex(/^[a-zA-Z0-9_-]+$/),
  attemptToken: z.string().trim().regex(/^[a-f0-9]{64}$/),
  isDemoRetake: z.boolean().optional().default(false),
});

export const checkAnswerRequestSchema = z.object({
  encryptedAnswerKey: z.string().min(16).max(24000).optional(),
  sessionId: z.string().trim().min(1).max(128).regex(/^[a-zA-Z0-9_-]+$/).optional(),
  questionId: z.string().min(1).max(64).optional(),
  questionIndex: z.number().int().min(0).max(9),
  selectedIndex: z.number().int().min(0).max(3),
  attemptToken: z.string().trim().regex(/^[a-f0-9]{64}$/).optional(),
  isDemoRetake: z.boolean().optional().default(false),
}).refine((val) => Boolean(val.sessionId || val.encryptedAnswerKey), {
  message: 'Either sessionId or encryptedAnswerKey is required.',
});

export const gradeQuizRequestSchema = z.object({
  encryptedAnswerKey: z.string().min(16).max(24000).optional(),
  sessionId: z.string().trim().min(1).max(128).regex(/^[a-zA-Z0-9_-]+$/).optional(),
  answers: z.array(z.number().int().min(0).max(3)).min(1).max(10),
  confidenceRatings: z
    .array(z.enum(['not_confident', 'somewhat_confident', 'very_confident', 'skipped']))
    .min(1)
    .max(10)
    .optional(),
  attemptToken: z.string().trim().regex(/^[a-f0-9]{64}$/).optional(),
  isDemoRetake: z.boolean().optional().default(false),
}).refine((val) => Boolean(val.sessionId || val.encryptedAnswerKey), {
  message: 'Either sessionId or encryptedAnswerKey is required.',
});

export const revealKeysRequestSchema = z.object({
  encryptedAnswerKey: z.string().min(16).max(24000),
  sessionId: z.string().min(1).max(128).optional(),
});

export const joinCodeRequestSchema = z.object({
  sessionId: z.string().trim().min(1).max(128).regex(/^[a-zA-Z0-9_-]+$/),
});

export const joinByCodeRequestSchema = z.object({
  code: z.string().trim().regex(/^\d{6}$/, 'Please enter a valid 6-digit numeric session code.'),
});

export const sealKeysRequestSchema = z.object({
  keys: z
    .array(
      z.object({
        id: z.string().min(1).max(64),
        correctAnswerIndex: z.number().int().min(0).max(3),
        explanation: z.string().min(1).max(600),
      })
    )
    .min(1)
    .max(10),
});
