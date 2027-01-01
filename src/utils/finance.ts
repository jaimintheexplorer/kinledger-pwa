import {
  CategoryItem,
  Expense,
  ExpenseScope,
  JOINT_ACCOUNT_ID,
  KinLedgerData,
  Member,
  SalaryEntry,
} from '../types/kinledger';

export function getTodayLocalISO(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function getCurrentMonthISO(): string {
  return getTodayLocalISO().slice(0, 7);
}

export function isFutureDate(dateStr: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return false;
  return dateStr > getTodayLocalISO();
}

export function addMonths(monthISO: string, delta: number): string {
  const [yStr, mStr] = monthISO.split('-');
  const d = new Date(Number(yStr), Number(mStr) - 1 + delta, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

export function formatMonthLabel(monthISO: string, style: 'short' | 'long' = 'long'): string {
  const [yStr, mStr] = monthISO.split('-');
  const d = new Date(Number(yStr), Number(mStr) - 1, 1);
  return d.toLocaleDateString(undefined, {
    month: style === 'short' ? 'short' : 'long',
    year: 'numeric',
  });
}

export function formatCurrency(amount: number, currency = 'USD'): string {
  const safeVal = Number.isFinite(amount) ? amount : 0;
  try {
    return new Intl.NumberFormat(undefined, {
      style: 'currency',
      currency: currency || 'USD',
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }).format(safeVal);
  } catch {
    return `${currency} ${safeVal.toFixed(2)}`;
  }
}

export interface MonthOption {
  month: string; // YYYY-MM
  label: string;
  shortLabel: string;
  isCurrent: boolean;
  isPreview: boolean;
}

/**
 * Computes dynamic month range from earliest ledger entry up to currentMonth + 1 (1 upcoming preview month).
 */
export function getDynamicMonthOptions(ledger: KinLedgerData): MonthOption[] {
  const currentMonth = getCurrentMonthISO();
  const previewMonth = addMonths(currentMonth, 1);

  const monthsFound: string[] = [];

  for (const exp of ledger.expenses) {
    if (!exp.isDeleted && /^\d{4}-\d{2}/.test(exp.date)) {
      monthsFound.push(exp.date.slice(0, 7));
    }
  }
  for (const bud of ledger.budgets) {
    if (/^\d{4}-\d{2}$/.test(bud.month)) {
      monthsFound.push(bud.month);
    }
  }
  for (const sal of ledger.salaries) {
    if (!sal.isDeleted && /^\d{4}-\d{2}$/.test(sal.month)) {
      monthsFound.push(sal.month);
    }
  }
  for (const con of ledger.jointContributions) {
    if (!con.isDeleted && /^\d{4}-\d{2}/.test(con.date)) {
      monthsFound.push(con.date.slice(0, 7));
    }
  }
  for (const set of ledger.settlements) {
    if (!set.isDeleted && /^\d{4}-\d{2}/.test(set.date)) {
      monthsFound.push(set.date.slice(0, 7));
    }
  }

  let earliest = currentMonth;
  for (const m of monthsFound) {
    if (m < earliest) earliest = m;
  }

  const options: MonthOption[] = [];
  let cursor = earliest;
  let guard = 0;
  while (cursor <= previewMonth && guard < 240) {
    options.push({
      month: cursor,
      label: formatMonthLabel(cursor, 'long'),
      shortLabel: formatMonthLabel(cursor, 'short'),
      isCurrent: cursor === currentMonth,
      isPreview: cursor === previewMonth,
    });
    cursor = addMonths(cursor, 1);
    guard++;
  }

  return options;
}

/**
 * Returns categories strictly from the connected shared Drive JSON file
 * (ledger.categories first, supplemented only by categories already present
 * in ledger.budgets or active ledger.expenses — never hardcoded defaults).
 */
export function getSharedCategories(
  ledger: KinLedgerData,
  scope?: ExpenseScope
): CategoryItem[] {
  const seen = new Map<string, CategoryItem>();

  // 1. Authoritative categories directly from the shared JSON's `categories` field
  const rawCats = Array.isArray(ledger.categories) ? ledger.categories : [];
  for (const cat of rawCats) {
    if (cat.isDeleted) continue;
    if (scope && cat.scope !== scope) continue;
    const cleanName = cat.name.trim();
    if (!cleanName) continue;
    const key = cleanName.toLowerCase();
    if (!seen.has(key)) {
      seen.set(key, cat);
    }
  }

  // 2. Supplement only with categories already referenced in budgets / active expenses
  const extras: CategoryItem[] = [];
  for (const b of ledger.budgets) {
    if (scope && b.scope !== scope) continue;
    const cleanName = b.category.trim();
    if (!cleanName) continue;
    const key = cleanName.toLowerCase();
    if (!seen.has(key)) {
      const derived: CategoryItem = {
        id: b.categoryId || cleanName,
        name: cleanName,
        scope: b.scope,
      };
      seen.set(key, derived);
      extras.push(derived);
    }
  }

  for (const e of ledger.expenses) {
    if (e.isDeleted) continue;
    if (scope && e.scope !== scope) continue;
    const cleanName = e.category.trim();
    if (!cleanName) continue;
    const key = cleanName.toLowerCase();
    if (!seen.has(key)) {
      const derived: CategoryItem = {
        id: e.categoryId || cleanName,
        name: cleanName,
        scope: e.scope,
      };
      seen.set(key, derived);
      extras.push(derived);
    }
  }

  const fromShared = rawCats.filter((c) => !c.isDeleted && (!scope || c.scope === scope) && c.name.trim());
  const hasExplicitOrder = fromShared.some((c) => typeof c.sortOrder === 'number');
  if (hasExplicitOrder) {
    fromShared.sort((a, b) => (a.sortOrder ?? 9999) - (b.sortOrder ?? 9999));
  }
  extras.sort((a, b) => a.name.localeCompare(b.name));

  // Deduplicate final ordered array preserving shared categories order
  const ordered: CategoryItem[] = [];
  const emitted = new Set<string>();
  for (const item of [...fromShared, ...extras]) {
    const key = item.name.trim().toLowerCase();
    if (emitted.has(key)) continue;
    emitted.add(key);
    ordered.push(item);
  }
  return ordered;
}

/**
 * Resolves a joint category's budget for a target month from both:
 * - Shared `categories` entries (monthlyBudgets[month] -> latest prior monthlyBudget -> default `budget`)
 * - Shared `budgets` entries (exact YYYY-MM -> latest prior YYYY-MM -> DEFAULT)
 */
export function resolveJointCategoryBudgetsForMonth(
  ledger: KinLedgerData,
  month: string
): Map<string, number> {
  const canonicalNameByLower = new Map<string, string>();
  const byCategoryLower = new Map<
    string,
    { exact?: number; latestPrior?: { month: string; amount: number }; fallback?: number }
  >();

  // 1. Seed from shared JSON `categories` (authoritative display casing + embedded budgets)
  const rawCats = Array.isArray(ledger.categories) ? ledger.categories : [];
  for (const cat of rawCats) {
    if (cat.isDeleted || cat.scope !== 'JOINT') continue;
    const cleanName = cat.name.trim();
    if (!cleanName) continue;
    const lower = cleanName.toLowerCase();
    if (!canonicalNameByLower.has(lower)) {
      canonicalNameByLower.set(lower, cleanName);
    }

    const entry = byCategoryLower.get(lower) || {};
    if (typeof cat.budget === 'number' && Number.isFinite(cat.budget)) {
      entry.fallback = cat.budget;
    }
    if (cat.monthlyBudgets) {
      for (const [mKey, mVal] of Object.entries(cat.monthlyBudgets)) {
        if (!Number.isFinite(mVal)) continue;
        if (mKey === month) {
          entry.exact = mVal;
        } else if (mKey.toUpperCase() === 'DEFAULT') {
          entry.fallback = mVal;
        } else if (/^\d{4}-\d{2}$/.test(mKey) && mKey < month) {
          if (!entry.latestPrior || mKey > entry.latestPrior.month) {
            entry.latestPrior = { month: mKey, amount: mVal };
          }
        }
      }
    }
    if (entry.exact !== undefined || entry.latestPrior !== undefined || entry.fallback !== undefined) {
      byCategoryLower.set(lower, entry);
    }
  }

  // 2. Overlay explicit `budgets` collection entries
  for (const b of ledger.budgets) {
    if (b.scope !== 'JOINT') continue;
    const cat = b.category.trim();
    if (!cat) continue;
    const lower = cat.toLowerCase();
    if (!canonicalNameByLower.has(lower)) {
      canonicalNameByLower.set(lower, cat);
    }
    const entry = byCategoryLower.get(lower) || {};
    if (b.month === month) {
      entry.exact = b.amount;
    } else if (b.month === 'DEFAULT') {
      entry.fallback = b.amount;
    } else if (/^\d{4}-\d{2}$/.test(b.month) && b.month < month) {
      if (!entry.latestPrior || b.month > entry.latestPrior.month) {
        entry.latestPrior = { month: b.month, amount: b.amount };
      }
    }
    byCategoryLower.set(lower, entry);
  }

  const result = new Map<string, number>();
  for (const [lower, entry] of byCategoryLower.entries()) {
    const displayName = canonicalNameByLower.get(lower) || lower;
    const val = entry.exact ?? entry.latestPrior?.amount ?? entry.fallback ?? 0;
    result.set(displayName, val);
  }
  return result;
}

export interface JointCategoryCardSummary {
  category: string;
  budgeted: number;
  actual: number;
  variance: number; // budgeted - actual
  utilizationPct: number;
  expenseCount: number;
  expenses: Expense[];
}

export interface HomeJointSummary {
  month: string;
  totalBudgeted: number;
  totalActual: number;
  totalVariance: number;
  utilizationPct: number;
  categories: JointCategoryCardSummary[];
}

/**
 * Computes the joint-only Hero metrics and swipeable joint category cards
 * directly from the shared JSON's joint categories, budgets, and expenses,
 * sorted highest budget first.
 */
export function computeHomeJointSummary(ledger: KinLedgerData, month: string): HomeJointSummary {
  const budgetsMap = resolveJointCategoryBudgetsForMonth(ledger, month);
  const sharedJointCategories = getSharedCategories(ledger, 'JOINT');

  // Build canonical case-insensitive display name lookup
  const canonicalByLower = new Map<string, string>();
  const sortOrderByLower = new Map<string, number>();
  sharedJointCategories.forEach((cat, idx) => {
    const lower = cat.name.trim().toLowerCase();
    if (!canonicalByLower.has(lower)) {
      canonicalByLower.set(lower, cat.name.trim());
      sortOrderByLower.set(lower, typeof cat.sortOrder === 'number' ? cat.sortOrder : idx);
    }
  });
  for (const catName of budgetsMap.keys()) {
    const lower = catName.trim().toLowerCase();
    if (!canonicalByLower.has(lower)) {
      canonicalByLower.set(lower, catName.trim());
    }
  }

  const budgetedByLower = new Map<string, number>();
  for (const [catName, amt] of budgetsMap.entries()) {
    budgetedByLower.set(catName.trim().toLowerCase(), amt);
  }

  const jointExpenses = ledger.expenses.filter(
    (e) => !e.isDeleted && e.scope === 'JOINT' && e.date.startsWith(month)
  );

  const expensesByLower = new Map<string, Expense[]>();
  for (const e of jointExpenses) {
    const cat = e.category.trim() || 'Uncategorized';
    const lower = cat.toLowerCase();
    if (!canonicalByLower.has(lower)) {
      canonicalByLower.set(lower, cat);
    }
    const list = expensesByLower.get(lower) || [];
    list.push(e);
    expensesByLower.set(lower, list);
  }

  const allJointCategoryKeys = new Set<string>([
    ...sharedJointCategories.map((c) => c.name.trim().toLowerCase()),
    ...budgetedByLower.keys(),
    ...expensesByLower.keys(),
  ]);

  const categories: JointCategoryCardSummary[] = Array.from(allJointCategoryKeys).map((lower) => {
    const category = canonicalByLower.get(lower) || lower;
    const budgeted = budgetedByLower.get(lower) ?? 0;
    const catExpenses = (expensesByLower.get(lower) || []).sort((a, b) =>
      b.date.localeCompare(a.date)
    );
    const actual = catExpenses.reduce((sum, e) => sum + e.amount, 0);
    const variance = budgeted - actual;
    const utilizationPct = budgeted > 0 ? (actual / budgeted) * 100 : actual > 0 ? 100 : 0;
    return {
      category,
      budgeted,
      actual,
      variance,
      utilizationPct,
      expenseCount: catExpenses.length,
      expenses: catExpenses,
    };
  });

  // Sort strictly highest budget first (tie-break highest actual, shared sortOrder, then alphabetical)
  categories.sort((a, b) => {
    if (b.budgeted !== a.budgeted) return b.budgeted - a.budgeted;
    if (b.actual !== a.actual) return b.actual - a.actual;
    const orderA = sortOrderByLower.get(a.category.toLowerCase()) ?? 9999;
    const orderB = sortOrderByLower.get(b.category.toLowerCase()) ?? 9999;
    if (orderA !== orderB) return orderA - orderB;
    return a.category.localeCompare(b.category);
  });

  const totalBudgeted = categories.reduce((sum, c) => sum + c.budgeted, 0);
  const totalActual = categories.reduce((sum, c) => sum + c.actual, 0);
  const totalVariance = totalBudgeted - totalActual;
  const utilizationPct =
    totalBudgeted > 0 ? (totalActual / totalBudgeted) * 100 : totalActual > 0 ? 100 : 0;

  return {
    month,
    totalBudgeted,
    totalActual,
    totalVariance,
    utilizationPct,
    categories,
  };
}

/**
 * Normalizes a salary entry to its post-tax amount.
 */
export function getNormalizedPostTaxSalary(entry: SalaryEntry): number {
  if (typeof entry.postTaxAmount === 'number' && entry.postTaxAmount > 0) {
    return entry.postTaxAmount;
  }
  if (typeof entry.grossAmount === 'number' && entry.grossAmount > 0) {
    const rate = typeof entry.taxRatePct === 'number' ? entry.taxRatePct : 0;
    return entry.grossAmount * (1 - Math.max(0, Math.min(100, rate)) / 100);
  }
  return 0;
}

/**
 * Computes effective post-tax monthly income basis for proportional share,
 * applying prior-month carry-over if a member has no credited salary yet in `month`.
 */
export function getMemberIncomeBasisForMonth(
  ledger: KinLedgerData,
  member: Member,
  month: string
): { basis: number; source: 'credited' | 'prior_month_carry_over' | 'profile_default' | 'none'; basisMonth?: string } {
  const activeSalaries = ledger.salaries.filter((s) => !s.isDeleted && s.memberId === member.id);

  // 1. Credited salaries in target month
  const creditedInMonth = activeSalaries
    .filter((s) => s.month === month && s.status === 'CREDITED')
    .reduce((sum, s) => sum + getNormalizedPostTaxSalary(s), 0);

  if (creditedInMonth > 0) {
    return { basis: creditedInMonth, source: 'credited', basisMonth: month };
  }

  // 2. Prior-month carry-over: latest credited salary from any prior month (< month)
  const priorCreditedMonths = new Map<string, number>();
  for (const s of activeSalaries) {
    if (s.status === 'CREDITED' && /^\d{4}-\d{2}$/.test(s.month) && s.month < month) {
      priorCreditedMonths.set(s.month, (priorCreditedMonths.get(s.month) || 0) + getNormalizedPostTaxSalary(s));
    }
  }
  if (priorCreditedMonths.size > 0) {
    const latestPriorMonth = Array.from(priorCreditedMonths.keys()).sort().pop()!;
    return {
      basis: priorCreditedMonths.get(latestPriorMonth) || 0,
      source: 'prior_month_carry_over',
      basisMonth: latestPriorMonth,
    };
  }

  // 3. Scheduled salary in target month or profile net salary fallback
  const scheduledInMonth = activeSalaries
    .filter((s) => s.month === month && s.status === 'SCHEDULED')
    .reduce((sum, s) => sum + getNormalizedPostTaxSalary(s), 0);
  if (scheduledInMonth > 0) {
    return { basis: scheduledInMonth, source: 'profile_default', basisMonth: month };
  }

  if (typeof member.monthlyNetSalary === 'number' && member.monthlyNetSalary > 0) {
    return { basis: member.monthlyNetSalary, source: 'profile_default' };
  }

  return { basis: 0, source: 'none' };
}

/**
 * Computes each member's proportional share ratio (0..1) for a specific month
 * using post-tax normalization & prior-month carry-over.
 */
export function computeProportionalShareRatios(
  ledger: KinLedgerData,
  month: string
): Map<string, { ratio: number; basis: number; source: string; basisMonth?: string }> {
  const activeMembers = ledger.members.filter((m) => m.inviteStatus !== 'DISABLED');
  const map = new Map<string, { ratio: number; basis: number; source: string; basisMonth?: string }>();
  if (activeMembers.length === 0) return map;

  const bases = activeMembers.map((m) => ({
    member: m,
    ...getMemberIncomeBasisForMonth(ledger, m, month),
  }));

  const totalBasis = bases.reduce((sum, b) => sum + b.basis, 0);

  for (const item of bases) {
    const ratio = totalBasis > 0 ? item.basis / totalBasis : 1 / activeMembers.length;
    map.set(item.member.id, {
      ratio,
      basis: item.basis,
      source: totalBasis > 0 ? item.source : 'equal_fallback',
      basisMonth: item.basisMonth,
    });
  }

  return map;
}

export type MemberDurationFilter = 'selected_month' | 'ytd' | 'full_year' | 'all_time';

export interface MemberProfileSummary {
  member: Member;
  monthsIncluded: string[];
  salaryCredited: number;
  salaryRemainToCredit: number;
  jointProportionalShare: number;
  purePeriodJointShare: number;
  priorMonthCarryOver: number;
  latestShareRatioPct: number;
  latestBasisSource: string;
  jointContributionActual: number;
  personalExpenses: number;
  totalExpenses: number;
  savings: number;
  // End-of-Year Forecast
  forecastYear: number;
  projectedAnnualIncome: number;
  projectedAnnualJointShare: number;
  projectedAnnualPersonal: number;
  projectedAnnualTotalExpenses: number;
  projectedYearEndSavings: number;
  projectedSavingsRatePct: number;
  monthsElapsed: number;
  monthsRemaining: number;
  // Investments
  totalInvested: number;
  investmentsByAsset: { assetType: string; amount: number; count: number }[];
  investmentEntries: { id: string; date: string; assetType: string; amount: number; accountName?: string; note?: string }[];
  savingsInvestedPct: number;
}

export function computeMemberProfile(
  ledger: KinLedgerData,
  memberId: string,
  duration: MemberDurationFilter,
  selectedMonth: string,
  selectedYear: number
): MemberProfileSummary | null {
  const member = ledger.members.find((m) => m.id === memberId);
  if (!member) return null;

  const currentMonth = getCurrentMonthISO();
  const allMonthOptions = getDynamicMonthOptions(ledger).filter((m) => !m.isPreview);
  let monthsIncluded: string[] = [];

  if (duration === 'selected_month') {
    monthsIncluded = [selectedMonth];
  } else if (duration === 'ytd') {
    const yearPrefix = `${selectedYear}-`;
    const endMonth = selectedYear === Number(currentMonth.slice(0, 4)) ? currentMonth : `${selectedYear}-12`;
    for (let m = 1; m <= 12; m++) {
      const mIso = `${yearPrefix}${String(m).padStart(2, '0')}`;
      if (mIso <= endMonth) monthsIncluded.push(mIso);
    }
  } else if (duration === 'full_year') {
    for (let m = 1; m <= 12; m++) {
      monthsIncluded.push(`${selectedYear}-${String(m).padStart(2, '0')}`);
    }
  } else {
    monthsIncluded = allMonthOptions.map((o) => o.month);
    if (monthsIncluded.length === 0) monthsIncluded = [currentMonth];
  }

  let salaryCredited = 0;
  let salaryRemainToCredit = 0;
  let purePeriodJointShare = 0;
  let jointContributionActual = 0;
  let personalExpenses = 0;

  for (const m of monthsIncluded) {
    const monthSalaries = ledger.salaries.filter(
      (s) => !s.isDeleted && s.memberId === memberId && s.month === m
    );
    const creditedM = monthSalaries
      .filter((s) => s.status === 'CREDITED')
      .reduce((sum, s) => sum + getNormalizedPostTaxSalary(s), 0);
    const scheduledM = monthSalaries
      .filter((s) => s.status === 'SCHEDULED')
      .reduce((sum, s) => sum + getNormalizedPostTaxSalary(s), 0);

    salaryCredited += creditedM;
    if (scheduledM > 0) {
      salaryRemainToCredit += scheduledM;
    } else if (typeof member.monthlyNetSalary === 'number' && member.monthlyNetSalary > creditedM) {
      salaryRemainToCredit += member.monthlyNetSalary - creditedM;
    }

    // Joint expenses in month m
    const monthJointExpenses = ledger.expenses.filter(
      (e) => !e.isDeleted && e.scope === 'JOINT' && e.date.startsWith(m)
    );
    const totalJointM = monthJointExpenses.reduce((sum, e) => sum + e.amount, 0);
    const ratios = computeProportionalShareRatios(ledger, m);
    const memberRatio = ratios.get(memberId)?.ratio ?? 0;
    purePeriodJointShare += totalJointM * memberRatio;

    // Joint account contributions + out-of-pocket joint expenses paid by member
    const directContribs = ledger.jointContributions
      .filter((c) => !c.isDeleted && c.memberId === memberId && (c.month === m || c.date.startsWith(m)))
      .reduce((sum, c) => sum + c.amount, 0);
    const oopJointPaid = monthJointExpenses
      .filter((e) => e.paidByMemberId === memberId)
      .reduce((sum, e) => sum + e.amount, 0);
    jointContributionActual += directContribs + oopJointPaid;

    // Personal expenses for member
    const personalM = ledger.expenses
      .filter(
        (e) =>
          !e.isDeleted &&
          e.scope === 'PERSONAL' &&
          e.date.startsWith(m) &&
          (e.forMemberId ? e.forMemberId === memberId : e.paidByMemberId === memberId)
      )
      .reduce((sum, e) => sum + e.amount, 0);
    personalExpenses += personalM;
  }

  // Prior-month carry-over calculation for single-month view (net uncompensated joint balance from immediately preceding month)
  let priorMonthCarryOver = member.openingCarryOver || 0;
  if (duration === 'selected_month') {
    const prevMonth = addMonths(selectedMonth, -1);
    const prevJointExpenses = ledger.expenses.filter(
      (e) => !e.isDeleted && e.scope === 'JOINT' && e.date.startsWith(prevMonth)
    );
    const prevJointTotal = prevJointExpenses.reduce((sum, e) => sum + e.amount, 0);
    const prevRatios = computeProportionalShareRatios(ledger, prevMonth);
    const prevShare = prevJointTotal * (prevRatios.get(memberId)?.ratio ?? 0);
    const prevDirectContribs = ledger.jointContributions
      .filter((c) => !c.isDeleted && c.memberId === memberId && (c.month === prevMonth || c.date.startsWith(prevMonth)))
      .reduce((sum, c) => sum + c.amount, 0);
    const prevOopPaid = prevJointExpenses
      .filter((e) => e.paidByMemberId === memberId)
      .reduce((sum, e) => sum + e.amount, 0);
    const prevSettlementsToJoint = ledger.settlements
      .filter((s) => !s.isDeleted && s.date.startsWith(prevMonth) && s.fromMemberId === memberId && s.toMemberId === JOINT_ACCOUNT_ID)
      .reduce((sum, s) => sum + s.amount, 0);
    const prevActualContrib = prevDirectContribs + prevOopPaid + prevSettlementsToJoint;
    // Only apply carry-over delta if prior month had activity
    if (prevJointTotal > 0 || prevActualContrib > 0) {
      priorMonthCarryOver += prevShare - prevActualContrib;
    }
  }

  const jointProportionalShare = purePeriodJointShare + priorMonthCarryOver;
  const totalExpenses = jointProportionalShare + personalExpenses;
  const savings = salaryCredited - totalExpenses;

  const latestRefMonth = monthsIncluded[monthsIncluded.length - 1] || currentMonth;
  const latestRatioInfo = computeProportionalShareRatios(ledger, latestRefMonth).get(memberId);

  // End-of-Year Forecast (for selectedYear)
  const forecastYear = selectedYear;
  const currentYearNum = Number(currentMonth.slice(0, 4));
  const currentMonthNum = Number(currentMonth.slice(5, 7));
  const monthsElapsed =
    forecastYear < currentYearNum ? 12 : forecastYear > currentYearNum ? 0 : currentMonthNum;
  const monthsRemaining = Math.max(0, 12 - monthsElapsed);

  let ytdIncome = 0;
  let ytdJointShare = 0;
  let ytdPersonal = 0;
  let activeIncomeMonths = 0;
  let activeExpenseMonths = 0;

  for (let mNum = 1; mNum <= monthsElapsed; mNum++) {
    const mIso = `${forecastYear}-${String(mNum).padStart(2, '0')}`;
    const incM = ledger.salaries
      .filter((s) => !s.isDeleted && s.memberId === memberId && s.month === mIso && s.status === 'CREDITED')
      .reduce((sum, s) => sum + getNormalizedPostTaxSalary(s), 0);
    if (incM > 0) activeIncomeMonths++;
    ytdIncome += incM;

    const jointM = ledger.expenses
      .filter((e) => !e.isDeleted && e.scope === 'JOINT' && e.date.startsWith(mIso))
      .reduce((sum, e) => sum + e.amount, 0);
    const ratioM = computeProportionalShareRatios(ledger, mIso).get(memberId)?.ratio ?? 0;
    const persM = ledger.expenses
      .filter(
        (e) =>
          !e.isDeleted &&
          e.scope === 'PERSONAL' &&
          e.date.startsWith(mIso) &&
          (e.forMemberId ? e.forMemberId === memberId : e.paidByMemberId === memberId)
      )
      .reduce((sum, e) => sum + e.amount, 0);
    if (jointM > 0 || persM > 0) activeExpenseMonths++;
    ytdJointShare += jointM * ratioM;
    ytdPersonal += persM;
  }

  const avgMonthlyIncome =
    activeIncomeMonths > 0
      ? ytdIncome / activeIncomeMonths
      : member.monthlyNetSalary || latestRatioInfo?.basis || 0;
  const avgMonthlyJointShare =
    activeExpenseMonths > 0 ? ytdJointShare / activeExpenseMonths : 0;
  const avgMonthlyPersonal =
    activeExpenseMonths > 0 ? ytdPersonal / activeExpenseMonths : 0;

  let futureIncome = 0;
  let futureJointShare = 0;
  let futurePersonal = 0;

  for (let mNum = monthsElapsed + 1; mNum <= 12; mNum++) {
    const mIso = `${forecastYear}-${String(mNum).padStart(2, '0')}`;
    const scheduledInc = ledger.salaries
      .filter((s) => !s.isDeleted && s.memberId === memberId && s.month === mIso)
      .reduce((sum, s) => sum + getNormalizedPostTaxSalary(s), 0);
    futureIncome += scheduledInc > 0 ? scheduledInc : avgMonthlyIncome;

    const budgetedJointM = Array.from(resolveJointCategoryBudgetsForMonth(ledger, mIso).values()).reduce(
      (sum, v) => sum + v,
      0
    );
    const projectedRatio = latestRatioInfo?.ratio ?? 0;
    futureJointShare += budgetedJointM > 0 ? budgetedJointM * projectedRatio : avgMonthlyJointShare;
    futurePersonal += avgMonthlyPersonal;
  }

  const projectedAnnualIncome = ytdIncome + futureIncome;
  const projectedAnnualJointShare = ytdJointShare + futureJointShare;
  const projectedAnnualPersonal = ytdPersonal + futurePersonal;
  const projectedAnnualTotalExpenses = projectedAnnualJointShare + projectedAnnualPersonal;
  const projectedYearEndSavings = projectedAnnualIncome - projectedAnnualTotalExpenses;
  const projectedSavingsRatePct =
    projectedAnnualIncome > 0 ? (projectedYearEndSavings / projectedAnnualIncome) * 100 : 0;

  // Investments within included months
  const monthSet = new Set(monthsIncluded);
  const matchingInvestments = ledger.investments
    .filter((inv) => !inv.isDeleted && inv.memberId === memberId && monthSet.has(inv.date.slice(0, 7)))
    .sort((a, b) => b.date.localeCompare(a.date));

  const totalInvested = matchingInvestments.reduce((sum, inv) => sum + inv.amount, 0);
  const assetMap = new Map<string, { amount: number; count: number }>();
  for (const inv of matchingInvestments) {
    const key = inv.assetType.trim() || 'Other';
    const prev = assetMap.get(key) || { amount: 0, count: 0 };
    assetMap.set(key, { amount: prev.amount + inv.amount, count: prev.count + 1 });
  }
  const investmentsByAsset = Array.from(assetMap.entries())
    .map(([assetType, data]) => ({ assetType, ...data }))
    .sort((a, b) => b.amount - a.amount);

  const savingsInvestedPct = savings > 0 ? (totalInvested / savings) * 100 : 0;

  return {
    member,
    monthsIncluded,
    salaryCredited,
    salaryRemainToCredit,
    jointProportionalShare,
    purePeriodJointShare,
    priorMonthCarryOver,
    latestShareRatioPct: (latestRatioInfo?.ratio ?? 0) * 100,
    latestBasisSource: latestRatioInfo?.source || 'none',
    jointContributionActual,
    personalExpenses,
    totalExpenses,
    savings,
    forecastYear,
    projectedAnnualIncome,
    projectedAnnualJointShare,
    projectedAnnualPersonal,
    projectedAnnualTotalExpenses,
    projectedYearEndSavings,
    projectedSavingsRatePct,
    monthsElapsed,
    monthsRemaining,
    totalInvested,
    investmentsByAsset,
    investmentEntries: matchingInvestments,
    savingsInvestedPct,
  };
}

export interface DebtBreakdownItem {
  id: string;
  date: string;
  description: string;
  category: string;
  kind: 'joint_oop' | 'joint_account_share' | 'direct_expense' | 'contribution' | 'settlement';
  /** Positive means rowMember owes colTarget; negative means colTarget owes rowMember */
  signedAmount: number;
  note?: string;
}

export interface DebtCell {
  fromMemberId: string;
  toTargetId: string; // Member ID or JOINT_ACCOUNT_ID
  /** Positive = fromMember owes toTarget; Negative = toTarget owes fromMember */
  balance: number;
  breakdown: DebtBreakdownItem[];
}

export interface DebtMatrixResult {
  members: Member[];
  /** Key: `${rowMemberId}::${colTargetId}` */
  cells: Map<string, DebtCell>;
  /** Net balance per member across all targets (positive = net owes, negative = net owed) */
  netByMember: Map<string, number>;
}

/**
 * Computes full cross-member and Joint Account debt & settlement matrix with clickable itemized breakdowns.
 */
export function computeDebtMatrix(ledger: KinLedgerData): DebtMatrixResult {
  const members = ledger.members.filter((m) => m.inviteStatus !== 'DISABLED');
  const cells = new Map<string, DebtCell>();

  const getCell = (rowId: string, colId: string): DebtCell => {
    const key = `${rowId}::${colId}`;
    let cell = cells.get(key);
    if (!cell) {
      cell = { fromMemberId: rowId, toTargetId: colId, balance: 0, breakdown: [] };
      cells.set(key, cell);
    }
    return cell;
  };

  const addEntry = (rowId: string, colId: string, item: DebtBreakdownItem) => {
    if (rowId === colId) return;
    const cell = getCell(rowId, colId);
    cell.balance += item.signedAmount;
    cell.breakdown.push(item);

    // Mirror for member-to-member cells so matrix stays antisymmetric
    if (colId !== JOINT_ACCOUNT_ID && rowId !== JOINT_ACCOUNT_ID) {
      const rev = getCell(colId, rowId);
      rev.balance -= item.signedAmount;
      rev.breakdown.push({
        ...item,
        signedAmount: -item.signedAmount,
      });
    }
  };

  // Cache share ratios by month
  const ratioCache = new Map<string, Map<string, { ratio: number }>>();
  const getRatios = (month: string) => {
    let cached = ratioCache.get(month);
    if (!cached) {
      cached = computeProportionalShareRatios(ledger, month);
      ratioCache.set(month, cached);
    }
    return cached;
  };

  // 1. Process active expenses
  for (const exp of ledger.expenses) {
    if (exp.isDeleted || exp.amount <= 0) continue;
    const month = exp.date.slice(0, 7);

    if (exp.scope === 'JOINT') {
      const ratios = getRatios(month);
      if (exp.paidByMemberId === JOINT_ACCOUNT_ID) {
        // Paid from Joint Account: every member owes Joint Account their proportional share
        for (const m of members) {
          const share = exp.customSplits?.[m.id] ?? exp.amount * (ratios.get(m.id)?.ratio ?? 0);
          if (share > 0.005) {
            addEntry(m.id, JOINT_ACCOUNT_ID, {
              id: exp.id,
              date: exp.date,
              description: exp.description || exp.category,
              category: exp.category,
              kind: 'joint_account_share',
              signedAmount: share,
              note: `Proportional share (${((ratios.get(m.id)?.ratio ?? 0) * 100).toFixed(1)}%) of ${exp.amount.toFixed(2)}`,
            });
          }
        }
      } else {
        // Paid out-of-pocket by a member for a joint expense: each OTHER member owes payer their share
        for (const m of members) {
          if (m.id === exp.paidByMemberId) continue;
          const share = exp.customSplits?.[m.id] ?? exp.amount * (ratios.get(m.id)?.ratio ?? 0);
          if (share > 0.005) {
            addEntry(m.id, exp.paidByMemberId, {
              id: exp.id,
              date: exp.date,
              description: exp.description || exp.category,
              category: exp.category,
              kind: 'joint_oop',
              signedAmount: share,
              note: `Joint out-of-pocket share (${((ratios.get(m.id)?.ratio ?? 0) * 100).toFixed(1)}%)`,
            });
          }
        }
      }
    } else if (exp.scope === 'PERSONAL') {
      // Personal expense paid by one member on behalf of another member
      if (exp.forMemberId && exp.forMemberId !== exp.paidByMemberId && exp.paidByMemberId !== JOINT_ACCOUNT_ID) {
        addEntry(exp.forMemberId, exp.paidByMemberId, {
          id: exp.id,
          date: exp.date,
          description: exp.description || exp.category,
          category: exp.category,
          kind: 'direct_expense',
          signedAmount: exp.amount,
          note: 'Paid on behalf of member',
        });
      } else if (exp.forMemberId && exp.paidByMemberId === JOINT_ACCOUNT_ID) {
        addEntry(exp.forMemberId, JOINT_ACCOUNT_ID, {
          id: exp.id,
          date: exp.date,
          description: exp.description || exp.category,
          category: exp.category,
          kind: 'direct_expense',
          signedAmount: exp.amount,
          note: 'Personal expense paid from Joint Account',
        });
      }
    }
  }

  // 2. Process Joint Account contributions (reduces what member owes Joint Account)
  for (const con of ledger.jointContributions) {
    if (con.isDeleted || con.amount <= 0) continue;
    addEntry(con.memberId, JOINT_ACCOUNT_ID, {
      id: con.id,
      date: con.date,
      description: con.note || 'Joint account contribution',
      category: 'Contribution',
      kind: 'contribution',
      signedAmount: -con.amount,
    });
  }

  // 3. Process settlements (fromMemberId pays toMemberId, reducing what fromMemberId owes toMemberId)
  for (const set of ledger.settlements) {
    if (set.isDeleted || set.amount <= 0) continue;
    addEntry(set.fromMemberId, set.toMemberId, {
      id: set.id,
      date: set.date,
      description: set.note || 'Debt settlement',
      category: 'Settlement',
      kind: 'settlement',
      signedAmount: -set.amount,
    });
  }

  // Sort breakdowns newest first and compute net per member
  const netByMember = new Map<string, number>();
  for (const m of members) {
    let net = 0;
    for (const target of [...members.map((x) => x.id), JOINT_ACCOUNT_ID]) {
      if (target === m.id) continue;
      const cell = getCell(m.id, target);
      cell.breakdown.sort((a, b) => b.date.localeCompare(a.date));
      net += cell.balance;
    }
    netByMember.set(m.id, net);
  }

  return { members, cells, netByMember };
}
