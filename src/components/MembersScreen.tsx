import React, { useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Copy,
  HandCoins,
  Mail,
  Pencil,
  Plus,
  Send,
  Share2,
  UserPlus,
  X,
} from 'lucide-react';
import {
  AuditLogEntry,
  DebtSettlement,
  ExpectedSalaryRecord,
  ExpenseCategory,
  FieldDiff,
  HouseholdMember,
  INVITE_STATUS_ACTIVE,
  INVITE_STATUS_PENDING,
  InvestmentContribution,
  InvestmentPlan,
  MemberRole,
  MonthlyJointContribution,
  MonthlySalaryCredit,
  PendingDriveWrite,
  SalaryTaxMode,
  WorkspaceSnapshot,
  nowUtcIso,
} from '../types/kinledger';
import {
  DebtCell,
  MemberDurationFilter,
  computeDebtMatrix,
  computeMemberProfile,
  formatCurrency,
  getCurrentMonthISO,
  getDynamicMonthOptions,
  getMemberStaticPostTaxBasis,
  getTodayLocalISO,
  isFutureDate,
} from '../utils/finance';
import { generateId } from '../utils/crypto';
import {
  buildInviteEmailBody,
  buildInviteMailtoUrl,
  buildInviteUrl,
  isMemberAdmin,
} from '../utils/invite';

interface MembersScreenProps {
  workspace: WorkspaceSnapshot;
  activeMember: HouseholdMember;
  linkedFileId: string;
  selectedMonth: string;
  onSelectMonth: (month: string) => void;
  onRequestDriveWrite: (write: PendingDriveWrite) => void;
  onRequestGrantDriveAccess: (member: HouseholdMember) => void;
}

type MembersSubView = 'profile' | 'debts' | 'roster';
type QuickModalMode =
  | 'salary_credit'
  | 'expected_salary'
  | 'joint_contribution'
  | 'investment_plan'
  | 'investment_contrib'
  | 'member'
  | null;

const AVATAR_PALETTE = ['#4F46E5', '#0D9488', '#D97706', '#DC2626', '#7C3AED', '#2563EB'];

