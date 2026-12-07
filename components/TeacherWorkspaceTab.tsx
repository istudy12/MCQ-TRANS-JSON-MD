import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  Atom,
  BookOpen,
  CheckCircle,
  ChevronDown,
  Dna,
  Download,
  Eye,
  FileCode2,
  FileText,
  FlaskConical,
  FolderOpen,
  Loader2,
  Pause,
  Play,
  Plus,
  Sigma,
  Sparkles,
  Trash2,
  X,
  Zap,
} from 'lucide-react';
import {
  Difficulty,
  type BatchStatusResponse,
  type ChapterNode,
  type CourseNode,
  type McqBatchRecord,
  type ProcessedChapter,
  type QuestionData,
  type RolePermissions,
  type TranslationDirection,
} from '../types';
import {
  createChapterApi,
  createCourseApi,
  createSubjectApi,
  deleteBatchApi,
  deleteChapterApi,
  deleteCourseApi,
  deleteSubjectApi,
  fetchBatchStatusApi,
  fetchLibraryTree,
  pauseBatchApi,
  resumeBatchApi,
  startBatchJobApi,
  translateBatchApi,
  translateDocumentApi,
  type DocumentTranslationResponse,
} from '../services/geminiService';
import { McqOutputView } from './McqOutputView';

interface TeacherWorkspaceTabProps {
  processedData: ProcessedChapter | null;
  setProcessedData: React.Dispatch<React.SetStateAction<ProcessedChapter | null>>;
  onDataChanged: () => void;
  openOutputNonce?: number;
  activeModel?: string;
  availableModels?: string[];
  permissions?: RolePermissions;
}

const SAMPLE_TEACHER_MCQS: QuestionData[] = [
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
      'Here \\(\\alpha = 90^\\circ ,Q = 5,R = 2P\\)<br>\\(\\tan \\alpha = \\frac{{Q\\sin \\theta }}{{P + Q\\cos \\theta }}\\)<br>\\(\\Rightarrow P + 5\\cos \\theta = 0 \\Rightarrow \\cos \\theta = \\frac{{ - P}}{5}\\)<br>Since, \\({R^2} = {P^2} + {Q^2} + 2PQ\\cos \\theta \\)<br>\\(\\therefore 4{P^2} = {P^2} + 25 - {2P^2} \\Rightarrow 5{P^2} = 25 \\Rightarrow {P^2} = 5\\) units.',
    explanation_images: [],
    course: 'Class 11 NCERT',
    subjectname: 'PHYSICS',
    chapter: 'Motion in a Plane',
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
];

function getSubjectIcon(subjectName: string) {
  const upper = subjectName.toUpperCase();
  if (upper.includes('MATH')) return <Sigma className="w-4 h-4" />;
  if (upper.includes('PHYS')) return <Atom className="w-4 h-4" />;
  if (upper.includes('CHEM')) return <FlaskConical className="w-4 h-4" />;
  if (upper.includes('BIO')) return <Dna className="w-4 h-4" />;
  return <BookOpen className="w-4 h-4" />;
}

