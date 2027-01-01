import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Eye,
  EyeOff,
  FileJson,
  FolderPlus,
  KeyRound,
  Link2,
  Loader2,
  Lock,
  LogOut,
  Mail,
  RefreshCw,
  ShieldCheck,
} from 'lucide-react';
import {
  DRIVE_WORKSPACE_FILENAME,
  HouseholdMember,
  WorkspaceSnapshot,
} from '../types/kinledger';
import {
  AuthProviderMode,
  GoogleSessionUser,
  hasCustomGisClientId,
} from '../services/googleAuth';
import {
  DriveFileSummary,
  listAccessibleJsonFiles,
  parseDriveFileId,
} from '../services/driveSync';
import { hashPassword, verifyPassword } from '../utils/crypto';
import { PWAInstallButton } from './PWAInstallButton';

interface AuthGateProps {
  stage: 'google_signin' | 'select_file' | 'loading_file' | 'member_login';
  googleUser: GoogleSessionUser | null;
  accessToken: string | null;
  linkedFileId: string | null;
  autoLinkedFromUrl: boolean;
  workspace: WorkspaceSnapshot | null;
  schemaWarnings: string[];
  isSigningIn: boolean;
  isLoadingFile: boolean;
  notice: string | null;
  onGoogleSignIn: (mode?: AuthProviderMode) => Promise<void>;
  onGoogleSignOut: () => Promise<void>;
  onLinkFileId: (fileId: string) => Promise<void>;
  onRetryLoadFile: () => Promise<void>;
  onCreateEmptyWorkspace: (currencyCode: string) => Promise<void>;
  onChangeFile: () => void;
  onActivateFirstLoginMember: (member: HouseholdMember, passwordHash: string) => Promise<void>;
  onMemberAuthenticated: (member: HouseholdMember, keepLoggedIn: boolean) => void;
}

