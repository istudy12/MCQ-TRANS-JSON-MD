import React, { useEffect, useState } from 'react';
import {
  BookMarked,
  BookOpen,
  Database,
  Download,
  GraduationCap,
  Languages,
  Loader2,
  LogOut,
  Settings,
  UserCheck,
  Zap,
} from 'lucide-react';
import type { ProcessedChapter, StoreStats, UserAccount } from './types';
import { fetchAuthStatusApi, fetchStats, logoutApi } from './services/geminiService';
import { TeacherWorkspaceTab } from './components/TeacherWorkspaceTab';
import { InstantTranslatorTab } from './components/InstantTranslatorTab';
import { GlossaryTab } from './components/GlossaryTab';
import { StorageDashboardTab } from './components/StorageDashboardTab';
import { SettingsTab } from './components/SettingsTab';
import { LoginScreen } from './components/LoginScreen';

declare global {
  interface Window {
    MathJax: any;
  }
}

type WorkspaceTab = 'teacher' | 'translator' | 'glossary' | 'storage' | 'settings';

const App: React.FC = () => {
  const [activeWorkspace, setActiveWorkspace] = useState<WorkspaceTab>('teacher');
  const [processedData, setProcessedData] = useState<ProcessedChapter | null>(null);
  const [openOutputNonce, setOpenOutputNonce] = useState(0);
  const [stats, setStats] = useState<StoreStats | null>(null);
  const [installPrompt, setInstallPrompt] = useState<any>(null);
  const [isStandalonePwa, setIsStandalonePwa] = useState(false);

  // Auth state
  const [authLoading, setAuthLoading] = useState(true);
  const [needsInitialSetup, setNeedsInitialSetup] = useState(false);
  const [currentUser, setCurrentUser] = useState<UserAccount | null>(null);

  const refreshStats = async () => {
    try {
      const next = await fetchStats();
      setStats(next);
    } catch {
      // ignore if unauthenticated or server booting
    }
  };

  useEffect(() => {
    const checkAuth = async () => {
      try {
        const status = await fetchAuthStatusApi();
        setNeedsInitialSetup(Boolean(status.needsInitialSetup));
        setCurrentUser(status.authenticated ? status.user : null);
        if (status.authenticated) {
          await refreshStats();
        }
      } catch {
        setCurrentUser(null);
      } finally {
        setAuthLoading(false);
      }
    };
    checkAuth();

    const handleExpired = () => {
      setCurrentUser(null);
      fetchAuthStatusApi()
        .then((s) => setNeedsInitialSetup(Boolean(s.needsInitialSetup)))
        .catch(() => null);
    };
    window.addEventListener('sme-auth-expired', handleExpired);

    const checkStandalone =
      window.matchMedia?.('(display-mode: standalone)')?.matches ||
      (window.navigator as any).standalone === true;
    setIsStandalonePwa(Boolean(checkStandalone));

    const handleBeforeInstall = (e: Event) => {
      e.preventDefault();
      setInstallPrompt(e);
    };
    window.addEventListener('beforeinstallprompt', handleBeforeInstall);
    return () => {
      window.removeEventListener('sme-auth-expired', handleExpired);
      window.removeEventListener('beforeinstallprompt', handleBeforeInstall);
    };
  }, []);

  const handleAuthenticated = async (user: UserAccount) => {
    setNeedsInitialSetup(false);
    setCurrentUser(user);
    setActiveWorkspace('teacher');
    await refreshStats();
  };

  const handleLogout = async () => {
    try {
      await logoutApi();
    } catch {
      // ignore
    }
    setCurrentUser(null);
    setProcessedData(null);
  };

  const handleTriggerInstall = async () => {
    if (!installPrompt) return;
    await installPrompt.prompt();
    const choice = await installPrompt.userChoice;
    if (choice?.outcome === 'accepted') {
      setInstallPrompt(null);
    }
  };

  const handleLoadBatchInStudio = (batch: ProcessedChapter) => {
    setProcessedData(batch);
    setOpenOutputNonce((n) => n + 1);
    setActiveWorkspace('teacher');
  };

  if (authLoading) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center">
        <Loader2 className="w-8 h-8 text-blue-600 animate-spin" />
      </div>
    );
  }

  if (!currentUser) {
    return (
      <LoginScreen
        needsInitialSetup={needsInitialSetup}
        onAuthenticated={handleAuthenticated}
      />
    );
  }

  const perms = currentUser.permissions;

  const navItems: Array<{
    id: WorkspaceTab;
    label: string;
    shortLabel: string;
    icon: React.ReactNode;
    badge?: number;
  }> = [
    {
      id: 'teacher',
      label: 'Courses',
      shortLabel: 'Courses',
      icon: <GraduationCap className="w-4 h-4" />,
      badge: processedData?.questions.length,
    },
    ...(perms.canRunAi
      ? [
          {
            id: 'translator' as WorkspaceTab,
            label: 'Translate',
            shortLabel: 'Translate',
            icon: <Languages className="w-4 h-4" />,
          },
        ]
      : []),
    {
      id: 'glossary',
      label: 'Word Bank',
      shortLabel: 'Words',
      icon: <BookMarked className="w-4 h-4" />,
      badge: stats?.glossaryCount,
    },
    {
      id: 'storage',
      label: 'Database',
      shortLabel: 'DB',
      icon: <Database className="w-4 h-4" />,
      badge: stats ? stats.memoryCount + stats.mcqSolutionsCount : undefined,
    },
    {
      id: 'settings',
      label: perms.canManageUsers ? 'Admin & Settings' : 'Settings',
      shortLabel: 'Settings',
      icon: <Settings className="w-4 h-4" />,
    },
  ];

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col font-sans">
      {/* Minimalist Top Bar */}
      <header className="bg-white/95 backdrop-blur-md border-b border-slate-200 sticky top-0 z-40">
        <div className="max-w-7xl mx-auto px-3 sm:px-6 h-14 flex items-center justify-between gap-3">
          {/* Brand */}
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="bg-blue-600 p-1.5 rounded-xl shadow-xs shrink-0">
              <BookOpen className="text-white w-4 h-4" />
            </div>
            <span className="text-sm sm:text-base font-black text-slate-900 tracking-tight truncate">
              SME <span className="text-blue-600">NCERT</span>
            </span>
          </div>

          {/* Desktop Navigation Pills */}
          <nav className="hidden md:flex items-center gap-1 bg-slate-100 p-1 rounded-xl">
            {navItems.map((item) => {
              const active = activeWorkspace === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActiveWorkspace(item.id)}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition-all ${
                    active
                      ? 'bg-white text-blue-700 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {item.icon}
                  <span>{item.label}</span>
                  {typeof item.badge === 'number' && item.badge > 0 && (
                    <span
                      className={`px-1.5 py-0.2 rounded-full text-[10px] font-black ${
                        active ? 'bg-blue-100 text-blue-800' : 'bg-slate-200 text-slate-700'
                      }`}
                    >
                      {item.badge}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>

          {/* Compact Right Status */}
          <div className="flex items-center gap-2 shrink-0">
            {installPrompt && !isStandalonePwa && (
              <button
                type="button"
                onClick={handleTriggerInstall}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-bold"
              >
                <Download className="w-3 h-3" />
                <span className="hidden sm:inline">Install App</span>
              </button>
            )}

            <span className="hidden sm:inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 text-[11px] font-bold">
              <Zap className="w-3 h-3" />
              {stats?.totalCacheHits ?? 0}
            </span>

            {perms.canManageSettings && (
              <button
                type="button"
                onClick={() => setActiveWorkspace('settings')}
                className={`hidden md:inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-bold border transition-colors ${
                  stats?.apiKeyConfigured
                    ? 'bg-blue-50 text-blue-700 border-blue-200'
                    : 'bg-amber-50 text-amber-800 border-amber-300'
                }`}
                title="Open Settings"
              >
                <span
                  className={`w-2 h-2 rounded-full ${
                    stats?.apiKeyConfigured ? 'bg-emerald-500' : 'bg-amber-500'
                  }`}
                />
                {stats?.apiKeyConfigured ? 'API Ready' : 'Setup API'}
              </button>
            )}

            <span
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-slate-100 text-slate-700 border border-slate-200 text-[11px] font-bold"
              title={`Signed in as ${currentUser.displayName} (@${currentUser.username})`}
            >
              <UserCheck className="w-3 h-3 text-blue-600" />
              <span className="hidden sm:inline max-w-[100px] truncate">{currentUser.displayName}</span>
              <span className="text-[10px] uppercase text-indigo-700 font-black">
                {currentUser.role.replace('_', ' ')}
              </span>
            </span>

            <button
              type="button"
              onClick={handleLogout}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-white hover:bg-red-50 text-slate-600 hover:text-red-700 border border-slate-200 text-[11px] font-bold transition-colors"
              title="Sign Out"
            >
              <LogOut className="w-3 h-3" />
              <span className="hidden sm:inline">Logout</span>
            </button>
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1 max-w-7xl mx-auto w-full p-3 sm:p-5 md:p-6 pb-24 md:pb-8">
        {activeWorkspace === 'teacher' && (
          <TeacherWorkspaceTab
            processedData={processedData}
            setProcessedData={setProcessedData}
            onDataChanged={refreshStats}
            openOutputNonce={openOutputNonce}
            activeModel={stats?.activeModel}
            availableModels={stats?.availableModels}
            permissions={perms}
          />
        )}

        {activeWorkspace === 'translator' && perms.canRunAi && (
          <InstantTranslatorTab
            onDataChanged={refreshStats}
            onOpenMcqBatch={handleLoadBatchInStudio}
            activeModel={stats?.activeModel}
            availableModels={stats?.availableModels}
          />
        )}

        {activeWorkspace === 'glossary' && (
          <GlossaryTab
            onDataChanged={refreshStats}
            canApproveGlossary={perms.canApproveGlossary}
          />
        )}

        {activeWorkspace === 'storage' && (
          <StorageDashboardTab
            stats={stats}
            onLoadBatchInStudio={handleLoadBatchInStudio}
            onDataChanged={refreshStats}
          />
        )}

        {activeWorkspace === 'settings' && (
          <SettingsTab
            stats={stats}
            onStatsUpdated={(next) => setStats(next)}
            installPrompt={installPrompt}
            onTriggerInstall={handleTriggerInstall}
            isStandalonePwa={isStandalonePwa}
            currentUser={currentUser}
            onCurrentUserUpdated={(next) => setCurrentUser(next)}
          />
        )}
      </main>

      {/* Mobile Bottom App Navigation Bar (PWA / Mobile Friendly) */}
      <nav className="md:hidden fixed bottom-0 inset-x-0 z-40 bg-white/95 backdrop-blur-md border-t border-slate-200 px-1 py-1.5 flex items-center justify-around">
        {navItems.map((item) => {
          const active = activeWorkspace === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setActiveWorkspace(item.id)}
              className={`flex flex-col items-center justify-center gap-0.5 px-2 py-1 rounded-xl min-w-[56px] transition-colors ${
                active ? 'text-blue-600 bg-blue-50/70' : 'text-slate-500'
              }`}
            >
              {item.icon}
              <span className="text-[10px] font-bold leading-none">{item.shortLabel}</span>
            </button>
          );
        })}
      </nav>
    </div>
  );
};

export default App;
