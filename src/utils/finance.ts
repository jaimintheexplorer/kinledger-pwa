import {
  ExpenseCategory,
  HouseholdMember,
  InvestmentContribution,
  InvestmentPlan,
  PAYMENT_SOURCE_JOINT_POOL,
  SalaryTaxMode,
  Transaction,
  WorkspaceSnapshot,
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

export function isUpcomingMonth(monthKey: string): boolean {
  return monthKey > getCurrentMonthISO();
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

export function formatCurrency(
  amount: number,
  currencyCode = 'USD',
  currencySymbol?: string
): string {
  const safeVal = Number.isFinite(amount) ? amount : 0;
  try {
    return new Intl.NumberFormat(undefined, {
      style: 'currency',
      currency: currencyCode || 'USD',
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }).format(safeVal);
  } catch {
    const sym = currencySymbol || currencyCode || '$';
    return `${safeVal < 0 ? '-' : ''}${sym}${Math.abs(safeVal).toFixed(2)}`;
  }
}

function clamp(val: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, val));
}

// ============================================================================
// Category Lookup Helpers (Zero Hardcoded Defaults)
// ============================================================================

export function buildCategoryMap(snapshot: WorkspaceSnapshot): Map<string, ExpenseCategory> {
  const map = new Map<string, ExpenseCategory>();
  for (const cat of snapshot.categories) {
    map.set(cat.id, cat);
  }
  return map;
}

export function getActiveJointCategories(snapshot: WorkspaceSnapshot): ExpenseCategory[] {
  return snapshot.categories.filter((c) => c.scope === 'JOINT' && !c.isArchived);
}

export function getActivePersonalCategoriesForMember(
  snapshot: WorkspaceSnapshot,
  memberId?: string
): ExpenseCategory[] {
  return snapshot.categories.filter(
    (c) =>
      c.scope === 'PERSONAL' &&
      !c.isArchived &&
      (!memberId || c.ownerMemberId === memberId)
  );
}

// ============================================================================
// A. Dynamic Month Range & Upcoming Preview
// ============================================================================

export interface MonthOption {
  month: string; // yyyy-MM
  label: string;
  shortLabel: string;
  isCurrent: boolean;
  isPreview: boolean;
}

/**
 * Spans continuously from min(all valid tx.monthKey and budget.monthKey <= nowMonth)
 * (or nowMonth if none) through nowMonth + 1 month, capped at 240 months.
 */
export function getDynamicMonthOptions(snapshot: WorkspaceSnapshot): MonthOption[] {
  const nowMonth = getCurrentMonthISO();
  const upcomingMonth = addMonths(nowMonth, 1);

  let earliest = nowMonth;

  for (const tx of snapshot.transactions) {
    if (/^\d{4}-\d{2}$/.test(tx.monthKey) && tx.monthKey <= nowMonth && tx.monthKey < earliest) {
      earliest = tx.monthKey;
    }
  }
  for (const bud of snapshot.budgets) {
    if (/^\d{4}-\d{2}$/.test(bud.monthKey) && bud.monthKey <= nowMonth && bud.monthKey < earliest) {
      earliest = bud.monthKey;
    }
  }

  const options: MonthOption[] = [];
  let cursor = earliest;
  let guard = 0;
  while (cursor <= upcomingMonth && guard < 240) {
    options.push({
      month: cursor,
      label: formatMonthLabel(cursor, 'long'),
      shortLabel: formatMonthLabel(cursor, 'short'),
      isCurrent: cursor === nowMonth,
      isPreview: cursor > nowMonth,
    });
    cursor = addMonths(cursor, 1);
    guard++;
  }

  return options;
}

// ============================================================================
// B. Salaries & Effective Post-Tax Basis
// ============================================================================

export function computeEffectivePostTax(
  role: HouseholdMember['role'],
  salary: number,
  salaryTaxMode: SalaryTaxMode,
  estimatedTaxRatePercent: number
): number {
  if (role === 'DEPENDENT') return 0;
  const safeSalary = Math.max(0, Number.isFinite(salary) ? salary : 0);
  if (salaryTaxMode === 'POST_TAX') return safeSalary;
  const taxRate = clamp(Number.isFinite(estimatedTaxRatePercent) ? estimatedTaxRatePercent : 0, 0, 100);
  return safeSalary * (1 - taxRate / 100);
}

export function getMemberStaticPostTaxBasis(member: HouseholdMember): number {
  const baseSalary =
    member.grossMonthlyIncome > 0 ? member.grossMonthlyIncome : member.netTakeHomePay;
  return computeEffectivePostTax(
    member.role,
    baseSalary,
    member.salaryTaxMode,
    member.estimatedTaxRatePercent
  );
}

