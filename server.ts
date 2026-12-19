/**
 * ClassPulse AI — Express Server Entry Point
 *
 * Architecture:
 * - Serves all /api/* routes securely on the server (port 3000).
 * - Keeps GEMINI_API_KEY, passcode verification, and AES-GCM answer key encryption
 *   exclusively on the server.
 * - Mounts Vite middlewares in development (NODE_ENV !== 'production') and serves
 *   the built SPA from dist/ in production.
 */

import dotenv from 'dotenv';
dotenv.config();

import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  issueTeacherToken,
  requireTeacherAuth,
  verifyTeacherPasscode,
} from './server/auth.ts';
import { decryptAnswerKey, encryptAnswerKey } from './server/answerKey.ts';
import {
  analyzeSession,
  cleanDoubt,
  compareSessionResults,
  generateQuiz,
  groupDoubts,
} from './server/gemini.ts';
import {
  analyzeSessionRequestSchema,
  checkAnswerRequestSchema,
  cleanDoubtRequestSchema,
  compareSessionsRequestSchema,
  generateQuizRequestSchema,
  gradeQuizRequestSchema,
  groupDoubtsRequestSchema,
  revealKeysRequestSchema,
  sealKeysRequestSchema,
} from './server/validation.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const isProduction = process.env.NODE_ENV === 'production';

