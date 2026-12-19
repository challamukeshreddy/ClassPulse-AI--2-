import { useEffect, useState, type FormEvent } from 'react';
import { Link, useParams } from 'react-router-dom';
import {
  CheckCircle2,
  XCircle,
  ArrowRight,
  ThumbsUp,
  Send,
  RefreshCw,
  AlertCircle,
  ShieldCheck,
  Languages,
} from 'lucide-react';
import {
  getSessionById,
  subscribeSessionDoubts,
  submitCleanedDoubt,
  submitQuizResponse,
  upvoteDoubtAtomic,
} from '../firebase/firestoreService';
import { checkAnswerApi, cleanDoubtApi, gradeQuizApi } from '../services/api';
import {
  getLocalVotedDoubtIds,
  getOrCreateSessionToken,
  getOrCreateVoteToken,
  hasSubmittedQuizLocally,
  markLocalDoubtVoted,
  markQuizSubmittedLocally,
} from '../utils/tokens';
import { formatCoarseTime } from '../utils/analytics';
import type { ConfidenceRating, DoubtDoc, SessionDoc } from '../types/classpulse';

const OPTION_LETTERS = ['A', 'B', 'C', 'D'];

const CONFIDENCE_OPTIONS: { value: ConfidenceRating; label: string; ariaLabel: string }[] = [
  { value: 'not_confident', label: 'Not sure', ariaLabel: 'Not confident' },
  { value: 'somewhat_confident', label: 'Somewhat', ariaLabel: 'Somewhat confident' },
  { value: 'very_confident', label: 'Very sure', ariaLabel: 'Very confident' },
];

type StudentStep = 'welcome' | 'quiz' | 'results';

interface QuestionFeedback {
  selectedIndex: number;
  isCorrect: boolean;
  correctAnswerIndex: number;
  explanation: string;
}

