import { useState } from 'react';
import { RefreshCw, CheckCircle2, Play, AlertCircle, Pencil, Check, X } from 'lucide-react';
import type { AnswerKeyEntry, PublicQuestion, QuestionDifficulty, SessionDoc } from '../types/classpulse';

interface QuestionReviewProps {
  session: SessionDoc;
  questions: PublicQuestion[];
  answerKeys: AnswerKeyEntry[];
  regenerating: boolean;
  activating: boolean;
  error: string | null;
  onUpdateDraft: (nextQuestions: PublicQuestion[], nextKeys: AnswerKeyEntry[]) => void;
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
  onUpdateDraft,
  onRegenerate,
  onApproveAndLaunch,
  onBack,
}: QuestionReviewProps) {
  const [editingIndex, setEditingIndex] = useState<number | null>(null);
  const [draftQuestion, setDraftQuestion] = useState('');
  const [draftOptions, setDraftOptions] = useState<string[]>(['', '', '', '']);
  const [draftCorrectIndex, setDraftCorrectIndex] = useState(0);
  const [draftConcept, setDraftConcept] = useState('');
  const [draftDifficulty, setDraftDifficulty] = useState<QuestionDifficulty>('easy');
  const [draftExplanation, setDraftExplanation] = useState('');
  const [editError, setEditError] = useState<string | null>(null);

  const startEditing = (idx: number) => {
    const q = questions[idx];
    const k = answerKeys[idx];
    if (!q) return;
    setEditingIndex(idx);
    setDraftQuestion(q.question);
    setDraftOptions([...q.options]);
    setDraftCorrectIndex(k?.correctAnswerIndex ?? 0);
    setDraftConcept(q.conceptTag);
    setDraftDifficulty(q.difficulty);
    setDraftExplanation(k?.explanation ?? '');
    setEditError(null);
  };

  const cancelEditing = () => {
    setEditingIndex(null);
    setEditError(null);
  };

  const saveEditing = (idx: number) => {
    const prompt = draftQuestion.trim();
    const options = draftOptions.map((o) => o.trim());
    const concept = draftConcept.trim();
    const explanation = draftExplanation.trim();

    if (prompt.length < 5) {
      setEditError('Question text must be at least 5 characters.');
      return;
    }
    if (options.some((o) => o.length === 0)) {
      setEditError('All four answer options must be filled in.');
      return;
    }
    if (concept.length < 2) {
      setEditError('Concept tag must be at least 2 characters.');
      return;
    }
    if (explanation.length < 5) {
      setEditError('Explanation must be at least 5 characters.');
      return;
    }

    const nextQuestions = questions.map((q, i) =>
      i === idx
        ? {
            ...q,
            question: prompt,
            options,
            conceptTag: concept,
            difficulty: draftDifficulty,
          }
        : q
    );

    const nextKeys = answerKeys.map((k, i) =>
      i === idx
        ? {
            ...k,
            correctAnswerIndex: draftCorrectIndex,
            explanation,
          }
        : k
    );

    onUpdateDraft(nextQuestions, nextKeys);
    setEditingIndex(null);
    setEditError(null);
  };

  return (
    <section className="space-y-6" aria-label="Review quiz questions">
      <div className="bg-white border border-slate-200 rounded-2xl p-6 flex flex-wrap items-center justify-between gap-4">
        <div>
          <p className="text-xs font-medium text-slate-500">
            {session.subject} · {questions.length} questions · Review &amp; edit before going live
            {session.parentSessionId ? ' · Follow-up Recovery Quiz' : ''}
          </p>
          <h2 className="font-display text-2xl font-bold text-slate-900 mt-0.5">
            {session.topic}
          </h2>
          <p className="text-sm text-slate-600 mt-1">
            Answers and explanations are encrypted on the server and re-sealed whenever you edit a question.
            {session.doubtDurationHours ? ` Doubt portal stays open for ${session.doubtDurationHours} hours.` : ''}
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
            disabled={regenerating || activating || editingIndex !== null}
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg border border-slate-300 hover:bg-slate-50 text-slate-800 text-sm font-medium pulse-transition disabled:opacity-50 whitespace-nowrap"
          >
            <RefreshCw className={`w-4 h-4 ${regenerating ? 'animate-spin' : ''}`} />
            {regenerating ? 'Regenerating…' : 'Regenerate Questions'}
          </button>
          <button
            type="button"
            onClick={onApproveAndLaunch}
            disabled={regenerating || activating || editingIndex !== null}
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
          const isEditing = editingIndex === idx;

          if (isEditing) {
            return (
              <article key={q.id} className="bg-white border-2 border-[#3152E0] rounded-2xl p-6 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-mono text-xs font-semibold text-[#3152E0]">
                    Editing Question {idx + 1}
                  </span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={cancelEditing}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 hover:bg-slate-50 text-xs font-medium text-slate-700"
                    >
                      <X className="w-3.5 h-3.5" />
                      Cancel
                    </button>
                    <button
                      type="button"
                      onClick={() => saveEditing(idx)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#3152E0] hover:bg-[#2541BA] text-xs font-medium text-white"
                    >
                      <Check className="w-3.5 h-3.5" />
                      Save Question
                    </button>
                  </div>
                </div>

                <div>
                  <label htmlFor={`edit-q-${idx}`} className="block text-xs font-medium text-slate-700 mb-1">
                    Question prompt
                  </label>
                  <textarea
                    id={`edit-q-${idx}`}
                    value={draftQuestion}
                    onChange={(e) => setDraftQuestion(e.target.value)}
                    rows={2}
                    maxLength={500}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#3152E0]/30 focus:border-[#3152E0]"
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {draftOptions.map((opt, optIdx) => (
                    <div key={optIdx} className="space-y-1">
                      <div className="flex items-center justify-between gap-2">
                        <label htmlFor={`edit-q-${idx}-opt-${optIdx}`} className="text-xs font-medium text-slate-700">
                          Option {OPTION_LETTERS[optIdx]}
                        </label>
                        <label className="inline-flex items-center gap-1.5 text-xs text-slate-600 cursor-pointer">
                          <input
                            type="radio"
                            name={`correct-${idx}`}
                            checked={draftCorrectIndex === optIdx}
                            onChange={() => setDraftCorrectIndex(optIdx)}
                            className="accent-teal-700"
                          />
                          Correct
                        </label>
                      </div>
                      <input
                        id={`edit-q-${idx}-opt-${optIdx}`}
                        type="text"
                        value={opt}
                        onChange={(e) => {
                          const next = [...draftOptions];
                          next[optIdx] = e.target.value;
                          setDraftOptions(next);
                        }}
                        maxLength={240}
                        className={`w-full rounded-lg border px-3 py-2 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#3152E0]/30 ${
                          draftCorrectIndex === optIdx ? 'border-teal-400 bg-teal-50/40' : 'border-slate-300'
                        }`}
                      />
                    </div>
                  ))}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label htmlFor={`edit-concept-${idx}`} className="block text-xs font-medium text-slate-700 mb-1">
                      Concept / subtopic
                    </label>
                    <input
                      id={`edit-concept-${idx}`}
                      type="text"
                      value={draftConcept}
                      onChange={(e) => setDraftConcept(e.target.value)}
                      maxLength={80}
                      className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#3152E0]/30"
                    />
                  </div>
                  <div>
                    <label htmlFor={`edit-diff-${idx}`} className="block text-xs font-medium text-slate-700 mb-1">
                      Difficulty
                    </label>
                    <select
                      id={`edit-diff-${idx}`}
                      value={draftDifficulty}
                      onChange={(e) => setDraftDifficulty(e.target.value as QuestionDifficulty)}
                      className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 bg-white focus:outline-none focus:ring-2 focus:ring-[#3152E0]/30"
                    >
                      <option value="easy">easy</option>
                      <option value="medium">medium</option>
                      <option value="hard">hard</option>
                    </select>
                  </div>
                </div>

                <div>
                  <label htmlFor={`edit-exp-${idx}`} className="block text-xs font-medium text-slate-700 mb-1">
                    Explanation (shown to students after submission)
                  </label>
                  <textarea
                    id={`edit-exp-${idx}`}
                    value={draftExplanation}
                    onChange={(e) => setDraftExplanation(e.target.value)}
                    rows={2}
                    maxLength={600}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#3152E0]/30"
                  />
                </div>

                {editError && (
                  <p role="alert" className="text-xs text-rose-700 font-medium">
                    {editError}
                  </p>
                )}
              </article>
            );
          }

          return (
            <article key={q.id} className="bg-white border border-slate-200 rounded-2xl p-6">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500 mb-2">
                <div className="flex items-center gap-3">
                  <span className="font-mono font-semibold text-[#3152E0]">Question {idx + 1}</span>
                  <span>
                    {q.conceptTag} <span aria-hidden="true">·</span> {q.difficulty}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => startEditing(idx)}
                  disabled={regenerating || activating || editingIndex !== null}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-slate-200 hover:bg-slate-50 text-xs font-medium text-slate-700 disabled:opacity-40"
                >
                  <Pencil className="w-3.5 h-3.5" />
                  Edit
                </button>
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
