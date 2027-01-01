// ============================================================================
// KinLedger Workspace Schema v6 — Exact Mirror of Android kinledger_workspace.json
// ============================================================================

export const CURRENT_SCHEMA_VERSION = 6;
export const PAYMENT_SOURCE_JOINT_POOL = 'JOINT_POOL';
export const INVITE_STATUS_ACTIVE = 'ACTIVE' as const;
export const INVITE_STATUS_PENDING = 'PENDING' as const;
export const DRIVE_WORKSPACE_FILENAME = 'kinledger_workspace.json';

export type CategoryScope = 'JOINT' | 'PERSONAL';
export type PaymentMethod =
  | 'AUTO_PAY'
  | 'DEBIT_CARD'
  | 'CREDIT_CARD'
  | 'CASH'
  | 'BANK_TRANSFER';
export type TransactionStatus = 'PAID' | 'PENDING' | 'SCHEDULED';
export type MemberRole = 'EARNER' | 'DEPENDENT';
export type SalaryTaxMode = 'POST_TAX' | 'PRE_TAX';
export type InviteStatus = 'ACTIVE' | 'PENDING';
export type AuditEntityType =
  | 'TRANSACTION'
  | 'BUDGET'
  | 'MEMBER'
  | 'INVESTMENT'
  | 'SETTLEMENT'
  | 'SETTINGS';
export type AuditAction = 'CREATE' | 'UPDATE' | 'DELETE' | 'RESTORE';
export type ThemeMode = 'LIGHT' | 'DARK' | 'SYSTEM';

export const PAYMENT_METHODS: readonly PaymentMethod[] = [
  'AUTO_PAY',
  'DEBIT_CARD',
  'CREDIT_CARD',
  'CASH',
  'BANK_TRANSFER',
] as const;

export const TRANSACTION_STATUSES: readonly TransactionStatus[] = [
  'PAID',
  'PENDING',
  'SCHEDULED',
] as const;

export interface WorkspaceSettings {
  currencyCode: string;
  currencySymbol: string;
  nearLimitThresholdPercent: number;
  showJointExpenses: boolean;
  showPersonalExpenses: boolean;
  themeMode: ThemeMode;
  lastModifiedAt: string;
  [key: string]: unknown;
}

export interface HouseholdMember {
  id: string;
  name: string;
  /** Lowercase trimmed email. Blank "" = record-only member */
  email: string;
  isAdmin: boolean;
  passwordHash: string | null;
  inviteStatus: InviteStatus;
  role: MemberRole;
  grossMonthlyIncome: number;
  netTakeHomePay: number;
  salaryTaxMode: SalaryTaxMode;
  estimatedTaxRatePercent: number;
  financialProfile: string;
  avatarColorHex: string;
  isActive: boolean;
  lastModifiedAt: string;
  [key: string]: unknown;
}

export interface ExpenseCategory {
  id: string;
  name: string;
  scope: CategoryScope;
  ownerMemberId: string | null;
  iconKey: string;
  isArchived: boolean;
  lastModifiedAt: string;
  [key: string]: unknown;
}

export interface MonthlyBudget {
  /** Composite key: "$monthKey::$categoryId" */
  id: string;
  monthKey: string; // yyyy-MM
  categoryId: string;
  allocatedAmount: number;
  lastModifiedBy: string;
  lastModifiedByName: string;
  lastModifiedAt: string;
  [key: string]: unknown;
}

export interface ExpectedSalaryRecord {
  /** Composite key: "$effectiveFromMonth::$memberId" */
  id: string;
  memberId: string;
  effectiveFromMonth: string; // yyyy-MM
  expectedMonthlySalary: number;
  salaryTaxMode: SalaryTaxMode;
  estimatedTaxRatePercent: number;
  note: string;
  lastModifiedBy: string;
  lastModifiedByName: string;
  lastModifiedAt: string;
  [key: string]: unknown;
}

