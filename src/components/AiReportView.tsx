import { Clock, BookOpen, Compass, AlertCircle, RefreshCw, Sparkles } from 'lucide-react';
import type { ReportDoc } from '../types/classpulse';
import { formatCoarseTime } from '../utils/analytics';

interface AiReportViewProps {
  reportDoc: ReportDoc | null;
  loading: boolean;
  error: string | null;
  onGenerate: () => void;
  disabled: boolean;
}

export function AiReportView({
  reportDoc,
  loading,
  error,
  onGenerate,
  disabled,
}: AiReportViewProps) {
  return (
    <section className="space-y-6" aria-label="AI Teacher Report">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="font-display text-xl font-bold text-slate-900">
            AI teacher insight report
          </h2>
          <p className="text-sm text-slate-600 mt-0.5">
            {reportDoc
              ? `Generated ${formatCoarseTime(reportDoc.generatedAt)} · based on ${reportDoc.statsSnapshot.participantCount} responses and privacy-filtered doubts`
              : 'Synthesizes calculated statistics and approved doubt clusters into a classroom revision plan.'}
          </p>
        </div>

        <button
          type="button"
          onClick={onGenerate}
          disabled={loading || disabled}
          className="inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-lg bg-[#3152E0] hover:bg-[#2541BA] disabled:opacity-50 disabled:cursor-not-allowed text-white text-sm font-medium pulse-transition whitespace-nowrap shrink-0"
        >
          {loading ? (
            <>
              <RefreshCw className="w-4 h-4 animate-spin" />
              Analyzing with Gemini…
            </>
          ) : (
            <>
              <Sparkles className="w-4 h-4" />
              {reportDoc ? 'Regenerate AI Report' : 'Generate AI Report'}
            </>
          )}
        </button>
      </div>

      {error && (
        <div
          role="alert"
          className="bg-rose-50 border border-rose-200 rounded-xl p-4 flex flex-wrap items-center justify-between gap-4"
        >
          <div className="flex items-start gap-2.5 text-sm text-rose-800">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{error}</span>
          </div>
          <button
            type="button"
            onClick={onGenerate}
            className="text-sm font-medium text-rose-800 underline hover:text-rose-950 whitespace-nowrap"
          >
            Retry
          </button>
        </div>
      )}

      {!reportDoc && !loading && !error && (
        <div className="bg-white border border-slate-200 rounded-2xl p-10 text-center">
          <p className="font-display text-base font-semibold text-slate-900 mb-1">
            No report generated yet
          </p>
          <p className="text-sm text-slate-500 max-w-md mx-auto">
            Click Generate AI Report to get a 2-minute classroom brief, top misconceptions, weak concepts, and a timed revision plan.
          </p>
        </div>
      )}

      {reportDoc && (
        <div className="space-y-6">
          {/* 2-minute brief appears FIRST as requested */}
          <article className="bg-[#EEF2FF] border border-indigo-200 rounded-2xl p-6">
            <div className="flex items-center gap-2 text-xs font-semibold text-[#3152E0] mb-2">
              <Clock className="w-4 h-4" />
              <span>2-minute classroom brief</span>
            </div>
            <p className="text-base leading-relaxed text-slate-900 font-medium max-w-4xl">
              {reportDoc.generatedReport.twoMinuteBrief}
            </p>
            <div className="mt-4 pt-3 border-t border-indigo-200/70 flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-600 tabular-nums">
              <span>{reportDoc.statsSnapshot.participantCount} responses analyzed</span>
              <span aria-hidden="true">·</span>
              <span>Avg score {reportDoc.statsSnapshot.averageScorePercent}%</span>
              <span aria-hidden="true">·</span>
              <span>{reportDoc.statsSnapshot.totalDoubts} total doubts</span>
            </div>
          </article>

          {/* Weak concepts + next class suggestion */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <article className="bg-white border border-slate-200 rounded-2xl p-6">
              <div className="flex items-center gap-2 text-sm font-bold font-display text-slate-900 mb-3">
                <BookOpen className="w-4 h-4 text-rose-600" />
                <span>Weak concepts to reinforce</span>
              </div>
              {reportDoc.generatedReport.weakConcepts.length === 0 ? (
                <p className="text-sm text-slate-500">No weak concepts flagged yet.</p>
              ) : (
                <ul className="space-y-2.5">
                  {reportDoc.generatedReport.weakConcepts.map((concept, idx) => (
                    <li
                      key={`${concept}-${idx}`}
                      className="flex items-start gap-2.5 text-sm text-slate-700"
                    >
                      <span className="font-mono text-xs text-slate-400 mt-0.5 tabular-nums">
                        {String(idx + 1).padStart(2, '0')}
                      </span>
                      <span>{concept}</span>
                    </li>
                  ))}
                </ul>
              )}
            </article>

            <article className="bg-white border border-slate-200 rounded-2xl p-6">
              <div className="flex items-center gap-2 text-sm font-bold font-display text-slate-900 mb-3">
                <Compass className="w-4 h-4 text-teal-700" />
                <span>Next-class suggestion</span>
              </div>
              <p className="text-sm leading-relaxed text-slate-700">
                {reportDoc.generatedReport.nextClassSuggestion}
              </p>
            </article>
          </div>

          {/* Top misconception clusters */}
          {reportDoc.generatedReport.topTopics.length > 0 && (
            <div className="space-y-3">
              <h3 className="font-display text-base font-bold text-slate-900">
                Top confusion topics
              </h3>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {reportDoc.generatedReport.topTopics.map((topic, idx) => (
                  <article
                    key={`${topic.topic}-${idx}`}
                    className="bg-white border border-slate-200 rounded-2xl p-6"
                  >
                    <div className="flex items-baseline justify-between gap-2 mb-2">
                      <h4 className="font-display text-base font-bold text-slate-900">
                        {topic.topic}
                      </h4>
                      <span className="font-mono tabular-nums text-xs text-slate-500 whitespace-nowrap shrink-0">
                        {topic.studentCount} doubts
                      </span>
                    </div>
                    <p className="text-sm text-slate-700 leading-relaxed mb-4">
                      {topic.misconception}
                    </p>
                    {topic.sampleDoubts.length > 0 && (
                      <div className="pt-3 border-t border-slate-100 space-y-2">
                        <p className="text-xs font-medium text-slate-500">
                          Privacy-approved sample doubts
                        </p>
                        {topic.sampleDoubts.slice(0, 2).map((d, i) => (
                          <p key={i} className="text-xs text-slate-600 leading-relaxed">
                            “{d}”
                          </p>
                        ))}
                      </div>
                    )}
                  </article>
                ))}
              </div>
            </div>
          )}

          {/* Timed Revision Plan */}
          <div className="bg-white border border-slate-200 rounded-2xl p-6">
            <h3 className="font-display text-base font-bold text-slate-900 mb-4">
              Recommended revision plan
            </h3>
            <div className="divide-y divide-slate-100">
              {reportDoc.generatedReport.revisionPlan.map((step, idx) => (
                <div
                  key={`${step.activity}-${idx}`}
                  className="py-4 first:pt-0 last:pb-0 grid grid-cols-1 sm:grid-cols-12 gap-2 sm:gap-4"
                >
                  <div className="sm:col-span-2 font-mono tabular-nums text-xs font-semibold text-[#3152E0]">
                    {step.duration}
                  </div>
                  <div className="sm:col-span-6 text-sm font-medium text-slate-900">
                    {step.activity}
                  </div>
                  <div className="sm:col-span-4 text-xs text-slate-600 leading-relaxed">
                    {step.objective}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
