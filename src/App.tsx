import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Check,
  Home,
  Loader2,
  Plus,
  Receipt,
  RefreshCw,
  Settings,
  Users,
  X,
} from 'lucide-react';
import {
  AuditLogEntry,
  Expense,
  KinLedgerData,
  Member,
  NavTab,
  PendingDriveWrite,
} from './types/kinledger';
import {
  AuthProviderMode,
  GoogleSessionUser,
  clearInMemoryToken,
  getAccessToken,
  googleSignIn,
  googleSignOut,
  initAuth,
} from './services/googleAuth';
import {
  DriveApiError,
  bootstrapDriveFileIdFromUrl,
  clearLinkedFileId,
  createEmptyLedgerOnDrive,
  getLastSyncedAt,
  loadCachedLedger,
  pullLedgerFromDrive,
  pushLedgerWithMerge,
  saveLinkedFileId,
} from './services/driveSync';
import { getCurrentMonthISO } from './utils/finance';
import { generateId } from './utils/crypto';
import { AuthGate } from './components/AuthGate';
import { ConfirmDriveWriteModal } from './components/ConfirmDriveWriteModal';
import { HomeDashboard } from './components/HomeDashboard';
import { ExpensesLedger } from './components/ExpensesLedger';
import { ExpenseFormModal } from './components/ExpenseFormModal';
import { MembersScreen } from './components/MembersScreen';
import { SettingsScreen } from './components/SettingsScreen';
import { OfflineBanner } from './components/PWAInstallButton';

const THEME_STORAGE_KEY = 'kinledger_theme';
const REMEMBERED_MEMBER_KEY = 'kinledger_remembered_member_id';