async function startServer() {
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '1mb' }));

  // Health check
  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      geminiConfigured: Boolean(process.env.GEMINI_API_KEY?.trim()),
    });
  });

  // --- Teacher Passcode Gate (Demo Gate) ---
  app.post('/api/teacher/login', (req, res) => {
    const passcode = typeof req.body?.passcode === 'string' ? req.body.passcode : '';
    if (!verifyTeacherPasscode(passcode)) {
      res.status(401).json({ error: 'Incorrect passcode. For the demo, use demo123.' });
      return;
    }
    const { token, expiresAt, usingCustomPasscode } = issueTeacherToken();
    res.json({
      token,
      expiresAt,
      usingCustomPasscode,
      demoNotice: usingCustomPasscode
        ? 'Protected by custom server passcode.'
        : 'Demo gate active — configure TEACHER_PASSCODE in Secrets before sharing broadly.',
    });
  });

  app.get('/api/teacher/verify', requireTeacherAuth, (_req, res) => {
    res.json({ valid: true });
  });

  // --- Answer Key Sealing / Checking / Grading ---
  // Used so sessions docs never expose plaintext correct answers before submission.
  app.post('/api/quiz/seal-keys', requireTeacherAuth, (req, res) => {
    const parsed = sealKeysRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid answer key payload.' });
      return;
    }
    try {
      const encryptedAnswerKey = encryptAnswerKey(parsed.data.keys);
      res.json({ encryptedAnswerKey });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to encrypt answer key.' });
    }
  });

  app.post('/api/quiz/reveal-keys', requireTeacherAuth, (req, res) => {
    const parsed = revealKeysRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid answer key envelope.' });
      return;
    }
    try {
      const keys = decryptAnswerKey(parsed.data.encryptedAnswerKey);
      res.json({ keys });
    } catch (err) {
      console.warn('[answerKey] reveal-keys failed:', err instanceof Error ? err.message : 'unknown error');
      res.status(400).json({ error: 'Could not decrypt quiz answer key.' });
    }
  });

  // Student checks a single question right after locking their selection
  app.post('/api/quiz/check-answer', (req, res) => {
    const parsed = checkAnswerRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid answer check payload.' });
      return;
    }
    try {
      const keys = decryptAnswerKey(parsed.data.encryptedAnswerKey);
      const entry = keys[parsed.data.questionIndex];
      if (!entry) {
        res.status(404).json({ error: 'Question not found in answer key.' });
        return;
      }
      const isCorrect = parsed.data.selectedIndex === entry.correctAnswerIndex;
      res.json({
        isCorrect,
        correctAnswerIndex: entry.correctAnswerIndex,
        explanation: entry.explanation,
      });
    } catch (err) {
      console.warn('[answerKey] check-answer failed:', err instanceof Error ? err.message : 'unknown error');
      res.status(400).json({ error: 'Unable to verify answer against session key.' });
    }
  });

  // Authoritative grading of all quiz answers before saving to Firestore
  app.post('/api/quiz/grade', (req, res) => {
    const parsed = gradeQuizRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Please answer every question before submitting.' });
      return;
    }
    try {
      const keys = decryptAnswerKey(parsed.data.encryptedAnswerKey);
      if (parsed.data.answers.length !== keys.length) {
        res.status(400).json({
          error: `Please answer all ${keys.length} questions before submitting.`,
        });
        return;
      }
      const correctFlags = parsed.data.answers.map((ans, idx) => ans === keys[idx].correctAnswerIndex);
      const score = correctFlags.reduce((acc, flag) => acc + (flag ? 1 : 0), 0);
      res.json({
        score,
        correctFlags,
        explanations: keys.map((k) => ({
          correctAnswerIndex: k.correctAnswerIndex,
          explanation: k.explanation,
        })),
      });
    } catch (err) {
      console.warn('[answerKey] grade failed:', err instanceof Error ? err.message : 'unknown error');
      res.status(400).json({ error: 'Unable to grade quiz responses.' });
    }
  });

  // --- Gemini Call 1: Generate 5 MCQs (teacher protected) ---
  app.post('/api/ai/generate-quiz', requireTeacherAuth, async (req, res) => {
    const parsed = generateQuizRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Please provide a valid subject and topic (at least 2 characters).' });
      return;
    }
    try {
      const generated = await generateQuiz(parsed.data);
      const publicQuestions = generated.questions.map((q, idx) => ({
        id: `q${idx + 1}`,
        question: q.question,
        options: q.options,
        conceptTag: q.conceptTag,
        difficulty: q.difficulty,
      }));
      const answerKeys = generated.questions.map((q, idx) => ({
        id: `q${idx + 1}`,
        correctAnswerIndex: q.correctAnswerIndex,
        explanation: q.explanation,
      }));
      const encryptedAnswerKey = encryptAnswerKey(answerKeys);
      res.json({
        publicQuestions,
        answerKeys,
        encryptedAnswerKey,
      });
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Quiz generation failed. Please retry.',
      });
    }
  });

  // --- Gemini Call 2: Clean & translate anonymous student doubt ---
  app.post('/api/ai/clean-doubt', async (req, res) => {
    const parsed = cleanDoubtRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Please write a doubt between 3 and 1200 characters.' });
      return;
    }
    try {
      const cleaned = await cleanDoubt(parsed.data);
      res.json(cleaned);
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Doubt privacy cleanup failed. Raw text was NOT saved. Please retry.',
      });
    }
  });

  // --- Gemini Call 3: Semantic doubt grouping with server-side Privacy Guard (< 3 suppressed) ---
  app.post('/api/ai/group-doubts', requireTeacherAuth, async (req, res) => {
    const parsed = groupDoubtsRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid doubt grouping payload.' });
      return;
    }
    try {
      const grouped = await groupDoubts(parsed.data);
      const visibleClusters = grouped.clusters
        .filter((c) => c.doubtCount >= 3)
        .sort((a, b) => b.doubtCount - a.doubtCount);
      const suppressed = grouped.clusters.filter((c) => c.doubtCount < 3);
      const suppressedDoubtCount = suppressed.reduce((sum, c) => sum + c.doubtCount, 0);

      res.json({
        clusters: visibleClusters,
        suppressedClusterCount: suppressed.length,
        suppressedDoubtCount,
        totalDoubtsAnalyzed: parsed.data.doubts.length,
        generatedAt: new Date().toISOString(),
      });
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Semantic doubt grouping failed. Please retry.',
      });
    }
  });

  // --- Gemini Call 4: Analyze calculated stats & privacy-filtered doubts ---
  app.post('/api/ai/analyze-session', requireTeacherAuth, async (req, res) => {
    const parsed = analyzeSessionRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid session analytics payload.' });
      return;
    }
    try {
      const report = await analyzeSession(parsed.data);
      res.json({
        report,
        generatedAt: new Date().toISOString(),
      });
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'AI report generation failed. Please retry.',
      });
    }
  });

  // --- Gemini Call 4: Learning Recovery Loop comparison verdict ---
  app.post('/api/ai/compare-sessions', requireTeacherAuth, async (req, res) => {
    const parsed = compareSessionsRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid comparison payload.' });
      return;
    }
    try {
      const result = await compareSessionResults(parsed.data);
      res.json({
        ...result,
        generatedAt: new Date().toISOString(),
      });
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Comparison verdict generation failed. Please retry.',
      });
    }
  });

  // Return JSON 404 for unknown /api routes
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'API route not found.' });
  });

  // --- Frontend Serving (Vite dev middleware vs production static build) ---
  if (!isProduction) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    if (fs.existsSync(distPath)) {
      app.use(express.static(distPath));
      // Express 4 does not support '/{*splat}' (Express 5 syntax); use method-checked
      // fallback middleware so SPA deep links like /s/:sessionId work in production.
      app.use((req, res, next) => {
        if (req.method !== 'GET' && req.method !== 'HEAD') {
          next();
          return;
        }
        if (req.path === '/api' || req.path.startsWith('/api/') || req.path.startsWith('/assets/')) {
          next();
          return;
        }
        res.sendFile(path.join(distPath, 'index.html'));
      });
    }
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`ClassPulse AI server listening on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Fatal server startup error:', err);
  process.exit(1);
});
