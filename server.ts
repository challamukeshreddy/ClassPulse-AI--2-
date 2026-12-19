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

import crypto from 'node:crypto';
import express, { type NextFunction, type Request, type Response } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  issueTeacherToken,
  requireTeacherAuth,
  verifyTeacherPasscode,
} from './server/auth.ts';
import { doc, getDoc } from 'firebase/firestore';
import { encryptAnswerKey, findAnswerKeyEntry, resolveAnswerKeys } from './server/answerKey.ts';
import {
  loadAndValidateSession,
  recordAttemptAnswerProgress,
  saveFinalResponseIdempotent,
  SessionStateError,
  startOrResumeAttempt,
} from './server/attempts.ts';
import { DEMO_KEYS_CLASS_1, DEMO_KEYS_CLASS_2 } from './server/demoKeys.ts';
import { deleteDemoDataOnServer } from './server/demoReset.ts';
import { getServerFirestore } from './server/firestore.ts';
import {
  getOrCreateJoinCodeForSession,
  listSessionJoinCodes,
  resolveJoinCodeToSessionId,
} from './server/joinCodes.ts';
import {
  analyzeSession,
  cleanDoubt,
  cleanDoubtBatch,
  compareSessionResults,
  GEMINI_MODEL,
  GeminiApiError,
  geminiManager,
  generateQuiz,
  groupDoubts,
} from './server/gemini.ts';
import {
  analyzeSessionRequestSchema,
  checkAnswerRequestSchema,
  cleanDoubtBatchRequestSchema,
  cleanDoubtRequestSchema,
  compareSessionsRequestSchema,
  generateQuizRequestSchema,
  gradeQuizRequestSchema,
  groupDoubtsRequestSchema,
  joinByCodeRequestSchema,
  joinCodeRequestSchema,
  revealKeysRequestSchema,
  sealKeysRequestSchema,
  startAttemptRequestSchema,
} from './server/validation.ts';
import { isValidPublicAppUrl, normalizeOrigin } from './src/utils/qrUrl.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const isProduction = process.env.NODE_ENV === 'production';

