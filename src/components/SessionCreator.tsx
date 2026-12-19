import { useState, type FormEvent } from 'react';
import { RefreshCw, AlertCircle, X, Sparkles } from 'lucide-react';

interface SessionCreatorProps {
  title?: string;
  subtitle?: string;
  initialSubject?: string;
  initialTopic?: string;
  initialMaterial?: string;
  isFollowUp?: boolean;
  loading: boolean;
  error: string | null;
  onCancel: () => void;
  onSubmit: (values: { subject: string; topic: string; learningMaterial: string }) => void;
}

export function SessionCreator({
  title = 'Start a new session',
  subtitle = 'Gemini will generate 5 diagnostic MCQs for you to review before students join.',
  initialSubject = '',
  initialTopic = '',
  initialMaterial = '',
  isFollowUp = false,
  loading,
  error,
  onCancel,
  onSubmit,
}: SessionCreatorProps) {
  const [subject, setSubject] = useState(initialSubject);
  const [topic, setTopic] = useState(initialTopic);
  const [learningMaterial, setLearningMaterial] = useState(initialMaterial);
  const [validationError, setValidationError] = useState<string | null>(null);

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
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
    onSubmit({ subject: s, topic: t, learningMaterial: learningMaterial.trim() });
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
        className="bg-white border border-slate-200 rounded-2xl max-w-lg w-full p-6 sm:p-8 relative"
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
              placeholder="e.g., Data Structures and Algorithms"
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

          <div>
            <label htmlFor="session-material" className="block text-sm font-medium text-slate-800 mb-1.5">
              Optional notes or learning material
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
                  Generating 5 MCQs…
                </>
              ) : (
                <>
                  <Sparkles className="w-4 h-4" />
                  {isFollowUp ? 'Generate Follow-up Quiz' : 'Start Session'}
                </>
              )}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
