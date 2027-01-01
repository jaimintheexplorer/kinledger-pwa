import React, { useEffect, useMemo, useState } from 'react';
import { AlertCircle, AlertTriangle, X } from 'lucide-react';
import {
  AuditLogEntry,
  CategoryScope,
  ExpenseCategory,
  FieldDiff,
  HouseholdMember,
  PAYMENT_METHODS,
  PAYMENT_SOURCE_JOINT_POOL,
  PaymentMethod,
  PendingDriveWrite,
  TRANSACTION_STATUSES,
  Transaction,
  TransactionStatus,
  WorkspaceSnapshot,
  nowUtcIso,
} from '../types/kinledger';
import {
  buildCategoryMap,
  formatCurrency,
  getTodayLocalISO,
  isFutureDate,
} from '../utils/finance';
import { generateId } from '../utils/crypto';

interface ExpenseFormModalProps {
  isOpen: boolean;
  workspace: WorkspaceSnapshot;
  activeMember: HouseholdMember;
  editingTransaction: Transaction | null;
  presetCategoryId?: string;
  onClose: () => void;
  onRequestDriveWrite: (write: PendingDriveWrite) => void;
}

const PAYMENT_METHOD_LABELS: Record<PaymentMethod, string> = {
  AUTO_PAY: 'Auto Pay',
  DEBIT_CARD: 'Debit Card',
  CREDIT_CARD: 'Credit Card',
  CASH: 'Cash',
  BANK_TRANSFER: 'Bank Transfer',
};

const STATUS_LABELS: Record<TransactionStatus, string> = {
  PAID: 'Paid',
  PENDING: 'Pending',
  SCHEDULED: 'Scheduled',
};

