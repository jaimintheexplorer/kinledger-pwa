import React, { useMemo, useState } from 'react';
import {
  Archive,
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  FileJson,
  FolderKanban,
  History,
  LogOut,
  Moon,
  RefreshCw,
  RotateCcw,
  Search,
  Sliders,
  Sun,
  Users,
} from 'lucide-react';
import {
  AuditLogEntry,
  DRIVE_WORKSPACE_FILENAME,
  ExpenseCategory,
  FieldDiff,
  HouseholdMember,
  PendingDriveWrite,
  WorkspaceSnapshot,
  nowUtcIso,
} from '../types/kinledger';
import { buildInviteUrl, isMemberAdmin } from '../utils/invite';
import { generateId } from '../utils/crypto';
import { PWAInstallButton } from './PWAInstallButton';

interface SettingsScreenProps {
  workspace: WorkspaceSnapshot;
  activeMember: HouseholdMember;
  linkedFileId: string;
  lastSyncedAt: string | null;
  isSyncing: boolean;
  isDriveConnected: boolean;
  isReconnectingDrive?: boolean;
  syncError: string | null;
  theme: 'light' | 'dark';
  onToggleTheme: (theme: 'light' | 'dark') => void;
  onSyncNow: () => Promise<void>;
  onReconnectDrive: () => Promise<void>;
  onSwitchMember: () => void;
  onSwitchFile: () => void;
  onSignOut: () => Promise<void>;
  onRequestDriveWrite: (write: PendingDriveWrite) => void;
}

const CURRENCY_OPTIONS = [
  { code: 'USD', symbol: '$' },
  { code: 'EUR', symbol: '€' },
  { code: 'GBP', symbol: '£' },
  { code: 'CAD', symbol: '$' },
  { code: 'AUD', symbol: '$' },
  { code: 'INR', symbol: '₹' },
  { code: 'JPY', symbol: '¥' },
];