/**
 * Effective-Dated Expected Salary for Month m:
 * - Filter expectedSalaries by memberId, sort ascending by effectiveFromMonth.
 * - Pick last record where effectiveFromMonth <= m.
 * - If all records are after m, pick earliest record.
 * - If no ExpectedSalaryRecord exists, fallback to member.grossMonthlyIncome (or netTakeHomePay if gross <= 0)
 *   with member.salaryTaxMode & member.estimatedTaxRatePercent.
 */
export function getEffectiveExpectedSalaryForMonth(
  snapshot: WorkspaceSnapshot,
  member: HouseholdMember,
  monthKey: string
): number {
  if (member.role === 'DEPENDENT') return 0;

  const records = snapshot.expectedSalaries
    .filter((r) => r.memberId === member.id && /^\d{4}-\d{2}$/.test(r.effectiveFromMonth))
    .sort((a, b) => a.effectiveFromMonth.localeCompare(b.effectiveFromMonth));

  if (records.length > 0) {
    let chosen = records[0];
    for (const r of records) {
      if (r.effectiveFromMonth <= monthKey) {
        chosen = r;
      } else {
        break;
      }
    }
    return computeEffectivePostTax(
      member.role,
      chosen.expectedMonthlySalary,
      chosen.salaryTaxMode,
      chosen.estimatedTaxRatePercent
    );
  }

  return getMemberStaticPostTaxBasis(member);
}

/**
 * Salary Credited for Month m:
 * - Explicit MonthlySalaryCredit for (m, memberId) -> max(0, creditedAmount)
 * - Else if m > nowMonth -> 0.0
 * - Else -> effectiveExpectedSalaryForMonth(member, m)
 */
export function getSalaryCreditedForMonth(
  snapshot: WorkspaceSnapshot,
  member: HouseholdMember,
  monthKey: string
): number {
  const explicit = snapshot.salaryCredits.find(
    (c) => c.monthKey === monthKey && c.memberId === member.id
  );
  if (explicit) {
    return Math.max(0, explicit.creditedAmount);
  }
  if (monthKey > getCurrentMonthISO()) {
    return 0;
  }
  return getEffectiveExpectedSalaryForMonth(snapshot, member, monthKey);
}

// ============================================================================
// C. Household Proportional Share
// ============================================================================

export function computeProportionalShareRatios(
  snapshot: WorkspaceSnapshot,
  monthKey: string
): Map<string, { ratio: number; postTaxBasis: number }> {
  const activeMembers = snapshot.members.filter((m) => m.isActive);
  const map = new Map<string, { ratio: number; postTaxBasis: number }>();

  let totalPostTax = 0;
  const bases = activeMembers.map((m) => {
    const basis = getEffectiveExpectedSalaryForMonth(snapshot, m, monthKey);
    totalPostTax += basis;
    return { member: m, basis };
  });

  for (const { member, basis } of bases) {
    if (!member.isActive || member.role === 'DEPENDENT' || totalPostTax <= 0) {
      map.set(member.id, { ratio: 0, postTaxBasis: basis });
    } else {
      map.set(member.id, {
        ratio: clamp(basis / totalPostTax, 0, 1),
        postTaxBasis: basis,
      });
    }
  }

  return map;
}

// ============================================================================
// D. Budgets, Fallback Inheritance & Home Dashboard KPIs
// ============================================================================

/**
 * Dashboard / Category View budget lookup:
 * Explicit MonthlyBudget for (selectedMonth, categoryId),
 * otherwise latest configured MonthlyBudget for that categoryId across ALL months, else 0.0.
 */
export function resolveDashboardCategoryBudget(
  snapshot: WorkspaceSnapshot,
  categoryId: string,
  selectedMonth: string
): { amount: number; isInherited: boolean; sourceMonth: string | null } {
  const matching = snapshot.budgets.filter((b) => b.categoryId === categoryId);
  const exact = matching.find((b) => b.monthKey === selectedMonth);
  if (exact) {
    return { amount: exact.allocatedAmount, isInherited: false, sourceMonth: exact.monthKey };
  }
  if (matching.length === 0) {
    return { amount: 0, isInherited: false, sourceMonth: null };
  }
  const latest = [...matching].sort((a, b) => a.monthKey.localeCompare(b.monthKey)).pop()!;
  return { amount: latest.allocatedAmount, isInherited: true, sourceMonth: latest.monthKey };
}

/**
 * Chronological Carry-Over Chain budget lookup for month m:
 * Explicit MonthlyBudget for (m, categoryId),
 * otherwise latest configured MonthlyBudget strictly < m, else 0.0.
 */
