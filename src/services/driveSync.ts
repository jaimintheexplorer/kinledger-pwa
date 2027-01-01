import {
  AuditLogEntry,
  CategoryBudget,
  Expense,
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

export function saveCachedLedger(data: KinLedgerData): void {
  try {
    localStorage.setItem(CACHED_LEDGER_KEY, JSON.stringify(data));
    localStorage.setItem(LAST_SYNCED_KEY, new Date().toISOString());
  } catch {
    // Ignore storage quota errors gracefully
  }
}

export function getLastSyncedAt(): string | null {
  return localStorage.getItem(LAST_SYNCED_KEY);
}

/**
 * Normalizes incoming Android / PWA JSON into the structured KinLedgerData shape
 * while strictly preserving all unknown top-level and item-level keys.
 */
export function normalizeLedgerData(raw: unknown): KinLedgerData {
  const obj = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;

  const rawMembers = Array.isArray(obj.members) ? obj.members : [];
  const members: Member[] = rawMembers.map((m) => {
    const rec = (m && typeof m === 'object' ? m : {}) as Record<string, unknown>;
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
      id: String(rec.id || generateId('mem')),
      name: String(rec.name || rec.displayName || cleanEmail || 'Member'),
      email: cleanEmail,
      role: normalizedRole,
      passwordHash: hasPassword ? (rawHash as string) : null,
      inviteStatus: normalizedStatus,
      monthlyNetSalary: typeof rec.monthlyNetSalary === 'number' ? rec.monthlyNetSalary : undefined,
      defaultTaxRatePct: typeof rec.defaultTaxRatePct === 'number' ? rec.defaultTaxRatePct : undefined,
      openingCarryOver: typeof rec.openingCarryOver === 'number' ? rec.openingCarryOver : 0,
      updatedAt: typeof rec.updatedAt === 'string' ? rec.updatedAt : undefined,
    };
  });

  const rawBudgets = Array.isArray(obj.budgets) ? obj.budgets : [];
  const budgets: CategoryBudget[] = rawBudgets.map((b) => {
    const rec = (b && typeof b === 'object' ? b : {}) as Record<string, unknown>;
    const rawScope = String(rec.scope || (rec.isJoint === false ? 'PERSONAL' : 'JOINT')).toUpperCase();
    return {
      ...rec,
      id: String(rec.id || generateId('bud')),
      category: String(rec.category || rec.name || 'Uncategorized'),
      scope: rawScope === 'PERSONAL' ? 'PERSONAL' : 'JOINT',
      month: String(rec.month || 'DEFAULT'),
      amount: Number(rec.amount ?? rec.budgeted ?? 0) || 0,
      updatedAt: typeof rec.updatedAt === 'string' ? rec.updatedAt : undefined,
    };
  });

  const rawExpenses = Array.isArray(obj.expenses) ? obj.expenses : [];
  const expenses: Expense[] = rawExpenses.map((e) => {
    const rec = (e && typeof e === 'object' ? e : {}) as Record<string, unknown>;
    const rawScope = String(rec.scope || (rec.isJoint === false ? 'PERSONAL' : 'JOINT')).toUpperCase();
    const nowIso = new Date().toISOString();
    return {
      ...rec,
      id: String(rec.id || generateId('exp')),
      date: String(rec.date || nowIso.slice(0, 10)).slice(0, 10),
      amount: Number(rec.amount ?? 0) || 0,
      category: String(rec.category || 'General'),
      scope: rawScope === 'PERSONAL' ? 'PERSONAL' : 'JOINT',
      paidByMemberId: String(rec.paidByMemberId || rec.paidBy || 'JOINT_ACCOUNT'),
      forMemberId: typeof rec.forMemberId === 'string' ? rec.forMemberId : undefined,
      description: String(rec.description || rec.title || rec.merchant || rec.category || ''),
      notes: typeof rec.notes === 'string' ? rec.notes : undefined,
      isDeleted: Boolean(rec.isDeleted ?? rec.deleted ?? false),
      deletedAt: typeof rec.deletedAt === 'string' ? rec.deletedAt : null,
      deletedBy: typeof rec.deletedBy === 'string' ? rec.deletedBy : null,
      createdAt: typeof rec.createdAt === 'string' ? rec.createdAt : nowIso,
      updatedAt: typeof rec.updatedAt === 'string' ? rec.updatedAt : nowIso,
    };
  });

  const rawSalaries = Array.isArray(obj.salaries) ? obj.salaries : [];
  const salaries: SalaryEntry[] = rawSalaries.map((s) => {
    const rec = (s && typeof s === 'object' ? s : {}) as Record<string, unknown>;
    const gross = typeof rec.grossAmount === 'number' ? rec.grossAmount : undefined;
    const taxRate = typeof rec.taxRatePct === 'number' ? rec.taxRatePct : undefined;
    const explicitNet =
      typeof rec.postTaxAmount === 'number'
        ? rec.postTaxAmount
        : typeof rec.netAmount === 'number'
        ? rec.netAmount
        : undefined;
    const postTaxAmount =
      explicitNet !== undefined
        ? explicitNet
        : gross !== undefined
        ? gross * (1 - (taxRate ?? 0) / 100)
        : 0;
    const rawStatus = String(rec.status || (rec.isCredited === false ? 'SCHEDULED' : 'CREDITED')).toUpperCase();
    return {
      ...rec,
      id: String(rec.id || generateId('sal')),
      memberId: String(rec.memberId || ''),
      month: String(rec.month || String(rec.date || '').slice(0, 7)),
      date: typeof rec.date === 'string' ? rec.date.slice(0, 10) : undefined,
      grossAmount: gross,
      taxRatePct: taxRate,
      postTaxAmount: Number(postTaxAmount) || 0,
      status: rawStatus === 'SCHEDULED' ? 'SCHEDULED' : 'CREDITED',
      isDeleted: Boolean(rec.isDeleted ?? false),
      updatedAt: typeof rec.updatedAt === 'string' ? rec.updatedAt : new Date().toISOString(),
    };
  });

  const rawContributions = Array.isArray(obj.jointContributions)
    ? obj.jointContributions
    : Array.isArray(obj.contributions)
    ? obj.contributions
    : [];
  const jointContributions: JointContribution[] = rawContributions.map((c) => {
    const rec = (c && typeof c === 'object' ? c : {}) as Record<string, unknown>;
    const dateStr = String(rec.date || new Date().toISOString().slice(0, 10)).slice(0, 10);
    return {
      ...rec,
      id: String(rec.id || generateId('con')),
      memberId: String(rec.memberId || ''),
      date: dateStr,
      month: String(rec.month || dateStr.slice(0, 7)),
      amount: Number(rec.amount ?? 0) || 0,
      note: typeof rec.note === 'string' ? rec.note : undefined,
      isDeleted: Boolean(rec.isDeleted ?? false),
      updatedAt: typeof rec.updatedAt === 'string' ? rec.updatedAt : new Date().toISOString(),
    };
  });

  const rawInvestments = Array.isArray(obj.investments) ? obj.investments : [];
  const investments: InvestmentEntry[] = rawInvestments.map((inv) => {
    const rec = (inv && typeof inv === 'object' ? inv : {}) as Record<string, unknown>;
    return {
      ...rec,
      id: String(rec.id || generateId('inv')),
      memberId: String(rec.memberId || ''),
      date: String(rec.date || new Date().toISOString().slice(0, 10)).slice(0, 10),
      amount: Number(rec.amount ?? 0) || 0,
      assetType: String(rec.assetType || rec.category || 'Investment'),
      accountName: typeof rec.accountName === 'string' ? rec.accountName : undefined,
      note: typeof rec.note === 'string' ? rec.note : undefined,
      isDeleted: Boolean(rec.isDeleted ?? false),
      updatedAt: typeof rec.updatedAt === 'string' ? rec.updatedAt : new Date().toISOString(),
    };
  });

  const rawSettlements = Array.isArray(obj.settlements) ? obj.settlements : [];
  const settlements: Settlement[] = rawSettlements.map((st) => {
    const rec = (st && typeof st === 'object' ? st : {}) as Record<string, unknown>;
    const nowIso = new Date().toISOString();
    return {
      ...rec,
      id: String(rec.id || generateId('set')),
      date: String(rec.date || nowIso.slice(0, 10)).slice(0, 10),
      fromMemberId: String(rec.fromMemberId || rec.from || ''),
      toMemberId: String(rec.toMemberId || rec.to || ''),
      amount: Number(rec.amount ?? 0) || 0,
      note: typeof rec.note === 'string' ? rec.note : undefined,
      isDeleted: Boolean(rec.isDeleted ?? false),
      createdAt: typeof rec.createdAt === 'string' ? rec.createdAt : nowIso,
      updatedAt: typeof rec.updatedAt === 'string' ? rec.updatedAt : nowIso,
    };
  });

  const rawAuditLogs = Array.isArray(obj.auditLogs)
    ? obj.auditLogs
    : Array.isArray(obj.auditLog)
    ? obj.auditLog
    : [];
  const auditLogs: AuditLogEntry[] = rawAuditLogs.map((a) => {
    const rec = (a && typeof a === 'object' ? a : {}) as Record<string, unknown>;
    return {
      ...rec,
      id: String(rec.id || generateId('aud')),
      timestamp: String(rec.timestamp || new Date().toISOString()),
      actorEmail: String(rec.actorEmail || ''),
      actorName: String(rec.actorName || rec.actorEmail || 'Member'),
      action: String(rec.action || 'UPDATED'),
      entityType: String(rec.entityType || 'LEDGER'),
      entityId: String(rec.entityId || ''),
      summary: String(rec.summary || ''),
      before: (rec.before && typeof rec.before === 'object' ? rec.before : null) as Record<string, unknown> | null,
      after: (rec.after && typeof rec.after === 'object' ? rec.after : null) as Record<string, unknown> | null,
    };
  });

  return {
    ...obj,
    schemaVersion: Number(obj.schemaVersion ?? 1) || 1,
    householdName: String(obj.householdName || 'KinLedger Household'),
    currency: String(obj.currency || 'USD'),
    ownerEmail: typeof obj.ownerEmail === 'string' ? obj.ownerEmail.trim().toLowerCase() : undefined,
    updatedAt: typeof obj.updatedAt === 'string' ? obj.updatedAt : new Date().toISOString(),
    members,
    budgets,
    expenses,
    salaries,
    jointContributions,
    investments,
    settlements,
    auditLogs,
  };
}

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
    headers: { Authorization: `Bearer ${accessToken}` },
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
      headers: { Authorization: `Bearer ${accessToken}` },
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
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Cache-Control': 'no-cache',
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
 * Pull-before-write merge: always fetches the newest remote JSON from Google Drive,
 * applies the atomic mutation on top of the fresh remote state, and writes back via media PATCH.
 */
