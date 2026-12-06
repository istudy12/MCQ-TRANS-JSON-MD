import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  CheckCircle,
  Cpu,
  Database,
  Download,
  KeyRound,
  Loader2,
  RefreshCw,
  Sliders,
  Smartphone,
  Upload,
} from 'lucide-react';
import type {
  EngineConfig,
  ExecutionMode,
  OllamaStatus,
  StoreStats,
  TranslationDirection,
  UserAccount,
} from '../types';
import {
  exportDatabaseApi,
  fetchOllamaStatusApi,
  importDatabaseApi,
  refreshModelsSetting,
  saveApiKeySetting,
  saveEngineConfigApi,
  savePreferredModelSetting,
  testApiKeySetting,
} from '../services/geminiService';
import { UsersRolesPanel } from './UsersRolesPanel';

interface SettingsTabProps {
  stats: StoreStats | null;
  onStatsUpdated: (next: StoreStats) => void;
  installPrompt: any;
  onTriggerInstall: () => void;
  isStandalonePwa: boolean;
  currentUser: UserAccount;
  onCurrentUserUpdated: (next: UserAccount) => void;
}

const FALLBACK_MODELS = [
  'gemini-3.5-flash-lite',
  'gemini-3.6-flash',
  'gemini-3.5-flash',
  'gemini-3.1-pro-preview',
];