export const MembersScreen: React.FC<MembersScreenProps> = ({
  workspace,
  activeMember,
  linkedFileId,
  selectedMonth,
  onSelectMonth,
  onRequestDriveWrite,
  onRequestGrantDriveAccess,
}) => {
  const { currencyCode, currencySymbol } = workspace.settings;
  const fmt = (val: number) => formatCurrency(val, currencyCode, currencySymbol);

  const [subView, setSubView] = useState<MembersSubView>('profile');
  const isAdmin = useMemo(() => isMemberAdmin(workspace, activeMember), [workspace, activeMember]);
  const liveInviteUrl = useMemo(() => buildInviteUrl(linkedFileId), [linkedFileId]);
  const activeMembers = useMemo(
    () => workspace.members.filter((m) => m.isActive),
    [workspace.members]
  );

  const [selectedMemberId, setSelectedMemberId] = useState<string>(activeMember.id);
  const [duration, setDuration] = useState<MemberDurationFilter>('selected_month');
  const [selectedYear, setSelectedYear] = useState<number>(
    Number(selectedMonth.slice(0, 4)) || Number(getCurrentMonthISO().slice(0, 4))
  );
  const [showCarryOverDetail, setShowCarryOverDetail] = useState(false);

  // Swipeable 3-card deck for Member Profile
  const deckRef = useRef<HTMLDivElement>(null);
  const [activeCardIdx, setActiveCardIdx] = useState(0);

  // Debt settlement & breakdown modals
  const [breakdownCell, setBreakdownCell] = useState<DebtCell | null>(null);
  const [showSettleModal, setShowSettleModal] = useState(false);
  const [settlePayerId, setSettlePayerId] = useState(activeMember.id);
  const [settleReceiverId, setSettleReceiverId] = useState('');
  const [settleAmount, setSettleAmount] = useState('');
  const [settleDate, setSettleDate] = useState(getTodayLocalISO());
  const [settleNote, setSettleNote] = useState('');
  const [settleError, setSettleError] = useState<string | null>(null);

  // Quick-action / member modals
  const [quickMode, setQuickMode] = useState<QuickModalMode>(null);
  const [quickError, setQuickError] = useState<string | null>(null);

  // Shared numeric / date / note inputs
  const [recAmount, setRecAmount] = useState('');
  const [recMonth, setRecMonth] = useState(selectedMonth);
  const [recDate, setRecDate] = useState(getTodayLocalISO());
  const [recTaxMode, setRecTaxMode] = useState<SalaryTaxMode>('POST_TAX');
  const [recTaxRate, setRecTaxRate] = useState('0');
  const [recNote, setRecNote] = useState('');

  // Investment plan / contrib inputs
  const [planName, setPlanName] = useState('');
  const [planCategory, setPlanCategory] = useState('');
  const [planTarget, setPlanTarget] = useState('');
  const [selectedPlanId, setSelectedPlanId] = useState('');

  // Member create/edit inputs
  const [editingMember, setEditingMember] = useState<HouseholdMember | null>(null);
  const [memberName, setMemberName] = useState('');
  const [memberEmail, setMemberEmail] = useState('');
  const [memberRole, setMemberRole] = useState<MemberRole>('EARNER');
  const [memberIsAdmin, setMemberIsAdmin] = useState(false);
  const [memberTaxMode, setMemberTaxMode] = useState<SalaryTaxMode>('POST_TAX');
  const [memberGrossIncome, setMemberGrossIncome] = useState('');
  const [memberNetPay, setMemberNetPay] = useState('');
  const [memberTaxRate, setMemberTaxRate] = useState('0');
  const [memberProfileNote, setMemberProfileNote] = useState('');
  const [memberColor, setMemberColor] = useState(AVATAR_PALETTE[0]);

  // Invite modal
  const [inviteModalMember, setInviteModalMember] = useState<HouseholdMember | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const effectiveMemberId = useMemo(() => {
    if (activeMembers.some((m) => m.id === selectedMemberId)) return selectedMemberId;
    return activeMembers[0]?.id || activeMember.id;
  }, [activeMembers, selectedMemberId, activeMember.id]);

  const monthOptions = useMemo(() => getDynamicMonthOptions(workspace), [workspace]);
  const yearOptions = useMemo(() => {
    const years = new Set<number>([Number(getCurrentMonthISO().slice(0, 4)), selectedYear]);
    for (const m of monthOptions) years.add(Number(m.month.slice(0, 4)));
    return Array.from(years).sort((a, b) => b - a);
  }, [monthOptions, selectedYear]);

  const profile = useMemo(
    () => computeMemberProfile(workspace, effectiveMemberId, duration, selectedMonth, selectedYear),
    [workspace, effectiveMemberId, duration, selectedMonth, selectedYear]
  );

  const debtMatrix = useMemo(() => computeDebtMatrix(workspace), [workspace]);

  const memberNameById = (id: string) =>
    workspace.members.find((m) => m.id === id)?.name || id;

  const handleDeckScroll = () => {
    const el = deckRef.current;
    if (!el) return;
    const first = el.firstElementChild as HTMLElement | null;
    if (!first) return;
    const idx = Math.round(el.scrollLeft / (first.offsetWidth + 12));
    setActiveCardIdx(Math.max(0, Math.min(2, idx)));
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

  const openSettleModalWithDefaults = (payerId?: string, receiverId?: string, suggestedAmt?: number) => {
    setSettleError(null);
    const defaultPayer = payerId || activeMember.id;
    const otherMember = activeMembers.find((m) => m.id !== defaultPayer);
    setSettlePayerId(defaultPayer);
    setSettleReceiverId(receiverId || otherMember?.id || '');
    setSettleAmount(suggestedAmt && suggestedAmt > 0 ? suggestedAmt.toFixed(2) : '');
    setSettleDate(getTodayLocalISO());
    setSettleNote('');
    setShowSettleModal(true);
  };

  const handleSubmitSettlement = (e: React.FormEvent) => {
    e.preventDefault();
    setSettleError(null);
    const amt = Number(settleAmount);
    if (!Number.isFinite(amt) || amt <= 0) {
      setSettleError('Enter a valid settlement amount greater than 0.');
      return;
    }
    if (!settlePayerId || !settleReceiverId || settlePayerId === settleReceiverId) {
      setSettleError('Payer and receiver must be two different household members.');
      return;
    }
    if (isFutureDate(settleDate)) {
      setSettleError(`Future-dated settlements are blocked. Use ${getTodayLocalISO()} or earlier.`);
      return;
    }

    const newId = generateId('stl');
    onRequestDriveWrite({
      title: 'Record Debt Settlement',
      description: `Record ${memberNameById(settlePayerId)} paying ${memberNameById(
        settleReceiverId
      )} in kinledger_workspace.json.`,
      details: [
        `Amount: ${fmt(amt)}`,
        `Date: ${settleDate}${settleNote.trim() ? ` · ${settleNote.trim()}` : ''}`,
      ],
      confirmLabel: 'Confirm Settlement',
      mutate: (remote) => {
        const nowUtc = nowUtcIso();
        const entry: DebtSettlement = {
          id: newId,
          payerId: settlePayerId,
          receiverId: settleReceiverId,
          amount: amt,
          date: settleDate,
          note: settleNote.trim(),
          createdBy: activeMember.id,
          createdByName: activeMember.name,
          createdAt: nowUtc,
          lastModifiedAt: nowUtc,
        };
        const audit: AuditLogEntry = {
          id: generateId('aud'),
          timestamp: nowUtc,
          actorId: activeMember.id,
          actorName: activeMember.name,
          entityType: 'SETTLEMENT',
          entityId: newId,
          entitySummary: `${memberNameById(settlePayerId)} → ${memberNameById(
            settleReceiverId
          )} (${fmt(amt)})`,
          action: 'CREATE',
          changes: [
            { field: 'amount', oldValue: '', newValue: amt.toFixed(2) },
            { field: 'payerId', oldValue: '', newValue: settlePayerId },
            { field: 'receiverId', oldValue: '', newValue: settleReceiverId },
            { field: 'date', oldValue: '', newValue: settleDate },
          ],
          note: settleNote.trim(),
        };
        return {
          ...remote,
          debtSettlements: [entry, ...remote.debtSettlements],
          auditLogs: [audit, ...remote.auditLogs],
        };
      },
      onSuccess: () => {
        setShowSettleModal(false);
        setBreakdownCell(null);
      },
    });
  };

  const openAddMemberModal = () => {
    setQuickError(null);
    setEditingMember(null);
    setMemberName('');
    setMemberEmail('');
    setMemberRole('EARNER');
    setMemberIsAdmin(false);
    setMemberTaxMode('POST_TAX');
    setMemberGrossIncome('');
    setMemberNetPay('');
    setMemberTaxRate('0');
    setMemberProfileNote('');
    setMemberColor(AVATAR_PALETTE[workspace.members.length % AVATAR_PALETTE.length]);
    setQuickMode('member');
  };

  const openEditMemberModal = (member: HouseholdMember) => {
    setQuickError(null);
    setEditingMember(member);
    setMemberName(member.name);
    setMemberEmail(member.email || '');
    setMemberRole(member.role);
    setMemberIsAdmin(member.isAdmin === true);
    setMemberTaxMode(member.salaryTaxMode);
    setMemberGrossIncome(member.grossMonthlyIncome > 0 ? String(member.grossMonthlyIncome) : '');
    setMemberNetPay(member.netTakeHomePay > 0 ? String(member.netTakeHomePay) : '');
    setMemberTaxRate(String(member.estimatedTaxRatePercent ?? 0));
    setMemberProfileNote(member.financialProfile || '');
    setMemberColor(member.avatarColorHex || AVATAR_PALETTE[0]);
    setQuickMode('member');
  };

  const handleCopyInviteLink = async (key: string) => {
    try {
      await navigator.clipboard.writeText(liveInviteUrl);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey((prev) => (prev === key ? null : prev)), 2500);
    } catch {
      // Ignore clipboard permission errors
    }
  };

  const handleQuickSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setQuickError(null);

    if (quickMode === 'member') {
      const cleanName = memberName.trim();
      const cleanEmail = memberEmail.trim().toLowerCase();
      if (!cleanName) {
        setQuickError('Enter a member name.');
        return;
      }
      if (cleanEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
        setQuickError('Enter a valid email address, or leave blank for a record-only member.');
        return;
      }
      if (
        cleanEmail &&
        workspace.members.some(
          (m) => m.id !== editingMember?.id && Boolean(m.email) && m.email.toLowerCase() === cleanEmail
        )
      ) {
        setQuickError('Another member already uses that email address.');
        return;
      }

      const grossVal = memberRole === 'DEPENDENT' ? 0 : Math.max(0, Number(memberGrossIncome) || 0);
      const taxPct =
        memberRole === 'DEPENDENT' || memberTaxMode === 'POST_TAX'
          ? 0
          : Math.min(100, Math.max(0, Number(memberTaxRate) || 0));
      const netVal =
        memberRole === 'DEPENDENT'
          ? 0
          : memberNetPay.trim()
          ? Math.max(0, Number(memberNetPay) || 0)
          : memberTaxMode === 'PRE_TAX'
          ? grossVal * (1 - taxPct / 100)
          : grossVal;

      if (editingMember) {
        onRequestDriveWrite({
          title: 'Update Household Member',
          description: `Save updates for ${cleanName} to kinledger_workspace.json.`,
          details: [
            `Name: ${cleanName} (${memberRole}${memberIsAdmin ? ' · Admin' : ''})`,
            `Email: ${cleanEmail || 'Blank (record-only member)'}`,
            `Salary Mode: ${memberTaxMode} · Gross: ${fmt(grossVal)} · Net: ${fmt(netVal)}`,
          ],
          confirmLabel: 'Save Member',
          mutate: (remote) => {
            const nowUtc = nowUtcIso();
            const existing = remote.members.find((m) => m.id === editingMember.id) || editingMember;
            const nextInviteStatus =
              !cleanEmail
                ? INVITE_STATUS_ACTIVE
                : existing.passwordHash
                ? INVITE_STATUS_ACTIVE
                : INVITE_STATUS_PENDING;

            const updated: HouseholdMember = {
              ...existing,
              name: cleanName,
              email: cleanEmail,
              isAdmin: memberIsAdmin,
              role: memberRole,
              grossMonthlyIncome: grossVal,
              netTakeHomePay: netVal,
              salaryTaxMode: memberTaxMode,
              estimatedTaxRatePercent: taxPct,
              financialProfile: memberProfileNote.trim(),
              avatarColorHex: memberColor,
              inviteStatus: nextInviteStatus,
              lastModifiedAt: nowUtc,
            };

            const changes: FieldDiff[] = [];
            if (existing.name !== updated.name) {
              changes.push({ field: 'name', oldValue: existing.name, newValue: updated.name });
            }
            if (existing.email !== updated.email) {
              changes.push({ field: 'email', oldValue: existing.email, newValue: updated.email });
            }
            if (existing.role !== updated.role) {
              changes.push({ field: 'role', oldValue: existing.role, newValue: updated.role });
            }
            if (existing.isAdmin !== updated.isAdmin) {
              changes.push({
                field: 'isAdmin',
                oldValue: String(existing.isAdmin),
                newValue: String(updated.isAdmin),
              });
            }
            if (existing.grossMonthlyIncome !== updated.grossMonthlyIncome) {
              changes.push({
                field: 'grossMonthlyIncome',
                oldValue: existing.grossMonthlyIncome.toFixed(2),
                newValue: updated.grossMonthlyIncome.toFixed(2),
              });
            }
            if (existing.netTakeHomePay !== updated.netTakeHomePay) {
              changes.push({
                field: 'netTakeHomePay',
                oldValue: existing.netTakeHomePay.toFixed(2),
                newValue: updated.netTakeHomePay.toFixed(2),
              });
            }

            const audit: AuditLogEntry = {
              id: generateId('aud'),
              timestamp: nowUtc,
              actorId: activeMember.id,
              actorName: activeMember.name,
              entityType: 'MEMBER',
              entityId: existing.id,
              entitySummary: cleanName,
              action: 'UPDATE',
              changes,
              note: '',
            };

            return {
              ...remote,
              members: remote.members.map((m) => (m.id === existing.id ? updated : m)),
              auditLogs: [audit, ...remote.auditLogs],
            };
          },
          onSuccess: () => {
            setQuickMode(null);
            setEditingMember(null);
          },
        });
      } else {
        const newMemberId = generateId('member');
        onRequestDriveWrite({
          title: 'Add Household Member',
          description: cleanEmail
            ? `Add ${cleanName} (${cleanEmail}) with PENDING invite status and create their personal expense category.`
            : `Add ${cleanName} as a record-only member (no email/login required) and create their personal expense category.`,
          details: [
            `Name: ${cleanName} (${memberRole}${memberIsAdmin ? ' · Admin' : ''})`,
            `Email: ${cleanEmail || 'None (record-only)'}`,
          ],
          confirmLabel: 'Add Member',
          mutate: (remote) => {
            const nowUtc = nowUtcIso();
            const newMember: HouseholdMember = {
              id: newMemberId,
              name: cleanName,
              email: cleanEmail,
              isAdmin: memberIsAdmin,
              passwordHash: null,
              inviteStatus: cleanEmail ? INVITE_STATUS_PENDING : INVITE_STATUS_ACTIVE,
              role: memberRole,
              grossMonthlyIncome: grossVal,
              netTakeHomePay: netVal,
              salaryTaxMode: memberTaxMode,
              estimatedTaxRatePercent: taxPct,
              financialProfile: memberProfileNote.trim(),
              avatarColorHex: memberColor,
              isActive: true,
              lastModifiedAt: nowUtc,
            };

            const personalCategory: ExpenseCategory = {
              id: `cat_personal_${newMemberId}`,
              name: `${cleanName} Personal`,
              scope: 'PERSONAL',
              ownerMemberId: newMemberId,
              iconKey: 'person',
              isArchived: false,
              lastModifiedAt: nowUtc,
            };

            const audit: AuditLogEntry = {
              id: generateId('aud'),
              timestamp: nowUtc,
              actorId: activeMember.id,
              actorName: activeMember.name,
              entityType: 'MEMBER',
              entityId: newMemberId,
              entitySummary: cleanName,
              action: 'CREATE',
              changes: [
                { field: 'name', oldValue: '', newValue: cleanName },
                { field: 'email', oldValue: '', newValue: cleanEmail },
                { field: 'role', oldValue: '', newValue: memberRole },
                { field: 'inviteStatus', oldValue: '', newValue: newMember.inviteStatus },
              ],
              note: '',
            };

            return {
              ...remote,
              members: [...remote.members, newMember],
              categories: [...remote.categories, personalCategory],
              auditLogs: [audit, ...remote.auditLogs],
            };
          },
          onSuccess: () => {
            setQuickMode(null);
            setSubView('roster');
          },
        });
      }
      return;
    }

    if (quickMode === 'investment_plan') {
      const cleanPlanName = planName.trim();
      const targetVal = Math.max(0, Number(planTarget) || 0);
      if (!cleanPlanName) {
        setQuickError('Enter an investment plan name.');
        return;
      }
      const newPlanId = generateId('inv');
      onRequestDriveWrite({
        title: 'Create Investment Plan',
        description: `Add investment plan "${cleanPlanName}" for ${memberNameById(effectiveMemberId)}.`,
        details: [
          `Plan: ${cleanPlanName}`,
          `Category: ${planCategory.trim() || 'General'} · Monthly Target: ${fmt(targetVal)}`,
        ],
        confirmLabel: 'Save Plan',
        mutate: (remote) => {
          const nowUtc = nowUtcIso();
          const plan: InvestmentPlan = {
            id: newPlanId,
            memberId: effectiveMemberId,
            name: cleanPlanName,
            category: planCategory.trim() || 'General',
            monthlyTarget: targetVal,
            isArchived: false,
            lastModifiedAt: nowUtc,
          };
          const audit: AuditLogEntry = {
            id: generateId('aud'),
            timestamp: nowUtc,
            actorId: activeMember.id,
            actorName: activeMember.name,
            entityType: 'INVESTMENT',
            entityId: newPlanId,
            entitySummary: `${cleanPlanName} (${memberNameById(effectiveMemberId)})`,
            action: 'CREATE',
            changes: [
              { field: 'name', oldValue: '', newValue: cleanPlanName },
              { field: 'monthlyTarget', oldValue: '', newValue: targetVal.toFixed(2) },
            ],
            note: '',
          };
          return {
            ...remote,
            investments: [...remote.investments, plan],
            auditLogs: [audit, ...remote.auditLogs],
          };
        },
        onSuccess: () => setQuickMode(null),
      });
      return;
    }

    const amt = Number(recAmount);
    if (!Number.isFinite(amt) || amt < 0 || (quickMode === 'investment_contrib' && amt <= 0)) {
      setQuickError('Enter a valid amount.');
      return;
    }

    if (quickMode === 'salary_credit') {
      const targetMonth = recMonth || selectedMonth;
      const compositeId = `${targetMonth}::${effectiveMemberId}`;
      onRequestDriveWrite({
        title: 'Save Monthly Salary Credit',
        description: `Record salary credited for ${memberNameById(effectiveMemberId)} in ${targetMonth}.`,
        details: [`Key: ${compositeId}`, `Credited Amount: ${fmt(amt)}`],
        confirmLabel: 'Save Credit',
        mutate: (remote) => {
          const nowUtc = nowUtcIso();
          const idx = remote.salaryCredits.findIndex(
            (c) => c.id === compositeId || (c.monthKey === targetMonth && c.memberId === effectiveMemberId)
          );
          const prev = idx >= 0 ? remote.salaryCredits[idx] : null;
          const record: MonthlySalaryCredit = {
            ...(prev || {}),
            id: compositeId,
            monthKey: targetMonth,
            memberId: effectiveMemberId,
            creditedAmount: amt,
            note: recNote.trim(),
            lastModifiedBy: activeMember.id,
            lastModifiedByName: activeMember.name,
            lastModifiedAt: nowUtc,
          };
          const nextCredits =
            idx >= 0
              ? remote.salaryCredits.map((c, i) => (i === idx ? record : c))
              : [...remote.salaryCredits, record];
          const audit: AuditLogEntry = {
            id: generateId('aud'),
            timestamp: nowUtc,
            actorId: activeMember.id,
            actorName: activeMember.name,
            entityType: 'MEMBER',
            entityId: compositeId,
            entitySummary: `Salary Credit · ${memberNameById(effectiveMemberId)} (${targetMonth})`,
            action: prev ? 'UPDATE' : 'CREATE',
            changes: [
              {
                field: 'creditedAmount',
                oldValue: prev ? prev.creditedAmount.toFixed(2) : '',
                newValue: amt.toFixed(2),
              },
            ],
            note: recNote.trim(),
          };
          return {
            ...remote,
            salaryCredits: nextCredits,
            auditLogs: [audit, ...remote.auditLogs],
          };
        },
        onSuccess: () => setQuickMode(null),
      });
    } else if (quickMode === 'expected_salary') {
      const effMonth = recMonth || selectedMonth;
      const taxPct =
        recTaxMode === 'PRE_TAX' ? Math.min(100, Math.max(0, Number(recTaxRate) || 0)) : 0;
      const compositeId = `${effMonth}::${effectiveMemberId}`;
      onRequestDriveWrite({
        title: 'Save Expected Salary Schedule',
        description: `Set effective-dated expected monthly salary for ${memberNameById(
          effectiveMemberId
        )} starting ${effMonth}.`,
        details: [
          `Key: ${compositeId}`,
          `Expected Salary: ${fmt(amt)} (${recTaxMode}${
            recTaxMode === 'PRE_TAX' ? ` · ${taxPct}% tax` : ''
          })`,
        ],
        confirmLabel: 'Save Expected Salary',
        mutate: (remote) => {
          const nowUtc = nowUtcIso();
          const idx = remote.expectedSalaries.findIndex(
            (r) =>
              r.id === compositeId ||
              (r.effectiveFromMonth === effMonth && r.memberId === effectiveMemberId)
          );
          const prev = idx >= 0 ? remote.expectedSalaries[idx] : null;
          const record: ExpectedSalaryRecord = {
            ...(prev || {}),
            id: compositeId,
            memberId: effectiveMemberId,
            effectiveFromMonth: effMonth,
            expectedMonthlySalary: amt,
            salaryTaxMode: recTaxMode,
            estimatedTaxRatePercent: taxPct,
            note: recNote.trim(),
            lastModifiedBy: activeMember.id,
            lastModifiedByName: activeMember.name,
            lastModifiedAt: nowUtc,
          };
          const nextList =
            idx >= 0
              ? remote.expectedSalaries.map((r, i) => (i === idx ? record : r))
              : [...remote.expectedSalaries, record];
          const audit: AuditLogEntry = {
            id: generateId('aud'),
            timestamp: nowUtc,
            actorId: activeMember.id,
            actorName: activeMember.name,
            entityType: 'MEMBER',
            entityId: compositeId,
            entitySummary: `Expected Salary · ${memberNameById(effectiveMemberId)} (from ${effMonth})`,
            action: prev ? 'UPDATE' : 'CREATE',
            changes: [
              {
                field: 'expectedMonthlySalary',
                oldValue: prev ? prev.expectedMonthlySalary.toFixed(2) : '',
                newValue: amt.toFixed(2),
              },
              {
                field: 'salaryTaxMode',
                oldValue: prev ? prev.salaryTaxMode : '',
                newValue: recTaxMode,
              },
            ],
            note: recNote.trim(),
          };
          return {
            ...remote,
            expectedSalaries: nextList,
            auditLogs: [audit, ...remote.auditLogs],
          };
        },
        onSuccess: () => setQuickMode(null),
      });
    } else if (quickMode === 'joint_contribution') {
      const targetMonth = recMonth || selectedMonth;
      const compositeId = `${targetMonth}::${effectiveMemberId}`;
      onRequestDriveWrite({
        title: 'Save Monthly Joint Contribution',
        description: `Save actual joint account contribution by ${memberNameById(
          effectiveMemberId
        )} for ${targetMonth}.`,
        details: [`Key: ${compositeId}`, `Contributed Amount: ${fmt(amt)}`],
        confirmLabel: 'Save Contribution',
        mutate: (remote) => {
          const nowUtc = nowUtcIso();
          const idx = remote.jointContributions.findIndex(
            (c) => c.id === compositeId || (c.monthKey === targetMonth && c.memberId === effectiveMemberId)
          );
          const prev = idx >= 0 ? remote.jointContributions[idx] : null;
          const record: MonthlyJointContribution = {
            ...(prev || {}),
            id: compositeId,
            monthKey: targetMonth,
            memberId: effectiveMemberId,
            contributedAmount: amt,
            note: recNote.trim(),
            lastModifiedBy: activeMember.id,
            lastModifiedByName: activeMember.name,
            lastModifiedAt: nowUtc,
          };
          const nextList =
            idx >= 0
              ? remote.jointContributions.map((c, i) => (i === idx ? record : c))
              : [...remote.jointContributions, record];
          const audit: AuditLogEntry = {
            id: generateId('aud'),
            timestamp: nowUtc,
            actorId: activeMember.id,
            actorName: activeMember.name,
            entityType: 'MEMBER',
            entityId: compositeId,
            entitySummary: `Joint Contribution · ${memberNameById(effectiveMemberId)} (${targetMonth})`,
            action: prev ? 'UPDATE' : 'CREATE',
            changes: [
              {
                field: 'contributedAmount',
                oldValue: prev ? prev.contributedAmount.toFixed(2) : '',
                newValue: amt.toFixed(2),
              },
            ],
            note: recNote.trim(),
          };
          return {
            ...remote,
            jointContributions: nextList,
            auditLogs: [audit, ...remote.auditLogs],
          };
        },
        onSuccess: () => setQuickMode(null),
      });
    } else if (quickMode === 'investment_contrib') {
      if (isFutureDate(recDate)) {
        setQuickError(`Future-dated contributions are blocked. Use ${getTodayLocalISO()} or earlier.`);
        return;
      }
      if (!selectedPlanId) {
        setQuickError('Create or select an investment plan first.');
        return;
      }
      const planObj = workspace.investments.find((p) => p.id === selectedPlanId);
      const newContribId = generateId('invc');
      onRequestDriveWrite({
        title: 'Log Investment Contribution',
        description: `Record contribution to "${planObj?.name || selectedPlanId}" for ${memberNameById(
          effectiveMemberId
        )}.`,
        details: [`Amount: ${fmt(amt)}`, `Date: ${recDate}`],
        confirmLabel: 'Save Contribution',
        mutate: (remote) => {
          const nowUtc = nowUtcIso();
          const entry: InvestmentContribution = {
            id: newContribId,
            investmentId: selectedPlanId,
            memberId: effectiveMemberId,
            date: recDate,
            monthKey: recDate.slice(0, 7),
            amount: amt,
            note: recNote.trim(),
            createdBy: activeMember.id,
            createdByName: activeMember.name,
            createdAt: nowUtc,
            lastModifiedAt: nowUtc,
          };
          const audit: AuditLogEntry = {
            id: generateId('aud'),
            timestamp: nowUtc,
            actorId: activeMember.id,
            actorName: activeMember.name,
            entityType: 'INVESTMENT',
            entityId: newContribId,
            entitySummary: `${planObj?.name || selectedPlanId} (${fmt(amt)})`,
            action: 'CREATE',
            changes: [
              { field: 'amount', oldValue: '', newValue: amt.toFixed(2) },
              { field: 'date', oldValue: '', newValue: recDate },
            ],
            note: recNote.trim(),
          };
          return {
            ...remote,
            investmentContributions: [entry, ...remote.investmentContributions],
            auditLogs: [audit, ...remote.auditLogs],
          };
        },
        onSuccess: () => setQuickMode(null),
      });
    }
  };

  const cardTitles = ['Expense Overview', 'End-of-Year Forecast', 'Investments'];

  return (
    <div className="space-y-5">
      {/* Sub-view Switcher: Profile | Debts | Roster */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex-1 sm:flex-none inline-grid grid-cols-3 p-1 rounded-xl bg-slate-200/75 dark:bg-slate-800/80">
          {(['profile', 'debts', 'roster'] as const).map((tab) => (
            <button
              key={tab}
              type="button"
              onClick={() => setSubView(tab)}
              className={`min-h-[40px] px-3 rounded-lg text-xs font-semibold transition whitespace-nowrap capitalize ${
                subView === tab
                  ? 'bg-white dark:bg-[#131A22] text-slate-900 dark:text-slate-100 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              {tab}
            </button>
          ))}
        </div>

        {isAdmin && (
          <button
            type="button"
            onClick={openAddMemberModal}
            className="min-h-[44px] px-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#131A22] text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
          >
            <UserPlus className="w-3.5 h-3.5 text-teal-700 dark:text-teal-400" />
            <span className="hidden sm:inline">Add Member</span>
          </button>
        )}
      </div>

      {/* ===================================================================== */}
      {/* SUB-VIEW 1: MEMBER PROFILE (3 SWIPEABLE CARDS)                        */}
      {/* ===================================================================== */}
      {subView === 'profile' && profile && (
        <div className="space-y-4">
          {/* Member & Duration Selectors */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
            <div>
              <label htmlFor="member-selector" className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
                Household Member
              </label>
              <select
                id="member-selector"
                value={effectiveMemberId}
                onChange={(e) => setSelectedMemberId(e.target.value)}
                className="w-full min-h-[44px] px-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#131A22] text-sm font-semibold text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-teal-600"
              >
                {activeMembers.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name} {m.id === activeMember.id ? '(You)' : ''}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="duration-selector" className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
                Duration
              </label>
              <select
                id="duration-selector"
                value={duration}
                onChange={(e) => setDuration(e.target.value as MemberDurationFilter)}
                className="w-full min-h-[44px] px-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#131A22] text-sm font-semibold text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-teal-600"
              >
                <option value="selected_month">Selected Month</option>
                <option value="ytd">Year to Date</option>
                <option value="full_year">Full Year</option>
                <option value="all_time">All Time</option>
              </select>
            </div>

            <div>
              <label htmlFor="period-selector" className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
                {duration === 'selected_month' ? 'Month' : 'Year'}
              </label>
              {duration === 'selected_month' ? (
                <select
                  id="period-selector"
                  value={selectedMonth}
                  onChange={(e) => onSelectMonth(e.target.value)}
                  className="w-full min-h-[44px] px-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#131A22] text-sm font-semibold text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-teal-600"
                >
                  {monthOptions.map((opt) => (
                    <option key={opt.month} value={opt.month}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              ) : (
                <select
                  id="period-selector"
                  value={selectedYear}
                  onChange={(e) => setSelectedYear(Number(e.target.value))}
                  className="w-full min-h-[44px] px-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#131A22] text-sm font-semibold font-numeric text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-teal-600"
                >
                  {yearOptions.map((y) => (
                    <option key={y} value={y}>
                      {y}
                    </option>
                  ))}
                </select>
              )}
            </div>
          </div>

          {/* Card Navigation Buttons */}
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
              {cardTitles.map((title, idx) => (
                <button
                  key={title}
                  type="button"
                  onClick={() => scrollToCard(idx)}
                  className={`min-h-[36px] px-3 rounded-lg text-xs font-semibold transition whitespace-nowrap ${
                    activeCardIdx === idx
                      ? 'bg-teal-700 text-white'
                      : 'bg-white dark:bg-[#131A22] border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300'
                  }`}
                >
                  {title}
                </button>
              ))}
            </div>

            <div className="hidden sm:flex items-center gap-1">
              <button
                type="button"
                onClick={() => scrollToCard(Math.max(0, activeCardIdx - 1))}
                disabled={activeCardIdx === 0}
                className="min-h-[36px] min-w-[36px] rounded-lg border border-slate-200 dark:border-slate-800 flex items-center justify-center disabled:opacity-35"
                aria-label="Previous profile card"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => scrollToCard(Math.min(2, activeCardIdx + 1))}
                disabled={activeCardIdx === 2}
                className="min-h-[36px] min-w-[36px] rounded-lg border border-slate-200 dark:border-slate-800 flex items-center justify-center disabled:opacity-35"
                aria-label="Next profile card"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>
          </div>

          {/* Swipeable 3-Card Deck */}
          <div
            ref={deckRef}
            onScroll={handleDeckScroll}
            className="flex gap-3 overflow-x-auto snap-x snap-mandatory no-scrollbar pb-1"
          >
            {/* CARD 1: Expense Overview */}
            <article className="snap-start shrink-0 w-full lg:w-[88%] rounded-3xl bg-white dark:bg-[#131A22] border border-slate-200 dark:border-slate-800 p-5 sm:p-6">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    {profile.member.name} ({profile.member.role}) · Card 1 of 3
                  </p>
                  <h3 className="text-lg font-bold text-slate-900 dark:text-slate-100 mt-0.5">
                    Expense Overview
                  </h3>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      setQuickError(null);
                      const existing = workspace.salaryCredits.find(
                        (c) => c.monthKey === selectedMonth && c.memberId === effectiveMemberId
                      );
                      setRecMonth(selectedMonth);
                      setRecAmount(existing ? String(existing.creditedAmount) : '');
                      setRecNote(existing?.note || '');
                      setQuickMode('salary_credit');
                    }}
                    className="min-h-[36px] px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
                  >
                    + Credit
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setQuickError(null);
                      setRecMonth(selectedMonth);
                      setRecAmount('');
                      setRecTaxMode(profile.member.salaryTaxMode);
                      setRecTaxRate(String(profile.member.estimatedTaxRatePercent ?? 0));
                      setRecNote('');
                      setQuickMode('expected_salary');
                    }}
                    className="min-h-[36px] px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
                  >
                    + Expected
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setQuickError(null);
                      const existing = workspace.jointContributions.find(
                        (c) => c.monthKey === selectedMonth && c.memberId === effectiveMemberId
                      );
                      setRecMonth(selectedMonth);
                      setRecAmount(existing ? String(existing.contributedAmount) : '');
                      setRecNote(existing?.note || '');
                      setQuickMode('joint_contribution');
                    }}
                    className="min-h-[36px] px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
                  >
                    + Joint Contrib
                  </button>
                </div>
              </div>

              <dl className="mt-4 divide-y divide-slate-100 dark:divide-slate-800 text-sm">
                <div className="py-2.5 flex items-center justify-between gap-3">
                  <dt className="text-slate-600 dark:text-slate-300">Salary Credited</dt>
                  <dd className="font-numeric font-semibold text-slate-900 dark:text-slate-100">
                    {fmt(profile.salaryCredited)}
                  </dd>
                </div>
                <div className="py-2.5 flex items-center justify-between gap-3">
                  <dt className="text-slate-600 dark:text-slate-300">
                    Salary Remain to Credit
                    <span className="block text-[11px] text-slate-400">
                      Expected: {fmt(profile.expectedSalary)}
                    </span>
                  </dt>
                  <dd className="font-numeric font-semibold text-slate-700 dark:text-slate-300">
                    {fmt(profile.salaryRemainToCredit)}
                  </dd>
                </div>

                {/* Joint Expenses (Required Contribution + 3-Component Carry-Over Chain) */}
                <div className="py-2.5">
                  <div className="flex items-center justify-between gap-3">
                    <dt className="text-slate-600 dark:text-slate-300">
                      Joint Expenses (Required Share)
                    </dt>
                    <dd className="font-numeric font-semibold text-slate-900 dark:text-slate-100">
                      {fmt(profile.jointExpenses)}
                    </dd>
                  </div>
                  <button
                    type="button"
                    onClick={() => setShowCarryOverDetail((v) => !v)}
                    className="mt-1 text-xs text-teal-700 dark:text-teal-400 hover:underline inline-flex items-center gap-1"
                  >
                    <span>
                      Share ratio {profile.latestShareRatioPct.toFixed(1)}% · 3-Component Carry-Over Chain
                    </span>
                    {showCarryOverDetail ? (
                      <ChevronUp className="w-3.5 h-3.5" />
                    ) : (
                      <ChevronDown className="w-3.5 h-3.5" />
                    )}
                  </button>

                  {showCarryOverDetail && (
                    <div className="mt-2 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 p-3 text-xs text-slate-600 dark:text-slate-300 space-y-1.5">
                      <div className="flex justify-between">
                        <span>Budget Share ({profile.latestShareRatioPct.toFixed(1)}% × Joint Budget)</span>
                        <span className="font-numeric font-medium">
                          {fmt(profile.budgetShareTotal)}
                        </span>
                      </div>
                      <div className="flex justify-between">
                        <span>Less: Prior-Month Carry-Over Credit</span>
                        <span className="font-numeric font-medium">
                          {profile.priorCarryOverTotal >= 0 ? '-' : '+'}
                          {fmt(Math.abs(profile.priorCarryOverTotal))}
                        </span>
                      </div>
                      {profile.latestCarryOverDetail && (
                        <div className="mt-1.5 pt-2 border-t border-slate-200 dark:border-slate-800 space-y-1 text-[11px] text-slate-500 dark:text-slate-400">
                          <div className="font-semibold text-slate-700 dark:text-slate-300">
                            Prior Carry-Over Components ({profile.latestCarryOverDetail.monthKey}):
                          </div>
                          <div className="flex justify-between">
                            <span>1. Budget Surplus / Deficit Share</span>
                            <span className="font-numeric">
                              {fmt(profile.latestCarryOverDetail.fromPriorBudgetSurplusDeficitShare)}
                            </span>
                          </div>
                          <div className="flex justify-between">
                            <span>2. Contribution Variance (Actual − Req)</span>
                            <span className="font-numeric">
                              {fmt(profile.latestCarryOverDetail.fromPriorContributionVariance)}
                            </span>
                          </div>
                          <div className="flex justify-between">
                            <span>3. Out-of-Pocket Joint Paid</span>
                            <span className="font-numeric">
                              {fmt(profile.latestCarryOverDetail.fromPriorOutOfPocketJointPaid)}
                            </span>
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                </div>

                <div className="py-2.5 flex items-center justify-between gap-3">
                  <dt className="text-slate-600 dark:text-slate-300">Joint Contribution Actual</dt>
                  <dd className="font-numeric font-semibold text-slate-900 dark:text-slate-100">
                    {fmt(profile.jointContributionActual)}
                  </dd>
                </div>
                <div className="py-2.5 flex items-center justify-between gap-3">
                  <dt className="text-slate-600 dark:text-slate-300">Personal Expenses</dt>
                  <dd className="font-numeric font-semibold text-slate-900 dark:text-slate-100">
                    {fmt(profile.personalExpenses)}
                  </dd>
                </div>
                <div className="py-2.5 flex items-center justify-between gap-3">
                  <dt className="font-semibold text-slate-900 dark:text-slate-100">Total Expenses</dt>
                  <dd className="font-numeric font-bold text-slate-900 dark:text-slate-100">
                    {fmt(profile.totalExpenses)}
                  </dd>
                </div>
                <div className="pt-3 flex items-center justify-between gap-3">
                  <dt className="font-bold text-slate-900 dark:text-slate-100">Savings</dt>
                  <dd
                    className={`font-numeric text-base font-bold ${
                      profile.savings < 0
                        ? 'text-rose-700 dark:text-rose-400'
                        : 'text-emerald-700 dark:text-emerald-400'
                    }`}
                  >
                    {profile.savings >= 0 ? '+' : ''}
                    {fmt(profile.savings)}
                  </dd>
                </div>
              </dl>
            </article>

            {/* CARD 2: End-of-Year Forecast */}
            <article className="snap-start shrink-0 w-full lg:w-[88%] rounded-3xl bg-white dark:bg-[#131A22] border border-slate-200 dark:border-slate-800 p-5 sm:p-6">
              <div>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  {profile.member.name} · {profile.forecastYear} Projection · Card 2 of 3
                </p>
                <h3 className="text-lg font-bold text-slate-900 dark:text-slate-100 mt-0.5">
                  End-of-Year Forecast
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                  {profile.monthsElapsed} months elapsed · {profile.monthsRemaining} months remaining (past actual, current max(actual, budget), future planned)
                </p>
              </div>

              <div className="mt-5 rounded-2xl bg-slate-50 dark:bg-slate-900/70 border border-slate-200/80 dark:border-slate-800 p-4">
                <div className="text-xs text-slate-500 dark:text-slate-400">
                  Projected {profile.forecastYear} Net Savings
                </div>
                <div
                  className={`mt-1 font-numeric text-2xl sm:text-3xl font-bold ${
                    profile.projectedYearEndSavings < 0
                      ? 'text-rose-700 dark:text-rose-400'
                      : 'text-emerald-700 dark:text-emerald-400'
                  }`}
                >
                  {fmt(profile.projectedYearEndSavings)}
                </div>
                <div className="mt-1 text-xs font-numeric text-slate-600 dark:text-slate-300">
                  Projected savings rate: {profile.projectedSavingsRatePct.toFixed(1)}%
                </div>
              </div>

              <dl className="mt-4 divide-y divide-slate-100 dark:divide-slate-800 text-sm">
                <div className="py-2.5 flex items-center justify-between gap-3">
                  <dt className="text-slate-600 dark:text-slate-300">Projected Annual Post-Tax Income</dt>
                  <dd className="font-numeric font-semibold text-slate-900 dark:text-slate-100">
                    {fmt(profile.projectedAnnualIncome)}
                  </dd>
                </div>
                <div className="py-2.5 flex items-center justify-between gap-3">
                  <dt className="text-slate-600 dark:text-slate-300">Projected Joint Proportional Share</dt>
                  <dd className="font-numeric font-semibold text-slate-900 dark:text-slate-100">
                    {fmt(profile.projectedAnnualJointShare)}
                  </dd>
                </div>
                <div className="py-2.5 flex items-center justify-between gap-3">
                  <dt className="text-slate-600 dark:text-slate-300">Projected Personal Expenses</dt>
                  <dd className="font-numeric font-semibold text-slate-900 dark:text-slate-100">
                    {fmt(profile.projectedAnnualPersonal)}
                  </dd>
                </div>
                <div className="pt-2.5 flex items-center justify-between gap-3">
                  <dt className="font-semibold text-slate-900 dark:text-slate-100">Projected Total Expenses</dt>
                  <dd className="font-numeric font-bold text-slate-900 dark:text-slate-100">
                    {fmt(profile.projectedAnnualTotalExpenses)}
                  </dd>
                </div>
              </dl>
            </article>

            {/* CARD 3: Investments (InvestmentPlan + InvestmentContribution) */}
            <article className="snap-start shrink-0 w-full lg:w-[88%] rounded-3xl bg-white dark:bg-[#131A22] border border-slate-200 dark:border-slate-800 p-5 sm:p-6">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    {profile.member.name} · Card 3 of 3
                  </p>
                  <h3 className="text-lg font-bold text-slate-900 dark:text-slate-100 mt-0.5">
                    Investments
                  </h3>
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      setQuickError(null);
                      setPlanName('');
                      setPlanCategory('');
                      setPlanTarget('');
                      setQuickMode('investment_plan');
                    }}
                    className="min-h-[36px] px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
                  >
                    + Plan
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setQuickError(null);
                      setSelectedPlanId(profile.investmentPlans[0]?.plan.id || '');
                      setRecAmount('');
                      setRecDate(getTodayLocalISO());
                      setRecNote('');
                      setQuickMode('investment_contrib');
                    }}
                    disabled={profile.investmentPlans.length === 0}
                    className="min-h-[36px] px-3 rounded-lg bg-teal-700 hover:bg-teal-800 text-white text-xs font-semibold inline-flex items-center gap-1 whitespace-nowrap disabled:opacity-45"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    Contrib
                  </button>
                </div>
              </div>

              <div className="mt-4 flex items-baseline justify-between gap-3 pb-4 border-b border-slate-100 dark:border-slate-800">
                <div>
                  <div className="text-xs text-slate-500 dark:text-slate-400">Total Invested</div>
                  <div className="mt-1 font-numeric text-2xl font-bold text-slate-900 dark:text-slate-100">
                    {fmt(profile.totalInvested)}
                  </div>
                </div>
                <div className="text-right">
                  <div className="text-xs text-slate-500 dark:text-slate-400">Share of Savings</div>
                  <div className="mt-1 font-numeric text-sm font-semibold text-teal-700 dark:text-teal-400">
                    {profile.savingsInvestedPct.toFixed(1)}%
                  </div>
                </div>
              </div>

              {profile.investmentPlans.length === 0 && profile.investmentContributions.length === 0 ? (
                <div className="py-8 text-center">
                  <p className="text-sm font-medium text-slate-700 dark:text-slate-300">
                    No investment plans found in Drive workspace
                  </p>
                  <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                    Tap &ldquo;+ Plan&rdquo; to create an investment plan (e.g., 401k, Index Fund, Roth IRA), then log contributions.
                  </p>
                </div>
              ) : (
                <div className="mt-4 space-y-3">
                  <div className="space-y-2">
                    {profile.investmentPlans.map(({ plan, periodContributed, contributionCount }) => (
                      <div key={plan.id} className="flex items-center justify-between text-sm gap-2">
                        <div className="min-w-0">
                          <div className="text-slate-800 dark:text-slate-200 font-medium truncate">
                            {plan.name}
                          </div>
                          <div className="text-[11px] text-slate-500 dark:text-slate-400">
                            {plan.category} · Target {fmt(plan.monthlyTarget)}/mo · {contributionCount}{' '}
                            {contributionCount === 1 ? 'contrib' : 'contribs'}
                          </div>
                        </div>
                        <span className="font-numeric font-semibold text-slate-900 dark:text-slate-100 shrink-0">
                          {fmt(periodContributed)}
                        </span>
                      </div>
                    ))}
                  </div>

                  {profile.investmentContributions.length > 0 && (
                    <div className="pt-3 border-t border-slate-100 dark:border-slate-800 space-y-1.5">
                      {profile.investmentContributions.slice(0, 5).map((c) => {
                        const plan = workspace.investments.find((p) => p.id === c.investmentId);
                        return (
                          <div
                            key={c.id}
                            className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400"
                          >
                            <span className="truncate">
                              {plan?.name || c.investmentId}
                              {c.note ? ` · ${c.note}` : ''} · {c.date}
                            </span>
                            <span className="font-numeric font-medium text-slate-800 dark:text-slate-200 ml-2 shrink-0">
                              {fmt(c.amount)}
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}
            </article>
          </div>

          {/* Swipe Dot Indicators */}
          <div className="flex items-center justify-center gap-2" role="tablist" aria-label="Profile card indicators">
            {cardTitles.map((title, idx) => (
              <button
                key={title}
                type="button"
                role="tab"
                aria-selected={idx === activeCardIdx}
                aria-label={title}
                onClick={() => scrollToCard(idx)}
                className={`h-2 rounded-full transition-all ${
                  idx === activeCardIdx
                    ? 'w-6 bg-teal-700 dark:bg-teal-400'
                    : 'w-2 bg-slate-300 dark:bg-slate-700'
                }`}
              />
            ))}
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* SUB-VIEW 2: PAIRWISE DEBT MATRIX                                      */}
      {/* ===================================================================== */}
      {subView === 'debts' && (
        <div className="space-y-4">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h2 className="text-base font-bold text-slate-900 dark:text-slate-100">
                Pairwise Debt Matrix
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Row owes Column · Tap any cell for exact breakdown
              </p>
            </div>
            <button
              type="button"
              onClick={() => openSettleModalWithDefaults()}
              disabled={activeMembers.length < 2}
              className="min-h-[42px] px-3.5 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap disabled:opacity-45"
            >
              <HandCoins className="w-4 h-4" />
              <span>Settle Debt</span>
            </button>
          </div>

          {debtMatrix.members.length < 2 ? (
            <div className="rounded-3xl bg-white dark:bg-[#131A22] border border-slate-200 dark:border-slate-800 p-6 text-center text-xs text-slate-500 dark:text-slate-400">
              Add at least two active household members to compute pairwise inter-member debts.
            </div>
          ) : (
            <div className="rounded-3xl bg-white dark:bg-[#131A22] border border-slate-200 dark:border-slate-800 overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-xs border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/70">
                      <th className="sticky left-0 z-10 bg-slate-50 dark:bg-[#0F161E] px-3.5 py-3 text-left font-semibold text-slate-700 dark:text-slate-300 border-r border-slate-200 dark:border-slate-800 min-w-[120px]">
                        Debtor \ Creditor
                      </th>
                      {debtMatrix.members.map((cred) => (
                        <th
                          key={cred.id}
                          className="px-3.5 py-3 text-right font-semibold text-slate-700 dark:text-slate-300 whitespace-nowrap min-w-[110px]"
                        >
                          {cred.name}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {debtMatrix.members.map((debtor) => (
                      <tr key={debtor.id}>
                        <th className="sticky left-0 z-10 bg-white dark:bg-[#131A22] px-3.5 py-3 text-left font-semibold text-slate-900 dark:text-slate-100 border-r border-slate-200 dark:border-slate-800 whitespace-nowrap">
                          {debtor.name}
                        </th>
                        {debtMatrix.members.map((creditor) => {
                          const cell = debtMatrix.cells.get(`${debtor.id}::${creditor.id}`);
                          if (!cell || cell.isSelf) {
                            return (
                              <td
                                key={creditor.id}
                                className="px-3.5 py-3 text-right text-slate-300 dark:text-slate-700 font-numeric"
                              >
                                —
                              </td>
                            );
                          }
                          const owes = cell.amountOwed > 0;
                          return (
                            <td key={creditor.id} className="px-2 py-2 text-right">
                              <button
                                type="button"
                                onClick={() => setBreakdownCell(cell)}
                                className={`w-full min-h-[38px] px-2.5 rounded-lg font-numeric font-semibold transition ${
                                  owes
                                    ? 'bg-rose-50 dark:bg-rose-950/50 text-rose-700 dark:text-rose-300 hover:bg-rose-100 dark:hover:bg-rose-900/60'
                                    : 'text-slate-400 dark:text-slate-500 hover:bg-slate-50 dark:hover:bg-slate-900'
                                }`}
                              >
                                {owes ? fmt(cell.amountOwed) : fmt(0)}
                              </button>
                            </td>
                          );
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* Recent Settlements */}
          {workspace.debtSettlements.length > 0 && (
            <div className="rounded-3xl bg-white dark:bg-[#131A22] border border-slate-200 dark:border-slate-800 p-4 space-y-2.5">
              <h3 className="text-xs font-bold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                Recorded Debt Settlements ({workspace.debtSettlements.length})
              </h3>
              <div className="divide-y divide-slate-100 dark:divide-slate-800">
                {workspace.debtSettlements
                  .slice()
                  .sort((a, b) => b.date.localeCompare(a.date))
                  .slice(0, 8)
                  .map((s) => (
                    <div key={s.id} className="py-2.5 flex items-center justify-between gap-2 text-xs">
                      <div className="min-w-0">
                        <div className="font-semibold text-slate-900 dark:text-slate-100 inline-flex items-center gap-1 flex-wrap">
                          <span>{memberNameById(s.payerId)}</span>
                          <ArrowRight className="w-3 h-3 text-slate-400" />
                          <span>{memberNameById(s.receiverId)}</span>
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400">
                          {s.date}
                          {s.note ? ` · ${s.note}` : ''}
                        </div>
                      </div>
                      <span className="font-numeric font-bold text-emerald-700 dark:text-emerald-400 shrink-0">
                        {fmt(s.amount)}
                      </span>
                    </div>
                  ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* ===================================================================== */}
      {/* SUB-VIEW 3: HOUSEHOLD ROSTER & OPTIONAL INVITES                       */}
      {/* ===================================================================== */}
      {subView === 'roster' && (
        <div className="space-y-4">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h2 className="text-base font-bold text-slate-900 dark:text-slate-100">
                Household Members
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Email &amp; app invites are optional — record-only members participate in all splits
              </p>
            </div>
            {isAdmin && (
              <button
                type="button"
                onClick={openAddMemberModal}
                className="min-h-[42px] px-3.5 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap"
              >
                <UserPlus className="w-4 h-4" />
                <span>Add Member</span>
              </button>
            )}
          </div>

          <div className="rounded-3xl bg-white dark:bg-[#131A22] border border-slate-200 dark:border-slate-800 divide-y divide-slate-100 dark:divide-slate-800 overflow-hidden">
            {workspace.members.map((m) => {
              const isRecordOnly = !m.email;
              const staticBasis = getMemberStaticPostTaxBasis(m);
              return (
                <div key={m.id} className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="flex items-start gap-3 min-w-0">
                    <div
                      className="w-9 h-9 rounded-full shrink-0 flex items-center justify-center text-white text-xs font-bold mt-0.5"
                      style={{ backgroundColor: m.avatarColorHex || '#4F46E5' }}
                    >
                      {m.name.slice(0, 2).toUpperCase()}
                    </div>
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="text-sm font-bold text-slate-900 dark:text-slate-100 truncate">
                          {m.name}
                        </span>
                        {m.isAdmin && (
                          <span className="text-[10px] font-semibold uppercase tracking-wide px-1.5 py-0.5 rounded bg-teal-50 dark:bg-teal-950/60 text-teal-800 dark:text-teal-300 border border-teal-200/70 dark:border-teal-800/60">
                            Admin
                          </span>
                        )}
                        <span className="text-[10px] font-semibold uppercase tracking-wide px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300">
                          {m.role}
                        </span>
                        {isRecordOnly ? (
                          <span className="text-[10px] font-medium px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400">
                            Record-only
                          </span>
                        ) : (
                          <span
                            className={`text-[10px] font-semibold uppercase px-1.5 py-0.5 rounded ${
                              m.inviteStatus === 'PENDING'
                                ? 'bg-amber-50 dark:bg-amber-950/50 text-amber-800 dark:text-amber-300'
                                : 'bg-emerald-50 dark:bg-emerald-950/50 text-emerald-800 dark:text-emerald-300'
                            }`}
                          >
                            {m.inviteStatus}
                          </span>
                        )}
                      </div>
                      <div className="mt-0.5 text-xs text-slate-500 dark:text-slate-400 truncate">
                        {m.email || 'No email (tracks salary & splits without app login)'}
                      </div>
                      <div className="mt-1 text-[11px] font-numeric text-slate-500 dark:text-slate-400">
                        Effective Post-Tax Basis: {fmt(staticBasis)} ({m.salaryTaxMode}
                        {m.salaryTaxMode === 'PRE_TAX' ? ` · ${m.estimatedTaxRatePercent}% tax` : ''})
                      </div>
                    </div>
                  </div>

                  {isAdmin && (
                    <div className="flex flex-wrap items-center gap-1.5 sm:shrink-0">
                      {m.email ? (
                        <button
                          type="button"
                          onClick={() => setInviteModalMember(m)}
                          className="min-h-[38px] px-3 rounded-xl bg-teal-50 dark:bg-teal-950/50 text-teal-800 dark:text-teal-300 hover:bg-teal-100 dark:hover:bg-teal-900/50 text-xs font-semibold inline-flex items-center gap-1.5"
                        >
                          <Send className="w-3.5 h-3.5" />
                          <span>Send Invite</span>
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => openEditMemberModal(m)}
                          className="min-h-[38px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 inline-flex items-center gap-1.5"
                        >
                          <Mail className="w-3.5 h-3.5" />
                          <span>Add Email</span>
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => openEditMemberModal(m)}
                        className="min-h-[38px] min-w-[38px] rounded-xl border border-slate-200 dark:border-slate-700 flex items-center justify-center text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800"
                        aria-label={`Edit ${m.name}`}
                      >
                        <Pencil className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* MODAL: DEBT BREAKDOWN POPUP                                           */}
      {/* ===================================================================== */}
      {breakdownCell && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/55 backdrop-blur-xs p-0 sm:p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full sm:max-w-lg max-h-[82dvh] flex flex-col rounded-t-3xl sm:rounded-3xl bg-white dark:bg-[#131A22] border-t sm:border border-slate-200 dark:border-slate-800 shadow-2xl">
            <div className="p-5 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between gap-2">
              <div>
                <h3 className="text-base font-bold text-slate-900 dark:text-slate-100">
                  {memberNameById(breakdownCell.debtorId)} → {memberNameById(breakdownCell.creditorId)}
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 font-numeric mt-0.5">
                  Amount Owed: {fmt(breakdownCell.amountOwed)} (Net raw: {fmt(breakdownCell.netRaw)})
                </p>
              </div>
              <button
                type="button"
                onClick={() => setBreakdownCell(null)}
                className="min-h-[44px] min-w-[44px] -mr-2 flex items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-5 overflow-y-auto space-y-2.5">
              {breakdownCell.breakdown.length === 0 ? (
                <p className="text-xs text-slate-500 dark:text-slate-400 text-center py-6">
                  No out-of-pocket expenses or settlements between these two members.
                </p>
              ) : (
                breakdownCell.breakdown.map((item, idx) => (
                  <div
                    key={`${item.id}_${idx}`}
                    className="rounded-xl border border-slate-200 dark:border-slate-800 p-3 flex items-start justify-between gap-3 text-xs"
                  >
                    <div className="min-w-0">
                      <div className="font-semibold text-slate-900 dark:text-slate-100 truncate">
                        {item.description}
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                        {item.date} · {item.categoryName}
                        {item.note ? ` · ${item.note}` : ''}
                      </div>
                    </div>
                    <span
                      className={`font-numeric font-bold shrink-0 ${
                        item.signedAmount > 0
                          ? 'text-rose-700 dark:text-rose-400'
                          : 'text-emerald-700 dark:text-emerald-400'
                      }`}
                    >
                      {item.signedAmount >= 0 ? '+' : ''}
                      {fmt(item.signedAmount)}
                    </span>
                  </div>
                ))
              )}
            </div>
            {breakdownCell.amountOwed > 0 && (
              <div className="p-4 border-t border-slate-100 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() =>
                    openSettleModalWithDefaults(
                      breakdownCell.debtorId,
                      breakdownCell.creditorId,
                      breakdownCell.amountOwed
                    )
                  }
                  className="w-full min-h-[46px] rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-sm font-semibold"
                >
                  Settle {fmt(breakdownCell.amountOwed)}
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* MODAL: RECORD DEBT SETTLEMENT                                         */}
      {/* ===================================================================== */}
      {showSettleModal && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/55 backdrop-blur-xs p-0 sm:p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full sm:max-w-md rounded-t-3xl sm:rounded-3xl bg-white dark:bg-[#131A22] border-t sm:border border-slate-200 dark:border-slate-800 p-6 pb-safe shadow-2xl">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900 dark:text-slate-100">
                Record Debt Settlement
              </h3>
              <button
                type="button"
                onClick={() => setShowSettleModal(false)}
                className="min-h-[44px] min-w-[44px] -mr-2 flex items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleSubmitSettlement} className="mt-4 space-y-3.5">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Payer (Debtor)
                  </label>
                  <select
                    value={settlePayerId}
                    onChange={(e) => setSettlePayerId(e.target.value)}
                    className="w-full min-h-[44px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm text-slate-900 dark:text-slate-100"
                  >
                    {activeMembers.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Receiver (Creditor)
                  </label>
                  <select
                    value={settleReceiverId}
                    onChange={(e) => setSettleReceiverId(e.target.value)}
                    className="w-full min-h-[44px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm text-slate-900 dark:text-slate-100"
                  >
                    {activeMembers.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Amount ({currencyCode})
                  </label>
                  <input
                    type="number"
                    required
                    min="0.01"
                    step="0.01"
                    value={settleAmount}
                    onChange={(e) => setSettleAmount(e.target.value)}
                    className="w-full min-h-[44px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm font-numeric text-slate-900 dark:text-slate-100"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Date
                  </label>
                  <input
                    type="date"
                    required
                    max={getTodayLocalISO()}
                    value={settleDate}
                    onChange={(e) => setSettleDate(e.target.value)}
                    className="w-full min-h-[44px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm font-numeric text-slate-900 dark:text-slate-100"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Note (optional)
                </label>
                <input
                  type="text"
                  value={settleNote}
                  onChange={(e) => setSettleNote(e.target.value)}
                  placeholder="Bank transfer / Zelle reference"
                  className="w-full min-h-[44px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm text-slate-900 dark:text-slate-100"
                />
              </div>
              {settleError && (
                <div className="rounded-xl bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-900 px-3 py-2 text-xs text-rose-800 dark:text-rose-200 flex items-center gap-1.5">
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span>{settleError}</span>
                </div>
              )}
              <div className="flex gap-2.5 pt-2">
                <button
                  type="button"
                  onClick={() => setShowSettleModal(false)}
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

      {/* ===================================================================== */}
      {/* MODAL: QUICK RECORDS (SALARY CREDIT / EXPECTED / CONTRIB / INV / MEM) */}
      {/* ===================================================================== */}
      {quickMode && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/55 backdrop-blur-xs p-0 sm:p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full sm:max-w-md max-h-[90dvh] flex flex-col rounded-t-3xl sm:rounded-3xl bg-white dark:bg-[#131A22] border-t sm:border border-slate-200 dark:border-slate-800 shadow-2xl">
            <div className="p-5 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900 dark:text-slate-100">
                {quickMode === 'member'
                  ? editingMember
                    ? 'Edit Household Member'
                    : 'Add Household Member'
                  : quickMode === 'salary_credit'
                  ? 'Save Monthly Salary Credit'
                  : quickMode === 'expected_salary'
                  ? 'Save Expected Salary Schedule'
                  : quickMode === 'joint_contribution'
                  ? 'Save Joint Account Contribution'
                  : quickMode === 'investment_plan'
                  ? 'Create Investment Plan'
                  : 'Log Investment Contribution'}
              </h3>
              <button
                type="button"
                onClick={() => setQuickMode(null)}
                className="min-h-[44px] min-w-[44px] -mr-2 flex items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleQuickSubmit} className="p-5 overflow-y-auto space-y-3.5 pb-safe">
              {quickMode === 'member' && (
                <>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                      Full Name
                    </label>
                    <input
                      type="text"
                      required
                      value={memberName}
                      onChange={(e) => setMemberName(e.target.value)}
                      placeholder="e.g., Jordan"
                      className="w-full min-h-[44px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm text-slate-900 dark:text-slate-100"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                      Email Address (optional — leave blank for record-only member)
                    </label>
                    <input
                      type="email"
                      value={memberEmail}
                      onChange={(e) => setMemberEmail(e.target.value)}
                      placeholder="Leave blank if no app login needed"
                      className="w-full min-h-[44px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm text-slate-900 dark:text-slate-100"
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                        Role
                      </label>
                      <select
                        value={memberRole}
                        onChange={(e) => setMemberRole(e.target.value as MemberRole)}
                        className="w-full min-h-[44px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm text-slate-900 dark:text-slate-100"
                      >
                        <option value="EARNER">EARNER</option>
                        <option value="DEPENDENT">DEPENDENT</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                        Salary Tax Mode
                      </label>
                      <select
                        value={memberTaxMode}
                        disabled={memberRole === 'DEPENDENT'}
                        onChange={(e) => setMemberTaxMode(e.target.value as SalaryTaxMode)}
                        className="w-full min-h-[44px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm text-slate-900 dark:text-slate-100 disabled:opacity-50"
                      >
                        <option value="POST_TAX">POST_TAX</option>
                        <option value="PRE_TAX">PRE_TAX</option>
                      </select>
                    </div>
                  </div>
                  {memberRole === 'EARNER' && (
                    <div className="grid grid-cols-2 gap-3">
                      <div>
                        <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                          Gross Monthly ({currencyCode})
                        </label>
                        <input
                          type="number"
                          min="0"
                          step="0.01"
                          value={memberGrossIncome}
                          onChange={(e) => setMemberGrossIncome(e.target.value)}
                          placeholder="0.00"
                          className="w-full min-h-[44px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm font-numeric text-slate-900 dark:text-slate-100"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                          {memberTaxMode === 'PRE_TAX' ? 'Est. Tax Rate (%)' : `Net Take-Home (${currencyCode})`}
                        </label>
                        {memberTaxMode === 'PRE_TAX' ? (
                          <input
                            type="number"
                            min="0"
                            max="100"
                            step="0.1"
                            value={memberTaxRate}
                            onChange={(e) => setMemberTaxRate(e.target.value)}
                            className="w-full min-h-[44px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm font-numeric text-slate-900 dark:text-slate-100"
                          />
                        ) : (
                          <input
                            type="number"
                            min="0"
                            step="0.01"
                            value={memberNetPay}
                            onChange={(e) => setMemberNetPay(e.target.value)}
                            placeholder="Optional if same as gross"
                            className="w-full min-h-[44px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm font-numeric text-slate-900 dark:text-slate-100"
                          />
                        )}
                      </div>
                    </div>
                  )}
                  <label className="flex items-center gap-2.5 cursor-pointer min-h-[40px]">
                    <input
                      type="checkbox"
                      checked={memberIsAdmin}
                      onChange={(e) => setMemberIsAdmin(e.target.checked)}
                      className="w-4 h-4 rounded border-slate-300 text-teal-700 focus:ring-teal-600"
                    />
                    <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
                      Grant Admin privileges (can manage members, invites, and workspace settings)
                    </span>
                  </label>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                      Avatar Color
                    </label>
                    <div className="flex items-center gap-2">
                      {AVATAR_PALETTE.map((hex) => (
                        <button
                          key={hex}
                          type="button"
                          onClick={() => setMemberColor(hex)}
                          className={`w-7 h-7 rounded-full border-2 transition ${
                            memberColor === hex
                              ? 'border-slate-900 dark:border-white scale-110'
                              : 'border-transparent'
                          }`}
                          style={{ backgroundColor: hex }}
                          aria-label={`Color ${hex}`}
                        />
                      ))}
                    </div>
                  </div>
                </>
              )}

              {(quickMode === 'salary_credit' ||
                quickMode === 'expected_salary' ||
                quickMode === 'joint_contribution') && (
                <>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                      {quickMode === 'expected_salary' ? 'Effective From Month (YYYY-MM)' : 'Month (YYYY-MM)'}
                    </label>
                    <input
                      type="month"
                      required
                      value={recMonth}
                      onChange={(e) => setRecMonth(e.target.value)}
                      className="w-full min-h-[44px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm font-numeric text-slate-900 dark:text-slate-100"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                      Amount ({currencyCode})
                    </label>
                    <input
                      type="number"
                      required
                      min="0"
                      step="0.01"
                      value={recAmount}
                      onChange={(e) => setRecAmount(e.target.value)}
                      placeholder="0.00"
                      className="w-full min-h-[44px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm font-numeric text-slate-900 dark:text-slate-100"
                    />
                  </div>
                  {quickMode === 'expected_salary' && (
                    <div className="grid grid-cols-2 gap-3">
                      <div>
                        <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                          Tax Mode
                        </label>
                        <select
                          value={recTaxMode}
                          onChange={(e) => setRecTaxMode(e.target.value as SalaryTaxMode)}
                          className="w-full min-h-[44px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm text-slate-900 dark:text-slate-100"
                        >
                          <option value="POST_TAX">POST_TAX</option>
                          <option value="PRE_TAX">PRE_TAX</option>
                        </select>
                      </div>
                      {recTaxMode === 'PRE_TAX' && (
                        <div>
                          <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                            Tax Rate (%)
                          </label>
                          <input
                            type="number"
                            min="0"
                            max="100"
                            step="0.1"
                            value={recTaxRate}
                            onChange={(e) => setRecTaxRate(e.target.value)}
                            className="w-full min-h-[44px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm font-numeric text-slate-900 dark:text-slate-100"
                          />
                        </div>
                      )}
                    </div>
                  )}
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                      Note (optional)
                    </label>
                    <input
                      type="text"
                      value={recNote}
                      onChange={(e) => setRecNote(e.target.value)}
                      className="w-full min-h-[44px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm text-slate-900 dark:text-slate-100"
                    />
                  </div>
                </>
              )}

              {quickMode === 'investment_plan' && (
                <>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                      Plan Name
                    </label>
                    <input
                      type="text"
                      required
                      value={planName}
                      onChange={(e) => setPlanName(e.target.value)}
                      placeholder="e.g., S&P 500 Index Fund"
                      className="w-full min-h-[44px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm text-slate-900 dark:text-slate-100"
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                        Category
                      </label>
                      <input
                        type="text"
                        value={planCategory}
                        onChange={(e) => setPlanCategory(e.target.value)}
                        placeholder="Retirement / Brokerage"
                        className="w-full min-h-[44px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm text-slate-900 dark:text-slate-100"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                        Monthly Target ({currencyCode})
                      </label>
                      <input
                        type="number"
                        min="0"
                        step="0.01"
                        value={planTarget}
                        onChange={(e) => setPlanTarget(e.target.value)}
                        placeholder="0.00"
                        className="w-full min-h-[44px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm font-numeric text-slate-900 dark:text-slate-100"
                      />
                    </div>
                  </div>
                </>
              )}

              {quickMode === 'investment_contrib' && profile && (
                <>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                      Investment Plan
                    </label>
                    <select
                      required
                      value={selectedPlanId}
                      onChange={(e) => setSelectedPlanId(e.target.value)}
                      className="w-full min-h-[44px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm text-slate-900 dark:text-slate-100"
                    >
                      {profile.investmentPlans.map(({ plan }) => (
                        <option key={plan.id} value={plan.id}>
                          {plan.name} ({plan.category})
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                        Amount ({currencyCode})
                      </label>
                      <input
                        type="number"
                        required
                        min="0.01"
                        step="0.01"
                        value={recAmount}
                        onChange={(e) => setRecAmount(e.target.value)}
                        className="w-full min-h-[44px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm font-numeric text-slate-900 dark:text-slate-100"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                        Date
                      </label>
                      <input
                        type="date"
                        required
                        max={getTodayLocalISO()}
                        value={recDate}
                        onChange={(e) => setRecDate(e.target.value)}
                        className="w-full min-h-[44px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm font-numeric text-slate-900 dark:text-slate-100"
                      />
                    </div>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                      Note (optional)
                    </label>
                    <input
                      type="text"
                      value={recNote}
                      onChange={(e) => setRecNote(e.target.value)}
                      className="w-full min-h-[44px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm text-slate-900 dark:text-slate-100"
                    />
                  </div>
                </>
              )}

              {quickError && (
                <div className="rounded-xl bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-900 px-3 py-2 text-xs text-rose-800 dark:text-rose-200 flex items-center gap-1.5">
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span>{quickError}</span>
                </div>
              )}

              <div className="flex gap-2.5 pt-2">
                <button
                  type="button"
                  onClick={() => setQuickMode(null)}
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

      {/* ===================================================================== */}
      {/* MODAL: CROSS-PLATFORM INVITE & GOOGLE DRIVE EDITOR SHARE              */}
      {/* ===================================================================== */}
      {inviteModalMember && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/55 backdrop-blur-xs p-0 sm:p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full sm:max-w-md rounded-t-3xl sm:rounded-3xl bg-white dark:bg-[#131A22] border-t sm:border border-slate-200 dark:border-slate-800 p-6 pb-safe shadow-2xl space-y-4">
            <div className="flex items-start justify-between gap-2">
              <div>
                <h3 className="text-base font-bold text-slate-900 dark:text-slate-100">
                  Invite {inviteModalMember.name}
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  {inviteModalMember.email}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setInviteModalMember(null)}
                className="min-h-[44px] min-w-[44px] -mr-2 -mt-2 flex items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-3 text-xs space-y-1.5">
              <div className="font-semibold text-slate-700 dark:text-slate-300">
                Auto-Link Invite URL
              </div>
              <div className="font-numeric text-[11px] text-teal-800 dark:text-teal-300 break-all">
                {liveInviteUrl}
              </div>
              <pre className="mt-2 pt-2 border-t border-slate-200 dark:border-slate-800 text-[11px] text-slate-600 dark:text-slate-300 whitespace-pre-wrap font-sans leading-relaxed max-h-36 overflow-y-auto">
                {buildInviteEmailBody({
                  memberName: inviteModalMember.name,
                  fileId: linkedFileId,
                  inviterName: activeMember.name,
                })}
              </pre>
            </div>

            <div className="space-y-2">
              <button
                type="button"
                onClick={() => {
                  const target = inviteModalMember;
                  setInviteModalMember(null);
                  onRequestGrantDriveAccess(target);
                }}
                className="w-full min-h-[44px] rounded-xl border border-teal-600/50 bg-teal-50/70 dark:bg-teal-950/40 text-teal-900 dark:text-teal-200 text-xs font-semibold flex items-center justify-center gap-2 hover:bg-teal-100/70 dark:hover:bg-teal-900/40 transition"
              >
                <Share2 className="w-4 h-4" />
                <span>Grant Google Drive Editor Access to {inviteModalMember.email}</span>
              </button>

              <a
                href={buildInviteMailtoUrl({
                  email: inviteModalMember.email,
                  memberName: inviteModalMember.name,
                  fileId: linkedFileId,
                  inviterName: activeMember.name,
                })}
                className="w-full min-h-[44px] rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-sm font-semibold flex items-center justify-center gap-2 transition"
              >
                <Mail className="w-4 h-4" />
                <span>Open Email Invite</span>
              </a>

              <button
                type="button"
                onClick={() => handleCopyInviteLink(inviteModalMember.id)}
                className="w-full min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 text-sm font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 flex items-center justify-center gap-2 transition"
              >
                {copiedKey === inviteModalMember.id ? (
                  <>
                    <Check className="w-4 h-4 text-emerald-600" />
                    <span>Copied Invite Link</span>
                  </>
                ) : (
                  <>
                    <Copy className="w-4 h-4" />
                    <span>Copy Invite Link</span>
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
