import React, { useEffect, useState } from 'react';
import {
  CheckCircle,
  Download,
  Edit3,
  Plus,
  Search,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import type { GlossaryTerm } from '../types';
import {
  deleteGlossaryApi,
  fetchGlossary,
  importGlossaryApi,
  updateGlossaryApi,
  upsertGlossaryApi,
} from '../services/geminiService';

interface GlossaryTabProps {
  onDataChanged: () => void;
  canApproveGlossary?: boolean;
}

export const GlossaryTab: React.FC<GlossaryTabProps> = ({
  onDataChanged,
  canApproveGlossary = true,
}) => {
  const [terms, setTerms] = useState<GlossaryTerm[]>([]);
  const [search, setSearch] = useState('');
  const [subjectFilter, setSubjectFilter] = useState('ALL');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Add / Edit form state
  const [editingId, setEditingId] = useState<number | null>(null);
  const [englishInput, setEnglishInput] = useState('');
  const [gujaratiInput, setGujaratiInput] = useState('');
  const [subjectInput, setSubjectInput] = useState('PHYSICS');
  const [classInput, setClassInput] = useState('11-12');
  const [chapterInput, setChapterInput] = useState('');

  // Bulk import state
  const [showImport, setShowImport] = useState(false);
  const [bulkText, setBulkText] = useState('');
  const [importMessage, setImportMessage] = useState<string | null>(null);

  const loadTerms = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetchGlossary({ search, subject: subjectFilter });
      setTerms(res.items);
    } catch (err: any) {
      setError(err?.message || 'Failed to load glossary.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    const timer = setTimeout(loadTerms, 150);
    return () => clearTimeout(timer);
  }, [search, subjectFilter]);

  const resetForm = () => {
    setEditingId(null);
    setEnglishInput('');
    setGujaratiInput('');
    setChapterInput('');
  };

  const handleSaveTerm = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!englishInput.trim() || !gujaratiInput.trim()) return;

    setError(null);
    try {
      if (editingId) {
        await updateGlossaryApi(editingId, {
          english_term: englishInput,
          gujarati_term: gujaratiInput,
          subject: subjectInput,
          ncert_class: classInput,
          chapter: chapterInput,
          verified: true,
        });
      } else {
        await upsertGlossaryApi({
          english_term: englishInput,
          gujarati_term: gujaratiInput,
          subject: subjectInput,
          ncert_class: classInput,
          chapter: chapterInput,
          verified: true,
        });
      }
      resetForm();
      await loadTerms();
      onDataChanged();
    } catch (err: any) {
      setError(err?.message || 'Failed to save term.');
    }
  };

  const handleEdit = (term: GlossaryTerm) => {
    setEditingId(term.id);
    setEnglishInput(term.english_term);
    setGujaratiInput(term.gujarati_term);
    setSubjectInput(term.subject || 'GENERAL');
    setClassInput(term.ncert_class || '11-12');
    setChapterInput(term.chapter || '');
  };

  const handleDelete = async (id: number) => {
    try {
      await deleteGlossaryApi(id);
      await loadTerms();
      onDataChanged();
    } catch (err: any) {
      setError(err?.message || 'Failed to delete term.');
    }
  };

  const handleBulkImport = async () => {
    setError(null);
    setImportMessage(null);
    const trimmed = bulkText.trim();
    if (!trimmed) return;

    try {
      let entries: Array<{
        english_term: string;
        gujarati_term: string;
        subject?: string;
        ncert_class?: string;
        chapter?: string;
      }> = [];

      if (trimmed.startsWith('[')) {
        const parsed = JSON.parse(trimmed);
        entries = parsed.map((row: any) => ({
          english_term: row.english_term || row.english || '',
          gujarati_term: row.gujarati_term || row.gujarati || '',
          subject: row.subject || 'GENERAL',
          ncert_class: row.ncert_class || row.class || '11-12',
          chapter: row.chapter || '',
        }));
      } else {
        // Parse CSV / TSV lines: english,gujarati,subject,chapter
        const lines = trimmed.split(/\r?\n/).filter((l) => l.trim().length > 0);
        entries = lines.map((line) => {
          const parts = line.includes('\t') ? line.split('\t') : line.split(',');
          return {
            english_term: (parts[0] || '').trim(),
            gujarati_term: (parts[1] || '').trim(),
            subject: (parts[2] || 'GENERAL').trim().toUpperCase(),
            chapter: (parts[3] || '').trim(),
          };
        });
      }

      const res = await importGlossaryApi(entries);
      setImportMessage(`Imported ${res.imported} NCERT word pairs into local SQLite.`);
      setBulkText('');
      await loadTerms();
      onDataChanged();
    } catch (err: any) {
      setError(err?.message || 'Bulk import failed. Check JSON or CSV format.');
    }
  };

  const exportGlossaryJson = () => {
    const blob = new Blob([JSON.stringify(terms, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'ncert_sme_glossary_en_gu.json';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-6">
      {/* Add / Edit Word Form */}
      {canApproveGlossary && (
      <form
        onSubmit={handleSaveTerm}
        className="bg-white rounded-3xl border border-slate-200 p-6 shadow-sm space-y-4"
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-black text-slate-900">
              {editingId ? 'Edit NCERT Word Pair' : 'Add Word / Phrase to Local NCERT Word Bank'}
            </h2>
            <p className="text-xs text-slate-500">
              Stored words resolve in &lt;2 ms locally and guide Gemini translations to match NCERT Gujarati/English terminology.
            </p>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setShowImport(!showImport)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 text-xs font-bold text-slate-700"
            >
              <Upload className="w-3.5 h-3.5" />
              Bulk Import
            </button>
            <button
              type="button"
              onClick={exportGlossaryJson}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-xs font-bold text-white"
            >
              <Download className="w-3.5 h-3.5" />
              Export JSON
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-12 gap-3">
          <div className="md:col-span-3">
            <label className="block text-[11px] font-bold uppercase text-slate-500 mb-1">
              English Term
            </label>
            <input
              type="text"
              value={englishInput}
              onChange={(e) => setEnglishInput(e.target.value)}
              placeholder="e.g. Momentum"
              className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm focus:ring-2 focus:ring-blue-500 outline-none"
            />
          </div>

          <div className="md:col-span-3">
            <label className="block text-[11px] font-bold uppercase text-slate-500 mb-1">
              ગુજરાતી શબ્દ (Gujarati)
            </label>
            <input
              type="text"
              value={gujaratiInput}
              onChange={(e) => setGujaratiInput(e.target.value)}
              placeholder="e.g. વેગમાન"
              className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm focus:ring-2 focus:ring-blue-500 outline-none"
            />
          </div>

          <div className="md:col-span-2">
            <label className="block text-[11px] font-bold uppercase text-slate-500 mb-1">
              Subject
            </label>
            <select
              value={subjectInput}
              onChange={(e) => setSubjectInput(e.target.value)}
              className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm bg-white"
            >
              <option value="GENERAL">GENERAL</option>
              <option value="PHYSICS">PHYSICS</option>
              <option value="CHEMISTRY">CHEMISTRY</option>
              <option value="BIOLOGY">BIOLOGY</option>
              <option value="MATHEMATICS">MATHEMATICS</option>
            </select>
          </div>

          <div className="md:col-span-2">
            <label className="block text-[11px] font-bold uppercase text-slate-500 mb-1">
              Chapter (Optional)
            </label>
            <input
              type="text"
              value={chapterInput}
              onChange={(e) => setChapterInput(e.target.value)}
              placeholder="Laws of Motion"
              className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm"
            />
          </div>

          <div className="md:col-span-2 flex items-end gap-2">
            <button
              type="submit"
              className="w-full inline-flex items-center justify-center gap-1.5 bg-blue-600 hover:bg-blue-700 text-white px-4 py-2 rounded-xl text-sm font-bold shadow-sm"
            >
              <Plus className="w-4 h-4" />
              {editingId ? 'Update' : 'Save Word'}
            </button>
            {editingId && (
              <button
                type="button"
                onClick={resetForm}
                className="p-2 rounded-xl border border-slate-200 text-slate-500 hover:bg-slate-100"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>
        </div>

        {showImport && (
          <div className="mt-4 p-4 rounded-2xl bg-slate-50 border border-slate-200 space-y-3">
            <div className="text-xs font-bold text-slate-700">
              Bulk Import (CSV: <code>english,gujarati,subject,chapter</code> per line OR JSON array)
            </div>
            <textarea
              rows={4}
              value={bulkText}
              onChange={(e) => setBulkText(e.target.value)}
              placeholder={'Refraction,વક્રીભવન,PHYSICS,Ray Optics\nOsmosis,અભિસરણ,BIOLOGY,Transport'}
              className="w-full rounded-xl border border-slate-300 p-3 text-xs font-mono bg-white"
            />
            <div className="flex items-center justify-between">
              {importMessage && (
                <span className="text-xs font-bold text-emerald-700">{importMessage}</span>
              )}
              <button
                type="button"
                onClick={handleBulkImport}
                className="ml-auto px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold"
              >
                Import into SQLite
              </button>
            </div>
          </div>
        )}

        {error && <div className="text-xs font-bold text-red-600">{error}</div>}
      </form>
      )}

      {/* Search & Table */}
      <div className="bg-white rounded-3xl border border-slate-200 shadow-sm overflow-hidden">
        <div className="p-4 sm:p-5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
          <div className="relative flex-1 min-w-[240px]">
            <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search English word, ગુજરાતી શબ્દ, or chapter..."
              className="w-full pl-10 pr-4 py-2 rounded-xl border border-slate-200 text-sm focus:ring-2 focus:ring-blue-500 outline-none"
            />
          </div>

          <div className="flex items-center gap-2">
            {['ALL', 'GENERAL', 'PHYSICS', 'CHEMISTRY', 'BIOLOGY', 'MATHEMATICS'].map((subj) => (
              <button
                key={subj}
                type="button"
                onClick={() => setSubjectFilter(subj)}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold border transition-colors ${
                  subjectFilter === subj
                    ? 'bg-slate-900 text-white border-slate-900'
                    : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
                }`}
              >
                {subj}
              </button>
            ))}
          </div>
        </div>

        <div className="overflow-x-auto max-h-[55vh] overflow-y-auto">
          <table className="w-full text-left border-collapse">
            <thead className="bg-slate-50 sticky top-0 border-b border-slate-200 text-[11px] font-black uppercase text-slate-500">
              <tr>
                <th className="py-3 px-5">English</th>
                <th className="py-3 px-5">ગુજરાતી</th>
                <th className="py-3 px-4">Subject</th>
                <th className="py-3 px-4">Chapter</th>
                <th className="py-3 px-4 text-center">Hits</th>
                <th className="py-3 px-4 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-sm">
              {loading && terms.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-10 text-center text-slate-400">
                    Loading local NCERT word bank...
                  </td>
                </tr>
              ) : terms.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-10 text-center text-slate-400">
                    No matching word pairs found.
                  </td>
                </tr>
              ) : (
                terms.map((t) => (
                  <tr key={t.id} className="hover:bg-slate-50/80">
                    <td className="py-3 px-5 font-semibold text-slate-900">
                      <div className="flex items-center gap-1.5">
                        {t.verified && (
                          <CheckCircle className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                        )}
                        <span>{t.english_term}</span>
                      </div>
                    </td>
                    <td className="py-3 px-5 font-semibold text-blue-900">{t.gujarati_term}</td>
                    <td className="py-3 px-4">
                      <span className="px-2 py-0.5 rounded-md bg-slate-100 text-slate-700 text-[11px] font-bold">
                        {t.subject}
                      </span>
                    </td>
                    <td className="py-3 px-4 text-xs text-slate-500">{t.chapter || '—'}</td>
                    <td className="py-3 px-4 text-center text-xs font-bold text-slate-500">
                      {t.hit_count}
                    </td>
                    <td className="py-3 px-4 text-right">
                      {canApproveGlossary && (
                      <div className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => handleEdit(t)}
                          className="p-1.5 rounded-lg text-slate-500 hover:bg-blue-50 hover:text-blue-600"
                          title="Edit word"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDelete(t.id)}
                          className="p-1.5 rounded-lg text-slate-500 hover:bg-red-50 hover:text-red-600"
                          title="Delete word"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
