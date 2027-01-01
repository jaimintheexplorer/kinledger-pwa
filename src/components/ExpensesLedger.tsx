import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  History,
  Pencil,
  Plus,
  RotateCcw,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import {
  AuditLogEntry,
  CategoryScope,
  HouseholdMember,
  PAYMENT_SOURCE_JOINT_POOL,
  PaymentMethod,
  PendingDriveWrite,
  Transaction,
  WorkspaceSnapshot,
  nowUtcIso,
} from '../types/kinledger';
import { buildCategoryMap, formatCurrency, getCurrentMonthISO } from '../utils/finance';
import { generateId } from '../utils/crypto';

interface ExpensesLedgerProps {
  workspace: WorkspaceSnapshot;
  activeMember: HouseholdMember;
  selectedMonth: string;
  onSelectMonth: (month: string) => void;
  onRequestDriveWrite: (write: PendingDriveWrite) => void;
  onAddExpense: () => void;
  onEditTransaction: (tx: Transaction) => void;
}

const MONTH_NAMES = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

const PAYMENT_METHOD_SHORT: Record<PaymentMethod, string> = {
  AUTO_PAY: 'Auto Pay',
  DEBIT_CARD: 'Debit',
  CREDIT_CARD: 'Credit',
  CASH: 'Cash',
  BANK_TRANSFER: 'Bank Transfer',
};

