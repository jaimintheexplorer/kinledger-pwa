import React, { useMemo, useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  FileJson,
  History,
  LogOut,
  Moon,
  RefreshCw,
  Search,
  Sun,
  Users,
} from 'lucide-react';
import { KinLedgerData, Member } from '../types/kinledger';
import { buildInviteUrl, isMemberAdmin } from '../utils/invite';
import { PWAInstallButton } from './PWAInstallButton';

interface SettingsScreenProps {
  ledger: KinLedgerData;
  activeMember: Member;
  linkedFileId: string;
  lastSyncedAt: string | null;
  isSyncing: boolean;
  syncError: string | null;
  theme: 'light' | 'dark';
  onToggleTheme: (theme: 'light' | 'dark') => void;
  onSyncNow: () => Promise<void>;
  onSwitchMember: () => void;
  onSwitchFile: () => void;
  onSignOut: () => Promise<void>;
}

export const SettingsScreen: React.FC<SettingsScreenProps> = ({
  ledger,
  activeMember,
  linkedFileId,
  lastSyncedAt,
  isSyncing,
  syncError,
  theme,
  onToggleTheme,
  onSyncNow,
  onSwitchMember,
  onSwitchFile,
  onSignOut,
}) => {
  const [copiedLink, setCopiedLink] = useState(false);
  const [auditSearch, setAuditSearch] = useState('');
  const [expandedAuditId, setExpandedAuditId] = useState<string | null>(null);

  const filteredAuditLogs = useMemo(() => {
    const q = auditSearch.trim().toLowerCase();
    return [...ledger.auditLogs]
      .sort((a, b) => b.timestamp.localeCompare(a.timestamp))
      .filter((entry) => {
        if (!q) return true;
        return `${entry.action} ${entry.summary} ${entry.actorName} ${entry.actorEmail} ${entry.entityType}`
          .toLowerCase()
          .includes(q);
      });
  }, [ledger.auditLogs, auditSearch]);

  const isAdmin = useMemo(() => isMemberAdmin(ledger, activeMember), [ledger, activeMember]);
  const liveInviteUrl = useMemo(() => buildInviteUrl(linkedFileId), [linkedFileId]);

  const handleCopyInviteLink = async () => {
    try {
      await navigator.clipboard.writeText(liveInviteUrl);
      setCopiedLink(true);
      setTimeout(() => setCopiedLink(false), 2500);
    } catch {
      // Clipboard fallback ignored gracefully
    }
  };

  return (
    <div className="space-y-5">
      {/* Sync & Linked Google Drive File */}
      <section className="rounded-3xl bg-white dark:bg-[#131A22] border border-slate-200 dark:border-slate-800 p-5 space-y-4">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 className="text-base font-bold text-slate-900 dark:text-slate-100">
              Google Drive Sync
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              {lastSyncedAt
                ? `Last synced ${new Date(lastSyncedAt).toLocaleString()}`
                : 'Connected directly to Google Drive'}
            </p>
          </div>
          <button
            type="button"
            onClick={onSyncNow}
            disabled={isSyncing}
            className="min-h-[44px] px-4 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-xs font-semibold inline-flex items-center gap-2 transition disabled:opacity-60 whitespace-nowrap shrink-0"
          >
            <RefreshCw className={`w-4 h-4 ${isSyncing ? 'animate-spin' : ''}`} />
            <span>{isSyncing ? 'Syncing…' : 'Sync Now'}</span>
          </button>
        </div>

        {syncError && (
          <div className="rounded-xl bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-900 px-3.5 py-2.5 text-xs text-rose-800 dark:text-rose-200">
            {syncError}
          </div>
        )}

        <div className="rounded-2xl bg-slate-50 dark:bg-slate-900/70 border border-slate-200/80 dark:border-slate-800 p-3.5 space-y-2.5">
          <div className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300">
            <FileJson className="w-4 h-4 text-teal-700 dark:text-teal-400 shrink-0" />
            <span className="font-semibold truncate">{ledger.householdName}</span>
            <span aria-hidden="true">·</span>
            <span className="font-numeric">{ledger.currency}</span>
          </div>
          <div className="text-[11px] font-numeric text-slate-500 dark:text-slate-400 break-all">
            File ID: {linkedFileId}
          </div>
          {isAdmin && (
            <div className="text-[11px] font-numeric text-teal-800 dark:text-teal-300 break-all">
              Invite URL: {liveInviteUrl}
            </div>
          )}
          <div className="flex flex-wrap gap-2 pt-1">
            {isAdmin && (
              <button
                type="button"
                onClick={handleCopyInviteLink}
                className="min-h-[40px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#131A22] text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 inline-flex items-center gap-1.5"
              >
                {copiedLink ? (
                  <>
                    <Check className="w-3.5 h-3.5 text-emerald-600" />
                    <span>Copied Invite Link</span>
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5" />
                    <span>Copy Invite Link</span>
                  </>
                )}
              </button>
            )}
            <button
              type="button"
              onClick={onSwitchFile}
              className="min-h-[40px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#131A22] text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
            >
              Change File
            </button>
          </div>
        </div>
      </section>

      {/* Appearance & PWA Install */}
      <section className="rounded-3xl bg-white dark:bg-[#131A22] border border-slate-200 dark:border-slate-800 p-5 space-y-4">
        <div className="flex items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-bold text-slate-900 dark:text-slate-100">
              Appearance
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Choose Light or Dark theme
            </p>
          </div>
          <div className="inline-flex p-1 rounded-xl bg-slate-100 dark:bg-slate-900 border border-slate-200/70 dark:border-slate-800">
            <button
              type="button"
              onClick={() => onToggleTheme('light')}
              className={`min-h-[38px] px-3 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 transition ${
                theme === 'light'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-500 dark:text-slate-400'
              }`}
            >
              <Sun className="w-3.5 h-3.5" />
              <span>Light</span>
            </button>
            <button
              type="button"
              onClick={() => onToggleTheme('dark')}
              className={`min-h-[38px] px-3 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 transition ${
                theme === 'dark'
                  ? 'bg-[#1B2430] text-slate-100 shadow-xs'
                  : 'text-slate-500 dark:text-slate-400'
              }`}
            >
              <Moon className="w-3.5 h-3.5" />
              <span>Dark</span>
            </button>
          </div>
        </div>

        <PWAInstallButton />
      </section>

      {/* Audit Log Viewer */}
      <section className="rounded-3xl bg-white dark:bg-[#131A22] border border-slate-200 dark:border-slate-800 p-5 space-y-3.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <History className="w-4 h-4 text-teal-700 dark:text-teal-400" />
            <h2 className="text-base font-bold text-slate-900 dark:text-slate-100">
              Audit Log
            </h2>
          </div>
          <span className="font-numeric text-xs text-slate-500 dark:text-slate-400">
            {filteredAuditLogs.length} {filteredAuditLogs.length === 1 ? 'entry' : 'entries'}
          </span>
        </div>

        <div className="relative">
          <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="search"
            value={auditSearch}
            onChange={(e) => setAuditSearch(e.target.value)}
            placeholder="Filter by action, member, or summary…"
            className="w-full min-h-[44px] pl-10 pr-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-teal-600"
          />
        </div>

        {filteredAuditLogs.length === 0 ? (
          <p className="text-xs text-slate-500 dark:text-slate-400 text-center py-6">
            No audit log entries match your filter.
          </p>
        ) : (
          <div className="divide-y divide-slate-100 dark:divide-slate-800 max-h-[380px] overflow-y-auto -mx-2 px-2">
            {filteredAuditLogs.slice(0, 50).map((entry) => {
              const isOpen = expandedAuditId === entry.id;
              return (
                <div key={entry.id} className="py-3">
                  <button
                    type="button"
                    onClick={() => setExpandedAuditId(isOpen ? null : entry.id)}
                    className="w-full text-left flex items-start justify-between gap-3 min-h-[44px]"
                  >
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                        {entry.summary || entry.action.replace(/_/g, ' ')}
                      </div>
                      <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400 flex flex-wrap items-center gap-x-1.5">
                        <span>{entry.action.replace(/_/g, ' ')}</span>
                        <span aria-hidden="true">·</span>
                        <span>{entry.actorName}</span>
                        <span aria-hidden="true">·</span>
                        <span className="font-numeric">{new Date(entry.timestamp).toLocaleString()}</span>
                      </div>
                    </div>
                    <span className="text-slate-400 mt-1 shrink-0">
                      {isOpen ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
                    </span>
                  </button>

                  {isOpen && (
                    <div className="mt-2.5 grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11px]">
                      <div className="rounded-xl bg-slate-50 dark:bg-slate-900 p-2.5">
                        <div className="font-semibold text-slate-500 dark:text-slate-400 mb-1">Before</div>
                        <pre className="font-numeric text-slate-700 dark:text-slate-300 whitespace-pre-wrap break-all">
                          {entry.before ? JSON.stringify(entry.before, null, 2) : 'None'}
                        </pre>
                      </div>
                      <div className="rounded-xl bg-teal-50/50 dark:bg-teal-950/30 p-2.5">
                        <div className="font-semibold text-teal-800 dark:text-teal-300 mb-1">After</div>
                        <pre className="font-numeric text-slate-800 dark:text-slate-200 whitespace-pre-wrap break-all">
                          {entry.after ? JSON.stringify(entry.after, null, 2) : 'None'}
                        </pre>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Member Session & Sign Out */}
      <section className="rounded-3xl bg-white dark:bg-[#131A22] border border-slate-200 dark:border-slate-800 p-5 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div className="min-w-0">
            <div className="text-sm font-bold text-slate-900 dark:text-slate-100 truncate">
              {activeMember.name}
            </div>
            <div className="text-xs text-slate-500 dark:text-slate-400 truncate">
              {activeMember.email} · {isAdmin ? 'Admin' : 'Member'} · {activeMember.inviteStatus}
            </div>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1">
          <button
            type="button"
            onClick={onSwitchMember}
            className="min-h-[46px] px-4 rounded-xl border border-slate-300 dark:border-slate-700 text-sm font-medium text-slate-800 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-800 inline-flex items-center justify-center gap-2 transition"
          >
            <Users className="w-4 h-4" />
            <span>Switch Member</span>
          </button>

          <button
            type="button"
            onClick={onSignOut}
            className="min-h-[46px] px-4 rounded-xl bg-rose-700 hover:bg-rose-800 text-white text-sm font-semibold inline-flex items-center justify-center gap-2 transition"
          >
            <LogOut className="w-4 h-4" />
            <span>Sign Out</span>
          </button>
        </div>
      </section>
    </div>
  );
};
