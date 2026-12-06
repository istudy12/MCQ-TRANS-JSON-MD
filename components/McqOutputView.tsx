import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  BookOpen,
  Check,
  CheckCircle,
  Code,
  Columns,
  Copy,
  Download,
  FilePlus2,
  FileText,
  Languages,
  Layers,
  Zap,
} from 'lucide-react';
import type { ProcessedChapter, QuestionData, TranslationDirection } from '../types';
import { updateMcqBatchApi } from '../services/geminiService';
import { QuestionCard } from './QuestionCard';

interface McqOutputViewProps {
  processedData: ProcessedChapter;
  setProcessedData: React.Dispatch<React.SetStateAction<ProcessedChapter | null>>;
  onTranslateLoaded: (dir: TranslationDirection) => void;
  onStartNewUpload: () => void;
  error?: string | null;
  uploadActionLabel?: string;
  canRunAi?: boolean;
  canEditMcq?: boolean;
  canExportData?: boolean;
}

export const McqOutputView: React.FC<McqOutputViewProps> = ({
  processedData,
  setProcessedData,
  onTranslateLoaded,
  onStartNewUpload,
  error,
  uploadActionLabel = 'New Upload',
  canRunAi = true,
  canEditMcq = true,
  canExportData = true,
}) => {
  const [activeTab, setActiveTab] = useState<'bilingual' | 'cards' | 'json' | 'input'>(
    processedData.bilingualPairs && processedData.bilingualPairs.length > 0
      ? 'bilingual'
      : 'cards'
  );
  const [jsonVariant, setJsonVariant] = useState<'gu' | 'en' | 'bilingual'>(
    processedData.bilingualPairs && processedData.bilingualPairs.length > 0
      ? 'gu'
      : processedData.questions[0]?.medium === 'ગુજરાતી'
        ? 'gu'
        : 'en'
  );
  const [copied, setCopied] = useState(false);
  const [savedToast, setSavedToast] = useState<string | null>(null);

  const persistEdit = async (nextPayload: ProcessedChapter) => {
    if (!nextPayload.batchId) return;
    try {
      const res = await updateMcqBatchApi(nextPayload.batchId, nextPayload);
      const learned = res.learnedCount || 0;
      setSavedToast(
        learned > 0 ? `Saved + Auto-Learned ${learned} Terms` : 'Saved to Database'
      );
      setTimeout(() => setSavedToast(null), 2400);
    } catch {
      // ignore transient error
    }
  };

  useEffect(() => {
    if (processedData.bilingualPairs && processedData.bilingualPairs.length > 0) {
      setActiveTab('bilingual');
      setJsonVariant('bilingual');
    } else {
      setActiveTab('cards');
      setJsonVariant(processedData.questions[0]?.medium === 'ગુજરાતી' ? 'gu' : 'en');
    }
  }, [processedData.fileName, processedData.bilingualPairs?.length]);

  useEffect(() => {
    if (window.MathJax) {
      setTimeout(() => {
        window.MathJax.typesetPromise?.();
      }, 60);
    }
  }, [processedData, activeTab]);

  const formatCleanArray = (items: QuestionData[]) =>
    items.map((q) => ({
      question: q.question || q.originalText || '',
      question_images: q.question_images || [],
      option1: q.option1 || '',
      option1_images: q.option1_images || [],
      option2: q.option2 || '',
      option2_images: q.option2_images || [],
      option3: q.option3 || '',
      option3_images: q.option3_images || [],
      option4: q.option4 || '',
      option4_images: q.option4_images || [],
      Answer: String(q.Answer || q.answerKey || '1'),
      Explanation: q.Explanation || q.explanation || '',
      explanation_images: q.explanation_images || [],
      course:
        q.course ||
        processedData.courseName ||
        `NEET, JEE, KCET, EAPCET, ${q.subjectname || 'PHYSICS'} (EXCLUSIVE)`,
      subjectname: q.subjectname || processedData.subjectName || 'PHYSICS',
      chapter: q.chapter || processedData.chapterName || '',
      practice: q.practice || q.ncertTopic || '',
      subtopic: q.subtopic || q.ncertTopic || '',
      medium: q.medium || 'English',
      difficulty: q.difficulty || 'Medium',
      category: q.category || 'Numerical',
      question_type: q.question_type || 'MCQs',
      marks: q.marks || '4',
    }));

  const hasBilingual = Boolean(
    processedData.bilingualPairs && processedData.bilingualPairs.length > 0
  );
  const hasGujarati =
    hasBilingual || processedData.questions[0]?.medium === 'ગુજરાતી';
  const hasEnglish =
    hasBilingual || processedData.questions[0]?.medium !== 'ગુજરાતી';

  const getJsonPayload = (variant: 'gu' | 'en' | 'bilingual') => {
    if (variant === 'bilingual') {
      if (!processedData.bilingualPairs?.length) return null;
      return processedData.bilingualPairs.map((pair) => ({
        en: formatCleanArray([pair.en])[0],
        gu: formatCleanArray([pair.gu])[0],
      }));
    }
    if (variant === 'gu') {
      if (processedData.bilingualPairs?.length) {
        return formatCleanArray(processedData.bilingualPairs.map((pair) => pair.gu));
      }
      if (processedData.questions[0]?.medium === 'ગુજરાતી') {
        return formatCleanArray(processedData.questions);
      }
      return null;
    }
    if (processedData.bilingualPairs?.length) {
      return formatCleanArray(processedData.bilingualPairs.map((pair) => pair.en));
    }
    if (processedData.questions[0]?.medium !== 'ગુજરાતી') {
      return formatCleanArray(processedData.questions);
    }
    return null;
  };

  const downloadJSON = (variant: 'gu' | 'en' | 'bilingual') => {
    const payload = getJsonPayload(variant);
    if (!payload) {
      // Auto-trigger missing translation if user asks for GU/EN/Bilingual before translating
      if (variant === 'gu' || (variant === 'bilingual' && !hasGujarati)) {
        onTranslateLoaded('en-to-gu');
      } else {
        onTranslateLoaded('gu-to-en');
      }
      return;
    }

    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    const baseName = processedData.fileName.replace(/\.(md|markdown|json)$/i, '');
    const suffix =
      variant === 'bilingual'
        ? '_bilingual_en_gu'
        : variant === 'gu'
          ? '_gujarati'
          : '_english';
    a.download = `${baseName}${suffix}.json`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const downloadMarkdown = () => {
    let content = `# ${processedData.chapterName}\n\n`;
    processedData.questions.forEach((q, idx) => {
      content += `## Question ${idx + 1}\n`;
      const qText =
        q.originalText ||
        `${q.question}\n(1) ${q.option1}\n(2) ${q.option2}\n(3) ${q.option3}\n(4) ${q.option4}`;
      content += `${qText}\n\n`;
      content += `**NCERT Chapter:** ${q.chapter}\n`;
      content += `**Topic:** ${q.ncertTopic || q.practice || q.subtopic}\n`;
      content += `**Medium:** ${q.medium}\n`;
      content += `**Difficulty:** ${q.difficulty}\n`;
      content += `**Answer Key:** ${q.answerKey || q.Answer}\n\n`;
      content += `### Solution\n${q.explanation || q.Explanation}\n\n---\n\n`;
    });

    const blob = new Blob([content], { type: 'text/markdown' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    const baseName = processedData.fileName.replace(/\.(json|markdown|md)$/i, '');
    a.download = `${baseName}_solutions.md`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const getCleanJsonOutput = () => {
    const payload = getJsonPayload(jsonVariant) || formatCleanArray(processedData.questions);
    return JSON.stringify(payload, null, 2);
  };

  const copyJsonToClipboard = () => {
    navigator.clipboard.writeText(getCleanJsonOutput());
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  const updateQuestionAt = (idx: number, updated: QuestionData) => {
    const nextQuestions = [...processedData.questions];
    nextQuestions[idx] = updated;
    const nextPayload: ProcessedChapter = { ...processedData, questions: nextQuestions };
    setProcessedData(nextPayload);
    persistEdit(nextPayload);
  };

  const updateBilingualPairAt = (idx: number, lang: 'en' | 'gu', updated: QuestionData) => {
    if (!processedData.bilingualPairs) return;
    const nextPairs = [...processedData.bilingualPairs];
    nextPairs[idx] = { ...nextPairs[idx], [lang]: updated };
    const nextQuestions = [...processedData.questions];
    if (
      (processedData.direction === 'en-to-gu' && lang === 'gu') ||
      (processedData.direction === 'gu-to-en' && lang === 'en')
    ) {
      nextQuestions[idx] = updated;
    }
    const nextPayload: ProcessedChapter = {
      ...processedData,
      bilingualPairs: nextPairs,
      questions: nextQuestions,
    };
    setProcessedData(nextPayload);
    persistEdit(nextPayload);
  };

  return (
    <div className="space-y-5">
      {/* Output Header & Action Bar */}
      <div className="bg-white rounded-3xl border border-slate-200 p-5 shadow-sm flex flex-col xl:flex-row xl:items-center justify-between gap-4">
        <div>
          <h2 className="text-xl sm:text-2xl font-black text-slate-900">
            {processedData.chapterName}
          </h2>
          <div className="flex flex-wrap items-center gap-2 mt-2">
            <span className="inline-flex items-center gap-1 bg-emerald-50 text-emerald-700 px-3 py-1 rounded-full text-xs font-bold border border-emerald-200">
              <CheckCircle className="w-3.5 h-3.5" />
              {processedData.questions.length} Questions
            </span>
            {typeof processedData.cacheHits === 'number' && processedData.cacheHits > 0 && (
              <span className="inline-flex items-center gap-1 bg-amber-50 text-amber-800 px-3 py-1 rounded-full text-xs font-bold border border-amber-200">
                <Zap className="w-3.5 h-3.5" />
                {processedData.cacheHits} Cache Hits
              </span>
            )}
            <span className="inline-flex items-center gap-1 bg-blue-50 text-blue-700 px-3 py-1 rounded-full text-xs font-bold border border-blue-200">
              <Languages className="w-3.5 h-3.5" />
              {processedData.bilingualPairs
                ? 'Bilingual EN ⇄ GU'
                : processedData.questions[0]?.medium || 'English'}
            </span>
            {processedData.activeEngines && (
              <span className="inline-flex items-center gap-1 bg-slate-100 text-slate-700 px-3 py-1 rounded-full text-xs font-bold border border-slate-200">
                {processedData.activeEngines}
              </span>
            )}
            {savedToast && (
              <span className="inline-flex items-center gap-1 bg-emerald-600 text-white px-3 py-1 rounded-full text-xs font-bold shadow-xs">
                <Check className="w-3.5 h-3.5" />
                {savedToast}
              </span>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {canRunAi && (
            <>
              <button
                type="button"
                onClick={() => onTranslateLoaded('en-to-gu')}
                className="inline-flex items-center gap-1.5 bg-blue-600 hover:bg-blue-700 text-white px-3.5 py-2 rounded-xl text-xs font-bold shadow-sm"
              >
                <Languages className="w-3.5 h-3.5" />
                Translate → ગુજરાતી
              </button>
              <button
                type="button"
                onClick={() => onTranslateLoaded('gu-to-en')}
                className="inline-flex items-center gap-1.5 bg-indigo-600 hover:bg-indigo-700 text-white px-3.5 py-2 rounded-xl text-xs font-bold shadow-sm"
              >
                <Languages className="w-3.5 h-3.5" />
                Translate → English
              </button>
            </>
          )}
          {canExportData && (
            <>
              <button
                type="button"
                onClick={() => downloadJSON('gu')}
                title={hasGujarati ? 'Download Gujarati-only JSON' : 'Translate to Gujarati & Download JSON'}
                className="inline-flex items-center gap-1.5 bg-emerald-600 hover:bg-emerald-700 text-white px-3.5 py-2 rounded-xl text-xs font-bold shadow-sm"
              >
                <Download className="w-3.5 h-3.5" />
                Gujarati JSON
              </button>
              <button
                type="button"
                onClick={() => downloadJSON('en')}
                title={hasEnglish ? 'Download English-only JSON' : 'Translate to English & Download JSON'}
                className="inline-flex items-center gap-1.5 bg-sky-600 hover:bg-sky-700 text-white px-3.5 py-2 rounded-xl text-xs font-bold shadow-sm"
              >
                <Download className="w-3.5 h-3.5" />
                English JSON
              </button>
              <button
                type="button"
                onClick={() => downloadJSON('bilingual')}
                title={hasBilingual ? 'Download Bilingual EN + GU JSON' : 'Generate Bilingual pair & Download JSON'}
                className="inline-flex items-center gap-1.5 bg-teal-600 hover:bg-teal-700 text-white px-3.5 py-2 rounded-xl text-xs font-bold shadow-sm"
              >
                <Download className="w-3.5 h-3.5" />
                Bilingual JSON
              </button>
              <button
                type="button"
                onClick={downloadMarkdown}
                className="inline-flex items-center gap-1.5 bg-slate-900 hover:bg-slate-800 text-white px-3.5 py-2 rounded-xl text-xs font-bold shadow-sm"
              >
                <Download className="w-3.5 h-3.5" />
                MD
              </button>
            </>
          )}
          <button
            type="button"
            onClick={onStartNewUpload}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 text-xs font-bold"
          >
            <FilePlus2 className="w-3.5 h-3.5" />
            {uploadActionLabel}
          </button>
        </div>
      </div>

      {error && (
        <div className="flex items-center gap-2.5 bg-red-50 border border-red-200 text-red-700 p-4 rounded-2xl text-sm font-semibold">
          <AlertCircle className="w-5 h-5 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {/* View Mode Tabs */}
      <div className="flex items-center gap-2">
        <div className="bg-slate-200/80 p-1 rounded-xl inline-flex items-center">
          {processedData.bilingualPairs && processedData.bilingualPairs.length > 0 && (
            <button
              type="button"
              onClick={() => setActiveTab('bilingual')}
              className={`flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-bold transition-all ${
                activeTab === 'bilingual'
                  ? 'bg-white text-blue-700 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Columns className="w-3.5 h-3.5" />
              Side-by-Side (EN ⇄ GU)
            </button>
          )}
          <button
            type="button"
            onClick={() => setActiveTab('cards')}
            className={`flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-bold transition-all ${
              activeTab === 'cards'
                ? 'bg-white text-slate-900 shadow-sm'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Layers className="w-3.5 h-3.5" />
            Solution Cards
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('json')}
            className={`flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-bold transition-all whitespace-nowrap ${
              activeTab === 'json'
                ? 'bg-white text-emerald-700 shadow-sm'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Code className="w-3.5 h-3.5" />
            JSON Output
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('input')}
            className={`flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-bold transition-all whitespace-nowrap ${
              activeTab === 'input'
                ? 'bg-white text-indigo-700 shadow-sm'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <FileText className="w-3.5 h-3.5" />
            Input File
          </button>
        </div>
      </div>

      {/* Side-by-Side Bilingual View */}
      {activeTab === 'bilingual' && processedData.bilingualPairs && (
        <div className="space-y-6 mathjax-rendered">
          {processedData.bilingualPairs.map((pair, idx) => (
            <div key={idx} className="grid grid-cols-1 xl:grid-cols-2 gap-5">
              <QuestionCard
                question={pair.en}
                index={idx + 1}
                label="English"
                onUpdate={canEditMcq ? (updated) => updateBilingualPairAt(idx, 'en', updated) : undefined}
              />
              <QuestionCard
                question={pair.gu}
                index={idx + 1}
                label="ગુજરાતી"
                onUpdate={canEditMcq ? (updated) => updateBilingualPairAt(idx, 'gu', updated) : undefined}
              />
            </div>
          ))}
        </div>
      )}

      {/* Single Cards View */}
      {activeTab === 'cards' && (
        <div className="grid grid-cols-1 gap-6 mathjax-rendered">
          {processedData.questions.map((q, idx) => (
            <QuestionCard
              key={q.id || idx}
              question={q}
              index={idx + 1}
              onUpdate={canEditMcq ? (updated) => updateQuestionAt(idx, updated) : undefined}
            />
          ))}
        </div>
      )}

      {/* JSON View */}
      {activeTab === 'json' && (
        <div className="bg-white rounded-3xl border border-slate-200 overflow-hidden shadow-sm">
          <div className="bg-slate-900 p-4 px-6 flex flex-wrap items-center justify-between gap-4 text-white">
            <div className="flex flex-wrap items-center gap-3">
              <div className="flex items-center gap-2">
                <BookOpen className="w-5 h-5 text-emerald-400" />
                <span className="font-bold text-sm">
                  JSON Preview ({processedData.questions.length} MCQs)
                </span>
              </div>

              <div className="bg-slate-800 p-1 rounded-lg inline-flex items-center gap-1">
                {hasGujarati && (
                  <button
                    type="button"
                    onClick={() => setJsonVariant('gu')}
                    className={`px-2.5 py-1 rounded-md text-xs font-bold ${
                      jsonVariant === 'gu'
                        ? 'bg-emerald-600 text-white'
                        : 'text-slate-300 hover:text-white'
                    }`}
                  >
                    Gujarati JSON
                  </button>
                )}
                {hasEnglish && (
                  <button
                    type="button"
                    onClick={() => setJsonVariant('en')}
                    className={`px-2.5 py-1 rounded-md text-xs font-bold ${
                      jsonVariant === 'en'
                        ? 'bg-sky-600 text-white'
                        : 'text-slate-300 hover:text-white'
                    }`}
                  >
                    English JSON
                  </button>
                )}
                {hasBilingual && (
                  <button
                    type="button"
                    onClick={() => setJsonVariant('bilingual')}
                    className={`px-2.5 py-1 rounded-md text-xs font-bold ${
                      jsonVariant === 'bilingual'
                        ? 'bg-teal-600 text-white'
                        : 'text-slate-300 hover:text-white'
                    }`}
                  >
                    Bilingual JSON
                  </button>
                )}
              </div>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => downloadJSON(jsonVariant)}
                className="flex items-center gap-1.5 bg-emerald-600 hover:bg-emerald-500 text-white px-3.5 py-1.5 rounded-lg text-xs font-bold"
              >
                <Download className="w-3.5 h-3.5" />
                Download
              </button>
              <button
                type="button"
                onClick={copyJsonToClipboard}
                className="flex items-center gap-1.5 bg-slate-800 hover:bg-slate-700 text-slate-200 px-3.5 py-1.5 rounded-lg text-xs font-semibold border border-slate-700"
              >
                {copied ? (
                  <Check className="w-3.5 h-3.5 text-emerald-400" />
                ) : (
                  <Copy className="w-3.5 h-3.5" />
                )}
                {copied ? 'Copied!' : 'Copy JSON'}
              </button>
            </div>
          </div>
          <div className="p-6 bg-slate-950 max-h-[70vh] overflow-y-auto">
            <pre className="text-emerald-400 text-xs sm:text-sm font-mono whitespace-pre-wrap">
              {getCleanJsonOutput()}
            </pre>
          </div>
        </div>
      )}

      {/* Original Stored Input File View */}
      {activeTab === 'input' && (
        <div className="bg-white rounded-3xl border border-slate-200 overflow-hidden shadow-sm">
          <div className="bg-slate-900 p-4 px-6 flex flex-wrap items-center justify-between gap-4 text-white">
            <div className="flex items-center gap-2">
              <FileText className="w-5 h-5 text-blue-400" />
              <span className="font-bold text-sm">
                Stored Input File: {processedData.fileName}
              </span>
            </div>
            {processedData.sourceContent && (
              <button
                type="button"
                onClick={() => {
                  const isJson = processedData.fileName.toLowerCase().endsWith('.json');
                  const blob = new Blob([processedData.sourceContent || ''], {
                    type: isJson ? 'application/json' : 'text/markdown',
                  });
                  const url = URL.createObjectURL(blob);
                  const a = document.createElement('a');
                  a.href = url;
                  a.download = processedData.fileName;
                  document.body.appendChild(a);
                  a.click();
                  document.body.removeChild(a);
                  URL.revokeObjectURL(url);
                }}
                className="flex items-center gap-1.5 bg-blue-600 hover:bg-blue-500 text-white px-3.5 py-1.5 rounded-lg text-xs font-bold"
              >
                <Download className="w-3.5 h-3.5" />
                Download Input
              </button>
            )}
          </div>
          <div className="p-6 bg-slate-50 max-h-[70vh] overflow-y-auto">
            <pre className="text-slate-800 text-xs sm:text-sm font-mono whitespace-pre-wrap break-words">
              {processedData.sourceContent ||
                'No raw input file stored for this legacy batch (new uploads store the full input file automatically).'}
            </pre>
          </div>
        </div>
      )}
    </div>
  );
};
