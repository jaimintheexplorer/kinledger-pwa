import React, { useMemo, useState } from 'react';
import {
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
  Expense,
  ExpenseScope,
  JOINT_ACCOUNT_ID,
  KinLedgerData,
  Member,
  PendingDriveWrite,
} from '../types/kinledger';
import { formatCurrency, getCurrentMonthISO } from '../utils/finance';
import { generateId } from '../utils/crypto';

interface ExpensesLedgerProps {
  ledger: KinLedgerData;
  activeMember: Member;
  selectedMonth: string;
  onSelectMonth: (month: string) => void;
  onRequestDriveWrite: (write: PendingDriveWrite) => void;
  onAddExpense: () => void;
  onEditExpense: (expense: Expense) => void;
}

const MONTH_NAMES = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

export const ExpensesLedger: React.FC<ExpensesLedgerProps> = ({
  ledger,
  activeMember,
  selectedMonth,
  onSelectMonth,
  onRequestDriveWrite,
  onAddExpense,
  onEditExpense,
}) => {
  const [scopeFilter, setScopeFilter] = useState<'ALL' | ExpenseScope>('ALL');
  const [showDeleted, setShowDeleted] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [historyExpense, setHistoryExpense] = useState<Expense | null>(null);

  const [selectedYearNum, selectedMonthNum] = useMemo(() => {
    const parts = selectedMonth.split('-');
    return [Number(parts[0]) || Number(getCurrentMonthISO().slice(0, 4)), Number(parts[1]) || 1];
  }, [selectedMonth]);

  const availableYears = useMemo(() => {
    const years = new Set<number>();
    const currentY = Number(getCurrentMonthISO().slice(0, 4));
    years.add(currentY);
    years.add(selectedYearNum);
    for (const e of ledger.expenses) {
      const y = Number(e.date.slice(0, 4));
      if (y >= 2000 && y <= 2100) years.add(y);
    }
    return Array.from(years).sort((a, b) => b - a);
  }, [ledger.expenses, selectedYearNum]);

  const memberNameById = useMemo(() => {
    const map = new Map<string, string>();
    map.set(JOINT_ACCOUNT_ID, 'Joint Account');
    for (const m of ledger.members) {
      map.set(m.id, m.name);
    }
    return map;
  }, [ledger.members]);

  const filteredExpenses = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return ledger.expenses
      .filter((e) => {
        if (!e.date.startsWith(selectedMonth)) return false;
        if (!showDeleted && e.isDeleted) return false;
        if (scopeFilter !== 'ALL' && e.scope !== scopeFilter) return false;
        if (q) {
          const hay = `${e.description} ${e.category} ${e.notes || ''} ${
            memberNameById.get(e.paidByMemberId) || ''
          }`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      })
      .sort((a, b) => {
        if (b.date !== a.date) return b.date.localeCompare(a.date);
        return b.updatedAt.localeCompare(a.updatedAt);
      });
  }, [ledger.expenses, selectedMonth, showDeleted, scopeFilter, searchQuery, memberNameById]);

  const activeTotal = useMemo(
    () => filteredExpenses.filter((e) => !e.isDeleted).reduce((s, e) => s + e.amount, 0),
    [filteredExpenses]
  );

  const deletedCountInMonth = useMemo(
    () => ledger.expenses.filter((e) => e.date.startsWith(selectedMonth) && e.isDeleted).length,
    [ledger.expenses, selectedMonth]
  );

  const handleSoftDelete = (expense: Expense) => {
    const nowIso = new Date().toISOString();
    onRequestDriveWrite({
      title: 'Soft-Delete Expense',
      description:
        'This marks the expense as deleted in Google Drive while preserving its full history so you can restore it anytime.',
      details: [
        `${expense.description || expense.category} · ${formatCurrency(expense.amount, ledger.currency)}`,
        `Date: ${expense.date} · Scope: ${expense.scope === 'JOINT' ? 'Joint' : 'Personal'}`,
      ],
      confirmLabel: 'Soft-Delete',
      destructive: true,
      mutate: (remote) => {
        const before = remote.expenses.find((x) => x.id === expense.id) || expense;
        const after: Expense = {
          ...before,
          isDeleted: true,
          deletedAt: nowIso,
          deletedBy: activeMember.email,
          updatedAt: nowIso,
        };
        const audit: AuditLogEntry = {
          id: generateId('aud'),
          timestamp: nowIso,
          actorEmail: activeMember.email,
          actorName: activeMember.name,
          action: 'EXPENSE_SOFT_DELETED',
          entityType: 'EXPENSE',
          entityId: expense.id,
          summary: `Soft-deleted ${expense.category} expense (${formatCurrency(
            expense.amount,
            remote.currency
          )}) on ${expense.date}`,
          before: { ...before },
          after: { ...after },
        };
        return {
          ...remote,
          expenses: remote.expenses.map((x) => (x.id === expense.id ? after : x)),
          auditLogs: [audit, ...remote.auditLogs],
        };
      },
    });
  };

  const handleRestore = (expense: Expense) => {
    const nowIso = new Date().toISOString();
    onRequestDriveWrite({
      title: 'Restore Deleted Expense',
      description: 'Restore this expense back into active household totals and record an audit entry.',
      details: [
        `${expense.description || expense.category} · ${formatCurrency(expense.amount, ledger.currency)}`,
        `Date: ${expense.date}`,
      ],
      confirmLabel: 'Restore Expense',
      mutate: (remote) => {
        const before = remote.expenses.find((x) => x.id === expense.id) || expense;
        const after: Expense = {
          ...before,
          isDeleted: false,
          deletedAt: null,
          deletedBy: null,
          updatedAt: nowIso,
        };
        const audit: AuditLogEntry = {
          id: generateId('aud'),
          timestamp: nowIso,
          actorEmail: activeMember.email,
          actorName: activeMember.name,
          action: 'EXPENSE_RESTORED',
          entityType: 'EXPENSE',
          entityId: expense.id,
          summary: `Restored ${expense.category} expense (${formatCurrency(
            expense.amount,
            remote.currency
          )}) on ${expense.date}`,
          before: { ...before },
          after: { ...after },
        };
        return {
          ...remote,
          expenses: remote.expenses.map((x) => (x.id === expense.id ? after : x)),
          auditLogs: [audit, ...remote.auditLogs],
        };
      },
    });
  };

  const historyEntries = useMemo(() => {
    if (!historyExpense) return [];
    return ledger.auditLogs
      .filter((a) => a.entityId === historyExpense.id)
      .sort((a, b) => b.timestamp.localeCompare(a.timestamp));
  }, [historyExpense, ledger.auditLogs]);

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
            placeholder="Search description, category, payer…"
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
            {formatCurrency(activeTotal, ledger.currency)}
          </span>
        </div>
      </div>

      {/* Expense List */}
      {filteredExpenses.length === 0 ? (
        <div className="rounded-3xl bg-white dark:bg-[#131A22] border border-slate-200 dark:border-slate-800 p-8 text-center">
          <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            No expenses found for {MONTH_NAMES[selectedMonthNum - 1]} {selectedYearNum}
          </p>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Log an expense with the + button below or switch months to inspect prior history.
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
          {filteredExpenses.map((exp) => {
            const payerName = memberNameById.get(exp.paidByMemberId) || 'Member';
            return (
              <div
                key={exp.id}
                className={`p-4 flex items-center justify-between gap-3 ${
                  exp.isDeleted ? 'opacity-65 bg-slate-50/80 dark:bg-slate-900/40' : ''
                }`}
              >
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <span
                      className={`text-sm font-semibold truncate ${
                        exp.isDeleted
                          ? 'line-through text-slate-500 dark:text-slate-400'
                          : 'text-slate-900 dark:text-slate-100'
                      }`}
                    >
                      {exp.description || exp.category}
                    </span>
                  </div>
                  <div className="mt-1 text-xs text-slate-500 dark:text-slate-400 flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
                    <span>{exp.category}</span>
                    <span aria-hidden="true">·</span>
                    <span>{exp.scope === 'JOINT' ? 'Joint' : 'Personal'}</span>
                    <span aria-hidden="true">·</span>
                    <span>Paid by {payerName}</span>
                    <span aria-hidden="true">·</span>
                    <span className="font-numeric">{exp.date}</span>
                    {exp.isDeleted && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="text-rose-700 dark:text-rose-400 font-medium">Deleted</span>
                      </>
                    )}
                  </div>
                </div>

                <div className="flex items-center gap-1 shrink-0">
                  <span
                    className={`font-numeric text-sm font-bold mr-1.5 ${
                      exp.isDeleted
                        ? 'line-through text-slate-400'
                        : 'text-slate-900 dark:text-slate-100'
                    }`}
                  >
                    {formatCurrency(exp.amount, ledger.currency)}
                  </span>

                  <button
                    type="button"
                    onClick={() => setHistoryExpense(exp)}
                    className="min-h-[40px] min-w-[40px] rounded-xl flex items-center justify-center text-slate-500 hover:text-teal-700 dark:hover:text-teal-400 hover:bg-slate-100 dark:hover:bg-slate-800 transition"
                    aria-label={`View audit history for ${exp.description || exp.category}`}
                    title="Audit history"
                  >
                    <History className="w-4 h-4" />
                  </button>

                  {!exp.isDeleted ? (
                    <>
                      <button
                        type="button"
                        onClick={() => onEditExpense(exp)}
                        className="min-h-[40px] min-w-[40px] rounded-xl flex items-center justify-center text-slate-500 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 transition"
                        aria-label={`Edit ${exp.description || exp.category}`}
                        title="Edit"
                      >
                        <Pencil className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleSoftDelete(exp)}
                        className="min-h-[40px] min-w-[40px] rounded-xl flex items-center justify-center text-slate-500 hover:text-rose-700 dark:hover:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/50 transition"
                        aria-label={`Soft-delete ${exp.description || exp.category}`}
                        title="Soft-delete"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </>
                  ) : (
                    <button
                      type="button"
                      onClick={() => handleRestore(exp)}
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

      {/* Per-Expense Before/After Audit Trail Popup */}
      {historyExpense && (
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
                  Audit Trail · {historyExpense.description || historyExpense.category}
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 font-numeric mt-0.5">
                  ID: {historyExpense.id}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setHistoryExpense(null)}
                className="min-h-[44px] min-w-[44px] -mr-2 flex items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
                aria-label="Close audit trail"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-5 overflow-y-auto space-y-3">
              {historyEntries.length === 0 ? (
                <p className="text-xs text-slate-500 dark:text-slate-400 text-center py-6">
                  No before/after audit entries were recorded for this item yet.
                </p>
              ) : (
                historyEntries.map((entry) => (
                  <div
                    key={entry.id}
                    className="rounded-2xl border border-slate-200 dark:border-slate-800 p-3.5 text-xs space-y-2"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-slate-900 dark:text-slate-100">
                        {entry.action.replace(/_/g, ' ')}
                      </span>
                      <span className="font-numeric text-[11px] text-slate-500 dark:text-slate-400">
                        {new Date(entry.timestamp).toLocaleString()}
                      </span>
                    </div>
                    <p className="text-slate-600 dark:text-slate-300">{entry.summary}</p>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400">
                      By {entry.actorName} ({entry.actorEmail})
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1">
                      <div className="rounded-xl bg-slate-50 dark:bg-slate-900 p-2.5">
                        <div className="font-semibold text-slate-500 dark:text-slate-400 mb-1">Before</div>
                        <pre className="font-numeric text-[11px] text-slate-700 dark:text-slate-300 whitespace-pre-wrap break-all">
                          {entry.before ? JSON.stringify(entry.before, null, 2) : 'None (created)'}
                        </pre>
                      </div>
                      <div className="rounded-xl bg-teal-50/50 dark:bg-teal-950/30 p-2.5">
                        <div className="font-semibold text-teal-800 dark:text-teal-300 mb-1">After</div>
                        <pre className="font-numeric text-[11px] text-slate-800 dark:text-slate-200 whitespace-pre-wrap break-all">
                          {entry.after ? JSON.stringify(entry.after, null, 2) : 'None'}
                        </pre>
                      </div>
                    </div>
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
