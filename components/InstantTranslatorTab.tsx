import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  ArrowLeftRight,
  ArrowRight,
  BookMarked,
  Check,
  Copy,
  Download,
  ExternalLink,
  Eye,
  FileCode2,
  FileText,
  FolderOpen,
  Loader2,
  Plus,
  RefreshCw,
  Sparkles,
  Trash2,
  Upload,
  X,
  Zap,
} from 'lucide-react';
import type {
  CourseNode,
  McqBatchRecord,
  ProcessedChapter,
  SubjectName,
  TranslateResponse,
  TranslationDirection,
} from '../types';
import {
  deleteBatchApi,
  fetchBatches,
  fetchLibraryTree,
  translateDocumentApi,
  translateTextApi,
  upsertGlossaryApi,
  type DocumentTranslationResponse,
} from '../services/geminiService';

interface InstantTranslatorTabProps {
  onDataChanged: () => void;
  onOpenMcqBatch?: (batch: ProcessedChapter) => void;
  activeModel?: string;
  availableModels?: string[];
}

const SAMPLE_PROMPTS: Array<{
  label: string;
  direction: TranslationDirection | 'auto';
  subject: SubjectName;
  text: string;
}> = [
  {
    label: 'Word: Acceleration',
    direction: 'en-to-gu',
    subject: 'PHYSICS',
    text: 'Acceleration',
  },
  {
    label: 'Word: કણાભસૂત્ર (GU→EN)',
    direction: 'gu-to-en',
    subject: 'BIOLOGY',
    text: 'કણાભસૂત્ર',
  },
  {
    label: 'NCERT Assertion Option',
    direction: 'en-to-gu',
    subject: 'GENERAL',
    text: 'Both Assertion and Reason are correct and Reason is the correct explanation of the Assertion.',
  },
  {
    label: 'LaTeX + Physics Sentence',
    direction: 'en-to-gu',
    subject: 'PHYSICS',
    text: 'If a vector $\\vec{A}$ has magnitude $5$ units along the X-axis, find its resultant velocity and acceleration.',
  },
  {
    label: 'Chemistry Formula',
    direction: 'en-to-gu',
    subject: 'CHEMISTRY',
    text: 'Calculate the molarity of $\\ce{H2SO4}$ solution when temperature and pressure remain constant.',
  },
];