export function resolveChainCategoryBudget(
  snapshot: WorkspaceSnapshot,
  categoryId: string,
  monthKey: string
): number {
  let exact: number | undefined;
  let latestPriorMonth = '';
  let latestPriorAmount: number | undefined;

  for (const b of snapshot.budgets) {
    if (b.categoryId !== categoryId) continue;
    if (b.monthKey === monthKey) {
      exact = b.allocatedAmount;
    } else if (/^\d{4}-\d{2}$/.test(b.monthKey) && b.monthKey < monthKey) {
      if (!latestPriorMonth || b.monthKey > latestPriorMonth) {
        latestPriorMonth = b.monthKey;
        latestPriorAmount = b.allocatedAmount;
      }
    }
  }

  return exact ?? latestPriorAmount ?? 0;
}

export type UtilizationStatus = 'ON_TRACK' | 'NEAR_LIMIT' | 'OVER_BUDGET';

export function computeUtilizationStatus(
  budgeted: number,
  actual: number,
  utilizationPct: number,
  nearLimitThresholdPercent: number,
  upcoming: boolean
): UtilizationStatus {
  if (upcoming) return 'ON_TRACK';
  if ((budgeted <= 0 && actual > 0) || utilizationPct > 100) return 'OVER_BUDGET';
  if (utilizationPct >= nearLimitThresholdPercent) return 'NEAR_LIMIT';
  return 'ON_TRACK';
}

export interface JointCategoryCardSummary {
  categoryId: string;
  categoryName: string;
  iconKey: string;
  budgeted: number;
  budgetInheritedFrom: string | null;
  actual: number;
  variance: number; // budgeted - actual
  utilizationPct: number;
  utilizationStatus: UtilizationStatus;
  transactionCount: number;
  transactions: Transaction[];
}

export interface HomeJointSummary {
  month: string;
  isUpcoming: boolean;
  showJointExpenses: boolean;
  nearLimitThresholdPercent: number;
  totalBudgeted: number;
  totalActual: number;
  totalVariance: number;
  utilizationPct: number;
  utilizationStatus: UtilizationStatus;
  categories: JointCategoryCardSummary[];
}

/**
 * Computes Home Hero KPIs and swipeable Categorized Overview cards strictly across
 * non-archived JOINT categories (PERSONAL categories excluded).
 * Sorted highest budget first.
 */
export function computeHomeJointSummary(
  snapshot: WorkspaceSnapshot,
  selectedMonth: string
): HomeJointSummary {
  const upcoming = isUpcomingMonth(selectedMonth);
  const threshold = snapshot.settings.nearLimitThresholdPercent;
  const showJoint = snapshot.settings.showJointExpenses;

  if (!showJoint) {
    return {
      month: selectedMonth,
      isUpcoming: upcoming,
      showJointExpenses: false,
      nearLimitThresholdPercent: threshold,
      totalBudgeted: 0,
      totalActual: 0,
      totalVariance: 0,
      utilizationPct: 0,
      utilizationStatus: 'ON_TRACK',
      categories: [],
    };
  }

  const jointCategories = getActiveJointCategories(snapshot);
  const jointCategoryIds = new Set(jointCategories.map((c) => c.id));

  const txsByCategory = new Map<string, Transaction[]>();
  if (!upcoming) {
    for (const tx of snapshot.transactions) {
      if (tx.isDeleted || tx.monthKey !== selectedMonth) continue;
      if (!jointCategoryIds.has(tx.categoryId)) continue;
      const list = txsByCategory.get(tx.categoryId) || [];
      list.push(tx);
      txsByCategory.set(tx.categoryId, list);
    }
  }

  const categories: JointCategoryCardSummary[] = jointCategories.map((cat) => {
    const budgetInfo = resolveDashboardCategoryBudget(snapshot, cat.id, selectedMonth);
    const budgeted = budgetInfo.amount;
    const catTxs = (txsByCategory.get(cat.id) || []).sort((a, b) =>
      b.date.localeCompare(a.date)
    );
    const actual = upcoming ? 0 : catTxs.reduce((sum, tx) => sum + tx.amount, 0);
    const variance = budgeted - actual;
    const utilizationPct = upcoming
      ? 0
      : budgeted > 0
      ? (actual / budgeted) * 100
      : actual > 0
      ? 100
      : 0;
    const utilizationStatus = computeUtilizationStatus(
      budgeted,
      actual,
      utilizationPct,
      threshold,
      upcoming
    );

    return {
      categoryId: cat.id,
      categoryName: cat.name,
      iconKey: cat.iconKey,
      budgeted,
      budgetInheritedFrom: budgetInfo.isInherited ? budgetInfo.sourceMonth : null,
      actual,
      variance,
      utilizationPct,
      utilizationStatus,
      transactionCount: catTxs.length,
      transactions: catTxs,
    };
  });

  // Sort strictly highest budget first (tie-break highest actual, then alphabetical)
  categories.sort((a, b) => {
    if (b.budgeted !== a.budgeted) return b.budgeted - a.budgeted;
    if (b.actual !== a.actual) return b.actual - a.actual;
    return a.categoryName.localeCompare(b.categoryName);
  });

  const totalBudgeted = categories.reduce((sum, c) => sum + c.budgeted, 0);
  const totalActual = upcoming ? 0 : categories.reduce((sum, c) => sum + c.actual, 0);
  const totalVariance = totalBudgeted - totalActual;
  const utilizationPct = upcoming
    ? 0
    : totalBudgeted > 0
    ? (totalActual / totalBudgeted) * 100
    : totalActual > 0
    ? 100
    : 0;
  const utilizationStatus = computeUtilizationStatus(
    totalBudgeted,
    totalActual,
    utilizationPct,
    threshold,
    upcoming
  );

  return {
    month: selectedMonth,
    isUpcoming: upcoming,
    showJointExpenses: true,
    nearLimitThresholdPercent: threshold,
    totalBudgeted,
    totalActual,
    totalVariance,
    utilizationPct,
    utilizationStatus,
    categories,
  };
}

