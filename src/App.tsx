import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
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
  DRIVE_WORKSPACE_FILENAME,
  HouseholdMember,
  INVITE_STATUS_ACTIVE,
  NavTab,
  PendingDriveWrite,
  Transaction,
  WorkspaceSnapshot,
  nowUtcIso,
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
  createEmptyWorkspaceOnDrive,
  getLastSyncedAt,
  grantDriveEditorAccess,
  pullWorkspaceFromDrive,
  pushWorkspaceWithMerge,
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
  const [hasLocalThemeOverride, setHasLocalThemeOverride] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    const stored = localStorage.getItem(THEME_STORAGE_KEY);
    return stored === 'dark' || stored === 'light';
  });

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
    const metaTheme = document.querySelector('meta[name="theme-color"]');
    if (metaTheme) {
      metaTheme.setAttribute('content', theme === 'dark' ? '#0B0F14' : '#0F766E');
    }
  }, [theme]);

  const handleToggleTheme = (next: 'light' | 'dark') => {
    setHasLocalThemeOverride(true);
    localStorage.setItem(THEME_STORAGE_KEY, next);
    setTheme(next);
  };

  // Automatic fileId linking from URL hash/query on launch
  const [autoLinkedFromUrl, setAutoLinkedFromUrl] = useState(false);
  const [linkedFileId, setLinkedFileId] = useState<string | null>(() => {
    const hadUrlFileId =
      typeof window !== 'undefined' &&
      (/[?#&](?:fileId|fileid)=/i.test(window.location.hash) ||
        /[?&](?:fileId|fileid)=/i.test(window.location.search));
    const resolved = bootstrapDriveFileIdFromUrl();
    if (hadUrlFileId && resolved) {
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

  // Workspace & Member session state (zero localStorage ledger caching)
  const [workspace, setWorkspace] = useState<WorkspaceSnapshot | null>(null);
  const [schemaWarnings, setSchemaWarnings] = useState<string[]>([]);
  const [warningsDismissed, setWarningsDismissed] = useState(false);
  const [isLoadingFile, setIsLoadingFile] = useState(false);
  const [activeMember, setActiveMember] = useState<HouseholdMember | null>(null);
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(() => getLastSyncedAt());
  const [isSyncing, setIsSyncing] = useState(false);
  const [justSynced, setJustSynced] = useState(false);
  const [syncError, setSyncError] = useState<string | null>(null);
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const lastFocusSyncRef = useRef<number>(0);

  // Navigation & Shared UI state
  const [activeTab, setActiveTab] = useState<NavTab>('home');
  const [selectedMonth, setSelectedMonth] = useState<string>(getCurrentMonthISO());
  const [showExpenseForm, setShowExpenseForm] = useState(false);
  const [editingTransaction, setEditingTransaction] = useState<Transaction | null>(null);
  const [presetCategoryId, setPresetCategoryId] = useState<string | undefined>(undefined);

  // Explicit Google Drive write / permission confirmation modal state
  const [pendingWrite, setPendingWrite] = useState<PendingDriveWrite | null>(null);
  const [pendingShareMember, setPendingShareMember] = useState<HouseholdMember | null>(null);
  const [isWritingDrive, setIsWritingDrive] = useState(false);
  const [writeError, setWriteError] = useState<string | null>(null);

  // Apply workspace themeMode default if user has no explicit local override
  useEffect(() => {
    if (!workspace || hasLocalThemeOverride) return;
    const mode = workspace.settings.themeMode;
    if (mode === 'DARK') {
      setTheme('dark');
    } else if (mode === 'LIGHT') {
      setTheme('light');
    }
  }, [workspace, hasLocalThemeOverride]);

  // Initialize Google auth state listener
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

  const showToast = useCallback((msg: string) => {
    setToastMessage(msg);
    window.setTimeout(() => {
      setToastMessage((prev) => (prev === msg ? null : prev));
    }, 3500);
  }, []);

  const handleAuthExpired = useCallback((message?: string) => {
    clearInMemoryToken();
    setAccessToken(null);
    setGoogleUser(null);
    setPendingWrite(null);
    setPendingShareMember(null);
    setAuthNotice(message || 'Your Google Drive session expired. Sign in again to continue syncing.');
  }, []);

  const hydrateMemberSessionIfRemembered = useCallback((data: WorkspaceSnapshot) => {
    const rememberedId = localStorage.getItem(REMEMBERED_MEMBER_KEY);
    if (!rememberedId) return;
    const found = data.members.find(
      (m) => m.id === rememberedId && m.isActive && m.passwordHash != null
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
        const loaded = await pullWorkspaceFromDrive(fileId, token);
        setWorkspace(loaded.snapshot);
        setSchemaWarnings(loaded.warnings);
        if (loaded.warnings.length > 0) setWarningsDismissed(false);
        setLastSyncedAt(getLastSyncedAt());
        hydrateMemberSessionIfRemembered(loaded.snapshot);
        return loaded.snapshot;
      } catch (err) {
        if (err instanceof DriveApiError && err.status === 401) {
          handleAuthExpired(err.message);
          return null;
        }
        const msg =
          err instanceof Error
            ? err.message
            : `Unable to load ${DRIVE_WORKSPACE_FILENAME} from Google Drive.`;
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

  // Automatically pull fresh file once per (accessToken, linkedFileId) pair
  useEffect(() => {
    if (!accessToken || !linkedFileId) {
      lastAutoPullKeyRef.current = null;
      return;
    }
    const pullKey = `${accessToken.slice(0, 12)}::${linkedFileId}`;
    if (!workspace && !isLoadingFile && lastAutoPullKeyRef.current !== pullKey) {
      lastAutoPullKeyRef.current = pullKey;
      pullSharedFile(linkedFileId, accessToken).catch(() => {
        // Exact HTTP status/message is shown in authNotice
      });
    }
  }, [accessToken, linkedFileId, workspace, isLoadingFile, pullSharedFile]);

  const handleRetryLoadFile = async () => {
    const token = getAccessToken() || accessToken;
    if (!token || !linkedFileId) {
      handleAuthExpired();
      return;
    }
    await pullSharedFile(linkedFileId, token).catch(() => {
      // Exact HTTP status/message is shown in authNotice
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

  const handleCreateEmptyWorkspace = async (currencyCode: string) => {
    if (!accessToken || !googleUser) {
      handleAuthExpired();
      return;
    }
    const created = await createEmptyWorkspaceOnDrive(
      accessToken,
      googleUser.email,
      googleUser.displayName,
      currencyCode
    );
    setLinkedFileId(created.fileId);
    setWorkspace(created.result.snapshot);
    setSchemaWarnings(created.result.warnings);
    setLastSyncedAt(getLastSyncedAt());
  };

  const handleRequestDriveWrite = useCallback((write: PendingDriveWrite) => {
    setWriteError(null);
    setPendingShareMember(null);
    setPendingWrite(write);
  }, []);

  const handleRequestGrantDriveAccess = useCallback((member: HouseholdMember) => {
    setWriteError(null);
    setPendingWrite(null);
    setPendingShareMember(member);
  }, []);

  const handleConfirmDriveAction = async () => {
    const token = getAccessToken() || accessToken;
    if (!token || !linkedFileId) {
      handleAuthExpired();
      return;
    }

    if (pendingShareMember) {
      setIsWritingDrive(true);
      setWriteError(null);
      try {
        await grantDriveEditorAccess(linkedFileId, token, pendingShareMember.email);
        const targetEmail = pendingShareMember.email;
        setPendingShareMember(null);
        showToast(`Granted Google Drive editor access to ${targetEmail}`);
      } catch (err) {
        if (err instanceof DriveApiError && err.status === 401) {
          handleAuthExpired(err.message);
          return;
        }
        setWriteError(
          err instanceof Error ? err.message : 'Failed to grant Google Drive editor access.'
        );
      } finally {
        setIsWritingDrive(false);
      }
      return;
    }

    if (!pendingWrite) return;
    setIsWritingDrive(true);
    setWriteError(null);
    try {
      const mergedLoaded = await pushWorkspaceWithMerge(linkedFileId, token, pendingWrite.mutate);
      setWorkspace(mergedLoaded.snapshot);
      setSchemaWarnings(mergedLoaded.warnings);
      setLastSyncedAt(getLastSyncedAt());

      if (activeMember) {
        const refreshed = mergedLoaded.snapshot.members.find((m) => m.id === activeMember.id);
        if (refreshed) setActiveMember(refreshed);
      }

      const callback = pendingWrite.onSuccess;
      setPendingWrite(null);
      callback?.(mergedLoaded.snapshot);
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

  const handleActivateFirstLoginMember = async (
    member: HouseholdMember,
    passwordHash: string
  ) => {
    return new Promise<void>((resolve) => {
      handleRequestDriveWrite({
        title: 'Activate Member Account',
        description: `Save your PBKDF2-SHA256 password hash and set your status to ACTIVE in ${DRIVE_WORKSPACE_FILENAME}.`,
        details: [
          `Member: ${member.name} (${member.email})`,
          `inviteStatus: ${member.inviteStatus} → ACTIVE`,
          'Password values are redacted in audit logs.',
        ],
        confirmLabel: 'Activate & Save',
        mutate: (remote) => {
          const nowUtc = nowUtcIso();
          const target = remote.members.find((m) => m.id === member.id) || member;
          const hadPassword = Boolean(target.passwordHash);
          const updatedMember: HouseholdMember = {
            ...target,
            passwordHash,
            inviteStatus: INVITE_STATUS_ACTIVE,
            lastModifiedAt: nowUtc,
          };
          const audit: AuditLogEntry = {
            id: generateId('aud'),
            timestamp: nowUtc,
            actorId: member.id,
            actorName: member.name,
            entityType: 'MEMBER',
            entityId: member.id,
            entitySummary: `${member.name} account activation`,
            action: 'UPDATE',
            changes: [
              {
                field: 'password',
                oldValue: hadPassword ? 'Set' : 'Not Set',
                newValue: 'Configured',
              },
              {
                field: 'inviteStatus',
                oldValue: target.inviteStatus,
                newValue: INVITE_STATUS_ACTIVE,
              },
            ],
            note: '',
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

  const handleMemberAuthenticated = (member: HouseholdMember, keepLoggedIn: boolean) => {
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
      const fresh = await pullWorkspaceFromDrive(linkedFileId, token);
      setWorkspace(fresh.snapshot);
      setSchemaWarnings(fresh.warnings);
      if (fresh.warnings.length > 0) setWarningsDismissed(false);
      setLastSyncedAt(getLastSyncedAt());
      setJustSynced(true);
      window.setTimeout(() => setJustSynced(false), 2000);
      if (activeMember) {
        const refreshed = fresh.snapshot.members.find((m) => m.id === activeMember.id);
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

  // Force a fresh Google Drive read on tab visibilitychange AND window focus (throttled 3s)
  useEffect(() => {
    if (!accessToken || !linkedFileId || !workspace || !activeMember) return;

    const triggerFreshPull = () => {
      if (document.visibilityState === 'hidden') return;
      if (isSyncing || isWritingDrive || pendingWrite || pendingShareMember || showExpenseForm) {
        return;
      }
      const now = Date.now();
      if (now - lastFocusSyncRef.current < 3000) return;
      lastFocusSyncRef.current = now;
      handleManualSync();
    };

    document.addEventListener('visibilitychange', triggerFreshPull);
    window.addEventListener('focus', triggerFreshPull);
    return () => {
      document.removeEventListener('visibilitychange', triggerFreshPull);
      window.removeEventListener('focus', triggerFreshPull);
    };
  }, [
    accessToken,
    linkedFileId,
    workspace,
    activeMember,
    isSyncing,
    isWritingDrive,
    pendingWrite,
    pendingShareMember,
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
    setWorkspace(null);
    setSchemaWarnings([]);
    setActiveMember(null);
    setAutoLinkedFromUrl(false);
  };

  const handleSignOut = async () => {
    await googleSignOut();
    localStorage.removeItem(REMEMBERED_MEMBER_KEY);
    setGoogleUser(null);
    setAccessToken(null);
    setWorkspace(null);
    setSchemaWarnings([]);
    setActiveMember(null);
    setPendingWrite(null);
    setPendingShareMember(null);
  };

  const openAddExpense = (categoryId?: string) => {
    setEditingTransaction(null);
    setPresetCategoryId(categoryId);
    setShowExpenseForm(true);
  };

  const openEditTransaction = (tx: Transaction) => {
    setEditingTransaction(tx);
    setPresetCategoryId(undefined);
    setShowExpenseForm(true);
  };

  // Build unified pending object for ConfirmDriveWriteModal (covers both JSON writes & Drive Editor sharing)
  const modalPending: PendingDriveWrite | null =
    pendingWrite ||
    (pendingShareMember
      ? {
          title: 'Grant Google Drive Editor Access',
          description: `Share ${DRIVE_WORKSPACE_FILENAME} directly in Google Drive with ${pendingShareMember.name} (${pendingShareMember.email}) as an Editor (writer) and send Google Drive's notification email.`,
          details: [
            `File ID: ${linkedFileId}`,
            `Recipient: ${pendingShareMember.email}`,
            'Permission: role = "writer", type = "user"',
          ],
          confirmLabel: 'Share Editor Access',
          mutate: (latest) => latest,
        }
      : null);

  if (isCheckingAuth) {
    return (
      <div className="min-h-dvh flex items-center justify-center bg-[#F7F8FA] dark:bg-[#0B0F14]">
        <Loader2 className="w-7 h-7 animate-spin text-teal-700 dark:text-teal-400" />
      </div>
    );
  }

  // Gate behind Google Drive Auth -> File Linking -> Member Login / First-Login Invite Flow
  if (!accessToken || !linkedFileId || !workspace || !activeMember) {
    const stage: 'google_signin' | 'select_file' | 'loading_file' | 'member_login' = !accessToken
      ? 'google_signin'
      : !linkedFileId
      ? 'select_file'
      : !workspace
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
          workspace={workspace}
          schemaWarnings={schemaWarnings}
          isSigningIn={isSigningIn}
          isLoadingFile={isLoadingFile}
          notice={authNotice}
          onGoogleSignIn={handleGoogleSignIn}
          onGoogleSignOut={handleSignOut}
          onLinkFileId={handleLinkFileId}
          onRetryLoadFile={handleRetryLoadFile}
          onCreateEmptyWorkspace={handleCreateEmptyWorkspace}
          onChangeFile={handleSwitchFile}
          onActivateFirstLoginMember={handleActivateFirstLoginMember}
          onMemberAuthenticated={handleMemberAuthenticated}
        />
        <ConfirmDriveWriteModal
          pending={modalPending}
          isSubmitting={isWritingDrive}
          error={writeError}
          onConfirm={handleConfirmDriveAction}
          onCancel={() => {
            setPendingWrite(null);
            setPendingShareMember(null);
            setWriteError(null);
          }}
        />
      </>
    );
  }

  const pageTitle =
    activeTab === 'home'
      ? 'Household Overview'
      : activeTab === 'expenses'
      ? 'Expenses Ledger'
      : activeTab === 'members'
      ? 'Members & Balances'
      : 'Settings';

  return (
    <div className="min-h-dvh flex flex-col bg-[#F7F8FA] dark:bg-[#0B0F14] text-slate-900 dark:text-slate-100">
      <OfflineBanner />

      {/* Compact Top App Bar */}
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
            {(['home', 'expenses', 'members', 'settings'] as const).map((tab) => (
              <button
                key={tab}
                type="button"
                onClick={() => setActiveTab(tab)}
                className={`whitespace-nowrap shrink-0 capitalize transition-colors ${
                  activeTab === tab
                    ? 'text-teal-800 dark:text-teal-400 font-semibold'
                    : 'hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                {tab}
              </button>
            ))}
          </nav>

          {/* Header Sync Button + Desktop Add Expense */}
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
              title="Fetch latest kinledger_workspace.json directly from Google Drive"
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

      {/* Loud Sync Error Banner */}
      {syncError && (
        <div className="bg-rose-50 dark:bg-rose-950/60 border-b border-rose-200 dark:border-rose-900 px-4 py-2.5">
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

      {/* Loud Schema Validation Warning Banner (never silent fallbacks) */}
      {schemaWarnings.length > 0 && !warningsDismissed && (
        <div className="bg-amber-50 dark:bg-amber-950/50 border-b border-amber-200 dark:border-amber-800 px-4 py-2.5">
          <div className="max-w-5xl mx-auto flex items-start justify-between gap-3 text-xs text-amber-900 dark:text-amber-200">
            <div className="space-y-1 min-w-0">
              <div className="font-semibold inline-flex items-center gap-1.5">
                <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                <span>
                  Schema validation notice ({schemaWarnings.length}{' '}
                  {schemaWarnings.length === 1 ? 'issue' : 'issues'} detected in Drive JSON)
                </span>
              </div>
              <ul className="list-disc pl-4 space-y-0.5 text-[11px] font-numeric">
                {schemaWarnings.slice(0, 5).map((w, i) => (
                  <li key={i} className="break-words">
                    {w}
                  </li>
                ))}
                {schemaWarnings.length > 5 && (
                  <li>+{schemaWarnings.length - 5} more warning(s)</li>
                )}
              </ul>
            </div>
            <button
              type="button"
              onClick={() => setWarningsDismissed(true)}
              className="p-1 -mr-1 rounded-lg hover:bg-amber-100 dark:hover:bg-amber-900/60 shrink-0"
              aria-label="Dismiss schema warnings"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* Success Toast */}
      {toastMessage && (
        <div className="bg-emerald-50 dark:bg-emerald-950/60 border-b border-emerald-200 dark:border-emerald-900 px-4 py-2">
          <div className="max-w-5xl mx-auto flex items-center justify-between gap-3 text-xs text-emerald-900 dark:text-emerald-200">
            <span className="inline-flex items-center gap-1.5 font-medium">
              <Check className="w-3.5 h-3.5 shrink-0" />
              {toastMessage}
            </span>
            <button
              type="button"
              onClick={() => setToastMessage(null)}
              className="p-1 -mr-1 rounded-lg hover:bg-emerald-100 dark:hover:bg-emerald-900/60 shrink-0"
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
            workspace={workspace}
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
            workspace={workspace}
            activeMember={activeMember}
            selectedMonth={selectedMonth}
            onSelectMonth={setSelectedMonth}
            onRequestDriveWrite={handleRequestDriveWrite}
            onAddExpense={() => openAddExpense()}
            onEditTransaction={openEditTransaction}
          />
        )}

        {activeTab === 'members' && (
          <MembersScreen
            workspace={workspace}
            activeMember={activeMember}
            linkedFileId={linkedFileId}
            selectedMonth={selectedMonth}
            onSelectMonth={setSelectedMonth}
            onRequestDriveWrite={handleRequestDriveWrite}
            onRequestGrantDriveAccess={handleRequestGrantDriveAccess}
          />
        )}

        {activeTab === 'settings' && (
          <SettingsScreen
            workspace={workspace}
            activeMember={activeMember}
            linkedFileId={linkedFileId}
            lastSyncedAt={lastSyncedAt}
            isSyncing={isSyncing}
            syncError={syncError}
            theme={theme}
            onToggleTheme={handleToggleTheme}
            onSyncNow={handleManualSync}
            onSwitchMember={handleSwitchMember}
            onSwitchFile={handleSwitchFile}
            onSignOut={handleSignOut}
            onRequestDriveWrite={handleRequestDriveWrite}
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

      {/* Add / Edit Transaction Modal */}
      <ExpenseFormModal
        isOpen={showExpenseForm}
        workspace={workspace}
        activeMember={activeMember}
        editingTransaction={editingTransaction}
        presetCategoryId={presetCategoryId}
        onClose={() => {
          setShowExpenseForm(false);
          setEditingTransaction(null);
          setPresetCategoryId(undefined);
        }}
        onRequestDriveWrite={handleRequestDriveWrite}
      />

      {/* Explicit Google Drive Write & Permission Confirmation Modal */}
      <ConfirmDriveWriteModal
        pending={modalPending}
        isSubmitting={isWritingDrive}
        error={writeError}
        onConfirm={handleConfirmDriveAction}
        onCancel={() => {
          setPendingWrite(null);
          setPendingShareMember(null);
          setWriteError(null);
        }}
      />
    </div>
  );
}
