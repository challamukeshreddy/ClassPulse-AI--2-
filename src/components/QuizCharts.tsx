import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type { SessionStats } from '../types/classpulse';

interface QuizChartsProps {
  stats: SessionStats;
}

export function QuizCharts({ stats }: QuizChartsProps) {
  const hardestIdx = stats.hardestQuestion?.questionIndex ?? -1;

  const clusterChartData = stats.allClusters.map((c) => ({
    name: c.topicTag.length > 18 ? `${c.topicTag.slice(0, 17)}…` : c.topicTag,
    fullName: c.topicTag,
    doubts: c.count,
    upvotes: c.totalUpvotes,
    teacherOnly: c.count < 3,
  }));

  return (
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
      {/* Score Distribution */}
      <div className="bg-white border border-slate-200 rounded-2xl p-6">
        <div className="flex items-baseline justify-between gap-4 mb-4">
          <div>
            <h3 className="font-display text-base font-bold text-slate-900">
              Score distribution
            </h3>
            <p className="text-xs text-slate-500">
              Responses per total score out of {stats.questionCount} · calculated locally
            </p>
          </div>
          <span className="font-mono tabular-nums text-xs text-slate-500">
            n = {stats.participantCount}
          </span>
        </div>

        {stats.participantCount === 0 ? (
          <div className="h-60 flex items-center justify-center text-sm text-slate-500">
            Waiting for the first quiz submission…
          </div>
        ) : (
          <div className="h-60 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart
                data={stats.scoreDistribution}
                margin={{ top: 10, right: 8, left: -18, bottom: 0 }}
              >
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#E2E8F0" />
                <XAxis
                  dataKey="label"
                  tick={{ fill: '#475569', fontSize: 12 }}
                  axisLine={{ stroke: '#CBD5E1' }}
                  tickLine={false}
                />
                <YAxis
                  allowDecimals={false}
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
                  formatter={(value: unknown) => [`${String(value)} students`, 'Count']}
                />
                <Bar dataKey="count" radius={[6, 6, 0, 0]} fill="#3152E0" maxBarSize={52} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        )}
      </div>

      {/* Per-Question Accuracy */}
      <div className="bg-white border border-slate-200 rounded-2xl p-6">
        <div className="flex items-baseline justify-between gap-4 mb-4">
          <div>
            <h3 className="font-display text-base font-bold text-slate-900">
              Question-wise accuracy
            </h3>
            <p className="text-xs text-slate-500">
              {stats.hardestQuestion
                ? `Hardest: ${stats.hardestQuestion.label} · ${stats.hardestQuestion.conceptTag} (${stats.hardestQuestion.accuracyPercent}%)`
                : 'Percent answered correctly per question'}
            </p>
          </div>
        </div>

        {stats.participantCount === 0 ? (
          <div className="h-60 flex items-center justify-center text-sm text-slate-500">
            Accuracy will appear once students answer the quiz.
          </div>
        ) : (
          <div className="h-60 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart
                data={stats.questionStats}
                margin={{ top: 10, right: 8, left: -18, bottom: 0 }}
              >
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
                  formatter={(value: unknown, _name: unknown, props: { payload?: { conceptTag?: string; correctCount?: number; totalCount?: number } }) => [
                    `${String(value)}% (${props.payload?.correctCount ?? 0}/${props.payload?.totalCount ?? 0})`,
                    props.payload?.conceptTag || 'Accuracy',
                  ]}
                />
                <Bar dataKey="accuracyPercent" radius={[6, 6, 0, 0]} maxBarSize={52}>
                  {stats.questionStats.map((entry) => (
                    <Cell
                      key={entry.questionId}
                      fill={
                        entry.questionIndex === hardestIdx
                          ? '#E11D48'
                          : entry.accuracyPercent >= 70
                            ? '#0D9488'
                            : '#D97706'
                      }
                    />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        )}
      </div>

      {/* Doubt Topics Bar Chart (all topics shown to teacher; < 3 marked teacher-only) */}
      <div className="bg-white border border-slate-200 rounded-2xl p-6 lg:col-span-2">
        <div className="flex flex-wrap items-baseline justify-between gap-2 mb-4">
          <div>
            <h3 className="font-display text-base font-bold text-slate-900">
              Doubt categories
            </h3>
            <p className="text-xs text-slate-500">
              {stats.suppressedClustersCount > 0
                ? `All topics shown to teacher · ${stats.suppressedClustersCount} small group${stats.suppressedClustersCount === 1 ? '' : 's'} (${stats.suppressedDoubtsCount} ${stats.suppressedDoubtsCount === 1 ? 'doubt' : 'doubts'}) marked muted & hidden from student feeds`
                : 'All topics meet the 3-submission threshold for student peer feeds'}
            </p>
          </div>
          <span className="font-mono tabular-nums text-xs text-slate-500">
            {stats.totalDoubts} {stats.totalDoubts === 1 ? 'doubt submission' : 'doubt submissions'}
          </span>
        </div>

        {clusterChartData.length === 0 ? (
          <div className="h-44 flex items-center justify-center text-sm text-slate-500 text-center px-4">
            No doubt topics yet. Categories will appear here as soon as a student submits a doubt.
          </div>
        ) : (
          <div className="h-56 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart
                data={clusterChartData}
                layout="vertical"
                margin={{ top: 4, right: 24, left: 24, bottom: 4 }}
              >
                <CartesianGrid strokeDasharray="3 3" horizontal={false} stroke="#E2E8F0" />
                <XAxis
                  type="number"
                  allowDecimals={false}
                  tick={{ fill: '#475569', fontSize: 12 }}
                  axisLine={{ stroke: '#CBD5E1' }}
                  tickLine={false}
                />
                <YAxis
                  type="category"
                  dataKey="name"
                  width={136}
                  tick={{ fill: '#0F172A', fontSize: 12 }}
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
                  formatter={(value: unknown, _name: unknown, props: { payload?: { teacherOnly?: boolean } }) => [
                    `${String(value)} ${Number(value) === 1 ? 'doubt' : 'doubts'}${props?.payload?.teacherOnly ? ' (Teacher only)' : ''}`,
                    'Submitted',
                  ]}
                />
                <Bar dataKey="doubts" radius={[0, 6, 6, 0]} maxBarSize={32}>
                  {clusterChartData.map((entry) => (
                    <Cell
                      key={entry.fullName}
                      fill={entry.teacherOnly ? '#94A3B8' : '#3152E0'}
                    />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        )}
      </div>
    </div>
  );
}
