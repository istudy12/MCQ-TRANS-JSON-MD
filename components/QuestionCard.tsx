import React, { useState } from 'react';
import {
  Check,
  CheckCircle,
  Code,
  Copy,
  Edit3,
  Save,
  X,
  Zap,
} from 'lucide-react';
import { Difficulty, type QuestionData } from '../types';

function sanitizeDisplayMathHtml(input: string): string {
  if (!input) return '';
  let text = String(input);
  text = text.replace(/\$\s*(?:\\?_){2,}\s*\$/g, '$\\underline{\\hspace{3em}}$');
  text = text.replace(/\\\(\s*(?:\\?_){2,}\s*\\\)/g, '$\\underline{\\hspace{3em}}$');
  text = text.replace(/\\(?:myline|mc)\b/g, '\\underline{\\hspace{3em}}');
  text = text.replace(
    /(\$\$[\s\S]*?\$\$|\\\[[\s\S]*?\\\]|\\\([\s\S]*?\\\)|\$[^$\n]+?\$)/g,
    (mathBlock) => {
      let fixed = mathBlock.replace(/(?:\\?_){2,}/g, '\\underline{\\hspace{3em}}');
      fixed = fixed.replace(/([_^])\s*(?=[$)\]}]|\\[)\]])/g, '$1{}');
      return fixed;
    }
  );
  return text;
}

interface QuestionCardProps {
  question: QuestionData;
  index: number;
  label?: string;
  onUpdate?: (updated: QuestionData) => void;
}

