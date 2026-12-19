import { useEffect, useState, type FormEvent } from 'react';
import { RefreshCw, AlertCircle, X, Sparkles } from 'lucide-react';
import { DEFAULT_DOUBT_DURATION_HOURS } from '../utils/analytics';

const LOADING_PHASES = [
  'Generating your quiz...',
  'Preparing questions...',
  'Validating questions...',
];

interface SessionCreatorProps {
  title?: string;
  subtitle?: string;
  initialSubject?: string;
  initialTopic?: string;
  initialMaterial?: string;
  initialQuestionCount?: number;
  initialDoubtDurationHours?: number;
  isFollowUp?: boolean;
  loading: boolean;
  error: string | null;
  onCancel: () => void;
  onSubmit: (values: {
    subject: string;
    topic: string;
    questionCount: number;
    doubtDurationHours: number;
    learningMaterial: string;
  }) => void;
}

const QUESTION_COUNT_OPTIONS = [3, 5, 7, 10];
const DURATION_OPTIONS = [
  { hours: 1, label: '1 hour' },
  { hours: 6, label: '6 hours' },
  { hours: 12, label: '12 hours' },
  { hours: 24, label: '24 hours (default)' },
  { hours: 48, label: '48 hours' },
  { hours: 72, label: '72 hours' },
];

