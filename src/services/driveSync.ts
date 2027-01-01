import {
  AuditLogEntry,
  CategoryBudget,
  CategoryItem,
  Expense,
  ExpenseScope,
  InvestmentEntry,
  JointContribution,
  KinLedgerData,
  Member,
  SalaryEntry,
  Settlement,
} from '../types/kinledger';
import { generateId } from '../utils/crypto';

export const DRIVE_FILE_ID_KEY = 'kinledger_drive_file_id';
export const CACHED_LEDGER_KEY = 'kinledger_cached_ledger';
export const LAST_SYNCED_KEY = 'kinledger_last_synced';

const FILE_ID_PATTERN = /^[a-zA-Z0-9_-]{10,128}$/;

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
  const pathMatch = trimmed.match(/\/d\/([a-zA-Z0-9_-]{10,128})/);
  if (pathMatch?.[1] && isValidDriveFileId(pathMatch[1])) {
    return pathMatch[1];
  }

  // Match ?id=... or ?fileId=... or #fileId=...
  const paramMatch = trimmed.match(/[?#&](?:fileId|id)=([a-zA-Z0-9_-]{10,128})/);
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
    // Clean URL so fileId doesn't linger in browser history or bookmarks awkwardly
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
  localStorage.removeItem(CACHED_LEDGER_KEY);
  localStorage.removeItem(LAST_SYNCED_KEY);
}

export function loadCachedLedger(): KinLedgerData | null {
  try {
    const raw = localStorage.getItem(CACHED_LEDGER_KEY);
    if (!raw) return null;
    return normalizeLedgerData(JSON.parse(raw));
  } catch {
    return null;
  }
}

export function saveCachedLedger(rawOrNormalized: Record<string, unknown> | KinLedgerData): void {
  try {
    const envelope = rawEnvelopeMap.get(rawOrNormalized as KinLedgerData);
    const payloadToCache = envelope ? envelope.raw : rawOrNormalized;
    localStorage.setItem(CACHED_LEDGER_KEY, JSON.stringify(payloadToCache));
    localStorage.setItem(LAST_SYNCED_KEY, new Date().toISOString());
  } catch {
    // Ignore storage quota errors gracefully
  }
}

export function getLastSyncedAt(): string | null {
  return localStorage.getItem(LAST_SYNCED_KEY);
}

// ============================================================================
// Lossless Raw JSON Envelope & Schema-Adaptive Normalization
// ============================================================================

type CategoriesSchemaShape =
  | 'array_objects'
  | 'array_strings'
  | 'grouped_object'
  | 'map_object'
  | 'split_arrays'
  | 'none';

interface CategoriesSchemaMeta {
  topKey: string;
  shape: CategoriesSchemaShape;
  jointKey?: string;
  personalKey?: string;
  jointElementsAreStrings?: boolean;
  personalElementsAreStrings?: boolean;
  rawItemsById: Map<string, unknown>;
  /** Sample raw object to mirror Android naming conventions when adding new categories */
  sampleRawObject?: Record<string, unknown>;
}

interface RawLedgerEnvelope {
  raw: Record<string, unknown>;
  categoriesMeta: CategoriesSchemaMeta;
  collectionKeys: {
    members: string;
    budgets: string;
    expenses: string;
    salaries: string;
    jointContributions: string;
    investments: string;
    settlements: string;
    auditLogs: string;
  };
  rawItemsByCollection: {
    members: Map<string, Record<string, unknown>>;
    budgets: Map<string, Record<string, unknown>>;
    expenses: Map<string, Record<string, unknown>>;
    salaries: Map<string, Record<string, unknown>>;
    jointContributions: Map<string, Record<string, unknown>>;
    investments: Map<string, Record<string, unknown>>;
    settlements: Map<string, Record<string, unknown>>;
    auditLogs: Map<string, Record<string, unknown>>;
  };
}

const rawEnvelopeMap = new WeakMap<KinLedgerData, RawLedgerEnvelope>();

function deepClone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value));
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function toFiniteNumber(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return undefined;
}

function inferScopeFromRecord(
  rec: Record<string, unknown>,
  fallbackScope: ExpenseScope = 'JOINT'
): ExpenseScope {
  const scopeRaw =
    rec.scope ??
    rec.type ??
    rec.categoryType ??
    rec.category_type ??
    rec.expenseType ??
    rec.expense_type ??
    rec.kind;
  if (typeof scopeRaw === 'string' && scopeRaw.trim()) {
    const upper = scopeRaw.trim().toUpperCase();
    if (upper.includes('PERSONAL') || upper.includes('INDIVIDUAL') || upper.includes('PRIVATE')) {
      return 'PERSONAL';
    }
    if (upper.includes('JOINT') || upper.includes('SHARED') || upper.includes('HOUSEHOLD')) {
      return 'JOINT';
    }
  }
  if (rec.isPersonal === true || rec.is_personal === true) return 'PERSONAL';
  if (rec.isJoint === false || rec.is_joint === false || rec.isShared === false || rec.is_shared === false) {
    return 'PERSONAL';
  }
  if (rec.isJoint === true || rec.is_joint === true || rec.isShared === true || rec.is_shared === true) {
    return 'JOINT';
  }
  return fallbackScope;
}

function extractMonthlyBudgetsMap(rec: Record<string, unknown>): Record<string, number> | undefined {
  const rawMap = rec.monthlyBudgets ?? rec.monthly_budgets ?? rec.budgetsByMonth ?? rec.budgets_by_month;
  if (!isPlainObject(rawMap)) return undefined;
  const result: Record<string, number> = {};
  let hasAny = false;
  for (const [k, v] of Object.entries(rawMap)) {
    const num = toFiniteNumber(v);
    if (num !== undefined) {
      result[k] = num;
      hasAny = true;
    }
  }
  return hasAny ? result : undefined;
}

