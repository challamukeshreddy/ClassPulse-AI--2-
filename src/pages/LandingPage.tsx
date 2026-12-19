import { useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ArrowRight, QrCode, ShieldCheck, GitCompareArrows, AlertCircle, Hash } from 'lucide-react';
import { joinSessionByCodeApi } from '../services/api';

const HERO_IMAGE = '/src/assets/images/classpulse_hero_editorial_1797627518289.jpg';

export function LandingPage() {
  const navigate = useNavigate();
  const [sessionCode, setSessionCode] = useState('');
  const [joining, setJoining] = useState(false);
  const [joinError, setJoinError] = useState<string | null>(null);
  const [heroImgFailed, setHeroImgFailed] = useState(false);

  const handleJoin = async (e: FormEvent) => {
    e.preventDefault();
    const digitsOnly = sessionCode.replace(/\D/g, '').slice(0, 6);
    setJoinError(null);

    if (digitsOnly.length !== 6) {
      setJoinError('Please enter the 6-digit numeric joining code from your teacher.');
      return;
    }

    setJoining(true);
    try {
      const result = await joinSessionByCodeApi(digitsOnly);
      navigate(`/s/${encodeURIComponent(result.sessionId)}`);
    } catch (err) {
      setJoinError(
        err instanceof Error
          ? err.message
          : 'Could not verify that joining code. Please try again.'
      );
    } finally {
      setJoining(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#F7F8FC] text-slate-900 flex flex-col">
      {/* 3-Zone Top Bar Contract */}
      <header className="w-full max-w-6xl mx-auto px-6 h-16 flex items-center justify-between gap-8 border-b border-slate-200/80">
        <Link
          to="/"
          className="font-display text-lg font-extrabold tracking-tight text-slate-900 whitespace-nowrap shrink-0"
        >
          ClassPulse AI
        </Link>

        <nav className="hidden md:flex items-center gap-6 text-sm font-medium text-slate-600">
          <a href="#workflow" className="hover:text-slate-900 pulse-transition whitespace-nowrap shrink-0">
            How it works
          </a>
          <a href="#privacy" className="hover:text-slate-900 pulse-transition whitespace-nowrap shrink-0">
            Privacy Guard
          </a>
          <a href="#recovery" className="hover:text-slate-900 pulse-transition whitespace-nowrap shrink-0">
            Recovery Loop
          </a>
        </nav>

        <div className="shrink-0">
          <Link
            to="/teacher"
            className="inline-flex items-center justify-center px-4 py-2 rounded-lg bg-[#3152E0] hover:bg-[#2541BA] text-white text-sm font-medium pulse-transition whitespace-nowrap shrink-0"
          >
            Teacher Dashboard
          </Link>
        </div>
      </header>

      <main className="flex-1 w-full max-w-6xl mx-auto px-6 py-12 lg:py-16 space-y-20">
        {/* Split Hero */}
        <section className="grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-12 items-center">
          <div className="lg:col-span-5 flex flex-col justify-center">
            <p className="text-sm font-semibold text-[#3152E0] mb-3">
              Teach. Play. Understand. Improve.
            </p>
            <h1 className="font-display text-4xl sm:text-[2.75rem] font-extrabold tracking-tight text-slate-900 leading-[1.1] text-balance mb-5">
              Know what your class actually understood, right away.
            </h1>
            <p className="text-base text-slate-600 leading-relaxed max-w-lg mb-8">
              Launch a live diagnostic check, let students ask doubts anonymously in English, Telugu, or mixed language, and turn real-time quiz gaps into a focused follow-up revision plan.
            </p>

            <div className="flex flex-wrap items-center gap-3 mb-8">
              <Link
                to="/teacher"
                className="inline-flex items-center justify-center gap-2 px-5 py-3 rounded-lg bg-[#3152E0] hover:bg-[#2541BA] text-white text-sm font-semibold pulse-transition whitespace-nowrap"
              >
                Open Teacher Dashboard
                <ArrowRight className="w-4 h-4" />
              </Link>
              <Link
                to="/s/demo-recursion-followup-v1"
                className="inline-flex items-center justify-center gap-2 px-5 py-3 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 text-sm font-semibold pulse-transition whitespace-nowrap"
              >
                Try Student Demo Quiz
              </Link>
            </div>

            <form onSubmit={handleJoin} className="max-w-md pt-6 border-t border-slate-200/90 space-y-2.5">
              <label htmlFor="join-code-input" className="flex items-center gap-1.5 text-xs font-semibold text-slate-700">
                <Hash className="w-3.5 h-3.5 text-[#3152E0]" />
                Join with code
              </label>
              <div className="flex gap-2">
                <input
                  id="join-code-input"
                  type="text"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  maxLength={6}
                  pattern="\d{6}"
                  value={sessionCode}
                  onChange={(e) => {
                    const digits = e.target.value.replace(/\D/g, '').slice(0, 6);
                    setSessionCode(digits);
                    if (joinError) setJoinError(null);
                  }}
                  placeholder="Enter 6-digit code"
                  aria-describedby={joinError ? 'join-code-error' : undefined}
                  className="flex-1 min-w-0 rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 font-mono tracking-[0.2em] text-base font-semibold text-slate-900 placeholder:font-sans placeholder:tracking-normal placeholder:font-normal placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#3152E0]/30 focus:border-[#3152E0]"
                />
                <button
                  type="submit"
                  disabled={joining}
                  className="px-4 py-2.5 rounded-lg bg-slate-900 hover:bg-slate-800 disabled:bg-slate-400 text-white text-sm font-medium pulse-transition whitespace-nowrap shrink-0"
                >
                  {joining ? 'Joining…' : 'Join Session'}
                </button>
              </div>
              {joinError && (
                <p id="join-code-error" role="alert" className="text-xs text-rose-700 bg-rose-50 border border-rose-200 rounded-lg px-3 py-2 flex items-start gap-1.5">
                  <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                  <span>{joinError}</span>
                </p>
              )}
              <p className="text-[11px] text-slate-500">
                Or scan the QR code projected by your teacher on the board.
              </p>
            </form>
          </div>

          <div className="lg:col-span-7 flex">
            {heroImgFailed ? (
              <div className="w-full aspect-video rounded-2xl border border-slate-200 bg-white flex flex-col items-center justify-center p-10 text-center">
                <QrCode className="w-12 h-12 text-[#3152E0] mb-3" />
                <p className="font-display text-lg font-bold text-slate-900">Live Classroom Pulse</p>
                <p className="text-sm text-slate-500 mt-1">Scan to quiz · ask anonymously · recover gaps</p>
              </div>
            ) : (
              <div className="w-full aspect-video rounded-2xl overflow-hidden border border-slate-200 bg-white">
                <img
                  src={HERO_IMAGE}
                  alt="Editorial illustration of students engaging in a live classroom quiz with projector analytics"
                  referrerPolicy="no-referrer"
                  onError={() => setHeroImgFailed(true)}
                  className="w-full h-full object-cover object-center"
                />
              </div>
            )}
          </div>
        </section>

        {/* 3 Core Pillars */}
        <section id="workflow" className="grid grid-cols-1 md:grid-cols-3 gap-6">
          <article className="bg-white border border-slate-200 rounded-2xl p-6">
            <div className="w-10 h-10 rounded-xl bg-indigo-50 text-[#3152E0] flex items-center justify-center mb-4">
              <QrCode className="w-5 h-5" />
            </div>
            <h2 className="font-display text-lg font-bold text-slate-900 mb-2">
              01. Instant QR join
            </h2>
            <p className="text-sm text-slate-600 leading-relaxed">
              Students scan the projected QR code on any phone. Zero accounts, zero emails, and diagnostic MCQs with instant explanations.
            </p>
          </article>

          <article id="privacy" className="bg-white border border-slate-200 rounded-2xl p-6">
            <div className="w-10 h-10 rounded-xl bg-teal-50 text-teal-700 flex items-center justify-center mb-4">
              <ShieldCheck className="w-5 h-5" />
            </div>
            <h2 className="font-display text-lg font-bold text-slate-900 mb-2">
              02. Privacy Guard doubts
            </h2>
            <p className="text-sm text-slate-600 leading-relaxed">
              Students ask in English, Telugu, or mixed language. Gemini removes identifying details before saving, and clusters under 3 doubts stay hidden.
            </p>
          </article>

          <article id="recovery" className="bg-white border border-slate-200 rounded-2xl p-6">
            <div className="w-10 h-10 rounded-xl bg-amber-50 text-amber-700 flex items-center justify-center mb-4">
              <GitCompareArrows className="w-5 h-5" />
            </div>
            <h2 className="font-display text-lg font-bold text-slate-900 mb-2">
              03. Learning Recovery Loop
            </h2>
            <p className="text-sm text-slate-600 leading-relaxed">
              Run a targeted revision plan from the AI report, then launch a linked follow-up quiz to compare question-wise performance side by side.
            </p>
          </article>
        </section>
      </main>

      <footer className="w-full max-w-6xl mx-auto px-6 py-8 border-t border-slate-200/80 text-xs text-slate-500 flex flex-wrap items-center justify-between gap-4">
        <span>Class statistics calculated by ClassPulse AI. Learning insights powered by Google Gemini.</span>
        <span>Demo teacher passcode: demo123</span>
      </footer>
    </div>
  );
}
