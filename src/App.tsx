/**
 * ClassPulse AI — Teach. Play. Understand. Improve.
 *
 * Architecture Overview:
 * - Routes:
 *   - `/`             -> Landing page & quick student code join
 *   - `/teacher`      -> Teacher dashboard (protected by server-verified demo passcode `demo123`)
 *   - `/s/:sessionId` -> Anonymous, mobile-first student quiz & bilingual doubt feed
 * - Backend (`server.ts`, `server/gemini.ts`, `server/auth.ts`, `server/answerKey.ts`):
 *   - Keeps GEMINI_API_KEY and AES-256-GCM answer key encryption strictly on the server.
 *   - Exposes 4 structured JSON Gemini calls (via @google/genai Interactions API):
 *     1. POST /api/ai/generate-quiz    -> generateQuiz(subject, topic, learningMaterial)
 *     2. POST /api/ai/clean-doubt      -> cleanDoubt(rawDoubt, topic)
 *     3. POST /api/ai/analyze-session  -> analyzeSession(stats, doubts, topic)
 *     4. POST /api/ai/compare-sessions -> compareSessionResults(topic, parentStats, followUpStats)
 * - Persistence (`src/firebase/*`, `firestore.rules`):
 *   - Real-time Firebase Cloud Firestore shared across teacher and student devices.
 *   - Deterministic app-side statistics (`src/utils/analytics.ts`) — Gemini never calculates factual numbers.
 */

import { BrowserRouter, Route, Routes } from 'react-router-dom';
import { ErrorBoundary } from './components/ErrorBoundary';
import { LandingPage } from './pages/LandingPage';
import { TeacherPage } from './pages/TeacherPage';
import { StudentPage } from './pages/StudentPage';

export default function App() {
  return (
    <ErrorBoundary>
      <BrowserRouter>
        <Routes>
          <Route path="/" element={<LandingPage />} />
          <Route path="/teacher" element={<TeacherPage />} />
          <Route path="/s/:sessionId" element={<StudentPage />} />
          <Route path="*" element={<LandingPage />} />
        </Routes>
      </BrowserRouter>
    </ErrorBoundary>
  );
}