export const InstantTranslatorTab: React.FC<InstantTranslatorTabProps> = ({
  onDataChanged,
  onOpenMcqBatch,
  activeModel,
  availableModels,
}) => {
  const [sourceText, setSourceText] = useState('');
  const [uploadedFile, setUploadedFile] = useState<{
    name: string;
    type: 'md' | 'json';
  } | null>(null);
  const [dragActive, setDragActive] = useState(false);

  const [direction, setDirection] = useState<TranslationDirection | 'auto'>('en-to-gu');
  const [subject, setSubject] = useState<SubjectName>('GENERAL');
  const [model, setModel] = useState(
    activeModel && activeModel !== 'gemini-2.5-flash'
      ? activeModel
      : 'gemini-3.5-flash-lite'
  );

  useEffect(() => {
    if (activeModel && activeModel !== 'gemini-2.5-flash') {
      setModel(activeModel);
    }
  }, [activeModel]);

  const [result, setResult] = useState<TranslateResponse | null>(null);
  const [docResult, setDocResult] = useState<DocumentTranslationResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [showPreview, setShowPreview] = useState(true);
  const [savedTerms, setSavedTerms] = useState<Record<string, boolean>>({});

  // Course / Chapter context & Saved Input+Output Database Files (matches Courses UI)
  const [courses, setCourses] = useState<CourseNode[]>([]);
  const [selectedCourseId, setSelectedCourseId] = useState<number | null>(null);
  const [selectedSubjectId, setSelectedSubjectId] = useState<number | null>(null);
  const [selectedChapterId, setSelectedChapterId] = useState<number | null>(null);
  const [savedFiles, setSavedFiles] = useState<McqBatchRecord[]>([]);
  const [loadingSavedFiles, setLoadingSavedFiles] = useState(false);
  const [inspectInputBatch, setInspectInputBatch] = useState<McqBatchRecord | null>(null);

  const selectedCourse = courses.find((c) => c.id === selectedCourseId) || null;
  const selectedSubjectNode = selectedCourse?.subjects.find((s) => s.id === selectedSubjectId) || null;
  const selectedChapterNode = selectedSubjectNode?.chapters.find((ch) => ch.id === selectedChapterId) || null;

  const loadLibraryAndSavedFiles = async (courseFilterId?: number | null) => {
    setLoadingSavedFiles(true);
    try {
      const [treeRes, batchesRes] = await Promise.all([
        fetchLibraryTree(),
        fetchBatches(courseFilterId || undefined),
      ]);
      setCourses(treeRes.courses || []);
      setSavedFiles(batchesRes.items || []);
    } catch {
      // ignore initial background load failures
    } finally {
      setLoadingSavedFiles(false);
    }
  };

  useEffect(() => {
    loadLibraryAndSavedFiles(selectedCourseId);
  }, [selectedCourseId]);

  useEffect(() => {
    if ((result || docResult) && showPreview && window.MathJax) {
      setTimeout(() => {
        window.MathJax.typesetPromise?.();
      }, 40);
    }
  }, [result, docResult, showPreview]);

  const loadSelectedFile = async (fileObj: File) => {
    const lower = fileObj.name.toLowerCase();
    const isMd = lower.endsWith('.md') || lower.endsWith('.markdown');
    const isJson = lower.endsWith('.json');
    if (!isMd && !isJson) {
      setError('Please upload a Markdown (.md, .markdown) or JSON (.json) file.');
      return;
    }

    const content = await fileObj.text();
    setSourceText(content);
    setUploadedFile({ name: fileObj.name, type: isJson ? 'json' : 'md' });
    setResult(null);
    setDocResult(null);
    setError(null);
  };

  const handleFileInputChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    if (f) await loadSelectedFile(f);
    e.target.value = '';
  };

  const handleDrop = async (e: React.DragEvent) => {
    e.preventDefault();
    setDragActive(false);
    const f = e.dataTransfer.files?.[0];
    if (f) await loadSelectedFile(f);
  };

  const runTranslation = async (override?: {
    text?: string;
    direction?: TranslationDirection | 'auto';
    subject?: SubjectName;
    bypassCache?: boolean;
  }) => {
    const targetText = override?.text ?? sourceText;
    const targetDir = override?.direction ?? direction;
    const targetSub = override?.subject ?? subject;

    if (!targetText.trim()) {
      setError('Please enter text or upload a .md / .json file to translate.');
      return;
    }

    setLoading(true);
    setError(null);
    setSavedTerms({});

    try {
      // If a .md or .json file is loaded (and not overridden by quick-test chip), translate as document
      if (!override?.text && uploadedFile) {
        setResult(null);
        const res = await translateDocumentApi({
          content: targetText,
          fileName: uploadedFile.name,
          fileType: uploadedFile.type,
          direction: targetDir,
          subject: targetSub,
          model,
          bypassCache: override?.bypassCache,
          courseId: selectedCourse?.id ?? null,
          subjectId: selectedSubjectNode?.id ?? null,
          chapterId: selectedChapterNode?.id ?? null,
          courseName: selectedCourse?.name || '',
          subjectName: selectedSubjectNode?.name || targetSub,
          chapterName: selectedChapterNode?.name || '',
        });
        setDocResult(res);
        await loadLibraryAndSavedFiles(selectedCourseId);
        onDataChanged();
        return;
      }

      setDocResult(null);
      const res = await translateTextApi({
        text: targetText,
        direction: targetDir,
        subject: targetSub,
        model,
        bypassCache: override?.bypassCache,
      });
      setResult(res);
      onDataChanged();
    } catch (err: any) {
      setError(err?.message || 'Translation failed.');
    } finally {
      setLoading(false);
    }
  };

  const handleSwap = () => {
    const nextDir: TranslationDirection =
      direction === 'gu-to-en' ? 'en-to-gu' : 'gu-to-en';
    setDirection(nextDir);
    const currentOutput = docResult?.translatedContent || result?.translatedText;
    if (currentOutput) {
      setSourceText(currentOutput);
      setResult(null);
      setDocResult(null);
    }
  };

  const currentOutputText = docResult?.translatedContent || result?.translatedText || '';

  const handleCopy = () => {
    if (!currentOutputText) return;
    navigator.clipboard.writeText(currentOutputText);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  const handleDownloadTranslatedFile = () => {
    if (!docResult) return;
    const mime = docResult.fileType === 'json' ? 'application/json' : 'text/markdown';
    const suffix = docResult.direction === 'en-to-gu' ? '_gujarati' : '_english';
    const outName = docResult.fileName.replace(/\.(md|markdown|json)$/i, `${suffix}.$1`);
    const blob = new Blob([docResult.translatedContent], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = outName;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const handleSaveExtractedTerm = async (english: string, gujarati: string) => {
    try {
      await upsertGlossaryApi({
        english_term: english,
        gujarati_term: gujarati,
        subject,
        verified: true,
      });
      setSavedTerms((prev) => ({ ...prev, [`${english}::${gujarati}`]: true }));
      onDataChanged();
    } catch (err: any) {
      setError(err?.message || 'Failed to save word to glossary.');
    }
  };

  return (
    <div className="space-y-6">
      {/* Control Bar */}
      <div className="bg-white rounded-3xl border border-slate-200 p-5 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setDirection('en-to-gu')}
              className={`px-4 py-2 rounded-xl text-xs font-bold transition-all border ${
                direction === 'en-to-gu'
                  ? 'bg-blue-600 text-white border-blue-600 shadow-sm'
                  : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
              }`}
            >
              English → ગુજરાતી
            </button>
            <button
              type="button"
              onClick={handleSwap}
              className="p-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-100 text-slate-600 transition-colors"
              title="Swap direction and output text"
            >
              <ArrowLeftRight className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => setDirection('gu-to-en')}
              className={`px-4 py-2 rounded-xl text-xs font-bold transition-all border ${
                direction === 'gu-to-en'
                  ? 'bg-blue-600 text-white border-blue-600 shadow-sm'
                  : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
              }`}
            >
              ગુજરાતી → English
            </button>
            <button
              type="button"
              onClick={() => setDirection('auto')}
              className={`px-3 py-2 rounded-xl text-xs font-bold transition-all border ${
                direction === 'auto'
                  ? 'bg-indigo-600 text-white border-indigo-600 shadow-sm'
                  : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
              }`}
            >
              Auto Detect
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <select
              value={subject}
              onChange={(e) => setSubject(e.target.value as SubjectName)}
              className="px-3 py-2 rounded-xl border border-slate-200 bg-slate-50 text-xs font-bold text-slate-700 outline-none focus:ring-2 focus:ring-blue-500"
            >
              <option value="GENERAL">NCERT General</option>
              <option value="PHYSICS">Physics</option>
              <option value="CHEMISTRY">Chemistry</option>
              <option value="BIOLOGY">Biology</option>
              <option value="MATHEMATICS">Mathematics</option>
            </select>

            <select
              value={model}
              onChange={(e) => setModel(e.target.value)}
              className="px-3 py-2 rounded-xl border border-slate-200 bg-slate-50 text-xs font-bold text-slate-700 outline-none focus:ring-2 focus:ring-blue-500"
            >
              {(availableModels && availableModels.length > 0
                ? availableModels
                : [
                    'gemini-3.5-flash-lite',
                    'gemini-3.6-flash',
                    'gemini-3.5-flash',
                    'gemini-3.1-pro-preview',
                  ]
              ).map((m) => (
                <option key={m} value={m}>
                  {m}
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* Sample Chips */}
        <div className="mt-4 pt-3 border-t border-slate-100 flex flex-wrap items-center gap-2">
          <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400 mr-1">
            Quick Test:
          </span>
          {SAMPLE_PROMPTS.map((sample) => (
            <button
              key={sample.label}
              type="button"
              onClick={() => {
                setUploadedFile(null);
                setSourceText(sample.text);
                setDirection(sample.direction);
                setSubject(sample.subject);
                runTranslation({
                  text: sample.text,
                  direction: sample.direction,
                  subject: sample.subject,
                });
              }}
              className="text-xs font-semibold px-3 py-1 rounded-full bg-slate-100 hover:bg-blue-50 hover:text-blue-700 text-slate-600 border border-slate-200 transition-colors"
            >
              {sample.label}
            </button>
          ))}
        </div>
      </div>

      {/* Dual Pane Translator */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Source Panel with .md & .json Upload */}
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setDragActive(true);
          }}
          onDragLeave={() => setDragActive(false)}
          onDrop={handleDrop}
          className={`bg-white rounded-3xl border p-6 shadow-sm flex flex-col transition-all ${
            dragActive ? 'border-blue-500 ring-4 ring-blue-100' : 'border-slate-200'
          }`}
        >
          <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
            <span className="text-xs font-black uppercase tracking-wider text-slate-500">
              {direction === 'gu-to-en' ? 'Source: ગુજરાતી (Gujarati)' : 'Source: English / File'}
            </span>

            {/* Upload .md and .json file buttons */}
            <div className="flex flex-wrap items-center gap-2">
              <input
                type="file"
                id="translator-upload-md"
                className="hidden"
                accept=".md,.markdown"
                onChange={handleFileInputChange}
              />
              <label
                htmlFor="translator-upload-md"
                className="cursor-pointer inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-100 hover:bg-blue-50 hover:text-blue-700 text-slate-700 border border-slate-200 text-xs font-bold transition-colors"
              >
                <FileText className="w-3.5 h-3.5" />
                Upload .md
              </label>

              <input
                type="file"
                id="translator-upload-json"
                className="hidden"
                accept=".json"
                onChange={handleFileInputChange}
              />
              <label
                htmlFor="translator-upload-json"
                className="cursor-pointer inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-100 hover:bg-emerald-50 hover:text-emerald-700 text-slate-700 border border-slate-200 text-xs font-bold transition-colors"
              >
                <FileCode2 className="w-3.5 h-3.5" />
                Upload .json
              </label>
            </div>
          </div>

          {uploadedFile && (
            <div className="mb-3 flex items-center justify-between gap-2 bg-blue-50 border border-blue-200 text-blue-900 px-3.5 py-2 rounded-xl text-xs font-bold">
              <div className="flex items-center gap-2 truncate">
                <Upload className="w-3.5 h-3.5 text-blue-600 shrink-0" />
                <span className="truncate">
                  {uploadedFile.name} ({uploadedFile.type.toUpperCase()} File Mode)
                </span>
              </div>
              <button
                type="button"
                onClick={() => {
                  setUploadedFile(null);
                  setDocResult(null);
                }}
                className="p-1 rounded-lg hover:bg-blue-100 text-blue-700"
                title="Exit file mode"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          <textarea
            rows={9}
            value={sourceText}
            onChange={(e) => setSourceText(e.target.value)}
            onKeyDown={(e) => {
              if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
                runTranslation();
              }
            }}
            placeholder="Type/paste NCERT text, OR click 'Upload .md' / 'Upload .json', OR drag & drop a .md / .json file here... (Ctrl + Enter to translate)"
            className="w-full flex-1 rounded-2xl border border-slate-200 bg-slate-50/50 p-4 text-sm text-slate-900 font-mono focus:ring-2 focus:ring-blue-500 focus:bg-white outline-none resize-y"
          />

          <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
            <button
              type="button"
              onClick={() => {
                setSourceText('');
                setUploadedFile(null);
                setResult(null);
                setDocResult(null);
                setError(null);
              }}
              className="px-4 py-2.5 rounded-xl border border-slate-200 text-slate-600 text-xs font-bold hover:bg-slate-50"
            >
              Clear
            </button>

            <button
              type="button"
              disabled={loading}
              onClick={() => runTranslation()}
              className="inline-flex items-center gap-2 bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white px-6 py-2.5 rounded-xl text-sm font-bold shadow-sm transition-all"
            >
              {loading ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  Translating...
                </>
              ) : (
                <>
                  <Sparkles className="w-4 h-4" />
                  {uploadedFile
                    ? `Translate .${uploadedFile.type} File`
                    : 'Translate Now'}
                </>
              )}
            </button>
          </div>
        </div>

        {/* Output Panel */}
        <div className="bg-white rounded-3xl border border-slate-200 p-6 shadow-sm flex flex-col">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
            <div className="flex items-center gap-2">
              <span className="text-xs font-black uppercase tracking-wider text-slate-500">
                Output
              </span>
              {result && (
                <span
                  className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold border ${
                    result.cacheHit
                      ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                      : 'bg-blue-50 text-blue-700 border-blue-200'
                  }`}
                >
                  <Zap className="w-3 h-3" />
                  {result.provider === 'local-glossary'
                    ? `Local Word Bank (${result.elapsedMs} ms)`
                    : result.provider === 'local-memory'
                      ? `Local Cache (${result.elapsedMs} ms)`
                      : `Gemini API • Saved Locally (${result.elapsedMs} ms)`}
                </span>
              )}
              {docResult && (
                <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold border bg-emerald-50 text-emerald-700 border-emerald-200">
                  <Zap className="w-3 h-3" />
                  {docResult.cacheHits}/{docResult.totalBlocks} Cached
                </span>
              )}
            </div>

            {(result || docResult) && (
              <div className="flex flex-wrap items-center gap-2">
                {docResult && (
                  <button
                    type="button"
                    onClick={handleDownloadTranslatedFile}
                    className="inline-flex items-center gap-1 px-3 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold"
                  >
                    <Download className="w-3.5 h-3.5" />
                    Download .{docResult.fileType}
                  </button>
                )}
                {docResult?.mcqBatch && onOpenMcqBatch && (
                  <button
                    type="button"
                    onClick={() => onOpenMcqBatch(docResult.mcqBatch!)}
                    className="inline-flex items-center gap-1 px-3 py-1 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                    Open in MCQ Studio
                  </button>
                )}
                {result && (
                  <button
                    type="button"
                    onClick={() => setShowPreview(!showPreview)}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-200 text-xs font-bold text-slate-600 hover:bg-slate-50"
                  >
                    <Eye className="w-3.5 h-3.5" />
                    {showPreview ? 'Raw' : 'MathJax'}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => runTranslation({ bypassCache: true })}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-200 text-xs font-bold text-slate-600 hover:bg-slate-50"
                  title="Re-run with Gemini API and update local cache"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  Refresh API
                </button>
                <button
                  type="button"
                  onClick={handleCopy}
                  className="inline-flex items-center gap-1 px-3 py-1 rounded-lg bg-slate-900 text-white text-xs font-bold hover:bg-slate-800"
                >
                  {copied ? (
                    <Check className="w-3.5 h-3.5 text-emerald-400" />
                  ) : (
                    <Copy className="w-3.5 h-3.5" />
                  )}
                  {copied ? 'Copied' : 'Copy'}
                </button>
              </div>
            )}
          </div>

          <div className="flex-1 rounded-2xl border border-slate-200 bg-slate-50 p-4 min-h-[220px] max-h-[420px] overflow-y-auto mathjax-rendered">
            {!result && !docResult && !error && (
              <div className="h-full flex flex-col items-center justify-center text-center text-slate-400 py-10">
                <BookMarked className="w-8 h-8 mb-2 opacity-50" />
                <p className="text-sm font-medium max-w-sm">
                  Translate single NCERT words, paragraphs, or upload <code>.md</code> /{' '}
                  <code>.json</code> files. All API outputs are stored locally for instant reuse.
                </p>
              </div>
            )}

            {error && (
              <div className="flex items-start gap-2.5 bg-red-50 border border-red-200 text-red-700 p-4 rounded-xl text-sm font-semibold">
                <AlertCircle className="w-5 h-5 shrink-0 mt-0.5" />
                <span>{error}</span>
              </div>
            )}

            {docResult && (
              <pre className="text-slate-800 text-xs font-mono whitespace-pre-wrap break-words">
                {docResult.translatedContent}
              </pre>
            )}

            {result && showPreview && (
              <div
                className="text-slate-900 text-base leading-relaxed whitespace-pre-wrap"
                dangerouslySetInnerHTML={{ __html: result.translatedText }}
              />
            )}

            {result && !showPreview && (
              <pre className="text-slate-800 text-xs sm:text-sm font-mono whitespace-pre-wrap">
                {result.translatedText}
              </pre>
            )}
          </div>

          {/* Matched Glossary + Extracted Term Chips */}
          {result && (result.matchedGlossary.length > 0 || result.extractedTerms.length > 0) && (
            <div className="mt-4 space-y-3 pt-3 border-t border-slate-100">
              {result.matchedGlossary.length > 0 && (
                <div>
                  <div className="text-[11px] font-bold uppercase tracking-wider text-slate-400 mb-1.5">
                    Matched Local NCERT Glossary ({result.matchedGlossary.length})
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {result.matchedGlossary.map((t) => (
                      <span
                        key={t.id}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-emerald-50 text-emerald-800 border border-emerald-200 text-xs font-semibold"
                      >
                        <span>{t.english_term}</span>
                        <span className="text-emerald-400">⇄</span>
                        <span>{t.gujarati_term}</span>
                      </span>
                    ))}
                  </div>
                </div>
              )}

              {result.extractedTerms.length > 0 && (
                <div>
                  <div className="text-[11px] font-bold uppercase tracking-wider text-slate-400 mb-1.5">
                    Extracted Technical Terms (1-Click Store in Word Bank)
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {result.extractedTerms.map((pair, i) => {
                      const key = `${pair.english}::${pair.gujarati}`;
                      const isSaved = pair.alreadyInGlossary || savedTerms[key];
                      return (
                        <button
                          key={`${key}-${i}`}
                          type="button"
                          disabled={isSaved}
                          onClick={() => handleSaveExtractedTerm(pair.english, pair.gujarati)}
                          className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-lg text-xs font-semibold border transition-all ${
                            isSaved
                              ? 'bg-slate-100 text-slate-500 border-slate-200 cursor-default'
                              : 'bg-blue-50 hover:bg-blue-100 text-blue-800 border-blue-200'
                          }`}
                        >
                          {isSaved ? (
                            <Check className="w-3 h-3 text-emerald-600" />
                          ) : (
                            <Plus className="w-3 h-3" />
                          )}
                          <span>
                            {pair.english} ⇄ {pair.gujarati}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Course / Chapter Save Selector & Saved Files (Courses UI Style) */}
      <div className="bg-white rounded-3xl border border-slate-200 p-5 sm:p-6 shadow-sm space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-100">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-2xl bg-indigo-50 text-indigo-700 flex items-center justify-center">
              <FolderOpen className="w-4 h-4" />
            </div>
            <div>
              <h3 className="text-sm font-black text-slate-900">
                Course Context &amp; Saved Input / Output Files (Database)
              </h3>
              <p className="text-xs text-slate-500">
                Every translated .md / .json input and output file is stored in the database and can be linked to a Course &amp; Chapter.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <select
              value={selectedCourseId ?? ''}
              onChange={(e) => {
                const cid = e.target.value ? Number(e.target.value) : null;
                setSelectedCourseId(cid);
                setSelectedSubjectId(null);
                setSelectedChapterId(null);
              }}
              className="px-3 py-1.5 rounded-xl border border-slate-200 bg-slate-50 text-xs font-bold text-slate-700 outline-none focus:ring-2 focus:ring-indigo-500"
            >
              <option value="">All Courses / Standalone</option>
              {courses.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>

            {selectedCourse && (
              <select
                value={selectedSubjectId ?? ''}
                onChange={(e) => {
                  const sid = e.target.value ? Number(e.target.value) : null;
                  setSelectedSubjectId(sid);
                  setSelectedChapterId(null);
                  const found = selectedCourse.subjects.find((s) => s.id === sid);
                  if (found) {
                    const upper = found.name.toUpperCase();
                    if (['PHYSICS', 'CHEMISTRY', 'BIOLOGY', 'MATHEMATICS', 'GENERAL'].includes(upper)) {
                      setSubject(upper as SubjectName);
                    }
                  }
                }}
                className="px-3 py-1.5 rounded-xl border border-slate-200 bg-slate-50 text-xs font-bold text-slate-700 outline-none focus:ring-2 focus:ring-indigo-500"
              >
                <option value="">All Subjects</option>
                {selectedCourse.subjects.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            )}

            {selectedSubjectNode && (
              <select
                value={selectedChapterId ?? ''}
                onChange={(e) => setSelectedChapterId(e.target.value ? Number(e.target.value) : null)}
                className="px-3 py-1.5 rounded-xl border border-slate-200 bg-slate-50 text-xs font-bold text-slate-700 outline-none focus:ring-2 focus:ring-indigo-500"
              >
                <option value="">All Chapters</option>
                {selectedSubjectNode.chapters.map((ch) => (
                  <option key={ch.id} value={ch.id}>
                    {ch.name}
                  </option>
                ))}
              </select>
            )}

            <button
              type="button"
              onClick={() => loadLibraryAndSavedFiles(selectedCourseId)}
              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold"
              title="Refresh saved database files"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loadingSavedFiles ? 'animate-spin' : ''}`} />
              Refresh
            </button>
          </div>
        </div>

        {(() => {
          const visibleFiles = savedFiles.filter((b) => {
            if (selectedChapterId && b.chapter_id !== selectedChapterId) return false;
            if (selectedSubjectId && b.subject_id !== selectedSubjectId) return false;
            return true;
          });
          if (visibleFiles.length === 0) {
            return (
              <div className="rounded-2xl border border-dashed border-slate-200 bg-slate-50/70 p-6 text-center text-xs text-slate-400">
                No saved files stored for this selection yet. Upload a <code>.md</code> or <code>.json</code> file above and translate it to store both Input &amp; Output in the database.
              </div>
            );
          }

          return (
            <div className="space-y-2.5">
              <div className="text-[11px] font-black uppercase tracking-wider text-slate-400 flex items-center gap-1.5">
                <Zap className="w-3.5 h-3.5 text-emerald-600" />
                Saved Files &amp; Cache ({visibleFiles.length})
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {visibleFiles.map((b) => {
                  const hasDocOutput = Boolean(b.payload_json?.translatedContent);
                  const outText =
                    b.payload_json?.translatedContent ||
                    (b.payload_json?.questions?.length
                      ? JSON.stringify(b.payload_json.questions, null, 2)
                      : '');
                  const isJsonFile =
                    b.payload_json?.fileType === 'json' || b.file_name.toLowerCase().endsWith('.json');

                  return (
                    <div
                      key={b.id}
                      className="p-3.5 rounded-2xl bg-slate-50/60 border border-slate-200 hover:border-indigo-300 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 transition-all"
                    >
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="text-xs font-bold text-slate-900 truncate">
                            {b.file_name}
                          </span>
                          <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-indigo-50 text-indigo-700 border border-indigo-200">
                            {b.mode}
                          </span>
                          {b.course_name && (
                            <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-slate-100 text-slate-600">
                              {b.course_name}
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] text-slate-500 mt-0.5 truncate">
                          {b.chapter_name} &bull;{' '}
                          {hasDocOutput
                            ? `${b.total_count || b.payload_json?.totalBlocks || 1} blocks`
                            : `${b.total_questions} Qs`}{' '}
                          &bull; {b.cache_hits} cache hits
                          {b.created_by_name ? ` • by ${b.created_by_name}` : ''}
                        </div>
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => setInspectInputBatch(b)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-white border border-slate-200 hover:bg-slate-100 text-slate-700 text-[11px] font-bold"
                          title="View stored input file"
                        >
                          <Eye className="w-3 h-3" />
                          Input
                        </button>

                        <button
                          type="button"
                          onClick={() => {
                            if (hasDocOutput) {
                              setSourceText(b.source_content || '');
                              setUploadedFile({
                                name: b.file_name,
                                type: isJsonFile ? 'json' : 'md',
                              });
                              setDirection((b.direction as TranslationDirection) || 'en-to-gu');
                              setResult(null);
                              setDocResult({
                                batchId: b.id,
                                fileName: b.file_name,
                                fileType: isJsonFile ? 'json' : 'md',
                                isMcqJson: false,
                                direction: (b.direction as TranslationDirection) || 'en-to-gu',
                                translatedContent: b.payload_json?.translatedContent || '',
                                totalBlocks: b.payload_json?.totalBlocks || b.total_count || 1,
                                cacheHits: b.cache_hits || 0,
                                elapsedMs: b.payload_json?.elapsedMs,
                              });
                              setError(null);
                            } else if (onOpenMcqBatch && b.payload_json) {
                              onOpenMcqBatch(b.payload_json);
                            }
                          }}
                          className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-indigo-50 hover:bg-indigo-600 text-indigo-700 hover:text-white text-[11px] font-bold transition-colors"
                        >
                          Output
                          <ArrowRight className="w-3 h-3" />
                        </button>

                        {outText && (
                          <button
                            type="button"
                            onClick={() => {
                              const suffix = b.direction === 'en-to-gu' ? '_gujarati' : '_english';
                              const outName = b.file_name.replace(/\.(md|markdown|json)$/i, `${suffix}.$1`);
                              const blob = new Blob([outText], {
                                type: isJsonFile ? 'application/json' : 'text/markdown',
                              });
                              const url = URL.createObjectURL(blob);
                              const a = document.createElement('a');
                              a.href = url;
                              a.download = outName;
                              document.body.appendChild(a);
                              a.click();
                              document.body.removeChild(a);
                              URL.revokeObjectURL(url);
                            }}
                            className="p-1.5 rounded-xl bg-emerald-50 hover:bg-emerald-600 text-emerald-700 hover:text-white transition-colors"
                            title="Download stored output file"
                          >
                            <Download className="w-3.5 h-3.5" />
                          </button>
                        )}

                        <button
                          type="button"
                          onClick={async () => {
                            await deleteBatchApi(b.id);
                            await loadLibraryAndSavedFiles(selectedCourseId);
                            onDataChanged();
                          }}
                          className="p-1.5 rounded-xl text-slate-300 hover:bg-red-50 hover:text-red-600"
                          title="Delete stored entry"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          );
        })()}
      </div>

      {/* Stored Input File Preview Modal */}
      {inspectInputBatch && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl border border-slate-200 max-w-2xl w-full p-5 sm:p-6 shadow-2xl space-y-4">
            <div className="flex items-center justify-between gap-3">
              <div className="min-w-0">
                <h3 className="text-base font-black text-slate-900 truncate">
                  Stored Input File: {inspectInputBatch.file_name}
                </h3>
                <p className="text-xs text-slate-500">
                  {inspectInputBatch.chapter_name} &bull; {inspectInputBatch.mode}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setInspectInputBatch(null)}
                className="p-1.5 rounded-xl text-slate-400 hover:bg-slate-100"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <pre className="p-4 rounded-2xl bg-slate-50 border border-slate-200 text-xs font-mono whitespace-pre-wrap break-words max-h-[55vh] overflow-y-auto">
              {inspectInputBatch.source_content ||
                inspectInputBatch.payload_json?.sourceContent ||
                'No raw input file stored for this legacy entry.'}
            </pre>

            <div className="flex flex-wrap items-center justify-end gap-2">
              {(inspectInputBatch.source_content || inspectInputBatch.payload_json?.sourceContent) && (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      const raw =
                        inspectInputBatch.source_content ||
                        inspectInputBatch.payload_json?.sourceContent ||
                        '';
                      const isJson = inspectInputBatch.file_name.toLowerCase().endsWith('.json');
                      const blob = new Blob([raw], {
                        type: isJson ? 'application/json' : 'text/markdown',
                      });
                      const url = URL.createObjectURL(blob);
                      const a = document.createElement('a');
                      a.href = url;
                      a.download = inspectInputBatch.file_name;
                      document.body.appendChild(a);
                      a.click();
                      document.body.removeChild(a);
                      URL.revokeObjectURL(url);
                    }}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-blue-600 text-white text-xs font-bold"
                  >
                    <Download className="w-3.5 h-3.5" />
                    Download Input
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const raw =
                        inspectInputBatch.source_content ||
                        inspectInputBatch.payload_json?.sourceContent ||
                        '';
                      const isJson = inspectInputBatch.file_name.toLowerCase().endsWith('.json');
                      setUploadedFile({
                        name: inspectInputBatch.file_name,
                        type: isJson ? 'json' : 'md',
                      });
                      setSourceText(raw);
                      setInspectInputBatch(null);
                    }}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-slate-900 text-white text-xs font-bold"
                  >
                    Reload into Editor
                  </button>
                </>
              )}
              <button
                type="button"
                onClick={() => setInspectInputBatch(null)}
                className="px-4 py-2 rounded-xl border border-slate-200 text-xs font-bold text-slate-600"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
