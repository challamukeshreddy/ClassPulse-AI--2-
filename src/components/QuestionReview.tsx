import { RefreshCw, CheckCircle2, Play, AlertCircle } from 'lucide-react';
import type { AnswerKeyEntry, PublicQuestion, SessionDoc } from '../types/classpulse';

interface QuestionReviewProps {
  session: SessionDoc;
  questions: PublicQuestion[];
  answerKeys: AnswerKeyEntry[];
  regenerating: boolean;
  activating: boolean;
  error: string | null;
  onRegenerate: () => void;
  onApproveAndLaunch: () => void;
  onBack: () => void;
}

const OPTION_LETTERS = ['A', 'B', 'C', 'D'];

export function QuestionReview({
  session,
  questions,
  answerKeys,
  regenerating,
  activating,
  error,
  onRegenerate,
  onApproveAndLaunch,
  onBack,
}: QuestionReviewProps) {
  return (
    <section className="space-y-6" aria-label="Review quiz questions">
      <div className="bg-white border border-slate-200 rounded-2xl p-6 flex flex-wrap items-center justify-between gap-4">
        <div>
          <p className="text-xs font-medium text-slate-500">
            {session.subject} · Review before going live
            {session.parentSessionId ? ' · Follow-up Recovery Quiz' : ''}
          </p>
          <h2 className="font-display text-2xl font-bold text-slate-900 mt-0.5">
            {session.topic}
          </h2>
          <p className="text-sm text-slate-600 mt-1">
            Answers and explanations below are encrypted on the server and never sent to students before they respond.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={onBack}
            disabled={regenerating || activating}
            className="px-4 py-2.5 rounded-lg border border-slate-200 hover:bg-slate-50 text-slate-700 text-sm font-medium pulse-transition whitespace-nowrap"
          >
            Back
          </button>
          <button
            type="button"
            onClick={onRegenerate}
            disabled={regenerating || activating}
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg border border-slate-300 hover:bg-slate-50 text-slate-800 text-sm font-medium pulse-transition disabled:opacity-50 whitespace-nowrap"
          >
            <RefreshCw className={`w-4 h-4 ${regenerating ? 'animate-spin' : ''}`} />
            {regenerating ? 'Regenerating…' : 'Regenerate Questions'}
          </button>
          <button
            type="button"
            onClick={onApproveAndLaunch}
            disabled={regenerating || activating}
            className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg bg-[#3152E0] hover:bg-[#2541BA] text-white text-sm font-medium pulse-transition disabled:opacity-50 whitespace-nowrap"
          >
            {activating ? (
              <>
                <RefreshCw className="w-4 h-4 animate-spin" />
                Activating…
              </>
            ) : (
              <>
                <Play className="w-4 h-4" />
                Approve &amp; Go Live
              </>
            )}
          </button>
        </div>
      </div>

      {error && (
        <div role="alert" className="bg-rose-50 border border-rose-200 rounded-xl p-4 flex items-center justify-between gap-4 text-sm text-rose-800">
          <span className="flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" />
            {error}
          </span>
          <button type="button" onClick={onRegenerate} className="underline font-medium whitespace-nowrap">
            Retry
          </button>
        </div>
      )}

      <div className="space-y-4">
        {questions.map((q, idx) => {
          const key = answerKeys[idx];
          return (
            <article key={q.id} className="bg-white border border-slate-200 rounded-2xl p-6">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500 mb-2">
                <span className="font-mono font-semibold text-[#3152E0]">Question {idx + 1}</span>
                <span>
                  {q.conceptTag} <span aria-hidden="true">·</span> {q.difficulty}
                </span>
              </div>
              <h3 className="font-display text-base font-bold text-slate-900 mb-4">
                {q.question}
              </h3>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 mb-4">
                {q.options.map((opt, optIdx) => {
                  const isCorrect = key ? optIdx === key.correctAnswerIndex : false;
                  return (
                    <div
                      key={`${q.id}-${optIdx}`}
                      className={`rounded-xl border px-3.5 py-2.5 text-sm flex items-start gap-2.5 ${
                        isCorrect
                          ? 'bg-teal-50 border-teal-300 text-teal-950 font-medium'
                          : 'bg-slate-50 border-slate-200 text-slate-700'
                      }`}
                    >
                      <span className="font-mono text-xs font-semibold mt-0.5 shrink-0">
                        {OPTION_LETTERS[optIdx]}.
                      </span>
                      <span className="flex-1">{opt}</span>
                      {isCorrect && <CheckCircle2 className="w-4 h-4 text-teal-700 shrink-0 mt-0.5" />}
                    </div>
                  );
                })}
              </div>

              {key?.explanation && (
                <p className="text-xs text-slate-600 pt-3 border-t border-slate-100 leading-relaxed">
                  <span className="font-semibold text-slate-800">Explanation: </span>
                  {key.explanation}
                </p>
              )}
            </article>
          );
        })}
      </div>
    </section>
  );
}