function parseCategoryObjectRecord(
  rec: Record<string, unknown>,
  fallbackId: string,
  fallbackScope: ExpenseScope = 'JOINT'
): CategoryItem | null {
  const rawName = rec.name ?? rec.categoryName ?? rec.category_name ?? rec.category ?? rec.title ?? rec.label;
  const name = typeof rawName === 'string' ? rawName.trim() : '';
  const resolvedName = name || (fallbackId && !fallbackId.startsWith('cat_') ? fallbackId : '');
  if (!resolvedName) return null;

  const id = String(rec.id ?? rec.categoryId ?? rec.category_id ?? fallbackId ?? resolvedName);
  const scope = inferScopeFromRecord(rec, fallbackScope);
  const budget =
    toFiniteNumber(rec.budget) ??
    toFiniteNumber(rec.monthlyBudget) ??
    toFiniteNumber(rec.monthly_budget) ??
    toFiniteNumber(rec.budgetAmount) ??
    toFiniteNumber(rec.budget_amount) ??
    toFiniteNumber(rec.defaultBudget) ??
    toFiniteNumber(rec.default_budget) ??
    toFiniteNumber(rec.limit) ??
    toFiniteNumber(rec.budgeted) ??
    toFiniteNumber(rec.amount);

  const monthlyBudgets = extractMonthlyBudgetsMap(rec);
  const isDeleted = Boolean(
    rec.isDeleted ??
      rec.is_deleted ??
      rec.deleted ??
      rec.archived ??
      rec.isArchived ??
      rec.is_archived ??
      (rec.isActive === false || rec.active === false)
  );
  const sortOrder =
    toFiniteNumber(rec.sortOrder) ??
    toFiniteNumber(rec.sort_order) ??
    toFiniteNumber(rec.order) ??
    toFiniteNumber(rec.displayOrder) ??
    toFiniteNumber(rec.display_order) ??
    toFiniteNumber(rec.position);

  return {
    ...rec,
    id,
    name: resolvedName,
    scope,
    budget,
    monthlyBudgets,
    isDeleted,
    sortOrder,
    updatedAt: typeof rec.updatedAt === 'string' ? rec.updatedAt : undefined,
  };
}

function parseCategoriesFromRaw(obj: Record<string, unknown>): {
  categories: CategoryItem[];
  meta: CategoriesSchemaMeta;
} {
  const rawItemsById = new Map<string, unknown>();

  // 1. Check unified category top-level keys
  const unifiedCandidates = ['categories', 'expenseCategories', 'budgetCategories', 'categoryList'];
  const foundKey = unifiedCandidates.find((k) => obj[k] !== undefined && obj[k] !== null);

  if (foundKey) {
    const val = obj[foundKey];

    // Shape A: Array (either array of strings or array of objects)
    if (Array.isArray(val)) {
      const hasObjects = val.some((item) => isPlainObject(item));
      const allStrings = val.length > 0 && val.every((item) => typeof item === 'string');

      if (allStrings) {
        const categories: CategoryItem[] = [];
        for (const str of val) {
          const clean = str.trim();
          if (!clean) continue;
          const id = clean;
          rawItemsById.set(id, str);
          categories.push({ id, name: clean, scope: 'JOINT', isDeleted: false });
        }
        return {
          categories,
          meta: {
            topKey: foundKey,
            shape: 'array_strings',
            rawItemsById,
          },
        };
      }

      const categories: CategoryItem[] = [];
      let sampleRawObject: Record<string, unknown> | undefined;
      val.forEach((item, index) => {
        if (typeof item === 'string') {
          const clean = item.trim();
          if (!clean) return;
          rawItemsById.set(clean, item);
          categories.push({ id: clean, name: clean, scope: 'JOINT', isDeleted: false });
        } else if (isPlainObject(item)) {
          if (!sampleRawObject) sampleRawObject = item;
          const parsed = parseCategoryObjectRecord(item, `cat_${index}`);
          if (parsed) {
            rawItemsById.set(parsed.id, item);
            categories.push(parsed);
          }
        }
      });

      return {
        categories,
        meta: {
          topKey: foundKey,
          shape: hasObjects || val.length === 0 ? 'array_objects' : 'array_strings',
          rawItemsById,
          sampleRawObject,
        },
      };
    }

    // Shape B: Plain object — either grouped ({ joint: [...], personal: [...] }) or map ({ "Groceries": 500 | {...} })
    if (isPlainObject(val)) {
      const keys = Object.keys(val);
      const jointSubKey = keys.find(
        (k) => /^(joint|shared|household)$/i.test(k) && Array.isArray(val[k])
      );
      const personalSubKey = keys.find(
        (k) => /^(personal|individual|private)$/i.test(k) && Array.isArray(val[k])
      );

      if (jointSubKey || personalSubKey) {
        const categories: CategoryItem[] = [];
        let sampleRawObject: Record<string, unknown> | undefined;

        const jointArr = jointSubKey && Array.isArray(val[jointSubKey]) ? (val[jointSubKey] as unknown[]) : [];
        const personalArr =
          personalSubKey && Array.isArray(val[personalSubKey]) ? (val[personalSubKey] as unknown[]) : [];

        const jointStrings = jointArr.length > 0 && jointArr.every((x) => typeof x === 'string');
        const personalStrings = personalArr.length > 0 && personalArr.every((x) => typeof x === 'string');

        const ingestGroup = (arr: unknown[], scope: ExpenseScope) => {
          arr.forEach((item, idx) => {
            if (typeof item === 'string') {
              const clean = item.trim();
              if (!clean) return;
              const id = `${scope.toLowerCase()}::${clean}`;
              rawItemsById.set(id, item);
              categories.push({ id, name: clean, scope, isDeleted: false });
            } else if (isPlainObject(item)) {
              if (!sampleRawObject) sampleRawObject = item;
              const parsed = parseCategoryObjectRecord(item, `${scope.toLowerCase()}_${idx}`, scope);
              if (parsed) {
                rawItemsById.set(parsed.id, item);
                categories.push(parsed);
              }
            }
          });
        };

        ingestGroup(jointArr, 'JOINT');
        ingestGroup(personalArr, 'PERSONAL');

        return {
          categories,
          meta: {
            topKey: foundKey,
            shape: 'grouped_object',
            jointKey: jointSubKey || 'joint',
            personalKey: personalSubKey || 'personal',
            jointElementsAreStrings: jointStrings,
            personalElementsAreStrings: personalStrings,
            rawItemsById,
            sampleRawObject,
          },
        };
      }

      // Map object: { "Groceries": 500 } or { "cat_1": { name: "Groceries", ... } }
      const categories: CategoryItem[] = [];
      let sampleRawObject: Record<string, unknown> | undefined;
      for (const [entryKey, entryVal] of Object.entries(val)) {
        const cleanKey = entryKey.trim();
        if (!cleanKey) continue;
        if (typeof entryVal === 'number' || typeof entryVal === 'string') {
          const num = toFiniteNumber(entryVal);
          rawItemsById.set(cleanKey, entryVal);
          categories.push({
            id: cleanKey,
            name: cleanKey,
            scope: 'JOINT',
            budget: num,
            isDeleted: false,
          });
        } else if (isPlainObject(entryVal)) {
          if (!sampleRawObject) sampleRawObject = entryVal;
          const parsed = parseCategoryObjectRecord(entryVal, cleanKey, 'JOINT');
          if (parsed) {
            rawItemsById.set(parsed.id, entryVal);
            categories.push(parsed);
          }
        }
      }

      return {
        categories,
        meta: {
          topKey: foundKey,
          shape: 'map_object',
          rawItemsById,
          sampleRawObject,
        },
      };
    }
  }

  // 2. Check split top-level arrays (jointCategories / personalCategories)
  const hasSplitJoint = Array.isArray(obj.jointCategories);
  const hasSplitPersonal = Array.isArray(obj.personalCategories);
  if (hasSplitJoint || hasSplitPersonal) {
    const categories: CategoryItem[] = [];
    let sampleRawObject: Record<string, unknown> | undefined;
    const jointArr = hasSplitJoint ? (obj.jointCategories as unknown[]) : [];
    const personalArr = hasSplitPersonal ? (obj.personalCategories as unknown[]) : [];

    const ingestSplit = (arr: unknown[], scope: ExpenseScope) => {
      arr.forEach((item, idx) => {
        if (typeof item === 'string') {
          const clean = item.trim();
          if (!clean) return;
          const id = `${scope.toLowerCase()}::${clean}`;
          rawItemsById.set(id, item);
          categories.push({ id, name: clean, scope, isDeleted: false });
        } else if (isPlainObject(item)) {
          if (!sampleRawObject) sampleRawObject = item;
          const parsed = parseCategoryObjectRecord(item, `${scope.toLowerCase()}_${idx}`, scope);
          if (parsed) {
            rawItemsById.set(parsed.id, item);
            categories.push(parsed);
          }
        }
      });
    };

    ingestSplit(jointArr, 'JOINT');
    ingestSplit(personalArr, 'PERSONAL');

    return {
      categories,
      meta: {
        topKey: 'jointCategories',
        shape: 'split_arrays',
        jointKey: 'jointCategories',
        personalKey: 'personalCategories',
        jointElementsAreStrings: jointArr.length > 0 && jointArr.every((x) => typeof x === 'string'),
        personalElementsAreStrings: personalArr.length > 0 && personalArr.every((x) => typeof x === 'string'),
        rawItemsById,
        sampleRawObject,
      },
    };
  }

  return {
    categories: [],
    meta: {
      topKey: 'categories',
      shape: 'none',
      rawItemsById,
    },
  };
}