export function StudentPage() {
  const { sessionId = '' } = useParams<{ sessionId: string }>();

  const [session, setSession] = useState<SessionDoc | null>(null);
  const [loadingSession, setLoadingSession] = useState(true);
  const [sessionError, setSessionError] = useState<string | null>(null);

  const [step, setStep] = useState<StudentStep>('welcome');
  const [currentIdx, setCurrentIdx] = useState(0);
  const [answers, setAnswers] = useState<(number | null)[]>([null, null, null, null, null]);
  const [confidenceRatings, setConfidenceRatings] = useState<ConfidenceRating[]>([
    'skipped',
    'skipped',
    'skipped',
    'skipped',
    'skipped',
  ]);
  const [pendingConfidence, setPendingConfidence] = useState<ConfidenceRating>('skipped');
  const [feedbackMap, setFeedbackMap] = useState<Record<number, QuestionFeedback>>({});
  const [checkingAnswer, setCheckingAnswer] = useState(false);
  const [quizError, setQuizError] = useState<string | null>(null);

  const [submittingQuiz, setSubmittingQuiz] = useState(false);
  const [finalScore, setFinalScore] = useState<number | null>(null);
  const [alreadySubmitted, setAlreadySubmitted] = useState(false);

  // Anonymous Doubt & Live Feed state
  const [doubtText, setDoubtText] = useState('');
  const [cleaningDoubt, setCleaningDoubt] = useState(false);
  const [doubtError, setDoubtError] = useState<string | null>(null);
  const [doubtSuccessNotice, setDoubtSuccessNotice] = useState<string | null>(null);
  const [doubts, setDoubts] = useState<DoubtDoc[]>([]);
  const [votedIds, setVotedIds] = useState<Set<string>>(new Set());
  const [upvotingId, setUpvotingId] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    setLoadingSession(true);
    setSessionError(null);

    if (!sessionId) {
      setSessionError('Missing session ID.');
      setLoadingSession(false);
      return;
    }

    setVotedIds(getLocalVotedDoubtIds(sessionId));
    if (hasSubmittedQuizLocally(sessionId)) {
      setAlreadySubmitted(true);
    }

    getSessionById(sessionId)
      .then((found) => {
        if (!active) return;
        if (!found) {
          setSessionError('This classroom session was not found. Double-check the QR code or session link.');
        } else {
          setSession(found);
        }
      })
      .catch((err) => {
        if (!active) return;
        setSessionError(err instanceof Error ? err.message : 'Unable to load session from Firestore.');
      })
      .finally(() => {
        if (active) setLoadingSession(false);
      });

    return () => {
      active = false;
    };
  }, [sessionId]);

  useEffect(() => {
    if (!sessionId || !session) return;
    const unsub = subscribeSessionDoubts(
      sessionId,
      (list) => setDoubts(list),
      () => {
        // Keep UI calm if listener disconnects briefly
      }
    );
    return unsub;
  }, [sessionId, session]);

  const handleSelectOption = async (optionIdx: number) => {
    if (!session || checkingAnswer) return;
    // Do not allow changing already submitted answer for this question
    if (feedbackMap[currentIdx]) return;

    setCheckingAnswer(true);
    setQuizError(null);

    try {
      const check = await checkAnswerApi({
        encryptedAnswerKey: session.encryptedAnswerKey,
        questionIndex: currentIdx,
        selectedIndex: optionIdx,
      });

      const nextAnswers = [...answers];
      nextAnswers[currentIdx] = optionIdx;
      setAnswers(nextAnswers);

      const nextConfidence = [...confidenceRatings];
      nextConfidence[currentIdx] = pendingConfidence;
      setConfidenceRatings(nextConfidence);

      setFeedbackMap((prev) => ({
        ...prev,
        [currentIdx]: {
          selectedIndex: optionIdx,
          isCorrect: check.isCorrect,
          correctAnswerIndex: check.correctAnswerIndex,
          explanation: check.explanation,
        },
      }));
    } catch (err) {
      setQuizError(err instanceof Error ? err.message : 'Could not check your answer. Please retry.');
    } finally {
      setCheckingAnswer(false);
    }
  };

  const handleNextOrFinish = async () => {
    if (!session) return;
    if (currentIdx < session.questionSet.length - 1) {
      setCurrentIdx((idx) => idx + 1);
      setPendingConfidence('skipped');
      setQuizError(null);
      return;
    }

    const numericAnswers = answers.map((a) => (a === null ? 0 : a));
    if (answers.some((a) => a === null)) {
      setQuizError('Please answer all questions before finishing.');
      return;
    }

    setSubmittingQuiz(true);
    setQuizError(null);

    try {
      const graded = await gradeQuizApi({
        encryptedAnswerKey: session.encryptedAnswerKey,
        answers: numericAnswers,
      });

      const rawToken = getOrCreateSessionToken(session.id);
      if (!hasSubmittedQuizLocally(session.id)) {
        await submitQuizResponse({
          sessionId: session.id,
          answers: numericAnswers,
          correctFlags: graded.correctFlags,
          score: graded.score,
          confidenceRatings,
          rawSessionToken: rawToken,
          isDemo: session.isDemo,
        });
        markQuizSubmittedLocally(session.id);
      }
      setFinalScore(graded.score);
      setAlreadySubmitted(true);
      setStep('results');
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.includes('permission') || msg.includes('already')) {
        // Duplicate token rejected by Firestore rules — gracefully transition
        setAlreadySubmitted(true);
        setStep('results');
      } else {
        setQuizError('Could not save your quiz response. Please try again.');
      }
    } finally {
      setSubmittingQuiz(false);
    }
  };

  const handleSubmitDoubt = async (e: FormEvent) => {
    e.preventDefault();
    if (!session) return;
    const raw = doubtText.trim();
    if (raw.length < 3) {
      setDoubtError('Please write your doubt (at least 3 characters).');
      return;
    }

    setCleaningDoubt(true);
    setDoubtError(null);
    setDoubtSuccessNotice(null);

    try {
      // Raw doubt is NEVER saved to Firestore — cleaned server-side first!
      const cleaned = await cleanDoubtApi({ rawDoubt: raw, topic: session.topic });
      await submitCleanedDoubt({
        sessionId: session.id,
        cleaned,
        isDemo: session.isDemo,
      });

      setDoubtText('');
      const parts = [`Shared anonymously (${cleaned.language}).`];
      if (cleaned.redactedSomething) {
        parts.push('Identifying details were removed before saving.');
      }
      if (cleaned.unsure) {
        parts.push('The phrasing seemed slightly ambiguous, so your teacher sees an uncertainty flag.');
      }
      setDoubtSuccessNotice(parts.join(' '));
    } catch (err) {
      setDoubtError(
        err instanceof Error
          ? err.message
          : 'Privacy cleanup failed. Your raw doubt was NOT saved. Please retry.'
      );
    } finally {
      setCleaningDoubt(false);
    }
  };

  const handleUpvote = async (doubtId: string) => {
    if (!session || votedIds.has(doubtId) || upvotingId) return;
    setUpvotingId(doubtId);
    try {
      const token = getOrCreateVoteToken(session.id);
      const outcome = await upvoteDoubtAtomic({
        sessionId: session.id,
        doubtId,
        rawVoteToken: token,
        isDemo: session.isDemo,
      });
      markLocalDoubtVoted(session.id, doubtId);
      setVotedIds((prev) => new Set(prev).add(doubtId));
      if (outcome === 'already_voted') {
        setDoubtSuccessNotice('You already upvoted this doubt from this browser.');
      }
    } catch (err) {
      setDoubtError(err instanceof Error ? err.message : 'Unable to register upvote.');
    } finally {
      setUpvotingId(null);
    }
  };

  if (loadingSession) {
    return (
      <main className="min-h-screen bg-[#F7F8FC] flex items-center justify-center p-6">
        <div className="text-center">
          <RefreshCw className="w-7 h-7 text-[#3152E0] animate-spin mx-auto mb-3" />
          <p className="text-sm text-slate-600">Loading classroom session…</p>
        </div>
      </main>
    );
  }

  if (sessionError || !session) {
    return (
      <main className="min-h-screen bg-[#F7F8FC] flex items-center justify-center p-6">
        <div className="max-w-md w-full bg-white border border-slate-200 rounded-2xl p-8 text-center">
          <AlertCircle className="w-10 h-10 text-rose-600 mx-auto mb-3" />
          <h1 className="font-display text-xl font-bold text-slate-900 mb-2">
            Session unavailable
          </h1>
          <p className="text-sm text-slate-600 mb-6">{sessionError || 'Session not found.'}</p>
          <Link
            to="/"
            className="inline-flex items-center justify-center px-5 py-3 rounded-xl bg-[#3152E0] text-white text-sm font-semibold"
          >
            Back to ClassPulse AI
          </Link>
        </div>
      </main>
    );
  }

  const currentQuestion = session.questionSet[currentIdx];
  const currentFeedback = feedbackMap[currentIdx];
  const progressPercent = Math.round(((currentIdx + (currentFeedback ? 1 : 0)) / session.questionSet.length) * 100);

  return (
    <div className="min-h-screen bg-[#F7F8FC] flex flex-col">
      {/* Compact mobile-first header (<= 10% viewport height) */}
      <header className="bg-white border-b border-slate-200 px-4 h-14 flex items-center justify-between gap-4">
        <Link to="/" className="font-display text-base font-extrabold text-slate-900 whitespace-nowrap shrink-0">
          ClassPulse AI
        </Link>
        <span className="text-xs text-slate-500 truncate">
          {session.topic}
          {session.isDemo ? ' · DEMO' : ''}
        </span>
      </header>

      <main className="flex-1 w-full max-w-xl mx-auto px-4 py-6 sm:py-10 space-y-6">
        {/* Session not active notice */}
        {session.status === 'draft' && (
          <div className="bg-amber-50 border border-amber-200 rounded-2xl p-6 text-center">
            <h1 className="font-display text-xl font-bold text-amber-950 mb-1">
              Waiting for your teacher
            </h1>
            <p className="text-sm text-amber-800">
              This quiz is still being reviewed. Please refresh in a moment once your teacher starts the live session.
            </p>
          </div>
        )}

        {/* Step 1: Welcome */}
        {session.status !== 'draft' && step === 'welcome' && (
          <section className="bg-white border border-slate-200 rounded-3xl p-6 sm:p-8 text-center">
            <p className="text-xs font-semibold text-[#3152E0] mb-2">
              {session.subject}
              {session.isDemo ? ' · DEMO DATA' : ''}
            </p>
            <h1 className="font-display text-3xl font-extrabold text-slate-900 mb-3 text-balance">
              {session.topic}
            </h1>
            <p className="text-sm sm:text-base text-slate-600 mb-8 max-w-sm mx-auto leading-relaxed">
              Answer 5 quick questions and ask any doubt anonymously in English, Telugu, or mixed language. No login or name needed.
            </p>

            {alreadySubmitted ? (
              <div className="space-y-3">
                <p className="text-sm font-medium text-teal-800 bg-teal-50 border border-teal-200 rounded-xl p-3">
                  You already completed this quiz on this device. You can still ask doubts or upvote helpful ones below.
                </p>
                <button
                  type="button"
                  onClick={() => setStep('results')}
                  className="w-full min-h-[52px] rounded-xl bg-[#3152E0] hover:bg-[#2541BA] text-white font-semibold text-base pulse-transition"
                >
                  Go to Doubts &amp; Feed
                </button>
              </div>
            ) : session.status === 'completed' ? (
              <div className="space-y-3">
                <p className="text-sm text-slate-600 bg-slate-50 border border-slate-200 rounded-xl p-3">
                  This quiz session has ended, but you can still view or upvote doubts.
                </p>
                <button
                  type="button"
                  onClick={() => setStep('results')}
                  className="w-full min-h-[52px] rounded-xl bg-[#3152E0] hover:bg-[#2541BA] text-white font-semibold text-base pulse-transition"
                >
                  View Doubt Feed
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setStep('quiz')}
                className="w-full min-h-[54px] inline-flex items-center justify-center gap-2 rounded-xl bg-[#3152E0] hover:bg-[#2541BA] text-white font-semibold text-base pulse-transition"
              >
                Start Quiz
                <ArrowRight className="w-5 h-5" />
              </button>
            )}

            <div className="mt-6 pt-5 border-t border-slate-100 flex items-center justify-center gap-2 text-xs text-slate-500">
              <ShieldCheck className="w-4 h-4 text-teal-700 shrink-0" />
              <span>No name, email, or IP stored. Timestamps rounded to 10 minutes.</span>
            </div>
          </section>
        )}

        {/* Step 2: One-question-per-screen interactive quiz */}
        {step === 'quiz' && currentQuestion && (
          <section className="bg-white border border-slate-200 rounded-3xl p-6 space-y-6">
            <div>
              <div className="flex items-center justify-between text-xs text-slate-500 mb-2">
                <span className="font-mono font-semibold text-[#3152E0]">
                  Question {currentIdx + 1} of {session.questionSet.length}
                </span>
                <span>
                  {currentQuestion.conceptTag} · {currentQuestion.difficulty}
                </span>
              </div>
              <div className="w-full h-2 bg-slate-100 rounded-full overflow-hidden">
                <div
                  className="h-full bg-[#3152E0] pulse-transition"
                  style={{ width: `${progressPercent}%` }}
                />
              </div>
            </div>

            <h2 className="font-display text-xl font-bold text-slate-900 leading-snug">
              {currentQuestion.question}
            </h2>

            {/* Optional confidence picker BEFORE selecting answer */}
            {!currentFeedback && (
              <fieldset>
                <legend className="text-xs font-medium text-slate-500 mb-2">
                  Optional: How confident are you about your answer?
                </legend>
                <div className="grid grid-cols-3 gap-2">
                  {CONFIDENCE_OPTIONS.map((opt) => (
                    <button
                      key={opt.value}
                      type="button"
                      aria-label={opt.ariaLabel}
                      onClick={() => setPendingConfidence(opt.value)}
                      className={`min-h-[40px] px-2 py-1.5 rounded-lg border text-xs font-medium whitespace-nowrap pulse-transition ${
                        pendingConfidence === opt.value
                          ? 'bg-indigo-50 border-[#3152E0] text-[#3152E0]'
                          : 'bg-slate-50 border-slate-200 text-slate-600 hover:bg-slate-100'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </fieldset>
            )}

            {/* 4 Large Option Buttons */}
            <div className="space-y-3">
              {currentQuestion.options.map((opt, optIdx) => {
                const isSelected = currentFeedback?.selectedIndex === optIdx;
                const isRightOption = currentFeedback?.correctAnswerIndex === optIdx;

                let styleClass =
                  'bg-white border-slate-200 text-slate-800 hover:border-[#3152E0] hover:bg-indigo-50/40';
                if (currentFeedback) {
                  if (isRightOption) {
                    styleClass = 'bg-teal-50 border-teal-500 text-teal-950 font-semibold';
                  } else if (isSelected && !currentFeedback.isCorrect) {
                    styleClass = 'bg-rose-50 border-rose-400 text-rose-950 font-medium';
                  } else {
                    styleClass = 'bg-slate-50 border-slate-200 text-slate-400';
                  }
                }

                return (
                  <button
                    key={`${currentQuestion.id}-${optIdx}`}
                    type="button"
                    disabled={Boolean(currentFeedback) || checkingAnswer}
                    onClick={() => handleSelectOption(optIdx)}
                    className={`w-full min-h-[56px] text-left rounded-xl border-2 px-4 py-3.5 text-sm sm:text-base flex items-center gap-3 pulse-transition disabled:cursor-default ${styleClass}`}
                  >
                    <span className="font-mono text-xs font-bold w-6 h-6 rounded-md bg-slate-100 text-slate-700 flex items-center justify-center shrink-0">
                      {OPTION_LETTERS[optIdx]}
                    </span>
                    <span className="flex-1">{opt}</span>
                    {currentFeedback && isRightOption && (
                      <CheckCircle2 className="w-5 h-5 text-teal-700 shrink-0" />
                    )}
                    {currentFeedback && isSelected && !currentFeedback.isCorrect && (
                      <XCircle className="w-5 h-5 text-rose-600 shrink-0" />
                    )}
                  </button>
                );
              })}
            </div>

            {checkingAnswer && (
              <div className="flex items-center justify-center gap-2 text-sm text-slate-500">
                <RefreshCw className="w-4 h-4 animate-spin" />
                Checking answer…
              </div>
            )}

            {quizError && (
              <div role="alert" className="bg-rose-50 border border-rose-200 rounded-xl p-3 text-sm text-rose-800 flex items-start gap-2">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{quizError}</span>
              </div>
            )}

            {currentFeedback && (
              <div
                className={`rounded-2xl border p-4 space-y-3 ${
                  currentFeedback.isCorrect
                    ? 'bg-teal-50/70 border-teal-200 text-teal-950'
                    : 'bg-rose-50/70 border-rose-200 text-rose-950'
                }`}
              >
                <p className="text-sm font-bold">
                  {currentFeedback.isCorrect ? 'Correct!' : 'Not quite — here is why:'}
                </p>
                <p className="text-sm leading-relaxed">{currentFeedback.explanation}</p>
                <button
                  type="button"
                  onClick={handleNextOrFinish}
                  disabled={submittingQuiz}
                  className="w-full min-h-[50px] inline-flex items-center justify-center gap-2 rounded-xl bg-slate-900 hover:bg-slate-800 disabled:opacity-60 text-white text-sm font-semibold pulse-transition"
                >
                  {submittingQuiz ? (
                    <>
                      <RefreshCw className="w-4 h-4 animate-spin" />
                      Saving score…
                    </>
                  ) : currentIdx < session.questionSet.length - 1 ? (
                    <>
                      Next Question
                      <ArrowRight className="w-4 h-4" />
                    </>
                  ) : (
                    'See My Score & Ask Doubts'
                  )}
                </button>
              </div>
            )}
          </section>
        )}

        {/* Step 3: Score + Anonymous Doubt Submission + Doubt Feed */}
        {step === 'results' && (
          <div className="space-y-6">
            {finalScore !== null && (
              <section className="bg-white border border-slate-200 rounded-3xl p-6 text-center">
                <p className="text-xs font-semibold text-teal-700 mb-1">Quiz complete</p>
                <p className="font-mono tabular-nums text-5xl font-bold text-slate-900 my-2">
                  {finalScore}/{session.questionSet.length}
                </p>
                <p className="text-sm text-slate-600">
                  Saved anonymously — no name, email, or IP recorded.
                </p>
              </section>
            )}

            {/* Anonymous Doubt Box */}
            <section className="bg-white border border-slate-200 rounded-3xl p-6">
              <div className="flex items-start gap-3 mb-4">
                <div className="w-10 h-10 rounded-xl bg-indigo-50 text-[#3152E0] flex items-center justify-center shrink-0">
                  <Languages className="w-5 h-5" />
                </div>
                <div>
                  <h2 className="font-display text-lg font-bold text-slate-900">
                    Still confused? Ask your doubt anonymously.
                  </h2>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Write in English, Telugu (తెలుగు), or mixed Telugu-English. Gemini strips identifying phrases before saving — raw text is never stored.
                  </p>
                </div>
              </div>

              <form onSubmit={handleSubmitDoubt} className="space-y-3">
                <textarea
                  aria-label="Ask your doubt anonymously"
                  value={doubtText}
                  onChange={(e) => setDoubtText(e.target.value)}
                  placeholder="Example: Recursion lo base case miss aithe enduku error vastundi? (Don’t include your name or seat)"
                  rows={3}
                  maxLength={1200}
                  disabled={cleaningDoubt}
                  className="w-full rounded-xl border border-slate-300 px-3.5 py-3 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#3152E0]/30 focus:border-[#3152E0] resize-none"
                />

                {doubtError && (
                  <div role="alert" className="bg-rose-50 border border-rose-200 rounded-xl p-3 text-xs text-rose-800 flex items-start justify-between gap-3">
                    <span className="flex items-start gap-2">
                      <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                      {doubtError}
                    </span>
                    <button
                      type="button"
                      onClick={() => setDoubtError(null)}
                      className="font-semibold underline whitespace-nowrap"
                    >
                      Dismiss
                    </button>
                  </div>
                )}

                {doubtSuccessNotice && (
                  <div className="bg-teal-50 border border-teal-200 rounded-xl p-3 text-xs text-teal-900 flex items-start gap-2">
                    <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                    <span>{doubtSuccessNotice}</span>
                  </div>
                )}

                <button
                  type="submit"
                  disabled={cleaningDoubt || doubtText.trim().length < 3}
                  className="w-full min-h-[48px] inline-flex items-center justify-center gap-2 rounded-xl bg-[#3152E0] hover:bg-[#2541BA] disabled:opacity-50 text-white text-sm font-semibold pulse-transition"
                >
                  {cleaningDoubt ? (
                    <>
                      <RefreshCw className="w-4 h-4 animate-spin" />
                      Cleaning &amp; translating…
                    </>
                  ) : (
                    <>
                      <Send className="w-4 h-4" />
                      Clean &amp; Post Anonymously
                    </>
                  )}
                </button>
              </form>
            </section>

            {/* Student Doubt Feed with Upvotes */}
            <section className="space-y-3" aria-label="Classroom doubt feed">
              <div className="flex items-baseline justify-between px-1">
                <h2 className="font-display text-base font-bold text-slate-900">
                  Class doubt feed
                </h2>
                <span className="font-mono tabular-nums text-xs text-slate-500">
                  {doubts.length} doubts
                </span>
              </div>

              {doubts.length === 0 ? (
                <div className="bg-white border border-slate-200 rounded-2xl p-8 text-center text-sm text-slate-500">
                  No doubts yet. Be the first to ask anonymously above.
                </div>
              ) : (
                doubts.map((doubt) => {
                  const hasVoted = votedIds.has(doubt.id);
                  const showTranslation =
                    doubt.englishVersion.trim().toLowerCase() !==
                    doubt.cleanedDoubt.trim().toLowerCase();
                  return (
                    <article
                      key={doubt.id}
                      className="bg-white border border-slate-200 rounded-2xl p-4 flex items-start justify-between gap-3"
                    >
                      <div className="min-w-0 flex-1 space-y-1.5">
                        <p className="text-xs text-slate-500">
                          {doubt.topicTag} · {doubt.language} · {formatCoarseTime(doubt.createdAt)}
                        </p>
                        <p className="text-sm font-medium text-slate-900 leading-relaxed">
                          {doubt.cleanedDoubt}
                        </p>
                        {showTranslation && (
                          <p className="text-xs text-slate-600 leading-relaxed">
                            English: {doubt.englishVersion}
                          </p>
                        )}
                      </div>

                      <button
                        type="button"
                        onClick={() => handleUpvote(doubt.id)}
                        disabled={hasVoted || upvotingId === doubt.id}
                        aria-label={`Upvote doubt (${doubt.upvoteCount} upvotes)`}
                        className={`min-h-[44px] min-w-[54px] px-2.5 rounded-xl border flex flex-col items-center justify-center gap-0.5 text-xs font-mono tabular-nums pulse-transition shrink-0 ${
                          hasVoted
                            ? 'bg-indigo-50 border-[#3152E0] text-[#3152E0] font-semibold'
                            : 'bg-slate-50 border-slate-200 text-slate-700 hover:bg-slate-100'
                        }`}
                      >
                        <ThumbsUp className="w-3.5 h-3.5" />
                        <span>{doubt.upvoteCount}</span>
                      </button>
                    </article>
                  );
                })
              )}

              <p className="text-xs text-slate-500 text-center px-4 pt-2">
                Random browser tokens prevent duplicate upvotes without accounts (pseudonymous, not guaranteed absolute anonymity).
              </p>
            </section>
          </div>
        )}
      </main>
    </div>
  );
}