async function startServer() {
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '1mb' }));

  // Privacy-safe request ID header & structured error tracking (never logs secrets or raw doubts)
  app.use((req: Request, res: Response, next: NextFunction) => {
    const requestId =
      typeof req.headers['x-request-id'] === 'string' && /^[a-zA-Z0-9_-]{4,64}$/.test(req.headers['x-request-id'])
        ? req.headers['x-request-id']
        : crypto.randomUUID();
    res.locals.requestId = requestId;
    res.setHeader('X-Request-Id', requestId);
    next();
  });

  function logServerError(res: Response, endpoint: string, status: number, detail: string) {
    const requestId = typeof res.locals.requestId === 'string' ? res.locals.requestId : 'unknown';
    console.error(`[api] requestId=${requestId} endpoint=${endpoint} status=${status} error=${detail}`);
  }

  // Health check
  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      geminiConfigured: Boolean(process.env.GEMINI_API_KEY?.trim()),
      geminiModel: GEMINI_MODEL,
    });
  });

  // Safe public deployment URL metadata for generating shareable QR codes (never exposes secrets)
  app.get('/api/config/public', (_req, res) => {
    const candidates = [process.env.PUBLIC_APP_URL, process.env.APP_URL];
    const publicAppUrl = candidates.find((candidate) => isValidPublicAppUrl(candidate)) || null;
    res.json({
      publicAppUrl: publicAppUrl ? normalizeOrigin(publicAppUrl) : null,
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
      const keys = resolveAnswerKeys(parsed.data.encryptedAnswerKey, parsed.data.sessionId);
      res.json({ keys });
    } catch {
      res.status(400).json({ error: 'Could not decrypt quiz answer key.' });
    }
  });

  // --- Session 6-Digit Numeric Joining Codes ---
  app.get('/api/sessions/join-codes', requireTeacherAuth, (_req, res) => {
    res.json({ codes: listSessionJoinCodes() });
  });

  app.post('/api/sessions/join-code', requireTeacherAuth, async (req, res) => {
    const parsed = joinCodeRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid session ID.' });
      return;
    }
    try {
      const db = getServerFirestore();
      const snap = await getDoc(doc(db, 'sessions', parsed.data.sessionId));
      if (!snap.exists()) {
        res.status(404).json({ error: 'Session not found in Firestore.' });
        return;
      }
      const joinCode = await getOrCreateJoinCodeForSession(parsed.data.sessionId);
      res.json({ sessionId: parsed.data.sessionId, joinCode });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Unable to generate session joining code.',
      });
    }
  });

  app.post('/api/sessions/join-by-code', async (req, res) => {
    const parsed = joinByCodeRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: parsed.error.issues[0]?.message || 'Please enter a valid 6-digit numeric session code.',
      });
      return;
    }
    try {
      const sessionId = await resolveJoinCodeToSessionId(parsed.data.code);
      if (!sessionId) {
        res.status(404).json({
          error: 'Invalid joining code. Please check the 6-digit code shown by your teacher.',
        });
        return;
      }
      const db = getServerFirestore();
      const snap = await getDoc(doc(db, 'sessions', sessionId));
      if (!snap.exists()) {
        res.status(404).json({
          error: 'This joining code is no longer linked to an active session.',
        });
        return;
      }
      const data = snap.data() as {
        status?: string;
        doubtDeadline?: string | null;
        subject?: string;
        topic?: string;
      };
      if (data.status === 'draft') {
        res.status(403).json({
          error: 'This session has not started yet. Ask your teacher to go live first.',
        });
        return;
      }
      if (data.status === 'completed') {
        res.status(410).json({
          error: 'This session has already closed and is no longer accepting new students.',
        });
        return;
      }
      if (data.doubtDeadline) {
        const deadlineMs = Date.parse(data.doubtDeadline);
        if (Number.isFinite(deadlineMs) && Date.now() > deadlineMs) {
          res.status(410).json({
            error: 'This session has expired and is no longer accepting new students.',
          });
          return;
        }
      }
      // Return only safe public routing metadata — never expose answer keys or internals
      res.json({
        sessionId,
        subject: typeof data.subject === 'string' ? data.subject : '',
        topic: typeof data.topic === 'string' ? data.topic : '',
        status: data.status || 'active',
      });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Unable to validate joining code right now. Please retry.',
      });
    }
  });

  // --- Demo Data Management (Teacher Protected, Demo-Scoped Only) ---
  app.post('/api/demo/seed-keys', requireTeacherAuth, (_req, res) => {
    try {
      res.json({
        class1: {
          keys: DEMO_KEYS_CLASS_1,
          encryptedAnswerKey: encryptAnswerKey(DEMO_KEYS_CLASS_1),
        },
        class2: {
          keys: DEMO_KEYS_CLASS_2,
          encryptedAnswerKey: encryptAnswerKey(DEMO_KEYS_CLASS_2),
        },
      });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to prepare demo answer keys.',
      });
    }
  });

  app.post('/api/demo/reset', requireTeacherAuth, async (_req, res) => {
    try {
      const summary = await deleteDemoDataOnServer();
      res.json(summary);
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to clear demo records safely.',
      });
    }
  });

  // Starts or resumes an isolated student quiz attempt (idempotent, zero Gemini calls)
  app.post('/api/quiz/attempt/start', async (req, res) => {
    const parsed = startAttemptRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid attempt start payload.' });
      return;
    }
    try {
      const session = await loadAndValidateSession(parsed.data.sessionId);
      if (session.isDemo && parsed.data.isDemoRetake) {
        res.json({
          attemptId: null,
          status: 'in_progress',
          alreadyCompleted: false,
          isDemoRetake: true,
        });
        return;
      }
      const result = await startOrResumeAttempt({
        sessionId: session.id,
        attemptToken: parsed.data.attemptToken,
        questionCount: session.questionCount,
        isDemo: session.isDemo,
      });
      res.json(result);
    } catch (err) {
      if (err instanceof SessionStateError) {
        res.status(err.statusCode).json({ error: err.message, code: err.code });
        return;
      }
      const detail = err instanceof Error ? err.message : String(err);
      logServerError(res, '/api/quiz/attempt/start', 500, detail);
      res.status(500).json({ error: 'Unable to start quiz attempt right now. Please try again.' });
    }
  });

  // Student checks a single question right after locking their selection.
  // Deterministic verification (zero Gemini calls) + per-student attempt progress persistence.
  app.post('/api/quiz/check-answer', async (req, res) => {
    const parsed = checkAnswerRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid answer check payload.' });
      return;
    }
    try {
      let encryptedAnswerKey = parsed.data.encryptedAnswerKey || '';
      let sessionMeta: Awaited<ReturnType<typeof loadAndValidateSession>> | null = null;

      if (parsed.data.sessionId) {
        sessionMeta = await loadAndValidateSession(parsed.data.sessionId);
        // Always prefer the trusted server-fetched answer key envelope from Firestore
        encryptedAnswerKey = sessionMeta.encryptedAnswerKey;

        if (parsed.data.questionIndex >= sessionMeta.questionCount) {
          res.status(404).json({ error: 'Question not found in this classroom session.' });
          return;
        }
        if (parsed.data.questionId && sessionMeta.questionSet.length > 0) {
          const existsInSession = sessionMeta.questionSet.some((q) => q.id === parsed.data.questionId);
          if (!existsInSession) {
            res.status(404).json({ error: 'Question not found in this classroom session.' });
            return;
          }
        }
      }

      if (!encryptedAnswerKey) {
        res.status(400).json({ error: 'Missing session verification key.' });
        return;
      }

      let keys;
      try {
        keys = resolveAnswerKeys(encryptedAnswerKey, parsed.data.sessionId);
      } catch (decryptErr) {
        const detail = decryptErr instanceof Error ? decryptErr.message : String(decryptErr);
        logServerError(res, '/api/quiz/check-answer', 400, `session=${parsed.data.sessionId || 'none'} ${detail}`);
        res.status(400).json({
          error: 'Unable to verify answer against session key. The session may have been sealed with a different server secret — ask your teacher to reopen or recreate the session.',
          code: 'answer_key_mismatch',
        });
        return;
      }

      const entry = findAnswerKeyEntry(keys, parsed.data.questionIndex, parsed.data.questionId);
      if (!entry) {
        res.status(404).json({ error: 'Question not found in session answer key.' });
        return;
      }

      const isCorrect = parsed.data.selectedIndex === entry.correctAnswerIndex;
      let progress: { attemptId: string; answeredCount: number; alreadyCompleted: boolean } | null = null;

      if (
        sessionMeta &&
        parsed.data.attemptToken &&
        !(sessionMeta.isDemo && parsed.data.isDemoRetake)
      ) {
        try {
          progress = await recordAttemptAnswerProgress({
            sessionId: sessionMeta.id,
            attemptToken: parsed.data.attemptToken,
            questionCount: sessionMeta.questionCount,
            questionIndex: parsed.data.questionIndex,
            selectedIndex: parsed.data.selectedIndex,
            isCorrect,
            isDemo: sessionMeta.isDemo,
          });
        } catch (progressErr) {
          // Do not fail deterministic answer verification if non-critical progress write briefly errors
          const detail = progressErr instanceof Error ? progressErr.message : String(progressErr);
          logServerError(res, '/api/quiz/check-answer:attempt-progress', 500, `session=${sessionMeta.id} ${detail}`);
        }
      }

      res.json({
        isCorrect,
        correctAnswerIndex: entry.correctAnswerIndex,
        explanation: entry.explanation,
        questionId: entry.id,
        questionIndex: parsed.data.questionIndex,
        ...(progress ? { attemptId: progress.attemptId, answeredCount: progress.answeredCount } : {}),
      });
    } catch (err) {
      if (err instanceof SessionStateError) {
        res.status(err.statusCode).json({ error: err.message, code: err.code });
        return;
      }
      const detail = err instanceof Error ? err.message : String(err);
      logServerError(res, '/api/quiz/check-answer', 500, detail);
      res.status(500).json({ error: 'Unexpected error while verifying your answer. Please try again.' });
    }
  });

  // Authoritative deterministic grading & idempotent Firestore persistence (zero Gemini calls)
  app.post('/api/quiz/grade', async (req, res) => {
    const parsed = gradeQuizRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Please answer every question before submitting.' });
      return;
    }
    try {
      let encryptedAnswerKey = parsed.data.encryptedAnswerKey || '';
      let sessionMeta: Awaited<ReturnType<typeof loadAndValidateSession>> | null = null;

      if (parsed.data.sessionId) {
        sessionMeta = await loadAndValidateSession(parsed.data.sessionId);
        encryptedAnswerKey = sessionMeta.encryptedAnswerKey;
      }

      if (!encryptedAnswerKey) {
        res.status(400).json({ error: 'Missing session verification key.' });
        return;
      }

      let keys;
      try {
        keys = resolveAnswerKeys(encryptedAnswerKey, parsed.data.sessionId);
      } catch (decryptErr) {
        const detail = decryptErr instanceof Error ? decryptErr.message : String(decryptErr);
        logServerError(res, '/api/quiz/grade', 400, `session=${parsed.data.sessionId || 'none'} ${detail}`);
        res.status(400).json({
          error: 'Unable to grade quiz responses because the session key could not be verified.',
          code: 'answer_key_mismatch',
        });
        return;
      }

      if (parsed.data.answers.length !== keys.length) {
        res.status(400).json({
          error: `Please answer all ${keys.length} questions before submitting.`,
        });
        return;
      }

      const correctFlags = parsed.data.answers.map((ans, idx) => ans === keys[idx].correctAnswerIndex);
      const score = correctFlags.reduce((acc, flag) => acc + (flag ? 1 : 0), 0);

      let saved = false;
      let alreadySubmitted = false;
      let responseId: string | null = null;

      if (
        sessionMeta &&
        parsed.data.attemptToken &&
        !(sessionMeta.isDemo && parsed.data.isDemoRetake)
      ) {
        const persisted = await saveFinalResponseIdempotent({
          sessionId: sessionMeta.id,
          attemptToken: parsed.data.attemptToken,
          answers: parsed.data.answers,
          correctFlags,
          score,
          confidenceRatings: parsed.data.confidenceRatings,
          isDemo: sessionMeta.isDemo,
        });
        saved = persisted.saved;
        alreadySubmitted = persisted.alreadySubmitted;
        responseId = persisted.responseId;
      }

      res.json({
        score,
        correctFlags,
        explanations: keys.map((k) => ({
          correctAnswerIndex: k.correctAnswerIndex,
          explanation: k.explanation,
        })),
        saved,
        alreadySubmitted,
        ...(responseId ? { responseId } : {}),
      });
    } catch (err) {
      if (err instanceof SessionStateError) {
        res.status(err.statusCode).json({ error: err.message, code: err.code });
        return;
      }
      const detail = err instanceof Error ? err.message : String(err);
      logServerError(res, '/api/quiz/grade', 500, detail);
      res.status(500).json({ error: 'Unable to save and grade quiz responses right now. Please try again.' });
    }
  });

  function sendGeminiError(res: express.Response, err: unknown, fallbackMessage: string) {
    if (err instanceof GeminiApiError) {
      if (err.retryAfterSeconds) {
        res.setHeader('Retry-After', String(err.retryAfterSeconds));
      }
      res.status(err.statusCode).json({
        error: err.message,
        code: err.kind,
        retryable: err.retryable,
        quotaExhausted: err.quotaExhausted,
        ...(err.retryAfterSeconds ? { retryAfterSeconds: err.retryAfterSeconds } : {}),
      });
      return;
    }
    res.status(502).json({
      error: err instanceof Error ? err.message : fallbackMessage,
      code: 'provider_error',
      retryable: true,
      quotaExhausted: false,
    });
  }

  // Lightweight privacy-safe Gemini telemetry (teacher-protected, zero keys or raw doubts)
  app.get('/api/ai/metrics', requireTeacherAuth, (_req, res) => {
    res.json({
      model: GEMINI_MODEL,
      ...geminiManager.getMetrics(),
    });
  });

  // --- Gemini Call 1: Generate N MCQs in a single cached structured request (teacher protected) ---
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
        cacheHit: generated.cacheHit,
        deduped: generated.deduped,
      });
    } catch (err) {
      sendGeminiError(res, err, 'Quiz generation failed. Please retry.');
    }
  });

  // --- Gemini Call 2: Clean & translate anonymous student doubt (micro-batched + cached) ---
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
      sendGeminiError(
        res,
        err,
        'Doubt privacy cleanup failed. Raw text was NOT saved. Please retry.'
      );
    }
  });

  // Explicit batch doubt cleanup (1..10 doubts in a single Gemini call)
  app.post('/api/ai/clean-doubts-batch', async (req, res) => {
    const parsed = cleanDoubtBatchRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Please provide 1 to 10 valid doubts to process.' });
      return;
    }
    try {
      const results = await cleanDoubtBatch(parsed.data);
      res.json({ results });
    } catch (err) {
      sendGeminiError(
        res,
        err,
        'Batch doubt cleanup failed. Raw text was NOT saved. Please retry.'
      );
    }
  });

  // --- Gemini Call 3: Semantic doubt grouping (all clusters visible to teacher; < 3 marked teacher-only) ---
  app.post('/api/ai/group-doubts', requireTeacherAuth, async (req, res) => {
    const parsed = groupDoubtsRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid doubt grouping payload.' });
      return;
    }
    try {
      const grouped = await groupDoubts(parsed.data);
      const allClusters = grouped.clusters
        .map((c) => ({
          ...c,
          suppressed: c.doubtCount < 3,
        }))
        .sort((a, b) => b.doubtCount - a.doubtCount);
      const suppressed = allClusters.filter((c) => c.doubtCount < 3);
      const suppressedDoubtCount = suppressed.reduce((sum, c) => sum + c.doubtCount, 0);

      res.json({
        clusters: allClusters,
        suppressedClusterCount: suppressed.length,
        suppressedDoubtCount,
        totalDoubtsAnalyzed: parsed.data.doubts.length,
        generatedAt: new Date().toISOString(),
        cacheHit: grouped.cacheHit,
        deduped: grouped.deduped,
      });
    } catch (err) {
      sendGeminiError(res, err, 'Semantic doubt grouping failed. Please retry.');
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
      const { report, cacheHit, deduped } = await analyzeSession(parsed.data);
      res.json({
        report,
        generatedAt: new Date().toISOString(),
        cacheHit,
        deduped,
      });
    } catch (err) {
      sendGeminiError(res, err, 'AI report generation failed. Please retry.');
    }
  });

  // --- Gemini Call 5: Learning Recovery Loop comparison verdict ---
  app.post('/api/ai/compare-sessions', requireTeacherAuth, async (req, res) => {
    const parsed = compareSessionsRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid comparison payload.' });
      return;
    }
    try {
      const result = await compareSessionResults(parsed.data);
      res.json({
        verdict: result.verdict,
        summary: result.summary,
        generatedAt: new Date().toISOString(),
        cacheHit: result.cacheHit,
        deduped: result.deduped,
      });
    } catch (err) {
      sendGeminiError(res, err, 'Comparison verdict generation failed. Please retry.');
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
      // Express 4 compatible SPA fallback so QR/deep links like /s/:sessionId and /teacher work in production.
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

  // Final JSON error handler so malformed JSON or unexpected errors never return HTML/502
  app.use((err: unknown, req: Request, res: Response, _next: NextFunction) => {
    if (res.headersSent) return;
    const syntaxErr = err as { type?: string; status?: number };
    if (syntaxErr?.type === 'entity.parse.failed' || syntaxErr?.status === 400) {
      res.status(400).json({ error: 'Invalid JSON request body.' });
      return;
    }
    const detail = err instanceof Error ? err.message : String(err);
    logServerError(res, req.path, 500, detail);
    res.status(500).json({ error: 'Unexpected server error. Please try again.' });
  });

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`ClassPulse AI server listening on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Fatal server startup error:', err);
  process.exit(1);
});
