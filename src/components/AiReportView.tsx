import { Clock, BookOpen, Compass, AlertCircle, RefreshCw, Sparkles, CheckCircle2 } from 'lucide-react';
import type { AiTeacherReport, ReportDoc } from '../types/classpulse';
import { formatCoarseTime } from '../utils/analytics';

interface AiReportViewProps {
  reportDoc: ReportDoc | null;
  loading: boolean;
  error: string | null;
  onGenerate: () => void;
  disabled: boolean;
}

interface LegacyReportShape {
  twoMinuteBrief?: string;
  topTopics?: { topic: string; studentCount: number; sampleDoubts: string[]; misconception: string }[];
  weakConcepts?: string[];
  revisionPlan?: { duration: string; activity: string; objective: string }[];
  nextClassSuggestion?: string;
}

function normalizeReport(raw: AiTeacherReport | LegacyReportShape): AiTeacherReport {
  const modern = raw as AiTeacherReport;
  const legacy = raw as LegacyReportShape;

  const topConfusingTopics = Array.isArray(modern.topConfusingTopics)
    ? modern.topConfusingTopics
    : Array.isArray(legacy.topTopics)
      ? legacy.topTopics.map((t) => ({
          topic: t.topic,
          doubtCount: t.studentCount ?? 0,
          sampleDoubts: Array.isArray(t.sampleDoubts) ? t.sampleDoubts : [],
          misconception: t.misconception,
          suggestion: '',
        }))
      : [];

  const weakQuizConcepts = Array.isArray(modern.weakQuizConcepts)
    ? modern.weakQuizConcepts
    : Array.isArray(legacy.weakConcepts)
      ? legacy.weakConcepts.map((c) => ({
          concept: c,
          correctPercentage: -1,
          explanation: '',
        }))
      : [];

  const revisionPlan = Array.isArray(modern.revisionPlan)
    ? modern.revisionPlan.map((step) => {
        const legStep = step as unknown as {
          duration: string;
          topic?: string;
          teachingActivity?: string;
          activity?: string;
          objective?: string;
        };
        return {
          duration: legStep.duration,
          topic: legStep.topic || legStep.objective || 'Revision step',
          teachingActivity: legStep.teachingActivity || legStep.activity || '',
        };
      })
    : [];

  return {
    twoMinuteBrief: modern.twoMinuteBrief || legacy.twoMinuteBrief || '',
    overallClassUnderstanding: modern.overallClassUnderstanding || '',
    topConfusingTopics,
    weakQuizConcepts,
    revisionPlan,
    nextClassSuggestion: modern.nextClassSuggestion || legacy.nextClassSuggestion || '',
  };
}