/**
 * Normalizes incoming Android / PWA JSON into the structured KinLedgerData shape
 * while strictly preserving a pristine copy of the raw remote JSON in a WeakMap
 * so unrecognized top-level and nested Android fields are never lost on write-back.
 */
export function normalizeLedgerData(raw: unknown): KinLedgerData {
  const obj = isPlainObject(raw) ? raw : {};
  const pristineRaw = deepClone(obj);

  // 1. Categories (parsed directly from the shared Drive JSON — zero hardcoded defaults)
  const { categories, meta: categoriesMeta } = parseCategoriesFromRaw(obj);
  const categoryNameById = new Map<string, string>();
  const categoryScopeById = new Map<string, ExpenseScope>();
  for (const cat of categories) {
    categoryNameById.set(cat.id, cat.name);
    categoryScopeById.set(cat.id, cat.scope);
  }

  // 2. Members
  const membersKey = Array.isArray(obj.members) ? 'members' : 'members';
  const rawMembers = Array.isArray(obj[membersKey]) ? (obj[membersKey] as unknown[]) : [];
  const rawMembersById = new Map<string, Record<string, unknown>>();
  const members: Member[] = rawMembers.map((m, idx) => {
    const rec = isPlainObject(m) ? m : {};
    const id = String(rec.id || `mem_${idx}`);
    rawMembersById.set(id, deepClone(rec));

    const rawHash = rec.passwordHash ?? rec.password_hash ?? null;
    const hasPassword = typeof rawHash === 'string' && rawHash.trim().length > 0;
    const cleanEmail = String(rec.email || '').trim().toLowerCase();
    const rawRole = String(rec.role || '').toUpperCase();
    const normalizedRole: Member['role'] =
      rawRole === 'ADMIN' || rec.isAdmin === true
        ? 'ADMIN'
        : rawRole === 'MEMBER'
        ? 'MEMBER'
        : undefined;
    const rawStatus = rec.inviteStatus ?? rec.invite_status;
    const normalizedStatus: Member['inviteStatus'] =
      typeof rawStatus === 'string' && rawStatus.trim().length > 0
        ? (rawStatus.trim().toUpperCase() as Member['inviteStatus'])
        : hasPassword
        ? 'ACTIVE'
        : cleanEmail
        ? 'INVITED'
        : 'RECORD_ONLY';

    return {
      ...rec,
      id,
      name: String(rec.name || rec.displayName || cleanEmail || 'Member'),
      email: cleanEmail,
      role: normalizedRole,
      passwordHash: hasPassword ? (rawHash as string) : null,
      inviteStatus: normalizedStatus,
      monthlyNetSalary: toFiniteNumber(rec.monthlyNetSalary ?? rec.monthly_net_salary),
      defaultTaxRatePct: toFiniteNumber(rec.defaultTaxRatePct ?? rec.default_tax_rate_pct),
      openingCarryOver: toFiniteNumber(rec.openingCarryOver ?? rec.opening_carry_over) ?? 0,
      updatedAt: typeof rec.updatedAt === 'string' ? rec.updatedAt : undefined,
    };
  });

  // 3. Budgets
  const budgetsKey = Array.isArray(obj.budgets)
    ? 'budgets'
    : Array.isArray(obj.categoryBudgets)
    ? 'categoryBudgets'
    : 'budgets';
  const rawBudgets = Array.isArray(obj[budgetsKey]) ? (obj[budgetsKey] as unknown[]) : [];
  const rawBudgetsById = new Map<string, Record<string, unknown>>();
  const budgets: CategoryBudget[] = rawBudgets.map((b, idx) => {
    const rec = isPlainObject(b) ? b : {};
    const id = String(rec.id || `bud_${idx}`);
    rawBudgetsById.set(id, deepClone(rec));

    const categoryId =
      typeof rec.categoryId === 'string'
        ? rec.categoryId
        : typeof rec.category_id === 'string'
        ? rec.category_id
        : undefined;
    const rawCatText = String(rec.category || rec.categoryName || rec.name || '').trim();
    const resolvedCategory =
      (categoryId && categoryNameById.get(categoryId)) ||
      (rawCatText && categoryNameById.get(rawCatText)) ||
      rawCatText ||
      'Uncategorized';
    const fallbackScope = (categoryId && categoryScopeById.get(categoryId)) || 'JOINT';
    const scope = inferScopeFromRecord(rec, fallbackScope);

    return {
      ...rec,
      id,
      category: resolvedCategory,
      categoryId,
      scope,
      month: String(rec.month || 'DEFAULT'),
      amount: toFiniteNumber(rec.amount ?? rec.budgeted ?? rec.budget ?? rec.limit) ?? 0,
      updatedAt: typeof rec.updatedAt === 'string' ? rec.updatedAt : undefined,
    };
  });

  // 4. Expenses
  const expensesKey = 'expenses';
  const rawExpenses = Array.isArray(obj.expenses) ? (obj.expenses as unknown[]) : [];
  const rawExpensesById = new Map<string, Record<string, unknown>>();
  const expenses: Expense[] = rawExpenses.map((e, idx) => {
    const rec = isPlainObject(e) ? e : {};
    const id = String(rec.id || `exp_${idx}`);
    rawExpensesById.set(id, deepClone(rec));

    const categoryId =
      typeof rec.categoryId === 'string'
        ? rec.categoryId
        : typeof rec.category_id === 'string'
        ? rec.category_id
        : undefined;
    const rawCatText = String(rec.category || rec.categoryName || rec.category_name || '').trim();
    const resolvedCategory =
      (categoryId && categoryNameById.get(categoryId)) ||
      (rawCatText && categoryNameById.get(rawCatText)) ||
      rawCatText ||
      'Uncategorized';
    const fallbackScope = (categoryId && categoryScopeById.get(categoryId)) || 'JOINT';
    const scope = inferScopeFromRecord(rec, fallbackScope);
    const nowIso = new Date().toISOString();

    return {
      ...rec,
      id,
      date: String(rec.date || nowIso.slice(0, 10)).slice(0, 10),
      amount: toFiniteNumber(rec.amount) ?? 0,
      category: resolvedCategory,
      categoryId,
      scope,
      paidByMemberId: String(rec.paidByMemberId || rec.paidBy || rec.paid_by_member_id || 'JOINT_ACCOUNT'),
      forMemberId:
        typeof rec.forMemberId === 'string'
          ? rec.forMemberId
          : typeof rec.for_member_id === 'string'
          ? rec.for_member_id
          : undefined,
      description: String(rec.description || rec.title || rec.merchant || resolvedCategory || ''),
      notes: typeof rec.notes === 'string' ? rec.notes : typeof rec.note === 'string' ? rec.note : undefined,
      isDeleted: Boolean(rec.isDeleted ?? rec.is_deleted ?? rec.deleted ?? false),
      deletedAt: typeof rec.deletedAt === 'string' ? rec.deletedAt : null,
      deletedBy: typeof rec.deletedBy === 'string' ? rec.deletedBy : null,
      createdAt: typeof rec.createdAt === 'string' ? rec.createdAt : nowIso,
      updatedAt: typeof rec.updatedAt === 'string' ? rec.updatedAt : nowIso,
    };
  });

  // 5. Salaries
  const salariesKey = 'salaries';
  const rawSalaries = Array.isArray(obj.salaries) ? (obj.salaries as unknown[]) : [];
  const rawSalariesById = new Map<string, Record<string, unknown>>();
  const salaries: SalaryEntry[] = rawSalaries.map((s, idx) => {
    const rec = isPlainObject(s) ? s : {};
    const id = String(rec.id || `sal_${idx}`);
    rawSalariesById.set(id, deepClone(rec));

    const gross = toFiniteNumber(rec.grossAmount ?? rec.gross_amount);
    const taxRate = toFiniteNumber(rec.taxRatePct ?? rec.tax_rate_pct);
    const explicitNet = toFiniteNumber(rec.postTaxAmount ?? rec.post_tax_amount ?? rec.netAmount ?? rec.net_amount);
    const postTaxAmount =
      explicitNet !== undefined
        ? explicitNet
        : gross !== undefined
        ? gross * (1 - (taxRate ?? 0) / 100)
        : 0;
    const rawStatus = String(rec.status || (rec.isCredited === false ? 'SCHEDULED' : 'CREDITED')).toUpperCase();

    return {
      ...rec,
      id,
      memberId: String(rec.memberId || rec.member_id || ''),
      month: String(rec.month || String(rec.date || '').slice(0, 7)),
      date: typeof rec.date === 'string' ? rec.date.slice(0, 10) : undefined,
      grossAmount: gross,
      taxRatePct: taxRate,
      postTaxAmount: Number(postTaxAmount) || 0,
      status: rawStatus === 'SCHEDULED' ? 'SCHEDULED' : 'CREDITED',
      isDeleted: Boolean(rec.isDeleted ?? rec.deleted ?? false),
      updatedAt: typeof rec.updatedAt === 'string' ? rec.updatedAt : new Date().toISOString(),
    };
  });

  // 6. Joint Contributions
  const contributionsKey = Array.isArray(obj.jointContributions)
    ? 'jointContributions'
    : Array.isArray(obj.contributions)
    ? 'contributions'
    : 'jointContributions';
  const rawContributions = Array.isArray(obj[contributionsKey]) ? (obj[contributionsKey] as unknown[]) : [];
  const rawContribsById = new Map<string, Record<string, unknown>>();
  const jointContributions: JointContribution[] = rawContributions.map((c, idx) => {
    const rec = isPlainObject(c) ? c : {};
    const id = String(rec.id || `con_${idx}`);
    rawContribsById.set(id, deepClone(rec));

    const dateStr = String(rec.date || new Date().toISOString().slice(0, 10)).slice(0, 10);
    return {
      ...rec,
      id,
      memberId: String(rec.memberId || rec.member_id || ''),
      date: dateStr,
      month: String(rec.month || dateStr.slice(0, 7)),
      amount: toFiniteNumber(rec.amount) ?? 0,
      note: typeof rec.note === 'string' ? rec.note : undefined,
      isDeleted: Boolean(rec.isDeleted ?? rec.deleted ?? false),
      updatedAt: typeof rec.updatedAt === 'string' ? rec.updatedAt : new Date().toISOString(),
    };
  });

  // 7. Investments
  const investmentsKey = 'investments';
  const rawInvestments = Array.isArray(obj.investments) ? (obj.investments as unknown[]) : [];
  const rawInvestmentsById = new Map<string, Record<string, unknown>>();
  const investments: InvestmentEntry[] = rawInvestments.map((inv, idx) => {
    const rec = isPlainObject(inv) ? inv : {};
    const id = String(rec.id || `inv_${idx}`);
    rawInvestmentsById.set(id, deepClone(rec));

    return {
      ...rec,
      id,
      memberId: String(rec.memberId || rec.member_id || ''),
      date: String(rec.date || new Date().toISOString().slice(0, 10)).slice(0, 10),
      amount: toFiniteNumber(rec.amount) ?? 0,
      assetType: String(rec.assetType || rec.category || 'Investment'),
      accountName: typeof rec.accountName === 'string' ? rec.accountName : undefined,
      note: typeof rec.note === 'string' ? rec.note : undefined,
      isDeleted: Boolean(rec.isDeleted ?? rec.deleted ?? false),
      updatedAt: typeof rec.updatedAt === 'string' ? rec.updatedAt : new Date().toISOString(),
    };
  });

  // 8. Settlements
  const settlementsKey = 'settlements';
  const rawSettlements = Array.isArray(obj.settlements) ? (obj.settlements as unknown[]) : [];
  const rawSettlementsById = new Map<string, Record<string, unknown>>();
  const settlements: Settlement[] = rawSettlements.map((st, idx) => {
    const rec = isPlainObject(st) ? st : {};
    const id = String(rec.id || `set_${idx}`);
    rawSettlementsById.set(id, deepClone(rec));

    const nowIso = new Date().toISOString();
    return {
      ...rec,
      id,
      date: String(rec.date || nowIso.slice(0, 10)).slice(0, 10),
      fromMemberId: String(rec.fromMemberId || rec.from || ''),
      toMemberId: String(rec.toMemberId || rec.to || ''),
      amount: toFiniteNumber(rec.amount) ?? 0,
      note: typeof rec.note === 'string' ? rec.note : undefined,
      isDeleted: Boolean(rec.isDeleted ?? rec.deleted ?? false),
      createdAt: typeof rec.createdAt === 'string' ? rec.createdAt : nowIso,
      updatedAt: typeof rec.updatedAt === 'string' ? rec.updatedAt : nowIso,
    };
  });

  // 9. Audit Logs
  const auditLogsKey = Array.isArray(obj.auditLogs)
    ? 'auditLogs'
    : Array.isArray(obj.auditLog)
    ? 'auditLog'
    : 'auditLogs';
  const rawAuditLogs = Array.isArray(obj[auditLogsKey]) ? (obj[auditLogsKey] as unknown[]) : [];
  const rawAuditsById = new Map<string, Record<string, unknown>>();
  const auditLogs: AuditLogEntry[] = rawAuditLogs.map((a, idx) => {
    const rec = isPlainObject(a) ? a : {};
    const id = String(rec.id || `aud_${idx}`);
    rawAuditsById.set(id, deepClone(rec));

    return {
      ...rec,
      id,
      timestamp: String(rec.timestamp || new Date().toISOString()),
      actorEmail: String(rec.actorEmail || ''),
      actorName: String(rec.actorName || rec.actorEmail || 'Member'),
      action: String(rec.action || 'UPDATED'),
      entityType: String(rec.entityType || 'LEDGER'),
      entityId: String(rec.entityId || ''),
      summary: String(rec.summary || ''),
      before: (isPlainObject(rec.before) ? rec.before : null) as Record<string, unknown> | null,
      after: (isPlainObject(rec.after) ? rec.after : null) as Record<string, unknown> | null,
    };
  });

  const normalized: KinLedgerData = {
    ...obj,
    schemaVersion: Number(obj.schemaVersion ?? 1) || 1,
    householdName: String(obj.householdName || 'KinLedger Household'),
    currency: String(obj.currency || 'USD'),
    ownerEmail: typeof obj.ownerEmail === 'string' ? obj.ownerEmail.trim().toLowerCase() : undefined,
    updatedAt: typeof obj.updatedAt === 'string' ? obj.updatedAt : new Date().toISOString(),
    members,
    categories,
    budgets,
    expenses,
    salaries,
    jointContributions,
    investments,
    settlements,
    auditLogs,
  };

  rawEnvelopeMap.set(normalized, {
    raw: pristineRaw,
    categoriesMeta,
    collectionKeys: {
      members: membersKey,
      budgets: budgetsKey,
      expenses: expensesKey,
      salaries: salariesKey,
      jointContributions: contributionsKey,
      investments: investmentsKey,
      settlements: settlementsKey,
      auditLogs: auditLogsKey,
    },
    rawItemsByCollection: {
      members: rawMembersById,
      budgets: rawBudgetsById,
      expenses: rawExpensesById,
      salaries: rawSalariesById,
      jointContributions: rawContribsById,
      investments: rawInvestmentsById,
      settlements: rawSettlementsById,
      auditLogs: rawAuditsById,
    },
  });

  return normalized;
}

