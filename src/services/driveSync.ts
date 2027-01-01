import {
  AuditAction,
  AuditEntityType,
  AuditLogEntry,
  CURRENT_SCHEMA_VERSION,
  CategoryScope,
  DRIVE_WORKSPACE_FILENAME,
  DebtSettlement,
  ExpectedSalaryRecord,
  ExpenseCategory,
  FieldDiff,
  HouseholdMember,
  INVITE_STATUS_ACTIVE,
  INVITE_STATUS_PENDING,
  InvestmentContribution,
  InvestmentPlan,
  LoadedWorkspaceResult,
  MemberRole,
  MonthlyBudget,
  MonthlyJointContribution,
  MonthlySalaryCredit,
  PAYMENT_METHODS,
  PaymentMethod,
  SalaryTaxMode,
  TRANSACTION_STATUSES,
  ThemeMode,
  Transaction,
  TransactionStatus,
  WorkspaceSettings,
  WorkspaceSnapshot,
  nowUtcIso,
} from '../types/kinledger';
import { generateId } from '../utils/crypto';

export const DRIVE_FILE_ID_KEY = 'kinledger_drive_file_id';
export const LAST_SYNCED_KEY = 'kinledger_last_synced';
const WORKSPACE_READ_CACHE_KEY = 'kinledger_workspace_read_cache';
const LEGACY_CACHED_LEDGER_KEY = 'kinledger_cached_ledger';

const FILE_ID_PATTERN = /^[a-zA-Z0-9_-]{10,120}$/;

interface WorkspaceReadCachePayload {
  fileId: string;
  cachedAt: string;
  snapshot: WorkspaceSnapshot;
}

/**
 * Saves the last-synced workspace snapshot strictly as a local read cache so returning
 * users see the dashboard immediately when reopening the PWA or when the Drive token expires.
 * Writes NEVER use this cache as a base — pushWorkspaceWithMerge always pulls fresh from Drive first.
 */
export function saveWorkspaceReadCache(fileId: string, snapshot: WorkspaceSnapshot): void {
  if (typeof window === 'undefined' || !fileId) return;
  try {
    const payload: WorkspaceReadCachePayload = {
      fileId: fileId.trim(),
      cachedAt: nowUtcIso(),
      snapshot,
    };
    localStorage.setItem(WORKSPACE_READ_CACHE_KEY, JSON.stringify(payload));
  } catch {
    // Ignore storage quota/access errors
  }
}

export function loadWorkspaceReadCache(fileId: string | null): LoadedWorkspaceResult | null {
  if (typeof window === 'undefined' || !fileId) return null;
  try {
    const raw = localStorage.getItem(WORKSPACE_READ_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<WorkspaceReadCachePayload>;
    if (!parsed || parsed.fileId !== fileId.trim() || !parsed.snapshot) {
      return null;
    }
    return parseWorkspaceSnapshot(parsed.snapshot);
  } catch {
    return null;
  }
}

export function clearWorkspaceReadCache(): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.removeItem(WORKSPACE_READ_CACHE_KEY);
    localStorage.removeItem(LEGACY_CACHED_LEDGER_KEY);
  } catch {
    // Ignore storage access errors
  }
}

export function isValidDriveFileId(value: string): boolean {
  return FILE_ID_PATTERN.test(value.trim());
}

/**
 * Extracts a Google Drive fileId from a raw ID, a Google Drive sharing URL,
 * or a KinLedger companion URL containing ?fileId=... or #fileId=...
 */