export const TeacherWorkspaceTab: React.FC<TeacherWorkspaceTabProps> = ({
  processedData,
  setProcessedData,
  onDataChanged,
  openOutputNonce = 0,
  activeModel,
  availableModels,
  permissions,
}) => {
  const canManageCourses = permissions ? permissions.canManageCourses : true;
  const canRunAi = permissions ? permissions.canRunAi : true;
  const canEditMcq = permissions ? permissions.canEditMcq : true;
  const canExportData = permissions ? permissions.canExportData : true;
  const [courses, setCourses] = useState<CourseNode[]>([]);
  const [view, setView] = useState<'courses' | 'inside-course' | 'chapter-output'>('courses');
  const [selectedCourseId, setSelectedCourseId] = useState<number | null>(null);
  const [selectedSubjectId, setSelectedSubjectId] = useState<number | null>(null);
  const [expandedChapterId, setExpandedChapterId] = useState<number | null>(null);

  // Create forms
  const [showCreateCourse, setShowCreateCourse] = useState(false);
  const [newCourseName, setNewCourseName] = useState('');
  const [newCourseTag, setNewCourseTag] = useState('NCERT');
  const [newCourseDesc, setNewCourseDesc] = useState('');

  const [showAddSubject, setShowAddSubject] = useState(false);
  const [newSubjectName, setNewSubjectName] = useState('');

  const [newChapterName, setNewChapterName] = useState('');
  const [newChapterDesc, setNewChapterDesc] = useState('');

  // Upload & processing inside expanded chapter
  const [composerOpen, setComposerOpen] = useState(false);
  const [inspectInputBatch, setInspectInputBatch] = useState<McqBatchRecord | null>(null);
  const [uploadedFile, setUploadedFile] = useState<{ name: string; type: 'md' | 'json' } | null>(
    null
  );
  const [pastedText, setPastedText] = useState('');
  const [dragActive, setDragActive] = useState(false);

  const savedPrefs = (() => {
    try {
      return JSON.parse(localStorage.getItem('sme_settings_prefs') || '{}');
    } catch {
      return {};
    }
  })();

  const [teacherAction, setTeacherAction] = useState<
    'solve-and-translate' | 'translate' | 'solve' | 'translate-md-doc'
  >('solve-and-translate');
  const [direction, setDirection] = useState<TranslationDirection>(
    savedPrefs.defaultDirection === 'gu-to-en' ? 'gu-to-en' : 'en-to-gu'
  );
  const initialModel =
    activeModel && activeModel !== 'gemini-2.5-flash'
      ? activeModel
      : savedPrefs.defaultModel && savedPrefs.defaultModel !== 'gemini-2.5-flash'
        ? savedPrefs.defaultModel
        : 'gemini-3.5-flash-lite';
  const [model, setModel] = useState(initialModel);

  useEffect(() => {
    if (activeModel && activeModel !== 'gemini-2.5-flash') {
      setModel(activeModel);
    }
  }, [activeModel]);

  const [mdDocResult, setMdDocResult] = useState<DocumentTranslationResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadingLabel, setLoadingLabel] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [liveJobStatus, setLiveJobStatus] = useState<BatchStatusResponse | null>(null);

  const pollBatchJob = async (batchId: number, openWhenDone = true) => {
    setLoading(true);
    setError(null);
    let keepPolling = true;

    while (keepPolling) {
      try {
        const st = await fetchBatchStatusApi(batchId);
        setLiveJobStatus(st);
        setLoadingLabel(
          `${st.processedCount}/${st.totalCount} MCQs • ${st.mcqsPerMin} MCQs/min • ${st.activeEngines || 'Hybrid Engine'}`
        );

        if (st.status === 'completed') {
          keepPolling = false;
          setLoading(false);
          setLoadingLabel('');
          await loadTree(false);
          onDataChanged();
          if (openWhenDone && st.payload) {
            setProcessedData(st.payload);
            setView('chapter-output');
          }
          break;
        }
        if (st.status === 'paused' || st.status === 'interrupted' || st.status === 'error') {
          keepPolling = false;
          setLoading(false);
          setLoadingLabel('');
          if ((st.status === 'interrupted' || st.status === 'error') && st.errorMsg) {
            setError(st.errorMsg);
          }
          await loadTree(false);
          onDataChanged();
          break;
        }
      } catch (pollErr: any) {
        keepPolling = false;
        setLoading(false);
        setLoadingLabel('');
        setError(pollErr?.message || 'Lost connection while polling background batch.');
        break;
      }
      await new Promise((r) => setTimeout(r, 900));
    }
  };

  const handlePauseLiveJob = async () => {
    if (!liveJobStatus?.batchId) return;
    await pauseBatchApi(liveJobStatus.batchId);
  };

  const handleResumeBatch = async (batch: McqBatchRecord) => {
    setExpandedChapterId(batch.chapter_id || expandedChapterId);
    setError(null);
    try {
      await resumeBatchApi(batch.id);
      await pollBatchJob(batch.id, true);
    } catch (err: any) {
      setError(err?.message || 'Failed to resume batch.');
    }
  };

  const loadTree = async (restoreSelection = true) => {
    try {
      const res = await fetchLibraryTree();
      const list = res.courses || [];
      setCourses(list);

      if (!restoreSelection || list.length === 0) return;

      const savedRaw = localStorage.getItem('sme_teacher_nav_state');
      if (savedRaw && !selectedCourseId) {
        try {
          const saved = JSON.parse(savedRaw);
          const foundCourse = list.find((c) => c.id === saved.courseId);
          if (foundCourse) {
            setSelectedCourseId(foundCourse.id);
            const foundSubj =
              foundCourse.subjects.find((s) => s.id === saved.subjectId) ||
              foundCourse.subjects[0] ||
              null;
            setSelectedSubjectId(foundSubj ? foundSubj.id : null);
            setExpandedChapterId(saved.chapterId ?? null);
            if (saved.view === 'inside-course') {
              setView('inside-course');
            }
          }
        } catch {
          // ignore bad localStorage
        }
      }
    } catch {
      // ignore transient boot error
    }
  };

  useEffect(() => {
    loadTree(true);
  }, []);

  // Sync Course/Subject/Chapter selection and open Output Flow when loaded externally (e.g. from Database Page)
  useEffect(() => {
    if (!processedData) return;
    if (processedData.courseId) setSelectedCourseId(processedData.courseId);
    if (processedData.subjectId) setSelectedSubjectId(processedData.subjectId);
    if (processedData.chapterId) setExpandedChapterId(processedData.chapterId);
    if (openOutputNonce > 0 || view === 'courses') {
      setView('chapter-output');
    }
  }, [processedData, openOutputNonce]);

  useEffect(() => {
    localStorage.setItem(
      'sme_teacher_nav_state',
      JSON.stringify({
        view: view === 'chapter-output' ? 'inside-course' : view,
        courseId: selectedCourseId,
        subjectId: selectedSubjectId,
        chapterId: expandedChapterId,
      })
    );
  }, [view, selectedCourseId, selectedSubjectId, expandedChapterId]);

  const selectedCourse = courses.find((c) => c.id === selectedCourseId) || null;
  const selectedSubject =
    selectedCourse?.subjects.find((s) => s.id === selectedSubjectId) || null;
  const activeChapter =
    selectedSubject?.chapters.find((ch) => ch.id === expandedChapterId) || null;

  const openCourseBox = (course: CourseNode) => {
    setSelectedCourseId(course.id);
    const firstSubject = course.subjects[0] || null;
    setSelectedSubjectId(firstSubject ? firstSubject.id : null);
    const firstChapter = firstSubject?.chapters[0] || null;
    setExpandedChapterId(firstChapter ? firstChapter.id : null);
    setView('inside-course');
    setError(null);
  };

  const handleSelectSubject = (subjectId: number) => {
    setSelectedSubjectId(subjectId);
    const subj = selectedCourse?.subjects.find((s) => s.id === subjectId);
    setExpandedChapterId(subj?.chapters[0]?.id ?? null);
    setError(null);
  };

  const handleToggleChapterBox = (chapterId: number) => {
    setExpandedChapterId((prev) => (prev === chapterId ? null : chapterId));
    setError(null);
    setUploadedFile(null);
    setPastedText('');
    setComposerOpen(false);
  };

  const handleCreateCourse = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newCourseName.trim()) return;
    const res = await createCourseApi(
      newCourseName.trim(),
      newCourseDesc.trim(),
      newCourseTag.trim() || 'NCERT'
    );
    setNewCourseName('');
    setNewCourseDesc('');
    setShowCreateCourse(false);
    await loadTree(false);
    setSelectedCourseId(res.course.id);
    setSelectedSubjectId(null);
    setExpandedChapterId(null);
    setView('inside-course');
  };

  const handleCreateSubject = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedCourse || !newSubjectName.trim()) return;
    const res = await createSubjectApi(selectedCourse.id, newSubjectName.trim());
    setNewSubjectName('');
    setShowAddSubject(false);
    await loadTree(false);
    setSelectedSubjectId(res.subject.id);
    setExpandedChapterId(null);
  };

  const handleCreateChapter = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedSubject || !newChapterName.trim()) return;
    const nextNum = `Ch ${String(selectedSubject.chapters.length + 1).padStart(2, '0')}`;
    const res = await createChapterApi(
      selectedSubject.id,
      newChapterName.trim(),
      nextNum,
      newChapterDesc.trim()
    );
    setNewChapterName('');
    setNewChapterDesc('');
    await loadTree(false);
    setExpandedChapterId(res.chapter.id);
  };

  const handleDeleteCourse = async (id: number) => {
    await deleteCourseApi(id);
    if (selectedCourseId === id) {
      setSelectedCourseId(null);
      setView('courses');
    }
    await loadTree(false);
  };

  const handleDeleteSubject = async (id: number) => {
    await deleteSubjectApi(id);
    if (selectedSubjectId === id) {
      setSelectedSubjectId(null);
    }
    await loadTree(false);
  };

  const handleDeleteChapter = async (id: number) => {
    await deleteChapterApi(id);
    if (expandedChapterId === id) {
      setExpandedChapterId(null);
    }
    await loadTree(false);
  };

  const parseJsonQuestions = (raw: string): { chapterName: string; questions: any[] } | null => {
    const trimmed = raw.trim();
    if (!trimmed.startsWith('[') && !trimmed.startsWith('{')) return null;
    try {
      const parsed = JSON.parse(trimmed);
      if (Array.isArray(parsed)) {
        return {
          chapterName: activeChapter?.name || parsed[0]?.chapter || 'Chapter',
          questions: parsed,
        };
      }
      if (parsed && Array.isArray(parsed.questions)) {
        return {
          chapterName: activeChapter?.name || parsed.chapterName || 'Chapter',
          questions: parsed.questions,
        };
      }
    } catch {
      return null;
    }
    return null;
  };

  const handleFileLoad = async (fileObj: File) => {
    const lower = fileObj.name.toLowerCase();
    const isMd = lower.endsWith('.md') || lower.endsWith('.markdown');
    const isJson = lower.endsWith('.json');
    if (!isMd && !isJson) {
      setError('Please upload a .md / .markdown or .json file.');
      return;
    }
    const content = await fileObj.text();
    setUploadedFile({ name: fileObj.name, type: isJson ? 'json' : 'md' });
    setPastedText(content);
    setComposerOpen(true);
    setError(null);
    setMdDocResult(null);

    if (isJson) {
      const parsed = parseJsonQuestions(content);
      if (
        parsed &&
        parsed.questions.length > 0 &&
        parsed.questions.every((q) => q.Explanation || q.explanation)
      ) {
        setTeacherAction('translate');
      }
    }
  };

  const runChapterWorkflow = async (chapter: ChapterNode) => {
    const content = pastedText.trim();
    if (!content) {
      setError('Please upload a .md or .json file (or paste questions) first.');
      return;
    }

    setLoading(true);
    setError(null);
    setMdDocResult(null);

    const fileName =
      uploadedFile?.name || `${chapter.name.replace(/\s+/g, '_')}.json`;

    try {
      if (teacherAction === 'translate-md-doc') {
        setLoadingLabel('Translating Markdown file & saving input + output to database...');
        const docRes = await translateDocumentApi({
          content,
          fileName: uploadedFile?.name || 'chapter_notes.md',
          fileType: 'md',
          direction,
          subject: selectedSubject?.name || 'GENERAL',
          model,
          courseId: selectedCourse?.id ?? null,
          subjectId: selectedSubject?.id ?? null,
          chapterId: chapter.id,
          courseName: selectedCourse?.name || '',
          subjectName: selectedSubject?.name || '',
          chapterName: chapter.name,
        });
        setMdDocResult(docRes);
        setView('chapter-output');
        await loadTree(false);
        onDataChanged();
        return;
      }

      if (teacherAction === 'translate') {
        const parsedJson = parseJsonQuestions(content);
        if (!parsedJson || parsedJson.questions.length === 0) {
          throw new Error(
            'Translate JSON mode needs an MCQ JSON file. For raw Markdown MCQs, pick "Solve MCQs + Translate".'
          );
        }
        setLoadingLabel(`Queueing ${parsedJson.questions.length} MCQs on 3-Tier Hybrid Engine...`);
        const queued = await startBatchJobApi({
          sourceContent: content,
          fileName,
          chapterName: chapter.name || parsedJson.chapterName,
          courseId: selectedCourse?.id ?? null,
          subjectId: selectedSubject?.id ?? null,
          chapterId: chapter.id,
          courseName: selectedCourse?.name || '',
          subjectName: selectedSubject?.name || '',
          mode: 'translate',
          direction,
        });
        await loadTree(false);
        await pollBatchJob(queued.batchId, true);
        return;
      }

      setLoadingLabel(
        teacherAction === 'solve-and-translate'
          ? 'Queueing Solve + Bilingual EN ⇄ GU on Hybrid Engine...'
          : 'Queueing MCQ Solver on Hybrid Engine...'
      );
      const queued = await startBatchJobApi({
        sourceContent: content,
        fileName,
        chapterName: chapter.name,
        courseId: selectedCourse?.id ?? null,
        subjectId: selectedSubject?.id ?? null,
        chapterId: chapter.id,
        courseName: selectedCourse?.name || '',
        subjectName: selectedSubject?.name || '',
        mode: teacherAction === 'solve-and-translate' ? 'solve-and-translate' : 'solve',
        direction,
      });
      await loadTree(false);
      await pollBatchJob(queued.batchId, true);
    } catch (err: any) {
      setError(err?.message || 'Processing failed.');
      setLoading(false);
      setLoadingLabel('');
    }
  };

  const handleTranslateLoadedOutput = async (dir: TranslationDirection) => {
    if (!processedData || processedData.questions.length === 0) return;
    setLoading(true);
    setLoadingLabel(
      dir === 'en-to-gu'
        ? 'Translating chapter MCQs → ગુજરાતી & saving cache...'
        : 'Translating chapter MCQs → English & saving cache...'
    );
    setError(null);
    try {
      const res = await translateBatchApi({
        questions: processedData.questions,
        chapterName: activeChapter?.name || processedData.chapterName,
        fileName: processedData.fileName,
        direction: dir,
        model,
        courseId: selectedCourse?.id ?? processedData.courseId ?? null,
        subjectId: selectedSubject?.id ?? processedData.subjectId ?? null,
        chapterId: activeChapter?.id ?? processedData.chapterId ?? null,
        courseName: selectedCourse?.name || processedData.courseName || '',
        subjectName: selectedSubject?.name || processedData.subjectName || '',
      });
      setProcessedData(res);
      await loadTree(false);
      onDataChanged();
    } catch (err: any) {
      setError(err?.message || 'Translation failed.');
    } finally {
      setLoading(false);
      setLoadingLabel('');
    }
  };

  const resolvedDocView: DocumentTranslationResponse | null =
    mdDocResult ||
    (processedData?.mode === 'translate-doc' && processedData?.translatedContent
      ? {
          batchId: processedData.batchId,
          fileName: processedData.fileName,
          fileType: processedData.fileType || (processedData.fileName.toLowerCase().endsWith('.json') ? 'json' : 'md'),
          isMcqJson: false,
          direction: processedData.direction || 'en-to-gu',
          translatedContent: processedData.translatedContent,
          totalBlocks: processedData.totalBlocks || 1,
          cacheHits: processedData.cacheHits || 0,
          elapsedMs: processedData.elapsedMs,
        }
      : null);

  const downloadTranslatedMd = () => {
    if (!resolvedDocView) return;
    const isJson = resolvedDocView.fileType === 'json';
    const blob = new Blob([resolvedDocView.translatedContent], {
      type: isJson ? 'application/json' : 'text/markdown',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = resolvedDocView.fileName.replace(/\.(md|markdown|json)$/i, '_translated.$1');
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  if (loading) {
    const total = liveJobStatus?.totalCount || 0;
    const processed = liveJobStatus?.processedCount || 0;
    const pct = total > 0 ? Math.min(100, Math.round((processed / total) * 100)) : 0;

    return (
      <div className="bg-white rounded-3xl border border-slate-200 p-8 sm:p-12 max-w-xl mx-auto flex flex-col items-center justify-center text-center shadow-sm space-y-4">
        <Loader2 className="w-12 h-12 text-indigo-600 animate-spin" />
        <div className="space-y-1">
          <h3 className="text-lg sm:text-xl font-black text-slate-900">
            {loadingLabel || 'Processing & Saving Cache...'}
          </h3>
          <p className="text-xs text-slate-500">
            SQLite WAL checkpoints save automatically every 5 MCQs for crash-proof resume.
          </p>
        </div>

        {liveJobStatus && total > 0 && (
          <div className="w-full space-y-2.5 pt-2">
            <div className="w-full h-3 rounded-full bg-slate-100 overflow-hidden border border-slate-200">
              <div
                className="h-full bg-indigo-600 transition-all duration-300"
                style={{ width: `${pct}%` }}
              />
            </div>
            <div className="flex flex-wrap items-center justify-center gap-2 text-[11px] font-bold">
              <span className="px-2.5 py-1 rounded-full bg-slate-100 text-slate-700">
                {processed} / {total} ({pct}%)
              </span>
              <span className="px-2.5 py-1 rounded-full bg-indigo-50 text-indigo-700">
                {liveJobStatus.mcqsPerMin} MCQs/min
              </span>
              <span className="px-2.5 py-1 rounded-full bg-amber-50 text-amber-800">
                Cache: {liveJobStatus.cacheHits}
              </span>
              <span className="px-2.5 py-1 rounded-full bg-blue-50 text-blue-700">
                Gemini: {liveJobStatus.geminiHits}
              </span>
              <span className="px-2.5 py-1 rounded-full bg-emerald-50 text-emerald-700">
                Ollama: {liveJobStatus.ollamaHits}
              </span>
            </div>
            <div>
              <button
                type="button"
                onClick={handlePauseLiveJob}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-200 text-xs font-bold"
              >
                <Pause className="w-3.5 h-3.5" />
                Pause Batch (Safe Checkpoint)
              </button>
            </div>
          </div>
        )}
      </div>
    );
  }

  // ============================================================================
  // LEVEL 1: COURSE BOXES GRID (Matches Screenshot #2)
  // ============================================================================
  if (view === 'courses') {
    return (
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="text-2xl font-black text-slate-900">My Courses &amp; Question Banks</h2>
            <p className="text-sm text-slate-500">
              Click any Course Box to open its Subjects &amp; Chapters, upload <code>.md</code> / <code>.json</code>, and save cached EN ⇄ GU outputs.
            </p>
          </div>
          {canManageCourses && (
          <button
            type="button"
            onClick={() => setShowCreateCourse(!showCreateCourse)}
            className="inline-flex items-center gap-2 bg-indigo-600 hover:bg-indigo-700 text-white px-5 py-2.5 rounded-2xl text-xs font-bold shadow-sm"
          >
            <Plus className="w-4 h-4" />
            Create Course Box
          </button>
          )}
        </div>

        {showCreateCourse && (
          <form
            onSubmit={handleCreateCourse}
            className="bg-white rounded-3xl border border-indigo-200 p-6 shadow-sm space-y-4"
          >
            <h3 className="text-sm font-black text-slate-900">New Course Box</h3>
            <div className="grid grid-cols-1 md:grid-cols-12 gap-3">
              <div className="md:col-span-5">
                <label className="block text-[11px] font-bold uppercase text-slate-500 mb-1">
                  Course Name
                </label>
                <input
                  type="text"
                  value={newCourseName}
                  onChange={(e) => setNewCourseName(e.target.value)}
                  placeholder="e.g. JEE Main & Advanced 2027 (PCM)"
                  className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-indigo-500"
                />
              </div>
              <div className="md:col-span-2">
                <label className="block text-[11px] font-bold uppercase text-slate-500 mb-1">
                  Badge Tag
                </label>
                <input
                  type="text"
                  value={newCourseTag}
                  onChange={(e) => setNewCourseTag(e.target.value)}
                  placeholder="NCERT / JEE"
                  className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-indigo-500"
                />
              </div>
              <div className="md:col-span-5">
                <label className="block text-[11px] font-bold uppercase text-slate-500 mb-1">
                  Short Description
                </label>
                <input
                  type="text"
                  value={newCourseDesc}
                  onChange={(e) => setNewCourseDesc(e.target.value)}
                  placeholder="e.g. Standard 11-12 Gujarati & English NCERT chapters..."
                  className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-indigo-500"
                />
              </div>
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowCreateCourse(false)}
                className="px-4 py-2 rounded-xl border border-slate-200 text-xs font-bold text-slate-600"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-5 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold"
              >
                Create &amp; Open
              </button>
            </div>
          </form>
        )}

        {/* Course Cards Stack */}
        <div className="space-y-4">
          {courses.map((course) => {
            const totalChapters = course.subjects.reduce((acc, s) => acc + s.chapters.length, 0);
            const cachedChapters = course.subjects.reduce(
              (acc, s) => acc + s.chapters.filter((ch) => ch.batches.length > 0).length,
              0
            );
            const totalQuestions = course.subjects.reduce(
              (acc, s) => acc + s.chapters.reduce((cAcc, ch) => cAcc + ch.totalQuestions, 0),
              0
            );
            const progressPct =
              totalChapters > 0 ? Math.round((cachedChapters / totalChapters) * 100) : 0;

            return (
              <div
                key={course.id}
                onClick={() => openCourseBox(course)}
                className="group bg-white rounded-3xl border border-slate-200 hover:border-indigo-400 shadow-sm hover:shadow-lg transition-all cursor-pointer overflow-hidden flex flex-col sm:flex-row"
              >
                {/* Left Dark Navy Sidebar Block */}
                <div className="bg-[#0f172a] text-white sm:w-52 p-5 sm:p-6 flex flex-row sm:flex-col items-center sm:items-start justify-between gap-4 shrink-0">
                  <span className="px-2.5 py-1 rounded-lg bg-slate-800 text-slate-200 text-[10px] font-black uppercase tracking-wider">
                    {course.tag || 'NCERT'}
                  </span>
                  <div>
                    <div className="text-3xl font-black leading-none">{totalChapters}</div>
                    <div className="text-xs text-slate-400 font-semibold mt-1">Chapters</div>
                  </div>
                </div>

                {/* Right Content Panel */}
                <div className="flex-1 p-5 sm:p-6 flex flex-col justify-between gap-4">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <h3 className="text-lg sm:text-xl font-black text-indigo-700 group-hover:text-indigo-800">
                        {course.name}
                      </h3>
                      <p className="text-xs sm:text-sm text-slate-500 mt-1 line-clamp-2">
                        {course.description ||
                          'Click to manage subjects, chapters, upload .md / .json files, and view cached bilingual outputs.'}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        handleDeleteCourse(course.id);
                      }}
                      className="p-2 rounded-xl text-slate-300 hover:bg-red-50 hover:text-red-600 transition-colors"
                      title="Delete course"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>

                  {/* Subject Pills */}
                  <div className="flex flex-wrap items-center gap-2">
                    {course.subjects.map((subj) => (
                      <span
                        key={subj.id}
                        className="px-3 py-1 rounded-lg bg-slate-100 text-slate-700 text-xs font-bold"
                      >
                        {subj.name}
                      </span>
                    ))}
                    {totalQuestions > 0 && (
                      <span className="inline-flex items-center gap-1 px-3 py-1 rounded-lg bg-indigo-50 text-indigo-700 text-xs font-black">
                        <Zap className="w-3 h-3" />
                        {totalQuestions} Qs Cached
                      </span>
                    )}
                  </div>

                  {/* Bottom Progress + Open Button */}
                  <div className="pt-3 border-t border-slate-100 flex flex-wrap items-center justify-between gap-4">
                    <div className="flex items-center gap-3 flex-1 min-w-[180px]">
                      <div className="w-36 sm:w-48 h-2 rounded-full bg-slate-100 overflow-hidden">
                        <div
                          className="h-full rounded-full bg-indigo-600 transition-all"
                          style={{ width: `${progressPct}%` }}
                        />
                      </div>
                      <span className="text-xs font-bold text-slate-500">
                        {cachedChapters}/{totalChapters} Cached
                      </span>
                    </div>

                    <span className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-indigo-50 group-hover:bg-indigo-600 text-indigo-700 group-hover:text-white text-xs font-bold transition-all">
                      Open Workspace
                      <ArrowRight className="w-3.5 h-3.5" />
                    </span>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    );
  }

  // ============================================================================
  // LEVEL 3: CHAPTER OUTPUT VIEW (Same Clean Output Flow)
  // ============================================================================
  if (view === 'chapter-output') {
    return (
      <div className="space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <button
            type="button"
            onClick={() => {
              setMdDocResult(null);
              setView(selectedCourse ? 'inside-course' : 'courses');
            }}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-full bg-white border border-slate-200 hover:bg-slate-50 text-xs font-bold text-slate-700 shadow-sm"
          >
            <ArrowLeft className="w-4 h-4" />
            {selectedCourse
              ? `Back to ${selectedCourse.name} › ${selectedSubject?.name || 'Chapters'}`
              : 'Back to Courses'}
          </button>

          {activeChapter && (
            <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 text-xs font-bold">
              <CheckCircle className="w-3.5 h-3.5" />
              Saved in Cache: {activeChapter.name}
            </span>
          )}
        </div>

        {resolvedDocView ? (
          <div className="bg-white rounded-3xl border border-slate-200 p-6 shadow-sm space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-lg font-black text-slate-900">
                  Translated File: {resolvedDocView.fileName}
                </h3>
                <p className="text-xs text-emerald-700 font-bold">
                  {resolvedDocView.cacheHits}/{resolvedDocView.totalBlocks} blocks served from local cache
                </p>
              </div>
              <button
                type="button"
                onClick={downloadTranslatedMd}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold"
              >
                <Download className="w-3.5 h-3.5" />
                Download .{resolvedDocView.fileType}
              </button>
            </div>
            <pre className="p-4 rounded-2xl bg-slate-50 border border-slate-200 text-xs sm:text-sm font-mono whitespace-pre-wrap max-h-[65vh] overflow-y-auto">
              {resolvedDocView.translatedContent}
            </pre>
          </div>
        ) : processedData ? (
          <McqOutputView
            processedData={processedData}
            setProcessedData={setProcessedData}
            onTranslateLoaded={handleTranslateLoadedOutput}
            onStartNewUpload={() => setView('inside-course')}
            error={error}
            uploadActionLabel="Back to Chapter Boxes"
            canRunAi={canRunAi}
            canEditMcq={canEditMcq}
            canExportData={canExportData}
          />
        ) : null}
      </div>
    );
  }

  // ============================================================================
  // LEVEL 2: INSIDE COURSE BOX — SUBJECT TABS + NUMBERED CHAPTER BOXES (Screenshot #1)
  // ============================================================================
  return (
    <div className="space-y-6">
      {/* Top Course Header (Screenshot #1 style) */}
      <div className="bg-white rounded-3xl border border-slate-200 p-5 sm:p-6 shadow-sm space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3.5">
            <button
              type="button"
              onClick={() => setView('courses')}
              className="w-10 h-10 rounded-full bg-indigo-50 hover:bg-indigo-100 text-indigo-700 flex items-center justify-center transition-colors shrink-0"
              title="Back to All Courses"
            >
              <ArrowLeft className="w-5 h-5" />
            </button>
            <div>
              <div className="flex items-center gap-2">
                <span className="px-2.5 py-0.5 rounded-full bg-indigo-50 text-indigo-700 text-[10px] font-black uppercase tracking-wider">
                  {selectedCourse?.tag || 'NCERT'}
                </span>
              </div>
              <h2 className="text-xl sm:text-2xl font-black text-slate-900 mt-1">
                {selectedCourse?.name}
              </h2>
              {selectedCourse?.description && (
                <p className="text-xs text-slate-400 font-medium">{selectedCourse.description}</p>
              )}
            </div>
          </div>

          <div className="flex items-center gap-2 bg-slate-100 p-1 rounded-full">
            <span className="px-4 py-1.5 rounded-full bg-white text-indigo-700 shadow-xs text-xs font-bold">
              Chapters &amp; Cache
            </span>
            {processedData && (
              <button
                type="button"
                onClick={() => setView('chapter-output')}
                className="px-4 py-1.5 rounded-full text-slate-600 hover:text-slate-900 text-xs font-bold"
              >
                Last Output ({processedData.questions.length} Qs)
              </button>
            )}
          </div>
        </div>

        {/* Horizontal Subject Tabs with active underline */}
        <div className="flex flex-wrap items-center gap-6 border-b border-slate-200 pt-1">
          {selectedCourse?.subjects.map((subj) => {
            const active = subj.id === selectedSubjectId;
            return (
              <div key={subj.id} className="group relative flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => handleSelectSubject(subj.id)}
                  className={`inline-flex items-center gap-2 pb-3 text-sm font-bold border-b-2 transition-all ${
                    active
                      ? 'border-emerald-600 text-slate-900'
                      : 'border-transparent text-slate-500 hover:text-slate-800'
                  }`}
                >
                  <span className={active ? 'text-emerald-600' : 'text-slate-400'}>
                    {getSubjectIcon(subj.name)}
                  </span>
                  <span>{subj.name}</span>
                  <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-slate-100 text-slate-500">
                    {subj.chapters.length}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => handleDeleteSubject(subj.id)}
                  className="mb-3 p-1 rounded text-slate-300 hover:text-red-500 opacity-0 group-hover:opacity-100 transition-opacity"
                  title="Delete subject"
                >
                  <Trash2 className="w-3 h-3" />
                </button>
              </div>
            );
          })}

          {showAddSubject ? (
            <form onSubmit={handleCreateSubject} className="flex items-center gap-1.5 pb-2">
              <input
                type="text"
                autoFocus
                value={newSubjectName}
                onChange={(e) => setNewSubjectName(e.target.value)}
                placeholder="Subject (e.g. Science)"
                className="rounded-lg border border-slate-300 px-2.5 py-1 text-xs outline-none focus:ring-2 focus:ring-indigo-500"
              />
              <button
                type="submit"
                className="px-2.5 py-1 rounded-lg bg-emerald-600 text-white text-xs font-bold"
              >
                Add
              </button>
              <button
                type="button"
                onClick={() => setShowAddSubject(false)}
                className="px-2 py-1 text-xs text-slate-500"
              >
                Cancel
              </button>
            </form>
          ) : canManageCourses ? (
            <button
              type="button"
              onClick={() => setShowAddSubject(true)}
              className="inline-flex items-center gap-1 pb-3 text-xs font-bold text-indigo-600 hover:text-indigo-800"
            >
              <Plus className="w-3.5 h-3.5" />
              Add Subject
            </button>
          ) : null}
        </div>
      </div>

      {/* Add Chapter Quick Bar */}
      {selectedSubject && canManageCourses && (
        <form
          onSubmit={handleCreateChapter}
          className="bg-white rounded-2xl border border-slate-200 p-4 shadow-xs flex flex-wrap items-center gap-3"
        >
          <span className="text-xs font-black text-slate-500 uppercase tracking-wider flex items-center gap-1.5">
            <FolderOpen className="w-4 h-4 text-indigo-600" />
            New Chapter Box
          </span>
          <input
            type="text"
            value={newChapterName}
            onChange={(e) => setNewChapterName(e.target.value)}
            placeholder="Chapter Title (English or ગુજરાતી, e.g. એકમ અને માપન)..."
            className="flex-1 min-w-[220px] rounded-xl border border-slate-200 px-3.5 py-2 text-xs sm:text-sm outline-none focus:ring-2 focus:ring-indigo-500"
          />
          <input
            type="text"
            value={newChapterDesc}
            onChange={(e) => setNewChapterDesc(e.target.value)}
            placeholder="Subtitle / topics (optional)"
            className="flex-1 min-w-[180px] rounded-xl border border-slate-200 px-3.5 py-2 text-xs sm:text-sm outline-none focus:ring-2 focus:ring-indigo-500"
          />
          <button
            type="submit"
            className="inline-flex items-center gap-1.5 bg-indigo-600 hover:bg-indigo-700 text-white px-4 py-2 rounded-xl text-xs font-bold shadow-xs"
          >
            <Plus className="w-4 h-4" />
            Add Chapter
          </button>
        </form>
      )}

      {/* Numbered Chapter Accordion Boxes (Screenshot #1) */}
      <div className="space-y-3">
        {selectedSubject?.chapters.map((chapter, idx) => {
          const isOpen = chapter.id === expandedChapterId;
          return (
            <div
              key={chapter.id}
              className={`bg-white rounded-2xl border transition-all overflow-hidden ${
                isOpen
                  ? 'border-indigo-300 shadow-md'
                  : 'border-slate-200 hover:border-slate-300 shadow-xs'
              }`}
            >
              {/* Chapter Box Header Row */}
              <div
                onClick={() => handleToggleChapterBox(chapter.id)}
                className="p-4 sm:p-5 flex items-center justify-between gap-4 cursor-pointer select-none"
              >
                <div className="flex items-center gap-4 min-w-0">
                  <span className="w-9 h-9 rounded-xl bg-indigo-50 text-indigo-600 font-black text-sm flex items-center justify-center shrink-0">
                    {idx + 1}
                  </span>
                  <div className="min-w-0">
                    <div className="text-sm sm:text-base font-bold text-slate-900 truncate">
                      {chapter.name}
                    </div>
                    {chapter.description && (
                      <div className="text-xs text-slate-400 mt-0.5 truncate">
                        {chapter.description}
                      </div>
                    )}
                  </div>
                </div>

                <div className="flex items-center gap-2.5 shrink-0">
                  {chapter.batches.length > 0 ? (
                    <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 text-[11px] font-bold">
                      <Zap className="w-3 h-3" />
                      {chapter.totalQuestions} Qs Cached
                    </span>
                  ) : (
                    <span className="hidden sm:inline-block px-2.5 py-1 rounded-full bg-slate-100 text-slate-500 text-[11px] font-semibold">
                      Click to Upload
                    </span>
                  )}

                  {canManageCourses && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      handleDeleteChapter(chapter.id);
                    }}
                    className="p-1.5 rounded-lg text-slate-300 hover:bg-red-50 hover:text-red-600"
                    title="Delete chapter"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                  )}

                  <ChevronDown
                    className={`w-4 h-4 text-slate-400 transition-transform duration-200 ${
                      isOpen ? 'rotate-180 text-indigo-600' : ''
                    }`}
                  />
                </div>
              </div>

              {/* Expanded Inside-Chapter Box: Saved Cache + Minimalist Upload Trigger */}
              {isOpen && (
                <div className="border-t border-slate-100 bg-slate-50/70 p-4 sm:p-5 space-y-4">
                  {/* Saved Cache Items inside this Chapter Box (Input + Output) */}
                  {chapter.batches.length > 0 && (
                    <div className="space-y-2.5">
                      <div className="text-[11px] font-black uppercase tracking-wider text-slate-400 flex items-center gap-1.5">
                        <Zap className="w-3.5 h-3.5 text-emerald-600" />
                        Saved Files &amp; Cache ({chapter.batches.length})
                      </div>
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                        {chapter.batches.map((b) => {
                          const canResume =
                            b.status === 'interrupted' ||
                            b.status === 'paused' ||
                            b.status === 'error';
                          const isRunning =
                            b.status === 'running' || b.status === 'queued';
                          const totalCnt = b.total_count || b.total_questions || 0;
                          const doneCnt = b.processed_count || b.total_questions || 0;

                          return (
                            <div
                              key={b.id}
                              className="p-3.5 rounded-2xl bg-white border border-slate-200 hover:border-indigo-300 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 transition-all shadow-xs"
                            >
                              <div className="min-w-0">
                                <div className="flex flex-wrap items-center gap-2">
                                  <span className="text-xs font-bold text-slate-900 truncate">
                                    {b.file_name}
                                  </span>
                                  {canResume && (
                                    <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-100 text-amber-800 border border-amber-200">
                                      {b.status === 'interrupted' ? 'Interrupted' : 'Paused'} ({doneCnt}/{totalCnt})
                                    </span>
                                  )}
                                  {isRunning && (
                                    <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-blue-100 text-blue-800 border border-blue-200">
                                      Running ({doneCnt}/{totalCnt})
                                    </span>
                                  )}
                                </div>
                                <div className="text-[11px] text-slate-500 mt-0.5">
                                  {b.mode === 'translate-doc'
                                    ? `${b.total_count || b.payload_json?.totalBlocks || 1} blocks • translate-doc • ${b.cache_hits} cache hits`
                                    : `${b.total_questions} Qs • ${b.mode} • ${b.cache_hits} cache hits`}
                                  {(b.gemini_hits || 0) > 0 ? ` • ${b.gemini_hits} Gemini` : ''}
                                  {(b.ollama_hits || 0) > 0 ? ` • ${b.ollama_hits} Ollama` : ''}
                                  {b.created_by_name ? ` • by ${b.created_by_name}` : ''}
                                </div>
                              </div>
                              <div className="flex items-center gap-1.5 shrink-0">
                                {canResume && canRunAi && (
                                  <button
                                    type="button"
                                    onClick={() => handleResumeBatch(b)}
                                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-amber-500 hover:bg-amber-600 text-white text-[11px] font-bold"
                                  >
                                    <Play className="w-3 h-3" />
                                    Resume Batch
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={() => setInspectInputBatch(b)}
                                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-[11px] font-bold"
                                  title="View stored input file"
                                >
                                  <Eye className="w-3 h-3" />
                                  Input
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    if (b.mode === 'translate-doc' || b.payload_json?.translatedContent) {
                                      setMdDocResult({
                                        batchId: b.id,
                                        fileName: b.file_name,
                                        fileType: b.payload_json?.fileType || (b.file_name.toLowerCase().endsWith('.json') ? 'json' : 'md'),
                                        isMcqJson: false,
                                        direction: (b.direction as TranslationDirection) || 'en-to-gu',
                                        translatedContent: b.payload_json?.translatedContent || '',
                                        totalBlocks: b.payload_json?.totalBlocks || b.total_count || 1,
                                        cacheHits: b.cache_hits || 0,
                                        elapsedMs: b.payload_json?.elapsedMs,
                                      });
                                    } else {
                                      setProcessedData(b.payload_json);
                                      setMdDocResult(null);
                                    }
                                    setView('chapter-output');
                                  }}
                                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-indigo-50 hover:bg-indigo-600 text-indigo-700 hover:text-white text-[11px] font-bold transition-colors"
                                >
                                  Output
                                  <ArrowRight className="w-3 h-3" />
                                </button>
                                {canManageCourses && (
                                <button
                                  type="button"
                                  onClick={async () => {
                                    await deleteBatchApi(b.id);
                                    await loadTree(false);
                                    onDataChanged();
                                  }}
                                  className="p-1.5 rounded-xl text-slate-300 hover:bg-red-50 hover:text-red-600"
                                  title="Delete saved item"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                                )}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {/* Minimalist Upload Trigger -> Expands after loading .md / .json / Paste */}
                  {canRunAi && (
                  <div
                    onDragOver={(e) => {
                      e.preventDefault();
                      setDragActive(true);
                    }}
                    onDragLeave={() => setDragActive(false)}
                    onDrop={async (e) => {
                      e.preventDefault();
                      setDragActive(false);
                      const f = e.dataTransfer.files?.[0];
                      if (f) await handleFileLoad(f);
                    }}
                    className={`bg-white rounded-2xl border p-4 sm:p-5 space-y-4 transition-all ${
                      dragActive ? 'border-indigo-500 ring-4 ring-indigo-100' : 'border-slate-200'
                    }`}
                  >
                    <input
                      type="file"
                      id={`chapter-md-${chapter.id}`}
                      className="hidden"
                      accept=".md,.markdown"
                      onChange={async (e) => {
                        const f = e.target.files?.[0];
                        if (f) await handleFileLoad(f);
                        e.target.value = '';
                      }}
                    />
                    <input
                      type="file"
                      id={`chapter-json-${chapter.id}`}
                      className="hidden"
                      accept=".json"
                      onChange={async (e) => {
                        const f = e.target.files?.[0];
                        if (f) await handleFileLoad(f);
                        e.target.value = '';
                      }}
                    />

                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div>
                        <h4 className="text-xs sm:text-sm font-black text-slate-900">
                          Add File in &ldquo;{chapter.name}&rdquo;
                        </h4>
                        <p className="text-[11px] text-slate-500">
                          Choose <code>.md</code> or <code>.json</code> (or drop here) to load inside this box.
                        </p>
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        <label
                          htmlFor={`chapter-md-${chapter.id}`}
                          className="cursor-pointer inline-flex items-center gap-1.5 bg-blue-600 hover:bg-blue-700 text-white px-3.5 py-2 rounded-xl text-xs font-bold"
                        >
                          <FileText className="w-3.5 h-3.5" />
                          Upload .md
                        </label>

                        <label
                          htmlFor={`chapter-json-${chapter.id}`}
                          className="cursor-pointer inline-flex items-center gap-1.5 bg-emerald-600 hover:bg-emerald-700 text-white px-3.5 py-2 rounded-xl text-xs font-bold"
                        >
                          <FileCode2 className="w-3.5 h-3.5" />
                          Upload .json
                        </label>

                        {!composerOpen && (
                          <>
                            <button
                              type="button"
                              onClick={() => {
                                setUploadedFile(null);
                                setPastedText('');
                                setComposerOpen(true);
                              }}
                              className="px-3 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold"
                            >
                              Paste Text
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setPastedText(JSON.stringify(SAMPLE_TEACHER_MCQS, null, 2));
                                setUploadedFile({ name: 'sample_physics.json', type: 'json' });
                                setTeacherAction('translate');
                                setComposerOpen(true);
                              }}
                              className="px-3 py-2 rounded-xl border border-slate-200 hover:bg-slate-50 text-slate-600 text-xs font-bold"
                            >
                              Sample
                            </button>
                          </>
                        )}
                      </div>
                    </div>

                    {/* Revealed ONLY AFTER loading .md / .json / Paste Text / Sample */}
                    {composerOpen && (
                      <div className="pt-3 border-t border-slate-100 space-y-3">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          {uploadedFile ? (
                            <span className="inline-flex items-center gap-2 bg-blue-50 text-blue-800 border border-blue-200 px-3 py-1 rounded-xl text-xs font-bold">
                              <CheckCircle className="w-3.5 h-3.5 text-blue-600" />
                              Loaded: {uploadedFile.name}
                            </span>
                          ) : (
                            <span className="text-xs font-bold text-slate-500">
                              Paste MCQs / Markdown / JSON below:
                            </span>
                          )}
                          <button
                            type="button"
                            onClick={() => {
                              setComposerOpen(false);
                              setUploadedFile(null);
                              setPastedText('');
                              setError(null);
                            }}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-bold text-slate-500 hover:bg-slate-100"
                          >
                            <X className="w-3.5 h-3.5" />
                            Close
                          </button>
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                          <select
                            value={teacherAction}
                            onChange={(e) => setTeacherAction(e.target.value as any)}
                            className="rounded-xl border border-slate-200 px-3 py-2 text-xs font-bold bg-slate-50"
                          >
                            <option value="solve-and-translate">Solve MCQs + Translate (EN ⇄ GU)</option>
                            <option value="translate">Translate Solved JSON (EN ⇄ GU)</option>
                            <option value="solve">Solve MCQs Only</option>
                            <option value="translate-md-doc">Translate .md Notes File Only</option>
                          </select>

                          <select
                            value={direction}
                            onChange={(e) => setDirection(e.target.value as TranslationDirection)}
                            className="rounded-xl border border-slate-200 px-3 py-2 text-xs font-bold bg-slate-50"
                          >
                            <option value="en-to-gu">English → ગુજરાતી</option>
                            <option value="gu-to-en">ગુજરાતી → English</option>
                          </select>

                          <select
                            value={model}
                            onChange={(e) => setModel(e.target.value)}
                            className="rounded-xl border border-slate-200 px-3 py-2 text-xs font-bold bg-slate-50"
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

                        <textarea
                          rows={5}
                          value={pastedText}
                          onChange={(e) => setPastedText(e.target.value)}
                          placeholder="File contents appear here — edit or paste MCQs / Markdown / JSON..."
                          className="w-full rounded-xl border border-slate-200 bg-slate-50/70 p-3 text-xs font-mono text-slate-800 focus:ring-2 focus:ring-indigo-500 focus:bg-white outline-none"
                        />

                        {error && (
                          <div className="flex items-center gap-2 bg-red-50 border border-red-200 text-red-700 p-3 rounded-xl text-xs font-semibold">
                            <AlertCircle className="w-4 h-4 shrink-0" />
                            <span>{error}</span>
                          </div>
                        )}

                        <div className="flex justify-end">
                          <button
                            type="button"
                            onClick={() => runChapterWorkflow(chapter)}
                            className="inline-flex items-center gap-2 bg-slate-900 hover:bg-slate-800 text-white px-5 py-2.5 rounded-xl text-xs font-bold shadow-sm"
                          >
                            <Sparkles className="w-4 h-4 text-indigo-400" />
                            Translate / Solve &amp; Save
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                  )}
                </div>
              )}
            </div>
          );
        })}

        {selectedSubject && selectedSubject.chapters.length === 0 && (
          <div className="bg-white rounded-2xl border border-dashed border-slate-300 p-10 text-center text-sm text-slate-400">
            No chapter boxes in <strong>{selectedSubject.name}</strong> yet — add your first chapter above!
          </div>
        )}

        {!selectedSubject && (
          <div className="bg-white rounded-2xl border border-dashed border-slate-300 p-10 text-center text-sm text-slate-400">
            Click <strong>+ Add Subject</strong> above to create a subject inside{' '}
            <strong>{selectedCourse?.name}</strong>.
          </div>
        )}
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
                  {inspectInputBatch.chapter_name} &bull; {inspectInputBatch.total_questions} Qs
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
                      setPastedText(raw);
                      setComposerOpen(true);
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
