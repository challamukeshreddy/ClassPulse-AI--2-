import { z } from 'zod';

/**
 * Strict server-side request & Gemini response validation schemas using Zod.
 */

export const generateQuizRequestSchema = z.object({
  subject: z.string().trim().min(2).max(120),
  topic: z.string().trim().min(2).max(160),
  learningMaterial: z.string().trim().max(5000).optional().default(''),
  isFollowUp: z.boolean().optional().default(false),
  previousConcepts: z.array(z.string().max(100)).max(10).optional().default([]),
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
  questions: z.array(generatedQuestionSchema).length(5),
});

export const cleanDoubtRequestSchema = z.object({
  rawDoubt: z.string().trim().min(3).max(1200),
  topic: z.string().trim().min(1).max(160),
});

export const cleanedDoubtResponseSchema = z.object({
  cleanedDoubt: z.string().trim().min(1).max(1000),
  englishVersion: z.string().trim().min(1).max(1000),
  language: z.string().trim().min(1).max(40),
  redactedSomething: z.boolean(),
  unsure: z.boolean(),
  topicTag: z.string().trim().min(2).max(80),
});

export const analyzeSessionRequestSchema = z.object({
  topic: z.string().trim().min(1).max(160),
  subject: z.string().trim().max(120).optional().default(''),
  stats: z.object({
    participantCount: z.number().int().min(0),
    averageScore: z.number().min(0),
    averageScorePercent: z.number().min(0).max(100),
    scoreDistribution: z.array(
      z.object({
        label: z.string().max(30),
        count: z.number().int().min(0),
      })
    ).max(10),
    questionStats: z.array(
      z.object({
        label: z.string().max(10),
        conceptTag: z.string().max(80),
        difficulty: z.string().max(20),
        accuracyPercent: z.number().min(0).max(100),
        correctCount: z.number().int().min(0),
        totalCount: z.number().int().min(0),
      })
    ).max(5),
    hardestQuestionLabel: z.string().max(100).nullable().optional(),
    totalDoubts: z.number().int().min(0),
    suppressedClustersCount: z.number().int().min(0),
    suppressedDoubtsCount: z.number().int().min(0),
  }),
  doubts: z.array(
    z.object({
      englishVersion: z.string().max(500),
      language: z.string().max(40),
      topicTag: z.string().max(80),
      upvoteCount: z.number().int().min(0),
    })
  ).max(80),
});

export const aiReportResponseSchema = z.object({
  topTopics: z.array(
    z.object({
      topic: z.string().trim().min(1).max(120),
      studentCount: z.number().int().min(0),
      sampleDoubts: z.array(z.string().trim().min(1).max(300)).max(3),
      misconception: z.string().trim().min(1).max(400),
    })
  ).max(6),
  weakConcepts: z.array(z.string().trim().min(1).max(140)).max(8),
  revisionPlan: z.array(
    z.object({
      duration: z.string().trim().min(1).max(40),
      activity: z.string().trim().min(1).max(300),
      objective: z.string().trim().min(1).max(240),
    })
  ).max(6),
  twoMinuteBrief: z.string().trim().min(10).max(900),
  nextClassSuggestion: z.string().trim().min(5).max(500),
});

export const compareSessionsRequestSchema = z.object({
  topic: z.string().trim().min(1).max(160),
  parentStats: z.object({
    participantCount: z.number().int().min(0),
    averageScorePercent: z.number().min(0).max(100),
    questionStats: z.array(
      z.object({
        label: z.string().max(10),
        conceptTag: z.string().max(80),
        accuracyPercent: z.number().min(0).max(100),
      })
    ).max(5),
  }),
  followUpStats: z.object({
    participantCount: z.number().int().min(0),
    averageScorePercent: z.number().min(0).max(100),
    questionStats: z.array(
      z.object({
        label: z.string().max(10),
        conceptTag: z.string().max(80),
        accuracyPercent: z.number().min(0).max(100),
      })
    ).max(5),
  }),
});

export const compareVerdictResponseSchema = z.object({
  verdict: z.string().trim().min(5).max(500),
  summary: z.string().trim().min(5).max(1000),
});

export const checkAnswerRequestSchema = z.object({
  encryptedAnswerKey: z.string().min(16).max(16000),
  questionIndex: z.number().int().min(0).max(4),
  selectedIndex: z.number().int().min(0).max(3),
});

export const gradeQuizRequestSchema = z.object({
  encryptedAnswerKey: z.string().min(16).max(16000),
  answers: z.array(z.number().int().min(0).max(3)).length(5),
});

export const revealKeysRequestSchema = z.object({
  encryptedAnswerKey: z.string().min(16).max(16000),
});

export const sealKeysRequestSchema = z.object({
  keys: z.array(
    z.object({
      id: z.string().min(1).max(64),
      correctAnswerIndex: z.number().int().min(0).max(3),
      explanation: z.string().min(1).max(600),
    })
  ).min(1).max(5),
});