export const QuestionCard: React.FC<QuestionCardProps> = ({
  question,
  index,
  label,
  onUpdate,
}) => {
  const [showJsonSnippet, setShowJsonSnippet] = useState(false);
  const [snippetCopied, setSnippetCopied] = useState(false);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState<QuestionData>(question);

  const difficultyColors: Record<string, string> = {
    [Difficulty.EASY]: 'bg-emerald-50 text-emerald-700 border-emerald-200',
    [Difficulty.MEDIUM]: 'bg-orange-50 text-orange-700 border-orange-200',
    [Difficulty.HARD]: 'bg-rose-50 text-rose-700 border-rose-200',
  };

  const answerVal = String(question.Answer || question.answerKey || '').trim();

  const options = [
    { key: '1', letter: 'A', text: question.option1 },
    { key: '2', letter: 'B', text: question.option2 },
    { key: '3', letter: 'C', text: question.option3 },
    { key: '4', letter: 'D', text: question.option4 },
  ];

  const hasStructuredOptions = options.some((opt) => opt.text && opt.text.trim().length > 0);

  const isCorrect = (key: string, letter: string) => {
    return (
      answerVal === key ||
      answerVal.toUpperCase() === letter ||
      answerVal.toUpperCase() === `(${letter})`
    );
  };

  const singleQuestionJson = JSON.stringify(
    {
      question: question.question || question.originalText,
      question_images: question.question_images || [],
      option1: question.option1 || '',
      option1_images: question.option1_images || [],
      option2: question.option2 || '',
      option2_images: question.option2_images || [],
      option3: question.option3 || '',
      option3_images: question.option3_images || [],
      option4: question.option4 || '',
      option4_images: question.option4_images || [],
      Answer: question.Answer || question.answerKey || '1',
      Explanation: question.Explanation || question.explanation || '',
      explanation_images: question.explanation_images || [],
      course: question.course || 'NEET, JEE, KCET, EAPCET (EXCLUSIVE)',
      subjectname: question.subjectname || 'PHYSICS',
      chapter: question.chapter || '',
      practice: question.practice || question.ncertTopic || '',
      subtopic: question.subtopic || question.ncertTopic || '',
      medium: question.medium || 'English',
      difficulty: question.difficulty,
      category: question.category || 'Numerical',
      question_type: question.question_type || 'MCQs',
      marks: question.marks || '4',
    },
    null,
    2
  );

  const copySnippet = () => {
    navigator.clipboard.writeText(singleQuestionJson);
    setSnippetCopied(true);
    setTimeout(() => setSnippetCopied(false), 2000);
  };

  const startEdit = () => {
    setDraft(question);
    setEditing(true);
  };

  const saveEdit = () => {
    const normalized: QuestionData = {
      ...draft,
      answerKey: draft.Answer,
      explanation: draft.Explanation,
      ncertTopic: draft.practice || draft.subtopic || draft.ncertTopic,
    };
    onUpdate?.(normalized);
    setEditing(false);
  };

  return (
    <div className="bg-white rounded-3xl border border-slate-200 overflow-hidden shadow-sm hover:shadow-lg hover:shadow-slate-200/50 transition-all duration-300">
      {/* Card Header */}
      <div className="bg-slate-50 border-b border-slate-200 p-4 sm:p-5 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <span className="w-9 h-9 rounded-2xl bg-blue-600 text-white flex items-center justify-center font-black text-sm shadow-sm">
            {index}
          </span>
          <div>
            <div className="flex items-center gap-2 text-xs font-black text-slate-400 uppercase tracking-widest">
              <span>
                {question.subjectname || 'Question'} &bull; {question.question_type || 'MCQs'}
              </span>
              {label && (
                <span className="px-2 py-0.5 rounded-md bg-indigo-50 text-indigo-700 border border-indigo-200 text-[10px]">
                  {label}
                </span>
              )}
            </div>
            {question.chapter && (
              <div className="text-sm font-bold text-slate-800">{question.chapter}</div>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {question.cacheHit && (
            <span className="flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-bold border border-emerald-200 bg-emerald-50 text-emerald-700">
              <Zap className="w-3 h-3" />
              Cached
            </span>
          )}
          {question.difficulty && (
            <span
              className={`px-2.5 py-1 rounded-lg text-xs font-black border uppercase ${
                difficultyColors[question.difficulty] || 'bg-slate-100 text-slate-700'
              }`}
            >
              {question.difficulty}
            </span>
          )}
          {question.medium && (
            <span className="px-2.5 py-1 rounded-lg text-xs font-bold border border-blue-200 bg-blue-50 text-blue-700">
              {question.medium}
            </span>
          )}
          {onUpdate && !editing && (
            <button
              onClick={startEdit}
              className="flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-bold border border-slate-200 hover:bg-slate-100 text-slate-600 transition-colors"
              title="Edit question inline"
            >
              <Edit3 className="w-3 h-3" />
              <span>Edit</span>
            </button>
          )}
          <button
            onClick={() => setShowJsonSnippet(!showJsonSnippet)}
            className="flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-bold border border-slate-200 hover:bg-slate-100 text-slate-600 transition-colors"
            title="Inspect JSON for this question"
          >
            <Code className="w-3 h-3 text-slate-500" />
            <span>JSON</span>
          </button>
        </div>
      </div>

      {/* Subtopic / Practice Bar */}
      {(question.practice || question.subtopic || question.ncertTopic) && (
        <div className="bg-slate-100/60 px-6 py-2 border-b border-slate-200/60 flex flex-wrap items-center gap-4 text-xs font-semibold text-slate-600">
          {question.practice && (
            <div>
              <span className="text-slate-400 uppercase tracking-wider text-[10px] mr-1">
                Practice:
              </span>
              <span className="text-slate-800">{question.practice}</span>
            </div>
          )}
          {question.subtopic && (
            <div>
              <span className="text-slate-400 uppercase tracking-wider text-[10px] mr-1">
                Subtopic:
              </span>
              <span className="text-blue-700 font-bold">{question.subtopic}</span>
            </div>
          )}
        </div>
      )}

      <div className="p-6">
        {editing ? (
          <div className="space-y-4">
            <div>
              <label className="block text-xs font-bold uppercase text-slate-500 mb-1">
                Question (HTML / LaTeX)
              </label>
              <textarea
                rows={3}
                value={draft.question}
                onChange={(e) => setDraft({ ...draft, question: e.target.value })}
                className="w-full rounded-xl border border-slate-300 p-3 text-sm font-mono focus:ring-2 focus:ring-blue-500 outline-none"
              />
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {(['1', '2', '3', '4'] as const).map((n) => {
                const key = `option${n}` as 'option1' | 'option2' | 'option3' | 'option4';
                return (
                  <div key={n}>
                    <label className="block text-xs font-bold uppercase text-slate-500 mb-1">
                      Option {n}
                    </label>
                    <input
                      type="text"
                      value={draft[key]}
                      onChange={(e) => setDraft({ ...draft, [key]: e.target.value })}
                      className="w-full rounded-xl border border-slate-300 p-2.5 text-sm font-mono focus:ring-2 focus:ring-blue-500 outline-none"
                    />
                  </div>
                );
              })}
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              <div>
                <label className="block text-xs font-bold uppercase text-slate-500 mb-1">
                  Correct Answer (1-4)
                </label>
                <select
                  value={draft.Answer}
                  onChange={(e) => setDraft({ ...draft, Answer: e.target.value })}
                  className="w-full rounded-xl border border-slate-300 p-2.5 text-sm bg-white"
                >
                  <option value="1">1</option>
                  <option value="2">2</option>
                  <option value="3">3</option>
                  <option value="4">4</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-bold uppercase text-slate-500 mb-1">
                  Chapter
                </label>
                <input
                  type="text"
                  value={draft.chapter}
                  onChange={(e) => setDraft({ ...draft, chapter: e.target.value })}
                  className="w-full rounded-xl border border-slate-300 p-2.5 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-bold uppercase text-slate-500 mb-1">
                  Difficulty
                </label>
                <select
                  value={String(draft.difficulty)}
                  onChange={(e) => setDraft({ ...draft, difficulty: e.target.value })}
                  className="w-full rounded-xl border border-slate-300 p-2.5 text-sm bg-white"
                >
                  <option value="Easy">Easy</option>
                  <option value="Medium">Medium</option>
                  <option value="Hard">Hard</option>
                </select>
              </div>
            </div>

            <div>
              <label className="block text-xs font-bold uppercase text-slate-500 mb-1">
                Explanation (HTML &lt;br&gt; / LaTeX)
              </label>
              <textarea
                rows={5}
                value={draft.Explanation}
                onChange={(e) => setDraft({ ...draft, Explanation: e.target.value })}
                className="w-full rounded-xl border border-slate-300 p-3 text-sm font-mono focus:ring-2 focus:ring-blue-500 outline-none"
              />
            </div>

            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setEditing(false)}
                className="flex items-center gap-1.5 px-4 py-2 rounded-xl border border-slate-200 text-slate-600 text-xs font-bold hover:bg-slate-100"
              >
                <X className="w-3.5 h-3.5" />
                Cancel
              </button>
              <button
                type="button"
                onClick={saveEdit}
                className="flex items-center gap-1.5 px-4 py-2 rounded-xl bg-blue-600 text-white text-xs font-bold hover:bg-blue-700"
              >
                <Save className="w-3.5 h-3.5" />
                Save Changes
              </button>
            </div>
          </div>
        ) : (
          <>
            {/* Question Text */}
            <div className="mb-5">
              <div
                className="text-base sm:text-lg font-semibold text-slate-900 leading-relaxed"
                dangerouslySetInnerHTML={{
                  __html: sanitizeDisplayMathHtml(question.question || question.originalText || ''),
                }}
              />
            </div>

            {/* Structured 4 Options */}
            {hasStructuredOptions && (
              <div className="mb-6 grid grid-cols-1 md:grid-cols-2 gap-3">
                {options.map((opt) => {
                  const correct = isCorrect(opt.key, opt.letter);
                  return (
                    <div
                      key={opt.key}
                      className={`p-3.5 rounded-2xl border transition-all flex items-start gap-3 ${
                        correct
                          ? 'bg-emerald-50/70 border-emerald-300 ring-2 ring-emerald-500/20 shadow-sm'
                          : 'bg-slate-50/70 border-slate-200 text-slate-800'
                      }`}
                    >
                      <span
                        className={`w-7 h-7 rounded-xl flex items-center justify-center font-bold text-xs shrink-0 ${
                          correct
                            ? 'bg-emerald-600 text-white'
                            : 'bg-white border border-slate-200 text-slate-700'
                        }`}
                      >
                        {opt.key}
                      </span>
                      <div className="flex-1 text-sm font-medium pt-0.5 leading-relaxed">
                        <span dangerouslySetInnerHTML={{ __html: sanitizeDisplayMathHtml(opt.text || '') }} />
                      </div>
                      {correct && (
                        <span className="bg-emerald-100 text-emerald-800 text-[10px] font-black uppercase tracking-wider px-2 py-0.5 rounded-full shrink-0">
                          Key
                        </span>
                      )}
                    </div>
                  );
                })}
              </div>
            )}

            {/* Expert Explanation Box */}
            <div className="bg-slate-50 rounded-2xl p-5 border border-slate-200">
              <div className="flex items-center justify-between gap-4 mb-3">
                <div className="flex items-center gap-2">
                  <div className="bg-blue-600 p-1.5 rounded-lg shadow-sm">
                    <CheckCircle className="w-4 h-4 text-white" />
                  </div>
                  <h4 className="text-xs font-black text-slate-900 uppercase tracking-wider">
                    Expert Solution &amp; Key
                  </h4>
                </div>
                <div className="flex items-center gap-2 px-3 py-1 bg-white rounded-lg border border-slate-200 shadow-sm">
                  <span className="text-[11px] font-bold text-slate-400 uppercase tracking-wider">
                    Correct Key:
                  </span>
                  <span className="text-sm font-black text-blue-600">
                    Option ({question.Answer || question.answerKey || '1'})
                  </span>
                </div>
              </div>

              <div
                className="text-slate-700 leading-relaxed text-sm sm:text-base pt-1"
                dangerouslySetInnerHTML={{
                  __html: sanitizeDisplayMathHtml(question.Explanation || question.explanation || ''),
                }}
              />
            </div>

            {showJsonSnippet && (
              <div className="mt-4 p-4 rounded-2xl bg-slate-900 border border-slate-800 text-emerald-400 font-mono text-xs overflow-x-auto">
                <div className="flex items-center justify-between mb-2 pb-2 border-b border-slate-800">
                  <span className="text-slate-400 text-[11px] font-sans font-bold">
                    Standard JSON Object
                  </span>
                  <button
                    onClick={copySnippet}
                    className="flex items-center gap-1 text-slate-300 hover:text-white bg-slate-800 px-2 py-1 rounded text-[11px]"
                  >
                    {snippetCopied ? (
                      <Check className="w-3 h-3 text-emerald-400" />
                    ) : (
                      <Copy className="w-3 h-3" />
                    )}
                    {snippetCopied ? 'Copied' : 'Copy'}
                  </button>
                </div>
                <pre className="whitespace-pre-wrap">{singleQuestionJson}</pre>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
};
