import React, { useEffect, useState } from 'react';
import {
  Check,
  Database,
  Download,
  Edit3,
  ExternalLink,
  FolderOpen,
  History,
  Save,
  Search,
  Trash2,
  X,
  Zap,
} from 'lucide-react';
import type {
  CourseNode,
  McqBatchRecord,
  McqSolutionRecord,
  ProcessedChapter,
  QuestionData,
  StoreStats,
  TranslationMemoryItem,
} from '../types';
import {
  deleteBatchApi,
  deleteMcqSolutionApi,
  deleteMemoryApi,
  exportDatabaseApi,
  fetchBatches,
  fetchLibraryTree,
  fetchMcqSolutions,
  fetchMemory,
  updateMemoryApi,
} from '../services/geminiService';

interface StorageDashboardTabProps {
  stats: StoreStats | null;
  onLoadBatchInStudio: (batch: ProcessedChapter) => void;
  onDataChanged: () => void;
}

export const StorageDashboardTab: React.FC<StorageDashboardTabProps> = ({
  stats,
  onLoadBatchInStudio,
  onDataChanged,
}) => {
  const [subTab, setSubTab] = useState<'batches' | 'mcqs' | 'memory'>('batches');
  const [courses, setCourses] = useState<CourseNode[]>([]);
  const [courseFilter, setCourseFilter] = useState<number | 'ALL'>('ALL');
  const [search, setSearch] = useState('');
  const [subjectFilter, setSubjectFilter] = useState('ALL');
  const [mediumFilter, setMediumFilter] = useState('ALL');

  const [mcqs, setMcqs] = useState<McqSolutionRecord[]>([]);
  const [memory, setMemory] = useState<TranslationMemoryItem[]>([]);
  const [batches, setBatches] = useState<McqBatchRecord[]>([]);
  const [editingMemId, setEditingMemId] = useState<number | null>(null);
  const [editingMemText, setEditingMemText] = useState('');

  useEffect(() => {
    fetchLibraryTree()
      .then((res) => setCourses(res.courses || []))
      .catch(() => {});
  }, []);

  const loadAll = async () => {
    try {
      const cId = courseFilter === 'ALL' ? undefined : courseFilter;
      if (subTab === 'mcqs') {
        const res = await fetchMcqSolutions({
          search,
          subject: subjectFilter,
          medium: mediumFilter,
          courseId: cId,
        });
        setMcqs(res.items);
      } else if (subTab === 'memory') {
        const res = await fetchMemory({ search, subject: subjectFilter });
        setMemory(res.items);
      } else {
        const res = await fetchBatches(cId);
        let filtered = res.items;
        if (subjectFilter !== 'ALL') {
          filtered = filtered.filter(
            (b) => b.subject.toUpperCase() === subjectFilter.toUpperCase()
          );
        }
        if (search.trim()) {
          const q = search.trim().toLowerCase();
          filtered = filtered.filter(
            (b) =>
              b.chapter_name.toLowerCase().includes(q) ||
              b.file_name.toLowerCase().includes(q) ||
              (b.course_name || '').toLowerCase().includes(q)
          );
        }
        setBatches(filtered);
      }
    } catch {
      // ignore transient load error
    }
  };

  useEffect(() => {
    const timer = setTimeout(loadAll, 150);
    return () => clearTimeout(timer);
  }, [subTab, search, subjectFilter, mediumFilter, courseFilter]);

  const handleSaveMemoryEdit = async (id: number) => {
    await updateMemoryApi(id, editingMemText);
    setEditingMemId(null);
    await loadAll();
    onDataChanged();
  };

  const handleDeleteMemory = async (id: number) => {
    await deleteMemoryApi(id);
    await loadAll();
    onDataChanged();
  };

  const handleDeleteMcq = async (id: number) => {
    await deleteMcqSolutionApi(id);
    await loadAll();
    onDataChanged();
  };

  const handleDeleteBatch = async (id: number) => {
    await deleteBatchApi(id);
    await loadAll();
    onDataChanged();
  };

  const openSingleMcqInStudio = (item: McqSolutionRecord) => {
    const primary = item.gu_json || item.en_json;
    if (!primary) return;
    const payload: ProcessedChapter = {
      fileName: `${(item.chapter || 'saved_mcq').replace(/\s+/g, '_')}.json`,
      chapterName: item.chapter || 'Saved MCQ Solution',
      courseName: item.course_name || undefined,
      subjectName: item.subject || undefined,
      courseId: item.course_id ?? undefined,
      subjectId: item.subject_id ?? undefined,
      chapterId: item.chapter_id ?? undefined,
      questions: [primary],
      bilingualPairs:
        item.en_json && item.gu_json
          ? [{ en: item.en_json, gu: item.gu_json, cacheHit: true }]
          : undefined,
      cacheHits: 1,
    };
    onLoadBatchInStudio(payload);
  };

  const formatQuestionsClean = (items: QuestionData[]) =>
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
      course: q.course || '',
      subjectname: q.subjectname || '',
      chapter: q.chapter || '',
      practice: q.practice || q.ncertTopic || '',
      subtopic: q.subtopic || q.ncertTopic || '',
      medium: q.medium || 'English',
      difficulty: q.difficulty || 'Medium',
      category: q.category || 'Numerical',
      question_type: q.question_type || 'MCQs',
      marks: q.marks || '4',
    }));

  const downloadBatchVariant = (
    batch: McqBatchRecord,
    variant: 'gu' | 'en' | 'bilingual'
  ) => {
    const p = batch.payload_json;
    let out: any = null;
    if (variant === 'bilingual' && p.bilingualPairs?.length) {
      out = p.bilingualPairs.map((pair) => ({
        en: formatQuestionsClean([pair.en])[0],
        gu: formatQuestionsClean([pair.gu])[0],
      }));
    } else if (variant === 'gu') {
      out = p.bilingualPairs?.length
        ? formatQuestionsClean(p.bilingualPairs.map((pair) => pair.gu))
        : formatQuestionsClean(p.questions);
    } else {
      out = p.bilingualPairs?.length
        ? formatQuestionsClean(p.bilingualPairs.map((pair) => pair.en))
        : formatQuestionsClean(p.questions);
    }

    const blob = new Blob([JSON.stringify(out, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    const base = batch.file_name.replace(/\.(md|markdown|json)$/i, '');
    a.download = `${base}_${variant}.json`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const handleFullDbBackup = async () => {
    const snapshot = await exportDatabaseApi();
    const blob = new Blob([JSON.stringify(snapshot, null, 2)], {
      type: 'application/json',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `sme_ncert_database_backup_${new Date().toISOString().slice(0, 10)}.json`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-6">
      {/* Metrics Cards + Full Backup */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-sm">
          <div className="text-[11px] font-black uppercase tracking-wider text-slate-400">
            Stored Word Bank
          </div>
          <div className="text-3xl font-black text-slate-900 mt-1">
            {stats?.glossaryCount ?? 0}
          </div>
          <div className="text-xs text-emerald-600 font-semibold mt-1">
            {stats?.verifiedGlossaryCount ?? 0} SME Verified
          </div>
        </div>

        <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-sm">
          <div className="text-[11px] font-black uppercase tracking-wider text-slate-400">
            Stored API Translations
          </div>
          <div className="text-3xl font-black text-blue-600 mt-1">
            {stats?.memoryCount ?? 0}
          </div>
          <div className="text-xs text-slate-500 font-semibold mt-1">
            Instant local reuse
          </div>
        </div>

        <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-sm">
          <div className="text-[11px] font-black uppercase tracking-wider text-slate-400">
            Saved MCQ Solutions
          </div>
          <div className="text-3xl font-black text-indigo-600 mt-1">
            {stats?.mcqSolutionsCount ?? 0}
          </div>
          <div className="text-xs text-slate-500 font-semibold mt-1">
            {stats?.mcqBatchesCount ?? 0} Chapter Batches
          </div>
        </div>

        <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-sm flex flex-col justify-between">
          <div>
            <div className="text-[11px] font-black uppercase tracking-wider text-slate-400">
              API Calls Saved (Hits)
            </div>
            <div className="text-3xl font-black text-emerald-600 mt-1 flex items-center gap-2">
              <Zap className="w-6 h-6" />
              {stats?.totalCacheHits ?? 0}
            </div>
          </div>
          <button
            type="button"
            onClick={handleFullDbBackup}
            className="mt-2 inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-[11px] font-bold"
          >
            <Download className="w-3 h-3" />
            Backup Full DB (.json)
          </button>
        </div>
      </div>

      {/* Sub-navigation + Linked Filters */}
      <div className="bg-white rounded-3xl border border-slate-200 p-5 shadow-sm space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="bg-slate-100 p-1 rounded-xl inline-flex flex-wrap items-center gap-1">
            <button
              type="button"
              onClick={() => setSubTab('batches')}
              className={`inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-bold transition-all ${
                subTab === 'batches' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
              }`}
            >
              <FolderOpen className="w-3.5 h-3.5" />
              Chapter Batches ({batches.length})
            </button>
            <button
              type="button"
              onClick={() => setSubTab('mcqs')}
              className={`inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-bold transition-all ${
                subTab === 'mcqs' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
              }`}
            >
              <Database className="w-3.5 h-3.5" />
              Saved MCQ Solutions
            </button>
            <button
              type="button"
              onClick={() => setSubTab('memory')}
              className={`inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-bold transition-all ${
                subTab === 'memory' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
              }`}
            >
              <History className="w-3.5 h-3.5" />
              Stored API Outputs
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2 flex-1 max-w-2xl justify-end">
            <div className="relative flex-1 min-w-[180px]">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search course, chapter, question, or output..."
                className="w-full pl-9 pr-3 py-2 rounded-xl border border-slate-200 text-xs font-semibold outline-none focus:ring-2 focus:ring-blue-500"
              />
            </div>

            {subTab !== 'memory' && (
              <select
                value={courseFilter}
                onChange={(e) =>
                  setCourseFilter(e.target.value === 'ALL' ? 'ALL' : Number(e.target.value))
                }
                className="px-3 py-2 rounded-xl border border-slate-200 text-xs font-bold bg-slate-50"
              >
                <option value="ALL">All Courses</option>
                {courses.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            )}

            <select
              value={subjectFilter}
              onChange={(e) => setSubjectFilter(e.target.value)}
              className="px-3 py-2 rounded-xl border border-slate-200 text-xs font-bold bg-slate-50"
            >
              <option value="ALL">All Subjects</option>
              <option value="GENERAL">GENERAL</option>
              <option value="PHYSICS">PHYSICS</option>
              <option value="CHEMISTRY">CHEMISTRY</option>
              <option value="BIOLOGY">BIOLOGY</option>
              <option value="MATHEMATICS">MATHEMATICS</option>
            </select>

            {subTab === 'mcqs' && (
              <select
                value={mediumFilter}
                onChange={(e) => setMediumFilter(e.target.value)}
                className="px-3 py-2 rounded-xl border border-slate-200 text-xs font-bold bg-slate-50"
              >
                <option value="ALL">All Languages</option>
                <option value="Bilingual">Bilingual</option>
                <option value="English">English</option>
                <option value="ગુજરાતી">ગુજરાતી</option>
              </select>
            )}
          </div>
        </div>

        {/* SubTab 1: Chapter Batches (Linked to Course -> Subject -> Chapter) */}
        {subTab === 'batches' && (
          <div className="space-y-3">
            {batches.length === 0 ? (
              <div className="py-12 text-center text-sm text-slate-400">
                No saved chapter batches found. Upload a <code>.md</code> or <code>.json</code> inside any Course Box to save here.
              </div>
            ) : (
              batches.map((b) => {
                const hasPairs = Boolean(b.payload_json?.bilingualPairs?.length);
                return (
                  <div
                    key={b.id}
                    className="p-4 rounded-2xl border border-slate-200 bg-slate-50/70 flex flex-col lg:flex-row lg:items-center justify-between gap-4"
                  >
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        {b.course_name && (
                          <span className="px-2 py-0.5 rounded-md bg-indigo-100 text-indigo-800 text-[10px] font-black">
                            {b.course_name}
                          </span>
                        )}
                        <span className="px-2 py-0.5 rounded-md bg-blue-100 text-blue-800 text-[10px] font-black uppercase">
                          {b.subject}
                        </span>
                        <span className="text-sm font-black text-slate-900">
                          {b.chapter_name}
                        </span>
                      </div>
                      <div className="text-xs text-slate-500">
                        File: <strong>{b.file_name}</strong> &bull; {b.total_questions} MCQs &bull; Mode: {b.mode} &bull; Cache hits: {b.cache_hits}
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => downloadBatchVariant(b, 'gu')}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-bold"
                      >
                        <Download className="w-3 h-3" />
                        Gujarati JSON
                      </button>
                      <button
                        type="button"
                        onClick={() => downloadBatchVariant(b, 'en')}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-[11px] font-bold"
                      >
                        <Download className="w-3 h-3" />
                        English JSON
                      </button>
                      {hasPairs && (
                        <button
                          type="button"
                          onClick={() => downloadBatchVariant(b, 'bilingual')}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-teal-600 hover:bg-teal-700 text-white text-[11px] font-bold"
                        >
                          <Download className="w-3 h-3" />
                          Bilingual JSON
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => onLoadBatchInStudio(b.payload_json)}
                        className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold"
                      >
                        <ExternalLink className="w-3.5 h-3.5" />
                        Open in Course Studio
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDeleteBatch(b.id)}
                        className="p-2 rounded-xl border border-slate-200 bg-white text-slate-500 hover:text-red-600"
                        title="Delete batch"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        )}

        {/* SubTab 2: Saved MCQ Solutions */}
        {subTab === 'mcqs' && (
          <div className="space-y-3">
            {mcqs.length === 0 ? (
              <div className="py-12 text-center text-sm text-slate-400">
                No solved MCQs stored yet. Solve or translate MCQs in Teacher Studio to save them locally.
              </div>
            ) : (
              mcqs.map((item) => {
                const preview = item.en_json || item.gu_json;
                return (
                  <div
                    key={item.id}
                    className="p-4 rounded-2xl border border-slate-200 bg-slate-50/70 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
                  >
                    <div className="space-y-1 flex-1 min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        {item.course_name && (
                          <span className="px-2 py-0.5 rounded-md bg-indigo-100 text-indigo-800 text-[10px] font-black">
                            {item.course_name}
                          </span>
                        )}
                        <span className="px-2 py-0.5 rounded-md bg-blue-100 text-blue-800 text-[10px] font-black uppercase">
                          {item.subject}
                        </span>
                        <span className="px-2 py-0.5 rounded-md bg-emerald-100 text-emerald-800 text-[10px] font-black">
                          {item.en_json && item.gu_json ? 'Bilingual EN + GU' : item.medium}
                        </span>
                        <span className="text-xs font-bold text-slate-700">
                          {item.chapter || 'General'}
                        </span>
                        <span className="text-[11px] text-slate-400">
                          Ans: ({item.answer}) &bull; {item.difficulty} &bull; Hits: {item.hit_count}
                        </span>
                      </div>
                      <p className="text-sm text-slate-800 font-medium line-clamp-2">
                        {(preview?.question || '').replace(/<[^>]+>/g, ' ')}
                      </p>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => openSingleMcqInStudio(item)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold"
                      >
                        <ExternalLink className="w-3.5 h-3.5" />
                        Open Output
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDeleteMcq(item.id)}
                        className="p-2 rounded-xl border border-slate-200 bg-white text-slate-500 hover:text-red-600"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        )}

        {/* SubTab 3: Stored API Translation Outputs */}
        {subTab === 'memory' && (
          <div className="space-y-3">
            {memory.length === 0 ? (
              <div className="py-12 text-center text-sm text-slate-400">
                No cached API translations yet. Translate words, sentences, or MCQs to populate local memory.
              </div>
            ) : (
              memory.map((m) => (
                <div
                  key={m.id}
                  className="p-4 rounded-2xl border border-slate-200 bg-slate-50/70 space-y-2"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="px-2 py-0.5 rounded-md bg-slate-900 text-white text-[10px] font-bold">
                        {m.direction === 'en-to-gu' ? 'EN → GU' : 'GU → EN'}
                      </span>
                      <span className="px-2 py-0.5 rounded-md bg-blue-50 text-blue-700 text-[10px] font-bold border border-blue-200">
                        {m.subject}
                      </span>
                      <span className="text-[11px] font-semibold text-slate-500">
                        Hits: {m.hit_count} &bull; {m.model || m.provider}
                      </span>
                      {m.edited_by_sme && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-50 text-emerald-700 text-[10px] font-bold border border-emerald-200">
                          <Check className="w-3 h-3" />
                          SME Edited
                        </span>
                      )}
                    </div>

                    <div className="flex items-center gap-1">
                      {editingMemId === m.id ? (
                        <>
                          <button
                            type="button"
                            onClick={() => handleSaveMemoryEdit(m.id)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-600 text-white text-xs font-bold"
                          >
                            <Save className="w-3 h-3" />
                            Save
                          </button>
                          <button
                            type="button"
                            onClick={() => setEditingMemId(null)}
                            className="p-1.5 rounded-lg border border-slate-200 bg-white text-slate-500"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        </>
                      ) : (
                        <>
                          <button
                            type="button"
                            onClick={() => {
                              setEditingMemId(m.id);
                              setEditingMemText(m.translated_text);
                            }}
                            className="p-1.5 rounded-lg border border-slate-200 bg-white text-slate-500 hover:text-blue-600"
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDeleteMemory(m.id)}
                            className="p-1.5 rounded-lg border border-slate-200 bg-white text-slate-500 hover:text-red-600"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </>
                      )}
                    </div>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs sm:text-sm">
                    <div className="p-3 rounded-xl bg-white border border-slate-200 text-slate-700">
                      <div className="text-[10px] font-bold uppercase text-slate-400 mb-1">
                        Source
                      </div>
                      <div className="whitespace-pre-wrap break-words">{m.source_text}</div>
                    </div>

                    <div className="p-3 rounded-xl bg-white border border-slate-200 text-slate-900 font-medium">
                      <div className="text-[10px] font-bold uppercase text-slate-400 mb-1">
                        Stored Output
                      </div>
                      {editingMemId === m.id ? (
                        <textarea
                          rows={3}
                          value={editingMemText}
                          onChange={(e) => setEditingMemText(e.target.value)}
                          className="w-full rounded-lg border border-blue-400 p-2 text-xs font-mono"
                        />
                      ) : (
                        <div className="whitespace-pre-wrap break-words">{m.translated_text}</div>
                      )}
                    </div>
                  </div>
                </div>
              ))
            )}
          </div>
        )}
      </div>
    </div>
  );
};