/**
 * Applies only changed normalized fields onto an existing raw item object,
 * preserving all unrecognized Android fields and syncing any matching alias keys.
 */
function patchRawItem(
  rawItem: Record<string, unknown>,
  prevNorm: Record<string, unknown>,
  nextNorm: Record<string, unknown>
): Record<string, unknown> {
  const out = deepClone(rawItem);

  for (const key of Object.keys(nextNorm)) {
    const prevVal = prevNorm[key];
    const nextVal = nextNorm[key];
    if (JSON.stringify(prevVal) === JSON.stringify(nextVal)) continue;

    if (nextVal === undefined) {
      delete out[key];
    } else {
      out[key] = deepClone(nextVal);
    }

    // Keep common Android alias keys in sync if they already existed on the raw item
    if (key === 'passwordHash' && 'password_hash' in out) {
      out.password_hash = nextVal ?? null;
    } else if (key === 'inviteStatus' && 'invite_status' in out) {
      out.invite_status = nextVal;
    } else if (key === 'isDeleted') {
      if ('deleted' in out) out.deleted = Boolean(nextVal);
      if ('is_deleted' in out) out.is_deleted = Boolean(nextVal);
    } else if (key === 'scope') {
      if ('isJoint' in out) out.isJoint = nextVal === 'JOINT';
      if ('is_joint' in out) out.is_joint = nextVal === 'JOINT';
      if ('type' in out) out.type = nextVal;
      if ('categoryType' in out) out.categoryType = nextVal;
    } else if (key === 'category' && 'categoryName' in out) {
      out.categoryName = nextVal;
    } else if (key === 'categoryId' && 'category_id' in out) {
      out.category_id = nextVal;
    } else if (key === 'paidByMemberId' && 'paidBy' in out) {
      out.paidBy = nextVal;
    } else if (key === 'amount' && 'budgeted' in out) {
      out.budgeted = nextVal;
    } else if (key === 'fromMemberId' && 'from' in out) {
      out.from = nextVal;
    } else if (key === 'toMemberId' && 'to' in out) {
      out.to = nextVal;
    }
  }

  return out;
}