// ============================================================================
// E. 3-Component Joint Contribution & Prior-Month Carry-Over Chain
// ============================================================================

export interface CarryOverMonthRecord {
  monthKey: string;
  shareRatio: number;
  jointBudget: number;
  budgetShare: number;
  priorCarryOver: number;
  /** The 3 components from month (m - 1) that produced `priorCarryOver` */
  fromPriorBudgetSurplusDeficitShare: number;
  fromPriorContributionVariance: number;
  fromPriorOutOfPocketJointPaid: number;
  requiredContribution: number;
  actualContribution: number;
  actualJointExpense: number;
  outOfPocketJointPaid: number;
  nextCarryOver: number;
}

/**
 * Exact mirror of Android's chronological 3-component Carry-Over Chain for a member
 * up through `maxTargetMonth`.
 */
export function computeMemberCarryOverChain(
  snapshot: WorkspaceSnapshot,
  memberId: string,
  maxTargetMonth: string
): Map<string, CarryOverMonthRecord> {
  const result = new Map<string, CarryOverMonthRecord>();
  const nowMonth = getCurrentMonthISO();
  const jointCategories = getActiveJointCategories(snapshot);
  const jointCatIds = new Set(jointCategories.map((c) => c.id));

  // Find earliestDataMonth <= maxTargetMonth across non-deleted transactions, budgets, and jointContributions
  let earliestDataMonth = '';
  const pickEarlier = (current: string, candidate: string): string => {
    if (!/^\d{4}-\d{2}$/.test(candidate) || candidate > maxTargetMonth) return current;
    return !current || candidate < current ? candidate : current;
  };

  for (const tx of snapshot.transactions) {
    if (!tx.isDeleted) earliestDataMonth = pickEarlier(earliestDataMonth, tx.monthKey);
  }
  for (const b of snapshot.budgets) {
    earliestDataMonth = pickEarlier(earliestDataMonth, b.monthKey);
  }
  for (const jc of snapshot.jointContributions) {
    earliestDataMonth = pickEarlier(earliestDataMonth, jc.monthKey);
  }

  if (!earliestDataMonth) {
    return result;
  }

  let cursor: string = earliestDataMonth;
  let guard = 0;
  let priorCarryOver = 0;
  let prevSurplusShare = 0;
  let prevContribVar = 0;
  let prevOopPaid = 0;

  while (cursor <= maxTargetMonth && guard < 240) {
    const ratios = computeProportionalShareRatios(snapshot, cursor);
    const shareRatio = ratios.get(memberId)?.ratio ?? 0;

    let jointBudget = 0;
    for (const cat of jointCategories) {
      jointBudget += resolveChainCategoryBudget(snapshot, cat.id, cursor);
    }

    const budgetShare = shareRatio * jointBudget;
    const requiredContribution = budgetShare - priorCarryOver;

    const contribRec = snapshot.jointContributions.find(
      (c) => c.monthKey === cursor && c.memberId === memberId
    );
    const actualContribution = contribRec ? Math.max(0, contribRec.contributedAmount) : 0;

    let actualJointExpense = 0;
    let outOfPocketJointPaid = 0;
    if (cursor <= nowMonth) {
      for (const tx of snapshot.transactions) {
        if (tx.isDeleted || tx.monthKey !== cursor) continue;
        if (!jointCatIds.has(tx.categoryId)) continue;
        actualJointExpense += tx.amount;
        if (tx.paymentSourceId === memberId) {
          outOfPocketJointPaid += tx.amount;
        }
      }
    }

    const priorBudgetSurplusDeficitShare = shareRatio * (jointBudget - actualJointExpense);
    const priorContributionVariance = actualContribution - requiredContribution;
    const nextCarryOver =
      priorBudgetSurplusDeficitShare + priorContributionVariance + outOfPocketJointPaid;

    result.set(cursor, {
      monthKey: cursor,
      shareRatio,
      jointBudget,
      budgetShare,
      priorCarryOver,
      fromPriorBudgetSurplusDeficitShare: prevSurplusShare,
      fromPriorContributionVariance: prevContribVar,
      fromPriorOutOfPocketJointPaid: prevOopPaid,
      requiredContribution,
      actualContribution,
      actualJointExpense,
      outOfPocketJointPaid,
      nextCarryOver,
    });

    priorCarryOver = nextCarryOver;
    prevSurplusShare = priorBudgetSurplusDeficitShare;
    prevContribVar = priorContributionVariance;
    prevOopPaid = outOfPocketJointPaid;

    cursor = addMonths(cursor, 1);
    guard++;
  }

  return result;
}