export default function App() {
  // Theme state (Light / Dark)
  const [theme, setTheme] = useState<'light' | 'dark'>(() => {
    if (typeof window === 'undefined') return 'light';
    const stored = localStorage.getItem(THEME_STORAGE_KEY);
    if (stored === 'dark' || stored === 'light') return stored;
    return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  });

  useEffect(() => {
    const root = document.documentElement;
    if (theme === 'dark') {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
    localStorage.setItem(THEME_STORAGE_KEY, theme);
    const metaTheme = document.querySelector('meta[name="theme-color"]');
    if (metaTheme) {
      metaTheme.setAttribute('content', theme === 'dark' ? '#0B0F14' : '#0F766E');
    }
  }, [theme]);

  // Automatic fileId linking from URL hash/query on launch
  const [autoLinkedFromUrl, setAutoLinkedFromUrl] = useState(false);
  const [linkedFileId, setLinkedFileId] = useState<string | null>(() => {
    const hadUrlFileId =
      typeof window !== 'undefined' &&
      (/[?#&](?:fileId|fileid)=/i.test(window.location.hash) ||
        /[?&](?:fileId|fileid)=/i.test(window.location.search));
    const resolved = bootstrapDriveFileIdFromUrl();
    if (hadUrlFileId && resolved) {
      // Mark asynchronously after initial state
      queueMicrotask(() => setAutoLinkedFromUrl(true));
    }
    return resolved;
  });

  // Google Auth state (access token held strictly in memory)
  const [isCheckingAuth, setIsCheckingAuth] = useState(true);
  const [googleUser, setGoogleUser] = useState<GoogleSessionUser | null>(null);
  const [accessToken, setAccessToken] = useState<string | null>(null);
  const [isSigningIn, setIsSigningIn] = useState(false);
  const [authNotice, setAuthNotice] = useState<string | null>(null);

  // Ledger & Member session state
  const [ledger, setLedger] = useState<KinLedgerData | null>(null);
  const [isLoadingFile, setIsLoadingFile] = useState(false);
  const [activeMember, setActiveMember] = useState<Member | null>(null);
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(() => getLastSyncedAt());
  const [isSyncing, setIsSyncing] = useState(false);
  const [justSynced, setJustSynced] = useState(false);
  const [syncError, setSyncError] = useState<string | null>(null);
  const lastVisibilitySyncRef = useRef<number>(0);

  // Navigation & Shared UI state
  const [activeTab, setActiveTab] = useState<NavTab>('home');
  const [selectedMonth, setSelectedMonth] = useState<string>(getCurrentMonthISO());
  const [showExpenseForm, setShowExpenseForm] = useState(false);
  const [editingExpense, setEditingExpense] = useState<Expense | null>(null);
  const [presetCategory, setPresetCategory] = useState<string | undefined>(undefined);

  // Explicit Google Drive write confirmation modal state
  const [pendingWrite, setPendingWrite] = useState<PendingDriveWrite | null>(null);
  const [isWritingDrive, setIsWritingDrive] = useState(false);
  const [writeError, setWriteError] = useState<string | null>(null);

  // Initialize Firebase auth state listener
  useEffect(() => {
    const unsub = initAuth(
      (user, token) => {
        setGoogleUser(user);
        setAccessToken(token);
        setIsCheckingAuth(false);
      },
      () => {
        setGoogleUser(null);
        setAccessToken(null);
        setIsCheckingAuth(false);
      }
    );
    return unsub;
  }, []);

  const handleAuthExpired = useCallback((message?: string) => {
    clearInMemoryToken();
    setAccessToken(null);
    setGoogleUser(null);
    setPendingWrite(null);
    setAuthNotice(message || 'Your Google Drive session expired. Sign in again to continue syncing.');
  }, []);

  const hydrateMemberSessionIfRemembered = useCallback((data: KinLedgerData) => {
    const rememberedId = localStorage.getItem(REMEMBERED_MEMBER_KEY);
    if (!rememberedId) return;
    const found = data.members.find(
      (m) => m.id === rememberedId && m.passwordHash != null && m.inviteStatus !== 'DISABLED'
    );
    if (found) {
      setActiveMember(found);
    }
  }, []);

  const pullSharedFile = useCallback(
    async (fileId: string, token: string) => {
      setIsLoadingFile(true);
      setSyncError(null);
      setAuthNotice(null);
      try {
        const data = await pullLedgerFromDrive(fileId, token);
        setLedger(data);
        setLastSyncedAt(getLastSyncedAt());
        hydrateMemberSessionIfRemembered(data);
        return data;
      } catch (err) {
        if (err instanceof DriveApiError && err.status === 401) {
          handleAuthExpired(err.message);
          return null;
        }
        // Fallback to cached ledger ONLY when offline
        if (!navigator.onLine) {
          const cached = loadCachedLedger();
          if (cached) {
            setLedger(cached);
            hydrateMemberSessionIfRemembered(cached);
            return cached;
          }
        }
        const msg = err instanceof Error ? err.message : 'Unable to load the linked KinLedger file.';
        setSyncError(msg);
        setAuthNotice(msg);
        throw err;
      } finally {
        setIsLoadingFile(false);
      }
    },
    [handleAuthExpired, hydrateMemberSessionIfRemembered]
  );

  const lastAutoPullKeyRef = useRef<string | null>(null);

  // Automatically pull file once per (accessToken, linkedFileId) pair to avoid retry loops on 403/404
  useEffect(() => {
    if (!accessToken || !linkedFileId) {
      lastAutoPullKeyRef.current = null;
      return;
    }
    const pullKey = `${accessToken.slice(0, 12)}::${linkedFileId}`;
    if (!ledger && !isLoadingFile && lastAutoPullKeyRef.current !== pullKey) {
      lastAutoPullKeyRef.current = pullKey;
      pullSharedFile(linkedFileId, accessToken).catch(() => {
        // Exact HTTP status/message is displayed in authNotice
      });
    }
  }, [accessToken, linkedFileId, ledger, isLoadingFile, pullSharedFile]);

  const handleRetryLoadFile = async () => {
    const token = getAccessToken() || accessToken;
    if (!token || !linkedFileId) {
      handleAuthExpired();
      return;
    }
    await pullSharedFile(linkedFileId, token).catch(() => {
      // Exact HTTP status/message is displayed in authNotice
    });
  };

  const handleGoogleSignIn = async (mode?: AuthProviderMode) => {
    setIsSigningIn(true);
    setAuthNotice(null);
    try {
      const result = await googleSignIn(mode);
      setGoogleUser(result.user);
      setAccessToken(result.accessToken);
      if (linkedFileId) {
        lastAutoPullKeyRef.current = `${result.accessToken.slice(0, 12)}::${linkedFileId}`;
        await pullSharedFile(linkedFileId, result.accessToken);
      }
    } catch (err) {
      setAuthNotice(
        err instanceof Error
          ? err.message
          : 'Google sign-in was cancelled or blocked. Allow pop-ups and try again.'
      );
    } finally {
      setIsSigningIn(false);
    }
  };

  const handleLinkFileId = async (fileId: string) => {
    if (!accessToken) {
      handleAuthExpired();
      return;
    }
    const data = await pullSharedFile(fileId, accessToken);
    if (data) {
      saveLinkedFileId(fileId);
      setLinkedFileId(fileId);
    }
  };

  const handleCreateEmptyLedger = async (householdName: string, currency: string) => {
    if (!accessToken || !googleUser) {
      handleAuthExpired();
      return;
    }
    const created = await createEmptyLedgerOnDrive(
      accessToken,
      googleUser.email,
      googleUser.displayName,
      householdName,
      currency
    );
    setLinkedFileId(created.fileId);
    setLedger(created.ledger);
    setLastSyncedAt(getLastSyncedAt());
  };

  const handleRequestDriveWrite = useCallback((write: PendingDriveWrite) => {
    setWriteError(null);
    setPendingWrite(write);
  }, []);

  const handleConfirmDriveWrite = async () => {
    if (!pendingWrite) return;
    const token = getAccessToken() || accessToken;
    if (!token || !linkedFileId) {
      handleAuthExpired();
      return;
    }
    setIsWritingDrive(true);
    setWriteError(null);
    try {
      const merged = await pushLedgerWithMerge(linkedFileId, token, pendingWrite.mutate);
      setLedger(merged);
      setLastSyncedAt(getLastSyncedAt());

      // Keep activeMember synchronized with latest merged data
      if (activeMember) {
        const refreshed = merged.members.find((m) => m.id === activeMember.id);
        if (refreshed) setActiveMember(refreshed);
      }

      const callback = pendingWrite.onSuccess;
      setPendingWrite(null);
      callback?.(merged);
    } catch (err) {
      if (err instanceof DriveApiError && err.status === 401) {
        handleAuthExpired(err.message);
        return;
      }
      setWriteError(err instanceof Error ? err.message : 'Failed to write changes to Google Drive.');
    } finally {
      setIsWritingDrive(false);
    }
  };

  const handleActivateFirstLoginMember = async (member: Member, passwordHash: string) => {
    const nowIso = new Date().toISOString();
    return new Promise<void>((resolve) => {
      handleRequestDriveWrite({
        title: 'Activate Member Account',
        description: `Save your encrypted password hash and set your invite status to ACTIVE in the shared Google Drive ledger.`,
        details: [
          `Member: ${member.name} (${member.email})`,
          'Status change: INVITED -> ACTIVE',
        ],
        confirmLabel: 'Activate & Save',
        mutate: (remote) => {
          const target = remote.members.find((m) => m.id === member.id) || member;
          const updatedMember: Member = {
            ...target,
            passwordHash,
            inviteStatus: 'ACTIVE',
            updatedAt: nowIso,
          };
          const audit: AuditLogEntry = {
            id: generateId('aud'),
            timestamp: nowIso,
            actorEmail: member.email,
            actorName: member.name,
            action: 'MEMBER_ACTIVATED',
            entityType: 'MEMBER',
            entityId: member.id,
            summary: `${member.name} completed first-login password setup and became ACTIVE`,
            before: { inviteStatus: target.inviteStatus, hasPassword: false },
            after: { inviteStatus: 'ACTIVE', hasPassword: true },
          };
          return {
            ...remote,
            members: remote.members.map((m) => (m.id === member.id ? updatedMember : m)),
            auditLogs: [audit, ...remote.auditLogs],
          };
        },
        onSuccess: (merged) => {
          const activated = merged.members.find((m) => m.id === member.id);
          if (activated) {
            localStorage.setItem(REMEMBERED_MEMBER_KEY, activated.id);
            setActiveMember(activated);
          }
          resolve();
        },
      });
    });
  };

  const handleMemberAuthenticated = (member: Member, keepLoggedIn: boolean) => {
    if (keepLoggedIn) {
      localStorage.setItem(REMEMBERED_MEMBER_KEY, member.id);
    } else {
      localStorage.removeItem(REMEMBERED_MEMBER_KEY);
    }
    setActiveMember(member);
  };

  const handleManualSync = useCallback(async () => {
    const token = getAccessToken() || accessToken;
    if (!token || !linkedFileId) {
      handleAuthExpired();
      return;
    }
    setIsSyncing(true);
    setSyncError(null);
    try {
      const fresh = await pullLedgerFromDrive(linkedFileId, token);
      setLedger(fresh);
      setLastSyncedAt(getLastSyncedAt());
      setJustSynced(true);
      window.setTimeout(() => setJustSynced(false), 2000);
      if (activeMember) {
        const refreshed = fresh.members.find((m) => m.id === activeMember.id);
        if (refreshed) setActiveMember(refreshed);
      }
    } catch (err) {
      if (err instanceof DriveApiError && err.status === 401) {
        handleAuthExpired(err.message);
        return;
      }
      setSyncError(err instanceof Error ? err.message : 'Manual sync failed.');
    } finally {
      setIsSyncing(false);
    }
  }, [accessToken, linkedFileId, activeMember, handleAuthExpired]);

  // Force a fresh Google Drive read whenever returning to the app from Android or another tab
  useEffect(() => {
    if (!accessToken || !linkedFileId || !ledger || !activeMember) return;

    const handleVisibilityRefresh = () => {
      if (document.visibilityState !== 'visible') return;
      if (isSyncing || isWritingDrive || pendingWrite || showExpenseForm) return;
      const now = Date.now();
      if (now - lastVisibilitySyncRef.current < 3000) return;
      lastVisibilitySyncRef.current = now;
      handleManualSync();
    };

    document.addEventListener('visibilitychange', handleVisibilityRefresh);
    return () => document.removeEventListener('visibilitychange', handleVisibilityRefresh);
  }, [
    accessToken,
    linkedFileId,
    ledger,
    activeMember,
    isSyncing,
    isWritingDrive,
    pendingWrite,
    showExpenseForm,
    handleManualSync,
  ]);

  const handleSwitchMember = () => {
    localStorage.removeItem(REMEMBERED_MEMBER_KEY);
    setActiveMember(null);
  };

  const handleSwitchFile = () => {
    clearLinkedFileId();
    localStorage.removeItem(REMEMBERED_MEMBER_KEY);
    setLinkedFileId(null);
    setLedger(null);
    setActiveMember(null);
    setAutoLinkedFromUrl(false);
  };

  const handleSignOut = async () => {
    await googleSignOut();
    localStorage.removeItem(REMEMBERED_MEMBER_KEY);
    setGoogleUser(null);
    setAccessToken(null);
    setLedger(null);
    setActiveMember(null);
    setPendingWrite(null);
  };

  const openAddExpense = (category?: string) => {
    setEditingExpense(null);
    setPresetCategory(category);
    setShowExpenseForm(true);
  };

  const openEditExpense = (expense: Expense) => {
    setEditingExpense(expense);
    setPresetCategory(undefined);
    setShowExpenseForm(true);
  };

  // Loading spinner while checking initial auth
  if (isCheckingAuth) {
    return (
      <div className="min-h-dvh flex items-center justify-center bg-[#F7F8FA] dark:bg-[#0B0F14]">
        <Loader2 className="w-7 h-7 animate-spin text-teal-700 dark:text-teal-400" />
      </div>
    );
  }

  // Gate behind Google Drive Auth -> File Linking -> Member Login / First-Login Invite Flow
  if (!accessToken || !linkedFileId || !ledger || !activeMember) {
    const stage: 'google_signin' | 'select_file' | 'loading_file' | 'member_login' = !accessToken
      ? 'google_signin'
      : !linkedFileId
      ? 'select_file'
      : !ledger
      ? 'loading_file'
      : 'member_login';

    return (
      <>
        <OfflineBanner />
        <AuthGate
          stage={stage}
          googleUser={googleUser}
          accessToken={accessToken}
          linkedFileId={linkedFileId}
          autoLinkedFromUrl={autoLinkedFromUrl}
          ledger={ledger}
          isSigningIn={isSigningIn}
          isLoadingFile={isLoadingFile}
          notice={authNotice}
          onGoogleSignIn={handleGoogleSignIn}
          onGoogleSignOut={handleSignOut}
          onLinkFileId={handleLinkFileId}
          onRetryLoadFile={handleRetryLoadFile}
          onCreateEmptyLedger={handleCreateEmptyLedger}
          onChangeFile={handleSwitchFile}
          onActivateFirstLoginMember={handleActivateFirstLoginMember}
          onMemberAuthenticated={handleMemberAuthenticated}
        />
        <ConfirmDriveWriteModal
          pending={pendingWrite}
          isSubmitting={isWritingDrive}
          error={writeError}
          onConfirm={handleConfirmDriveWrite}
          onCancel={() => {
            setPendingWrite(null);
            setWriteError(null);
          }}
        />
      </>
    );
  }

  const pageTitle =
    activeTab === 'home'
      ? ledger.householdName
      : activeTab === 'expenses'
      ? 'Expenses Ledger'
      : activeTab === 'members'
      ? 'Members & Balances'
      : 'Settings';

  return (
    <div className="min-h-dvh flex flex-col bg-[#F7F8FA] dark:bg-[#0B0F14] text-slate-900 dark:text-slate-100">
      <OfflineBanner />

      {/* Compact Top App Bar (52px tall -> keeps total sticky mobile bars <= 15% height) */}
      <header className="sticky top-0 z-30 h-[52px] bg-white/90 dark:bg-[#0B0F14]/90 backdrop-blur-md border-b border-slate-200 dark:border-slate-800/90">
        <div className="max-w-5xl mx-auto h-full px-4 flex items-center justify-between gap-4">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="font-display text-base font-extrabold tracking-tight text-teal-800 dark:text-teal-400 whitespace-nowrap shrink-0">
              KinLedger
            </span>
            <span className="text-slate-300 dark:text-slate-700" aria-hidden="true">
              /
            </span>
            <h1 className="text-sm font-semibold text-slate-800 dark:text-slate-200 truncate">
              {pageTitle}
            </h1>
          </div>

          {/* Desktop Inline Nav Links */}
          <nav className="hidden md:flex items-center gap-6 text-sm font-medium text-slate-600 dark:text-slate-400">
            <button
              type="button"
              onClick={() => setActiveTab('home')}
              className={`whitespace-nowrap shrink-0 transition-colors ${
                activeTab === 'home'
                  ? 'text-teal-800 dark:text-teal-400 font-semibold'
                  : 'hover:text-slate-900 dark:hover:text-slate-100'
              }`}
            >
              Home
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('expenses')}
              className={`whitespace-nowrap shrink-0 transition-colors ${
                activeTab === 'expenses'
                  ? 'text-teal-800 dark:text-teal-400 font-semibold'
                  : 'hover:text-slate-900 dark:hover:text-slate-100'
              }`}
            >
              Expenses
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('members')}
              className={`whitespace-nowrap shrink-0 transition-colors ${
                activeTab === 'members'
                  ? 'text-teal-800 dark:text-teal-400 font-semibold'
                  : 'hover:text-slate-900 dark:hover:text-slate-100'
              }`}
            >
              Members
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('settings')}
              className={`whitespace-nowrap shrink-0 transition-colors ${
                activeTab === 'settings'
                  ? 'text-teal-800 dark:text-teal-400 font-semibold'
                  : 'hover:text-slate-900 dark:hover:text-slate-100'
              }`}
            >
              Settings
            </button>
          </nav>

          {/* Primary Top Action: Compact Sync / Refresh button + Add Expense (desktop) */}
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handleManualSync}
              disabled={isSyncing}
              className={`min-h-[36px] px-2.5 rounded-xl border text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition disabled:opacity-60 ${
                justSynced
                  ? 'border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300'
                  : 'border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-900/70 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
              aria-label="Sync with Google Drive now"
              title="Fetch latest JSON from Google Drive"
            >
              {justSynced && !isSyncing ? (
                <Check className="w-3.5 h-3.5 shrink-0" />
              ) : (
                <RefreshCw
                  className={`w-3.5 h-3.5 shrink-0 ${
                    isSyncing ? 'animate-spin text-teal-700 dark:text-teal-400' : ''
                  }`}
                />
              )}
              <span>{isSyncing ? 'Syncing…' : justSynced ? 'Synced' : 'Sync'}</span>
            </button>
            <button
              type="button"
              onClick={() => openAddExpense()}
              className="hidden md:inline-flex items-center gap-1.5 min-h-[36px] px-3.5 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-xs font-semibold whitespace-nowrap shrink-0 transition"
            >
              <Plus className="w-4 h-4" />
              <span>Add Expense</span>
            </button>
          </div>
        </div>
      </header>

      {/* Inline Sync Error Banner (visible across all tabs if a manual/background refresh fails) */}
      {syncError && (
        <div className="bg-rose-50 dark:bg-rose-950/60 border-b border-rose-200 dark:border-rose-900 px-4 py-2">
          <div className="max-w-5xl mx-auto flex items-start justify-between gap-3 text-xs text-rose-800 dark:text-rose-200">
            <span className="font-numeric break-words">{syncError}</span>
            <button
              type="button"
              onClick={() => setSyncError(null)}
              className="p-1 -mr-1 rounded-lg hover:bg-rose-100 dark:hover:bg-rose-900/60 shrink-0"
              aria-label="Dismiss sync error"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* Main Scrollable Content */}
      <main className="flex-1 w-full max-w-5xl mx-auto px-4 pt-5 pb-24 md:pb-10">
        {activeTab === 'home' && (
          <HomeDashboard
            ledger={ledger}
            activeMember={activeMember}
            selectedMonth={selectedMonth}
            onSelectMonth={setSelectedMonth}
            onRequestDriveWrite={handleRequestDriveWrite}
            onOpenAddExpense={openAddExpense}
            onViewExpensesForMonth={() => setActiveTab('expenses')}
          />
        )}

        {activeTab === 'expenses' && (
          <ExpensesLedger
            ledger={ledger}
            activeMember={activeMember}
            selectedMonth={selectedMonth}
            onSelectMonth={setSelectedMonth}
            onRequestDriveWrite={handleRequestDriveWrite}
            onAddExpense={() => openAddExpense()}
            onEditExpense={openEditExpense}
          />
        )}

        {activeTab === 'members' && (
          <MembersScreen
            ledger={ledger}
            activeMember={activeMember}
            linkedFileId={linkedFileId}
            selectedMonth={selectedMonth}
            onSelectMonth={setSelectedMonth}
            onRequestDriveWrite={handleRequestDriveWrite}
          />
        )}

        {activeTab === 'settings' && (
          <SettingsScreen
            ledger={ledger}
            activeMember={activeMember}
            linkedFileId={linkedFileId}
            lastSyncedAt={lastSyncedAt}
            isSyncing={isSyncing}
            syncError={syncError}
            theme={theme}
            onToggleTheme={setTheme}
            onSyncNow={handleManualSync}
            onSwitchMember={handleSwitchMember}
            onSwitchFile={handleSwitchFile}
            onSignOut={handleSignOut}
          />
        )}
      </main>

      {/* 5-Tab Mobile Bottom Navigation: Home | Expenses | [+] Add Expense | Members | Settings */}
      <nav
        aria-label="Primary mobile navigation"
        className="md:hidden fixed bottom-0 left-0 right-0 z-40 bg-white/95 dark:bg-[#0F151D]/95 backdrop-blur-md border-t border-slate-200 dark:border-slate-800 pb-safe"
      >
        <div className="grid grid-cols-5 items-center h-16 max-w-lg mx-auto px-1">
          <button
            type="button"
            onClick={() => setActiveTab('home')}
            className={`min-h-[48px] flex flex-col items-center justify-center gap-0.5 transition-colors ${
              activeTab === 'home'
                ? 'text-teal-700 dark:text-teal-400'
                : 'text-slate-500 dark:text-slate-400'
            }`}
          >
            <Home className="w-5 h-5" />
            <span className="text-[10px] font-semibold tracking-tight whitespace-nowrap">Home</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('expenses')}
            className={`min-h-[48px] flex flex-col items-center justify-center gap-0.5 transition-colors ${
              activeTab === 'expenses'
                ? 'text-teal-700 dark:text-teal-400'
                : 'text-slate-500 dark:text-slate-400'
            }`}
          >
            <Receipt className="w-5 h-5" />
            <span className="text-[10px] font-semibold tracking-tight whitespace-nowrap">Expenses</span>
          </button>

          {/* Center [+] Add Expense CTA */}
          <div className="flex items-center justify-center">
            <button
              type="button"
              onClick={() => openAddExpense()}
              aria-label="Add Expense"
              className="w-12 h-12 rounded-2xl bg-teal-700 hover:bg-teal-800 active:scale-95 text-white flex items-center justify-center shadow-md shadow-teal-900/20 transition"
            >
              <Plus className="w-6 h-6" />
            </button>
          </div>

          <button
            type="button"
            onClick={() => setActiveTab('members')}
            className={`min-h-[48px] flex flex-col items-center justify-center gap-0.5 transition-colors ${
              activeTab === 'members'
                ? 'text-teal-700 dark:text-teal-400'
                : 'text-slate-500 dark:text-slate-400'
            }`}
          >
            <Users className="w-5 h-5" />
            <span className="text-[10px] font-semibold tracking-tight whitespace-nowrap">Members</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('settings')}
            className={`min-h-[48px] flex flex-col items-center justify-center gap-0.5 transition-colors ${
              activeTab === 'settings'
                ? 'text-teal-700 dark:text-teal-400'
                : 'text-slate-500 dark:text-slate-400'
            }`}
          >
            <Settings className="w-5 h-5" />
            <span className="text-[10px] font-semibold tracking-tight whitespace-nowrap">Settings</span>
          </button>
        </div>
      </nav>

      {/* Add / Edit Expense Modal */}
      <ExpenseFormModal
        isOpen={showExpenseForm}
        ledger={ledger}
        activeMember={activeMember}
        editingExpense={editingExpense}
        presetCategory={presetCategory}
        onClose={() => {
          setShowExpenseForm(false);
          setEditingExpense(null);
          setPresetCategory(undefined);
        }}
        onRequestDriveWrite={handleRequestDriveWrite}
      />

      {/* Explicit Google Drive Write Confirmation Modal */}
      <ConfirmDriveWriteModal
        pending={pendingWrite}
        isSubmitting={isWritingDrive}
        error={writeError}
        onConfirm={handleConfirmDriveWrite}
        onCancel={() => {
          setPendingWrite(null);
          setWriteError(null);
        }}
      />
    </div>
  );
}