export async function pushLedgerWithMerge(
  fileId: string,
  accessToken: string,
  applyMutation: (latestRemote: KinLedgerData) => KinLedgerData
): Promise<KinLedgerData> {
  // Step 1: Pull latest remote version before writing to prevent clobbering Android/other devices
  const latestRemote = await pullLedgerFromDrive(fileId, accessToken);

  // Step 2: Apply mutation onto fresh remote snapshot
  const merged = applyMutation(latestRemote);
  merged.updatedAt = new Date().toISOString();

  // Deduplicate audit logs by id, sorted newest first
  const seenAuditIds = new Set<string>();
  merged.auditLogs = [...merged.auditLogs]
    .sort((a, b) => b.timestamp.localeCompare(a.timestamp))
    .filter((entry) => {
      if (seenAuditIds.has(entry.id)) return false;
      seenAuditIds.add(entry.id);
      return true;
    });

  // Step 3: Push merged JSON directly back to Google Drive
  const uploadRes = await fetch(
    `https://www.googleapis.com/upload/drive/v3/files/${encodeURIComponent(
      fileId
    )}?uploadType=media&supportsAllDrives=true`,
    {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json; charset=UTF-8',
      },
      body: JSON.stringify(merged, null, 2),
    }
  );

  if (!uploadRes.ok) {
    throw await buildDriveApiError(uploadRes, 'save changes to Google Drive', fileId);
  }

  saveCachedLedger(merged);
  return merged;
}

/**
 * Creates a genuinely empty KinLedger JSON file in the user's Google Drive
 * (containing ONLY the signed-in Google user as founding member, zero fake/sample entries).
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

  const emptyLedger: KinLedgerData = {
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
    `${JSON.stringify(emptyLedger, null, 2)}\r\n` +
    `--${boundary}--`;

  const res = await fetch(
    'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name&supportsAllDrives=true',
    {
      method: 'POST',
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

  saveLinkedFileId(created.id);
  saveCachedLedger(emptyLedger);
  return { fileId: created.id, ledger: emptyLedger };
}