export const ExpensesLedger: React.FC<ExpensesLedgerProps> = ({
  workspace,
  activeMember,
  selectedMonth,
  onSelectMonth,
  onRequestDriveWrite,
  onAddExpense,
  onEditTransaction,
}) => {
  const { currencyCode, currencySymbol } = workspace.settings;
  const fmt = (val: number) => formatCurrency(val, currencyCode, currencySymbol);

  const [scopeFilter, setScopeFilter] = useState<'ALL' | CategoryScope>('ALL');
  const [showDeleted, setShowDeleted] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [historyTx, setHistoryTx] = useState<Transaction | null>(null);

  const [selectedYearNum, selectedMonthNum] = useMemo(() => {
    const parts = selectedMonth.split('-');
    return [Number(parts[0]) || Number(getCurrentMonthISO().slice(0, 4)), Number(parts[1]) || 1];
  }, [selectedMonth]);

  const categoryMap = useMemo(() => buildCategoryMap(workspace), [workspace]);

  const availableYears = useMemo(() => {
    const years = new Set<number>();
    const currentY = Number(getCurrentMonthISO().slice(0, 4));
    years.add(currentY);
    years.add(selectedYearNum);
    for (const tx of workspace.transactions) {
      const y = Number(tx.monthKey.slice(0, 4));
      if (y >= 2000 && y <= 2100) years.add(y);
    }
    return Array.from(years).sort((a, b) => b - a);
  }, [workspace.transactions, selectedYearNum]);

  const payerNameById = useMemo(() => {
    const map = new Map<string, string>();
    map.set(PAYMENT_SOURCE_JOINT_POOL, 'Joint Pool');
    for (const m of workspace.members) {
      map.set(m.id, m.name);
    }
    return map;
  }, [workspace.members]);

  const filteredTransactions = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return workspace.transactions
      .filter((tx) => {
        if (tx.monthKey !== selectedMonth) return false;
        if (!showDeleted && tx.isDeleted) return false;
        const cat = categoryMap.get(tx.categoryId);
        if (scopeFilter !== 'ALL') {
          if (!cat || cat.scope !== scopeFilter) return false;
        }
        if (q) {
          const hay = `${tx.description} ${cat?.name || tx.categoryId} ${tx.remark || ''} ${
            payerNameById.get(tx.paymentSourceId) || tx.paymentSourceId
          } ${tx.paymentMethod}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      })
      .sort((a, b) => {
        if (b.date !== a.date) return b.date.localeCompare(a.date);
        return (b.lastModifiedAt || '').localeCompare(a.lastModifiedAt || '');
      });
  }, [
    workspace.transactions,
    selectedMonth,
    showDeleted,
    scopeFilter,
    searchQuery,
    categoryMap,
    payerNameById,
  ]);

  const activeTotal = useMemo(
    () => filteredTransactions.filter((t) => !t.isDeleted).reduce((s, t) => s + t.amount, 0),
    [filteredTransactions]
  );

  const deletedCountInMonth = useMemo(
    () => workspace.transactions.filter((t) => t.monthKey === selectedMonth && t.isDeleted).length,
    [workspace.transactions, selectedMonth]
  );

  const handleSoftDelete = (tx: Transaction) => {
    const cat = categoryMap.get(tx.categoryId);
    const catLabel = cat?.name || tx.categoryId;
    onRequestDriveWrite({
      title: 'Soft-Delete Transaction',
      description:
        'Marks this transaction as deleted (isDeleted: true) in kinledger_workspace.json while preserving its audit trail.',
      details: [
        `${tx.description || catLabel} · ${fmt(tx.amount)}`,
        `Date: ${tx.date} · Category: ${catLabel}`,
      ],
      confirmLabel: 'Soft-Delete',
      destructive: true,
      mutate: (remote) => {
        const nowUtc = nowUtcIso();
        const before = remote.transactions.find((x) => x.id === tx.id) || tx;
        const after: Transaction = {
          ...before,
          isDeleted: true,
          lastModifiedBy: activeMember.id,
          lastModifiedByName: activeMember.name,
          lastModifiedAt: nowUtc,
        };
        const audit: AuditLogEntry = {
          id: generateId('aud'),
          timestamp: nowUtc,
          actorId: activeMember.id,
          actorName: activeMember.name,
          entityType: 'TRANSACTION',
          entityId: tx.id,
          entitySummary: `${tx.description || catLabel} (${fmt(tx.amount)})`,
          action: 'DELETE',
          changes: [{ field: 'isDeleted', oldValue: 'false', newValue: 'true' }],
          note: '',
        };
        return {
          ...remote,
          transactions: remote.transactions.map((x) => (x.id === tx.id ? after : x)),
          auditLogs: [audit, ...remote.auditLogs],
        };
      },
    });
  };

  const handleRestore = (tx: Transaction) => {
    const cat = categoryMap.get(tx.categoryId);
    const catLabel = cat?.name || tx.categoryId;
    onRequestDriveWrite({
      title: 'Restore Deleted Transaction',
      description: 'Restores this transaction (isDeleted: false) into active totals in Google Drive.',
      details: [`${tx.description || catLabel} · ${fmt(tx.amount)}`, `Date: ${tx.date}`],
      confirmLabel: 'Restore',
      mutate: (remote) => {
        const nowUtc = nowUtcIso();
        const before = remote.transactions.find((x) => x.id === tx.id) || tx;
        const after: Transaction = {
          ...before,
          isDeleted: false,
          lastModifiedBy: activeMember.id,
          lastModifiedByName: activeMember.name,
          lastModifiedAt: nowUtc,
        };
        const audit: AuditLogEntry = {
          id: generateId('aud'),
          timestamp: nowUtc,
          actorId: activeMember.id,
          actorName: activeMember.name,
          entityType: 'TRANSACTION',
          entityId: tx.id,
          entitySummary: `${tx.description || catLabel} (${fmt(tx.amount)})`,
          action: 'RESTORE',
          changes: [{ field: 'isDeleted', oldValue: 'true', newValue: 'false' }],
          note: '',
        };
        return {
          ...remote,
          transactions: remote.transactions.map((x) => (x.id === tx.id ? after : x)),
          auditLogs: [audit, ...remote.auditLogs],
        };
      },
    });
  };

  const historyEntries = useMemo(() => {
    if (!historyTx) return [];
    return workspace.auditLogs
      .filter((a) => a.entityId === historyTx.id)
      .sort((a, b) => (b.timestamp || '').localeCompare(a.timestamp || ''));
  }, [historyTx, workspace.auditLogs]);

  return (
    <div className="space-y-4">
      {/* Month & Year Selector Row */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
        <div>
          <label htmlFor="ledger-month" className="sr-only">
            Month
          </label>
          <select
            id="ledger-month"
            value={selectedMonthNum}
            onChange={(e) =>
              onSelectMonth(`${selectedYearNum}-${String(Number(e.target.value)).padStart(2, '0')}`)
            }
            className="w-full min-h-[44px] px-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#131A22] text-sm font-semibold text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-teal-600"
          >
            {MONTH_NAMES.map((name, idx) => (
              <option key={name} value={idx + 1}>
                {name}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label htmlFor="ledger-year" className="sr-only">
            Year
          </label>
          <select
            id="ledger-year"
            value={selectedYearNum}
            onChange={(e) =>
              onSelectMonth(`${Number(e.target.value)}-${String(selectedMonthNum).padStart(2, '0')}`)
            }
            className="w-full min-h-[44px] px-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#131A22] text-sm font-semibold font-numeric text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-teal-600"
          >
            {availableYears.map((y) => (
              <option key={y} value={y}>
                {y}
              </option>
            ))}
          </select>
        </div>

        {/* Search input */}
        <div className="col-span-2 relative">
          <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search description, category, source…"
            className="w-full min-h-[44px] pl-10 pr-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#131A22] text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-teal-600"
          />
        </div>
      </div>

      {/* Interactive Scope Segmented Filter + Deleted Toggle */}
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="inline-flex items-center p-1 rounded-xl bg-slate-200/70 dark:bg-slate-800/80">
          {(['ALL', 'JOINT', 'PERSONAL'] as const).map((sc) => (
            <button
              key={sc}
              type="button"
              onClick={() => setScopeFilter(sc)}
              className={`min-h-[36px] px-3.5 rounded-lg text-xs font-semibold transition whitespace-nowrap ${
                scopeFilter === sc
                  ? 'bg-white dark:bg-[#131A22] text-slate-900 dark:text-slate-100 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              {sc === 'ALL' ? 'All' : sc === 'JOINT' ? 'Joint' : 'Personal'}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-3">
          <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-600 dark:text-slate-300 cursor-pointer min-h-[40px]">
            <input
              type="checkbox"
              checked={showDeleted}
              onChange={(e) => setShowDeleted(e.target.checked)}
              className="w-4 h-4 rounded border-slate-300 text-teal-700 focus:ring-teal-600"
            />
            <span>Deleted ({deletedCountInMonth})</span>
          </label>
          <span className="font-numeric text-sm font-bold text-slate-900 dark:text-slate-100">
            {fmt(activeTotal)}
          </span>
        </div>
      </div>

      {/* Transactions List */}
      {filteredTransactions.length === 0 ? (
        <div className="rounded-3xl bg-white dark:bg-[#131A22] border border-slate-200 dark:border-slate-800 p-8 text-center">
          <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            No transactions found for {MONTH_NAMES[selectedMonthNum - 1]} {selectedYearNum}
          </p>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Tap + below to log a transaction or switch months to inspect prior history.
          </p>
          <button
            type="button"
            onClick={onAddExpense}
            className="mt-4 min-h-[44px] px-4 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-xs font-semibold inline-flex items-center gap-1.5"
          >
            <Plus className="w-4 h-4" />
            Add Expense
          </button>
        </div>
      ) : (
        <div className="rounded-3xl bg-white dark:bg-[#131A22] border border-slate-200 dark:border-slate-800 divide-y divide-slate-100 dark:divide-slate-800 overflow-hidden">
          {filteredTransactions.map((tx) => {
            const cat = categoryMap.get(tx.categoryId);
            const payerName = payerNameById.get(tx.paymentSourceId) || tx.paymentSourceId;
            return (
              <div
                key={tx.id}
                className={`p-4 flex items-center justify-between gap-3 ${
                  tx.isDeleted ? 'opacity-65 bg-slate-50/80 dark:bg-slate-900/40' : ''
                }`}
              >
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span
                      className={`text-sm font-semibold truncate ${
                        tx.isDeleted
                          ? 'line-through text-slate-500 dark:text-slate-400'
                          : 'text-slate-900 dark:text-slate-100'
                      }`}
                    >
                      {tx.description || cat?.name || tx.categoryId}
                    </span>
                    {tx.status !== 'PAID' && (
                      <span className="text-[10px] font-semibold uppercase tracking-wide px-1.5 py-0.5 rounded bg-amber-50 dark:bg-amber-950/50 text-amber-800 dark:text-amber-300 border border-amber-200/70 dark:border-amber-800/60">
                        {tx.status}
                      </span>
                    )}
                  </div>
                  <div className="mt-1 text-xs text-slate-500 dark:text-slate-400 flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
                    {cat ? (
                      <>
                        <span>{cat.name}</span>
                        <span aria-hidden="true">·</span>
                        <span>{cat.scope === 'JOINT' ? 'Joint' : 'Personal'}</span>
                      </>
                    ) : (
                      <span className="inline-flex items-center gap-1 text-amber-700 dark:text-amber-400 font-medium">
                        <AlertTriangle className="w-3 h-3" />
                        Missing category ({tx.categoryId})
                      </span>
                    )}
                    <span aria-hidden="true">·</span>
                    <span>{payerName}</span>
                    <span aria-hidden="true">·</span>
                    <span>{PAYMENT_METHOD_SHORT[tx.paymentMethod] || tx.paymentMethod}</span>
                    <span aria-hidden="true">·</span>
                    <span className="font-numeric">{tx.date}</span>
                    {tx.isDeleted && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="text-rose-700 dark:text-rose-400 font-medium">Deleted</span>
                      </>
                    )}
                  </div>
                  {tx.remark && (
                    <div className="mt-1 text-[11px] text-slate-500 dark:text-slate-400 truncate">
                      {tx.remark}
                    </div>
                  )}
                </div>

                <div className="flex items-center gap-1 shrink-0">
                  <span
                    className={`font-numeric text-sm font-bold mr-1.5 ${
                      tx.isDeleted
                        ? 'line-through text-slate-400'
                        : 'text-slate-900 dark:text-slate-100'
                    }`}
                  >
                    {fmt(tx.amount)}
                  </span>

                  <button
                    type="button"
                    onClick={() => setHistoryTx(tx)}
                    className="min-h-[40px] min-w-[40px] rounded-xl flex items-center justify-center text-slate-500 hover:text-teal-700 dark:hover:text-teal-400 hover:bg-slate-100 dark:hover:bg-slate-800 transition"
                    aria-label={`View audit history for ${tx.description || tx.id}`}
                    title="Audit history"
                  >
                    <History className="w-4 h-4" />
                  </button>

                  {!tx.isDeleted ? (
                    <>
                      <button
                        type="button"
                        onClick={() => onEditTransaction(tx)}
                        className="min-h-[40px] min-w-[40px] rounded-xl flex items-center justify-center text-slate-500 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 transition"
                        aria-label={`Edit ${tx.description || tx.id}`}
                        title="Edit"
                      >
                        <Pencil className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleSoftDelete(tx)}
                        className="min-h-[40px] min-w-[40px] rounded-xl flex items-center justify-center text-slate-500 hover:text-rose-700 dark:hover:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/50 transition"
                        aria-label={`Soft-delete ${tx.description || tx.id}`}
                        title="Soft-delete"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </>
                  ) : (
                    <button
                      type="button"
                      onClick={() => handleRestore(tx)}
                      className="min-h-[40px] px-2.5 rounded-xl inline-flex items-center gap-1 text-xs font-semibold text-teal-700 dark:text-teal-400 hover:bg-teal-50 dark:hover:bg-teal-950/50 transition"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      <span>Restore</span>
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Per-Transaction FieldDiff Audit Trail Popup */}
      {historyTx && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/55 backdrop-blur-xs p-0 sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="expense-audit-title"
        >
          <div className="w-full sm:max-w-lg max-h-[82dvh] flex flex-col rounded-t-3xl sm:rounded-3xl bg-white dark:bg-[#131A22] border-t sm:border border-slate-200 dark:border-slate-800 shadow-2xl">
            <div className="p-5 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between gap-3">
              <div className="min-w-0">
                <h3 id="expense-audit-title" className="text-base font-bold text-slate-900 dark:text-slate-100 truncate">
                  Audit Trail · {historyTx.description || historyTx.id}
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 font-numeric mt-0.5">
                  ID: {historyTx.id} · Created by {historyTx.createdByName || historyTx.createdBy || 'Unknown'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setHistoryTx(null)}
                className="min-h-[44px] min-w-[44px] -mr-2 flex items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
                aria-label="Close audit trail"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-5 overflow-y-auto space-y-3">
              {historyEntries.length === 0 ? (
                <p className="text-xs text-slate-500 dark:text-slate-400 text-center py-6">
                  No audit log entries were recorded for this transaction yet.
                </p>
              ) : (
                historyEntries.map((entry) => (
                  <div
                    key={entry.id}
                    className="rounded-2xl border border-slate-200 dark:border-slate-800 p-3.5 text-xs space-y-2"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-slate-900 dark:text-slate-100">
                        {entry.action} · {entry.entitySummary}
                      </span>
                      <span className="font-numeric text-[11px] text-slate-500 dark:text-slate-400">
                        {entry.timestamp ? new Date(entry.timestamp).toLocaleString() : '—'}
                      </span>
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400">
                      By {entry.actorName || entry.actorId}
                    </div>
                    {entry.changes.length > 0 && (
                      <div className="rounded-xl bg-slate-50 dark:bg-slate-900 p-2.5 space-y-1">
                        {entry.changes.map((diff, idx) => (
                          <div key={idx} className="font-numeric text-[11px] text-slate-700 dark:text-slate-300 break-words">
                            <span className="font-semibold">{diff.field}:</span>{' '}
                            <span className="text-slate-500">{diff.oldValue || '∅'}</span> →{' '}
                            <span className="text-teal-700 dark:text-teal-400 font-semibold">
                              {diff.newValue || '∅'}
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                    {entry.note && (
                      <div className="text-[11px] text-slate-600 dark:text-slate-300">
                        Note: {entry.note}
                      </div>
                    )}
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
