import React, { useState } from 'react';
import {
  AlertCircle,
  CheckCircle,
  FileCode2,
  FileText,
  FileUp,
  Loader2,
  Sparkles,
} from 'lucide-react';
import {
  Difficulty,
  type ProcessedChapter,
  type QuestionData,
  type TranslationDirection,
} from '../types';
import {
  processMarkdownWithGemini,
  translateBatchApi,
} from '../services/geminiService';
import { McqOutputView } from './McqOutputView';

interface McqStudioTabProps {
  processedData: ProcessedChapter | null;
  setProcessedData: React.Dispatch<React.SetStateAction<ProcessedChapter | null>>;
  onDataChanged: () => void;
}

const SAMPLE_QUESTIONS: QuestionData[] = [
  {
    question:
      'A vector \\({\\vec Q}\\) which has a magnitude of \\(5\\) units is added to the vector \\(\\overrightarrow P \\) which lies along \\(X\\)-axis. The resultant of two vectors lies along \\(Y\\)-axis and has magnitude twice that of \\(P.\\) The value of \\({P^2}\\) is',
    question_images: [],
    option1: '1 unit',
    option1_images: [],
    option2: '3 units',
    option2_images: [],
    option3: '6 units',
    option3_images: [],
    option4: '5 units',
    option4_images: [],
    Answer: '4',
    Explanation:
      'Here \\(\\alpha = 90^\\circ ,Q = 5,R = 2P\\)<br>\\(\\tan \\alpha = \\frac{{Q\\sin \\theta }}{{P + Q\\cos \\theta }}\\)<br>\\(\\Rightarrow P + 5\\cos \\theta = 0 \\Rightarrow \\cos \\theta = \\frac{{ - P}}{5}\\)<br>Since, \\({R^2} = {P^2} + {Q^2} + 2PQ\\cos \\theta \\)<br>\\(\\therefore 4{P^2} = {P^2} + 25 + 2P(5)\\left(\\frac{-P}{5}\\right) = 25 - {P^2}\\)<br>\\(\\therefore 5{P^2} = 25 \\Rightarrow {P^2} = 5\\) units.<br>',
    explanation_images: [],
    course: 'NEET, JEE, KCET, EAPCET, PHYSICS (EXCLUSIVE)',
    subjectname: 'PHYSICS',
    chapter: 'MOTION IN A PLANE',
    practice: 'ADDITION & SUBTRACTION OF VECTORS',
    subtopic: 'TRIANGULAR LAW',
    medium: 'English',
    difficulty: Difficulty.HARD,
    category: 'Numerical',
    question_type: 'MCQs',
    marks: '4',
    id: '1',
    ncertTopic: 'ADDITION & SUBTRACTION OF VECTORS',
  },
  {
    question:
      '<strong>Assertion : </strong>If the sum of the two unit vectors is also a unit vector, then magnitude of their difference is root of three.<br><strong>Reason : </strong>To find resultant of two vectors, we use parallelogram law of vector addition.',
    question_images: [],
    option1:
      'Both Assertion and Reason are correct and Reason is the correct explanation of the Assertion.',
    option1_images: [],
    option2:
      'Both Assertion and Reason are correct but Reason is not the correct explanation of the Assertion.',
    option2_images: [],
    option3: 'Assertion is correct but Reason is incorrect.',
    option3_images: [],
    option4: 'Assertion is incorrect but reason is correct.',
    option4_images: [],
    Answer: '2',
    Explanation:
      'Let \\(\\vec{A}\\) and \\(\\vec{B}\\) be two unit vectors.<br>Given that \\(|\\vec A + \\vec B| = 1\\)<br>\\(\\sqrt {{A^2} + {B^2} + 2AB\\cos \\theta} = 1 \\Rightarrow \\cos \\theta = -\\frac{1}{2}\\)<br>\\(|\\vec A - \\vec B| = \\sqrt {1 + 1 - 2\\cos \\theta} = \\sqrt{3}\\)<br>So correct option is (2).<br>',
    explanation_images: [],
    course: 'NEET, JEE, KCET, EAPCET, PHYSICS (EXCLUSIVE)',
    subjectname: 'PHYSICS',
    chapter: 'MOTION IN A PLANE',
    practice: 'ADDITION & SUBTRACTION OF VECTORS',
    subtopic: 'PARALLELOGRAM LAW',
    medium: 'English',
    difficulty: Difficulty.MEDIUM,
    category: 'Assertion and Reason',
    question_type: 'MCQs',
    marks: '4',
    id: '2',
    ncertTopic: 'TRIANGULAR & PARALLELOGRAM LAW',
  },
];

