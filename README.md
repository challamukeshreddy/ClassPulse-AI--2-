# ClassPulse AI

**Teach. Play. Understand. Improve.**

ClassPulse AI is a real-time classroom feedback and **Learning Recovery Loop** web application. Teachers launch topic-based diagnostic quizzes with a QR code and 6-digit numeric joining code, students respond anonymously from their phones and submit doubts in English, Telugu, or mixed Telugu-English, and Google Gemini turns calculated quiz statistics and privacy-filtered doubts into an actionable revision plan.

---

## Table of Contents

- [Project Overview](#project-overview)
- [Problem Statement](#problem-statement)
- [Our Solution](#our-solution)
- [Key Features](#key-features)
- [How ClassPulse AI Works](#how-classpulse-ai-works)
- [System Architecture](#system-architecture)
- [Technology Stack](#technology-stack)
- [AI Integration and Gemini Model Usage](#ai-integration-and-gemini-model-usage)
- [Database Structure (Cloud Firestore)](#database-structure-cloud-firestore)
- [Application Screenshots](#application-screenshots)
- [Project Folder Structure](#project-folder-structure)
- [Installation and Setup](#installation-and-setup)
- [Environment Variables](#environment-variables)
- [Running Locally](#running-locally)
- [Running Tests and Verification](#running-tests-and-verification)
- [Deployment Notes](#deployment-notes)
- [API Endpoints](#api-endpoints)
- [Privacy and Security Considerations](#privacy-and-security-considerations)
- [Current Limitations](#current-limitations)
- [Future Enhancements](#future-enhancements)
- [Team Members](#team-members)
- [Contributing](#contributing)

---

## Project Overview

ClassPulse AI gives instructors immediate visibility into classroom understanding during or right after a lecture—without requiring student accounts, emails, or real names. All quantitative metrics are computed deterministically by application code, while Google Gemini focuses strictly on generating diagnostic questions, bilingual doubt redaction/translation, semantic confusion grouping, and grounded instructional insights.

### Application Routes

| Route | Purpose |
| --- | --- |
| `/` | Landing page with 6-digit **Join with code** input and links to the demo quiz and teacher dashboard |
| `/teacher` | Teacher dashboard protected by a server-verified passcode gate (`demo123` in demo mode) |
| `/s/:sessionId` | Mobile-first anonymous student quiz, instant feedback, doubt submission, and live doubt feed |

---

## Problem Statement

In a class of 80 students, shy students often hesitate to ask questions. Teachers cannot identify which concepts students struggle to understand until exam results arrive.

ClassPulse AI helps teachers identify learning gaps early by allowing students to participate in quizzes and anonymously submit doubts.

---

## Our Solution

ClassPulse AI closes the feedback gap within the same class period through a continuous **Learning Recovery Loop**:

1. **Quick Diagnostic Check:** Teachers generate and approve concise topic-based MCQs (3, 5, 7, or 10 questions — backend schema supports 1–10) in one structured Gemini request.
2. **Frictionless Anonymous Access:** Students join via a projected **QR code** or a **6-digit numeric joining code** without signing up.
3. **Privacy-First Multilingual Doubts:** Students ask doubts in English, Telugu, or mixed Telugu-English. Gemini strips identifying details and translates doubts server-side before saving; raw doubt text is never stored in Firestore.
4. **Actionable Revision Insights:** Application code computes scores, accuracy, and participation metrics in real time, **Privacy Guard** suppresses small doubt clusters (`< 3` submissions), and Gemini produces a scannable 5-minute revision plan.
5. **Follow-Up Comparison:** Teachers run a targeted follow-up quiz linked to the original session and compare Class 1 vs. Class 2 performance side by side.

---

## Key Features

- **AI-Assisted Quiz Creation & Review:** Generate topic-specific MCQs with 4 options, correct answer index, explanation, concept tag, and difficulty (`easy`, `medium`, `hard`). Teachers can edit, regenerate, and approve before launching.
- **Dual Student Joining (QR + 6-Digit Code):** Project a full-screen QR code alongside a unique, collision-free 6-digit numeric joining code with copy buttons. Shareable QR URLs handle preview/localhost vs. public HTTPS origins via `src/utils/qrUrl.ts`.
- **No-Account Anonymous Student Flow:** Optional temporary fun nickname stays strictly in client React state and is never sent to any API or saved. Students answer one question at a time with optional confidence ratings and instant feedback.
- **Server-Side Answer Verification & Grading:** Answer keys are encrypted with AES-256-GCM before storage in Firestore. Checking answers and grading require **zero Gemini calls**.
- **Concurrent Attempt Tracking:** Server-side `attempts` documents (`server/attempts.ts`) key each participant by `${sessionId}_${sha256(attemptToken)}` so concurrent submissions touch independent documents and retries remain idempotent.
- **Bilingual Doubt Cleanup & Live Feed:** Supports English, Telugu, and mixed Telugu-English doubts with automatic redaction flags, English translations, uncertainty flags, a 15-second client cooldown, and atomic deduplicated upvotes.
- **Semantic Doubt Grouping & Privacy Guard:** Groups cleaned doubts semantically with Gemini and suppresses any cluster with fewer than 3 doubt submissions server-side.
- **Live Teacher Analytics:** Real-time Recharts visualizations for score distribution, question-wise accuracy, hardest question, participation deduplication, language counts, and doubt trends.
- **Configurable Doubt Portal Duration:** Default 24-hour doubt window (selectable 1, 6, 12, 24, 48, or 72 hours; rules allow 1–168 hours) with live countdown.
- **5-Minute AI Teacher Report:** Structured summary containing a 2-minute brief, top confusing topics, weak quiz concepts, overall understanding, timed revision plan, and next-class suggestion.
- **Learning Recovery Loop:** Link a follow-up quiz to a completed session to compare question-wise accuracy and generate a grounded Gemini comparison verdict.
- **Free-Tier Gemini Optimization:** Centralized request queue (`server/geminiQueue.ts`) with concurrency limiting, 4,000 ms minimum spacing, controlled retries with exponential backoff + jitter, `Retry-After` handling, daily-quota circuit breaker, TTL caching, in-flight deduplication, and micro-batched doubt cleanup.
- **Built-In Demo Dataset:** One-click teacher-authorized **Reset Demo Data** (`POST /api/demo/reset`) scoped exclusively to demo records (`demo-recursion-v1` and `demo-recursion-followup-v1`) so real student data is never touched.

---

## How ClassPulse AI Works

### Teacher Workflow

1. Open `/teacher` and unlock the dashboard using the server-verified passcode (default demo gate: `demo123`).
2. Create a classroom session by specifying **Subject**, **Topic**, **Number of questions** (3, 5, 7, or 10), **Doubt portal duration** (default 24 hours), and optional class notes.
3. Review the Gemini-generated MCQs (edit text/options/answers/explanations or regenerate if needed) and approve to go live.
4. Share the session using the **QR code**, direct link, or **6-digit numeric joining code** (via the inline panel or full-screen **Project QR** modal with **Copy code** and **Copy link** buttons).
5. Monitor live participation, score distribution, question-wise accuracy, and **Privacy Guard** metrics on the **Live Dashboard**.
6. Review anonymous, cleaned doubts, optionally click **Group Doubts with Gemini**, and generate a **5-minute AI Report**.
7. Mark the session completed and launch a linked **Follow-up Quiz** in the **Recovery Loop** tab to compare Class 1 vs. Class 2 results.

### Student Workflow

1. Open the session by scanning the projected **QR code** or entering the **6-digit numeric joining code** under **Join with code** on `/`.
2. Join immediately without creating an account or entering email/real name (an optional temporary display nickname stays strictly in browser memory).
3. Answer each MCQ one screen at a time with an optional confidence rating (`Not sure`, `Somewhat`, `Very sure`).
4. Receive immediate server-verified feedback (`Correct!` or explanation of the right answer) and advance using **Next Question**; final submission saves the graded response anonymously to Firestore.
5. Submit doubts anonymously in English, Telugu, or mixed Telugu-English while the doubt portal is open, and browse or upvote other students' cleaned doubts (deduplicated via atomic Firestore transactions).

---

## System Architecture

```mermaid
flowchart LR
  subgraph Client["Frontend (React 19 + Vite)"]
    Landing["Landing Page (/)"]
    Student["Student Quiz (/s/:sessionId)"]
    Teacher["Teacher Dashboard (/teacher)"]
  end

  subgraph Server["Backend (Express - server.ts)"]
    Auth["Passcode Gate & Bearer Token"]
    JoinCodes["6-Digit Join Code Store (server/joinCodes.ts)"]
    Keys["AES-256-GCM Answer Keys (server/answerKey.ts)"]
    Attempts["Attempt Tracking (server/attempts.ts)"]
    GeminiSvc["Centralized Gemini Service (server/gemini.ts + geminiQueue.ts)"]
  end

  subgraph External["External Services"]
    Firestore["Firebase Cloud Firestore"]
    Gemini["Google Gemini API (gemini-3.1-flash-lite)"]
  end

  Landing -->|"POST /api/sessions/join-by-code"| JoinCodes
  Teacher --> Auth
  Teacher --> JoinCodes
  Teacher --> Keys
  Teacher --> GeminiSvc
  Student --> Attempts
  Student --> Keys
  Student --> GeminiSvc
  Student <-->|"Real-time listeners & atomic votes"| Firestore
  Teacher <-->|"Real-time listeners & reports"| Firestore
  JoinCodes --> Firestore
  Attempts --> Firestore
  GeminiSvc --> Gemini
```

### Division of Responsibilities

- **Application code calculates:** total participants, joined/in-progress/completed attempt counts, average score, score distribution, question-wise accuracy, hardest question, doubt counts, upvote counts, and Privacy Guard cluster filtering (`< 3` doubts suppressed).
- **Google Gemini interprets:** MCQ generation, bilingual doubt redaction/translation, semantic confusion clustering, revision recommendations, and follow-up comparison verdicts.

---

## Technology Stack

| Layer | Technologies Used |
| --- | --- |
| **Frontend** | React 19, TypeScript, Vite 8, Tailwind CSS v4, React Router 7 |
| **Charts & UI** | Recharts, `qrcode.react`, Lucide React |
| **Backend** | Node.js, Express 4, `tsx`, Zod 4, `dotenv` |
| **Database** | Firebase Cloud Firestore (`firebase` SDK 13) |
| **AI SDK & Model** | `@google/genai` (Interactions API), `gemini-3.1-flash-lite` (overridable via `GEMINI_MODEL`) |
| **Security & Crypto** | Node `crypto` (AES-256-GCM answer keys, HMAC-SHA256 teacher tokens, SHA-256 hashing, `crypto.randomInt` join codes, `scrypt` demo gate digest) |
| **Testing** | Node built-in test runner (`node:test`, `node:assert/strict`) executed via `tsx` |

---

## AI Integration and Gemini Model Usage

All Gemini calls are routed through a single server-side service ([server/gemini.ts](server/gemini.ts)) backed by [server/geminiQueue.ts](server/geminiQueue.ts). `@google/genai` is never imported in browser code, and `store: false` is set on every call.

- **Default Model:** `gemini-3.1-flash-lite` (override with `GEMINI_MODEL`; no silent fallback to a different model — returns HTTP `404` `model_unavailable` if unavailable).
- **Structured Output:** Uses `response_format` JSON schemas validated server-side with Zod before returning data to clients.
- **Traffic & Free-Tier Protection:**
  - Single shared `GoogleGenAI` client with SDK internal retries disabled (`retryOptions: { attempts: 1 }`, `{ maxRetries: 0 }`) so the queue holds sole retry control.
  - FIFO queue defaulting to `maxConcurrency: 1` and `minIntervalMs: 4000` (aligned with a 15 RPM free tier).
  - Up to `maxRetries: 3` (4 total attempts) using exponential backoff + random jitter and honoring `Retry-After` on temporary `429` errors.
  - Daily-quota circuit breaker stops retrying immediately on quota exhaustion and blocks further upstream calls during cooldown.
  - Bounded in-memory TTL cache (max 200 entries) and in-flight deduplication keyed by SHA-256 of normalized inputs (never logging API keys or raw doubts).
  - Micro-batched doubt cleanup groups concurrent submissions for the same topic (default batch size `5`, wait window `350 ms`) into a single Gemini request.
  - Per-operation `max_output_tokens` caps and compact JSON prompts.
- **Zero-AI Student Quiz Checks:** Checking individual answers and grading completed quizzes use AES-256-GCM decryption only—never calling Gemini.

### Server-Side Gemini Operations

| Operation | Endpoint | Cache TTL | Purpose |
| --- | --- | --- | --- |
| `generateQuiz` | `POST /api/ai/generate-quiz` | 30 min | Generates all requested MCQs, options, answers, explanations, concept tags, and difficulty in 1 request |
| `cleanDoubt` / `cleanDoubtBatch` | `POST /api/ai/clean-doubt`, `POST /api/ai/clean-doubts-batch` | 15 min | Privacy redaction, language detection, English translation, concept tag, and uncertainty flag (English, Telugu, mixed) |
| `groupDoubts` | `POST /api/ai/group-doubts` | 15 min | Semantic clustering ranked highest to lowest; server suppresses clusters with `< 3` doubts |
| `analyzeSession` | `POST /api/ai/analyze-session` | 15 min | Generates the structured 5-minute AI teacher report from calculated stats and privacy-approved doubts |
| `compareSessionResults` | `POST /api/ai/compare-sessions` | 15 min | Produces a grounded Learning Recovery Loop comparison verdict noting sample sizes (`n₁`, `n₂`) |

---

## Database Structure (Cloud Firestore)

Rules are defined in [firestore.rules](firestore.rules) with a global default-deny fallback and strict `hasAll` / `hasOnly` allowlists, size bounds, and ID validation.

| Collection | Document ID Pattern | Purpose |
| --- | --- | --- |
| `sessions` | `cls-<hex>` or demo IDs | Subject, topic, `status` (`draft`/`active`/`completed`), `questionSet` (public only), AES-256-GCM `encryptedAnswerKey`, `questionCount` (`1–10`), `doubtDurationHours`, `doubtDeadline`, optional `joinCode`, `parentSessionId`, `isDemo` |
| `joinCodes` | 6-digit numeric code | Maps a 6-digit joining code to `sessionId` and `createdAt` (mirrored from server-side `data/join-codes.json` when updated rules are deployed) |
| `attempts` | `${sessionId}_${tokenHash}` | Pseudonymous quiz participation and in-progress/completed attempt tracking |
| `responses` | `${sessionId}_${tokenHash}` | Immutable anonymous quiz responses (answers, `correctFlags`, `score`, `confidenceRatings`, 10-minute rounded `submittedAt`, `anonymousSessionTokenHash`, `isDemo`) |
| `doubts` | `dbt-<hex>` or demo IDs | Privacy-cleaned doubts only (raw text never stored), `cleanedDoubt`, `englishVersion`, `language`, `redactedSomething`, `unsure`, `topicTag`, `concept`, `clusterId`, `upvoteCount` |
| `doubtClusters` | `grp-${sessionId}` | Semantic Gemini-grouped clusters with `< 3` doubt submissions suppressed |
| `votes` | `${sessionId}_${doubtId}_${voteTokenHash}` | Immutable upvote deduplication records |
| `reports` | `rep-${sessionId}` | Saved 5-minute AI teacher reports and `statsSnapshot` |
| `comparisons` | `${parentSessionId}_${followUpSessionId}` | Saved Learning Recovery Loop verdicts |
| `test/connection` | Fixed path | Read-only Firestore connectivity check |

---

## Application Screenshots

> Replace the placeholders below with real screenshots captured from your running app.

| Screen | Placeholder |
| --- | --- |
| Landing Page & Join with Code | `![Landing Page](docs/screenshots/landing.png)` *(add image)* |
| Teacher Live Dashboard & Analytics | `![Teacher Dashboard](docs/screenshots/teacher-dashboard.png)` *(add image)* |
| QR Projection & 6-Digit Join Code Modal | `![QR Projection Modal](docs/screenshots/qr-modal.png)` *(add image)* |
| Mobile Student Quiz & Instant Feedback | `![Student Quiz](docs/screenshots/student-quiz.png)` *(add image)* |
| Anonymous Doubt Feed & Privacy Guard | `![Doubt Feed](docs/screenshots/doubt-feed.png)` *(add image)* |
| 5-Minute AI Report & Recovery Loop | `![AI Report](docs/screenshots/ai-report.png)` *(add image)* |

---

## Project Folder Structure

```text
.
├── .env.example                 # Environment variable template
├── .gitignore
├── README.md
├── bun.lock                     # Bun lockfile
├── firebase-applet-config.json  # Firebase web app & Firestore database config
├── firebase-blueprint.json      # Firestore entity schema blueprint
├── firebase.json                # Firestore config pointer
├── firestore.rules              # Cloud Firestore security rules
├── index.html                   # SPA HTML entry point
├── metadata.json
├── package.json
├── security_spec.md             # Data invariants & rejection test cases
├── server.ts                    # Express entry point (API + Vite dev / static prod)
├── tsconfig.json
├── vite.config.ts
├── public/
│   └── assets/aistudio/
├── server/
│   ├── answerKey.ts             # AES-256-GCM sealing/decryption & demo key fallback
│   ├── answerKey.test.ts        # Unit tests for answer key crypto & compatibility
│   ├── attempts.ts              # Server-side multi-student attempt & response tracking
│   ├── auth.ts                  # Teacher passcode gate & HMAC Bearer tokens
│   ├── demoKeys.ts              # Server-only canonical demo answer keys
│   ├── demoReset.ts             # Scoped server-side demo data deletion
│   ├── firestore.ts             # Server-side Firestore client helper
│   ├── gemini.ts                # Centralized Gemini API operations & doubt batching
│   ├── geminiQueue.ts           # Rate-limit queue, retry/backoff, circuit breaker, cache
│   ├── geminiQueue.test.ts      # Unit tests for queue, retries, breaker, and caching
│   ├── joinCodes.ts             # Collision-free 6-digit join code store
│   └── validation.ts            # Zod request & Gemini response schemas
└── src/
    ├── App.tsx                  # Route definitions
    ├── index.css                # Tailwind v4 styles
    ├── main.tsx                 # React entry point
    ├── assets/images/           # Editorial hero image
    ├── components/
    │   ├── AiReportView.tsx
    │   ├── ErrorBoundary.tsx
    │   ├── PrivacyGuardPanel.tsx
    │   ├── QrProjectionModal.tsx
    │   ├── QuestionReview.tsx
    │   ├── QuizCharts.tsx
    │   ├── RecoveryComparison.tsx
    │   └── SessionCreator.tsx
    ├── firebase/
    │   ├── config.ts            # Client Firebase initialization & error helper
    │   ├── demoSeed.ts          # Demo dataset seeding (fetches keys from server)
    │   └── firestoreService.ts  # Firestore queries, listeners, and atomic votes
    ├── pages/
    │   ├── LandingPage.tsx      # Overview & 6-digit code join form
    │   ├── StudentPage.tsx      # Mobile-first quiz, doubt form, live feed
    │   └── TeacherPage.tsx      # Sessions, Live Dashboard, AI Report, Recovery Loop
    ├── services/
    │   └── api.ts               # Typed fetch wrapper for /api/* routes
    ├── types/
    │   └── classpulse.ts        # Shared TypeScript interfaces
    └── utils/
        ├── analytics.ts         # Deterministic stats, deduplication, Privacy Guard
        ├── analytics.test.ts    # Analytics unit tests
        ├── qrUrl.ts             # Public vs. preview/localhost QR URL helpers
        ├── qrUrl.test.ts        # QR URL & participation deduplication tests
        └── tokens.ts            # Pseudonymous local tokens & SHA-256 helpers
```

*(Runtime-only `data/join-codes.json`, `node_modules/`, `dist/`, and `.env*` files are gitignored.)*

---

## Installation and Setup

### Prerequisites

- **Node.js** (tested locally with Node 24) or **Bun** (repository includes `bun.lock`)
- A **Google Gemini API key**
- A **Firebase project** with Cloud Firestore configured (see `firebase-applet-config.json`)

### Install Dependencies

Using **Bun** (recommended if installed, matches `bun.lock`):

```bash
bun install
```

Using **npm** (note: `package.json` pins `esbuild@^0.25.0` while `vite@8.x` lists `esbuild@^0.27.0 || ^0.28.0` as an optional peer dependency; on npm, use `--legacy-peer-deps` and ensure `react-is` is installed for `recharts`):

```bash
npm install --legacy-peer-deps
npm install react-is --no-save --legacy-peer-deps
```

*(On Windows PowerShell with script execution disabled, run `npm.cmd` instead of `npm`.)*

### Configure Environment Variables

Copy `.env.example` to `.env` and fill in your values:

```bash
cp .env.example .env
```

On Windows PowerShell:

```powershell
Copy-Item .env.example .env
```

---

## Environment Variables

Based on [.env.example](.env.example) and server code (`server.ts`, `server/auth.ts`, `server/answerKey.ts`, `server/gemini.ts`, `server/geminiQueue.ts`):

| Variable | Required | Default | Description |
| --- | --- | --- | --- |
| `GEMINI_API_KEY` | Yes | — | Server-side Google Gemini API key (never exposed to browser code) |
| `GEMINI_MODEL` | No | `gemini-3.1-flash-lite` | Overrides the centralized Gemini model ID |
| `APP_URL` | No | — | Hosted application URL (also referenced when building public QR URLs) |
| `PUBLIC_APP_URL` | No | — | Optional explicit HTTPS public origin fallback for QR links when previewing on `localhost` |
| `TEACHER_PASSCODE` | No | Demo gate (`demo123`) | Server-side override for unlocking `/teacher` |
| `ANSWER_KEY_SECRET` | No | Derived workspace key | Secret (`>= 8` characters) for AES-256-GCM answer key encryption; use the same value in dev and production, or leave unset to use the shared key derived from `firebase-applet-config.json` |
| `SESSION_SECRET` | No | Random in-memory key | Optional HMAC signing secret (`>= 16` characters) for teacher Bearer tokens across restarts |
| `PORT` | No | `3000` | HTTP port for the Express server |
| `NODE_ENV` | No | `development` | Set to `production` to serve built static files from `dist/` |

### Optional Gemini Free-Tier Tuning Variables

| Variable | Default | Description |
| --- | --- | --- |
| `GEMINI_MAX_CONCURRENCY` | `1` | Maximum simultaneous outbound Gemini requests (`1–4`) |
| `GEMINI_MIN_INTERVAL_MS` | `4000` | Minimum spacing between outgoing requests in ms (aligned with 15 RPM) |
| `GEMINI_MAX_RETRIES` | `3` | Maximum retries after the initial attempt on temporary errors (`0–5`) |
| `GEMINI_RETRY_BASE_MS` | `2000` | Base exponential backoff delay in ms |
| `GEMINI_RETRY_MAX_MS` | `16000` | Maximum backoff delay in ms |
| `GEMINI_REQUEST_TIMEOUT_MS` | `35000` | Per-attempt timeout in ms |
| `GEMINI_DAILY_QUOTA_COOLDOWN_MS` | `1800000` | Circuit-breaker cooldown in ms after daily quota exhaustion (30 min) |
| `GEMINI_CACHE_MAX_ENTRIES` | `200` | Maximum cached responses in memory |
| `GEMINI_DOUBT_BATCH_SIZE` | `5` | Max concurrent doubts cleaned per Gemini batch call (`1–10`) |
| `GEMINI_DOUBT_BATCH_WAIT_MS` | `350` | Micro-batching collection window in ms |

> Never commit `.env` or paste real API keys, secrets, or service account credentials into public repositories.

---

## Running Locally

Start the development server (Express API + Vite middleware on port `3000`):

```bash
npm run dev
```

Open **http://localhost:3000** in your browser.

For a production build:

```bash
npm run build
NODE_ENV=production npm start
```

Available scripts from [package.json](package.json):

| Script | Command | Purpose |
| --- | --- | --- |
| `dev` | `tsx server.ts` | Runs Express server with Vite dev middleware |
| `build` | `vite build` | Builds the React SPA into `dist/` |
| `start` | `node server.ts` | Runs the Express server (serves `dist/` when `NODE_ENV=production`) |
| `preview` | `vite preview` | Previews the built frontend only (without Express `/api/*` routes) |
| `lint` | `tsc --noEmit` | Runs TypeScript type checking |
| `clean` | `rm -rf dist server.js` | Removes build output |

### Quick Demo Walkthrough

1. Visit **http://localhost:3000/teacher** and unlock with **`demo123`** (unless `TEACHER_PASSCODE` is set).
2. The dashboard automatically ensures clearly labeled **`DEMO DATA`** sessions exist (`demo-recursion-v1` and `demo-recursion-followup-v1`). Use **Sessions → Reset Demo Data** at any time to restore the clean demo dataset.
3. Open **Live Dashboard** to view calculated Recharts metrics, the **QR code**, and the **6-digit joining code**.
4. Open **AI Report** or **Recovery Loop** to generate structured Gemini insights and comparison verdicts.
5. Visit **http://localhost:3000/** and enter the active session's 6-digit code under **Join with code** (or open `/s/:sessionId`).

---

## Running Tests and Verification

```bash
npm run lint
npx tsx server/answerKey.test.ts
npx tsx server/geminiQueue.test.ts
npx tsx src/utils/qrUrl.test.ts
```

Note: `src/utils/analytics.test.ts` is also included in the repository.

---

## Deployment Notes

- Build the SPA with `npm run build` and start the server with `NODE_ENV=production` so Express serves both `/api/*` routes and the compiled `dist/` bundle (`server.ts`).
- Configure `GEMINI_API_KEY`, `APP_URL` / `PUBLIC_APP_URL`, `TEACHER_PASSCODE`, `ANSWER_KEY_SECRET` (same value across environments, or omit to use the shared config-derived key), and `SESSION_SECRET` in your hosting platform's secrets manager.
- Deploy updated [firestore.rules](firestore.rules) via Firebase CLI/Console if you want Firestore-level mirroring of `joinCodes/{code}` and the `attempts` collection enabled in your Cloud Firestore database.
- `server/joinCodes.ts` persists joining codes to local `data/join-codes.json` when Firestore `joinCodes` writes are unavailable under older rules; for multi-instance or ephemeral container deployments, ensure the updated `firestore.rules` are deployed.
- For QR codes scanned from student phones, ensure `APP_URL` or `PUBLIC_APP_URL` is set to an HTTPS origin reachable by students (not `localhost`).

---

## API Endpoints

Teacher-protected routes require `Authorization: Bearer <token>` obtained from `POST /api/teacher/login`.

| Method | Endpoint | Auth | Purpose |
| --- | --- | --- | --- |
| `GET` | `/api/health` | Public | Server health and `geminiConfigured` flag |
| `GET` | `/api/config/public` | Public | Public runtime config (e.g. safe public app URL for QR links) |
| `POST` | `/api/teacher/login` | Public | Verifies teacher passcode and issues HMAC-signed Bearer token |
| `GET` | `/api/teacher/verify` | Teacher | Verifies active teacher Bearer token |
| `POST` | `/api/quiz/seal-keys` | Teacher | Encrypts quiz answer keys with AES-256-GCM |
| `POST` | `/api/quiz/reveal-keys` | Teacher | Decrypts answer keys for draft review |
| `GET` | `/api/sessions/join-codes` | Teacher | Lists session-to-6-digit-code mappings |
| `POST` | `/api/sessions/join-code` | Teacher | Creates or returns a unique 6-digit joining code for a session |
| `POST` | `/api/sessions/join-by-code` | Public | Validates a 6-digit code against live Firestore status/deadline and returns safe routing metadata |
| `POST` | `/api/demo/seed-keys` | Teacher | Returns canonical demo answer keys and sealed envelopes for demo seeding |
| `POST` | `/api/demo/reset` | Teacher | Deletes only `isDemo == true` records scoped to the two demo session IDs |
| `POST` | `/api/quiz/attempt/start` | Public | Starts or resumes a pseudonymous quiz attempt |
| `POST` | `/api/quiz/check-answer` | Public | Verifies a single answer against encrypted session key (**0 Gemini calls**) |
| `POST` | `/api/quiz/grade` | Public | Authoritatively grades all answers and persists completed response (**0 Gemini calls**) |
| `GET` | `/api/ai/metrics` | Teacher | Privacy-safe aggregate Gemini queue, retry, and cache metrics |
| `POST` | `/api/ai/generate-quiz` | Teacher | Generates all MCQs in 1 cached structured Gemini request |
| `POST` | `/api/ai/clean-doubt` | Public | Redacts, translates, and tags an anonymous doubt (micro-batched + cached) |
| `POST` | `/api/ai/clean-doubts-batch` | Public | Explicitly cleans 1–10 doubts in 1 Gemini request |
| `POST` | `/api/ai/group-doubts` | Teacher | Semantically groups doubts and suppresses clusters `< 3` server-side |
| `POST` | `/api/ai/analyze-session` | Teacher | Generates structured 5-minute AI teacher report |
| `POST` | `/api/ai/compare-sessions` | Teacher | Generates Learning Recovery Loop comparison verdict |

---

## Privacy and Security Considerations

See [security_spec.md](security_spec.md) for the full list of data invariants and rejected payloads.

- **No Student PII:** No names, emails, phone numbers, IPs, user IDs, or device fingerprints are stored in Firestore. Optional student nicknames stay strictly in ephemeral React memory.
- **Coarse Timestamps:** Quiz and doubt timestamps are rounded down to 10-minute boundaries to limit timing correlation.
- **Hidden Answer Keys:** `sessions` documents store public question fields only alongside AES-256-GCM `encryptedAnswerKey`. Canonical demo answer keys live strictly on the server (`server/demoKeys.ts`).
- **Raw Doubts Never Stored:** Student doubts pass through server-side Gemini redaction before anything is written to Firestore. Logs never include API keys or raw doubt text.
- **Privacy Guard (`< 3` Suppression):** Small doubt clusters with fewer than 3 submissions are suppressed server-side before returning to or storing for the teacher dashboard.
- **Immutable Responses & Atomic Votes:** `responses` and `votes` are create-only with deterministic hashed IDs, and `doubts` updates allow incrementing `upvoteCount` by exactly `+1`.
- **Demo Reset Isolation:** Destructive reset runs server-side behind teacher auth and queries only the canonical demo session IDs with `isDemo == true`.

---

## Current Limitations

- **Demo Passcode Gate:** `demo123` is a lightweight demonstration gate, not production multi-user teacher authentication. Configure `TEACHER_PASSCODE` before sharing broadly.
- **Pseudonymous Tokens:** Random local submission/voting tokens reduce tracking but are **pseudonymous**, not mathematically guaranteed anonymity.
- **Best-Effort AI Redaction:** Automated Gemini redaction reduces identifying details but cannot guarantee catching every subtle clue.
- **Free-Tier API Limits:** Gemini free-tier quotas (RPM/RPD) and transient upstream overload errors can slow or temporarily block AI generation; existing quizzes, answer checking, and Firestore analytics continue working during outages.
- **Unmatched Cohorts in Comparisons:** Learning Recovery Loop comparisons show independent sample counts (`n₁` vs. `n₂`) and do not establish statistical proof from small samples.
- **Local Join-Code Persistence Fallback:** When Firestore `joinCodes` rules are not deployed yet, 6-digit codes persist only in local `data/join-codes.json` on that server instance.
- **Security Rules Review:** `firestore.rules` allows anonymous classroom flows without Firebase Auth user accounts; review and harden rules (and consider Firebase Admin SDK) before broad public production use.
- **No License File:** No `LICENSE` file is currently present in this repository.

---

## Future Enhancements

- Production teacher authentication with Firebase Auth, per-teacher ownership checks, and Firebase Admin SDK on the backend.
- Full multi-instance persistence for joining codes and Gemini cache (e.g., deployed Firestore `joinCodes` rules or Redis).
- Support for additional regional languages beyond English, Telugu, and mixed Telugu-English.
- Exportable PDF/CSV teacher reports and classroom revision handouts.
- Accessibility audits and offline-resilient student submission queues.

---

## Team Members

> Fill in actual team member names, roles, and links before submitting.

| Name | Role | GitHub / Contact |
| --- | --- | --- |
| _TBD_ | _Role_ | _Link_ |
| _TBD_ | _Role_ | _Link_ |
| _TBD_ | _Role_ | _Link_ |

---

## Contributing

1. Fork or branch from `main` using a descriptive branch name (e.g., `feature/<name>` or `fix/<name>`).
2. Keep changes focused and preserve existing privacy invariants in [security_spec.md](security_spec.md) and [firestore.rules](firestore.rules).
3. Never commit `.env` files, API keys, raw student data, or `data/`.
4. Run `npm run lint`, `npm run build`, and the relevant tests before opening a pull request.
5. Submit a pull request explaining the problem, solution, and verification steps.
