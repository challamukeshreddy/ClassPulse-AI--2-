import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { GitCompareArrows, RefreshCw, AlertCircle, Sparkles } from 'lucide-react';
import type { ComparisonChartPoint, ComparisonDoc, SessionDoc, SessionStats } from '../types/classpulse';
import { formatCoarseTime } from '../utils/analytics';

interface RecoveryComparisonProps {
  parentSession: SessionDoc;
  followUpSession: SessionDoc;
  parentStats: SessionStats;
  followUpStats: SessionStats;
  points: ComparisonChartPoint[];
  savedComparison: ComparisonDoc | null;
  loadingVerdict: boolean;
  error: string | null;
  onGenerateVerdict: () => void;
}

export function RecoveryComparison({
  parentSession,
  followUpSession,
  parentStats,
  followUpStats,
  points,
  savedComparison,
  loadingVerdict,
  error,
  onGenerateVerdict,
}: RecoveryComparisonProps) {
  const avgDelta = followUpStats.averageScorePercent - parentStats.averageScorePercent;

  return (
    <section className="space-y-6" aria-label="Learning Recovery Loop Comparison">
      <div className="bg-white border border-slate-200 rounded-2xl p-6">
        <div className="flex flex-wrap items-start justify-between gap-4 mb-6">
          <div className="flex items-start gap-3">
            <div className="w-10 h-10 rounded-xl bg-indigo-50 text-[#3152E0] flex items-center justify-center shrink-0">
              <GitCompareArrows className="w-5 h-5" />
            </div>
            <div>
              <h2 className="font-display text-lg font-bold text-slate-900">
                Learning Recovery Loop · {parentSession.topic}
              </h2>
              <p className="text-xs text-slate-600 mt-0.5 tabular-nums">
                Class 1 ({parentStats.participantCount} responses) vs Follow-up Class 2 ({followUpStats.participantCount} responses)
                {parentSession.isDemo || followUpSession.isDemo ? ' · DEMO DATA' : ''}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onGenerateVerdict}
            disabled={loadingVerdict || parentStats.participantCount === 0 || followUpStats.participantCount === 0}
            className="inline-flex items-center justify-center gap-2 px-4 py-2 rounded-lg bg-[#3152E0] hover:bg-[#2541BA] disabled:opacity-50 text-white text-sm font-medium pulse-transition whitespace-nowrap shrink-0"
          >
            {loadingVerdict ? (
              <>
                <RefreshCw className="w-4 h-4 animate-spin" />
                Generating verdict…
              </>
            ) : (
              <>
                <Sparkles className="w-4 h-4" />
                {savedComparison ? 'Refresh Gemini Verdict' : 'Generate Gemini Verdict'}
              </>
            )}
          </button>
        </div>

        {/* Summary KPI Strip */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 mb-6 pb-6 border-b border-slate-100">
          <div>
            <p className="text-xs text-slate-500">Class 1 average</p>
            <p className="font-mono tabular-nums text-2xl font-semibold text-slate-900 mt-0.5">
              {parentStats.averageScorePercent}%
            </p>
            <p className="text-xs text-slate-500 tabular-nums">
              n = {parentStats.participantCount} submissions
            </p>
          </div>
          <div>
            <p className="text-xs text-slate-500">Class 2 follow-up average</p>
            <p className="font-mono tabular-nums text-2xl font-semibold text-[#3152E0] mt-0.5">
              {followUpStats.averageScorePercent}%
            </p>
            <p className="text-xs text-slate-500 tabular-nums">
              n = {followUpStats.participantCount} submissions
            </p>
          </div>
          <div>
            <p className="text-xs text-slate-500">Observed shift</p>
            <p
              className={`font-mono tabular-nums text-2xl font-semibold mt-0.5 ${
                avgDelta > 0 ? 'text-teal-700' : avgDelta < 0 ? 'text-rose-600' : 'text-slate-700'
              }`}
            >
              {avgDelta > 0 ? `+${avgDelta}%` : `${avgDelta}%`}
            </p>
            <p className="text-xs text-slate-500">
              Unmatched groups — not statistical proof
            </p>
          </div>
        </div>

        {error && (
          <div role="alert" className="mb-6 bg-rose-50 border border-rose-200 rounded-xl p-4 flex items-center justify-between gap-4 text-sm text-rose-800">
            <span className="flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              {error}
            </span>
            <button type="button" onClick={onGenerateVerdict} className="underline font-medium whitespace-nowrap">
              Retry
            </button>
          </div>
        )}

        {savedComparison && (
          <div className="mb-6 bg-[#EEF2FF] border border-indigo-200 rounded-xl p-5">
            <p className="text-xs font-semibold text-[#3152E0] mb-1">
              Gemini verdict · {formatCoarseTime(savedComparison.generatedAt)}
            </p>
            <p className="text-base font-semibold text-slate-900 mb-1.5">
              {savedComparison.verdict}
            </p>
            {savedComparison.summary && (
              <p className="text-sm text-slate-700 leading-relaxed">
                {savedComparison.summary}
              </p>
            )}
          </div>
        )}

        <div className="h-72 w-full">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={points} margin={{ top: 10, right: 16, left: -12, bottom: 0 }}>
              <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#E2E8F0" />
              <XAxis
                dataKey="label"
                tick={{ fill: '#475569', fontSize: 12 }}
                axisLine={{ stroke: '#CBD5E1' }}
                tickLine={false}
              />
              <YAxis
                domain={[0, 100]}
                tickFormatter={(v) => `${v}%`}
                tick={{ fill: '#475569', fontSize: 12 }}
                axisLine={false}
                tickLine={false}
              />
              <Tooltip
                cursor={{ fill: '#F1F5F9' }}
                contentStyle={{
                  backgroundColor: '#FFFFFF',
                  border: '1px solid #E2E8F0',
                  borderRadius: '10px',
                  fontSize: '12px',
                }}
                formatter={(value: unknown, name: unknown) => [`${String(value)}%`, String(name)]}
              />
              <Legend wrapperStyle={{ fontSize: '12px', paddingTop: '8px' }} />
              <Bar
                dataKey="class1Accuracy"
                name={`Class 1 (n=${parentStats.participantCount})`}
                fill="#94A3B8"
                radius={[6, 6, 0, 0]}
                maxBarSize={40}
              />
              <Bar
                dataKey="class2Accuracy"
                name={`Class 2 Follow-up (n=${followUpStats.participantCount})`}
                fill="#3152E0"
                radius={[6, 6, 0, 0]}
                maxBarSize={40}
              />
            </BarChart>
          </ResponsiveContainer>
        </div>

        {/* Question delta table */}
        <div className="mt-6 overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-slate-200 text-xs text-slate-500">
                <th className="py-2 pr-4 text-left font-medium">Question</th>
                <th className="py-2 px-4 text-left font-medium">Concept</th>
                <th className="py-2 px-4 text-right font-medium">Class 1</th>
                <th className="py-2 px-4 text-right font-medium">Class 2</th>
                <th className="py-2 pl-4 text-right font-medium">Delta</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {points.map((pt) => (
                <tr key={pt.label}>
                  <td className="py-2.5 pr-4 font-mono text-xs text-slate-700">{pt.label}</td>
                  <td className="py-2.5 px-4 text-slate-800">{pt.class1Concept}</td>
                  <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-600">
                    {pt.class1Accuracy}%
                  </td>
                  <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-900 font-medium">
                    {pt.class2Accuracy}%
                  </td>
                  <td
                    className={`py-2.5 pl-4 text-right font-mono tabular-nums font-semibold ${
                      pt.deltaPercent > 0
                        ? 'text-teal-700'
                        : pt.deltaPercent < 0
                          ? 'text-rose-600'
                          : 'text-slate-500'
                    }`}
                  >
                    {pt.deltaPercent > 0 ? `+${pt.deltaPercent}%` : `${pt.deltaPercent}%`}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <p className="mt-4 text-xs text-slate-500">
          Note: Small or unmatched participant groups do not establish statistically proven learning gains. Always interpret deltas alongside response counts (n={parentStats.participantCount} vs n={followUpStats.participantCount}).
        </p>
      </div>
    </section>
  );
}