export const AuthGate: React.FC<AuthGateProps> = ({
  stage,
  googleUser,
  accessToken,
  linkedFileId,
  autoLinkedFromUrl,
  workspace,
  schemaWarnings,
  isSigningIn,
  isLoadingFile,
  notice,
  onGoogleSignIn,
  onGoogleSignOut,
  onLinkFileId,
  onRetryLoadFile,
  onCreateEmptyWorkspace,
  onChangeFile,
  onActivateFirstLoginMember,
  onMemberAuthenticated,
}) => {
  // File selection state
  const [fileInput, setFileInput] = useState(linkedFileId || '');
  const [fileError, setFileError] = useState<string | null>(null);
  const [driveFiles, setDriveFiles] = useState<DriveFileSummary[]>([]);
  const [loadingFiles, setLoadingFiles] = useState(false);
  const [showCreateEmpty, setShowCreateEmpty] = useState(false);
  const [newCurrency, setNewCurrency] = useState('USD');
  const [creatingFile, setCreatingFile] = useState(false);
  const [connectingFile, setConnectingFile] = useState(false);

  // Member login / first-login invite state
  const [emailInput, setEmailInput] = useState('');
  const [matchedMember, setMatchedMember] = useState<HouseholdMember | null>(null);
  const [loginPassword, setLoginPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [keepLoggedIn, setKeepLoggedIn] = useState(true);
  const [showPassword, setShowPassword] = useState(false);
  const [memberError, setMemberError] = useState<string | null>(null);
  const [verifyingMember, setVerifyingMember] = useState(false);

  // Pre-fill email if Google user email matches an active workspace member
  useEffect(() => {
    if (stage === 'member_login' && workspace && googleUser?.email && !emailInput) {
      const targetEmail = googleUser.email.trim().toLowerCase();
      const match = workspace.members.find(
        (m) => m.isActive && Boolean(m.email) && m.email.trim().toLowerCase() === targetEmail
      );
      if (match) {
        setEmailInput(match.email);
        setMatchedMember(match);
      } else {
        setEmailInput(googleUser.email);
      }
    }
  }, [stage, workspace, googleUser?.email, emailInput]);

  // Keep matchedMember fresh if workspace updates from Drive
  useEffect(() => {
    if (matchedMember && workspace) {
      const updated = workspace.members.find((m) => m.id === matchedMember.id);
      if (updated) setMatchedMember(updated);
    }
  }, [workspace, matchedMember]);

  // Fetch accessible Drive JSON files when entering select_file stage
  useEffect(() => {
    if (stage === 'select_file' && accessToken) {
      let active = true;
      setLoadingFiles(true);
      listAccessibleJsonFiles(accessToken)
        .then((files) => {
          if (active) setDriveFiles(files);
        })
        .catch(() => {
          // Non-fatal: user can still paste a shared File ID
        })
        .finally(() => {
          if (active) setLoadingFiles(false);
        });
      return () => {
        active = false;
      };
    }
  }, [stage, accessToken]);

  const handleLinkSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFileError(null);
    const parsed = parseDriveFileId(fileInput);
    if (!parsed) {
      setFileError('Enter a valid Google Drive File ID or share link.');
      return;
    }
    setConnectingFile(true);
    try {
      await onLinkFileId(parsed);
    } catch (err) {
      setFileError(err instanceof Error ? err.message : 'Unable to open this file from Google Drive.');
    } finally {
      setConnectingFile(false);
    }
  };

  const handleCreateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFileError(null);
    setCreatingFile(true);
    try {
      await onCreateEmptyWorkspace(newCurrency);
    } catch (err) {
      setFileError(err instanceof Error ? err.message : 'Could not create file in Google Drive.');
    } finally {
      setCreatingFile(false);
    }
  };

  const handleEmailLookup = (e: React.FormEvent) => {
    e.preventDefault();
    setMemberError(null);
    if (!workspace) return;
    const cleaned = emailInput.trim().toLowerCase();
    if (!cleaned) {
      setMemberError('Enter your invited household email address.');
      return;
    }
    const found = workspace.members.find(
      (m) => Boolean(m.email) && m.email.trim().toLowerCase() === cleaned
    );
    if (!found) {
      setMemberError(
        'No household member matches that email in the linked kinledger_workspace.json file. Record-only members without an email cannot sign in until an admin adds their email.'
      );
      return;
    }
    if (!found.isActive) {
      setMemberError('This member profile is currently inactive in the workspace.');
      return;
    }
    setMatchedMember(found);
    setLoginPassword('');
    setNewPassword('');
    setConfirmPassword('');
  };

  const handleSetPasswordSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setMemberError(null);
    if (!matchedMember) return;
    if (newPassword.length < 4) {
      setMemberError('Choose a password or PIN with at least 4 characters.');
      return;
    }
    if (newPassword !== confirmPassword) {
      setMemberError('Passwords do not match. Please re-enter to confirm.');
      return;
    }
    setVerifyingMember(true);
    try {
      const hashed = await hashPassword(newPassword);
      await onActivateFirstLoginMember(matchedMember, hashed);
    } catch (err) {
      setMemberError(err instanceof Error ? err.message : 'Failed to save your password to Google Drive.');
    } finally {
      setVerifyingMember(false);
    }
  };

  const handleReturningLoginSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setMemberError(null);
    if (!matchedMember) return;
    if (!loginPassword) {
      setMemberError('Enter your password or PIN.');
      return;
    }
    setVerifyingMember(true);
    try {
      const ok = await verifyPassword(loginPassword, matchedMember.passwordHash);
      if (!ok) {
        setMemberError('Incorrect password or PIN. Please try again.');
        return;
      }
      onMemberAuthenticated(matchedMember, keepLoggedIn);
    } finally {
      setVerifyingMember(false);
    }
  };

  return (
    <div className="min-h-dvh flex flex-col justify-between bg-[#F7F8FA] dark:bg-[#0B0F14] px-4 py-6 sm:py-10">
      <div className="w-full max-w-md mx-auto flex-1 flex flex-col justify-center">
        {/* Brand Header */}
        <div className="mb-8 text-center">
          <div className="inline-flex items-center justify-center w-14 h-14 rounded-2xl bg-teal-700 text-white shadow-sm mb-4">
            <svg viewBox="0 0 64 64" className="w-8 h-8" fill="none" aria-hidden="true">
              <path d="M21 16V48" stroke="currentColor" strokeWidth="5.5" strokeLinecap="round" />
              <path
                d="M44 17L26 32L45 47"
                stroke="currentColor"
                strokeWidth="5.5"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
              <circle cx="45" cy="17" r="3" fill="#5EEAD4" />
            </svg>
          </div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100 text-balance">
            KinLedger
          </h1>
          <p className="mt-1.5 text-sm text-slate-600 dark:text-slate-400">
            Direct Google Drive companion for {DRIVE_WORKSPACE_FILENAME}
          </p>
        </div>

        {/* STAGE 1: Google Drive Sign-In */}
        {stage === 'google_signin' && (
          <div className="rounded-3xl bg-white dark:bg-[#131A22] border border-slate-200 dark:border-slate-800 p-6 shadow-xs">
            <h2 className="text-lg font-bold text-slate-900 dark:text-slate-100">
              Connect Google Drive
            </h2>
            <p className="mt-2 text-sm leading-relaxed text-slate-600 dark:text-slate-300">
              Sign in with Google to read and merge changes directly with your shared{' '}
              <span className="font-numeric text-xs">{DRIVE_WORKSPACE_FILENAME}</span> file. No household data is hosted on any external server or cached locally.
            </p>

            {linkedFileId && (
              <div className="mt-4 rounded-xl bg-teal-50/80 dark:bg-teal-950/40 border border-teal-200/80 dark:border-teal-800/70 px-3.5 py-2.5 flex items-start gap-2.5 text-xs text-teal-900 dark:text-teal-200">
                <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-teal-700 dark:text-teal-400" />
                <div>
                  <span className="font-semibold">
                    {autoLinkedFromUrl ? 'Shared workspace linked from invite URL' : 'Linked workspace ready'}
                  </span>
                  <div className="font-numeric text-[11px] opacity-80 truncate max-w-[260px] mt-0.5">
                    File ID: {linkedFileId}
                  </div>
                </div>
              </div>
            )}

            {notice && (
              <div className="mt-4 rounded-xl bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-900 px-3.5 py-2.5 text-xs text-rose-800 dark:text-rose-200 break-words">
                {notice}
              </div>
            )}

            {/* Official Google Sign-In Material Button */}
            <button
              type="button"
              onClick={() => onGoogleSignIn()}
              disabled={isSigningIn}
              className="mt-5 w-full min-h-[48px] flex items-center justify-center gap-3 rounded-xl bg-white dark:bg-slate-100 text-[#1F1F1F] border border-[#747775]/40 hover:bg-slate-50 active:scale-[0.99] font-medium text-sm shadow-xs transition disabled:opacity-60"
            >
              {isSigningIn ? (
                <Loader2 className="w-5 h-5 animate-spin text-teal-700" />
              ) : (
                <svg className="w-5 h-5 shrink-0" viewBox="0 0 48 48" aria-hidden="true">
                  <path
                    fill="#EA4335"
                    d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
                  />
                  <path
                    fill="#4285F4"
                    d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
                  />
                  <path
                    fill="#FBBC05"
                    d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
                  />
                  <path
                    fill="#34A853"
                    d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
                  />
                </svg>
              )}
              <span>{isSigningIn ? 'Connecting to Google Drive…' : 'Sign in with Google'}</span>
            </button>

            <div className="mt-4 flex items-center justify-between text-xs text-slate-500 dark:text-slate-400 pt-3 border-t border-slate-100 dark:border-slate-800/80">
              <span className="inline-flex items-center gap-1.5">
                <ShieldCheck className="w-4 h-4 text-teal-700 dark:text-teal-400 shrink-0" />
                Google Drive access for shared workspaces
              </span>
              {!hasCustomGisClientId() && (
                <button
                  type="button"
                  onClick={() => onGoogleSignIn('gis')}
                  disabled={isSigningIn}
                  className="text-teal-700 dark:text-teal-400 hover:underline font-medium whitespace-nowrap"
                >
                  Use GIS token
                </button>
              )}
            </div>

            <div className="mt-4">
              <PWAInstallButton />
            </div>
          </div>
        )}

        {/* STAGE 2: Select / Paste Shared File ID */}
        {stage === 'select_file' && (
          <div className="rounded-3xl bg-white dark:bg-[#131A22] border border-slate-200 dark:border-slate-800 p-6 shadow-xs">
            <div className="flex items-center justify-between gap-3">
              <div>
                <h2 className="text-lg font-bold text-slate-900 dark:text-slate-100">
                  Link Shared Workspace File
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 truncate max-w-[230px]">
                  Signed in as {googleUser?.email || googleUser?.displayName}
                </p>
              </div>
              <button
                type="button"
                onClick={onGoogleSignOut}
                className="min-h-[44px] px-3 rounded-xl text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 inline-flex items-center gap-1.5"
              >
                <LogOut className="w-3.5 h-3.5" />
                Sign out
              </button>
            </div>

            {!showCreateEmpty ? (
              <>
                <form onSubmit={handleLinkSubmit} className="mt-5 space-y-3">
                  <div>
                    <label
                      htmlFor="drive-file-id-input"
                      className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
                    >
                      Paste Shared File ID or Google Drive Link
                    </label>
                    <div className="relative">
                      <Link2 className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        id="drive-file-id-input"
                        type="text"
                        value={fileInput}
                        onChange={(e) => setFileInput(e.target.value)}
                        placeholder="1AbC... or drive.google.com/file/d/..."
                        className="w-full min-h-[46px] pl-10 pr-3.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm text-slate-900 dark:text-slate-100 font-numeric focus:outline-none focus:ring-2 focus:ring-teal-600"
                        autoComplete="off"
                      />
                    </div>
                  </div>

                  {fileError && (
                    <div className="rounded-xl bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-900 px-3.5 py-2.5 text-xs text-rose-800 dark:text-rose-200 break-words">
                      {fileError}
                    </div>
                  )}

                  <button
                    type="submit"
                    disabled={connectingFile || !fileInput.trim()}
                    className="w-full min-h-[46px] rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-sm font-semibold flex items-center justify-center gap-2 transition disabled:opacity-50"
                  >
                    {connectingFile ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin" />
                        <span>Connecting…</span>
                      </>
                    ) : (
                      <>
                        <span>Connect Workspace</span>
                        <ArrowRight className="w-4 h-4" />
                      </>
                    )}
                  </button>
                </form>

                {/* Accessible Drive JSON files list */}
                <div className="mt-5 pt-5 border-t border-slate-100 dark:border-slate-800">
                  <div className="flex items-center justify-between mb-2.5">
                    <span className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                      Accessible Workspace Files
                    </span>
                    {loadingFiles && <Loader2 className="w-3.5 h-3.5 animate-spin text-slate-400" />}
                  </div>

                  {!loadingFiles && driveFiles.length === 0 ? (
                    <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                      No <span className="font-numeric">{DRIVE_WORKSPACE_FILENAME}</span> files were found yet. Paste the File ID from your Android KinLedger share link above, or create a new empty workspace in Google Drive.
                    </p>
                  ) : (
                    <div className="space-y-1.5 max-h-44 overflow-y-auto">
                      {driveFiles.map((f) => (
                        <button
                          key={f.id}
                          type="button"
                          onClick={() => onLinkFileId(f.id)}
                          className="w-full min-h-[48px] px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-800 hover:border-teal-600/50 dark:hover:border-teal-500/50 hover:bg-slate-50 dark:hover:bg-slate-900 flex items-center justify-between gap-3 text-left transition"
                        >
                          <div className="flex items-center gap-2.5 min-w-0">
                            <FileJson className="w-4 h-4 text-teal-700 dark:text-teal-400 shrink-0" />
                            <div className="min-w-0">
                              <div className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate">
                                {f.name}
                              </div>
                              <div className="text-[11px] font-numeric text-slate-500 dark:text-slate-400 truncate">
                                {f.id}
                              </div>
                            </div>
                          </div>
                          <ArrowRight className="w-4 h-4 text-slate-400 shrink-0" />
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                <div className="mt-4 pt-4 border-t border-slate-100 dark:border-slate-800">
                  <button
                    type="button"
                    onClick={() => {
                      setFileError(null);
                      setShowCreateEmpty(true);
                    }}
                    className="w-full min-h-[44px] rounded-xl border border-dashed border-slate-300 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-900 flex items-center justify-center gap-2 transition"
                  >
                    <FolderPlus className="w-4 h-4 text-teal-700 dark:text-teal-400" />
                    <span>Create new {DRIVE_WORKSPACE_FILENAME} on Google Drive</span>
                  </button>
                </div>
              </>
            ) : (
              <form onSubmit={handleCreateSubmit} className="mt-5 space-y-3.5">
                <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                  Creates a brand-new, empty Schema v6{' '}
                  <span className="font-numeric">{DRIVE_WORKSPACE_FILENAME}</span> in Google Drive with only your account listed as founding Admin (zero hardcoded sample data or categories).
                </p>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Workspace Currency
                  </label>
                  <select
                    value={newCurrency}
                    onChange={(e) => setNewCurrency(e.target.value)}
                    className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-teal-600"
                  >
                    <option value="USD">USD ($)</option>
                    <option value="EUR">EUR (€)</option>
                    <option value="GBP">GBP (£)</option>
                    <option value="CAD">CAD ($)</option>
                    <option value="AUD">AUD ($)</option>
                    <option value="INR">INR (₹)</option>
                    <option value="JPY">JPY (¥)</option>
                  </select>
                </div>

                {fileError && (
                  <div className="rounded-xl bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-900 px-3.5 py-2.5 text-xs text-rose-800 dark:text-rose-200 break-words">
                    {fileError}
                  </div>
                )}

                <div className="flex gap-2.5 pt-1">
                  <button
                    type="button"
                    onClick={() => setShowCreateEmpty(false)}
                    className="flex-1 min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 text-sm font-medium text-slate-700 dark:text-slate-200"
                  >
                    Back
                  </button>
                  <button
                    type="submit"
                    disabled={creatingFile}
                    className="flex-1 min-h-[44px] rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-sm font-semibold flex items-center justify-center gap-2 disabled:opacity-50"
                  >
                    {creatingFile ? <Loader2 className="w-4 h-4 animate-spin" /> : <span>Create File</span>}
                  </button>
                </div>
              </form>
            )}
          </div>
        )}

        {/* STAGE 3: Pulling JSON from Google Drive */}
        {stage === 'loading_file' && (
          <div className="rounded-3xl bg-white dark:bg-[#131A22] border border-slate-200 dark:border-slate-800 p-6 sm:p-8 text-center shadow-xs">
            <RefreshCw
              className={`w-8 h-8 text-teal-700 dark:text-teal-400 mx-auto ${
                isLoadingFile ? 'animate-spin' : ''
              }`}
            />
            <h2 className="mt-4 text-base font-bold text-slate-900 dark:text-slate-100">
              {notice && !isLoadingFile ? 'Could Not Read Workspace' : 'Syncing Shared Workspace'}
            </h2>
            <p className="mt-1.5 text-xs text-slate-500 dark:text-slate-400">
              {notice && !isLoadingFile
                ? `Linked File ID: ${linkedFileId}`
                : `Fetching latest ${DRIVE_WORKSPACE_FILENAME} directly from Google Drive (no cache)…`}
            </p>
            {notice && (
              <div className="mt-4 rounded-xl bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-900 px-3.5 py-3 text-xs text-rose-800 dark:text-rose-200 text-left space-y-3">
                <div className="font-numeric break-words leading-relaxed">{notice}</div>
                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => onRetryLoadFile()}
                    disabled={isLoadingFile}
                    className="min-h-[38px] px-3 rounded-lg bg-rose-700 hover:bg-rose-800 text-white font-semibold disabled:opacity-50"
                  >
                    Retry
                  </button>
                  <button
                    type="button"
                    onClick={onChangeFile}
                    className="min-h-[38px] px-3 rounded-lg border border-rose-300 dark:border-rose-800 font-semibold text-rose-900 dark:text-rose-100"
                  >
                    Choose another File ID
                  </button>
                  <button
                    type="button"
                    onClick={onGoogleSignOut}
                    className="min-h-[38px] px-2 font-medium underline"
                  >
                    Switch Google account
                  </button>
                </div>
              </div>
            )}
          </div>
        )}

        {/* STAGE 4: Member Login & First-Login Invite Flow */}
        {stage === 'member_login' && workspace && (
          <div className="rounded-3xl bg-white dark:bg-[#131A22] border border-slate-200 dark:border-slate-800 p-6 shadow-xs">
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="text-xs font-medium text-teal-700 dark:text-teal-400">
                  KinLedger Schema v{workspace.schemaVersion} · {workspace.settings.currencyCode}
                </p>
                <h2 className="text-lg font-bold text-slate-900 dark:text-slate-100 mt-0.5">
                  {!matchedMember
                    ? 'Member Sign In'
                    : matchedMember.passwordHash == null
                    ? 'Set Your Password'
                    : 'Welcome Back'}
                </h2>
              </div>
              <button
                type="button"
                onClick={onChangeFile}
                className="min-h-[44px] px-2.5 rounded-xl text-xs font-medium text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap"
              >
                Switch file
              </button>
            </div>

            {schemaWarnings.length > 0 && (
              <div className="mt-4 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 px-3.5 py-2.5 text-xs text-amber-900 dark:text-amber-200 space-y-1">
                <div className="font-semibold inline-flex items-center gap-1.5">
                  <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                  <span>Schema validation warnings ({schemaWarnings.length})</span>
                </div>
                <ul className="list-disc pl-4 space-y-0.5 text-[11px]">
                  {schemaWarnings.slice(0, 4).map((w, i) => (
                    <li key={i} className="break-words">{w}</li>
                  ))}
                  {schemaWarnings.length > 4 && (
                    <li>+{schemaWarnings.length - 4} more warning(s)</li>
                  )}
                </ul>
              </div>
            )}

            {!matchedMember ? (
              <form onSubmit={handleEmailLookup} className="mt-5 space-y-4">
                <div>
                  <label
                    htmlFor="member-email-input"
                    className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
                  >
                    Invited Member Email Address
                  </label>
                  <div className="relative">
                    <Mail className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      id="member-email-input"
                      type="email"
                      required
                      value={emailInput}
                      onChange={(e) => setEmailInput(e.target.value)}
                      placeholder="name@example.com"
                      className="w-full min-h-[46px] pl-10 pr-3.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-teal-600"
                      autoComplete="email"
                    />
                  </div>
                </div>

                {memberError && (
                  <div className="rounded-xl bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-900 px-3.5 py-2.5 text-xs text-rose-800 dark:text-rose-200">
                    {memberError}
                  </div>
                )}

                <button
                  type="submit"
                  className="w-full min-h-[46px] rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-sm font-semibold flex items-center justify-center gap-2 transition"
                >
                  <span>Continue</span>
                  <ArrowRight className="w-4 h-4" />
                </button>
              </form>
            ) : matchedMember.passwordHash == null ? (
              /* FIRST-LOGIN INVITE FLOW: Set Your Password */
              <form onSubmit={handleSetPasswordSubmit} className="mt-4 space-y-4">
                <div className="rounded-xl bg-teal-50/70 dark:bg-teal-950/40 border border-teal-200/70 dark:border-teal-800/70 p-3.5 text-xs text-teal-900 dark:text-teal-200">
                  <div className="font-semibold text-sm text-slate-900 dark:text-slate-100">
                    {matchedMember.name}
                  </div>
                  <div className="mt-0.5 text-slate-600 dark:text-slate-300">
                    {matchedMember.email} · {matchedMember.inviteStatus === 'PENDING' ? 'First-time invite activation' : 'Configure password'}
                  </div>
                  <p className="mt-2 leading-relaxed">
                    Create a password or PIN to activate your KinLedger profile. It will be hashed with PBKDF2-SHA256 (compatible with Android) and merged directly into Google Drive.
                  </p>
                </div>

                <div>
                  <label
                    htmlFor="new-password-input"
                    className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
                  >
                    Create Password or PIN
                  </label>
                  <div className="relative">
                    <KeyRound className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      id="new-password-input"
                      type={showPassword ? 'text' : 'password'}
                      required
                      minLength={4}
                      value={newPassword}
                      onChange={(e) => setNewPassword(e.target.value)}
                      placeholder="At least 4 characters"
                      className="w-full min-h-[46px] pl-10 pr-12 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-teal-600"
                      autoComplete="new-password"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((v) => !v)}
                      className="absolute right-1 top-1/2 -translate-y-1/2 min-h-[44px] min-w-[44px] flex items-center justify-center text-slate-500"
                      aria-label={showPassword ? 'Hide password' : 'Show password'}
                    >
                      {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>

                <div>
                  <label
                    htmlFor="confirm-password-input"
                    className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
                  >
                    Confirm Password or PIN
                  </label>
                  <div className="relative">
                    <Lock className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      id="confirm-password-input"
                      type={showPassword ? 'text' : 'password'}
                      required
                      minLength={4}
                      value={confirmPassword}
                      onChange={(e) => setConfirmPassword(e.target.value)}
                      placeholder="Re-enter password or PIN"
                      className="w-full min-h-[46px] pl-10 pr-3.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-teal-600"
                      autoComplete="new-password"
                    />
                  </div>
                </div>

                {memberError && (
                  <div className="rounded-xl bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-900 px-3.5 py-2.5 text-xs text-rose-800 dark:text-rose-200">
                    {memberError}
                  </div>
                )}

                <div className="flex gap-2.5">
                  <button
                    type="button"
                    onClick={() => {
                      setMatchedMember(null);
                      setMemberError(null);
                    }}
                    className="min-h-[46px] px-4 rounded-xl border border-slate-300 dark:border-slate-700 text-sm font-medium text-slate-700 dark:text-slate-200"
                  >
                    Back
                  </button>
                  <button
                    type="submit"
                    disabled={verifyingMember}
                    className="flex-1 min-h-[46px] rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-sm font-semibold flex items-center justify-center gap-2 transition disabled:opacity-50"
                  >
                    {verifyingMember ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin" />
                        <span>Activating…</span>
                      </>
                    ) : (
                      <span>Set Password &amp; Activate</span>
                    )}
                  </button>
                </div>
              </form>
            ) : (
              /* RETURNING MEMBER LOGIN */
              <form onSubmit={handleReturningLoginSubmit} className="mt-4 space-y-4">
                <div className="flex items-center justify-between rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 px-3.5 py-2.5">
                  <div className="min-w-0">
                    <div className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                      {matchedMember.name}
                    </div>
                    <div className="text-xs text-slate-500 dark:text-slate-400 truncate">
                      {matchedMember.email}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setMatchedMember(null);
                      setMemberError(null);
                    }}
                    className="text-xs font-medium text-teal-700 dark:text-teal-400 hover:underline ml-3 whitespace-nowrap"
                  >
                    Change
                  </button>
                </div>

                <div>
                  <label
                    htmlFor="member-password-input"
                    className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
                  >
                    Password or PIN
                  </label>
                  <div className="relative">
                    <Lock className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      id="member-password-input"
                      type={showPassword ? 'text' : 'password'}
                      required
                      value={loginPassword}
                      onChange={(e) => setLoginPassword(e.target.value)}
                      placeholder="Enter your password or PIN"
                      className="w-full min-h-[46px] pl-10 pr-12 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-teal-600"
                      autoComplete="current-password"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((v) => !v)}
                      className="absolute right-1 top-1/2 -translate-y-1/2 min-h-[44px] min-w-[44px] flex items-center justify-center text-slate-500"
                      aria-label={showPassword ? 'Hide password' : 'Show password'}
                    >
                      {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>

                <label className="flex items-center gap-2.5 cursor-pointer select-none min-h-[44px]">
                  <input
                    type="checkbox"
                    checked={keepLoggedIn}
                    onChange={(e) => setKeepLoggedIn(e.target.checked)}
                    className="w-4 h-4 rounded border-slate-300 text-teal-700 focus:ring-teal-600"
                  />
                  <span className="text-sm text-slate-700 dark:text-slate-300">
                    Keep me logged in on this device
                  </span>
                </label>

                {memberError && (
                  <div className="rounded-xl bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-900 px-3.5 py-2.5 text-xs text-rose-800 dark:text-rose-200">
                    {memberError}
                  </div>
                )}

                <button
                  type="submit"
                  disabled={verifyingMember}
                  className="w-full min-h-[46px] rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-sm font-semibold flex items-center justify-center gap-2 transition disabled:opacity-50"
                >
                  {verifyingMember ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span>Verifying…</span>
                    </>
                  ) : (
                    <span>Unlock Workspace</span>
                  )}
                </button>
              </form>
            )}

            <div className="mt-5 pt-4 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
              <span>Google Drive connected</span>
              <button
                type="button"
                onClick={onGoogleSignOut}
                className="text-slate-600 dark:text-slate-300 hover:text-rose-700 dark:hover:text-rose-400 font-medium"
              >
                Sign out of Google
              </button>
            </div>
          </div>
        )}
      </div>

      <footer className="mt-8 text-center text-xs text-slate-500 dark:text-slate-500">
        KinLedger Companion · Schema v6 Direct Google Drive Sync
      </footer>
    </div>
  );
};
