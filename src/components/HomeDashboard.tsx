import React, { useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  ArrowDownRight,
  ArrowUpRight,
  Calendar,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  EyeOff,
  Plus,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import {
  AuditLogEntry,
  ExpenseCategory,
  HouseholdMember,
  MonthlyBudget,
  PendingDriveWrite,
  WorkspaceSnapshot,
  nowUtcIso,
} from '../types/kinledger';
import {
  UtilizationStatus,
  computeHomeJointSummary,
  formatCurrency,
  getActiveJointCategories,
  getDynamicMonthOptions,
} from '../utils/finance';
import { generateId } from '../utils/crypto';

interface HomeDashboardProps {
  workspace: WorkspaceSnapshot;
  activeMember: HouseholdMember;
  selectedMonth: string;
  onSelectMonth: (month: string) => void;
  onRequestDriveWrite: (write: PendingDriveWrite) => void;
  onOpenAddExpense: (presetCategoryId?: string) => void;
  onViewExpensesForMonth: () => void;
}

function utilizationColors(status: UtilizationStatus): {
  text: string;
  bar: string;
  label: string;
} {
  if (status === 'OVER_BUDGET') {
    return {
      text: 'text-rose-700 dark:text-rose-400',
      bar: 'bg-rose-600 dark:bg-rose-500',
      label: 'Over budget',
    };
  }
  if (status === 'NEAR_LIMIT') {
    return {
      text: 'text-amber-700 dark:text-amber-400',
      bar: 'bg-amber-500 dark:bg-amber-400',
      label: 'Near limit',
    };
  }
  return {
    text: 'text-emerald-700 dark:text-emerald-400',
    bar: 'bg-teal-700 dark:bg-teal-400',
    label: 'On track',
  };
}

export const HomeDashboard: React.FC<HomeDashboardProps> = ({
  workspace,
  activeMember,
  selectedMonth,
  onSelectMonth,
  onRequestDriveWrite,
  onOpenAddExpense,
  onViewExpensesForMonth,
}) => {
  const { currencyCode, currencySymbol } = workspace.settings;
  const fmt = (val: number) => formatCurrency(val, currencyCode, currencySymbol);

  const monthOptions = useMemo(() => getDynamicMonthOptions(workspace), [workspace]);
  const selectedIndex = monthOptions.findIndex((m) => m.month === selectedMonth);
  const currentOpt = monthOptions[selectedIndex] || monthOptions[monthOptions.length - 1];

  const summary = useMemo(
    () => computeHomeJointSummary(workspace, selectedMonth),
    [workspace, selectedMonth]
  );

  const jointCategories = useMemo(
    () => getActiveJointCategories(workspace),
    [workspace]
  );

  // Swipeable Categorized Overview state
  const deckRef = useRef<HTMLDivElement>(null);
  const [activeCardIdx, setActiveCardIdx] = useState(0);

  // Joint budget editor modal state
  const [showBudgetModal, setShowBudgetModal] = useState(false);
  const [budgetMode, setBudgetMode] = useState<'existing' | 'new'>('existing');
  const [selectedCategoryId, setSelectedCategoryId] = useState('');
  const [newCategoryName, setNewCategoryName] = useState('');
  const [budgetAmount, setBudgetAmount] = useState('');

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

  const openBudgetModalFor = (categoryId?: string, existingBudget?: number) => {
    if (categoryId) {
      setBudgetMode('existing');
      setSelectedCategoryId(categoryId);
      setBudgetAmount(existingBudget !== undefined ? String(existingBudget) : '');
    } else if (jointCategories.length > 0) {
      setBudgetMode('existing');
      setSelectedCategoryId(jointCategories[0].id);
      const existingCard = summary.categories.find((c) => c.categoryId === jointCategories[0].id);
      setBudgetAmount(existingCard ? String(existingCard.budgeted) : '');
    } else {
      setBudgetMode('new');
      setSelectedCategoryId('');
      setBudgetAmount('');
    }
    setNewCategoryName('');
    setShowBudgetModal(true);
  };

  const handleSaveJointBudget = (e: React.FormEvent) => {
    e.preventDefault();
    const amt = Number(budgetAmount);
    if (!Number.isFinite(amt) || amt < 0) return;

    const creatingNew = budgetMode === 'new' || jointCategories.length === 0;
    const cleanNewName = newCategoryName.trim();
    if (creatingNew && !cleanNewName) return;
    if (!creatingNew && !selectedCategoryId) return;

    const chosenCat = creatingNew
      ? null
      : jointCategories.find((c) => c.id === selectedCategoryId) || null;
    const displayCatName = creatingNew ? cleanNewName : chosenCat?.name || selectedCategoryId;

    onRequestDriveWrite({
      title: creatingNew ? 'Create Joint Category & Budget' : 'Save Joint Category Budget',
      description: `Update monthly budget for "${displayCatName}" (${
        currentOpt?.label || selectedMonth
      }) in kinledger_workspace.json.`,
      details: [
        `Category: ${displayCatName} (JOINT)`,
        `Month: ${selectedMonth}`,
        `Allocated: ${fmt(amt)}`,
      ],
      confirmLabel: 'Save to Drive',
      mutate: (remote) => {
        const nowUtc = nowUtcIso();
        let targetCatId = chosenCat?.id || selectedCategoryId;
        let targetCatName = displayCatName;
        let nextCategories = remote.categories;

        if (creatingNew) {
          // Reuse existing non-archived JOINT category if same name exists in remote
          const existingRemoteCat = remote.categories.find(
            (c) =>
              !c.isArchived &&
              c.scope === 'JOINT' &&
              c.name.trim().toLowerCase() === cleanNewName.toLowerCase()
          );
          if (existingRemoteCat) {
            targetCatId = existingRemoteCat.id;
            targetCatName = existingRemoteCat.name;
          } else {
            const newCat: ExpenseCategory = {
              id: generateId('cat'),
              name: cleanNewName,
              scope: 'JOINT',
              ownerMemberId: null,
              iconKey: 'category',
              isArchived: false,
              lastModifiedAt: nowUtc,
            };
            targetCatId = newCat.id;
            targetCatName = newCat.name;
            nextCategories = [...remote.categories, newCat];
          }
        }

        const compositeId = `${selectedMonth}::${targetCatId}`;
        const existingIdx = remote.budgets.findIndex(
          (b) => b.id === compositeId || (b.monthKey === selectedMonth && b.categoryId === targetCatId)
        );
        const prev = existingIdx >= 0 ? remote.budgets[existingIdx] : null;

        const nextBudget: MonthlyBudget = {
          ...(prev || {}),
          id: compositeId,
          monthKey: selectedMonth,
          categoryId: targetCatId,
          allocatedAmount: amt,
          lastModifiedBy: activeMember.id,
          lastModifiedByName: activeMember.name,
          lastModifiedAt: nowUtc,
        };

        const nextBudgets =
          existingIdx >= 0
            ? remote.budgets.map((b, i) => (i === existingIdx ? nextBudget : b))
            : [...remote.budgets, nextBudget];

        const audit: AuditLogEntry = {
          id: generateId('aud'),
          timestamp: nowUtc,
          actorId: activeMember.id,
          actorName: activeMember.name,
          entityType: 'BUDGET',
          entityId: compositeId,
          entitySummary: `${targetCatName} (${selectedMonth})`,
          action: prev ? 'UPDATE' : 'CREATE',
          changes: [
            {
              field: 'allocatedAmount',
              oldValue: prev ? prev.allocatedAmount.toFixed(2) : '',
              newValue: amt.toFixed(2),
            },
          ],
          note: '',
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
        setNewCategoryName('');
        setBudgetAmount('');
      },
    });
  };

  const heroColors = utilizationColors(summary.utilizationStatus);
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
                  {opt.isPreview ? ' (Upcoming Preview)' : opt.isCurrent ? ' (Current)' : ''}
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

      {!summary.showJointExpenses ? (
        <section className="rounded-3xl bg-white dark:bg-[#131A22] border border-slate-200 dark:border-slate-800 p-6 text-center">
          <EyeOff className="w-6 h-6 text-slate-400 mx-auto" />
          <h2 className="mt-2.5 text-sm font-bold text-slate-900 dark:text-slate-100">
            Joint Expenses Hidden in Workspace Settings
          </h2>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Enable &ldquo;Show Joint Expenses&rdquo; in Settings to display joint budgets and category cards.
          </p>
        </section>
      ) : (
        <>
          {/* Joint-Only Hero Card */}
          <section
            aria-label="Joint household summary"
            className="rounded-3xl bg-white dark:bg-[#131A22] border border-slate-200 dark:border-slate-800 p-5 sm:p-6 shadow-xs"
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
                  Joint Household Overview · {currentOpt?.label || selectedMonth}
                  {summary.isUpcoming ? ' · Upcoming Preview' : ''}
                </p>
                <div className="mt-2 flex items-baseline gap-2.5 flex-wrap">
                  <span className="font-numeric text-3xl sm:text-4xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
                    {fmt(summary.totalActual)}
                  </span>
                  <span className="text-xs text-slate-500 dark:text-slate-400">
                    actual joint spend
                  </span>
                </div>
              </div>

              <button
                type="button"
                onClick={() => openBudgetModalFor()}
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
                  Joint budget utilization (near limit ≥ {summary.nearLimitThresholdPercent}%)
                </span>
                <span className={`font-numeric font-semibold inline-flex items-center gap-1 ${heroColors.text}`}>
                  {summary.utilizationStatus === 'OVER_BUDGET' ? (
                    <AlertCircle className="w-3.5 h-3.5" />
                  ) : summary.utilizationStatus === 'NEAR_LIMIT' ? (
                    <AlertTriangle className="w-3.5 h-3.5" />
                  ) : (
                    <CheckCircle2 className="w-3.5 h-3.5" />
                  )}
                  {summary.isUpcoming
                    ? 'Preview (0%)'
                    : summary.totalBudgeted > 0
                    ? `${summary.utilizationPct.toFixed(0)}% used`
                    : summary.totalActual > 0
                    ? 'Unbudgeted spend'
                    : '0% used'}
                </span>
              </div>
              <div className="h-2.5 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                <div
                  className={`h-full rounded-full transition-all duration-300 ${heroColors.bar}`}
                  style={{ width: `${clampedUtil}%` }}
                />
              </div>
            </div>

            {/* Budgeted / Actual / Variance 3-column metrics */}
            <div className="mt-5 pt-4 border-t border-slate-100 dark:border-slate-800 grid grid-cols-3 gap-3">
              <div>
                <div className="text-xs text-slate-500 dark:text-slate-400">Budgeted</div>
                <div className="mt-1 font-numeric text-sm sm:text-base font-bold text-slate-900 dark:text-slate-100">
                  {fmt(summary.totalBudgeted)}
                </div>
              </div>
              <div>
                <div className="text-xs text-slate-500 dark:text-slate-400">Actual</div>
                <div className="mt-1 font-numeric text-sm sm:text-base font-bold text-slate-900 dark:text-slate-100">
                  {fmt(summary.totalActual)}
                </div>
              </div>
              <div>
                <div className="text-xs text-slate-500 dark:text-slate-400">Remaining</div>
                <div
                  className={`mt-1 font-numeric text-sm sm:text-base font-bold inline-flex items-center gap-0.5 ${
                    summary.totalVariance < 0
                      ? 'text-rose-700 dark:text-rose-400'
                      : 'text-emerald-700 dark:text-emerald-400'
                  }`}
                >
                  {summary.totalVariance < 0 ? (
                    <ArrowUpRight className="w-3.5 h-3.5 shrink-0" />
                  ) : (
                    <ArrowDownRight className="w-3.5 h-3.5 shrink-0" />
                  )}
                  <span>
                    {summary.totalVariance >= 0 ? '+' : ''}
                    {fmt(summary.totalVariance)}
                  </span>
                </div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                  {summary.totalVariance < 0 ? 'Over budget' : heroColors.label}
                </div>
              </div>
            </div>
          </section>

          {/* Swipeable Categorized Overview Cards (Joint categories directly from Drive JSON) */}
          <section aria-label="Joint category breakdown">
            <div className="flex items-center justify-between gap-2 mb-3">
              <div>
                <h2 className="text-base font-bold text-slate-900 dark:text-slate-100">
                  Categorized Overview
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  {summary.categories.length} joint{' '}
                  {summary.categories.length === 1 ? 'category' : 'categories'} from Drive · highest budget first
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
                    onClick={() =>
                      scrollToCard(Math.min(summary.categories.length - 1, activeCardIdx + 1))
                    }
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
                  No joint categories exist in this workspace yet
                </p>
                <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                  Add a joint category and monthly budget to populate your overview.
                </p>
                <div className="mt-4 flex flex-wrap items-center justify-center gap-2.5">
                  <button
                    type="button"
                    onClick={() => openBudgetModalFor()}
                    className="min-h-[44px] px-4 rounded-xl bg-teal-700 hover:bg-teal-800 text-xs font-semibold text-white inline-flex items-center gap-1.5"
                  >
                    <Plus className="w-4 h-4" />
                    Add Joint Category &amp; Budget
                  </button>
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
                    const colors = utilizationColors(cat.utilizationStatus);
                    const pct = Math.min(100, Math.max(0, cat.utilizationPct));
                    return (
                      <article
                        key={cat.categoryId}
                        className="snap-start shrink-0 w-[88%] sm:w-[48%] lg:w-[42%] rounded-3xl bg-white dark:bg-[#131A22] border border-slate-200 dark:border-slate-800 p-5 flex flex-col justify-between"
                      >
                        <div>
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0">
                              <div className="text-xs text-slate-500 dark:text-slate-400">
                                Joint · #{idx + 1} of {summary.categories.length}
                                {cat.budgetInheritedFrom ? ` · Inherited ${cat.budgetInheritedFrom}` : ''}
                              </div>
                              <h3 className="text-base font-bold text-slate-900 dark:text-slate-100 truncate mt-0.5">
                                {cat.categoryName}
                              </h3>
                            </div>
                            <button
                              type="button"
                              onClick={() => openBudgetModalFor(cat.categoryId, cat.budgeted)}
                              className="min-h-[36px] px-2.5 rounded-lg text-xs font-medium text-teal-700 dark:text-teal-400 hover:bg-teal-50 dark:hover:bg-teal-950/50 whitespace-nowrap"
                            >
                              Edit budget
                            </button>
                          </div>

                          <div className="mt-4 grid grid-cols-3 gap-2">
                            <div>
                              <div className="text-[11px] text-slate-500 dark:text-slate-400">
                                Budgeted
                              </div>
                              <div className="font-numeric text-sm font-bold text-slate-900 dark:text-slate-100 mt-0.5">
                                {fmt(cat.budgeted)}
                              </div>
                            </div>
                            <div>
                              <div className="text-[11px] text-slate-500 dark:text-slate-400">
                                Actual
                              </div>
                              <div className="font-numeric text-sm font-bold text-slate-900 dark:text-slate-100 mt-0.5">
                                {fmt(cat.actual)}
                              </div>
                            </div>
                            <div>
                              <div className="text-[11px] text-slate-500 dark:text-slate-400">
                                Remaining
                              </div>
                              <div
                                className={`font-numeric text-sm font-bold mt-0.5 ${
                                  cat.variance < 0
                                    ? 'text-rose-700 dark:text-rose-400'
                                    : 'text-emerald-700 dark:text-emerald-400'
                                }`}
                              >
                                {cat.variance >= 0 ? '+' : ''}
                                {fmt(cat.variance)}
                              </div>
                            </div>
                          </div>

                          <div className="mt-3.5">
                            <div className="h-2 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                              <div
                                className={`h-full rounded-full ${colors.bar}`}
                                style={{ width: `${pct}%` }}
                              />
                            </div>
                            <div className="mt-1.5 flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
                              <span>
                                {cat.transactionCount}{' '}
                                {cat.transactionCount === 1 ? 'entry' : 'entries'}
                              </span>
                              <span className={`font-numeric font-medium ${colors.text}`}>
                                {cat.utilizationStatus === 'OVER_BUDGET'
                                  ? 'Over budget'
                                  : `${cat.utilizationPct.toFixed(0)}% used`}
                              </span>
                            </div>
                          </div>

                          {cat.transactions.length > 0 && (
                            <div className="mt-3.5 pt-3 border-t border-slate-100 dark:border-slate-800 space-y-1.5">
                              {cat.transactions.slice(0, 3).map((tx) => (
                                <div
                                  key={tx.id}
                                  className="flex items-center justify-between gap-2 text-xs"
                                >
                                  <span className="text-slate-600 dark:text-slate-300 truncate">
                                    {tx.description || cat.categoryName} · {tx.date.slice(5)}
                                  </span>
                                  <span className="font-numeric font-medium text-slate-900 dark:text-slate-100 shrink-0">
                                    {fmt(tx.amount)}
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
                          {!summary.isUpcoming && (
                            <button
                              type="button"
                              onClick={() => onOpenAddExpense(cat.categoryId)}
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
                        key={cat.categoryId}
                        type="button"
                        role="tab"
                        aria-selected={idx === activeCardIdx}
                        aria-label={`View ${cat.categoryName} card`}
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
        </>
      )}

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

            {jointCategories.length > 0 && (
              <div className="mt-3 grid grid-cols-2 gap-1.5 rounded-xl bg-slate-100 dark:bg-slate-900 p-1">
                <button
                  type="button"
                  onClick={() => setBudgetMode('existing')}
                  className={`min-h-[38px] rounded-lg text-xs font-semibold transition ${
                    budgetMode === 'existing'
                      ? 'bg-white dark:bg-[#131A22] text-slate-900 dark:text-slate-100 shadow-xs'
                      : 'text-slate-500 dark:text-slate-400'
                  }`}
                >
                  Existing Category
                </button>
                <button
                  type="button"
                  onClick={() => setBudgetMode('new')}
                  className={`min-h-[38px] rounded-lg text-xs font-semibold transition ${
                    budgetMode === 'new'
                      ? 'bg-white dark:bg-[#131A22] text-slate-900 dark:text-slate-100 shadow-xs'
                      : 'text-slate-500 dark:text-slate-400'
                  }`}
                >
                  + New Joint Category
                </button>
              </div>
            )}

            <form onSubmit={handleSaveJointBudget} className="mt-4 space-y-4">
              {budgetMode === 'existing' && jointCategories.length > 0 ? (
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                    Joint Category (from Drive workspace)
                  </label>
                  <select
                    required
                    value={selectedCategoryId}
                    onChange={(e) => {
                      const nextId = e.target.value;
                      setSelectedCategoryId(nextId);
                      const card = summary.categories.find((c) => c.categoryId === nextId);
                      if (card) setBudgetAmount(String(card.budgeted));
                    }}
                    className="w-full min-h-[46px] px-3.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-teal-600"
                  >
                    {jointCategories.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </div>
              ) : (
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                    New Joint Category Name
                  </label>
                  <input
                    type="text"
                    required
                    value={newCategoryName}
                    onChange={(e) => setNewCategoryName(e.target.value)}
                    placeholder="e.g., Groceries, Rent, Utilities"
                    className="w-full min-h-[46px] px-3.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-teal-600"
                  />
                </div>
              )}

              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                  Allocated Budget for {currentOpt?.label || selectedMonth} ({currencyCode})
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
                <p className="mt-1.5 text-[11px] text-slate-500 dark:text-slate-400">
                  Saved under key <span className="font-numeric">{selectedMonth}::categoryId</span>. Subsequent months automatically inherit this budget unless overridden.
                </p>
              </div>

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
