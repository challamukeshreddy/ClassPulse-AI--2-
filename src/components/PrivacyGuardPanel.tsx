import { ShieldCheck, Lock, EyeOff, Clock } from 'lucide-react';
import type { SessionStats } from '../types/classpulse';

interface PrivacyGuardPanelProps {
  stats: SessionStats | null;
  compact?: boolean;
}

export function PrivacyGuardPanel({ stats, compact = false }: PrivacyGuardPanelProps) {
  const redactedCount = stats?.redactedDoubtCount ?? 0;
  const suppressedClusters = stats?.suppressedClustersCount ?? 0;
  const suppressedDoubts = stats?.suppressedDoubtsCount ?? 0;

  return (
    <section
      aria-label="Privacy Guard"
      className="bg-white border border-slate-200 rounded-2xl p-6"
    >
      <div className="flex items-start justify-between gap-4 mb-5">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-teal-50 text-teal-700 flex items-center justify-center shrink-0">
            <ShieldCheck className="w-5 h-5" />
          </div>
          <div>
            <h2 className="font-display text-base font-bold text-slate-900">
              Privacy Guard
            </h2>
            <p className="text-xs text-slate-500">
              Active classroom anonymization &amp; k-anonymity thresholds
            </p>
          </div>
        </div>
        <span className="text-xs font-medium text-teal-700 whitespace-nowrap shrink-0">
          Enforced
        </span>
      </div>

      <div className={`grid gap-4 ${compact ? 'grid-cols-2' : 'grid-cols-2 sm:grid-cols-4'}`}>
        <div className="border-t border-slate-100 pt-3">
          <p className="text-xs text-slate-500 mb-1">Doubts redacted</p>
          <p className="font-mono tabular-nums text-2xl font-semibold text-slate-900">
            {redactedCount}
          </p>
          <p className="text-xs text-slate-500 mt-0.5">Identifiers stripped before save</p>
        </div>

        <div className="border-t border-slate-100 pt-3">
          <p className="text-xs text-slate-500 mb-1">Teacher-only (&lt;3)</p>
          <p className="font-mono tabular-nums text-2xl font-semibold text-slate-900">
            {suppressedClusters}
          </p>
          <p className="text-xs text-slate-500 mt-0.5">
            {suppressedDoubts} doubt{suppressedDoubts === 1 ? '' : 's'} private to teacher
          </p>
        </div>

        <div className="border-t border-slate-100 pt-3">
          <p className="text-xs text-slate-500 mb-1">Raw doubt text</p>
          <p className="font-mono text-lg font-semibold text-teal-700">Never saved</p>
          <p className="text-xs text-slate-500 mt-0.5">Only cleaned text stored</p>
        </div>

        <div className="border-t border-slate-100 pt-3">
          <p className="text-xs text-slate-500 mb-1">Timestamp precision</p>
          <p className="font-mono text-lg font-semibold text-slate-900">10-min window</p>
          <p className="text-xs text-slate-500 mt-0.5">Rounded down automatically</p>
        </div>
      </div>

      {!compact && (
        <div className="mt-5 pt-4 border-t border-slate-100 grid gap-3 sm:grid-cols-3 text-xs text-slate-600">
          <div className="flex items-start gap-2">
            <Lock className="w-4 h-4 text-slate-400 shrink-0 mt-0.5" />
            <span>No student names, emails, accounts, or IP addresses are collected.</span>
          </div>
          <div className="flex items-start gap-2">
            <EyeOff className="w-4 h-4 text-slate-400 shrink-0 mt-0.5" />
            <span>Groups under 3 similar doubts stay visible only to the teacher and are hidden from other students&apos; feeds.</span>
          </div>
          <div className="flex items-start gap-2">
            <Clock className="w-4 h-4 text-slate-400 shrink-0 mt-0.5" />
            <span>Random local voting tokens are pseudonymous (not guaranteed absolute anonymity); automated redaction may miss subtle clues.</span>
          </div>
        </div>
      )}
    </section>
  );
}