// ============================================================================
// F. Member Profile Card 1/3 ("Expense Overview"), EOY Forecast & Investments
// ============================================================================

export type MemberDurationFilter = 'selected_month' | 'ytd' | 'full_year' | 'all_time';

export interface MemberInvestmentSummaryItem {
  plan: InvestmentPlan;
  periodContributed: number;
  contributionCount: number;
}

export interface MemberProfileSummary {
  member: HouseholdMember;
  monthsIncluded: string[];
  // Card 1: Expense Overview
  expectedSalary: number;
  salaryCredited: number;
  salaryRemainToCredit: number;
  jointExpenses: number; // sum of requiredContribution(m)
  budgetShareTotal: number;
  priorCarryOverTotal: number;
  latestCarryOverDetail: CarryOverMonthRecord | null;
  latestShareRatioPct: number;
  jointContributionActual: number;
  personalExpenses: number;
  totalExpenses: number;
  savings: number;
  // Card 2: End-of-Year Forecast
  forecastYear: number;
  projectedAnnualIncome: number;
  projectedAnnualJointShare: number;
  projectedAnnualPersonal: number;
  projectedAnnualTotalExpenses: number;
  projectedYearEndSavings: number;
  projectedSavingsRatePct: number;
  monthsElapsed: number;
  monthsRemaining: number;
  // Card 3: Investments
  totalInvested: number;
  investmentPlans: MemberInvestmentSummaryItem[];
  investmentContributions: InvestmentContribution[];
  savingsInvestedPct: number;
}