export const SettingsTab: React.FC<SettingsTabProps> = ({
  stats,
  onStatsUpdated,
  installPrompt,
  onTriggerInstall,
  isStandalonePwa,
  currentUser,
  onCurrentUserUpdated,
}) => {
  const [apiKeyInput, setApiKeyInput] = useState('');
  const [apiSaving, setApiSaving] = useState(false);
  const [apiTesting, setApiTesting] = useState(false);
  const [refreshingModels, setRefreshingModels] = useState(false);
  const [apiStatusMsg, setApiStatusMsg] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);

  const initialPrefs = (() => {
    try {
      return JSON.parse(localStorage.getItem('sme_settings_prefs') || '{}');
    } catch {
      return {};
    }
  })();

  const modelOptions =
    stats?.availableModels && stats.availableModels.length > 0
      ? stats.availableModels
      : FALLBACK_MODELS;

  const sanitizeModel = (m?: string) =>
    m && m !== 'gemini-2.5-flash' ? m : stats?.activeModel || 'gemini-3.5-flash-lite';

  const [defaultModel, setDefaultModel] = useState<string>(
    sanitizeModel(stats?.activeModel || initialPrefs.defaultModel)
  );
  const [defaultDirection, setDefaultDirection] = useState<TranslationDirection>(
    initialPrefs.defaultDirection === 'gu-to-en' ? 'gu-to-en' : 'en-to-gu'
  );
  const [prefsSaved, setPrefsSaved] = useState(false);

  const [engineConfig, setEngineConfig] = useState<EngineConfig>(
    stats?.engineConfig || {
      executionMode: 'smart-fallback',
      ollamaUrl: 'http://localhost:11434',
      ollamaTranslateModel: 'translategemma:4b',
      ollamaSolveModel: 'gemma4:e4b',
      chunkSize: 10,
      parallelWorkers: 3,
    }
  );
  const [ollamaStatus, setOllamaStatus] = useState<OllamaStatus | null>(null);
  const [testingOllama, setTestingOllama] = useState(false);
  const [engineSaved, setEngineSaved] = useState(false);

  useEffect(() => {
    if (stats?.engineConfig) {
      setEngineConfig(stats.engineConfig);
    }
  }, [stats?.engineConfig]);

  useEffect(() => {
    fetchOllamaStatusApi(engineConfig.ollamaUrl)
      .then((s) => setOllamaStatus(s))
      .catch(() => null);
  }, []);

  useEffect(() => {
    if (stats?.activeModel && stats.activeModel !== 'gemini-2.5-flash') {
      setDefaultModel(stats.activeModel);
      localStorage.setItem(
        'sme_settings_prefs',
        JSON.stringify({ defaultModel: stats.activeModel, defaultDirection })
      );
    }
  }, [stats?.activeModel]);

  const handleSaveAndTestKey = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!apiKeyInput.trim()) {
      setApiStatusMsg({ type: 'error', text: 'Please paste your GEMINI_API_KEY first.' });
      return;
    }

    setApiSaving(true);
    setApiStatusMsg(null);
    try {
      const res = await saveApiKeySetting(apiKeyInput.trim());
      onStatsUpdated(res.stats);

      if (res.verified) {
        const used = res.modelUsed || res.stats.activeModel || 'gemini-3.5-flash-lite';
        setDefaultModel(used);
        localStorage.setItem(
          'sme_settings_prefs',
          JSON.stringify({ defaultModel: used, defaultDirection })
        );
        setApiStatusMsg({
          type: 'success',
          text: `Saved to .env & SQLite and Auto-Verified with ${used} (reply: "${res.reply}").`,
        });
        setApiKeyInput('');
      } else {
        setApiStatusMsg({
          type: 'error',
          text: res.error || 'Saved key, but verification failed.',
        });
      }
    } catch (err: any) {
      setApiStatusMsg({
        type: 'error',
        text: err?.message || 'Failed to save API key.',
      });
    } finally {
      setApiSaving(false);
    }
  };

  const handleTestExistingKey = async () => {
    setApiTesting(true);
    setApiStatusMsg(null);
    try {
      const test = await testApiKeySetting(undefined, defaultModel);
      if (test.stats) {
        onStatsUpdated(test.stats);
      }
      if (test.ok) {
        const used = test.modelUsed || defaultModel;
        setDefaultModel(used);
        localStorage.setItem(
          'sme_settings_prefs',
          JSON.stringify({ defaultModel: used, defaultDirection })
        );
        setApiStatusMsg({
          type: 'success',
          text: `Verified & Auto-Updated! Active working model: ${used} (reply: "${test.reply}").`,
        });
      } else {
        setApiStatusMsg({
          type: 'error',
          text: test.error || 'API key test failed.',
        });
      }
    } catch (err: any) {
      setApiStatusMsg({
        type: 'error',
        text: err?.message || 'API key test failed.',
      });
    } finally {
      setApiTesting(false);
    }
  };

  const handleAutoRefreshModels = async () => {
    setRefreshingModels(true);
    setApiStatusMsg(null);
    try {
      const res = await refreshModelsSetting();
      onStatsUpdated(res.stats);
      setDefaultModel(res.recommendedModel);
      localStorage.setItem(
        'sme_settings_prefs',
        JSON.stringify({ defaultModel: res.recommendedModel, defaultDirection })
      );
      setApiStatusMsg({
        type: 'success',
        text: `Auto-updated ${res.models.length} active Gemini models. Default set to ${res.recommendedModel}.`,
      });
    } catch (err: any) {
      setApiStatusMsg({
        type: 'error',
        text: err?.message || 'Could not refresh models.',
      });
    } finally {
      setRefreshingModels(false);
    }
  };

  const savePreferences = async (modelVal: string, dirVal: TranslationDirection) => {
    setDefaultModel(modelVal);
    setDefaultDirection(dirVal);
    localStorage.setItem(
      'sme_settings_prefs',
      JSON.stringify({ defaultModel: modelVal, defaultDirection: dirVal })
    );
    try {
      const res = await savePreferredModelSetting(modelVal);
      onStatsUpdated(res.stats);
    } catch {
      // ignore if offline
    }
    setPrefsSaved(true);
    setTimeout(() => setPrefsSaved(false), 1800);
  };

  const handleSaveEngineConfig = async (patch: Partial<EngineConfig>) => {
    const optimistic = { ...engineConfig, ...patch };
    setEngineConfig(optimistic);
    try {
      const res = await saveEngineConfigApi(optimistic);
      setEngineConfig(res.engineConfig);
      onStatsUpdated(res.stats);
      setEngineSaved(true);
      setTimeout(() => setEngineSaved(false), 1800);
    } catch {
      // ignore transient error
    }
  };

  const handleTestOllama = async () => {
    setTestingOllama(true);
    try {
      const status = await fetchOllamaStatusApi(engineConfig.ollamaUrl);
      setOllamaStatus(status);
      if (status.online && status.models.length > 0) {
        const autoTrans = status.models.find((m) => m.toLowerCase().includes('translategemma'));
        const autoSolve = status.models.find((m) => m.toLowerCase().includes('gemma4'));
        if (autoTrans || autoSolve) {
          await handleSaveEngineConfig({
            ollamaTranslateModel: autoTrans || engineConfig.ollamaTranslateModel,
            ollamaSolveModel: autoSolve || engineConfig.ollamaSolveModel,
          });
        }
      }
    } finally {
      setTestingOllama(false);
    }
  };

  const [exportingDb, setExportingDb] = useState(false);
  const [importingDb, setImportingDb] = useState(false);
  const [importMode, setImportMode] = useState<'merge' | 'replace'>('merge');
  const [dbStatusMsg, setDbStatusMsg] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);

  const handleBackupDb = async () => {
    setExportingDb(true);
    setDbStatusMsg(null);
    try {
      const snapshot = await exportDatabaseApi();
      const blob = new Blob([JSON.stringify(snapshot, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `sme_ncert_backup_${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      setDbStatusMsg({
        type: 'success',
        text: `Backed up ${snapshot.libraryTree?.length || 0} courses, ${snapshot.mcqSolutions?.length || 0} MCQs, ${snapshot.translationMemory?.length || 0} memory & ${snapshot.glossaryTerms?.length || 0} glossary terms.`,
      });
    } catch (err: any) {
      setDbStatusMsg({
        type: 'error',
        text: err?.message || 'Backup export failed.',
      });
    } finally {
      setExportingDb(false);
    }
  };

  const handleImportDbFile = async (file: File) => {
    if (importMode === 'replace') {
      const confirmed = window.confirm(
        'Replace mode deletes existing Courses, Chapters, MCQs, Memory & Glossary before restoring this backup. Continue?'
      );
      if (!confirmed) return;
    }

    setImportingDb(true);
    setDbStatusMsg(null);
    try {
      const raw = await file.text();
      const parsed = JSON.parse(raw);
      const res = await importDatabaseApi(parsed, importMode);
      onStatsUpdated(res.stats);
      const imp = res.imported;
      setDbStatusMsg({
        type: 'success',
        text: `Restored (${imp.mode}): ${imp.courses} courses, ${imp.chapters} chapters, ${imp.batches} batches, ${imp.mcqSolutions} MCQs, ${imp.translationMemory} memory & ${imp.glossaryTerms} glossary terms.`,
      });
    } catch (err: any) {
      setDbStatusMsg({
        type: 'error',
        text: err?.message || 'Failed to restore backup file.',
      });
    } finally {
      setImportingDb(false);
    }
  };

  const canManageUsers = Boolean(currentUser?.permissions?.canManageUsers);
  const canManageSettings = Boolean(currentUser?.permissions?.canManageSettings);
  const canBackupRestore = Boolean(currentUser?.permissions?.canBackupRestore);

  return (
    <div className="max-w-3xl mx-auto space-y-5">
      {/* 0. Admin Users & Role Marks Matrix */}
      {canManageUsers && (
        <UsersRolesPanel
          currentUser={currentUser}
          onCurrentUserUpdated={onCurrentUserUpdated}
        />
      )}

      {/* 1. Gemini API Key Card */}
      {canManageSettings && (
      <div className="bg-white rounded-3xl border border-slate-200 p-5 sm:p-6 shadow-xs space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="bg-blue-600 p-2 rounded-xl text-white">
              <KeyRound className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-base font-black text-slate-900">
                Gemini API Key &amp; Auto-Model Setup
              </h2>
              <p className="text-xs text-slate-500">
                Persists permanently in <code>.env</code> + SQLite and auto-selects working Gemini models.
              </p>
            </div>
          </div>

          <span
            className={`px-2.5 py-1 rounded-full text-[11px] font-bold border ${
              stats?.apiKeyConfigured
                ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                : 'bg-amber-50 text-amber-800 border-amber-200'
            }`}
          >
            {stats?.apiKeyConfigured ? `Ready (${stats.maskedApiKey})` : 'Not Set'}
          </span>
        </div>

        <div className="bg-slate-50 border border-slate-200 rounded-2xl p-3.5 text-xs text-slate-600">
          Get your key from{' '}
          <a
            href="https://aistudio.google.com/apikey"
            target="_blank"
            rel="noreferrer"
            className="text-blue-600 font-bold underline"
          >
            aistudio.google.com/apikey
          </a>{' '}
          and paste it below. If any Gemini model is deprecated, the app auto-discovers and switches to the newest working Flash model automatically.
        </div>

        <form onSubmit={handleSaveAndTestKey} className="space-y-3">
          <div className="flex flex-col sm:flex-row gap-2">
            <input
              type="password"
              value={apiKeyInput}
              onChange={(e) => setApiKeyInput(e.target.value)}
              placeholder="Paste GEMINI_API_KEY (AIza...)"
              className="flex-1 rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm font-mono focus:ring-2 focus:ring-blue-500 outline-none"
            />
            <button
              type="submit"
              disabled={apiSaving || apiTesting}
              className="inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold disabled:opacity-60 shrink-0"
            >
              {(apiSaving || apiTesting) && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              Save &amp; Auto-Verify
            </button>
            {stats?.apiKeyConfigured && (
              <button
                type="button"
                disabled={apiTesting}
                onClick={handleTestExistingKey}
                className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-xl bg-blue-50 hover:bg-blue-100 text-blue-700 border border-blue-200 text-xs font-bold shrink-0"
              >
                {apiTesting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : 'Test & Auto-Pick'}
              </button>
            )}
          </div>

          {apiStatusMsg && (
            <div
              className={`flex items-start gap-2 p-3 rounded-2xl text-xs font-semibold border ${
                apiStatusMsg.type === 'success'
                  ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                  : 'bg-red-50 text-red-700 border-red-200'
              }`}
            >
              {apiStatusMsg.type === 'success' ? (
                <CheckCircle className="w-4 h-4 shrink-0 mt-0.5" />
              ) : (
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              )}
              <span>{apiStatusMsg.text}</span>
            </div>
          )}
        </form>
      </div>
      )}

      {/* 2. Default Preferences Card */}
      {canManageSettings && (
      <div className="bg-white rounded-3xl border border-slate-200 p-5 sm:p-6 shadow-xs space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="bg-indigo-600 p-2 rounded-xl text-white">
              <Sliders className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-base font-black text-slate-900">Active Model &amp; Preferences</h2>
              <p className="text-xs text-slate-500">
                Auto-synced across Courses, Translator, and MCQ Solver.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {prefsSaved && <span className="text-xs font-bold text-emerald-600">✓ Saved</span>}
            {stats?.apiKeyConfigured && (
              <button
                type="button"
                disabled={refreshingModels}
                onClick={handleAutoRefreshModels}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${refreshingModels ? 'animate-spin' : ''}`} />
                Auto-Update Models
              </button>
            )}
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className="block text-[11px] font-bold uppercase text-slate-500 mb-1">
              Active Gemini Model
            </label>
            <select
              value={defaultModel}
              onChange={(e) => savePreferences(e.target.value, defaultDirection)}
              className="w-full rounded-xl border border-slate-200 px-3 py-2.5 text-xs font-bold bg-slate-50"
            >
              {modelOptions.map((m) => (
                <option key={m} value={m}>
                  {m}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-[11px] font-bold uppercase text-slate-500 mb-1">
              Default Direction
            </label>
            <select
              value={defaultDirection}
              onChange={(e) =>
                savePreferences(defaultModel, e.target.value as TranslationDirection)
              }
              className="w-full rounded-xl border border-slate-200 px-3 py-2.5 text-xs font-bold bg-slate-50"
            >
              <option value="en-to-gu">English → ગુજરાતી</option>
              <option value="gu-to-en">ગુજરાતી → English</option>
            </select>
          </div>
        </div>
      </div>
      )}

      {/* 2B. 3-Tier Hybrid Engine & Local Ollama Card */}
      {canManageSettings && (
      <div className="bg-white rounded-3xl border border-slate-200 p-5 sm:p-6 shadow-xs space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="bg-emerald-600 p-2 rounded-xl text-white">
              <Cpu className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-base font-black text-slate-900">
                Hybrid Engine &amp; Local Ollama AI
              </h2>
              <p className="text-xs text-slate-500">
                Combine Gemini Cloud + Local Ollama (<code>translategemma</code> &amp;{' '}
                <code>gemma4:e4b</code>) with automatic 429 failover.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {engineSaved && <span className="text-xs font-bold text-emerald-600">✓ Engine Saved</span>}
            {stats?.apiKeyConfigured && (
              <span className="px-2.5 py-1 rounded-full text-[11px] font-bold border bg-blue-50 text-blue-700 border-blue-200">
                Gemini Cloud Ready
              </span>
            )}
            <span
              className={`px-2.5 py-1 rounded-full text-[11px] font-bold border ${
                ollamaStatus?.online
                  ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                  : 'bg-slate-100 text-slate-600 border-slate-200'
              }`}
            >
              {ollamaStatus?.online
                ? `Ollama Online (${ollamaStatus.models.length} models)`
                : 'Ollama Offline (Optional)'}
            </span>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div className="sm:col-span-3">
            <label className="block text-[11px] font-bold uppercase text-slate-500 mb-1">
              Execution Mode
            </label>
            <select
              value={engineConfig.executionMode}
              onChange={(e) =>
                handleSaveEngineConfig({ executionMode: e.target.value as ExecutionMode })
              }
              className="w-full rounded-xl border border-slate-200 px-3 py-2.5 text-xs font-bold bg-slate-50"
            >
              <option value="hybrid-parallel">
                Hybrid Parallel (Fastest: 70% Gemini + 30% Local Ollama)
              </option>
              <option value="smart-fallback">
                Smart Fallback (Gemini Cloud → Auto-Failover to Ollama on 429/Offline)
              </option>
              <option value="cloud-only">Cloud Only (Google Gemini API)</option>
              <option value="local-only">100% Offline (Local Ollama Only — Zero Cloud)</option>
            </select>
          </div>

          <div className="sm:col-span-2">
            <label className="block text-[11px] font-bold uppercase text-slate-500 mb-1">
              Local Ollama URL
            </label>
            <div className="flex gap-2">
              <input
                type="text"
                value={engineConfig.ollamaUrl}
                onChange={(e) => setEngineConfig({ ...engineConfig, ollamaUrl: e.target.value })}
                onBlur={() => handleSaveEngineConfig({ ollamaUrl: engineConfig.ollamaUrl })}
                placeholder="http://localhost:11434"
                className="flex-1 rounded-xl border border-slate-200 px-3 py-2 text-xs font-mono bg-slate-50"
              />
              <button
                type="button"
                disabled={testingOllama}
                onClick={handleTestOllama}
                className="px-3.5 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold shrink-0 inline-flex items-center gap-1.5"
              >
                {testingOllama && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                Test Ollama
              </button>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="block text-[11px] font-bold uppercase text-slate-500 mb-1">
                Chunk Size
              </label>
              <select
                value={engineConfig.chunkSize}
                onChange={(e) => handleSaveEngineConfig({ chunkSize: Number(e.target.value) })}
                className="w-full rounded-xl border border-slate-200 px-2.5 py-2 text-xs font-bold bg-slate-50"
              >
                {[5, 10, 15, 20].map((n) => (
                  <option key={n} value={n}>
                    {n} MCQs
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-[11px] font-bold uppercase text-slate-500 mb-1">
                Workers
              </label>
              <select
                value={engineConfig.parallelWorkers}
                onChange={(e) =>
                  handleSaveEngineConfig({ parallelWorkers: Number(e.target.value) })
                }
                className="w-full rounded-xl border border-slate-200 px-2.5 py-2 text-xs font-bold bg-slate-50"
              >
                {[1, 2, 3, 4, 5, 6].map((n) => (
                  <option key={n} value={n}>
                    {n} parallel
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div>
            <label className="block text-[11px] font-bold uppercase text-slate-500 mb-1">
              Local Translation Model
            </label>
            <select
              value={engineConfig.ollamaTranslateModel}
              onChange={(e) =>
                handleSaveEngineConfig({ ollamaTranslateModel: e.target.value })
              }
              className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs font-bold bg-slate-50"
            >
              {Array.from(
                new Set([
                  'translategemma:4b',
                  'translategemma:12b',
                  engineConfig.ollamaTranslateModel,
                  ...(ollamaStatus?.models || []),
                ])
              ).map((m) => (
                <option key={m} value={m}>
                  {m}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-[11px] font-bold uppercase text-slate-500 mb-1">
              Local Solver Model
            </label>
            <select
              value={engineConfig.ollamaSolveModel}
              onChange={(e) => handleSaveEngineConfig({ ollamaSolveModel: e.target.value })}
              className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs font-bold bg-slate-50"
            >
              {Array.from(
                new Set([
                  'gemma4:e4b',
                  engineConfig.ollamaSolveModel,
                  ...(ollamaStatus?.models || []),
                ])
              ).map((m) => (
                <option key={m} value={m}>
                  {m}
                </option>
              ))}
            </select>
          </div>

          <div className="flex items-end">
            <div className="text-[11px] text-slate-500 bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 w-full">
              {ollamaStatus?.online
                ? `Detected: ${ollamaStatus.models.slice(0, 3).join(', ') || 'None'}`
                : 'Run setup_ollama_models.bat to pull translategemma:4b & gemma4:e4b.'}
            </div>
          </div>
        </div>
      </div>
      )}

      {/* 3. PWA App Install & Local Storage Card */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div className="bg-white rounded-3xl border border-slate-200 p-5 shadow-xs space-y-3">
          <div className="flex items-center gap-2.5">
            <div className="bg-emerald-600 p-2 rounded-xl text-white">
              <Smartphone className="w-4 h-4" />
            </div>
            <div>
              <h3 className="text-sm font-black text-slate-900">Install App (PWA)</h3>
              <p className="text-[11px] text-slate-500">
                Use like a standalone desktop or mobile app.
              </p>
            </div>
          </div>

          {isStandalonePwa ? (
            <div className="text-xs font-bold text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-xl px-3 py-2">
              ✓ Running in installed PWA mode
            </div>
          ) : installPrompt ? (
            <button
              type="button"
              onClick={onTriggerInstall}
              className="w-full py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold"
            >
              Install SME NCERT App
            </button>
          ) : (
            <p className="text-xs text-slate-500">
              In Chrome / Edge / Mobile browser menu, tap <strong>Install app</strong> or{' '}
              <strong>Add to Home screen</strong>.
            </p>
          )}
        </div>

        {canBackupRestore && (
        <div className="bg-white rounded-3xl border border-slate-200 p-5 shadow-xs space-y-3">
          <div className="flex items-center gap-2.5">
            <div className="bg-slate-900 p-2 rounded-xl text-white">
              <Database className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h3 className="text-sm font-black text-slate-900">Backup &amp; Restore Database</h3>
              <p className="text-[11px] text-slate-500 truncate" title={stats?.dbPath}>
                {stats?.dbPath || 'data/sme_translator.db'}
              </p>
            </div>
          </div>

          <input
            type="file"
            id="import-db-backup-file"
            accept=".json"
            className="hidden"
            onChange={async (e) => {
              const f = e.target.files?.[0];
              if (f) await handleImportDbFile(f);
              e.target.value = '';
            }}
          />

          <div className="flex flex-col gap-2">
            <button
              type="button"
              disabled={exportingDb || importingDb}
              onClick={handleBackupDb}
              className="w-full inline-flex items-center justify-center gap-1.5 py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold disabled:opacity-60"
            >
              {exportingDb ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Download className="w-3.5 h-3.5" />
              )}
              Backup Full Database (.json)
            </button>

            <div className="flex items-center gap-2">
              <select
                value={importMode}
                onChange={(e) => setImportMode(e.target.value as 'merge' | 'replace')}
                disabled={importingDb}
                className="rounded-xl border border-slate-200 px-2.5 py-2 text-[11px] font-bold bg-slate-50"
                title="Import Strategy"
              >
                <option value="merge">Merge</option>
                <option value="replace">Replace All</option>
              </select>

              <label
                htmlFor="import-db-backup-file"
                className={`flex-1 cursor-pointer inline-flex items-center justify-center gap-1.5 py-2 rounded-xl bg-indigo-50 hover:bg-indigo-100 text-indigo-700 border border-indigo-200 text-xs font-bold ${
                  importingDb ? 'opacity-60 pointer-events-none' : ''
                }`}
              >
                {importingDb ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Upload className="w-3.5 h-3.5" />
                )}
                Import Backup (.json)
              </label>
            </div>
          </div>

          {dbStatusMsg && (
            <div
              className={`flex items-start gap-2 p-2.5 rounded-xl text-[11px] font-semibold border ${
                dbStatusMsg.type === 'success'
                  ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                  : 'bg-red-50 text-red-700 border-red-200'
              }`}
            >
              {dbStatusMsg.type === 'success' ? (
                <CheckCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
              ) : (
                <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
              )}
              <span>{dbStatusMsg.text}</span>
            </div>
          )}
        </div>
        )}
      </div>
    </div>
  );
};