export function SessionCreator({
  title = 'Create new session',
  subtitle = 'Gemini generates diagnostic MCQs for you to review, edit, and approve before students join.',
  initialSubject = '',
  initialTopic = '',
  initialMaterial = '',
  initialQuestionCount = 5,
  initialDoubtDurationHours = DEFAULT_DOUBT_DURATION_HOURS,
  isFollowUp = false,
  loading,
  error,
  onCancel,
  onSubmit,
}: SessionCreatorProps) {
  const [subject, setSubject] = useState(initialSubject);
  const [topic, setTopic] = useState(initialTopic);
  const [questionCount, setQuestionCount] = useState(initialQuestionCount);
  const [doubtDurationHours, setDoubtDurationHours] = useState(initialDoubtDurationHours);
  const [learningMaterial, setLearningMaterial] = useState(initialMaterial);
  const [validationError, setValidationError] = useState<string | null>(null);
  const [loadingPhaseIdx, setLoadingPhaseIdx] = useState(0);

  useEffect(() => {
    if (!loading) {
      setLoadingPhaseIdx(0);
      return;
    }
    const t1 = window.setTimeout(() => setLoadingPhaseIdx(1), 2200);
    const t2 = window.setTimeout(() => setLoadingPhaseIdx(2), 5200);
    return () => {
      window.clearTimeout(t1);
      window.clearTimeout(t2);
    };
  }, [loading]);

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (loading) return;
    const s = subject.trim();
    const t = topic.trim();
    if (s.length < 2) {
      setValidationError('Please enter a subject (at least 2 characters).');
      return;
    }
    if (t.length < 2) {
      setValidationError('Please enter a topic (at least 2 characters).');
      return;
    }
    setValidationError(null);
    onSubmit({
      subject: s,
      topic: t,
      questionCount,
      doubtDurationHours,
      learningMaterial: learningMaterial.trim(),
    });
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={title}
      className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4"
      onClick={loading ? undefined : onCancel}
    >
      <div
        className="bg-white border border-slate-200 rounded-2xl max-w-lg w-full p-6 sm:p-8 relative max-h-[92vh] overflow-y-auto"
        onClick={(e) => e.stopPropagation()}
      >
        <button
          type="button"
          onClick={onCancel}
          disabled={loading}
          aria-label="Close session creator"
          className="absolute top-5 right-5 w-9 h-9 rounded-lg hover:bg-slate-100 flex items-center justify-center text-slate-500 pulse-transition disabled:opacity-40"
        >
          <X className="w-5 h-5" />
        </button>

        <h2 className="font-display text-xl font-bold text-slate-900 mb-1 pr-8">
          {title}
        </h2>
        <p className="text-sm text-slate-600 mb-6">{subtitle}</p>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label htmlFor="session-subject" className="block text-sm font-medium text-slate-800 mb-1.5">
              Subject
            </label>
            <input
              id="session-subject"
              type="text"
              value={subject}
              onChange={(e) => setSubject(e.target.value)}
              placeholder="e.g., Data Structures"
              disabled={loading || isFollowUp}
              className="w-full rounded-lg border border-slate-300 px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#3152E0]/30 focus:border-[#3152E0] disabled:bg-slate-50 disabled:text-slate-500"
              maxLength={120}
              required
            />
          </div>

          <div>
            <label htmlFor="session-topic" className="block text-sm font-medium text-slate-800 mb-1.5">
              Topic
            </label>
            <input
              id="session-topic"
              type="text"
              value={topic}
              onChange={(e) => setTopic(e.target.value)}
              placeholder="e.g., Recursion"
              disabled={loading || isFollowUp}
              className="w-full rounded-lg border border-slate-300 px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#3152E0]/30 focus:border-[#3152E0] disabled:bg-slate-50 disabled:text-slate-500"
              maxLength={160}
              required
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label htmlFor="session-question-count" className="block text-sm font-medium text-slate-800 mb-1.5">
                Number of questions
              </label>
              <select
                id="session-question-count"
                value={questionCount}
                onChange={(e) => setQuestionCount(Number(e.target.value))}
                disabled={loading}
                className="w-full rounded-lg border border-slate-300 px-3.5 py-2.5 text-sm text-slate-900 bg-white focus:outline-none focus:ring-2 focus:ring-[#3152E0]/30 focus:border-[#3152E0] font-mono tabular-nums"
              >
                {QUESTION_COUNT_OPTIONS.map((count) => (
                  <option key={count} value={count}>
                    {count} questions
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="session-doubt-duration" className="block text-sm font-medium text-slate-800 mb-1.5">
                Doubt portal duration
              </label>
              <select
                id="session-doubt-duration"
                value={doubtDurationHours}
                onChange={(e) => setDoubtDurationHours(Number(e.target.value))}
                disabled={loading}
                className="w-full rounded-lg border border-slate-300 px-3.5 py-2.5 text-sm text-slate-900 bg-white focus:outline-none focus:ring-2 focus:ring-[#3152E0]/30 focus:border-[#3152E0]"
              >
                {DURATION_OPTIONS.map((opt) => (
                  <option key={opt.hours} value={opt.hours}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div>
            <label htmlFor="session-material" className="block text-sm font-medium text-slate-800 mb-1.5">
              Optional class notes or learning material
            </label>
            <textarea
              id="session-material"
              value={learningMaterial}
              onChange={(e) => setLearningMaterial(e.target.value)}
              placeholder="Paste key bullet points, formulas, or concepts covered in today’s lecture..."
              disabled={loading}
              rows={4}
              maxLength={5000}
              className="w-full rounded-lg border border-slate-300 px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#3152E0]/30 focus:border-[#3152E0] resize-none"
            />
          </div>

          {(validationError || error) && (
            <div role="alert" className="bg-rose-50 border border-rose-200 rounded-lg p-3 flex items-start gap-2 text-sm text-rose-800">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{validationError || error}</span>
            </div>
          )}

          <div className="flex items-center justify-end gap-3 pt-2">
            <button
              type="button"
              onClick={onCancel}
              disabled={loading}
              className="px-4 py-2.5 rounded-lg border border-slate-200 hover:bg-slate-50 text-slate-700 text-sm font-medium pulse-transition whitespace-nowrap"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={loading}
              className="inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-lg bg-[#3152E0] hover:bg-[#2541BA] disabled:opacity-60 text-white text-sm font-medium pulse-transition whitespace-nowrap"
            >
              {loading ? (
                <>
                  <RefreshCw className="w-4 h-4 animate-spin" />
                  {LOADING_PHASES[loadingPhaseIdx]}
                </>
              ) : (
                <>
                  <Sparkles className="w-4 h-4" />
                  {isFollowUp ? 'Generate Follow-up Quiz' : 'Generate Quiz'}
                </>
              )}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