export function computeMemberProfile(
  snapshot: WorkspaceSnapshot,
  memberId: string,
  duration: MemberDurationFilter,
  selectedMonth: string,
  selectedYear: number
): MemberProfileSummary | null {
  const member = snapshot.members.find((m) => m.id === memberId);
  if (!member) return null;

  const nowMonth = getCurrentMonthISO();
  const allMonthOptions = getDynamicMonthOptions(snapshot).filter((m) => !m.isPreview);

  let monthsIncluded: string[] = [];
  if (duration === 'selected_month') {
    monthsIncluded = [selectedMonth];
  } else if (duration === 'ytd') {
    const endMonth =
      selectedYear === Number(selectedMonth.slice(0, 4))
        ? selectedMonth
        : selectedYear === Number(nowMonth.slice(0, 4))
        ? nowMonth
        : `${selectedYear}-12`;
    for (let m = 1; m <= 12; m++) {
      const mIso = `${selectedYear}-${String(m).padStart(2, '0')}`;
      if (mIso <= endMonth) monthsIncluded.push(mIso);
    }
  } else if (duration === 'full_year') {
    for (let m = 1; m <= 12; m++) {
      monthsIncluded.push(`${selectedYear}-${String(m).padStart(2, '0')}`);
    }
  } else {
    monthsIncluded = allMonthOptions.map((o) => o.month);
    if (monthsIncluded.length === 0) monthsIncluded = [nowMonth];
  }

  const maxTargetMonth = monthsIncluded[monthsIncluded.length - 1] || selectedMonth;
  const carryOverChain = computeMemberCarryOverChain(snapshot, memberId, maxTargetMonth);

  const memberPersonalCatIds = new Set(
    snapshot.categories
      .filter((c) => c.scope === 'PERSONAL' && c.ownerMemberId === memberId)
      .map((c) => c.id)
  );

  let expectedSalary = 0;
  let salaryCredited = 0;
  let salaryRemainToCredit = 0;
  let jointExpenses = 0;
  let budgetShareTotal = 0;
  let priorCarryOverTotal = 0;
  let jointContributionActual = 0;
  let personalExpenses = 0;

  for (const m of monthsIncluded) {
    const expSal = getEffectiveExpectedSalaryForMonth(snapshot, member, m);
    const credSal = getSalaryCreditedForMonth(snapshot, member, m);
    expectedSalary += expSal;
    salaryCredited += credSal;
    salaryRemainToCredit += Math.max(0, expSal - credSal);

    const chainEntry = carryOverChain.get(m);
    if (chainEntry) {
      jointExpenses += chainEntry.requiredContribution;
      budgetShareTotal += chainEntry.budgetShare;
      priorCarryOverTotal += chainEntry.priorCarryOver;
      jointContributionActual += chainEntry.actualContribution;
    }

    if (m <= nowMonth) {
      for (const tx of snapshot.transactions) {
        if (tx.isDeleted || tx.monthKey !== m) continue;
        if (memberPersonalCatIds.has(tx.categoryId)) {
          personalExpenses += tx.amount;
        }
      }
    }
  }

  const totalExpenses = jointExpenses + personalExpenses;
  const savings = salaryCredited - totalExpenses;

  const latestRefMonth = monthsIncluded[monthsIncluded.length - 1] || nowMonth;
  const latestRatio = computeProportionalShareRatios(snapshot, latestRefMonth).get(memberId)?.ratio ?? 0;
  const latestCarryOverDetail = carryOverChain.get(latestRefMonth) || null;

  // Card 2: End-of-Year Forecast (iterates all 12 months YYYY-01..YYYY-12 of forecastYear)
  const forecastYear = selectedYear;
  const currentYearNum = Number(nowMonth.slice(0, 4));
  const currentMonthNum = Number(nowMonth.slice(5, 7));
  const monthsElapsed =
    forecastYear < currentYearNum ? 12 : forecastYear > currentYearNum ? 0 : currentMonthNum;
  const monthsRemaining = Math.max(0, 12 - monthsElapsed);

  const jointCategories = getActiveJointCategories(snapshot);
  const jointCatIds = new Set(jointCategories.map((c) => c.id));
  const activePersonalCats = getActivePersonalCategoriesForMember(snapshot, memberId);

  let projectedAnnualIncome = 0;
  let projectedAnnualJointShare = 0;
  let projectedAnnualPersonal = 0;

  for (let mNum = 1; mNum <= 12; mNum++) {
    const mIso = `${forecastYear}-${String(mNum).padStart(2, '0')}`;

    // monthSalary: explicit MonthlySalaryCredit if present, else effectiveExpectedSalaryForMonth
    const explicitCredit = snapshot.salaryCredits.find(
      (c) => c.monthKey === mIso && c.memberId === memberId
    );
    const monthSalary = explicitCredit
      ? Math.max(0, explicitCredit.creditedAmount)
      : getEffectiveExpectedSalaryForMonth(snapshot, member, mIso);
    projectedAnnualIncome += monthSalary;

    const shareRatioM = computeProportionalShareRatios(snapshot, mIso).get(memberId)?.ratio ?? 0;

    let plannedJointM = 0;
    for (const cat of jointCategories) {
      plannedJointM += resolveDashboardCategoryBudget(snapshot, cat.id, mIso).amount;
    }
    let plannedPersonalM = 0;
    for (const cat of activePersonalCats) {
      plannedPersonalM += resolveDashboardCategoryBudget(snapshot, cat.id, mIso).amount;
    }

    let actualJointM = 0;
    let actualPersonalM = 0;
    if (mIso <= nowMonth) {
      for (const tx of snapshot.transactions) {
        if (tx.isDeleted || tx.monthKey !== mIso) continue;
        if (jointCatIds.has(tx.categoryId)) {
          actualJointM += tx.amount;
        } else if (memberPersonalCatIds.has(tx.categoryId)) {
          actualPersonalM += tx.amount;
        }
      }
    }

    if (mIso < nowMonth) {
      projectedAnnualJointShare += actualJointM * shareRatioM;
      projectedAnnualPersonal += actualPersonalM;
    } else if (mIso === nowMonth) {
      projectedAnnualJointShare += Math.max(actualJointM, plannedJointM) * shareRatioM;
      projectedAnnualPersonal += Math.max(actualPersonalM, plannedPersonalM);
    } else {
      projectedAnnualJointShare += plannedJointM * shareRatioM;
      projectedAnnualPersonal += plannedPersonalM;
    }
  }

  const projectedAnnualTotalExpenses = projectedAnnualJointShare + projectedAnnualPersonal;
  const projectedYearEndSavings = projectedAnnualIncome - projectedAnnualTotalExpenses;
  const projectedSavingsRatePct =
    projectedAnnualIncome > 0 ? (projectedYearEndSavings / projectedAnnualIncome) * 100 : 0;

  // Card 3: Investments
  const monthSet = new Set(monthsIncluded);
  const memberPlans = snapshot.investments.filter(
    (p) => p.memberId === memberId && !p.isArchived
  );
  const matchingContributions = snapshot.investmentContributions
    .filter((c) => c.memberId === memberId && monthSet.has(c.monthKey))
    .sort((a, b) => b.date.localeCompare(a.date));

  const totalInvested = matchingContributions.reduce((sum, c) => sum + c.amount, 0);

  const contribByPlan = new Map<string, { amount: number; count: number }>();
  for (const c of matchingContributions) {
    const prev = contribByPlan.get(c.investmentId) || { amount: 0, count: 0 };
    contribByPlan.set(c.investmentId, {
      amount: prev.amount + c.amount,
      count: prev.count + 1,
    });
  }

  const investmentPlans: MemberInvestmentSummaryItem[] = memberPlans.map((plan) => {
    const stats = contribByPlan.get(plan.id) || { amount: 0, count: 0 };
    return {
      plan,
      periodContributed: stats.amount,
      contributionCount: stats.count,
    };
  });

  const savingsInvestedPct = savings > 0 ? (totalInvested / savings) * 100 : 0;

  return {
    member,
    monthsIncluded,
    expectedSalary,
    salaryCredited,
    salaryRemainToCredit,
    jointExpenses,
    budgetShareTotal,
    priorCarryOverTotal,
    latestCarryOverDetail,
    latestShareRatioPct: latestRatio * 100,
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
    investmentPlans,
    investmentContributions: matchingContributions,
    savingsInvestedPct,
  };
}