function stripUndefinedKeys(obj: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v !== undefined) {
      out[k] = v;
    }
  }
  return out;
}

function serializeCategoryObjectItem(
  cat: CategoryItem,
  prevCat: CategoryItem | undefined,
  rawExisting: unknown,
  sampleRawObject?: Record<string, unknown>
): Record<string, unknown> {
  if (isPlainObject(rawExisting) && prevCat) {
    const out = deepClone(rawExisting);
    // Sync name into whichever name key existed
    if (prevCat.name !== cat.name) {
      if ('name' in out) out.name = cat.name;
      else if ('categoryName' in out) out.categoryName = cat.name;
      else if ('category' in out) out.category = cat.name;
      else if ('title' in out) out.title = cat.name;
      else out.name = cat.name;
    }
    if (prevCat.scope !== cat.scope) {
      if ('scope' in out) out.scope = cat.scope;
      if ('type' in out) out.type = cat.scope;
      if ('categoryType' in out) out.categoryType = cat.scope;
      if ('isJoint' in out) out.isJoint = cat.scope === 'JOINT';
      if ('is_joint' in out) out.is_joint = cat.scope === 'JOINT';
    }
    if (prevCat.budget !== cat.budget && cat.budget !== undefined) {
      if ('budget' in out) out.budget = cat.budget;
      else if ('monthlyBudget' in out) out.monthlyBudget = cat.budget;
      else if ('monthly_budget' in out) out.monthly_budget = cat.budget;
      else if ('budgetAmount' in out) out.budgetAmount = cat.budget;
      else if ('defaultBudget' in out) out.defaultBudget = cat.budget;
      else if ('limit' in out) out.limit = cat.budget;
      else if ('amount' in out) out.amount = cat.budget;
      else out.budget = cat.budget;
    }
    if (JSON.stringify(prevCat.monthlyBudgets) !== JSON.stringify(cat.monthlyBudgets) && cat.monthlyBudgets) {
      if ('monthly_budgets' in out) out.monthly_budgets = deepClone(cat.monthlyBudgets);
      else if ('budgetsByMonth' in out) out.budgetsByMonth = deepClone(cat.monthlyBudgets);
      else out.monthlyBudgets = deepClone(cat.monthlyBudgets);
    }
    if (cat.updatedAt && prevCat.updatedAt !== cat.updatedAt) {
      out.updatedAt = cat.updatedAt;
    }
    return out;
  }

  // New category item: mirror Android sibling conventions if a sample object exists
  const created: Record<string, unknown> = {
    id: cat.id,
  };
  if (sampleRawObject && 'categoryName' in sampleRawObject && !('name' in sampleRawObject)) {
    created.categoryName = cat.name;
  } else {
    created.name = cat.name;
  }

  if (sampleRawObject && 'type' in sampleRawObject && !('scope' in sampleRawObject)) {
    created.type = cat.scope;
  } else if (sampleRawObject && 'isJoint' in sampleRawObject && !('scope' in sampleRawObject)) {
    created.isJoint = cat.scope === 'JOINT';
  } else {
    created.scope = cat.scope;
  }

  if (cat.budget !== undefined) {
    if (sampleRawObject && 'monthlyBudget' in sampleRawObject && !('budget' in sampleRawObject)) {
      created.monthlyBudget = cat.budget;
    } else if (sampleRawObject && 'budgetAmount' in sampleRawObject && !('budget' in sampleRawObject)) {
      created.budgetAmount = cat.budget;
    } else {
      created.budget = cat.budget;
    }
  }
  if (cat.monthlyBudgets) {
    created.monthlyBudgets = deepClone(cat.monthlyBudgets);
  }
  if (cat.updatedAt) {
    created.updatedAt = cat.updatedAt;
  }
  return created;
}

