import React, { useEffect, useMemo, useState } from 'react';
import { AlertCircle, X } from 'lucide-react';
import {
  AuditLogEntry,
  Expense,
  ExpenseScope,
  JOINT_ACCOUNT_ID,
  KinLedgerData,
  Member,
  PendingDriveWrite,
} from '../types/kinledger';
import {
  formatCurrency,
  getSharedCategories,
  getTodayLocalISO,
  isFutureDate,
} from '../utils/finance';
import { generateId } from '../utils/crypto';

interface ExpenseFormModalProps {
  isOpen: boolean;
  ledger: KinLedgerData;
  activeMember: Member;
  editingExpense: Expense | null;
  presetCategory?: string;
  onClose: () => void;
  onRequestDriveWrite: (write: PendingDriveWrite) => void;
}

export const ExpenseFormModal: React.FC<ExpenseFormModalProps> = ({
  isOpen,
  ledger,
  activeMember,
  editingExpense,
  presetCategory,
  onClose,
  onRequestDriveWrite,
}) => {
  const todayISO = getTodayLocalISO();

  const [amount, setAmount] = useState('');
  const [date, setDate] = useState(todayISO);
  const [scope, setScope] = useState<ExpenseScope>('JOINT');
  const [category, setCategory] = useState('');
  const [description, setDescription] = useState('');
  const [paidByMemberId, setPaidByMemberId] = useState<string>(JOINT_ACCOUNT_ID);
  const [forMemberId, setForMemberId] = useState<string>('');
  const [notes, setNotes] = useState('');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    setError(null);
    if (editingExpense) {
      setAmount(String(editingExpense.amount));
      setDate(editingExpense.date);
      setScope(editingExpense.scope);
      setCategory(editingExpense.category);
      setDescription(editingExpense.description);
      setPaidByMemberId(editingExpense.paidByMemberId);
      setForMemberId(editingExpense.forMemberId || '');
      setNotes(editingExpense.notes || '');
    } else {
      setAmount('');
      setDate(getTodayLocalISO());
      setScope('JOINT');
      setCategory(presetCategory || '');
      setDescription('');
      setPaidByMemberId(JOINT_ACCOUNT_ID);
      setForMemberId(activeMember.id);
      setNotes('');
    }
  }, [isOpen, editingExpense, presetCategory, activeMember.id]);

  const suggestedCategories = useMemo(
    () => getSharedCategories(ledger, scope).map((c) => c.name),
    [ledger, scope]
  );

  if (!isOpen) return null;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    const parsedAmount = Number(amount);
    if (!Number.isFinite(parsedAmount) || parsedAmount <= 0) {
      setError('Enter a valid expense amount greater than 0.');
      return;
    }

    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      setError('Choose a valid expense date.');
      return;
    }

    // Strictly block future-dated expense logging
    if (isFutureDate(date)) {
      setError(`Future-dated expenses are blocked. Choose ${todayISO} or an earlier date.`);
      return;
    }

    const cleanCategory = category.trim();
    if (!cleanCategory) {
      setError('Enter or select a category.');
      return;
    }

    const cleanDesc = description.trim() || cleanCategory;
    const nowIso = new Date().toISOString();
    const resolvedPaidBy = scope === 'PERSONAL' && paidByMemberId === JOINT_ACCOUNT_ID ? activeMember.id : paidByMemberId;
    const resolvedForMember = scope === 'PERSONAL' ? forMemberId || activeMember.id : undefined;

    if (editingExpense) {
      onRequestDriveWrite({
        title: 'Update Expense in Google Drive',
        description:
          'Save your edits to this expense using pull-before-write merge and record full before/after audit traceability.',
        details: [
          `${cleanDesc} · ${formatCurrency(parsedAmount, ledger.currency)}`,
          `Category: ${cleanCategory} · Date: ${date} · ${scope === 'JOINT' ? 'Joint' : 'Personal'}`,
        ],
        confirmLabel: 'Save Changes',
        mutate: (remote) => {
          const before = remote.expenses.find((x) => x.id === editingExpense.id) || editingExpense;
          const matchedCat = remote.categories.find(
            (c) => !c.isDeleted && c.scope === scope && c.name.toLowerCase() === cleanCategory.toLowerCase()
          );
          const resolvedCategoryName = matchedCat?.name || cleanCategory;
          const after: Expense = {
            ...before,
            date,
            amount: parsedAmount,
            category: resolvedCategoryName,
            categoryId: matchedCat ? matchedCat.id : before.category === resolvedCategoryName ? before.categoryId : undefined,
            scope,
            paidByMemberId: resolvedPaidBy,
            forMemberId: resolvedForMember,
            description: cleanDesc,
            notes: notes.trim() || undefined,
            updatedAt: nowIso,
          };
          const audit: AuditLogEntry = {
            id: generateId('aud'),
            timestamp: nowIso,
            actorEmail: activeMember.email,
            actorName: activeMember.name,
            action: 'EXPENSE_UPDATED',
            entityType: 'EXPENSE',
            entityId: after.id,
            summary: `Updated ${resolvedCategoryName} expense to ${formatCurrency(parsedAmount, remote.currency)} on ${date}`,
            before: { ...before },
            after: { ...after },
          };
          return {
            ...remote,
            expenses: remote.expenses.map((x) => (x.id === after.id ? after : x)),
            auditLogs: [audit, ...remote.auditLogs],
          };
        },
        onSuccess: () => onClose(),
      });
    } else {
      const newId = generateId('exp');
      onRequestDriveWrite({
        title: 'Log Expense to Google Drive',
        description:
          'Add this new expense to your shared KinLedger JSON file with pull-before-write merging and audit logging.',
        details: [
          `${cleanDesc} · ${formatCurrency(parsedAmount, ledger.currency)}`,
          `Category: ${cleanCategory} · Date: ${date} · ${scope === 'JOINT' ? 'Joint' : 'Personal'}`,
        ],
        confirmLabel: 'Log Expense',
        mutate: (remote) => {
          const matchedCat = remote.categories.find(
            (c) => !c.isDeleted && c.scope === scope && c.name.toLowerCase() === cleanCategory.toLowerCase()
          );
          const resolvedCategoryName = matchedCat?.name || cleanCategory;
          const newExpense: Expense = {
            id: newId,
            date,
            amount: parsedAmount,
            category: resolvedCategoryName,
            categoryId: matchedCat?.id,
            scope,
            paidByMemberId: resolvedPaidBy,
            forMemberId: resolvedForMember,
            description: cleanDesc,
            notes: notes.trim() || undefined,
            isDeleted: false,
            deletedAt: null,
            deletedBy: null,
            createdBy: activeMember.email,
            createdAt: nowIso,
            updatedAt: nowIso,
          };
          const audit: AuditLogEntry = {
            id: generateId('aud'),
            timestamp: nowIso,
            actorEmail: activeMember.email,
            actorName: activeMember.name,
            action: 'EXPENSE_CREATED',
            entityType: 'EXPENSE',
            entityId: newId,
            summary: `Logged ${scope.toLowerCase()} ${resolvedCategoryName} expense of ${formatCurrency(
              parsedAmount,
              remote.currency
            )} on ${date}`,
            before: null,
            after: { ...newExpense },
          };
          return {
            ...remote,
            expenses: [newExpense, ...remote.expenses],
            auditLogs: [audit, ...remote.auditLogs],
          };
        },
        onSuccess: () => onClose(),
      });
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/55 backdrop-blur-xs p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="expense-form-title"
    >
      <div className="w-full sm:max-w-lg max-h-[92dvh] flex flex-col rounded-t-3xl sm:rounded-3xl bg-white dark:bg-[#131A22] border-t sm:border border-slate-200 dark:border-slate-800 shadow-2xl">
        <div className="pt-3 pb-4 px-5 border-b border-slate-100 dark:border-slate-800">
          <div className="w-10 h-1 bg-slate-300 dark:bg-slate-700 rounded-full mx-auto mb-3 sm:hidden" />
          <div className="flex items-center justify-between gap-2">
            <h2 id="expense-form-title" className="text-base font-bold text-slate-900 dark:text-slate-100">
              {editingExpense ? 'Edit Expense' : 'Add Expense'}
            </h2>
            <button
              type="button"
              onClick={onClose}
              className="min-h-[44px] min-w-[44px] -mr-2 flex items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
              aria-label="Close expense form"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        <form onSubmit={handleSubmit} className="p-5 overflow-y-auto space-y-4 pb-safe">
          {/* Scope segmented toggle */}
          <div className="grid grid-cols-2 p-1 rounded-xl bg-slate-100 dark:bg-slate-900 border border-slate-200/60 dark:border-slate-800">
            <button
              type="button"
              onClick={() => {
                setScope('JOINT');
                if (!editingExpense) setPaidByMemberId(JOINT_ACCOUNT_ID);
              }}
              className={`min-h-[40px] rounded-lg text-xs font-semibold transition ${
                scope === 'JOINT'
                  ? 'bg-white dark:bg-[#1B2430] text-slate-900 dark:text-slate-100 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              Joint Household
            </button>
            <button
              type="button"
              onClick={() => {
                setScope('PERSONAL');
                if (paidByMemberId === JOINT_ACCOUNT_ID) setPaidByMemberId(activeMember.id);
                if (!forMemberId) setForMemberId(activeMember.id);
              }}
              className={`min-h-[40px] rounded-lg text-xs font-semibold transition ${
                scope === 'PERSONAL'
                  ? 'bg-white dark:bg-[#1B2430] text-slate-900 dark:text-slate-100 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              Personal
            </button>
          </div>

          {/* Amount & Date */}
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor="exp-amount" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Amount ({ledger.currency})
              </label>
              <input
                id="exp-amount"
                type="number"
                required
                min="0.01"
                step="0.01"
                inputMode="decimal"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                placeholder="0.00"
                className="w-full min-h-[46px] px-3.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-base font-numeric font-bold text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-teal-600"
              />
            </div>

            <div>
              <label htmlFor="exp-date" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Date (no future dates)
              </label>
              <input
                id="exp-date"
                type="date"
                required
                max={todayISO}
                value={date}
                onChange={(e) => setDate(e.target.value)}
                className="w-full min-h-[46px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm font-numeric text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-teal-600"
              />
            </div>
          </div>

          {/* Category */}
          <div>
            <label htmlFor="exp-category" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Category
            </label>
            <input
              id="exp-category"
              type="text"
              required
              list="kinledger-category-suggestions"
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              placeholder="Select or enter category"
              className="w-full min-h-[46px] px-3.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-teal-600"
            />
            <datalist id="kinledger-category-suggestions">
              {suggestedCategories.map((cat) => (
                <option key={cat} value={cat} />
              ))}
            </datalist>
            {suggestedCategories.length > 0 && (
              <div className="mt-2 flex gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
                {suggestedCategories.map((cat) => (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => setCategory(cat)}
                    className={`min-h-[32px] px-2.5 rounded-lg text-xs font-medium border whitespace-nowrap shrink-0 transition ${
                      category === cat
                        ? 'border-teal-700 bg-teal-50 dark:bg-teal-950/50 text-teal-800 dark:text-teal-300'
                        : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                    }`}
                  >
                    {cat}
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Description */}
          <div>
            <label htmlFor="exp-desc" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Description
            </label>
            <input
              id="exp-desc"
              type="text"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Merchant or short note"
              className="w-full min-h-[46px] px-3.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-teal-600"
            />
          </div>

          {/* Paid By & For Member */}
          <div className={scope === 'PERSONAL' ? 'grid grid-cols-2 gap-3' : ''}>
            <div>
              <label htmlFor="exp-paidby" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Paid By
              </label>
              <select
                id="exp-paidby"
                value={paidByMemberId}
                onChange={(e) => setPaidByMemberId(e.target.value)}
                className="w-full min-h-[46px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-teal-600"
              >
                <option value={JOINT_ACCOUNT_ID}>Joint Account</option>
                {ledger.members
                  .filter((m) => m.inviteStatus !== 'DISABLED')
                  .map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.name} {m.id === activeMember.id ? '(You)' : ''}
                    </option>
                  ))}
              </select>
            </div>

            {scope === 'PERSONAL' && (
              <div>
                <label htmlFor="exp-formember" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  For Member
                </label>
                <select
                  id="exp-formember"
                  value={forMemberId || activeMember.id}
                  onChange={(e) => setForMemberId(e.target.value)}
                  className="w-full min-h-[46px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-teal-600"
                >
                  {ledger.members
                    .filter((m) => m.inviteStatus !== 'DISABLED')
                    .map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.name} {m.id === activeMember.id ? '(You)' : ''}
                      </option>
                    ))}
                </select>
              </div>
            )}
          </div>

          {/* Notes */}
          <div>
            <label htmlFor="exp-notes" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Notes (optional)
            </label>
            <textarea
              id="exp-notes"
              rows={2}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Receipt reference or split details"
              className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-teal-600"
            />
          </div>

          {error && (
            <div className="rounded-xl bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-900 px-3.5 py-2.5 text-xs text-rose-800 dark:text-rose-200 flex items-start gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          <div className="flex gap-3 pt-1">
            <button
              type="button"
              onClick={onClose}
              className="flex-1 min-h-[48px] rounded-xl border border-slate-300 dark:border-slate-700 text-sm font-medium text-slate-700 dark:text-slate-200"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="flex-1 min-h-[48px] rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-sm font-semibold"
            >
              {editingExpense ? 'Review & Save' : 'Review & Log'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