export const McqStudioTab: React.FC<McqStudioTabProps> = ({
  processedData,
  setProcessedData,
  onDataChanged,
}) => {
  const [file, setFile] = useState<File | null>(null);
  const [pastedText, setPastedText] = useState('');
  const [actionMode, setActionMode] = useState<'solve' | 'solve-and-translate' | 'translate'>(
    'solve-and-translate'
  );
  const [direction, setDirection] = useState<TranslationDirection>('en-to-gu');
  const [targetMedium, setTargetMedium] = useState<'auto' | 'English' | 'ગુજરાતી'>('auto');
  const [solverModel, setSolverModel] = useState('gemini-3.6-flash');
  const [translationModel, setTranslationModel] = useState('gemini-3.6-flash');

  const [loading, setLoading] = useState(false);
  const [loadingLabel, setLoadingLabel] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [dragActive, setDragActive] = useState(false);

  const loadMcqFile = async (uploadedFile: File) => {
    const lower = uploadedFile.name.toLowerCase();
    const isMd = lower.endsWith('.md') || lower.endsWith('.markdown');
    const isJson = lower.endsWith('.json');
    if (!isMd && !isJson) {
      setError('Please upload a valid Markdown (.md, .markdown) or JSON (.json) file.');
      return;
    }
    setFile(uploadedFile);
    setError(null);
    const content = await uploadedFile.text();
    setPastedText(content);

    // Smart auto-mode: if uploaded JSON already contains Explanation, default to Translate Bank
    if (isJson) {
      const parsed = parseJsonQuestions(content);
      if (parsed && parsed.questions.length > 0 && parsed.questions.every((q) => q.Explanation || q.explanation)) {
        setActionMode('translate');
      }
    }
  };

  const handleFileUpload = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const uploadedFile = event.target.files?.[0];
    if (uploadedFile) {
      await loadMcqFile(uploadedFile);
    }
    event.target.value = '';
  };

  const handleDrop = async (event: React.DragEvent) => {
    event.preventDefault();
    setDragActive(false);
    const dropped = event.dataTransfer.files?.[0];
    if (dropped) {
      await loadMcqFile(dropped);
    }
  };

  const loadSampleQuestions = () => {
    setProcessedData({
      fileName: 'MOTION_IN_A_PLANE_NEET_JEE.json',
      chapterName: 'MOTION IN A PLANE',
      questions: SAMPLE_QUESTIONS,
      mode: 'solve',
    });
    setFile(null);
    setError(null);
  };

  const parseJsonQuestions = (raw: string): { chapterName: string; questions: any[] } | null => {
    const trimmed = raw.trim();
    if (!trimmed.startsWith('[') && !trimmed.startsWith('{')) return null;
    try {
      const parsed = JSON.parse(trimmed);
      if (Array.isArray(parsed)) {
        return { chapterName: parsed[0]?.chapter || 'NCERT Chapter', questions: parsed };
      }
      if (parsed && Array.isArray(parsed.questions)) {
        return {
          chapterName: parsed.chapterName || parsed.questions[0]?.chapter || 'NCERT Chapter',
          questions: parsed.questions,
        };
      }
    } catch {
      return null;
    }
    return null;
  };

  const runStudioPipeline = async () => {
    const content = pastedText.trim();
    if (!content) {
      setError('Please upload a .md/.json file or paste MCQ content first.');
      return;
    }

    setLoading(true);
    setError(null);
    try {
      const fileName = file?.name || 'sme_ncert_session.json';

      if (actionMode === 'translate') {
        const parsedJson = parseJsonQuestions(content);
        if (!parsedJson || parsedJson.questions.length === 0) {
          throw new Error(
            'Translate Bank mode requires valid solved JSON array/object. Use "Solve + Translate" for raw Markdown/text MCQs.'
          );
        }
        setLoadingLabel('Translating MCQ bank with local cache & NCERT glossary...');
        const res = await translateBatchApi({
          questions: parsedJson.questions,
          chapterName: parsedJson.chapterName,
          fileName,
          direction,
          model: translationModel,
        });
        setProcessedData(res);
        onDataChanged();
        return;
      }

      setLoadingLabel(
        actionMode === 'solve-and-translate'
          ? 'Solving MCQs with NCERT SME AI & translating EN ⇄ GU...'
          : 'Solving MCQs & mapping NCERT topics...'
      );

      const res = await processMarkdownWithGemini(content, {
        mode: actionMode,
        direction,
        targetMedium,
        solverModel,
        translationModel,
        fileName,
      });
      setProcessedData(res);
      onDataChanged();
    } catch (err: any) {
      setError(err?.message || 'Failed to process MCQs.');
    } finally {
      setLoading(false);
      setLoadingLabel('');
    }
  };

  const translateCurrentLoadedBank = async (dir: TranslationDirection) => {
    if (!processedData || processedData.questions.length === 0) return;
    setLoading(true);
    setLoadingLabel(
      dir === 'en-to-gu'
        ? 'Translating loaded MCQs to ગુજરાતી (cache-first)...'
        : 'Translating loaded MCQs to English (cache-first)...'
    );
    setError(null);
    try {
      const res = await translateBatchApi({
        questions: processedData.questions,
        chapterName: processedData.chapterName,
        fileName: processedData.fileName,
        direction: dir,
        model: translationModel,
      });
      setProcessedData(res);
      onDataChanged();
    } catch (err: any) {
      setError(err?.message || 'Batch translation failed.');
    } finally {
      setLoading(false);
      setLoadingLabel('');
    }
  };

  if (loading) {
    return (
      <div className="flex flex-col items-center justify-center h-[58vh]">
        <div className="relative">
          <div className="absolute -inset-4 bg-blue-100 rounded-full blur-xl opacity-50 animate-pulse" />
          <Loader2 className="w-16 h-16 text-blue-600 animate-spin relative" />
        </div>
        <h3 className="mt-8 text-2xl font-black text-slate-900">
          {loadingLabel || 'Processing NCERT MCQs...'}
        </h3>
        <p className="mt-2 text-slate-500 text-center max-w-md text-sm">
          Protected LaTeX/chem expressions, local glossary rules, and translation memory are applied automatically.
        </p>
      </div>
    );
  }

  if (!processedData) {
    return (
      <div className="space-y-6">
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setDragActive(true);
          }}
          onDragLeave={() => setDragActive(false)}
          onDrop={handleDrop}
          className={`bg-white rounded-3xl border p-6 sm:p-8 shadow-sm space-y-6 transition-all ${
            dragActive ? 'border-blue-500 ring-4 ring-blue-100' : 'border-slate-200'
          }`}
        >
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <h2 className="text-2xl font-black text-slate-900">
                SME NCERT MCQ Solution &amp; Bilingual Studio
              </h2>
              <p className="text-sm text-slate-500 mt-1">
                Paste raw MCQs or upload/drop <code>.md</code> or <code>.json</code> files to generate NCERT solutions, translate English ⇄ ગુજરાતી, and store every output in local SQLite.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <input
                type="file"
                id="mcq-studio-upload-md"
                className="hidden"
                onChange={handleFileUpload}
                accept=".md,.markdown"
              />
              <label
                htmlFor="mcq-studio-upload-md"
                className="cursor-pointer inline-flex items-center gap-2 bg-blue-600 hover:bg-blue-700 text-white px-4 py-2.5 rounded-xl text-xs font-bold shadow-sm"
              >
                <FileUp className="w-4 h-4" />
                Upload .md File
              </label>

              <input
                type="file"
                id="mcq-studio-upload-json"
                className="hidden"
                onChange={handleFileUpload}
                accept=".json"
              />
              <label
                htmlFor="mcq-studio-upload-json"
                className="cursor-pointer inline-flex items-center gap-2 bg-emerald-600 hover:bg-emerald-700 text-white px-4 py-2.5 rounded-xl text-xs font-bold shadow-sm"
              >
                <FileCode2 className="w-4 h-4" />
                Upload .json File
              </label>

              <button
                type="button"
                onClick={loadSampleQuestions}
                className="inline-flex items-center gap-2 bg-slate-100 hover:bg-slate-200 text-slate-700 px-4 py-2.5 rounded-xl text-xs font-bold border border-slate-200"
              >
                Load Sample MCQs
              </button>
            </div>
          </div>

          {file && (
            <div className="inline-flex items-center gap-2 bg-blue-50 text-blue-800 border border-blue-200 px-4 py-2 rounded-xl text-xs font-bold">
              <FileText className="w-4 h-4" />
              Loaded file: {file.name}
            </div>
          )}

          {/* Mode & Model Configuration */}
          <div className="grid grid-cols-1 md:grid-cols-4 gap-3 bg-slate-50 p-4 rounded-2xl border border-slate-200">
            <div>
              <label className="block text-[11px] font-bold uppercase text-slate-500 mb-1">
                Workflow Mode
              </label>
              <select
                value={actionMode}
                onChange={(e) => setActionMode(e.target.value as any)}
                className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs font-bold bg-white"
              >
                <option value="solve-and-translate">Solve + Translate (Bilingual EN ⇄ GU)</option>
                <option value="solve">Solve MCQs Only</option>
                <option value="translate">Translate Already-Solved JSON</option>
              </select>
            </div>

            <div>
              <label className="block text-[11px] font-bold uppercase text-slate-500 mb-1">
                Translation Direction
              </label>
              <select
                value={direction}
                onChange={(e) => setDirection(e.target.value as TranslationDirection)}
                className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs font-bold bg-white"
              >
                <option value="en-to-gu">English → ગુજરાતી</option>
                <option value="gu-to-en">ગુજરાતી → English</option>
              </select>
            </div>

            <div>
              <label className="block text-[11px] font-bold uppercase text-slate-500 mb-1">
                Solver Output Language
              </label>
              <select
                value={targetMedium}
                onChange={(e) => setTargetMedium(e.target.value as any)}
                disabled={actionMode === 'translate'}
                className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs font-bold bg-white disabled:opacity-50"
              >
                <option value="auto">Auto (Match Question)</option>
                <option value="English">English</option>
                <option value="ગુજરાતી">ગુજરાતી (Gujarati)</option>
              </select>
            </div>

            <div>
              <label className="block text-[11px] font-bold uppercase text-slate-500 mb-1">
                Models (Solver / Translator)
              </label>
              <div className="flex gap-1.5">
                <select
                  value={solverModel}
                  onChange={(e) => setSolverModel(e.target.value)}
                  className="w-1/2 rounded-xl border border-slate-200 px-2 py-2 text-[11px] font-bold bg-white"
                  title="Solver Model"
                >
                  <option value="gemini-3.6-flash">3.6 Flash</option>
                  <option value="gemini-3.1-pro-preview">3.1 Pro</option>
                  <option value="gemini-2.5-pro">2.5 Pro</option>
                  <option value="gemini-4-hydrogen">4 Hydrogen</option>
                </select>
                <select
                  value={translationModel}
                  onChange={(e) => setTranslationModel(e.target.value)}
                  className="w-1/2 rounded-xl border border-slate-200 px-2 py-2 text-[11px] font-bold bg-white"
                  title="Translation Model"
                >
                  <option value="gemini-3.6-flash">3.6 Flash</option>
                  <option value="gemini-3.5-flash">3.5 Flash</option>
                  <option value="gemini-3.1-pro-preview">3.1 Pro</option>
                  <option value="gemini-2.5-flash">2.5 Flash</option>
                </select>
              </div>
            </div>
          </div>

          <textarea
            rows={10}
            value={pastedText}
            onChange={(e) => setPastedText(e.target.value)}
            placeholder={`Paste raw NCERT / NEET / JEE MCQs (English or ગુજરાતી), Markdown, or JSON here...\n\nExample:\nQ1. A body starts from rest and moves with uniform acceleration 2 m/s^2 for 5 s. Find its final velocity.\n(1) 5 m/s\n(2) 10 m/s\n(3) 15 m/s\n(4) 20 m/s`}
            className="w-full rounded-2xl border border-slate-200 bg-slate-50/50 p-4 text-sm font-mono text-slate-800 focus:ring-2 focus:ring-blue-500 focus:bg-white outline-none"
          />

          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="text-xs text-slate-500 flex items-center gap-2">
              <CheckCircle className="w-4 h-4 text-emerald-600" />
              All solved &amp; translated MCQs are automatically stored locally in SQLite.
            </div>

            <button
              type="button"
              onClick={runStudioPipeline}
              className="inline-flex items-center gap-2 bg-slate-900 hover:bg-slate-800 text-white px-7 py-3.5 rounded-2xl text-sm font-bold shadow-lg transition-all"
            >
              <Sparkles className="w-4 h-4 text-blue-400" />
              {actionMode === 'solve-and-translate'
                ? 'Solve & Translate EN ⇄ GU'
                : actionMode === 'translate'
                  ? 'Translate MCQ Bank'
                  : 'Solve MCQs'}
            </button>
          </div>

          {error && (
            <div className="flex items-center gap-2.5 bg-red-50 border border-red-200 text-red-700 p-4 rounded-2xl text-sm font-semibold">
              <AlertCircle className="w-5 h-5 shrink-0" />
              <span>{error}</span>
            </div>
          )}
        </div>
      </div>
    );
  }

  return (
    <McqOutputView
      processedData={processedData}
      setProcessedData={setProcessedData}
      onTranslateLoaded={translateCurrentLoadedBank}
      onStartNewUpload={() => {
        setProcessedData(null);
        setFile(null);
      }}
      error={error}
      uploadActionLabel="New Session"
    />
  );
};