export const SettingsScreen: React.FC<SettingsScreenProps> = ({
  workspace,
  activeMember,
  linkedFileId,
  lastSyncedAt,
  isSyncing,
  isDriveConnected,
  isReconnectingDrive = false,
  syncError,
  theme,
  onToggleTheme,
  onSyncNow,
  onReconnectDrive,
  onSwitchMember,
  onSwitchFile,
  onSignOut,
  onRequestDriveWrite,
}) => {
  const [copiedLink, setCopiedLink] = useState(false);
  const [auditSearch, setAuditSearch] = useState('');
  const [expandedAuditId, setExpandedAuditId] = useState<string | null>(null);

  // Editable WorkspaceSettings state
  const [editCurrencyCode, setEditCurrencyCode] = useState(workspace.settings.currencyCode);
  const [editThreshold, setEditThreshold] = useState(workspace.settings.nearLimitThresholdPercent);
  const [editShowJoint, setEditShowJoint] = useState(workspace.settings.showJointExpenses);
  const [editShowPersonal, setEditShowPersonal] = useState(workspace.settings.showPersonalExpenses);

  const isAdmin = useMemo(() => isMemberAdmin(workspace, activeMember), [workspace, activeMember]);
  const liveInviteUrl = useMemo(() => buildInviteUrl(linkedFileId), [linkedFileId]);

  const settingsDirty =
    editCurrencyCode !== workspace.settings.currencyCode ||
    editThreshold !== workspace.settings.nearLimitThresholdPercent ||
    editShowJoint !== workspace.settings.showJointExpenses ||
    editShowPersonal !== workspace.settings.showPersonalExpenses;

  const filteredAuditLogs = useMemo(() => {
    const q = auditSearch.trim().toLowerCase();
    return [...workspace.auditLogs]
      .sort((a, b) => (b.timestamp || '').localeCompare(a.timestamp || ''))
      .filter((entry) => {
        if (!q) return true;
        return `${entry.action} ${entry.entitySummary} ${entry.actorName} ${entry.entityType} ${entry.note}`
          .toLowerCase()
          .includes(q);
      });
  }, [workspace.auditLogs, auditSearch]);

  const handleCopyInviteLink = async () => {
    try {
      await navigator.clipboard.writeText(liveInviteUrl);
      setCopiedLink(true);
      setTimeout(() => setCopiedLink(false), 2500);
    } catch {
      // Ignore clipboard failure
    }
  };

  const handleSaveWorkspaceSettings = (e: React.FormEvent) => {
    e.preventDefault();
    const matchedCurrency = CURRENCY_OPTIONS.find((c) => c.code === editCurrencyCode);
    const nextSymbol = matchedCurrency?.symbol || editCurrencyCode;
    const clampedThreshold = Math.min(95, Math.max(60, Math.round(editThreshold)));

    onRequestDriveWrite({
      title: 'Save Workspace Settings',
      description: `Update shared WorkspaceSettings in ${DRIVE_WORKSPACE_FILENAME} for all Android and PWA devices.`,
      details: [
        `Currency: ${editCurrencyCode} (${nextSymbol})`,
        `Near-Limit Threshold: ${clampedThreshold}%`,
        `Show Joint: ${editShowJoint ? 'Yes' : 'No'} · Show Personal: ${editShowPersonal ? 'Yes' : 'No'}`,
      ],
      confirmLabel: 'Save Settings',
      mutate: (remote) => {
        const nowUtc = nowUtcIso();
        const prev = remote.settings;
        const changes: FieldDiff[] = [];
        if (prev.currencyCode !== editCurrencyCode) {
          changes.push({ field: 'currencyCode', oldValue: prev.currencyCode, newValue: editCurrencyCode });
        }
        if (prev.nearLimitThresholdPercent !== clampedThreshold) {
          changes.push({
            field: 'nearLimitThresholdPercent',
            oldValue: String(prev.nearLimitThresholdPercent),
            newValue: String(clampedThreshold),
          });
        }
        if (prev.showJointExpenses !== editShowJoint) {
          changes.push({
            field: 'showJointExpenses',
            oldValue: String(prev.showJointExpenses),
            newValue: String(editShowJoint),
          });
        }
        if (prev.showPersonalExpenses !== editShowPersonal) {
          changes.push({
            field: 'showPersonalExpenses',
            oldValue: String(prev.showPersonalExpenses),
            newValue: String(editShowPersonal),
          });
        }

        const audit: AuditLogEntry = {
          id: generateId('aud'),
          timestamp: nowUtc,
          actorId: activeMember.id,
          actorName: activeMember.name,
          entityType: 'SETTINGS',
          entityId: 'workspace',
          entitySummary: 'Workspace Settings',
          action: 'UPDATE',
          changes,
          note: '',
        };

        return {
          ...remote,
          settings: {
            ...remote.settings,
            currencyCode: editCurrencyCode,
            currencySymbol: nextSymbol,
            nearLimitThresholdPercent: clampedThreshold,
            showJointExpenses: editShowJoint,
            showPersonalExpenses: editShowPersonal,
            lastModifiedAt: nowUtc,
          },
          auditLogs: [audit, ...remote.auditLogs],
        };
      },
    });
  };

  const handleToggleArchiveCategory = (cat: ExpenseCategory) => {
    const nextArchived = !cat.isArchived;
    onRequestDriveWrite({
      title: nextArchived ? 'Archive Category' : 'Restore Category',
      description: `${
        nextArchived ? 'Archive' : 'Unarchive'
      } "${cat.name}" (${cat.scope}) in ${DRIVE_WORKSPACE_FILENAME}. Existing historical transactions remain intact.`,
      details: [`Category ID: ${cat.id}`, `isArchived: ${String(cat.isArchived)} → ${String(nextArchived)}`],
      confirmLabel: nextArchived ? 'Archive' : 'Restore',
      destructive: nextArchived,
      mutate: (remote) => {
        const nowUtc = nowUtcIso();
        const nextCategories = remote.categories.map((c) =>
          c.id === cat.id ? { ...c, isArchived: nextArchived, lastModifiedAt: nowUtc } : c
        );
        const audit: AuditLogEntry = {
          id: generateId('aud'),
          timestamp: nowUtc,
          actorId: activeMember.id,
          actorName: activeMember.name,
          entityType: 'BUDGET',
          entityId: cat.id,
          entitySummary: `Category ${cat.name}`,
          action: nextArchived ? 'DELETE' : 'RESTORE',
          changes: [
            { field: 'isArchived', oldValue: String(cat.isArchived), newValue: String(nextArchived) },
          ],
          note: '',
        };
        return {
          ...remote,
          categories: nextCategories,
          auditLogs: [audit, ...remote.auditLogs],
        };
      },
    });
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
              {!isDriveConnected
                ? lastSyncedAt
                  ? `Session paused · last synced ${new Date(lastSyncedAt).toLocaleString()}`
                  : 'Session paused · reconnect Google Drive to sync'
                : lastSyncedAt
                ? `Last synced ${new Date(lastSyncedAt).toLocaleString()}`
                : 'Direct Google Drive sync'}
            </p>
          </div>
          {isDriveConnected ? (
            <button
              type="button"
              onClick={onSyncNow}
              disabled={isSyncing}
              className="min-h-[44px] px-4 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-xs font-semibold inline-flex items-center gap-2 transition disabled:opacity-60 whitespace-nowrap shrink-0"
            >
              <RefreshCw className={`w-4 h-4 ${isSyncing ? 'animate-spin' : ''}`} />
              <span>{isSyncing ? 'Syncing…' : 'Sync Now'}</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={onReconnectDrive}
              disabled={isReconnectingDrive}
              className="min-h-[44px] px-4 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold inline-flex items-center gap-2 transition disabled:opacity-60 whitespace-nowrap shrink-0"
            >
              <RefreshCw className={`w-4 h-4 ${isReconnectingDrive ? 'animate-spin' : ''}`} />
              <span>{isReconnectingDrive ? 'Reconnecting…' : 'Reconnect Drive'}</span>
            </button>
          )}
        </div>

        {syncError && (
          <div className="rounded-xl bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-900 px-3.5 py-2.5 text-xs text-rose-800 dark:text-rose-200 break-words">
            {syncError}
          </div>
        )}

        <div className="rounded-2xl bg-slate-50 dark:bg-slate-900/70 border border-slate-200/80 dark:border-slate-800 p-3.5 space-y-2.5">
          <div className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 flex-wrap">
            <FileJson className="w-4 h-4 text-teal-700 dark:text-teal-400 shrink-0" />
            <span className="font-semibold font-numeric">{DRIVE_WORKSPACE_FILENAME}</span>
            <span aria-hidden="true">·</span>
            <span className="font-numeric">Schema v{workspace.schemaVersion}</span>
            <span aria-hidden="true">·</span>
            <span className="font-numeric">
              {workspace.settings.currencyCode} ({workspace.settings.currencySymbol})
            </span>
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

      {/* Shared Workspace Settings (Schema v6 WorkspaceSettings) */}
      <section className="rounded-3xl bg-white dark:bg-[#131A22] border border-slate-200 dark:border-slate-800 p-5 space-y-4">
        <div className="flex items-center gap-2">
          <Sliders className="w-4 h-4 text-teal-700 dark:text-teal-400" />
          <h2 className="text-base font-bold text-slate-900 dark:text-slate-100">
            Workspace Settings
          </h2>
        </div>

        <form onSubmit={handleSaveWorkspaceSettings} className="space-y-3.5">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Currency
              </label>
              <select
                value={editCurrencyCode}
                disabled={!isAdmin}
                onChange={(e) => setEditCurrencyCode(e.target.value)}
                className="w-full min-h-[44px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm text-slate-900 dark:text-slate-100 disabled:opacity-60"
              >
                {CURRENCY_OPTIONS.map((c) => (
                  <option key={c.code} value={c.code}>
                    {c.code} ({c.symbol})
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Near-Limit Warning Threshold ({editThreshold}%)
              </label>
              <input
                type="range"
                min={60}
                max={95}
                step={1}
                disabled={!isAdmin}
                value={editThreshold}
                onChange={(e) => setEditThreshold(Number(e.target.value))}
                className="w-full accent-teal-700 mt-2.5 disabled:opacity-60"
              />
            </div>
          </div>

          <div className="flex flex-wrap gap-4 pt-1">
            <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700 dark:text-slate-300 cursor-pointer min-h-[36px]">
              <input
                type="checkbox"
                disabled={!isAdmin}
                checked={editShowJoint}
                onChange={(e) => setEditShowJoint(e.target.checked)}
                className="w-4 h-4 rounded border-slate-300 text-teal-700 focus:ring-teal-600"
              />
              <span>Show Joint Expenses</span>
            </label>
            <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700 dark:text-slate-300 cursor-pointer min-h-[36px]">
              <input
                type="checkbox"
                disabled={!isAdmin}
                checked={editShowPersonal}
                onChange={(e) => setEditShowPersonal(e.target.checked)}
                className="w-4 h-4 rounded border-slate-300 text-teal-700 focus:ring-teal-600"
              />
              <span>Show Personal Expenses</span>
            </label>
          </div>

          {isAdmin && settingsDirty && (
            <button
              type="submit"
              className="min-h-[42px] px-4 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-xs font-semibold"
            >
              Save Workspace Settings to Drive
            </button>
          )}
        </form>
      </section>

      {/* Drive Categories Mirror (Zero Hardcoded Defaults) */}
      <section className="rounded-3xl bg-white dark:bg-[#131A22] border border-slate-200 dark:border-slate-800 p-5 space-y-3.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <FolderKanban className="w-4 h-4 text-teal-700 dark:text-teal-400" />
            <h2 className="text-base font-bold text-slate-900 dark:text-slate-100">
              Drive Categories
            </h2>
          </div>
          <span className="font-numeric text-xs text-slate-500 dark:text-slate-400">
            {workspace.categories.length} synced
          </span>
        </div>

        {workspace.categories.length === 0 ? (
          <p className="text-xs text-slate-500 dark:text-slate-400">
            No categories found in {DRIVE_WORKSPACE_FILENAME}. Create a joint category from Home or when adding a transaction.
          </p>
        ) : (
          <div className="divide-y divide-slate-100 dark:divide-slate-800 max-h-60 overflow-y-auto -mx-2 px-2">
            {workspace.categories.map((cat) => (
              <div key={cat.id} className="py-2.5 flex items-center justify-between gap-2 text-xs">
                <div className="min-w-0">
                  <div
                    className={`font-semibold truncate ${
                      cat.isArchived
                        ? 'line-through text-slate-400'
                        : 'text-slate-900 dark:text-slate-100'
                    }`}
                  >
                    {cat.name}
                  </div>
                  <div className="text-[11px] font-numeric text-slate-500 dark:text-slate-400 truncate">
                    {cat.scope} · {cat.id}
                    {cat.isArchived ? ' · Archived' : ''}
                  </div>
                </div>
                {isAdmin && (
                  <button
                    type="button"
                    onClick={() => handleToggleArchiveCategory(cat)}
                    className="min-h-[34px] px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 text-[11px] font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 inline-flex items-center gap-1 shrink-0"
                  >
                    {cat.isArchived ? (
                      <>
                        <RotateCcw className="w-3 h-3" />
                        <span>Restore</span>
                      </>
                    ) : (
                      <>
                        <Archive className="w-3 h-3" />
                        <span>Archive</span>
                      </>
                    )}
                  </button>
                )}
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Appearance & PWA Install */}
      <section className="rounded-3xl bg-white dark:bg-[#131A22] border border-slate-200 dark:border-slate-800 p-5 space-y-4">
        <div className="flex items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-bold text-slate-900 dark:text-slate-100">
              Device Appearance
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Workspace default: {workspace.settings.themeMode}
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
            placeholder="Filter by entity, action, or member…"
            className="w-full min-h-[44px] pl-10 pr-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-teal-600"
          />
        </div>

        {filteredAuditLogs.length === 0 ? (
          <p className="text-xs text-slate-500 dark:text-slate-400 text-center py-6">
            No audit log entries match your filter.
          </p>
        ) : (
          <div className="divide-y divide-slate-100 dark:divide-slate-800 max-h-[380px] overflow-y-auto -mx-2 px-2">
            {filteredAuditLogs.slice(0, 60).map((entry) => {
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
                        {entry.entitySummary || `${entry.entityType} ${entry.action}`}
                      </div>
                      <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400 flex flex-wrap items-center gap-x-1.5">
                        <span>
                          {entry.entityType} · {entry.action}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span>{entry.actorName || entry.actorId}</span>
                        <span aria-hidden="true">·</span>
                        <span className="font-numeric">
                          {entry.timestamp ? new Date(entry.timestamp).toLocaleString() : '—'}
                        </span>
                      </div>
                    </div>
                    <span className="text-slate-400 mt-1 shrink-0">
                      {isOpen ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
                    </span>
                  </button>

                  {isOpen && (
                    <div className="mt-2 rounded-xl bg-slate-50 dark:bg-slate-900 p-3 text-[11px] space-y-1.5">
                      {entry.changes.length === 0 ? (
                        <div className="text-slate-500 dark:text-slate-400">No field diffs recorded.</div>
                      ) : (
                        entry.changes.map((diff, idx) => (
                          <div key={idx} className="font-numeric text-slate-700 dark:text-slate-300 break-words">
                            <span className="font-semibold">{diff.field}:</span>{' '}
                            <span className="text-slate-500">{diff.oldValue || '∅'}</span> →{' '}
                            <span className="text-teal-700 dark:text-teal-400 font-semibold">
                              {diff.newValue || '∅'}
                            </span>
                          </div>
                        ))
                      )}
                      {entry.note && (
                        <div className="text-slate-600 dark:text-slate-300 pt-1 border-t border-slate-200 dark:border-slate-800">
                          Note: {entry.note}
                        </div>
                      )}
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
              {activeMember.email || 'Record-only'} · {isAdmin ? 'Admin' : 'Member'} · {activeMember.role}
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