function serializeCategoriesBack(
  rawOut: Record<string, unknown>,
  meta: CategoriesSchemaMeta,
  prevCategories: CategoryItem[],
  nextCategories: CategoryItem[]
): void {
  if (JSON.stringify(prevCategories) === JSON.stringify(nextCategories)) {
    // Untouched — preserve exact raw categories untouched!
    return;
  }

  const prevById = new Map(prevCategories.map((c) => [c.id, c]));

  if (meta.shape === 'array_strings') {
    rawOut[meta.topKey] = nextCategories.filter((c) => !c.isDeleted).map((c) => c.name);
    return;
  }

  if (meta.shape === 'grouped_object') {
    const existingGroup = isPlainObject(rawOut[meta.topKey]) ? deepClone(rawOut[meta.topKey] as Record<string, unknown>) : {};
    const jKey = meta.jointKey || 'joint';
    const pKey = meta.personalKey || 'personal';

    const serializeGroupList = (scope: ExpenseScope, asStrings?: boolean) =>
      nextCategories
        .filter((c) => c.scope === scope)
        .map((c) => {
          const prev = prevById.get(c.id);
          const rawExisting = meta.rawItemsById.get(c.id);
          if (prev && JSON.stringify(prev) === JSON.stringify(c) && rawExisting !== undefined) {
            return deepClone(rawExisting);
          }
          if (asStrings) return c.name;
          return serializeCategoryObjectItem(c, prev, rawExisting, meta.sampleRawObject);
        });

    existingGroup[jKey] = serializeGroupList('JOINT', meta.jointElementsAreStrings);
    existingGroup[pKey] = serializeGroupList('PERSONAL', meta.personalElementsAreStrings);
    rawOut[meta.topKey] = existingGroup;
    return;
  }

  if (meta.shape === 'split_arrays') {
    const jKey = meta.jointKey || 'jointCategories';
    const pKey = meta.personalKey || 'personalCategories';
    const serializeGroupList = (scope: ExpenseScope, asStrings?: boolean) =>
      nextCategories
        .filter((c) => c.scope === scope)
        .map((c) => {
          const prev = prevById.get(c.id);
          const rawExisting = meta.rawItemsById.get(c.id);
          if (prev && JSON.stringify(prev) === JSON.stringify(c) && rawExisting !== undefined) {
            return deepClone(rawExisting);
          }
          if (asStrings) return c.name;
          return serializeCategoryObjectItem(c, prev, rawExisting, meta.sampleRawObject);
        });
    rawOut[jKey] = serializeGroupList('JOINT', meta.jointElementsAreStrings);
    rawOut[pKey] = serializeGroupList('PERSONAL', meta.personalElementsAreStrings);
    return;
  }

  if (meta.shape === 'map_object') {
    const existingMap = isPlainObject(rawOut[meta.topKey]) ? deepClone(rawOut[meta.topKey] as Record<string, unknown>) : {};
    for (const c of nextCategories) {
      const prev = prevById.get(c.id);
      const rawExisting = meta.rawItemsById.get(c.id);
      if (prev && JSON.stringify(prev) === JSON.stringify(c) && rawExisting !== undefined) {
        continue;
      }
      if (typeof rawExisting === 'number') {
        existingMap[c.id] = c.budget ?? rawExisting;
      } else {
        existingMap[c.id] = serializeCategoryObjectItem(c, prev, rawExisting, meta.sampleRawObject);
      }
    }
    rawOut[meta.topKey] = existingMap;
    return;
  }

  // Default: array of objects (either existing 'array_objects' or newly created 'categories')
  if (meta.shape === 'array_objects' || nextCategories.length > 0) {
    rawOut[meta.topKey || 'categories'] = nextCategories.map((c) => {
      const prev = prevById.get(c.id);
      const rawExisting = meta.rawItemsById.get(c.id);
      if (prev && JSON.stringify(prev) === JSON.stringify(c) && rawExisting !== undefined) {
        return deepClone(rawExisting);
      }
      return serializeCategoryObjectItem(c, prev, rawExisting, meta.sampleRawObject);
    });
  }
}