export function AiReportView({
  reportDoc,
  loading,
  error,
  onGenerate,
  disabled,
}: AiReportViewProps) {
  const report = reportDoc ? normalizeReport(reportDoc.generatedReport) : null;

  return (
    <section className="space-y-6" aria-label="AI Teacher Report">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="font-display text-xl font-bold text-slate-900">
            5-minute AI teacher report
          </h2>
          <p className="text-sm text-slate-600 mt-0.5">
            {reportDoc
              ? `Generated ${formatCoarseTime(reportDoc.generatedAt)} · based on ${reportDoc.statsSnapshot.participantCount} quiz responses and privacy-filtered doubt submissions`
              : 'Synthesizes calculated quiz statistics, semantic doubt clusters, and a timed revision plan.'}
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

      {!report && !loading && !error && (
        <div className="bg-white border border-slate-200 rounded-2xl p-10 text-center">
          <p className="font-display text-base font-semibold text-slate-900 mb-1">
            No report generated yet
          </p>
          <p className="text-sm text-slate-500 max-w-md mx-auto">
            Click Generate AI Report for a 2-minute classroom brief, overall understanding summary, weak quiz concepts, top confusing topics, and a timed revision plan.
          </p>
        </div>
      )}

      {report && reportDoc && (
        <div className="space-y-6">
          {/* 2-minute brief appears FIRST */}
          <article className="bg-[#EEF2FF] border border-indigo-200 rounded-2xl p-6">
            <div className="flex items-center gap-2 text-xs font-semibold text-[#3152E0] mb-2">
              <Clock className="w-4 h-4" />
              <span>2-minute classroom brief</span>
            </div>
            <p className="text-base leading-relaxed text-slate-900 font-medium max-w-4xl">
              {report.twoMinuteBrief}
            </p>
            {report.overallClassUnderstanding && (
              <div className="mt-4 pt-3 border-t border-indigo-200/70 flex items-start gap-2 text-sm text-slate-700">
                <CheckCircle2 className="w-4 h-4 text-[#3152E0] shrink-0 mt-0.5" />
                <span>
                  <strong className="text-slate-900">Overall class understanding: </strong>
                  {report.overallClassUnderstanding}
                </span>
              </div>
            )}
            <div className="mt-4 pt-3 border-t border-indigo-200/70 flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-600 tabular-nums">
              <span>{reportDoc.statsSnapshot.participantCount} quiz responses</span>
              <span aria-hidden="true">·</span>
              <span>Avg score {reportDoc.statsSnapshot.averageScorePercent}%</span>
              <span aria-hidden="true">·</span>
              <span>{reportDoc.statsSnapshot.totalDoubts} doubt submissions</span>
            </div>
          </article>

          {/* Weak quiz concepts + next class suggestion */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <article className="bg-white border border-slate-200 rounded-2xl p-6">
              <div className="flex items-center gap-2 text-sm font-bold font-display text-slate-900 mb-3">
                <BookOpen className="w-4 h-4 text-rose-600" />
                <span>Weak quiz concepts</span>
              </div>
              {report.weakQuizConcepts.length === 0 ? (
                <p className="text-sm text-slate-500">No weak concepts flagged yet.</p>
              ) : (
                <ul className="space-y-3">
                  {report.weakQuizConcepts.map((item, idx) => (
                    <li key={`${item.concept}-${idx}`} className="text-sm text-slate-700 pb-3 border-b border-slate-100 last:border-b-0 last:pb-0">
                      <div className="flex items-baseline justify-between gap-3">
                        <span className="font-semibold text-slate-900">{item.concept}</span>
                        {item.correctPercentage >= 0 && (
                          <span className="font-mono tabular-nums text-xs font-semibold text-rose-700 shrink-0">
                            {item.correctPercentage}% correct
                          </span>
                        )}
                      </div>
                      {item.explanation && (
                        <p className="text-xs text-slate-600 mt-1 leading-relaxed">
                          {item.explanation}
                        </p>
                      )}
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
                {report.nextClassSuggestion}
              </p>
            </article>
          </div>

          {/* Top confusing topics */}
          {report.topConfusingTopics.length > 0 && (
            <div className="space-y-3">
              <h3 className="font-display text-base font-bold text-slate-900">
                Top confusing topics
              </h3>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {report.topConfusingTopics.map((topic, idx) => (
                  <article
                    key={`${topic.topic}-${idx}`}
                    className="bg-white border border-slate-200 rounded-2xl p-6"
                  >
                    <div className="flex items-baseline justify-between gap-2 mb-2">
                      <h4 className="font-display text-base font-bold text-slate-900">
                        {topic.topic}
                      </h4>
                      <span className="font-mono tabular-nums text-xs text-slate-500 whitespace-nowrap shrink-0">
                        {topic.doubtCount} doubt submissions
                      </span>
                    </div>
                    <p className="text-sm text-slate-700 leading-relaxed mb-3">
                      {topic.misconception}
                    </p>
                    {topic.suggestion && (
                      <p className="text-xs text-teal-900 bg-teal-50 border border-teal-100 rounded-lg px-3 py-2 mb-3 leading-relaxed">
                        <span className="font-semibold">How to clarify: </span>
                        {topic.suggestion}
                      </p>
                    )}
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
              {report.revisionPlan.map((step, idx) => (
                <div
                  key={`${step.topic}-${idx}`}
                  className="py-4 first:pt-0 last:pb-0 grid grid-cols-1 sm:grid-cols-12 gap-2 sm:gap-4"
                >
                  <div className="sm:col-span-2 font-mono tabular-nums text-xs font-semibold text-[#3152E0]">
                    {step.duration}
                  </div>
                  <div className="sm:col-span-3 text-sm font-semibold text-slate-900">
                    {step.topic}
                  </div>
                  <div className="sm:col-span-7 text-sm text-slate-700 leading-relaxed">
                    {step.teachingActivity}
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