export function parseDriveFileId(input: string): string | null {
  const trimmed = input.trim();
  if (!trimmed) return null;

  if (isValidDriveFileId(trimmed)) {
    return trimmed;
  }

  // Match /file/d/{id} or /d/{id}
  const pathMatch = trimmed.match(/\/d\/([a-zA-Z0-9_-]{10,120})/);
  if (pathMatch?.[1] && isValidDriveFileId(pathMatch[1])) {
    return pathMatch[1];
  }

  // Match ?id=... or ?fileId=... or #fileId=...
  const paramMatch = trimmed.match(/[?#&](?:fileId|id)=([a-zA-Z0-9_-]{10,120})/);
  if (paramMatch?.[1] && isValidDriveFileId(paramMatch[1])) {
    return paramMatch[1];
  }

  return null;
}

/**
 * Checks window.location.hash (#fileId=...) and window.location.search (?fileId=...) on launch.
 * If present and valid, persists immediately to localStorage under `kinledger_drive_file_id`,
 * cleans the URL with window.history.replaceState, and returns the resolved fileId.
 */
export function bootstrapDriveFileIdFromUrl(): string | null {
  if (typeof window === 'undefined') return null;

  let extracted: string | null = null;

  // 1. Check URL hash (e.g. #fileId=1AbC... or #?fileId=1AbC...)
  const rawHash = window.location.hash.replace(/^#/, '').replace(/^\?/, '');
  if (rawHash) {
    const hashParams = new URLSearchParams(rawHash);
    const hashFileId = hashParams.get('fileId') || hashParams.get('fileid');
    if (hashFileId && isValidDriveFileId(hashFileId)) {
      extracted = hashFileId.trim();
    }
  }

  // 2. Check query string (?fileId=1AbC...)
  if (!extracted && window.location.search) {
    const searchParams = new URLSearchParams(window.location.search);
    const queryFileId = searchParams.get('fileId') || searchParams.get('fileid');
    if (queryFileId && isValidDriveFileId(queryFileId)) {
      extracted = queryFileId.trim();
    }
  }

  if (extracted) {
    localStorage.setItem(DRIVE_FILE_ID_KEY, extracted);
    const cleanUrl = window.location.pathname;
    window.history.replaceState(null, '', cleanUrl);
    return extracted;
  }

  const stored = localStorage.getItem(DRIVE_FILE_ID_KEY);
  return stored && isValidDriveFileId(stored) ? stored : null;
}

export function saveLinkedFileId(fileId: string): void {
  localStorage.setItem(DRIVE_FILE_ID_KEY, fileId.trim());
}

export function clearLinkedFileId(): void {
  localStorage.removeItem(DRIVE_FILE_ID_KEY);
  localStorage.removeItem(LAST_SYNCED_KEY);
  clearWorkspaceReadCache();
}

export function recordLastSyncedAt(): string {
  const ts = nowUtcIso();
  try {
    localStorage.setItem(LAST_SYNCED_KEY, ts);
  } catch {
    // Ignore storage quota errors
  }
  return ts;
}

export function getLastSyncedAt(): string | null {
  return localStorage.getItem(LAST_SYNCED_KEY);
}

// ============================================================================
// Schema v6 Strict Parser & Loud Validator (Preserves All Unknown Fields)
// ============================================================================

function isPlainObject(val: unknown): val is Record<string, unknown> {
  return Boolean(val) && typeof val === 'object' && !Array.isArray(val);
}

function deepClone<T>(val: T): T {
  return JSON.parse(JSON.stringify(val));
}

function requireNumber(
  rec: Record<string, unknown>,
  field: string,
  context: string,
  warnings: string[],
  fallback = 0
): number {
  const raw = rec[field];
  if (typeof raw === 'number' && Number.isFinite(raw)) return raw;
  warnings.push(`${context}: missing or invalid numeric field "${field}"`);
  return fallback;
}

function parseWorkspaceSettings(
  raw: unknown,
  warnings: string[]
): WorkspaceSettings {
  if (!isPlainObject(raw)) {
    warnings.push('Missing or invalid top-level object "settings"');
    return {
      currencyCode: 'USD',
      currencySymbol: '$',
      nearLimitThresholdPercent: 85,
      showJointExpenses: true,
      showPersonalExpenses: true,
      themeMode: 'SYSTEM',
      lastModifiedAt: '',
    };
  }
  const currencyCode =
    typeof raw.currencyCode === 'string' && raw.currencyCode.trim()
      ? raw.currencyCode.trim()
      : (warnings.push('settings: missing field "currencyCode"'), 'USD');
  const currencySymbol =
    typeof raw.currencySymbol === 'string' && raw.currencySymbol.trim()
      ? raw.currencySymbol
      : (warnings.push('settings: missing field "currencySymbol"'), '$');
  const threshold =
    typeof raw.nearLimitThresholdPercent === 'number' && Number.isFinite(raw.nearLimitThresholdPercent)
      ? Math.min(95, Math.max(60, Math.round(raw.nearLimitThresholdPercent)))
      : 85;
  const rawTheme = typeof raw.themeMode === 'string' ? raw.themeMode.toUpperCase() : 'SYSTEM';
  const themeMode: ThemeMode =
    rawTheme === 'LIGHT' || rawTheme === 'DARK' || rawTheme === 'SYSTEM' ? rawTheme : 'SYSTEM';

  return {
    ...raw,
    currencyCode,
    currencySymbol,
    nearLimitThresholdPercent: threshold,
    showJointExpenses: typeof raw.showJointExpenses === 'boolean' ? raw.showJointExpenses : true,
    showPersonalExpenses: typeof raw.showPersonalExpenses === 'boolean' ? raw.showPersonalExpenses : true,
    themeMode,
    lastModifiedAt: typeof raw.lastModifiedAt === 'string' ? raw.lastModifiedAt : '',
  };
}

/**
 * Parses a kinledger_workspace.json payload into exact Schema v6 WorkspaceSnapshot.
 * - Reports loud warnings for any missing/invalid required fields (never silent fallbacks).
 * - Preserves every unrecognized top-level and nested Android field verbatim.
 * - Zero hardcoded default categories, mock budgets, or sample salaries.
 */
export function parseWorkspaceSnapshot(raw: unknown): LoadedWorkspaceResult {
  const warnings: string[] = [];
  if (!isPlainObject(raw)) {
    throw new DriveApiError(
      'HTTP 422: Google Drive file root is not a JSON object. Expected kinledger_workspace.json (Schema v6).',
      422
    );
  }

  const obj = deepClone(raw);

  if (typeof obj.schemaVersion !== 'number') {
    warnings.push('Missing or non-numeric top-level field "schemaVersion" (expected 6)');
  } else if (obj.schemaVersion < CURRENT_SCHEMA_VERSION) {
    warnings.push(
      `Workspace file reports schemaVersion ${obj.schemaVersion} (expected Schema v${CURRENT_SCHEMA_VERSION})`
    );
  }

  const settings = parseWorkspaceSettings(obj.settings, warnings);

  const readArrayField = (fieldName: string): Record<string, unknown>[] => {
    const val = obj[fieldName];
    if (val === undefined) {
      warnings.push(`Missing top-level array "${fieldName}" in workspace JSON`);
      return [];
    }
    if (!Array.isArray(val)) {
      warnings.push(`Top-level field "${fieldName}" is not an array`);
      return [];
    }
    const items: Record<string, unknown>[] = [];
    val.forEach((item, idx) => {
      if (!isPlainObject(item)) {
        warnings.push(`${fieldName}[${idx}] is not a JSON object`);
      } else {
        items.push(item);
      }
    });
    return items;
  };

  // 1. members
  const resolveMemberRole = (
    rec: Record<string, unknown>,
    grossMonthlyIncome: number,
    netTakeHomePay: number
  ): MemberRole => {
    const rawRole = typeof rec.role === 'string' ? rec.role.trim().toUpperCase() : '';
    if (rawRole) {
      if (
        rawRole === 'DEPENDENT' ||
        rawRole === 'NON_EARNER' ||
        rawRole === 'NONEARNER' ||
        rawRole === 'NON-EARNER'
      ) {
        return 'DEPENDENT';
      }
      if (rawRole === 'EARNER' || rawRole === 'PRIMARY' || rawRole === 'INCOME_EARNER') {
        return 'EARNER';
      }
    }

    if (typeof rec.isEarner === 'boolean') {
      return rec.isEarner ? 'EARNER' : 'DEPENDENT';
    }
    if (typeof rec.isDependent === 'boolean') {
      return rec.isDependent ? 'DEPENDENT' : 'EARNER';
    }

    const rawType = typeof rec.memberType === 'string' ? rec.memberType.trim().toUpperCase() : '';
    if (rawType === 'DEPENDENT') return 'DEPENDENT';
    if (rawType === 'EARNER') return 'EARNER';

    const altSalary =
      (typeof rec.salary === 'number' && Number.isFinite(rec.salary) ? rec.salary : 0) ||
      (typeof rec.monthlyNetSalary === 'number' && Number.isFinite(rec.monthlyNetSalary)
        ? rec.monthlyNetSalary
        : 0);

    if (grossMonthlyIncome > 0 || netTakeHomePay > 0 || altSalary > 0) {
      return 'EARNER';
    }

    return 'EARNER';
  };

  const members: HouseholdMember[] = readArrayField('members').map((rec, idx) => {
    const ctx = `members[${idx}]`;
    const id =
      typeof rec.id === 'string' && rec.id.trim()
        ? rec.id.trim()
        : (warnings.push(`${ctx}: missing "id"`), `member_missing_${idx}`);
    const name =
      typeof rec.name === 'string' && rec.name.trim()
        ? rec.name.trim()
        : (warnings.push(`${ctx} (${id}): missing "name"`), id);
    const email = typeof rec.email === 'string' ? rec.email.trim().toLowerCase() : '';
    const grossMonthlyIncome = requireNumber(rec, 'grossMonthlyIncome', `${ctx} (${name})`, warnings, 0);
    const netTakeHomePay = requireNumber(rec, 'netTakeHomePay', `${ctx} (${name})`, warnings, 0);
    const role = resolveMemberRole(rec, grossMonthlyIncome, netTakeHomePay);
    const rawTaxMode = typeof rec.salaryTaxMode === 'string' ? rec.salaryTaxMode.trim().toUpperCase() : 'POST_TAX';
    const salaryTaxMode: SalaryTaxMode = rawTaxMode === 'PRE_TAX' ? 'PRE_TAX' : 'POST_TAX';
    const rawStatus = typeof rec.inviteStatus === 'string' ? rec.inviteStatus.trim().toUpperCase() : INVITE_STATUS_ACTIVE;
    const inviteStatus = rawStatus === INVITE_STATUS_PENDING ? INVITE_STATUS_PENDING : INVITE_STATUS_ACTIVE;

    return {
      ...rec,
      id,
      name,
      email,
      isAdmin: rec.isAdmin === true,
      passwordHash: typeof rec.passwordHash === 'string' && rec.passwordHash.trim() ? rec.passwordHash : null,
      inviteStatus,
      role,
      grossMonthlyIncome,
      netTakeHomePay,
      salaryTaxMode,
      estimatedTaxRatePercent:
        typeof rec.estimatedTaxRatePercent === 'number' && Number.isFinite(rec.estimatedTaxRatePercent)
          ? Math.min(100, Math.max(0, rec.estimatedTaxRatePercent))
          : 0,
      financialProfile: typeof rec.financialProfile === 'string' ? rec.financialProfile : '',
      avatarColorHex: typeof rec.avatarColorHex === 'string' && rec.avatarColorHex.trim() ? rec.avatarColorHex : '#4F46E5',
      isActive: typeof rec.isActive === 'boolean' ? rec.isActive : true,
      lastModifiedAt: typeof rec.lastModifiedAt === 'string' ? rec.lastModifiedAt : '',
    };
  });

  // 2. categories
  const categories: ExpenseCategory[] = readArrayField('categories').map((rec, idx) => {
    const ctx = `categories[${idx}]`;
    const id =
      typeof rec.id === 'string' && rec.id.trim()
        ? rec.id.trim()
        : (warnings.push(`${ctx}: missing "id"`), `cat_missing_${idx}`);
    const name =
      typeof rec.name === 'string' && rec.name.trim()
        ? rec.name.trim()
        : (warnings.push(`${ctx} (${id}): missing "name"`), id);
    const rawScope = typeof rec.scope === 'string' ? rec.scope.toUpperCase() : '';
    const scope: CategoryScope =
      rawScope === 'PERSONAL'
        ? 'PERSONAL'
        : rawScope === 'JOINT'
        ? 'JOINT'
        : (warnings.push(`${ctx} (${name}): missing or invalid "scope" (expected JOINT or PERSONAL)`), 'JOINT');

    return {
      ...rec,
      id,
      name,
      scope,
      ownerMemberId: typeof rec.ownerMemberId === 'string' && rec.ownerMemberId.trim() ? rec.ownerMemberId.trim() : null,
      iconKey: typeof rec.iconKey === 'string' && rec.iconKey.trim() ? rec.iconKey.trim() : 'category',
      isArchived: rec.isArchived === true,
      lastModifiedAt: typeof rec.lastModifiedAt === 'string' ? rec.lastModifiedAt : '',
    };
  });

  // 3. budgets
  const budgets: MonthlyBudget[] = readArrayField('budgets').map((rec, idx) => {
    const ctx = `budgets[${idx}]`;
    const monthKey =
      typeof rec.monthKey === 'string' && /^\d{4}-\d{2}$/.test(rec.monthKey)
        ? rec.monthKey
        : (warnings.push(`${ctx}: missing or invalid "monthKey" (expected yyyy-MM)`), '');
    const categoryId =
      typeof rec.categoryId === 'string' && rec.categoryId.trim()
        ? rec.categoryId.trim()
        : (warnings.push(`${ctx}: missing "categoryId"`), '');
    const id =
      typeof rec.id === 'string' && rec.id.trim()
        ? rec.id.trim()
        : monthKey && categoryId
        ? `${monthKey}::${categoryId}`
        : `bud_missing_${idx}`;

    return {
      ...rec,
      id,
      monthKey,
      categoryId,
      allocatedAmount: requireNumber(rec, 'allocatedAmount', `${ctx} (${id})`, warnings, 0),
      lastModifiedBy: typeof rec.lastModifiedBy === 'string' ? rec.lastModifiedBy : '',
      lastModifiedByName: typeof rec.lastModifiedByName === 'string' ? rec.lastModifiedByName : '',
      lastModifiedAt: typeof rec.lastModifiedAt === 'string' ? rec.lastModifiedAt : '',
    };
  });

  // 4. expectedSalaries
  const expectedSalaries: ExpectedSalaryRecord[] = readArrayField('expectedSalaries').map((rec, idx) => {
    const ctx = `expectedSalaries[${idx}]`;
    const memberId =
      typeof rec.memberId === 'string' && rec.memberId.trim()
        ? rec.memberId.trim()
        : (warnings.push(`${ctx}: missing "memberId"`), '');
    const effectiveFromMonth =
      typeof rec.effectiveFromMonth === 'string' && /^\d{4}-\d{2}$/.test(rec.effectiveFromMonth)
        ? rec.effectiveFromMonth
        : (warnings.push(`${ctx}: missing or invalid "effectiveFromMonth"`), '');
    const id =
      typeof rec.id === 'string' && rec.id.trim()
        ? rec.id.trim()
        : `${effectiveFromMonth}::${memberId}`;
    const rawTaxMode = typeof rec.salaryTaxMode === 'string' ? rec.salaryTaxMode.toUpperCase() : 'POST_TAX';
    const salaryTaxMode: SalaryTaxMode = rawTaxMode === 'PRE_TAX' ? 'PRE_TAX' : 'POST_TAX';

    return {
      ...rec,
      id,
      memberId,
      effectiveFromMonth,
      expectedMonthlySalary: requireNumber(rec, 'expectedMonthlySalary', `${ctx} (${id})`, warnings, 0),
      salaryTaxMode,
      estimatedTaxRatePercent:
        typeof rec.estimatedTaxRatePercent === 'number' && Number.isFinite(rec.estimatedTaxRatePercent)
          ? Math.min(100, Math.max(0, rec.estimatedTaxRatePercent))
          : 0,
      note: typeof rec.note === 'string' ? rec.note : '',
      lastModifiedBy: typeof rec.lastModifiedBy === 'string' ? rec.lastModifiedBy : '',
      lastModifiedByName: typeof rec.lastModifiedByName === 'string' ? rec.lastModifiedByName : '',
      lastModifiedAt: typeof rec.lastModifiedAt === 'string' ? rec.lastModifiedAt : '',
    };
  });

  // 5. salaryCredits
  const salaryCredits: MonthlySalaryCredit[] = readArrayField('salaryCredits').map((rec, idx) => {
    const ctx = `salaryCredits[${idx}]`;
    const monthKey =
      typeof rec.monthKey === 'string' && /^\d{4}-\d{2}$/.test(rec.monthKey)
        ? rec.monthKey
        : (warnings.push(`${ctx}: missing or invalid "monthKey"`), '');
    const memberId =
      typeof rec.memberId === 'string' && rec.memberId.trim()
        ? rec.memberId.trim()
        : (warnings.push(`${ctx}: missing "memberId"`), '');
    const id =
      typeof rec.id === 'string' && rec.id.trim() ? rec.id.trim() : `${monthKey}::${memberId}`;

    return {
      ...rec,
      id,
      monthKey,
      memberId,
      creditedAmount: requireNumber(rec, 'creditedAmount', `${ctx} (${id})`, warnings, 0),
      note: typeof rec.note === 'string' ? rec.note : '',
      lastModifiedBy: typeof rec.lastModifiedBy === 'string' ? rec.lastModifiedBy : '',
      lastModifiedByName: typeof rec.lastModifiedByName === 'string' ? rec.lastModifiedByName : '',
      lastModifiedAt: typeof rec.lastModifiedAt === 'string' ? rec.lastModifiedAt : '',
    };
  });

  // 6. jointContributions
  const jointContributions: MonthlyJointContribution[] = readArrayField('jointContributions').map(
    (rec, idx) => {
      const ctx = `jointContributions[${idx}]`;
      const monthKey =
        typeof rec.monthKey === 'string' && /^\d{4}-\d{2}$/.test(rec.monthKey)
          ? rec.monthKey
          : (warnings.push(`${ctx}: missing or invalid "monthKey"`), '');
      const memberId =
        typeof rec.memberId === 'string' && rec.memberId.trim()
          ? rec.memberId.trim()
          : (warnings.push(`${ctx}: missing "memberId"`), '');
      const id =
        typeof rec.id === 'string' && rec.id.trim() ? rec.id.trim() : `${monthKey}::${memberId}`;

      return {
        ...rec,
        id,
        monthKey,
        memberId,
        contributedAmount: requireNumber(rec, 'contributedAmount', `${ctx} (${id})`, warnings, 0),
        note: typeof rec.note === 'string' ? rec.note : '',
        lastModifiedBy: typeof rec.lastModifiedBy === 'string' ? rec.lastModifiedBy : '',
        lastModifiedByName: typeof rec.lastModifiedByName === 'string' ? rec.lastModifiedByName : '',
        lastModifiedAt: typeof rec.lastModifiedAt === 'string' ? rec.lastModifiedAt : '',
      };
    }
  );

  // 7. transactions
  const transactions: Transaction[] = readArrayField('transactions').map((rec, idx) => {
    const ctx = `transactions[${idx}]`;
    const id =
      typeof rec.id === 'string' && rec.id.trim()
        ? rec.id.trim()
        : (warnings.push(`${ctx}: missing "id"`), `tx_missing_${idx}`);
    const date =
      typeof rec.date === 'string' && /^\d{4}-\d{2}-\d{2}/.test(rec.date)
        ? rec.date.slice(0, 10)
        : (warnings.push(`${ctx} (${id}): missing or invalid "date"`), '');
    const monthKey =
      typeof rec.monthKey === 'string' && /^\d{4}-\d{2}$/.test(rec.monthKey)
        ? rec.monthKey
        : date
        ? date.slice(0, 7)
        : (warnings.push(`${ctx} (${id}): missing "monthKey"`), '');
    const categoryId =
      typeof rec.categoryId === 'string' && rec.categoryId.trim()
        ? rec.categoryId.trim()
        : (warnings.push(`${ctx} (${id}): missing "categoryId"`), '');
    const paymentSourceId =
      typeof rec.paymentSourceId === 'string' && rec.paymentSourceId.trim()
        ? rec.paymentSourceId.trim()
        : (warnings.push(`${ctx} (${id}): missing "paymentSourceId"`), '');
    const rawMethod = typeof rec.paymentMethod === 'string' ? rec.paymentMethod.toUpperCase() : 'DEBIT_CARD';
    const paymentMethod: PaymentMethod = (PAYMENT_METHODS as readonly string[]).includes(rawMethod)
      ? (rawMethod as PaymentMethod)
      : 'DEBIT_CARD';
    const rawStatus = typeof rec.status === 'string' ? rec.status.toUpperCase() : 'PAID';
    const status: TransactionStatus = (TRANSACTION_STATUSES as readonly string[]).includes(rawStatus)
      ? (rawStatus as TransactionStatus)
      : 'PAID';

    return {
      ...rec,
      id,
      date,
      monthKey,
      description: typeof rec.description === 'string' ? rec.description : '',
      categoryId,
      paymentSourceId,
      amount: requireNumber(rec, 'amount', `${ctx} (${id})`, warnings, 0),
      paymentMethod,
      status,
      remark: typeof rec.remark === 'string' ? rec.remark : '',
      createdBy: typeof rec.createdBy === 'string' ? rec.createdBy : '',
      createdByName: typeof rec.createdByName === 'string' ? rec.createdByName : '',
      createdAt: typeof rec.createdAt === 'string' ? rec.createdAt : '',
      lastModifiedBy: typeof rec.lastModifiedBy === 'string' ? rec.lastModifiedBy : '',
      lastModifiedByName: typeof rec.lastModifiedByName === 'string' ? rec.lastModifiedByName : '',
      lastModifiedAt: typeof rec.lastModifiedAt === 'string' ? rec.lastModifiedAt : '',
      isDeleted: rec.isDeleted === true,
    };
  });

  // 8. investments
  const investments: InvestmentPlan[] = readArrayField('investments').map((rec, idx) => {
    const ctx = `investments[${idx}]`;
    const id =
      typeof rec.id === 'string' && rec.id.trim()
        ? rec.id.trim()
        : (warnings.push(`${ctx}: missing "id"`), `inv_missing_${idx}`);

    return {
      ...rec,
      id,
      memberId: typeof rec.memberId === 'string' ? rec.memberId : (warnings.push(`${ctx} (${id}): missing "memberId"`), ''),
      name: typeof rec.name === 'string' ? rec.name : '',
      category: typeof rec.category === 'string' ? rec.category : '',
      monthlyTarget: requireNumber(rec, 'monthlyTarget', `${ctx} (${id})`, warnings, 0),
      isArchived: rec.isArchived === true,
      lastModifiedAt: typeof rec.lastModifiedAt === 'string' ? rec.lastModifiedAt : '',
    };
  });

  // 9. investmentContributions
  const investmentContributions: InvestmentContribution[] = readArrayField(
    'investmentContributions'
  ).map((rec, idx) => {
    const ctx = `investmentContributions[${idx}]`;
    const id =
      typeof rec.id === 'string' && rec.id.trim()
        ? rec.id.trim()
        : (warnings.push(`${ctx}: missing "id"`), `invc_missing_${idx}`);
    const date = typeof rec.date === 'string' ? rec.date.slice(0, 10) : '';
    const monthKey =
      typeof rec.monthKey === 'string' && /^\d{4}-\d{2}$/.test(rec.monthKey)
        ? rec.monthKey
        : date.slice(0, 7);

    return {
      ...rec,
      id,
      investmentId: typeof rec.investmentId === 'string' ? rec.investmentId : '',
      memberId: typeof rec.memberId === 'string' ? rec.memberId : '',
      date,
      monthKey,
      amount: requireNumber(rec, 'amount', `${ctx} (${id})`, warnings, 0),
      note: typeof rec.note === 'string' ? rec.note : '',
      createdBy: typeof rec.createdBy === 'string' ? rec.createdBy : '',
      createdByName: typeof rec.createdByName === 'string' ? rec.createdByName : '',
      createdAt: typeof rec.createdAt === 'string' ? rec.createdAt : '',
      lastModifiedAt: typeof rec.lastModifiedAt === 'string' ? rec.lastModifiedAt : '',
    };
  });

  // 10. debtSettlements
  const debtSettlements: DebtSettlement[] = readArrayField('debtSettlements').map((rec, idx) => {
    const ctx = `debtSettlements[${idx}]`;
    const id =
      typeof rec.id === 'string' && rec.id.trim()
        ? rec.id.trim()
        : (warnings.push(`${ctx}: missing "id"`), `stl_missing_${idx}`);

    return {
      ...rec,
      id,
      payerId: typeof rec.payerId === 'string' ? rec.payerId : (warnings.push(`${ctx} (${id}): missing "payerId"`), ''),
      receiverId:
        typeof rec.receiverId === 'string' ? rec.receiverId : (warnings.push(`${ctx} (${id}): missing "receiverId"`), ''),
      amount: requireNumber(rec, 'amount', `${ctx} (${id})`, warnings, 0),
      date: typeof rec.date === 'string' ? rec.date.slice(0, 10) : '',
      note: typeof rec.note === 'string' ? rec.note : '',
      createdBy: typeof rec.createdBy === 'string' ? rec.createdBy : '',
      createdByName: typeof rec.createdByName === 'string' ? rec.createdByName : '',
      createdAt: typeof rec.createdAt === 'string' ? rec.createdAt : '',
      lastModifiedAt: typeof rec.lastModifiedAt === 'string' ? rec.lastModifiedAt : '',
    };
  });

  // 11. auditLogs
  const auditLogs: AuditLogEntry[] = readArrayField('auditLogs').map((rec, idx) => {
    const id = typeof rec.id === 'string' && rec.id.trim() ? rec.id.trim() : `aud_missing_${idx}`;
    const changes: FieldDiff[] = Array.isArray(rec.changes)
      ? rec.changes
          .filter(isPlainObject)
          .map((ch) => ({
            field: String(ch.field ?? ''),
            oldValue: String(ch.oldValue ?? ''),
            newValue: String(ch.newValue ?? ''),
          }))
      : [];
    const entityType = (typeof rec.entityType === 'string' ? rec.entityType.toUpperCase() : 'TRANSACTION') as AuditEntityType;
    const action = (typeof rec.action === 'string' ? rec.action.toUpperCase() : 'UPDATE') as AuditAction;

    return {
      ...rec,
      id,
      timestamp: typeof rec.timestamp === 'string' ? rec.timestamp : '',
      actorId: typeof rec.actorId === 'string' ? rec.actorId : '',
      actorName: typeof rec.actorName === 'string' ? rec.actorName : '',
      entityType,
      entityId: typeof rec.entityId === 'string' ? rec.entityId : '',
      entitySummary: typeof rec.entitySummary === 'string' ? rec.entitySummary : '',
      action,
      changes,
      note: typeof rec.note === 'string' ? rec.note : '',
    };
  });

  // Cross-reference check: warn loudly if any active transaction references a missing categoryId
  const categoryIdSet = new Set(categories.map((c) => c.id));
  const missingCategoryIds = new Set<string>();
  for (const tx of transactions) {
    if (!tx.isDeleted && tx.categoryId && !categoryIdSet.has(tx.categoryId)) {
      missingCategoryIds.add(tx.categoryId);
    }
  }
  if (missingCategoryIds.size > 0) {
    warnings.push(
      `Transactions reference unrecognized categoryId(s): ${Array.from(missingCategoryIds).join(', ')}`
    );
  }

  const snapshot: WorkspaceSnapshot = {
    ...obj,
    schemaVersion:
      typeof obj.schemaVersion === 'number' && Number.isFinite(obj.schemaVersion)
        ? obj.schemaVersion
        : CURRENT_SCHEMA_VERSION,
    exportedAt: typeof obj.exportedAt === 'string' ? obj.exportedAt : '',
    settings,
    members,
    categories,
    budgets,
    expectedSalaries,
    salaryCredits,
    jointContributions,
    transactions,
    investments,
    investmentContributions,
    debtSettlements,
    auditLogs,
  };

  return { snapshot, warnings };
}

// ============================================================================
// Deterministic WorkspaceMerger.merge(local, remote) — Exact Android Algorithm
// ============================================================================

function mergeByIdLww<T extends { id: string; lastModifiedAt: string }>(
  localList: T[],
  remoteList: T[]
): T[] {
  const byId = new Map<string, T>();

  // Seed with remote first so remote order is preserved for existing Android items
  for (const r of remoteList) {
    byId.set(r.id, deepClone(r));
  }

  for (const l of localList) {
    const r = byId.get(l.id);
    if (!r) {
      byId.set(l.id, deepClone(l));
    } else {
      const localTs = l.lastModifiedAt || '';
      const remoteTs = r.lastModifiedAt || '';
      // On tie (>=), local wins — while preserving any unrecognized Android fields from remote
      if (localTs >= remoteTs) {
        byId.set(l.id, { ...deepClone(r), ...deepClone(l) });
      }
    }
  }

  return Array.from(byId.values());
}

function mergeAuditLogs(localLogs: AuditLogEntry[], remoteLogs: AuditLogEntry[]): AuditLogEntry[] {
  const byId = new Map<string, AuditLogEntry>();
  for (const r of remoteLogs) {
    byId.set(r.id, deepClone(r));
  }
  for (const l of localLogs) {
    if (!byId.has(l.id)) {
      byId.set(l.id, deepClone(l));
    }
  }
  return Array.from(byId.values()).sort((a, b) => (b.timestamp || '').localeCompare(a.timestamp || ''));
}

/**
 * Exact mirror of Android WorkspaceMerger.merge(local, remote).
 * Preserves ALL unrecognized top-level and nested Android fields on every save.
 */
export function mergeWorkspaces(
  local: WorkspaceSnapshot,
  remote: WorkspaceSnapshot
): WorkspaceSnapshot {
  const localSettingsTs = local.settings.lastModifiedAt || '';
  const remoteSettingsTs = remote.settings.lastModifiedAt || '';
  const mergedSettings: WorkspaceSettings =
    localSettingsTs >= remoteSettingsTs
      ? { ...deepClone(remote.settings), ...deepClone(local.settings) }
      : deepClone(remote.settings);

  return {
    // Preserve all unrecognized top-level Android fields from remote first, then local
    ...deepClone(remote),
    ...deepClone(local),
    schemaVersion: Math.max(
      CURRENT_SCHEMA_VERSION,
      local.schemaVersion || 0,
      remote.schemaVersion || 0
    ),
    exportedAt: nowUtcIso(),
    settings: mergedSettings,
    members: mergeByIdLww(local.members, remote.members),
    categories: mergeByIdLww(local.categories, remote.categories),
    budgets: mergeByIdLww(local.budgets, remote.budgets),
    expectedSalaries: mergeByIdLww(local.expectedSalaries, remote.expectedSalaries),
    salaryCredits: mergeByIdLww(local.salaryCredits, remote.salaryCredits),
    jointContributions: mergeByIdLww(local.jointContributions, remote.jointContributions),
    transactions: mergeByIdLww(local.transactions, remote.transactions),
    investments: mergeByIdLww(local.investments, remote.investments),
    investmentContributions: mergeByIdLww(
      local.investmentContributions,
      remote.investmentContributions
    ),
    debtSettlements: mergeByIdLww(local.debtSettlements, remote.debtSettlements),
    auditLogs: mergeAuditLogs(local.auditLogs, remote.auditLogs),
  };
}

// ============================================================================
// Async Sync Lock Queue (Serializes All Drive Read-Merge-Write Operations)
// ============================================================================

let syncLockTail: Promise<unknown> = Promise.resolve();

function withSyncLock<T>(task: () => Promise<T>): Promise<T> {
  const next = syncLockTail.then(task, task);
  syncLockTail = next.catch(() => {
    // Prevent unhandled rejection from stalling subsequent queued operations
  });
  return next;
}

// ============================================================================
// Google Drive API Error Handling & Direct No-Cache REST Operations
// ============================================================================

export class DriveApiError extends Error {
  status: number;
  apiReason?: string;
  rawMessage?: string;

  constructor(message: string, status: number, apiReason?: string, rawMessage?: string) {
    super(message);
    this.name = 'DriveApiError';
    this.status = status;
    this.apiReason = apiReason;
    this.rawMessage = rawMessage;
  }
}

async function buildDriveApiError(
  res: Response,
  operation: string,
  fileId?: string
): Promise<DriveApiError> {
  let rawText = '';
  try {
    rawText = await res.text();
  } catch {
    rawText = '';
  }

  let apiMessage = res.statusText || 'Request failed';
  let apiReason: string | undefined;

  if (rawText.trim()) {
    try {
      const parsed = JSON.parse(rawText) as {
        error?: {
          message?: string;
          status?: string;
          errors?: Array<{ reason?: string; message?: string }>;
        };
      };
      if (parsed?.error?.message) {
        apiMessage = parsed.error.message;
      }
      if (parsed?.error?.errors?.[0]?.reason) {
        apiReason = parsed.error.errors[0].reason;
      } else if (parsed?.error?.status) {
        apiReason = parsed.error.status;
      }
    } catch {
      apiMessage = rawText.trim().slice(0, 220);
    }
  }

  const reasonSuffix = apiReason ? ` [${apiReason}]` : '';
  let guidance = '';
  if (res.status === 401) {
    guidance = 'Token expired or invalid — sign in with Google again.';
  } else if (res.status === 403) {
    guidance =
      'Permission denied — ensure kinledger_workspace.json is shared with this Google account and Drive access was granted.';
  } else if (res.status === 404) {
    guidance =
      'File not found — verify the File ID and confirm this Google account has access to the shared workspace.';
  }

  const formattedMessage = `HTTP ${res.status}${reasonSuffix} during ${operation}: ${apiMessage}${
    guidance ? ` (${guidance})` : ''
  }`;

  console.error('[KinLedger Drive]', {
    operation,
    fileId,
    status: res.status,
    apiReason,
    apiMessage,
  });

  return new DriveApiError(formattedMessage, res.status, apiReason, apiMessage);
}

export interface DriveFileSummary {
  id: string;
  name: string;
  modifiedTime?: string;
}

export async function listAccessibleJsonFiles(accessToken: string): Promise<DriveFileSummary[]> {
  const params = new URLSearchParams({
    q: "(name = 'kinledger_workspace.json' or mimeType = 'application/json') and trashed = false",
    fields: 'files(id,name,modifiedTime)',
    orderBy: 'modifiedTime desc',
    pageSize: '25',
    supportsAllDrives: 'true',
    includeItemsFromAllDrives: 'true',
  });
  const res = await fetch(`https://www.googleapis.com/drive/v3/files?${params.toString()}`, {
    cache: 'no-store',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Cache-Control': 'no-cache, no-store, max-age=0',
    },
  });
  if (!res.ok) {
    throw await buildDriveApiError(res, 'list Drive workspace files');
  }
  const data = await res.json();
  const files: DriveFileSummary[] = Array.isArray(data.files) ? data.files : [];
  // Prioritize exact kinledger_workspace.json matches at the top
  return files.sort((a, b) => {
    const aExact = a.name === DRIVE_WORKSPACE_FILENAME ? 0 : 1;
    const bExact = b.name === DRIVE_WORKSPACE_FILENAME ? 0 : 1;
    return aExact - bExact;
  });
}

export async function fetchDriveFileMetadata(
  fileId: string,
  accessToken: string
): Promise<DriveFileSummary> {
  if (!isValidDriveFileId(fileId)) {
    throw new DriveApiError('HTTP 400: Invalid Google Drive File ID format.', 400);
  }
  const res = await fetch(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(
      fileId
    )}?fields=id,name,modifiedTime&supportsAllDrives=true`,
    {
      cache: 'no-store',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Cache-Control': 'no-cache, no-store, max-age=0',
      },
    }
  );
  if (!res.ok) {
    throw await buildDriveApiError(res, 'fetch metadata', fileId);
  }
  return res.json();
}

/**
 * Always downloads the latest kinledger_workspace.json directly from Google Drive
 * (cache: 'no-store', zero localStorage ledger override).
 */
export async function pullWorkspaceFromDrive(
  fileId: string,
  accessToken: string
): Promise<LoadedWorkspaceResult> {
  if (!isValidDriveFileId(fileId)) {
    throw new DriveApiError('HTTP 400: Invalid Google Drive File ID format.', 400);
  }
  const res = await fetch(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(
      fileId
    )}?alt=media&supportsAllDrives=true`,
    {
      cache: 'no-store',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Cache-Control': 'no-cache, no-store, max-age=0',
      },
    }
  );

  if (!res.ok) {
    throw await buildDriveApiError(res, 'read kinledger_workspace.json', fileId);
  }

  const text = await res.text();
  if (!text.trim()) {
    throw new DriveApiError(
      'HTTP 422: The linked Google Drive file is empty. Expected kinledger_workspace.json (Schema v6).',
      422
    );
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new DriveApiError(
      'HTTP 422: The linked Google Drive file returned invalid JSON. Confirm the File ID points to kinledger_workspace.json.',
      422
    );
  }

  const result = parseWorkspaceSnapshot(parsed);
  recordLastSyncedAt();
  saveWorkspaceReadCache(fileId, result.snapshot);
  return result;
}