/**
 * Losslessly serializes mutations back onto the exact untouched raw remote JSON object.
 * - Preserves all unrecognized top-level and nested Android fields verbatim.
 * - Leaves untouched items byte-for-byte identical to the remote JSON.
 * - Patches only modified fields onto modified items.
 */
function serializeMergedLedger(
  latestNormalized: KinLedgerData,
  mergedNormalized: KinLedgerData
): Record<string, unknown> {
  const envelope = rawEnvelopeMap.get(latestNormalized);
  if (!envelope) {
    return deepClone(mergedNormalized) as unknown as Record<string, unknown>;
  }

  const rawOut = deepClone(envelope.raw);
  const nowIso = new Date().toISOString();

  // Sync top-level scalar fields ONLY if they actually changed
  if (mergedNormalized.householdName !== latestNormalized.householdName) {
    rawOut.householdName = mergedNormalized.householdName;
  }
  if (mergedNormalized.currency !== latestNormalized.currency) {
    rawOut.currency = mergedNormalized.currency;
  }
  if (mergedNormalized.ownerEmail !== latestNormalized.ownerEmail && mergedNormalized.ownerEmail !== undefined) {
    rawOut.ownerEmail = mergedNormalized.ownerEmail;
  }

  // Update timestamp (and mirror Android timestamp aliases if they existed)
  rawOut.updatedAt = nowIso;
  if ('lastModified' in rawOut) rawOut.lastModified = nowIso;
  if ('lastUpdated' in rawOut) rawOut.lastUpdated = nowIso;

  // Categories (lossless & schema-adaptive)
  serializeCategoriesBack(
    rawOut,
    envelope.categoriesMeta,
    latestNormalized.categories,
    mergedNormalized.categories
  );

  // Helper for standard ID-keyed collections
  const syncCollection = <T extends { id: string }>(
    colName: keyof RawLedgerEnvelope['collectionKeys'],
    prevList: T[],
    nextList: T[]
  ) => {
    if (JSON.stringify(prevList) === JSON.stringify(nextList)) {
      // Nothing changed — leave rawOut untouched (and don't inject missing keys!)
      return;
    }

    const rawKey = envelope.collectionKeys[colName];
    const rawMap = envelope.rawItemsByCollection[colName];
    const prevById = new Map(prevList.map((item) => [item.id, item]));

    rawOut[rawKey] = nextList.map((nextItem) => {
      const prevItem = prevById.get(nextItem.id);
      const rawExisting = rawMap.get(nextItem.id);
      if (prevItem && rawExisting) {
        if (JSON.stringify(prevItem) === JSON.stringify(nextItem)) {
          return deepClone(rawExisting);
        }
        return patchRawItem(
          rawExisting,
          prevItem as unknown as Record<string, unknown>,
          nextItem as unknown as Record<string, unknown>
        );
      }
      return stripUndefinedKeys(deepClone(nextItem as unknown as Record<string, unknown>));
    });
  };

  // Deduplicate audit logs by id, sorted newest first
  const seenAuditIds = new Set<string>();
  const dedupedAudits = [...mergedNormalized.auditLogs]
    .sort((a, b) => b.timestamp.localeCompare(a.timestamp))
    .filter((entry) => {
      if (seenAuditIds.has(entry.id)) return false;
      seenAuditIds.add(entry.id);
      return true;
    });

  syncCollection('members', latestNormalized.members, mergedNormalized.members);
  syncCollection('budgets', latestNormalized.budgets, mergedNormalized.budgets);
  syncCollection('expenses', latestNormalized.expenses, mergedNormalized.expenses);
  syncCollection('salaries', latestNormalized.salaries, mergedNormalized.salaries);
  syncCollection('jointContributions', latestNormalized.jointContributions, mergedNormalized.jointContributions);
  syncCollection('investments', latestNormalized.investments, mergedNormalized.investments);
  syncCollection('settlements', latestNormalized.settlements, mergedNormalized.settlements);
  syncCollection('auditLogs', latestNormalized.auditLogs, dedupedAudits);

  return rawOut;
}