export const ExpenseFormModal: React.FC<ExpenseFormModalProps> = ({
  isOpen,
  workspace,
  activeMember,
  editingTransaction,
  presetCategoryId,
  onClose,
  onRequestDriveWrite,
}) => {
  const todayISO = getTodayLocalISO();
  const { currencyCode, currencySymbol } = workspace.settings;
  const fmt = (val: number) => formatCurrency(val, currencyCode, currencySymbol);

  const categoryMap = useMemo(() => buildCategoryMap(workspace), [workspace]);
  const activeMembers = useMemo(
    () => workspace.members.filter((m) => m.isActive),
    [workspace.members]
  );
  const memberNameMap = useMemo(() => {
    const map = new Map<string, string>();
    map.set(PAYMENT_SOURCE_JOINT_POOL, 'Joint Pool');
    for (const m of workspace.members) {
      map.set(m.id, m.name);
    }
    return map;
  }, [workspace.members]);

  const [amount, setAmount] = useState('');
  const [date, setDate] = useState(todayISO);
  const [scope, setScope] = useState<CategoryScope>('JOINT');
  const [categoryId, setCategoryId] = useState('');
  const [newCategoryName, setNewCategoryName] = useState('');
  const [newCategoryOwnerId, setNewCategoryOwnerId] = useState(activeMember.id);
  const [description, setDescription] = useState('');
  const [paymentSourceId, setPaymentSourceId] = useState<string>(PAYMENT_SOURCE_JOINT_POOL);
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('DEBIT_CARD');
  const [status, setStatus] = useState<TransactionStatus>('PAID');
  const [remark, setRemark] = useState('');
  const [error, setError] = useState<string | null>(null);

  const categoriesForScope = useMemo(
    () => workspace.categories.filter((c) => !c.isArchived && c.scope === scope),
    [workspace.categories, scope]
  );

  useEffect(() => {
    if (!isOpen) return;
    setError(null);
    setNewCategoryName('');
    setNewCategoryOwnerId(activeMember.id);

    if (editingTransaction) {
      const cat = categoryMap.get(editingTransaction.categoryId);
      const resolvedScope: CategoryScope = cat?.scope || 'JOINT';
      setAmount(String(editingTransaction.amount));
      setDate(editingTransaction.date || todayISO);
      setScope(resolvedScope);
      setCategoryId(editingTransaction.categoryId);
      setDescription(editingTransaction.description);
      setPaymentSourceId(editingTransaction.paymentSourceId || PAYMENT_SOURCE_JOINT_POOL);
      setPaymentMethod(editingTransaction.paymentMethod || 'DEBIT_CARD');
      setStatus(editingTransaction.status || 'PAID');
      setRemark(editingTransaction.remark || '');
    } else {
      const presetCat = presetCategoryId ? categoryMap.get(presetCategoryId) : undefined;
      const initialScope: CategoryScope = presetCat?.scope || 'JOINT';
      const matchingCats = workspace.categories.filter(
        (c) => !c.isArchived && c.scope === initialScope
      );
      setAmount('');
      setDate(getTodayLocalISO());
      setScope(initialScope);
      setCategoryId(presetCat?.id || matchingCats[0]?.id || '');
      setDescription('');
      setPaymentSourceId(
        initialScope === 'PERSONAL' ? activeMember.id : PAYMENT_SOURCE_JOINT_POOL
      );
      setPaymentMethod('DEBIT_CARD');
      setStatus('PAID');
      setRemark('');
    }
  }, [isOpen, editingTransaction, presetCategoryId, activeMember.id, categoryMap, workspace.categories, todayISO]);

  // Keep categoryId aligned when user switches scope tab
  const handleScopeChange = (nextScope: CategoryScope) => {
    setScope(nextScope);
    const nextCats = workspace.categories.filter((c) => !c.isArchived && c.scope === nextScope);
    if (nextScope === 'PERSONAL') {
      const ownPersonal = nextCats.find((c) => c.ownerMemberId === activeMember.id);
      setCategoryId(ownPersonal?.id || nextCats[0]?.id || '');
      if (paymentSourceId === PAYMENT_SOURCE_JOINT_POOL) {
        setPaymentSourceId(activeMember.id);
      }
    } else {
      setCategoryId(nextCats[0]?.id || '');
      if (!editingTransaction) {
        setPaymentSourceId(PAYMENT_SOURCE_JOINT_POOL);
      }
    }
  };

  if (!isOpen) return null;

  const isCreatingNewCategory = categoriesForScope.length === 0 || categoryId === '__NEW__';

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    const parsedAmount = Number(amount);
    if (!Number.isFinite(parsedAmount) || parsedAmount <= 0) {
      setError('Enter a valid expense amount greater than 0.');
      return;
    }

    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      setError('Choose a valid date (YYYY-MM-DD).');
      return;
    }

    if (isFutureDate(date)) {
      setError(`Future-dated transactions are blocked. Choose ${todayISO} or an earlier date.`);
      return;
    }

    if (isCreatingNewCategory && !newCategoryName.trim()) {
      setError('Enter a name for the new category.');
      return;
    }
    if (!isCreatingNewCategory && !categoryId) {
      setError('Select a category from your Google Drive workspace.');
      return;
    }

    const monthKey = date.slice(0, 7);
    const resolvedCategoryObj = !isCreatingNewCategory ? categoryMap.get(categoryId) : null;
    const displayCategoryName = isCreatingNewCategory
      ? newCategoryName.trim()
      : resolvedCategoryObj?.name || categoryId;
    const cleanDesc = description.trim() || displayCategoryName;
    const cleanRemark = remark.trim();

    if (editingTransaction) {
      onRequestDriveWrite({
        title: 'Update Transaction in Google Drive',
        description:
          'Save your edits to kinledger_workspace.json using pull-before-write merge and log field diffs.',
        details: [
          `${cleanDesc} · ${fmt(parsedAmount)}`,
          `Category: ${displayCategoryName} (${scope}) · Date: ${date}`,
          `Paid from: ${memberNameMap.get(paymentSourceId) || paymentSourceId} · ${PAYMENT_METHOD_LABELS[paymentMethod]}`,
        ],
        confirmLabel: 'Save Changes',
        mutate: (remote) => {
          const nowUtc = nowUtcIso();
          let nextCategories = remote.categories;
          let finalCategoryId = categoryId;
          let finalCategoryName = displayCategoryName;

          if (isCreatingNewCategory) {
            const createdCat: ExpenseCategory = {
              id: generateId('cat'),
              name: newCategoryName.trim(),
              scope,
              ownerMemberId: scope === 'PERSONAL' ? newCategoryOwnerId || activeMember.id : null,
              iconKey: scope === 'PERSONAL' ? 'person' : 'category',
              isArchived: false,
              lastModifiedAt: nowUtc,
            };
            nextCategories = [...remote.categories, createdCat];
            finalCategoryId = createdCat.id;
            finalCategoryName = createdCat.name;
          }

          const before =
            remote.transactions.find((t) => t.id === editingTransaction.id) || editingTransaction;

          const after: Transaction = {
            ...before,
            date,
            monthKey,
            description: cleanDesc,
            categoryId: finalCategoryId,
            paymentSourceId,
            amount: parsedAmount,
            paymentMethod,
            status,
            remark: cleanRemark,
            lastModifiedBy: activeMember.id,
            lastModifiedByName: activeMember.name,
            lastModifiedAt: nowUtc,
          };

          const changes: FieldDiff[] = [];
          if (before.amount !== after.amount) {
            changes.push({
              field: 'amount',
              oldValue: before.amount.toFixed(2),
              newValue: after.amount.toFixed(2),
            });
          }
          if (before.date !== after.date) {
            changes.push({ field: 'date', oldValue: before.date, newValue: after.date });
          }
          if (before.description !== after.description) {
            changes.push({
              field: 'description',
              oldValue: before.description,
              newValue: after.description,
            });
          }
          if (before.categoryId !== after.categoryId) {
            changes.push({
              field: 'categoryId',
              oldValue: before.categoryId,
              newValue: after.categoryId,
            });
          }
          if (before.paymentSourceId !== after.paymentSourceId) {
            changes.push({
              field: 'paymentSourceId',
              oldValue: before.paymentSourceId,
              newValue: after.paymentSourceId,
            });
          }
          if (before.paymentMethod !== after.paymentMethod) {
            changes.push({
              field: 'paymentMethod',
              oldValue: before.paymentMethod,
              newValue: after.paymentMethod,
            });
          }
          if (before.status !== after.status) {
            changes.push({ field: 'status', oldValue: before.status, newValue: after.status });
          }
          if (before.remark !== after.remark) {
            changes.push({ field: 'remark', oldValue: before.remark, newValue: after.remark });
          }

          const audit: AuditLogEntry = {
            id: generateId('aud'),
            timestamp: nowUtc,
            actorId: activeMember.id,
            actorName: activeMember.name,
            entityType: 'TRANSACTION',
            entityId: after.id,
            entitySummary: `${cleanDesc} (${finalCategoryName})`,
            action: 'UPDATE',
            changes,
            note: cleanRemark,
          };

          return {
            ...remote,
            categories: nextCategories,
            transactions: remote.transactions.map((t) => (t.id === after.id ? after : t)),
            auditLogs: [audit, ...remote.auditLogs],
          };
        },
        onSuccess: () => onClose(),
      });
    } else {
      const newId = generateId('tx');
      onRequestDriveWrite({
        title: 'Log Transaction to Google Drive',
        description:
          'Add this transaction to kinledger_workspace.json using pull-before-write merge.',
        details: [
          `${cleanDesc} · ${fmt(parsedAmount)}`,
          `Category: ${displayCategoryName} (${scope}) · Date: ${date}`,
          `Paid from: ${memberNameMap.get(paymentSourceId) || paymentSourceId} · ${PAYMENT_METHOD_LABELS[paymentMethod]}`,
        ],
        confirmLabel: 'Log Transaction',
        mutate: (remote) => {
          const nowUtc = nowUtcIso();
          let nextCategories = remote.categories;
          let finalCategoryId = categoryId;
          let finalCategoryName = displayCategoryName;

          if (isCreatingNewCategory) {
            const createdCat: ExpenseCategory = {
              id: generateId('cat'),
              name: newCategoryName.trim(),
              scope,
              ownerMemberId: scope === 'PERSONAL' ? newCategoryOwnerId || activeMember.id : null,
              iconKey: scope === 'PERSONAL' ? 'person' : 'category',
              isArchived: false,
              lastModifiedAt: nowUtc,
            };
            nextCategories = [...remote.categories, createdCat];
            finalCategoryId = createdCat.id;
            finalCategoryName = createdCat.name;
          }

          const newTx: Transaction = {
            id: newId,
            date,
            monthKey,
            description: cleanDesc,
            categoryId: finalCategoryId,
            paymentSourceId,
            amount: parsedAmount,
            paymentMethod,
            status,
            remark: cleanRemark,
            createdBy: activeMember.id,
            createdByName: activeMember.name,
            createdAt: nowUtc,
            lastModifiedBy: activeMember.id,
            lastModifiedByName: activeMember.name,
            lastModifiedAt: nowUtc,
            isDeleted: false,
          };

          const audit: AuditLogEntry = {
            id: generateId('aud'),
            timestamp: nowUtc,
            actorId: activeMember.id,
            actorName: activeMember.name,
            entityType: 'TRANSACTION',
            entityId: newId,
            entitySummary: `${cleanDesc} (${finalCategoryName})`,
            action: 'CREATE',
            changes: [
              { field: 'amount', oldValue: '', newValue: parsedAmount.toFixed(2) },
              { field: 'categoryId', oldValue: '', newValue: finalCategoryId },
              { field: 'paymentSourceId', oldValue: '', newValue: paymentSourceId },
              { field: 'date', oldValue: '', newValue: date },
            ],
            note: cleanRemark,
          };

          return {
            ...remote,
            categories: nextCategories,
            transactions: [newTx, ...remote.transactions],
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
              {editingTransaction ? 'Edit Transaction' : 'Add Expense'}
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
              onClick={() => handleScopeChange('JOINT')}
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
              onClick={() => handleScopeChange('PERSONAL')}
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
                Amount ({currencyCode})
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

          {/* Category (strictly from Drive JSON categories) */}
          <div>
            <label htmlFor="exp-category" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              {scope === 'JOINT' ? 'Joint Category' : 'Personal Category'} (from Drive)
            </label>

            {categoriesForScope.length === 0 ? (
              <div className="rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 p-3 text-xs text-amber-900 dark:text-amber-200 space-y-2">
                <div className="flex items-center gap-1.5 font-semibold">
                  <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                  <span>No {scope.toLowerCase()} categories found in Drive JSON</span>
                </div>
                <input
                  type="text"
                  required
                  value={newCategoryName}
                  onChange={(e) => setNewCategoryName(e.target.value)}
                  placeholder={`Create new ${scope.toLowerCase()} category name`}
                  className="w-full min-h-[42px] px-3 rounded-lg border border-amber-300 dark:border-amber-700 bg-white dark:bg-slate-900 text-sm text-slate-900 dark:text-slate-100"
                />
                {scope === 'PERSONAL' && (
                  <select
                    value={newCategoryOwnerId}
                    onChange={(e) => setNewCategoryOwnerId(e.target.value)}
                    className="w-full min-h-[42px] px-3 rounded-lg border border-amber-300 dark:border-amber-700 bg-white dark:bg-slate-900 text-xs text-slate-900 dark:text-slate-100"
                  >
                    {activeMembers.map((m) => (
                      <option key={m.id} value={m.id}>
                        Owner: {m.name}
                      </option>
                    ))}
                  </select>
                )}
              </div>
            ) : (
              <>
                <select
                  id="exp-category"
                  required
                  value={categoryId}
                  onChange={(e) => setCategoryId(e.target.value)}
                  className="w-full min-h-[46px] px-3.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-teal-600"
                >
                  {editingTransaction &&
                    !categoriesForScope.some((c) => c.id === editingTransaction.categoryId) && (
                      <option value={editingTransaction.categoryId}>
                        Unrecognized ID ({editingTransaction.categoryId})
                      </option>
                    )}
                  {categoriesForScope.map((cat) => {
                    const ownerLabel =
                      cat.scope === 'PERSONAL' && cat.ownerMemberId
                        ? ` (${memberNameMap.get(cat.ownerMemberId) || cat.ownerMemberId})`
                        : '';
                    return (
                      <option key={cat.id} value={cat.id}>
                        {cat.name}
                        {ownerLabel}
                      </option>
                    );
                  })}
                  <option value="__NEW__">+ Create new {scope.toLowerCase()} category…</option>
                </select>

                {categoryId === '__NEW__' && (
                  <div className="mt-2.5 space-y-2 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-3">
                    <input
                      type="text"
                      required
                      value={newCategoryName}
                      onChange={(e) => setNewCategoryName(e.target.value)}
                      placeholder={`New ${scope.toLowerCase()} category name`}
                      className="w-full min-h-[42px] px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#131A22] text-sm text-slate-900 dark:text-slate-100"
                    />
                    {scope === 'PERSONAL' && (
                      <select
                        value={newCategoryOwnerId}
                        onChange={(e) => setNewCategoryOwnerId(e.target.value)}
                        className="w-full min-h-[42px] px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#131A22] text-xs text-slate-900 dark:text-slate-100"
                      >
                        {activeMembers.map((m) => (
                          <option key={m.id} value={m.id}>
                            Owner: {m.name}
                          </option>
                        ))}
                      </select>
                    )}
                  </div>
                )}
              </>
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
              placeholder="Merchant or short description"
              className="w-full min-h-[46px] px-3.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-teal-600"
            />
          </div>

          {/* Payment Source (JOINT_POOL or memberId) */}
          <div>
            <label htmlFor="exp-paidby" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Payment Source
            </label>
            <select
              id="exp-paidby"
              value={paymentSourceId}
              onChange={(e) => setPaymentSourceId(e.target.value)}
              className="w-full min-h-[46px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-teal-600"
            >
              <option value={PAYMENT_SOURCE_JOINT_POOL}>Joint Pool</option>
              {activeMembers.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name} {m.id === activeMember.id ? '(You)' : ''}
                </option>
              ))}
            </select>
          </div>

          {/* Payment Method & Status */}
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor="exp-method" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Payment Method
              </label>
              <select
                id="exp-method"
                value={paymentMethod}
                onChange={(e) => setPaymentMethod(e.target.value as PaymentMethod)}
                className="w-full min-h-[46px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-teal-600"
              >
                {PAYMENT_METHODS.map((pm) => (
                  <option key={pm} value={pm}>
                    {PAYMENT_METHOD_LABELS[pm]}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="exp-status" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Status
              </label>
              <select
                id="exp-status"
                value={status}
                onChange={(e) => setStatus(e.target.value as TransactionStatus)}
                className="w-full min-h-[46px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-teal-600"
              >
                {TRANSACTION_STATUSES.map((st) => (
                  <option key={st} value={st}>
                    {STATUS_LABELS[st]}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Remark */}
          <div>
            <label htmlFor="exp-remark" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Remark (optional)
            </label>
            <textarea
              id="exp-remark"
              rows={2}
              value={remark}
              onChange={(e) => setRemark(e.target.value)}
              placeholder="Receipt reference or note"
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
              {editingTransaction ? 'Review & Save' : 'Review & Log'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
