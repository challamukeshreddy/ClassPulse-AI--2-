# ClassPulse AI

**Teach. Play. Understand. Improve.**

ClassPulse AI is a real-time classroom feedback and **Learning Recovery Loop** web application. Teachers create topic-based diagnostic quizzes with a scannable QR code, students respond anonymously on their phones and submit doubts in English, Telugu, or mixed Telugu-English, and Gemini turns calculated quiz statistics and privacy-filtered doubts into an actionable revision plan.

## Architecture

- **Frontend:** React 19, TypeScript, Tailwind CSS v4, React Router, Recharts, `qrcode.react`, Lucide React
- **Backend:** Express (`server.ts`) mounting Vite middleware in development and serving the compiled SPA in production
- **Database:** Firebase Cloud Firestore (real-time listeners + atomic upvote transactions + hardened `firestore.rules`)
- **AI:** Server-side `@google/genai` SDK (`gemini-3.1-flash-lite`) via the Interactions API with strict JSON Schema output (`response_format`), request queueing, caching, and Zod validation

### Division of Responsibilities
- **Application code calculates** total participants, average score, score distribution, question-wise accuracy, hardest question, doubt counts, upvote counts, and Privacy Guard cluster filtering.
- **Google Gemini interprets** learning gaps, common misconceptions, bilingual doubt cleanup/translation, revision recommendations, and follow-up comparison verdicts.

## Application Routes

| Route | Purpose |
| --- | --- |
| `/` | Overview, quick session code join, and entry points |
| `/teacher` | Teacher dashboard (server-verified demo passcode: `demo123`) |
| `/s/:sessionId` | Mobile-first anonymous student quiz, doubt submission, and live doubt feed |

## Firestore Collections

- `sessions`: Subject, topic, status (`draft` / `active` / `completed`), configurable `questionCount` (`1–10`), `doubtDurationHours` (default `24h`), `doubtDeadline`, public questions (without answer keys), AES-256-GCM `encryptedAnswerKey`, `parentSessionId`, `isDemo`
- `responses`: Immutable anonymous quiz responses keyed by `${sessionId}_${anonymousSessionTokenHash}` (10-minute rounded timestamps, no PII)
- `doubts`: Privacy-cleaned student doubts only (raw text is never saved), language, English translation, `concept`, `redactedSomething`, `unsure`, `clusterId`, `upvoteCount`
- `doubtClusters`: Semantic Gemini-grouped doubt clusters per session with `< 3` doubt submissions suppressed server-side
- `votes`: Immutable upvote deduplication records keyed by `${sessionId}_${doubtId}_${voteTokenHash}`
- `reports`: Saved structured 5-minute AI teacher reports and stats snapshots
- `comparisons`: Saved Learning Recovery Loop comparison verdicts

## Server-Side Gemini Integration Points

1. `POST /api/ai/generate-quiz` → `generateQuiz(subject, topic, questionCount, learningMaterial, isFollowUp, previousConcepts)`
2. `POST /api/ai/clean-doubt` → `cleanDoubt(rawDoubt, topic)` (English, Telugu, and mixed Telugu-English cleanup + redaction + translation + concept tag)
3. `POST /api/ai/group-doubts` → `groupDoubts(cleanedDoubts, topic)` (semantic clustering ranked highest to lowest with server-side `< 3` Privacy Guard suppression)
4. `POST /api/ai/analyze-session` → `analyzeSession(stats, doubts, groupedDoubts, topic, subject)` (5-minute teacher report with 2-minute brief, overall understanding, weak concepts, confusing topics, and revision plan)
5. `POST /api/ai/compare-sessions` → `compareSessionResults(topic, parentStats, followUpStats)` (Learning Recovery Loop verdict)

## Environment Variables

Configure via **Settings → Secrets** (or `.env` locally; never commit secrets):

- `GEMINI_API_KEY`: Required for server-side Gemini API calls
- `APP_URL`: Hosted application URL
- `TEACHER_PASSCODE`: Optional override for the `/teacher` dashboard passcode
- `ANSWER_KEY_SECRET`: Optional encryption key for sealing quiz answer keys in Firestore

## Demo Instructions

1. Open `/teacher` and enter passcode **`demo123`**.
2. The dashboard seeds a clearly labeled **`DEMO DATA`** session (`Data Structures — Recursion`) with 25 simulated Class 1 responses, 20 linked Class 2 follow-up responses, and 30 realistic mixed English/Telugu doubts (including redacted items and suppressed small clusters under 3 doubts).
3. Inspect live Recharts analytics, **Privacy Guard**, and click **AI Report → Generate AI Report**.
4. Open **Recovery Loop** to compare Class 1 vs Follow-up Class 2 and generate a Gemini verdict.
5. Click **Create New Session** to configure question count (3, 5, 7, or 10) and doubt portal duration (default 24 hours), edit or approve the generated MCQs, project the QR code, and join from a phone at `/s/:sessionId` (optional temporary nickname stays strictly on-device in memory and is never persisted).
6. Use **Group Doubts with Gemini** on the Live Dashboard to cluster similar doubts semantically (with `< 3` submissions suppressed), then generate the updated 5-minute AI report.
7. Use **Sessions → Reset Demo Data** at any time to restore the clean demo dataset.

## Known Limitations

- The `demo123` teacher passcode is a lightweight **demonstration gate**, not production-grade multi-user authentication. Set `TEACHER_PASSCODE` in Secrets before sharing broadly.
- Random local voting/submission tokens are **pseudonymous**, not mathematically guaranteed absolute anonymity.
- Automated Gemini redaction reduces identifying details but cannot guarantee catching every subtle clue.
- Learning Recovery Loop comparisons show unmatched cohort counts (`n₁` vs `n₂`) and do not establish statistical proof from small samples.
- Please review and harden `firestore.rules` before deploying to a broad public production environment.