/**
 * Pull-before-write conflict-safe sync serialized through an async lock:
 * 1. Downloads latest remote kinledger_workspace.json directly from Google Drive (no cache).
 * 2. Applies local mutation on top of fresh remote snapshot.
 * 3. Runs exact Android WorkspaceMerger.merge(local, remote) (preserving all unknown Android fields).
 * 4. Uploads via PATCH ?uploadType=media&fields=id,name,modifiedTime&supportsAllDrives=true.
 */
export async function pushWorkspaceWithMerge(
  fileId: string,
  accessToken: string,
  applyMutation: (latestRemote: WorkspaceSnapshot) => WorkspaceSnapshot
): Promise<LoadedWorkspaceResult> {
  return withSyncLock(async () => {
    const remoteLoaded = await pullWorkspaceFromDrive(fileId, accessToken);
    const localMutated = applyMutation(deepClone(remoteLoaded.snapshot));
    const merged = mergeWorkspaces(localMutated, remoteLoaded.snapshot);

    const uploadRes = await fetch(
      `https://www.googleapis.com/upload/drive/v3/files/${encodeURIComponent(
        fileId
      )}?uploadType=media&fields=id,name,modifiedTime&supportsAllDrives=true`,
      {
        method: 'PATCH',
        cache: 'no-store',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json; charset=UTF-8',
          'Cache-Control': 'no-cache, no-store, max-age=0',
        },
        body: JSON.stringify(merged, null, 2),
      }
    );

    if (!uploadRes.ok) {
      throw await buildDriveApiError(uploadRes, 'save changes to kinledger_workspace.json', fileId);
    }

    recordLastSyncedAt();
    const parsedMerged = parseWorkspaceSnapshot(merged);
    saveWorkspaceReadCache(fileId, parsedMerged.snapshot);
    return parsedMerged;
  });
}

