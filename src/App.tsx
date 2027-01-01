import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CloudOff,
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
  getSavedGoogleUserHint,
  googleSignIn,
  googleSignOut,
  initAuth,
  restorePersistedSession,
  trySilentTokenRenewal,
} from './services/googleAuth';
import {
  DriveApiError,
  bootstrapDriveFileIdFromUrl,
  clearLinkedFileId,
  clearWorkspaceReadCache,
  createEmptyWorkspaceOnDrive,
  getLastSyncedAt,
  grantDriveEditorAccess,
  loadWorkspaceReadCache,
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

  // Bootstrap persisted fileId, read-cache snapshot, and Google session synchronously so
  // returning users open straight into the dashboard without a sign-in wall.
  const initialBootstrapRef = useRef<{
    hadUrlFileId: boolean;
    fileId: string | null;
    cachedLoaded: ReturnType<typeof loadWorkspaceReadCache>;
    rememberedMember: HouseholdMember | null;
    persistedAuth: ReturnType<typeof restorePersistedSession>;
    savedHint: GoogleSessionUser | null;
  } | null>(null);

  if (initialBootstrapRef.current === null) {
    const hadUrlFileId =
      typeof window !== 'undefined' &&
      (/[?#&](?:fileId|fileid)=/i.test(window.location.hash) ||
        /[?&](?:fileId|fileid)=/i.test(window.location.search));
    const fileId = bootstrapDriveFileIdFromUrl();
    const cachedLoaded = loadWorkspaceReadCache(fileId);
    let rememberedMember: HouseholdMember | null = null;
    if (cachedLoaded && typeof window !== 'undefined') {
      const rememberedId = localStorage.getItem(REMEMBERED_MEMBER_KEY);
      if (rememberedId) {
        rememberedMember =
          cachedLoaded.snapshot.members.find(
            (m) => m.id === rememberedId && m.isActive && m.passwordHash != null
          ) || null;
      }
    }
    const persistedAuth = restorePersistedSession();
    const savedHint = persistedAuth?.user || getSavedGoogleUserHint();
    initialBootstrapRef.current = {
      hadUrlFileId,
      fileId,
      cachedLoaded,
      rememberedMember,
      persistedAuth,
      savedHint,
    };
  }

  const boot = initialBootstrapRef.current;

  // Automatic fileId linking from URL hash/query on launch
  const [autoLinkedFromUrl, setAutoLinkedFromUrl] = useState(
    () => Boolean(boot.hadUrlFileId && boot.fileId)
  );
  const [linkedFileId, setLinkedFileId] = useState<string | null>(() => boot.fileId);

  // Google Auth state (persisted for its ~1h valid window + silent renewal when expired)
  const hasInstantCachedDashboard = Boolean(
    boot.fileId && boot.cachedLoaded && boot.rememberedMember
  );
  const [isCheckingAuth, setIsCheckingAuth] = useState<boolean>(
    () => !boot.persistedAuth && !hasInstantCachedDashboard && Boolean(boot.savedHint?.email)
  );
  const [isRenewingDrive, setIsRenewingDrive] = useState<boolean>(
    () => !boot.persistedAuth && Boolean(boot.savedHint?.email)
  );
  const [googleUser, setGoogleUser] = useState<GoogleSessionUser | null>(() => boot.savedHint);
  const [accessToken, setAccessToken] = useState<string | null>(
    () => boot.persistedAuth?.accessToken ?? null
  );
  const [isSigningIn, setIsSigningIn] = useState(false);
  const [authNotice, setAuthNotice] = useState<string | null>(null);

  // Workspace & Member session state (localStorage used strictly as read cache for instant open)
  const [workspace, setWorkspace] = useState<WorkspaceSnapshot | null>(
    () => boot.cachedLoaded?.snapshot ?? null
  );
  const [schemaWarnings, setSchemaWarnings] = useState<string[]>(
    () => boot.cachedLoaded?.warnings ?? []
  );
  const [warningsDismissed, setWarningsDismissed] = useState(false);
  const [isLoadingFile, setIsLoadingFile] = useState(false);
  const [activeMember, setActiveMember] = useState<HouseholdMember | null>(
    () => boot.rememberedMember
  );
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

  // Restore valid persisted token or attempt silent renewal in the background
  useEffect(() => {
    const unsub = initAuth(
      (user, token) => {
        setGoogleUser(user);
        setAccessToken(token);
        setIsCheckingAuth(false);
        setIsRenewingDrive(false);
      },
      (savedHint) => {
        setGoogleUser(savedHint);
        setAccessToken(null);
        setIsCheckingAuth(false);
        setIsRenewingDrive(false);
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
    // Preserve googleUser, workspace read cache, and activeMember so the app stays open
    // with a subtle "Reconnect Google Drive to sync" banner instead of kicking the user out.
    if (message) {
      setAuthNotice(message);
    }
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

  /**
   * Obtains a valid Google Drive access token without unnecessary sign-in prompts:
   * 1. Returns valid persisted/in-memory token immediately if unexpired.
   * 2. Attempts silent GIS renewal (prompt: '' + login_hint).
   * 3. Only opens an interactive Google sign-in if allowInteractive is true (user clicked Sync/Reconnect/Save).
   */
  const ensureValidDriveToken = useCallback(
    async (allowInteractive: boolean): Promise<string | null> => {
      const current = getAccessToken();
      if (current) {
        if (accessToken !== current) setAccessToken(current);
        return current;
      }

      const hintEmail = googleUser?.email || getSavedGoogleUserHint()?.email;
      const silent = await trySilentTokenRenewal(hintEmail);
      if (silent) {
        setGoogleUser(silent.user);
        setAccessToken(silent.accessToken);
        return silent.accessToken;
      }

      if (allowInteractive) {
        const result = await googleSignIn(googleUser?.providerMode, {
          loginHint: hintEmail,
        });
        setGoogleUser(result.user);
        setAccessToken(result.accessToken);
        return result.accessToken;
      }

      handleAuthExpired();
      return null;
    },
    [accessToken, googleUser, handleAuthExpired]
  );

  const pullSharedFile = useCallback(
    async (fileId: string, token: string, options?: { background?: boolean }) => {
      const isBg = Boolean(options?.background);
      if (isBg) {
        setIsSyncing(true);
      } else {
        setIsLoadingFile(true);
      }
      setSyncError(null);
      setAuthNotice(null);
      try {
        const loaded = await pullWorkspaceFromDrive(fileId, token);
        setWorkspace(loaded.snapshot);
        setSchemaWarnings(loaded.warnings);
        if (loaded.warnings.length > 0) setWarningsDismissed(false);
        setLastSyncedAt(getLastSyncedAt());
        hydrateMemberSessionIfRemembered(loaded.snapshot);
        if (isBg) {
          setJustSynced(true);
          window.setTimeout(() => setJustSynced(false), 2000);
        }
        return loaded.snapshot;
      } catch (err) {
        if (err instanceof DriveApiError && err.status === 401) {
          clearInMemoryToken();
          const silent = await trySilentTokenRenewal(googleUser?.email);
          if (silent) {
            setGoogleUser(silent.user);
            setAccessToken(silent.accessToken);
            const retried = await pullWorkspaceFromDrive(fileId, silent.accessToken);
            setWorkspace(retried.snapshot);
            setSchemaWarnings(retried.warnings);
            if (retried.warnings.length > 0) setWarningsDismissed(false);
            setLastSyncedAt(getLastSyncedAt());
            hydrateMemberSessionIfRemembered(retried.snapshot);
            return retried.snapshot;
          }
          handleAuthExpired(isBg ? undefined : err.message);
          return null;
        }
        const msg =
          err instanceof Error
            ? err.message
            : `Unable to load ${DRIVE_WORKSPACE_FILENAME} from Google Drive.`;
        setSyncError(msg);
        if (!isBg) {
          setAuthNotice(msg);
        }
        throw err;
      } finally {
        if (isBg) {
          setIsSyncing(false);
        } else {
          setIsLoadingFile(false);
        }
      }
    },
    [googleUser?.email, handleAuthExpired, hydrateMemberSessionIfRemembered]
  );

  const lastAutoPullKeyRef = useRef<string | null>(null);

  // Automatically pull fresh Drive JSON once per (accessToken, linkedFileId) pair
  // (runs silently in background when cached dashboard is already visible)
  useEffect(() => {
    if (!accessToken || !linkedFileId) {
      lastAutoPullKeyRef.current = null;
      return;
    }
    const pullKey = `${accessToken.slice(0, 12)}::${linkedFileId}`;
    if (!isLoadingFile && lastAutoPullKeyRef.current !== pullKey) {
      lastAutoPullKeyRef.current = pullKey;
      pullSharedFile(linkedFileId, accessToken, { background: Boolean(workspace) }).catch(() => {
        // Exact HTTP status/message is shown in syncError / authNotice
      });
    }
  }, [accessToken, linkedFileId, workspace, isLoadingFile, pullSharedFile]);

  const handleRetryLoadFile = async () => {
    if (!linkedFileId) return;
    try {
      const token = await ensureValidDriveToken(true);
      if (!token) return;
      await pullSharedFile(linkedFileId, token);
    } catch (err) {
      setAuthNotice(
        err instanceof Error
          ? err.message
          : `Unable to load ${DRIVE_WORKSPACE_FILENAME} from Google Drive.`
      );
    }
  };

  const handleGoogleSignIn = async (mode?: AuthProviderMode) => {
    setIsSigningIn(true);
    setAuthNotice(null);
    try {
      const hintEmail = googleUser?.email || getSavedGoogleUserHint()?.email;
      const result = await googleSignIn(mode, { loginHint: hintEmail });
      setGoogleUser(result.user);
      setAccessToken(result.accessToken);
      if (linkedFileId) {
        lastAutoPullKeyRef.current = `${result.accessToken.slice(0, 12)}::${linkedFileId}`;
        await pullSharedFile(linkedFileId, result.accessToken, { background: Boolean(workspace) });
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

  const handleReconnectDrive = useCallback(async () => {
    setIsSigningIn(true);
    setSyncError(null);
    setAuthNotice(null);
    try {
      const token = await ensureValidDriveToken(true);
      if (token && linkedFileId) {
        lastAutoPullKeyRef.current = `${token.slice(0, 12)}::${linkedFileId}`;
        const fresh = await pullSharedFile(linkedFileId, token, { background: Boolean(workspace) });
        if (fresh) {
          showToast('Reconnected and synced with Google Drive');
        }
      }
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : 'Could not reconnect Google Drive. Please try again.';
      setSyncError(msg);
    } finally {
      setIsSigningIn(false);
    }
  }, [ensureValidDriveToken, linkedFileId, pullSharedFile, workspace, showToast]);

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
    if (!linkedFileId) {
      setWriteError('No linked Google Drive file found.');
      return;
    }

    setIsWritingDrive(true);
    setWriteError(null);

    let token: string | null = null;
    try {
      token = await ensureValidDriveToken(true);
    } catch (err) {
      setWriteError(
        err instanceof Error
          ? err.message
          : 'Reconnect Google Drive to save your changes.'
      );
      setIsWritingDrive(false);
      return;
    }

    if (!token) {
      setWriteError('Your Google Drive session expired. Click Confirm again to reconnect and save.');
      setIsWritingDrive(false);
      return;
    }

    const executeWithRetry = async <T,>(fn: (activeToken: string) => Promise<T>): Promise<T> => {
      try {
        return await fn(token!);
      } catch (err) {
        if (err instanceof DriveApiError && err.status === 401) {
          clearInMemoryToken();
          const renewed = await trySilentTokenRenewal(googleUser?.email);
          if (renewed) {
            setGoogleUser(renewed.user);
            setAccessToken(renewed.accessToken);
            return await fn(renewed.accessToken);
          }
          handleAuthExpired();
          throw new Error(
            'Your Google Drive session expired. Click the button again to reconnect and save.'
          );
        }
        throw err;
      }
    };

    if (pendingShareMember) {
      try {
        await executeWithRetry((t) =>
          grantDriveEditorAccess(linkedFileId, t, pendingShareMember.email)
        );
        const targetEmail = pendingShareMember.email;
        setPendingShareMember(null);
        showToast(`Granted Google Drive editor access to ${targetEmail}`);
      } catch (err) {
        setWriteError(
          err instanceof Error ? err.message : 'Failed to grant Google Drive editor access.'
        );
      } finally {
        setIsWritingDrive(false);
      }
      return;
    }

    if (!pendingWrite) {
      setIsWritingDrive(false);
      return;
    }

    try {
      const mergedLoaded = await executeWithRetry((t) =>
        pushWorkspaceWithMerge(linkedFileId, t, pendingWrite.mutate)
      );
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

  const syncWithDrive = useCallback(
    async (allowInteractive: boolean) => {
      if (!linkedFileId) return;
      setIsSyncing(true);
      setSyncError(null);
      try {
        const token = await ensureValidDriveToken(allowInteractive);
        if (!token) {
          return;
        }
        let fresh;
        try {
          fresh = await pullWorkspaceFromDrive(linkedFileId, token);
        } catch (err) {
          if (err instanceof DriveApiError && err.status === 401) {
            clearInMemoryToken();
            const renewed = await trySilentTokenRenewal(googleUser?.email);
            if (renewed) {
              setGoogleUser(renewed.user);
              setAccessToken(renewed.accessToken);
              fresh = await pullWorkspaceFromDrive(linkedFileId, renewed.accessToken);
            } else {
              handleAuthExpired();
              return;
            }
          } else {
            throw err;
          }
        }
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
        setSyncError(err instanceof Error ? err.message : 'Manual sync failed.');
      } finally {
        setIsSyncing(false);
      }
    },
    [linkedFileId, ensureValidDriveToken, googleUser?.email, activeMember, handleAuthExpired]
  );

  const handleManualSync = useCallback(() => syncWithDrive(true), [syncWithDrive]);

  // Force a fresh Google Drive read on tab visibilitychange AND window focus (throttled 3s).
  // Uses non-interactive silent check so expired tokens never trigger unexpected popups on tab switch.
  useEffect(() => {
    if (!linkedFileId || !workspace || !activeMember) return;

    const triggerFreshPull = () => {
      if (document.visibilityState === 'hidden') return;
      if (isSyncing || isWritingDrive || pendingWrite || pendingShareMember || showExpenseForm) {
        return;
      }
      if (!getAccessToken() && !accessToken) return;
      const now = Date.now();
      if (now - lastFocusSyncRef.current < 3000) return;
      lastFocusSyncRef.current = now;
      syncWithDrive(false);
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
    syncWithDrive,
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
    clearWorkspaceReadCache();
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

  // Keep the dashboard open if we have a linked file, read-cached workspace, and active member,
  // even when the ~1h Google Drive token has expired (a non-blocking reconnect banner is shown instead).
  if (!linkedFileId || !workspace || !activeMember) {
    const stage: 'google_signin' | 'select_file' | 'loading_file' | 'member_login' =
      !accessToken && (!linkedFileId || !workspace)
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

          {/* Header Sync / Reconnect Button + Desktop Add Expense */}
          <div className="flex items-center gap-2 shrink-0">
            {accessToken ? (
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
            ) : (
              <button
                type="button"
                onClick={handleReconnectDrive}
                disabled={isSigningIn || isRenewingDrive}
                className="min-h-[36px] px-2.5 rounded-xl border border-amber-300/80 dark:border-amber-800/80 bg-amber-50 dark:bg-amber-950/40 text-amber-900 dark:text-amber-200 hover:bg-amber-100/80 dark:hover:bg-amber-900/50 text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition disabled:opacity-60"
                aria-label="Reconnect Google Drive to sync"
                title="Reconnect Google Drive to pull or save latest changes"
              >
                <RefreshCw
                  className={`w-3.5 h-3.5 shrink-0 ${
                    isSigningIn || isRenewingDrive ? 'animate-spin' : ''
                  }`}
                />
                <span>{isSigningIn || isRenewingDrive ? 'Reconnecting…' : 'Reconnect'}</span>
              </button>
            )}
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

      {/* Subtle Non-Blocking Reconnect Banner when Google Drive Token Expires */}
      {!accessToken && (
        <div className="bg-amber-50/90 dark:bg-amber-950/40 border-b border-amber-200/80 dark:border-amber-900/70 px-4 py-2">
          <div className="max-w-5xl mx-auto flex items-center justify-between gap-3 text-xs text-amber-900 dark:text-amber-200">
            <span className="inline-flex items-center gap-2 min-w-0">
              <CloudOff className="w-3.5 h-3.5 shrink-0 text-amber-700 dark:text-amber-400" />
              <span className="truncate">
                {isRenewingDrive
                  ? 'Refreshing Google Drive session…'
                  : 'Viewing last synced snapshot — Drive session expired.'}
              </span>
            </span>
            <button
              type="button"
              onClick={handleReconnectDrive}
              disabled={isSigningIn || isRenewingDrive}
              className="min-h-[32px] px-3 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold whitespace-nowrap shrink-0 transition disabled:opacity-60"
            >
              {isSigningIn || isRenewingDrive
                ? 'Reconnecting…'
                : 'Reconnect Google Drive to sync'}
            </button>
          </div>
        </div>
      )}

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
            isDriveConnected={Boolean(accessToken)}
            isReconnectingDrive={isSigningIn || isRenewingDrive}
            syncError={syncError}
            theme={theme}
            onToggleTheme={handleToggleTheme}
            onSyncNow={handleManualSync}
            onReconnectDrive={handleReconnectDrive}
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