// ============================================================================
// G. Pairwise Debt Matrix (computeDebtMatrix) — Exact Android Spec
// ============================================================================

export interface DebtBreakdownItem {
  id: string;
  date: string;
  description: string;
  categoryName: string;
  kind: 'joint_oop' | 'personal_for_other' | 'settlement';
  /** Positive increases what debtor owes creditor; negative reduces it */
  signedAmount: number;
  note?: string;
}

export interface DebtCell {
  debtorId: string;
  creditorId: string;
  isSelf: boolean;
  /** Positive amount debtor owes creditor (0 if <= 0.005 or self) */
  amountOwed: number;
  /** Raw signed net before zero-clamping (for transparent breakdown popup) */
  netRaw: number;
  breakdown: DebtBreakdownItem[];
}

export interface DebtMatrixResult {
  members: HouseholdMember[];
  /** Key: `${debtorId}::${creditorId}` */
  cells: Map<string, DebtCell>;
  /** Total owed by each member across all creditors */
  totalOwedByMember: Map<string, number>;
  /** Total owed to each member across all debtors */
  totalOwedToMember: Map<string, number>;
}

/**
 * Exact mirror of Android computeDebtMatrix:
 * - Filters non-deleted, non-upcoming (monthKey <= nowMonth) transactions where
 *   paymentSourceId != "JOINT_POOL" and paymentSourceId is an active member.
 * - Uses static active-member post-tax share ratios.
 * - JOINT tx: every other active member d != payerId owes payerId tx.amount * shareRatio(d) (> 0.005).
 * - PERSONAL tx: if category.ownerMemberId != null && ownerMemberId != payerId, ownerMemberId owes payerId full tx.amount.
 * - DebtSettlement(payerId, receiverId, amount): reduces what payerId owes receiverId by -amount.
 * - Netting: netRaw = sum(events debtor->creditor) - sum(events creditor->debtor); amountOwed = netRaw > 0.005 ? netRaw : 0.0.
 */