/**
 * Grants Editor (writer) access on the shared Google Drive workspace file to an invited member's email.
 */
export async function grantDriveEditorAccess(
  fileId: string,
  accessToken: string,
  emailAddress: string
): Promise<void> {
  if (!isValidDriveFileId(fileId)) {
    throw new DriveApiError('HTTP 400: Invalid Google Drive File ID format.', 400);
  }
  const cleanEmail = emailAddress.trim().toLowerCase();
  if (!cleanEmail) {
    throw new DriveApiError('HTTP 400: Member email address is required to grant Google Drive editor access.', 400);
  }

  const res = await fetch(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(
      fileId
    )}/permissions?sendNotificationEmail=true&supportsAllDrives=true`,
    {
      method: 'POST',
      cache: 'no-store',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json; charset=UTF-8',
      },
      body: JSON.stringify({
        role: 'writer',
        type: 'user',
        emailAddress: cleanEmail,
      }),
    }
  );

  if (!res.ok) {
    throw await buildDriveApiError(res, `share Drive editor access with ${cleanEmail}`, fileId);
  }
}

const CURRENCY_SYMBOLS: Record<string, string> = {
  USD: '$',
  EUR: '€',
  GBP: '£',
  CAD: '$',
  AUD: '$',
  INR: '₹',
  JPY: '¥',
};

/**
 * Creates a brand-new empty Schema v6 `kinledger_workspace.json` file on Google Drive
 * with ONLY the founding Admin member and their personal category slot (zero hardcoded sample data).
 */
export async function createEmptyWorkspaceOnDrive(
  accessToken: string,
  creatorEmail: string,
  creatorName: string,
  currencyCode: string
): Promise<{ fileId: string; result: LoadedWorkspaceResult }> {
  const nowUtc = nowUtcIso();
  const cleanEmail = creatorEmail.trim().toLowerCase();
  const cleanName = creatorName.trim() || cleanEmail || 'Admin';
  const cleanCode = currencyCode.trim().toUpperCase() || 'USD';
  const currencySymbol = CURRENCY_SYMBOLS[cleanCode] || cleanCode;
  const foundingMemberId = 'member_1';

  const initialSnapshot: WorkspaceSnapshot = {
    schemaVersion: CURRENT_SCHEMA_VERSION,
    exportedAt: nowUtc,
    settings: {
      currencyCode: cleanCode,
      currencySymbol,
      nearLimitThresholdPercent: 85,
      showJointExpenses: true,
      showPersonalExpenses: true,
      themeMode: 'SYSTEM',
      lastModifiedAt: nowUtc,
    },
    members: [
      {
        id: foundingMemberId,
        name: cleanName,
        email: cleanEmail,
        isAdmin: true,
        passwordHash: null,
        inviteStatus: INVITE_STATUS_ACTIVE,
        role: 'EARNER',
        grossMonthlyIncome: 0,
        netTakeHomePay: 0,
        salaryTaxMode: 'POST_TAX',
        estimatedTaxRatePercent: 0,
        financialProfile: '',
        avatarColorHex: '#4F46E5',
        isActive: true,
        lastModifiedAt: nowUtc,
      },
    ],
    categories: [
      {
        id: `cat_personal_${foundingMemberId}`,
        name: `${cleanName} Personal`,
        scope: 'PERSONAL',
        ownerMemberId: foundingMemberId,
        iconKey: 'person',
        isArchived: false,
        lastModifiedAt: nowUtc,
      },
    ],
    budgets: [],
    expectedSalaries: [],
    salaryCredits: [],
    jointContributions: [],
    transactions: [],
    investments: [],
    investmentContributions: [],
    debtSettlements: [],
    auditLogs: [
      {
        id: generateId('aud'),
        timestamp: nowUtc,
        actorId: foundingMemberId,
        actorName: cleanName,
        entityType: 'SETTINGS',
        entityId: 'workspace',
        entitySummary: `Initialized ${DRIVE_WORKSPACE_FILENAME} (Schema v${CURRENT_SCHEMA_VERSION})`,
        action: 'CREATE',
        changes: [
          { field: 'currencyCode', oldValue: '', newValue: cleanCode },
          { field: 'schemaVersion', oldValue: '', newValue: String(CURRENT_SCHEMA_VERSION) },
        ],
        note: '',
      },
    ],
  };

  const boundary = `kinledger_${Date.now()}`;
  const metadata = {
    name: DRIVE_WORKSPACE_FILENAME,
    mimeType: 'application/json',
  };

  const multipartBody =
    `--${boundary}\r\n` +
    `Content-Type: application/json; charset=UTF-8\r\n\r\n` +
    `${JSON.stringify(metadata)}\r\n` +
    `--${boundary}\r\n` +
    `Content-Type: application/json; charset=UTF-8\r\n\r\n` +
    `${JSON.stringify(initialSnapshot, null, 2)}\r\n` +
    `--${boundary}--`;

  const res = await fetch(
    'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name,modifiedTime&supportsAllDrives=true',
    {
      method: 'POST',
      cache: 'no-store',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': `multipart/related; boundary=${boundary}`,
      },
      body: multipartBody,
    }
  );

  if (!res.ok) {
    throw await buildDriveApiError(res, `create ${DRIVE_WORKSPACE_FILENAME}`);
  }

  const created = await res.json();
  if (!created?.id) {
    throw new DriveApiError(
      `HTTP 500: Google Drive did not return a file ID for ${DRIVE_WORKSPACE_FILENAME}.`,
      500
    );
  }

  saveLinkedFileId(created.id);
  recordLastSyncedAt();
  const parsedCreated = parseWorkspaceSnapshot(initialSnapshot);
  saveWorkspaceReadCache(created.id, parsedCreated.snapshot);
  return { fileId: created.id, result: parsedCreated };
}