export interface MonthlySalaryCredit {
  /** Composite key: "$monthKey::$memberId" */
  id: string;
  monthKey: string; // yyyy-MM
  memberId: string;
  creditedAmount: number;
  note: string;
  lastModifiedBy: string;
  lastModifiedByName: string;
  lastModifiedAt: string;
  [key: string]: unknown;
}

export interface MonthlyJointContribution {
  /** Composite key: "$monthKey::$memberId" */
  id: string;
  monthKey: string; // yyyy-MM
  memberId: string;
  contributedAmount: number;
  note: string;
  lastModifiedBy: string;
  lastModifiedByName: string;
  lastModifiedAt: string;
  [key: string]: unknown;
}

export interface Transaction {
  id: string;
  date: string; // yyyy-MM-dd
  monthKey: string; // yyyy-MM
  description: string;
  categoryId: string;
  /** "JOINT_POOL" or a HouseholdMember.id */
  paymentSourceId: string;
  amount: number;
  paymentMethod: PaymentMethod;
  status: TransactionStatus;
  remark: string;
  createdBy: string;
  createdByName: string;
  createdAt: string;
  lastModifiedBy: string;
  lastModifiedByName: string;
  lastModifiedAt: string;
  isDeleted: boolean;
  [key: string]: unknown;
}

export interface InvestmentPlan {
  id: string;
  memberId: string;
  name: string;
  category: string;
  monthlyTarget: number;
  isArchived: boolean;
  lastModifiedAt: string;
  [key: string]: unknown;
}

export interface InvestmentContribution {
  id: string;
  investmentId: string;
  memberId: string;
  date: string; // yyyy-MM-dd
  monthKey: string; // yyyy-MM
  amount: number;
  note: string;
  createdBy: string;
  createdByName: string;
  createdAt: string;
  lastModifiedAt: string;
  [key: string]: unknown;
}

export interface DebtSettlement {
  id: string;
  payerId: string;
  receiverId: string;
  amount: number;
  date: string; // yyyy-MM-dd
  note: string;
  createdBy: string;
  createdByName: string;
  createdAt: string;
  lastModifiedAt: string;
  [key: string]: unknown;
}

export interface FieldDiff {
  field: string;
  oldValue: string;
  newValue: string;
}

export interface AuditLogEntry {
  id: string;
  timestamp: string; // ISO-8601 UTC
  actorId: string;
  actorName: string;
  entityType: AuditEntityType;
  entityId: string;
  entitySummary: string;
  action: AuditAction;
  changes: FieldDiff[];
  note: string;
  [key: string]: unknown;
}

export interface WorkspaceSnapshot {
  schemaVersion: number;
  exportedAt: string;
  settings: WorkspaceSettings;
  members: HouseholdMember[];
  categories: ExpenseCategory[];
  budgets: MonthlyBudget[];
  expectedSalaries: ExpectedSalaryRecord[];
  salaryCredits: MonthlySalaryCredit[];
  jointContributions: MonthlyJointContribution[];
  transactions: Transaction[];
  investments: InvestmentPlan[];
  investmentContributions: InvestmentContribution[];
  debtSettlements: DebtSettlement[];
  auditLogs: AuditLogEntry[];
  [key: string]: unknown;
}

export interface LoadedWorkspaceResult {
  snapshot: WorkspaceSnapshot;
  warnings: string[];
  fileName?: string;
}

export type NavTab = 'home' | 'expenses' | 'add' | 'members' | 'settings';

export interface PendingDriveWrite {
  title: string;
  description: string;
  details?: string[];
  confirmLabel?: string;
  destructive?: boolean;
  /** Produces the next local WorkspaceSnapshot to merge with latest remote via WorkspaceMerger */
  mutate: (latestRemote: WorkspaceSnapshot) => WorkspaceSnapshot;
  onSuccess?: (merged: WorkspaceSnapshot) => void;
}

/**
 * Formats current time as ISO-8601 UTC without fractional seconds: yyyy-MM-dd'T'HH:mm:ss'Z'
 * Matches Android wire format so lexicographic LWW comparison is exact.
 */
export function nowUtcIso(): string {
  return new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');
}