export function computeDebtMatrix(snapshot: WorkspaceSnapshot): DebtMatrixResult {
  const nowMonth = getCurrentMonthISO();
  const activeMembers = snapshot.members.filter((m) => m.isActive);
  const activeMemberIds = new Set(activeMembers.map((m) => m.id));
  const categoryMap = buildCategoryMap(snapshot);

  // Static active-member post-tax share ratios
  const totalStaticBasis = activeMembers.reduce(
    (sum, m) => sum + getMemberStaticPostTaxBasis(m),
    0
  );
  const staticRatioByMember = new Map<string, number>();
  for (const m of activeMembers) {
    const basis = getMemberStaticPostTaxBasis(m);
    staticRatioByMember.set(
      m.id,
      m.role === 'DEPENDENT' || totalStaticBasis <= 0 ? 0 : clamp(basis / totalStaticBasis, 0, 1)
    );
  }

  // Raw directional events map: `${fromId}::${toId}` -> DebtBreakdownItem[]
  const directionalEvents = new Map<string, DebtBreakdownItem[]>();
  const pushEvent = (debtorId: string, creditorId: string, item: DebtBreakdownItem) => {
    if (debtorId === creditorId) return;
    if (!activeMemberIds.has(debtorId) || !activeMemberIds.has(creditorId)) return;
    const key = `${debtorId}::${creditorId}`;
    const list = directionalEvents.get(key) || [];
    list.push(item);
    directionalEvents.set(key, list);
  };

  // 1. Qualifying transactions
  for (const tx of snapshot.transactions) {
    if (tx.isDeleted || tx.amount <= 0) continue;
    if (tx.monthKey > nowMonth) continue;
    if (tx.paymentSourceId === PAYMENT_SOURCE_JOINT_POOL) continue;
    if (!activeMemberIds.has(tx.paymentSourceId)) continue;

    const payerId = tx.paymentSourceId;
    const cat = categoryMap.get(tx.categoryId);
    if (!cat) continue;

    if (cat.scope === 'JOINT') {
      for (const debtor of activeMembers) {
        if (debtor.id === payerId) continue;
        const ratio = staticRatioByMember.get(debtor.id) ?? 0;
        const share = tx.amount * ratio;
        if (share > 0.005) {
          pushEvent(debtor.id, payerId, {
            id: tx.id,
            date: tx.date,
            description: tx.description || cat.name,
            categoryName: cat.name,
            kind: 'joint_oop',
            signedAmount: share,
            note: `Joint share (${(ratio * 100).toFixed(1)}%) of ${tx.amount.toFixed(2)}`,
          });
        }
      }
    } else if (cat.scope === 'PERSONAL') {
      if (cat.ownerMemberId && cat.ownerMemberId !== payerId) {
        pushEvent(cat.ownerMemberId, payerId, {
          id: tx.id,
          date: tx.date,
          description: tx.description || cat.name,
          categoryName: cat.name,
          kind: 'personal_for_other',
          signedAmount: tx.amount,
          note: `Personal expense paid by another member`,
        });
      }
    }
  }

  // 2. Debt settlements (payerId pays receiverId, reducing what payerId owes receiverId by -amount)
  for (const stl of snapshot.debtSettlements) {
    if (stl.amount <= 0) continue;
    pushEvent(stl.payerId, stl.receiverId, {
      id: stl.id,
      date: stl.date,
      description: stl.note || 'Debt settlement',
      categoryName: 'Settlement',
      kind: 'settlement',
      signedAmount: -stl.amount,
    });
  }

  // 3. Pairwise netting for every (debtor, creditor) pair
  const cells = new Map<string, DebtCell>();
  const totalOwedByMember = new Map<string, number>();
  const totalOwedToMember = new Map<string, number>();
  for (const m of activeMembers) {
    totalOwedByMember.set(m.id, 0);
    totalOwedToMember.set(m.id, 0);
  }

  for (const debtor of activeMembers) {
    for (const creditor of activeMembers) {
      const key = `${debtor.id}::${creditor.id}`;
      if (debtor.id === creditor.id) {
        cells.set(key, {
          debtorId: debtor.id,
          creditorId: creditor.id,
          isSelf: true,
          amountOwed: 0,
          netRaw: 0,
          breakdown: [],
        });
        continue;
      }

      const forward = directionalEvents.get(`${debtor.id}::${creditor.id}`) || [];
      const reverse = directionalEvents.get(`${creditor.id}::${debtor.id}`) || [];

      const sumForward = forward.reduce((s, e) => s + e.signedAmount, 0);
      const sumReverse = reverse.reduce((s, e) => s + e.signedAmount, 0);
      const netRaw = sumForward - sumReverse;
      const amountOwed = netRaw > 0.005 ? netRaw : 0;

      const combinedBreakdown: DebtBreakdownItem[] = [
        ...forward,
        ...reverse.map((rev) => ({
          ...rev,
          signedAmount: -rev.signedAmount,
          note: rev.note ? `${rev.note} (reverse offset)` : 'Reverse offset',
        })),
      ].sort((a, b) => b.date.localeCompare(a.date));

      cells.set(key, {
        debtorId: debtor.id,
        creditorId: creditor.id,
        isSelf: false,
        amountOwed,
        netRaw,
        breakdown: combinedBreakdown,
      });

      if (amountOwed > 0) {
        totalOwedByMember.set(debtor.id, (totalOwedByMember.get(debtor.id) || 0) + amountOwed);
        totalOwedToMember.set(creditor.id, (totalOwedToMember.get(creditor.id) || 0) + amountOwed);
      }
    }
  }

  return {
    members: activeMembers,
    cells,
    totalOwedByMember,
    totalOwedToMember,
  };
}
