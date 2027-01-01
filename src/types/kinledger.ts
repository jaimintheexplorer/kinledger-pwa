export type InviteStatus = 'RECORD_ONLY' | 'INVITED' | 'PENDING' | 'ACTIVE' | 'DISABLED';
export type ExpenseScope = 'JOINT' | 'PERSONAL';
export type SalaryStatus = 'CREDITED' | 'SCHEDULED';

export interface Member {
  id: string;
  name: string;
  /** Optional email address; empty string when member is tracked purely for record-keeping */
  email: string;
  role?: 'ADMIN' | 'MEMBER';
  passwordHash: string | null;
  inviteStatus: InviteStatus;
  /** Optional default post-tax monthly salary used as fallback when no salary entry exists for a month */
  monthlyNetSalary?: number;
  /** Optional default tax rate percentage (0-100) for post-tax normalization */
  defaultTaxRatePct?: number;
  /** Optional opening carry-over balance for joint share */
  openingCarryOver?: number;
  createdAt?: string;
  updatedAt?: string;
  [key: string]: unknown;
}

export interface CategoryItem {
  id: string;
  name: string;
  scope: ExpenseScope;
  /** Optional default/recurring monthly budget stored directly on the category */
  budget?: number;
  /** Optional per-month budget map (YYYY-MM -> amount) stored on the category */
  monthlyBudgets?: Record<string, number>;
  isDeleted?: boolean;
  sortOrder?: number;
  updatedAt?: string;
  [key: string]: unknown;
}

export interface CategoryBudget {
  id: string;
  category: string;
  categoryId?: string;
  scope: ExpenseScope;
  /** YYYY-MM or 'DEFAULT' for recurring monthly budget */
  month: string;
  amount: number;
  updatedAt?: string;
  [key: string]: unknown;
}

export interface Expense {
  id: string;
  date: string; // YYYY-MM-DD
  amount: number;
  category: string;
  categoryId?: string;
  scope: ExpenseScope;
  /** Member ID who paid, or 'JOINT_ACCOUNT' when paid from the shared household account */
  paidByMemberId: string;
  /** For personal expenses or direct IOUs paid on behalf of another member */
  forMemberId?: string;
  /** Optional explicit per-member split overrides (memberId -> amount) */
  customSplits?: Record<string, number>;
  description: string;
  notes?: string;
  isDeleted?: boolean;
  deletedAt?: string | null;
  deletedBy?: string | null;
  createdBy?: string;
  createdAt: string;
  updatedAt: string;
  [key: string]: unknown;
}

export interface SalaryEntry {
  id: string;
  memberId: string;
  month: string; // YYYY-MM
  date?: string; // YYYY-MM-DD
  grossAmount?: number;
  taxRatePct?: number;
  /** Normalized post-tax net salary amount */
  postTaxAmount: number;
  status: SalaryStatus;
  note?: string;
  isDeleted?: boolean;
  createdAt?: string;
  updatedAt: string;
  [key: string]: unknown;
}

export interface JointContribution {
  id: string;
  memberId: string;
  date: string; // YYYY-MM-DD
  month?: string; // YYYY-MM
  amount: number;
  note?: string;
  isDeleted?: boolean;
  createdAt?: string;
  updatedAt: string;
  [key: string]: unknown;
}

export interface InvestmentEntry {
  id: string;
  memberId: string;
  date: string; // YYYY-MM-DD
  amount: number;
  assetType: string; // e.g., Index Fund, 401k, Treasury, Crypto, Cash
  accountName?: string;
  note?: string;
  isDeleted?: boolean;
  createdAt?: string;
  updatedAt: string;
  [key: string]: unknown;
}

export interface Settlement {
  id: string;
  date: string; // YYYY-MM-DD
  fromMemberId: string;
  /** Recipient Member ID or 'JOINT_ACCOUNT' */
  toMemberId: string;
  amount: number;
  note?: string;
  isDeleted?: boolean;
  createdBy?: string;
  createdAt: string;
  updatedAt: string;
  [key: string]: unknown;
}

export type AuditAction =
  | 'MEMBER_ACTIVATED'
  | 'MEMBER_UPDATED'
  | 'EXPENSE_CREATED'
  | 'EXPENSE_UPDATED'
  | 'EXPENSE_SOFT_DELETED'
  | 'EXPENSE_RESTORED'
  | 'SETTLEMENT_CREATED'
  | 'SETTLEMENT_DELETED'
  | 'SALARY_SAVED'
  | 'CONTRIBUTION_SAVED'
  | 'INVESTMENT_SAVED'
  | 'BUDGET_SAVED'
  | 'LEDGER_INITIALIZED'
  | string;

export interface AuditLogEntry {
  id: string;
  timestamp: string;
  actorEmail: string;
  actorName: string;
  action: AuditAction;
  entityType: string;
  entityId: string;
  summary: string;
  before: Record<string, unknown> | null;
  after: Record<string, unknown> | null;
  [key: string]: unknown;
}

export interface KinLedgerData {
  schemaVersion: number;
  householdName: string;
  currency: string;
  ownerEmail?: string;
  updatedAt: string;
  members: Member[];
  categories: CategoryItem[];
  budgets: CategoryBudget[];
  expenses: Expense[];
  salaries: SalaryEntry[];
  jointContributions: JointContribution[];
  investments: InvestmentEntry[];
  settlements: Settlement[];
  auditLogs: AuditLogEntry[];
  [key: string]: unknown;
}

export const JOINT_ACCOUNT_ID = 'JOINT_ACCOUNT';

export type NavTab = 'home' | 'expenses' | 'add' | 'members' | 'settings';

export interface PendingDriveWrite {
  title: string;
  description: string;
  details?: string[];
  confirmLabel?: string;
  destructive?: boolean;
  mutate: (latestRemote: KinLedgerData) => KinLedgerData;
  onSuccess?: (merged: KinLedgerData) => void;
}
