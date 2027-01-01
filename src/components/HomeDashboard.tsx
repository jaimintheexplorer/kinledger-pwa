import React, { useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowDownRight,
  ArrowUpRight,
  Calendar,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Plus,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import {
  AuditLogEntry,
  CategoryBudget,
  CategoryItem,
  KinLedgerData,
  Member,
  PendingDriveWrite,
} from '../types/kinledger';
import {
  computeHomeJointSummary,
  formatCurrency,
  getDynamicMonthOptions,
  getSharedCategories,
} from '../utils/finance';
import { generateId } from '../utils/crypto';

interface HomeDashboardProps {
  ledger: KinLedgerData;
  activeMember: Member;
  selectedMonth: string;
  onSelectMonth: (month: string) => void;
  onRequestDriveWrite: (write: PendingDriveWrite) => void;
  onOpenAddExpense: (presetCategory?: string) => void;
  onViewExpensesForMonth: () => void;
}

export const HomeDashboard: React.FC<HomeDashboardProps> = ({
  ledger,
  activeMember,
  selectedMonth,
  onSelectMonth,
  onRequestDriveWrite,
  onOpenAddExpense,
  onViewExpensesForMonth,
}) => {
  const monthOptions = useMemo(() => getDynamicMonthOptions(ledger), [ledger]);
  const selectedIndex = monthOptions.findIndex((m) => m.month === selectedMonth);
  const currentOpt = monthOptions[selectedIndex] || monthOptions[monthOptions.length - 1];

  const summary = useMemo(
    () => computeHomeJointSummary(ledger, selectedMonth),
    [ledger, selectedMonth]
  );

  const sharedJointCategories = useMemo(
    () => getSharedCategories(ledger, 'JOINT'),
    [ledger]
  );

  // Swipeable Categorized Overview state
  const deckRef = useRef<HTMLDivElement>(null);
  const [activeCardIdx, setActiveCardIdx] = useState(0);

  // Joint budget editor modal state
  const [showBudgetModal, setShowBudgetModal] = useState(false);
  const [budgetCategory, setBudgetCategory] = useState('');
  const [budgetAmount, setBudgetAmount] = useState('');
  const [budgetApplyDefault, setBudgetApplyDefault] = useState(false);

  const handleDeckScroll = () => {
    const el = deckRef.current;
    if (!el || summary.categories.length === 0) return;
    const firstChild = el.firstElementChild as HTMLElement | null;
    if (!firstChild) return;
    const cardWidth = firstChild.offsetWidth + 12; // gap-3 = 12px
    const idx = Math.round(el.scrollLeft / cardWidth);
    setActiveCardIdx(Math.max(0, Math.min(summary.categories.length - 1, idx)));
  };

  const scrollToCard = (idx: number) => {
    const el = deckRef.current;
    if (!el) return;
    const target = el.children[idx] as HTMLElement | undefined;
    if (target) {
      target.scrollIntoView({ behavior: 'smooth', inline: 'start', block: 'nearest' });
      setActiveCardIdx(idx);
    }
  };

  const handlePrevMonth = () => {
    if (selectedIndex > 0) {
      onSelectMonth(monthOptions[selectedIndex - 1].month);
      setActiveCardIdx(0);
    }
  };

  const handleNextMonth = () => {
    if (selectedIndex >= 0 && selectedIndex < monthOptions.length - 1) {
      onSelectMonth(monthOptions[selectedIndex + 1].month);
      setActiveCardIdx(0);
    }
  };

  const handleSaveJointBudget = (e: React.FormEvent) => {
    e.preventDefault();
    const cat = budgetCategory.trim();
    const amt = Number(budgetAmount);
    if (!cat || !Number.isFinite(amt) || amt < 0) return;

    const targetMonth = budgetApplyDefault ? 'DEFAULT' : selectedMonth;
    const nowIso = new Date().toISOString();

    onRequestDriveWrite({
      title: 'Save Joint Category Budget',
      description: `Update the joint budget for "${cat}" (${
        budgetApplyDefault ? 'recurring monthly default' : currentOpt?.label || selectedMonth
      }) in Google Drive.`,
      details: [`Category: ${cat} (Joint)`, `Budgeted: ${formatCurrency(amt, ledger.currency)}`],
      confirmLabel: 'Save Budget',
      mutate: (remote) => {
        const matchedCatIdx = remote.categories.findIndex(
          (c) => !c.isDeleted && c.scope === 'JOINT' && c.name.toLowerCase() === cat.toLowerCase()
        );
        const matchedCat = matchedCatIdx >= 0 ? remote.categories[matchedCatIdx] : undefined;

        // Keep shared `categories` synced if the file tracks categories there
        let nextCategories = remote.categories;
        if (matchedCat) {
          const updatedCat: CategoryItem = {
            ...matchedCat,
            updatedAt: nowIso,
            ...(budgetApplyDefault
              ? { budget: amt }
              : matchedCat.monthlyBudgets || matchedCat.budget === undefined
              ? { monthlyBudgets: { ...(matchedCat.monthlyBudgets || {}), [targetMonth]: amt } }
              : { budget: amt }),
          };
          nextCategories = remote.categories.map((c, idx) =>
            idx === matchedCatIdx ? updatedCat : c
          );
        } else if (remote.categories.length > 0) {
          const createdCat: CategoryItem = {
            id: generateId('cat'),
            name: cat,
            scope: 'JOINT',
            ...(budgetApplyDefault ? { budget: amt } : { monthlyBudgets: { [targetMonth]: amt } }),
            updatedAt: nowIso,
          };
          nextCategories = [...remote.categories, createdCat];
        }

        const existingIdx = remote.budgets.findIndex(
          (b) =>
            b.scope === 'JOINT' &&
            b.category.toLowerCase() === cat.toLowerCase() &&
            b.month === targetMonth
        );
        const before = existingIdx >= 0 ? { ...remote.budgets[existingIdx] } : null;
        const updatedBudget: CategoryBudget =
          existingIdx >= 0
            ? {
                ...remote.budgets[existingIdx],
                category: matchedCat?.name || cat,
                categoryId: matchedCat?.id || remote.budgets[existingIdx].categoryId,
                amount: amt,
                updatedAt: nowIso,
              }
            : {
                id: generateId('bud'),
                category: matchedCat?.name || cat,
                categoryId: matchedCat?.id,
                scope: 'JOINT',
                month: targetMonth,
                amount: amt,
                updatedAt: nowIso,
              };

        const nextBudgets =
          existingIdx >= 0
            ? remote.budgets.map((b, i) => (i === existingIdx ? updatedBudget : b))
            : [...remote.budgets, updatedBudget];

        const audit: AuditLogEntry = {
          id: generateId('aud'),
          timestamp: nowIso,
          actorEmail: activeMember.email,
          actorName: activeMember.name,
          action: 'BUDGET_SAVED',
          entityType: 'BUDGET',
          entityId: updatedBudget.id,
          summary: `Set joint budget for ${matchedCat?.name || cat} (${targetMonth}) to ${formatCurrency(
            amt,
            remote.currency
          )}`,
          before,
          after: { ...updatedBudget },
        };

        return {
          ...remote,
          categories: nextCategories,
          budgets: nextBudgets,
          auditLogs: [audit, ...remote.auditLogs],
        };
      },
      onSuccess: () => {
        setShowBudgetModal(false);
        setBudgetCategory('');
        setBudgetAmount('');
      },
    });
  };

  const isOverBudget = summary.totalVariance < 0;
  const clampedUtil = Math.min(100, Math.max(0, summary.utilizationPct));

  return (
    <div className="space-y-6">
      {/* Dynamic Month Selector */}
      <section aria-label="Month selector" className="flex items-center justify-between gap-2">
        <button
          type="button"
          onClick={handlePrevMonth}
          disabled={selectedIndex <= 0}
          className="min-h-[44px] min-w-[44px] rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#131A22] flex items-center justify-center text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-35 transition"
          aria-label="Previous month"
        >
          <ChevronLeft className="w-5 h-5" />
        </button>

        <div className="flex-1 max-w-xs mx-auto">
          <label htmlFor="home-month-select" className="sr-only">
            Select month
          </label>
          <div className="relative flex items-center">
            <Calendar className="w-4 h-4 text-teal-700 dark:text-teal-400 absolute left-3.5 pointer-events-none" />
            <select
              id="home-month-select"
              value={selectedMonth}
              onChange={(e) => {
                onSelectMonth(e.target.value);
                setActiveCardIdx(0);
              }}
              className="w-full min-h-[44px] pl-10 pr-8 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#131A22] text-sm font-semibold text-slate-900 dark:text-slate-100 text-center appearance-none focus:outline-none focus:ring-2 focus:ring-teal-600"
            >
              {monthOptions.map((opt) => (
                <option key={opt.month} value={opt.month}>
                  {opt.label}
                  {opt.isPreview ? ' (Preview)' : opt.isCurrent ? ' (Current)' : ''}
                </option>
              ))}
            </select>
          </div>
        </div>

        <button
          type="button"
          onClick={handleNextMonth}
          disabled={selectedIndex < 0 || selectedIndex >= monthOptions.length - 1}
          className="min-h-[44px] min-w-[44px] rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#131A22] flex items-center justify-center text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-35 transition"
          aria-label="Next month"
        >
          <ChevronRight className="w-5 h-5" />
        </button>
      </section>

      {/* Joint-Only Hero Card */}
      <section
        aria-label="Joint household summary"
        className="rounded-3xl bg-white dark:bg-[#131A22] border border-slate-200 dark:border-slate-800 p-5 sm:p-6 shadow-xs"
      >
        <div className="flex items-start justify-between gap-3">
          <div>
            <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
              Joint Household Overview · {currentOpt?.label || selectedMonth}
              {currentOpt?.isPreview ? ' · Upcoming Preview' : ''}
            </p>
            <div className="mt-2 flex items-baseline gap-2.5 flex-wrap">
              <span className="font-numeric text-3xl sm:text-4xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
                {formatCurrency(summary.totalActual, ledger.currency)}
              </span>
              <span className="text-xs text-slate-500 dark:text-slate-400">
                actual joint spend
              </span>
            </div>
          </div>

          <button
            type="button"
            onClick={() => {
              setBudgetCategory('');
              setBudgetAmount('');
              setBudgetApplyDefault(false);
              setShowBudgetModal(true);
            }}
            className="min-h-[44px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
          >
            <SlidersHorizontal className="w-3.5 h-3.5" />
            <span>Set Budget</span>
          </button>
        </div>

        {/* Utilization progress bar */}
        <div className="mt-5">
          <div className="flex items-center justify-between text-xs mb-1.5">
            <span className="text-slate-500 dark:text-slate-400">
              Joint budget utilization
            </span>
            <span
              className={`font-numeric font-semibold inline-flex items-center gap-1 ${
                isOverBudget
                  ? 'text-rose-700 dark:text-rose-400'
                  : 'text-emerald-700 dark:text-emerald-400'
              }`}
            >
              {isOverBudget ? (
                <AlertCircle className="w-3.5 h-3.5" />
              ) : (
                <CheckCircle2 className="w-3.5 h-3.5" />
              )}
              {summary.totalBudgeted > 0
                ? `${summary.utilizationPct.toFixed(0)}% used`
                : summary.totalActual > 0
                ? 'No budget set'
                : '0% used'}
            </span>
          </div>
          <div className="h-2.5 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
            <div
              className={`h-full rounded-full transition-all duration-300 ${
                isOverBudget ? 'bg-rose-600 dark:bg-rose-500' : 'bg-teal-700 dark:bg-teal-400'
              }`}
              style={{ width: `${clampedUtil}%` }}
            />
          </div>
        </div>

        {/* Budgeted / Actual / Variance 3-column metrics */}
        <div className="mt-5 pt-4 border-t border-slate-100 dark:border-slate-800 grid grid-cols-3 gap-3">
          <div>
            <div className="text-xs text-slate-500 dark:text-slate-400">Budgeted</div>
            <div className="mt-1 font-numeric text-sm sm:text-base font-bold text-slate-900 dark:text-slate-100">
              {formatCurrency(summary.totalBudgeted, ledger.currency)}
            </div>
          </div>
          <div>
            <div className="text-xs text-slate-500 dark:text-slate-400">Actual</div>
            <div className="mt-1 font-numeric text-sm sm:text-base font-bold text-slate-900 dark:text-slate-100">
              {formatCurrency(summary.totalActual, ledger.currency)}
            </div>
          </div>
          <div>
            <div className="text-xs text-slate-500 dark:text-slate-400">Variance</div>
            <div
              className={`mt-1 font-numeric text-sm sm:text-base font-bold inline-flex items-center gap-0.5 ${
                isOverBudget
                  ? 'text-rose-700 dark:text-rose-400'
                  : 'text-emerald-700 dark:text-emerald-400'
              }`}
            >
              {isOverBudget ? (
                <ArrowUpRight className="w-3.5 h-3.5 shrink-0" />
              ) : (
                <ArrowDownRight className="w-3.5 h-3.5 shrink-0" />
              )}
              <span>
                {summary.totalVariance >= 0 ? '+' : ''}
                {formatCurrency(summary.totalVariance, ledger.currency)}
              </span>
            </div>
            <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
              {isOverBudget ? 'Over budget' : 'Remaining'}
            </div>
          </div>
        </div>
      </section>

      {/* Swipeable Categorized Overview Cards (Joint categories only, sorted highest budget first) */}
      <section aria-label="Joint category breakdown">
        <div className="flex items-center justify-between gap-2 mb-3">
          <div>
            <h2 className="text-base font-bold text-slate-900 dark:text-slate-100">
              Categorized Overview
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Joint categories sorted highest budget first
            </p>
          </div>
          {summary.categories.length > 1 && (
            <div className="hidden sm:flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => scrollToCard(Math.max(0, activeCardIdx - 1))}
                disabled={activeCardIdx === 0}
                className="min-h-[40px] min-w-[40px] rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#131A22] flex items-center justify-center text-slate-600 dark:text-slate-300 disabled:opacity-35"
                aria-label="Previous category card"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => scrollToCard(Math.min(summary.categories.length - 1, activeCardIdx + 1))}
                disabled={activeCardIdx >= summary.categories.length - 1}
                className="min-h-[40px] min-w-[40px] rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#131A22] flex items-center justify-center text-slate-600 dark:text-slate-300 disabled:opacity-35"
                aria-label="Next category card"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>
          )}
        </div>

        {summary.categories.length === 0 ? (
          <div className="rounded-3xl bg-white dark:bg-[#131A22] border border-slate-200 dark:border-slate-800 p-6 text-center">
            <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              No joint categories recorded for {currentOpt?.label || selectedMonth}
            </p>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              Add a joint budget or log a joint expense to populate this month&apos;s overview.
            </p>
            <div className="mt-4 flex flex-wrap items-center justify-center gap-2.5">
              <button
                type="button"
                onClick={() => setShowBudgetModal(true)}
                className="min-h-[44px] px-4 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-semibold text-slate-800 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                Set Joint Budget
              </button>
              {!currentOpt?.isPreview && (
                <button
                  type="button"
                  onClick={() => onOpenAddExpense()}
                  className="min-h-[44px] px-4 rounded-xl bg-teal-700 hover:bg-teal-800 text-xs font-semibold text-white inline-flex items-center gap-1.5"
                >
                  <Plus className="w-4 h-4" />
                  Log Joint Expense
                </button>
              )}
            </div>
          </div>
        ) : (
          <>
            <div
              ref={deckRef}
              onScroll={handleDeckScroll}
              className="flex gap-3 overflow-x-auto snap-x snap-mandatory no-scrollbar pb-1"
            >
              {summary.categories.map((cat, idx) => {
                const catOver = cat.variance < 0;
                const pct = Math.min(100, Math.max(0, cat.utilizationPct));
                return (
                  <article
                    key={cat.category}
                    className="snap-start shrink-0 w-[88%] sm:w-[48%] lg:w-[42%] rounded-3xl bg-white dark:bg-[#131A22] border border-slate-200 dark:border-slate-800 p-5 flex flex-col justify-between"
                  >
                    <div>
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="text-xs text-slate-500 dark:text-slate-400">
                            Joint Category · #{idx + 1} of {summary.categories.length}
                          </div>
                          <h3 className="text-base font-bold text-slate-900 dark:text-slate-100 truncate mt-0.5">
                            {cat.category}
                          </h3>
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            setBudgetCategory(cat.category);
                            setBudgetAmount(String(cat.budgeted));
                            setBudgetApplyDefault(false);
                            setShowBudgetModal(true);
                          }}
                          className="min-h-[36px] px-2.5 rounded-lg text-xs font-medium text-teal-700 dark:text-teal-400 hover:bg-teal-50 dark:hover:bg-teal-950/50 whitespace-nowrap"
                        >
                          Edit budget
                        </button>
                      </div>

                      <div className="mt-4 grid grid-cols-3 gap-2">
                        <div>
                          <div className="text-[11px] text-slate-500 dark:text-slate-400">Budgeted</div>
                          <div className="font-numeric text-sm font-bold text-slate-900 dark:text-slate-100 mt-0.5">
                            {formatCurrency(cat.budgeted, ledger.currency)}
                          </div>
                        </div>
                        <div>
                          <div className="text-[11px] text-slate-500 dark:text-slate-400">Actual</div>
                          <div className="font-numeric text-sm font-bold text-slate-900 dark:text-slate-100 mt-0.5">
                            {formatCurrency(cat.actual, ledger.currency)}
                          </div>
                        </div>
                        <div>
                          <div className="text-[11px] text-slate-500 dark:text-slate-400">Variance</div>
                          <div
                            className={`font-numeric text-sm font-bold mt-0.5 ${
                              catOver
                                ? 'text-rose-700 dark:text-rose-400'
                                : 'text-emerald-700 dark:text-emerald-400'
                            }`}
                          >
                            {cat.variance >= 0 ? '+' : ''}
                            {formatCurrency(cat.variance, ledger.currency)}
                          </div>
                        </div>
                      </div>

                      <div className="mt-3.5">
                        <div className="h-2 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                          <div
                            className={`h-full rounded-full ${
                              catOver ? 'bg-rose-600 dark:bg-rose-500' : 'bg-teal-700 dark:bg-teal-400'
                            }`}
                            style={{ width: `${pct}%` }}
                          />
                        </div>
                        <div className="mt-1.5 flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
                          <span>
                            {cat.expenseCount} {cat.expenseCount === 1 ? 'entry' : 'entries'}
                          </span>
                          <span className="font-numeric">
                            {catOver ? 'Over budget' : `${cat.utilizationPct.toFixed(0)}% used`}
                          </span>
                        </div>
                      </div>

                      {cat.expenses.length > 0 && (
                        <div className="mt-3.5 pt-3 border-t border-slate-100 dark:border-slate-800 space-y-1.5">
                          {cat.expenses.slice(0, 3).map((exp) => (
                            <div
                              key={exp.id}
                              className="flex items-center justify-between gap-2 text-xs"
                            >
                              <span className="text-slate-600 dark:text-slate-300 truncate">
                                {exp.description || exp.category} · {exp.date.slice(5)}
                              </span>
                              <span className="font-numeric font-medium text-slate-900 dark:text-slate-100 shrink-0">
                                {formatCurrency(exp.amount, ledger.currency)}
                              </span>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>

                    <div className="mt-4 pt-3 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between gap-2">
                      <button
                        type="button"
                        onClick={onViewExpensesForMonth}
                        className="text-xs font-medium text-slate-600 dark:text-slate-300 hover:text-teal-700 dark:hover:text-teal-400 min-h-[36px]"
                      >
                        View in Ledger
                      </button>
                      {!currentOpt?.isPreview && (
                        <button
                          type="button"
                          onClick={() => onOpenAddExpense(cat.category)}
                          className="text-xs font-semibold text-teal-700 dark:text-teal-400 hover:underline min-h-[36px] inline-flex items-center gap-1"
                        >
                          <Plus className="w-3.5 h-3.5" />
                          Add expense
                        </button>
                      )}
                    </div>
                  </article>
                );
              })}
            </div>

            {/* Dot indicators for swipeable Categorized Overview */}
            {summary.categories.length > 1 && (
              <div
                className="mt-3 flex items-center justify-center gap-2"
                role="tablist"
                aria-label="Category card position"
              >
                {summary.categories.map((cat, idx) => (
                  <button
                    key={cat.category}
                    type="button"
                    role="tab"
                    aria-selected={idx === activeCardIdx}
                    aria-label={`View ${cat.category} card`}
                    onClick={() => scrollToCard(idx)}
                    className={`h-2 rounded-full transition-all ${
                      idx === activeCardIdx
                        ? 'w-6 bg-teal-700 dark:bg-teal-400'
                        : 'w-2 bg-slate-300 dark:bg-slate-700 hover:bg-slate-400'
                    }`}
                  />
                ))}
              </div>
            )}
          </>
        )}
      </section>

      {/* Joint Category Budget Editor Modal */}
      {showBudgetModal && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/50 backdrop-blur-xs p-0 sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="set-budget-title"
        >
          <div className="w-full sm:max-w-md rounded-t-3xl sm:rounded-3xl bg-white dark:bg-[#131A22] border-t sm:border border-slate-200 dark:border-slate-800 p-6 pb-safe shadow-xl">
            <div className="flex items-center justify-between gap-2">
              <h3 id="set-budget-title" className="text-base font-bold text-slate-900 dark:text-slate-100">
                Set Joint Category Budget
              </h3>
              <button
                type="button"
                onClick={() => setShowBudgetModal(false)}
                className="min-h-[44px] min-w-[44px] -mr-2 flex items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
                aria-label="Close budget form"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleSaveJointBudget} className="mt-4 space-y-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                  Joint Category Name
                </label>
                <input
                  type="text"
                  required
                  list="kinledger-joint-budget-categories"
                  value={budgetCategory}
                  onChange={(e) => setBudgetCategory(e.target.value)}
                  placeholder="Select or enter joint category"
                  className="w-full min-h-[46px] px-3.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-teal-600"
                />
                <datalist id="kinledger-joint-budget-categories">
                  {sharedJointCategories.map((c) => (
                    <option key={c.id} value={c.name} />
                  ))}
                </datalist>
                {sharedJointCategories.length > 0 && (
                  <div className="mt-2 flex gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
                    {sharedJointCategories.slice(0, 10).map((c) => (
                      <button
                        key={c.id}
                        type="button"
                        onClick={() => setBudgetCategory(c.name)}
                        className={`min-h-[32px] px-2.5 rounded-lg text-xs font-medium border whitespace-nowrap shrink-0 transition ${
                          budgetCategory.toLowerCase() === c.name.toLowerCase()
                            ? 'border-teal-700 bg-teal-50 dark:bg-teal-950/50 text-teal-800 dark:text-teal-300'
                            : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                        }`}
                      >
                        {c.name}
                      </button>
                    ))}
                  </div>
                )}
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                  Monthly Budget ({ledger.currency})
                </label>
                <input
                  type="number"
                  required
                  min="0"
                  step="0.01"
                  value={budgetAmount}
                  onChange={(e) => setBudgetAmount(e.target.value)}
                  placeholder="0.00"
                  className="w-full min-h-[46px] px-3.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm font-numeric text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-teal-600"
                />
              </div>
              <label className="flex items-center gap-2.5 cursor-pointer min-h-[44px]">
                <input
                  type="checkbox"
                  checked={budgetApplyDefault}
                  onChange={(e) => setBudgetApplyDefault(e.target.checked)}
                  className="w-4 h-4 rounded border-slate-300 text-teal-700 focus:ring-teal-600"
                />
                <span className="text-xs text-slate-700 dark:text-slate-300">
                  Save as recurring default for all months (otherwise applies to {currentOpt?.label || selectedMonth})
                </span>
              </label>

              <div className="flex gap-2.5 pt-2">
                <button
                  type="button"
                  onClick={() => setShowBudgetModal(false)}
                  className="flex-1 min-h-[46px] rounded-xl border border-slate-300 dark:border-slate-700 text-sm font-medium text-slate-700 dark:text-slate-200"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="flex-1 min-h-[46px] rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-sm font-semibold"
                >
                  Continue
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