// ============================================================================
// Google Drive API Error Handling & Network Requests (No-Store Fresh Reads)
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
      'Permission denied — ensure the file is shared with this Google account and that Google Drive access was granted.';
  } else if (res.status === 404) {
    guidance =
      'File not found — verify the File ID and confirm this Google account has access to the shared file.';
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
    q: "mimeType='application/json' and trashed=false",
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
    throw await buildDriveApiError(res, 'list files');
  }
  const data = await res.json();
  return Array.isArray(data.files) ? data.files : [];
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

export async function pullLedgerFromDrive(
  fileId: string,
  accessToken: string
): Promise<KinLedgerData> {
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
    throw await buildDriveApiError(res, 'read shared KinLedger JSON', fileId);
  }

  const text = await res.text();
  let parsed: unknown;
  try {
    parsed = text.trim() ? JSON.parse(text) : {};
  } catch {
    throw new DriveApiError(
      'HTTP 422: The linked Google Drive file returned non-JSON content. Confirm the File ID points to a KinLedger JSON file.',
      422
    );
  }

  const normalized = normalizeLedgerData(parsed);
  saveCachedLedger(normalized);
  return normalized;
}

/**
 * Pull-before-write merge: always fetches the newest raw JSON from Google Drive (bypassing cache),
 * applies the atomic mutation on top of the fresh remote state, losslessly merges ONLY changed
 * fields/records back onto the raw remote JSON (preserving all unrecognized Android fields),
 * and writes back via media PATCH.
 */
export async function pushLedgerWithMerge(
  fileId: string,
  accessToken: string,
  applyMutation: (latestRemote: KinLedgerData) => KinLedgerData
): Promise<KinLedgerData> {
  // Step 1: Pull fresh remote version directly from Google Drive (no stale cache)
  const latestRemote = await pullLedgerFromDrive(fileId, accessToken);

  // Step 2: Apply mutation onto fresh remote snapshot
  const merged = applyMutation(latestRemote);

  // Step 3: Losslessly serialize changes back onto the untouched raw remote JSON
  const outgoingRawJson = serializeMergedLedger(latestRemote, merged);

  // Step 4: Push merged raw JSON directly back to Google Drive
  const uploadRes = await fetch(
    `https://www.googleapis.com/upload/drive/v3/files/${encodeURIComponent(
      fileId
    )}?uploadType=media&supportsAllDrives=true`,
    {
      method: 'PATCH',
      cache: 'no-store',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json; charset=UTF-8',
        'Cache-Control': 'no-cache, no-store, max-age=0',
      },
      body: JSON.stringify(outgoingRawJson, null, 2),
    }
  );

  if (!uploadRes.ok) {
    throw await buildDriveApiError(uploadRes, 'save changes to Google Drive', fileId);
  }

  // Step 5: Re-normalize from the exact written JSON so in-memory state matches Drive 1:1
  const finalized = normalizeLedgerData(outgoingRawJson);
  saveCachedLedger(finalized);
  return finalized;
}

/**
 * Creates a genuinely empty KinLedger JSON file in the user's Google Drive
 * (containing ONLY the signed-in Google user as founding member, zero fake/sample entries or default categories).
 */
export async function createEmptyLedgerOnDrive(
  accessToken: string,
  creatorEmail: string,
  creatorName: string,
  householdName: string,
  currency: string
): Promise<{ fileId: string; ledger: KinLedgerData }> {
  const nowIso = new Date().toISOString();
  const cleanEmail = creatorEmail.trim().toLowerCase();
  const cleanName = creatorName.trim() || cleanEmail || 'Household Member';
  const foundingMemberId = generateId('mem');

  const emptyLedgerPayload: KinLedgerData = {
    schemaVersion: 1,
    householdName: householdName.trim() || 'KinLedger Household',
    currency: currency.trim().toUpperCase() || 'USD',
    ownerEmail: cleanEmail,
    updatedAt: nowIso,
    members: [
      {
        id: foundingMemberId,
        name: cleanName,
        email: cleanEmail,
        role: 'ADMIN',
        passwordHash: null,
        inviteStatus: 'INVITED',
        openingCarryOver: 0,
        createdAt: nowIso,
        updatedAt: nowIso,
      },
    ],
    categories: [],
    budgets: [],
    expenses: [],
    salaries: [],
    jointContributions: [],
    investments: [],
    settlements: [],
    auditLogs: [
      {
        id: generateId('aud'),
        timestamp: nowIso,
        actorEmail: cleanEmail,
        actorName: cleanName,
        action: 'LEDGER_INITIALIZED',
        entityType: 'LEDGER',
        entityId: foundingMemberId,
        summary: `Initialized empty KinLedger file for ${householdName.trim() || 'KinLedger Household'}`,
        before: null,
        after: { householdName: householdName.trim() || 'KinLedger Household', currency },
      },
    ],
  };

  const boundary = `kinledger_${Date.now()}`;
  const metadata = {
    name: 'kinledger-shared.json',
    mimeType: 'application/json',
  };

  const multipartBody =
    `--${boundary}\r\n` +
    `Content-Type: application/json; charset=UTF-8\r\n\r\n` +
    `${JSON.stringify(metadata)}\r\n` +
    `--${boundary}\r\n` +
    `Content-Type: application/json; charset=UTF-8\r\n\r\n` +
    `${JSON.stringify(emptyLedgerPayload, null, 2)}\r\n` +
    `--${boundary}--`;

  const res = await fetch(
    'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name&supportsAllDrives=true',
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
    throw await buildDriveApiError(res, 'create KinLedger file');
  }

  const created = await res.json();
  if (!created?.id) {
    throw new DriveApiError('HTTP 500: Google Drive did not return a file ID for the new ledger.', 500);
  }

  const normalized = normalizeLedgerData(emptyLedgerPayload);
  saveLinkedFileId(created.id);
  saveCachedLedger(normalized);
  return { fileId: created.id, ledger: normalized };
}
