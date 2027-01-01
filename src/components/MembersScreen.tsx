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
  UserPlus,
  X,
} from 'lucide-react';
import {
  AuditLogEntry,
  InvestmentEntry,
  JOINT_ACCOUNT_ID,
  JointContribution,
  KinLedgerData,
  Member,
  PendingDriveWrite,
  SalaryEntry,
  Settlement,
} from '../types/kinledger';
import {
  DebtCell,
  MemberDurationFilter,
  computeDebtMatrix,
  computeMemberProfile,
  formatCurrency,
  getCurrentMonthISO,
  getDynamicMonthOptions,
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
  ledger: KinLedgerData;
  activeMember: Member;
  linkedFileId: string;
  selectedMonth: string;
  onSelectMonth: (month: string) => void;
  onRequestDriveWrite: (write: PendingDriveWrite) => void;
}

type MembersSubView = 'profile' | 'debts' | 'roster';

export const MembersScreen: React.FC<MembersScreenProps> = ({
  ledger,
  activeMember,
  linkedFileId,
  selectedMonth,
  onSelectMonth,
  onRequestDriveWrite,
}) => {
  const [subView, setSubView] = useState<MembersSubView>('profile');
  const isAdmin = useMemo(() => isMemberAdmin(ledger, activeMember), [ledger, activeMember]);
  const liveInviteUrl = useMemo(() => buildInviteUrl(linkedFileId), [linkedFileId]);
  const activeMembers = useMemo(
    () => ledger.members.filter((m) => m.inviteStatus !== 'DISABLED'),
    [ledger.members]
  );

  const [selectedMemberId, setSelectedMemberId] = useState<string>(activeMember.id);
  const [duration, setDuration] = useState<MemberDurationFilter>('selected_month');
  const [selectedYear, setSelectedYear] = useState<number>(
    Number(selectedMonth.slice(0, 4)) || Number(getCurrentMonthISO().slice(0, 4))
  );
  const [showFormula, setShowFormula] = useState(false);

  // Swipeable 3-card deck for Member Profile (Overview, Forecast, Investments)
  const deckRef = useRef<HTMLDivElement>(null);
  const [activeCardIdx, setActiveCardIdx] = useState(0);

  // Modals
  const [breakdownCell, setBreakdownCell] = useState<DebtCell | null>(null);
  const [showSettleModal, setShowSettleModal] = useState(false);
  const [settleFrom, setSettleFrom] = useState(activeMember.id);
  const [settleTo, setSettleTo] = useState(JOINT_ACCOUNT_ID);
  const [settleAmount, setSettleAmount] = useState('');
  const [settleDate, setSettleDate] = useState(getTodayLocalISO());
  const [settleNote, setSettleNote] = useState('');
  const [settleError, setSettleError] = useState<string | null>(null);

  const [quickRecordMode, setQuickRecordMode] = useState<'salary' | 'contribution' | 'investment' | 'member' | null>(null);
  const [editingMember, setEditingMember] = useState<Member | null>(null);
  const [recAmount, setRecAmount] = useState('');
  const [recTaxRate, setRecTaxRate] = useState('');
  const [recStatus, setRecStatus] = useState<'CREDITED' | 'SCHEDULED'>('CREDITED');
  const [recDate, setRecDate] = useState(getTodayLocalISO());
  const [recLabel, setRecLabel] = useState('');
  const [recNote, setRecNote] = useState('');
  const [memberName, setMemberName] = useState('');
  const [memberEmail, setMemberEmail] = useState('');
  const [memberRole, setMemberRole] = useState<'MEMBER' | 'ADMIN'>('MEMBER');
  const [memberNetSalary, setMemberNetSalary] = useState('');
  const [quickError, setQuickError] = useState<string | null>(null);
  const [inviteModalMember, setInviteModalMember] = useState<Member | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const effectiveMemberId = useMemo(() => {
    if (activeMembers.some((m) => m.id === selectedMemberId)) return selectedMemberId;
    return activeMembers[0]?.id || activeMember.id;
  }, [activeMembers, selectedMemberId, activeMember.id]);

  const monthOptions = useMemo(() => getDynamicMonthOptions(ledger), [ledger]);
  const yearOptions = useMemo(() => {
    const years = new Set<number>([Number(getCurrentMonthISO().slice(0, 4)), selectedYear]);
    for (const m of monthOptions) years.add(Number(m.month.slice(0, 4)));
    return Array.from(years).sort((a, b) => b - a);
  }, [monthOptions, selectedYear]);

  const profile = useMemo(
    () => computeMemberProfile(ledger, effectiveMemberId, duration, selectedMonth, selectedYear),
    [ledger, effectiveMemberId, duration, selectedMonth, selectedYear]
  );

  const debtMatrix = useMemo(() => computeDebtMatrix(ledger), [ledger]);

  const nameOfTarget = (id: string) => {
    if (id === JOINT_ACCOUNT_ID) return 'Joint Account';
    return ledger.members.find((m) => m.id === id)?.name || 'Member';
  };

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

  const openSettleModalWithDefaults = (fromId?: string, toId?: string, suggestedAmt?: number) => {
    setSettleError(null);
    setSettleFrom(fromId || activeMember.id);
    setSettleTo(toId || JOINT_ACCOUNT_ID);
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
    if (settleFrom === settleTo) {
      setSettleError('Payer and recipient must be different.');
      return;
    }
    if (isFutureDate(settleDate)) {
      setSettleError(`Future-dated settlements are blocked. Use ${getTodayLocalISO()} or earlier.`);
      return;
    }

    const nowIso = new Date().toISOString();
    const newId = generateId('set');

    onRequestDriveWrite({
      title: 'Record Debt Settlement',
      description: `Record a settlement from ${nameOfTarget(settleFrom)} to ${nameOfTarget(
        settleTo
      )} in Google Drive.`,
      details: [
        `Amount: ${formatCurrency(amt, ledger.currency)}`,
        `Date: ${settleDate}${settleNote.trim() ? ` · ${settleNote.trim()}` : ''}`,
      ],
      confirmLabel: 'Confirm Settlement',
      mutate: (remote) => {
        const entry: Settlement = {
          id: newId,
          date: settleDate,
          fromMemberId: settleFrom,
          toMemberId: settleTo,
          amount: amt,
          note: settleNote.trim() || undefined,
          isDeleted: false,
          createdBy: activeMember.email,
          createdAt: nowIso,
          updatedAt: nowIso,
        };
        const audit: AuditLogEntry = {
          id: generateId('aud'),
          timestamp: nowIso,
          actorEmail: activeMember.email,
          actorName: activeMember.name,
          action: 'SETTLEMENT_CREATED',
          entityType: 'SETTLEMENT',
          entityId: newId,
          summary: `Recorded settlement of ${formatCurrency(amt, remote.currency)} from ${nameOfTarget(
            settleFrom
          )} to ${nameOfTarget(settleTo)}`,
          before: null,
          after: { ...entry },
        };
        return {
          ...remote,
          settlements: [entry, ...remote.settlements],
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
    setMemberRole('MEMBER');
    setMemberNetSalary('');
    setQuickRecordMode('member');
  };

  const openEditMemberModal = (member: Member) => {
    setQuickError(null);
    setEditingMember(member);
    setMemberName(member.name);
    setMemberEmail(member.email || '');
    setMemberRole(isMemberAdmin(ledger, member) ? 'ADMIN' : 'MEMBER');
    setMemberNetSalary(
      typeof member.monthlyNetSalary === 'number' && member.monthlyNetSalary > 0
        ? String(member.monthlyNetSalary)
        : ''
    );
    setQuickRecordMode('member');
  };

  const handleCopyInviteLink = async (key: string) => {
    try {
      await navigator.clipboard.writeText(liveInviteUrl);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey((prev) => (prev === key ? null : prev)), 2500);
    } catch {
      // Ignore clipboard failure gracefully
    }
  };

  const handleSendInviteForRecordOnly = (member: Member) => {
    if (!member.email) return;
    const nowIso = new Date().toISOString();
    onRequestDriveWrite({
      title: 'Enable App Login & Send Invite',
      description: `Mark ${member.name} (${member.email}) as INVITED in Google Drive so they can activate their account with a first-time password when they open your invite link.`,
      details: [
        `Member: ${member.name}`,
        `Email: ${member.email}`,
        `Invite URL: ${liveInviteUrl}`,
      ],
      confirmLabel: 'Mark Invited & Prepare Email',
      mutate: (remote) => {
        const target = remote.members.find((m) => m.id === member.id) || member;
        const updated: Member = {
          ...target,
          inviteStatus: target.passwordHash ? 'ACTIVE' : 'INVITED',
          updatedAt: nowIso,
        };
        const audit: AuditLogEntry = {
          id: generateId('aud'),
          timestamp: nowIso,
          actorEmail: activeMember.email,
          actorName: activeMember.name,
          action: 'MEMBER_UPDATED',
          entityType: 'MEMBER',
          entityId: member.id,
          summary: `Enabled invite login for ${member.name} (${member.email})`,
          before: { inviteStatus: target.inviteStatus },
          after: { inviteStatus: updated.inviteStatus },
        };
        return {
          ...remote,
          members: remote.members.map((m) => (m.id === member.id ? updated : m)),
          auditLogs: [audit, ...remote.auditLogs],
        };
      },
      onSuccess: (merged) => {
        const refreshed = merged.members.find((m) => m.id === member.id) || {
          ...member,
          inviteStatus: 'INVITED' as const,
        };
        setInviteModalMember(refreshed);
      },
    });
  };

  const handleQuickRecordSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setQuickError(null);
    const nowIso = new Date().toISOString();

    if (quickRecordMode === 'member') {
      const cleanName = memberName.trim();
      const cleanEmail = memberEmail.trim().toLowerCase();
      const parsedSalary = memberNetSalary.trim() ? Number(memberNetSalary) : undefined;

      if (!cleanName) {
        setQuickError('Enter a member name.');
        return;
      }
      if (cleanEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
        setQuickError('Enter a valid email address, or leave it blank for a record-only member.');
        return;
      }
      if (parsedSalary !== undefined && (!Number.isFinite(parsedSalary) || parsedSalary < 0)) {
        setQuickError('Monthly post-tax salary must be 0 or greater.');
        return;
      }
      if (
        cleanEmail &&
        ledger.members.some(
          (m) =>
            m.id !== editingMember?.id &&
            Boolean(m.email) &&
            m.email.trim().toLowerCase() === cleanEmail
        )
      ) {
        setQuickError('Another household member already uses that email address.');
        return;
      }

      if (editingMember) {
        onRequestDriveWrite({
          title: 'Update Household Member',
          description: `Save updates for ${cleanName} to the shared Google Drive ledger.`,
          details: [
            `Name: ${cleanName}`,
            `Email: ${cleanEmail || 'None (record-only)'}`,
            `Role: ${memberRole === 'ADMIN' ? 'Admin' : 'Member'}`,
          ],
          confirmLabel: 'Save Member',
          mutate: (remote) => {
            const existing = remote.members.find((m) => m.id === editingMember.id) || editingMember;
            const nextStatus: Member['inviteStatus'] = !cleanEmail && !existing.passwordHash
              ? 'RECORD_ONLY'
              : existing.inviteStatus;
            const updated: Member = {
              ...existing,
              name: cleanName,
              email: cleanEmail,
              role: memberRole,
              monthlyNetSalary: parsedSalary,
              inviteStatus: nextStatus,
              updatedAt: nowIso,
            };
            const audit: AuditLogEntry = {
              id: generateId('aud'),
              timestamp: nowIso,
              actorEmail: activeMember.email,
              actorName: activeMember.name,
              action: 'MEMBER_UPDATED',
              entityType: 'MEMBER',
              entityId: existing.id,
              summary: `Updated household member ${cleanName}`,
              before: {
                name: existing.name,
                email: existing.email,
                role: existing.role,
                inviteStatus: existing.inviteStatus,
              },
              after: {
                name: updated.name,
                email: updated.email,
                role: updated.role,
                inviteStatus: updated.inviteStatus,
              },
            };
            return {
              ...remote,
              members: remote.members.map((m) => (m.id === existing.id ? updated : m)),
              auditLogs: [audit, ...remote.auditLogs],
            };
          },
          onSuccess: () => {
            setQuickRecordMode(null);
            setEditingMember(null);
          },
        });
      } else {
        const newMemberId = generateId('mem');
        onRequestDriveWrite({
          title: 'Add Household Member',
          description: cleanEmail
            ? `Add ${cleanName} to the ledger. You can send an optional email invite anytime from the Members list.`
            : `Add ${cleanName} as a record-only household member for tracking salary, expenses, and proportional splits without requiring an app login.`,
          details: [
            `Name: ${cleanName}`,
            `Email: ${cleanEmail || 'None (record-only)'}`,
            `Role: ${memberRole === 'ADMIN' ? 'Admin' : 'Member'}`,
          ],
          confirmLabel: 'Add Member',
          mutate: (remote) => {
            const member: Member = {
              id: newMemberId,
              name: cleanName,
              email: cleanEmail,
              role: memberRole,
              passwordHash: null,
              inviteStatus: 'RECORD_ONLY',
              monthlyNetSalary: parsedSalary,
              openingCarryOver: 0,
              createdAt: nowIso,
              updatedAt: nowIso,
            };
            const audit: AuditLogEntry = {
              id: generateId('aud'),
              timestamp: nowIso,
              actorEmail: activeMember.email,
              actorName: activeMember.name,
              action: 'MEMBER_UPDATED',
              entityType: 'MEMBER',
              entityId: newMemberId,
              summary: cleanEmail
                ? `Added household member ${cleanName} (${cleanEmail}, record-only until invited)`
                : `Added record-only household member ${cleanName}`,
              before: null,
              after: {
                id: newMemberId,
                name: cleanName,
                email: cleanEmail,
                role: memberRole,
                inviteStatus: 'RECORD_ONLY',
              },
            };
            return {
              ...remote,
              members: [...remote.members, member],
              auditLogs: [audit, ...remote.auditLogs],
            };
          },
          onSuccess: () => {
            setQuickRecordMode(null);
            setMemberName('');
            setMemberEmail('');
            setMemberNetSalary('');
            setMemberRole('MEMBER');
            setSubView('roster');
          },
        });
      }
      return;
    }

    const amt = Number(recAmount);
    if (!Number.isFinite(amt) || amt <= 0) {
      setQuickError('Enter a valid amount greater than 0.');
      return;
    }

    if (quickRecordMode === 'salary') {
      const taxPct = recTaxRate.trim() ? Number(recTaxRate) : 0;
      if (!Number.isFinite(taxPct) || taxPct < 0 || taxPct >= 100) {
        setQuickError('Tax rate must be between 0% and 99.9%.');
        return;
      }
      const postTax = taxPct > 0 ? amt * (1 - taxPct / 100) : amt;
      const newId = generateId('sal');

      onRequestDriveWrite({
        title: 'Save Salary Entry',
        description: `Record ${recStatus.toLowerCase()} salary for ${nameOfTarget(effectiveMemberId)} in ${selectedMonth}.`,
        details: [
          `Normalized Post-Tax: ${formatCurrency(postTax, ledger.currency)}${
            taxPct > 0 ? ` (from ${formatCurrency(amt, ledger.currency)} at ${taxPct}% tax)` : ''
          }`,
          `Status: ${recStatus === 'CREDITED' ? 'Credited' : 'Scheduled / Remaining'}`,
        ],
        confirmLabel: 'Save Salary',
        mutate: (remote) => {
          const entry: SalaryEntry = {
            id: newId,
            memberId: effectiveMemberId,
            month: selectedMonth,
            date: recDate,
            grossAmount: taxPct > 0 ? amt : undefined,
            taxRatePct: taxPct > 0 ? taxPct : undefined,
            postTaxAmount: postTax,
            status: recStatus,
            note: recNote.trim() || undefined,
            isDeleted: false,
            createdAt: nowIso,
            updatedAt: nowIso,
          };
          const audit: AuditLogEntry = {
            id: generateId('aud'),
            timestamp: nowIso,
            actorEmail: activeMember.email,
            actorName: activeMember.name,
            action: 'SALARY_SAVED',
            entityType: 'SALARY',
            entityId: newId,
            summary: `Recorded ${recStatus.toLowerCase()} post-tax salary (${formatCurrency(
              postTax,
              remote.currency
            )}) for ${nameOfTarget(effectiveMemberId)}`,
            before: null,
            after: { ...entry },
          };
          return {
            ...remote,
            salaries: [entry, ...remote.salaries],
            auditLogs: [audit, ...remote.auditLogs],
          };
        },
        onSuccess: () => setQuickRecordMode(null),
      });
    } else if (quickRecordMode === 'contribution') {
      if (isFutureDate(recDate)) {
        setQuickError(`Future-dated contributions are blocked. Use ${getTodayLocalISO()} or earlier.`);
        return;
      }
      const newId = generateId('con');
      onRequestDriveWrite({
        title: 'Log Joint Account Contribution',
        description: `Record transfer to Joint Account by ${nameOfTarget(effectiveMemberId)}.`,
        details: [`Amount: ${formatCurrency(amt, ledger.currency)}`, `Date: ${recDate}`],
        confirmLabel: 'Save Contribution',
        mutate: (remote) => {
          const entry: JointContribution = {
            id: newId,
            memberId: effectiveMemberId,
            date: recDate,
            month: recDate.slice(0, 7),
            amount: amt,
            note: recNote.trim() || undefined,
            isDeleted: false,
            createdAt: nowIso,
            updatedAt: nowIso,
          };
          const audit: AuditLogEntry = {
            id: generateId('aud'),
            timestamp: nowIso,
            actorEmail: activeMember.email,
            actorName: activeMember.name,
            action: 'CONTRIBUTION_SAVED',
            entityType: 'CONTRIBUTION',
            entityId: newId,
            summary: `Recorded joint account contribution of ${formatCurrency(
              amt,
              remote.currency
            )} by ${nameOfTarget(effectiveMemberId)}`,
            before: null,
            after: { ...entry },
          };
          return {
            ...remote,
            jointContributions: [entry, ...remote.jointContributions],
            auditLogs: [audit, ...remote.auditLogs],
          };
        },
        onSuccess: () => setQuickRecordMode(null),
      });
    } else if (quickRecordMode === 'investment') {
      if (isFutureDate(recDate)) {
        setQuickError(`Future-dated investments are blocked. Use ${getTodayLocalISO()} or earlier.`);
        return;
      }
      const newId = generateId('inv');
      const asset = recLabel.trim() || 'Index Fund';
      onRequestDriveWrite({
        title: 'Log Investment Entry',
        description: `Record ${asset} investment for ${nameOfTarget(effectiveMemberId)}.`,
        details: [`Amount: ${formatCurrency(amt, ledger.currency)}`, `Asset: ${asset} · Date: ${recDate}`],
        confirmLabel: 'Save Investment',
        mutate: (remote) => {
          const entry: InvestmentEntry = {
            id: newId,
            memberId: effectiveMemberId,
            date: recDate,
            amount: amt,
            assetType: asset,
            note: recNote.trim() || undefined,
            isDeleted: false,
            createdAt: nowIso,
            updatedAt: nowIso,
          };
          const audit: AuditLogEntry = {
            id: generateId('aud'),
            timestamp: nowIso,
            actorEmail: activeMember.email,
            actorName: activeMember.name,
            action: 'INVESTMENT_SAVED',
            entityType: 'INVESTMENT',
            entityId: newId,
            summary: `Logged ${asset} investment of ${formatCurrency(amt, remote.currency)} for ${nameOfTarget(
              effectiveMemberId
            )}`,
            before: null,
            after: { ...entry },
          };
          return {
            ...remote,
            investments: [entry, ...remote.investments],
            auditLogs: [audit, ...remote.auditLogs],
          };
        },
        onSuccess: () => setQuickRecordMode(null),
      });
    }
  };

  const cardTitles = ['Expense Overview', 'End-of-Year Forecast', 'Investments'];

  return (
    <div className="space-y-5">
      {/* Sub-view Switcher: Profile | Debts | Roster */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex-1 sm:flex-none inline-grid grid-cols-3 p-1 rounded-xl bg-slate-200/75 dark:bg-slate-800/80">
          <button
            type="button"
            onClick={() => setSubView('profile')}
            className={`min-h-[40px] px-3 rounded-lg text-xs font-semibold transition whitespace-nowrap ${
              subView === 'profile'
                ? 'bg-white dark:bg-[#131A22] text-slate-900 dark:text-slate-100 shadow-xs'
                : 'text-slate-600 dark:text-slate-400'
            }`}
          >
            Profile
          </button>
          <button
            type="button"
            onClick={() => setSubView('debts')}
            className={`min-h-[40px] px-3 rounded-lg text-xs font-semibold transition whitespace-nowrap ${
              subView === 'debts'
                ? 'bg-white dark:bg-[#131A22] text-slate-900 dark:text-slate-100 shadow-xs'
                : 'text-slate-600 dark:text-slate-400'
            }`}
          >
            Debts
          </button>
          <button
            type="button"
            onClick={() => setSubView('roster')}
            className={`min-h-[40px] px-3 rounded-lg text-xs font-semibold transition whitespace-nowrap ${
              subView === 'roster'
                ? 'bg-white dark:bg-[#131A22] text-slate-900 dark:text-slate-100 shadow-xs'
                : 'text-slate-600 dark:text-slate-400'
            }`}
          >
            Roster
          </button>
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

          {/* Card Navigation Pills + Desktop Arrows */}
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
            <article className="snap-start shrink-0 w-full lg:w-[86%] rounded-3xl bg-white dark:bg-[#131A22] border border-slate-200 dark:border-slate-800 p-5 sm:p-6">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    {profile.member.name} · Card 1 of 3
                  </p>
                  <h3 className="text-lg font-bold text-slate-900 dark:text-slate-100 mt-0.5">
                    Expense Overview
                  </h3>
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      setQuickError(null);
                      setRecAmount('');
                      setRecTaxRate('');
                      setRecStatus('CREDITED');
                      setRecDate(getTodayLocalISO());
                      setRecNote('');
                      setQuickRecordMode('salary');
                    }}
                    className="min-h-[36px] px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
                  >
                    + Salary
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setQuickError(null);
                      setRecAmount('');
                      setRecDate(getTodayLocalISO());
                      setRecNote('');
                      setQuickRecordMode('contribution');
                    }}
                    className="min-h-[36px] px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
                  >
                    + Contrib
                  </button>
                </div>
              </div>

              <dl className="mt-4 divide-y divide-slate-100 dark:divide-slate-800 text-sm">
                <div className="py-2.5 flex items-center justify-between gap-3">
                  <dt className="text-slate-600 dark:text-slate-300">Salary Credited</dt>
                  <dd className="font-numeric font-semibold text-slate-900 dark:text-slate-100">
                    {formatCurrency(profile.salaryCredited, ledger.currency)}
                  </dd>
                </div>
                <div className="py-2.5 flex items-center justify-between gap-3">
                  <dt className="text-slate-600 dark:text-slate-300">Salary Remain to Credit</dt>
                  <dd className="font-numeric font-semibold text-slate-700 dark:text-slate-300">
                    {formatCurrency(profile.salaryRemainToCredit, ledger.currency)}
                  </dd>
                </div>
                <div className="py-2.5">
                  <div className="flex items-center justify-between gap-3">
                    <dt className="text-slate-600 dark:text-slate-300">
                      Joint Expenses Proportional Share
                    </dt>
                    <dd className="font-numeric font-semibold text-slate-900 dark:text-slate-100">
                      {formatCurrency(profile.jointProportionalShare, ledger.currency)}
                    </dd>
                  </div>
                  <button
                    type="button"
                    onClick={() => setShowFormula((v) => !v)}
                    className="mt-1 text-xs text-teal-700 dark:text-teal-400 hover:underline inline-flex items-center gap-1"
                  >
                    <span>
                      Share ratio {profile.latestShareRatioPct.toFixed(1)}% · Post-tax &amp; carry-over
                    </span>
                    {showFormula ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                  </button>
                  {showFormula && (
                    <div className="mt-2 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 p-3 text-xs text-slate-600 dark:text-slate-300 space-y-1">
                      <div className="flex justify-between">
                        <span>Current period share ({profile.latestShareRatioPct.toFixed(1)}%)</span>
                        <span className="font-numeric font-medium">
                          {formatCurrency(profile.purePeriodJointShare, ledger.currency)}
                        </span>
                      </div>
                      <div className="flex justify-between">
                        <span>Prior-month carry-over adjustment</span>
                        <span className="font-numeric font-medium">
                          {profile.priorMonthCarryOver >= 0 ? '+' : ''}
                          {formatCurrency(profile.priorMonthCarryOver, ledger.currency)}
                        </span>
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400 pt-1">
                        Basis: {profile.latestBasisSource.replace(/_/g, ' ')}
                      </div>
                    </div>
                  )}
                </div>
                <div className="py-2.5 flex items-center justify-between gap-3">
                  <dt className="text-slate-600 dark:text-slate-300">Joint Account Contribution Actual</dt>
                  <dd className="font-numeric font-semibold text-slate-900 dark:text-slate-100">
                    {formatCurrency(profile.jointContributionActual, ledger.currency)}
                  </dd>
                </div>
                <div className="py-2.5 flex items-center justify-between gap-3">
                  <dt className="text-slate-600 dark:text-slate-300">Personal Expenses</dt>
                  <dd className="font-numeric font-semibold text-slate-900 dark:text-slate-100">
                    {formatCurrency(profile.personalExpenses, ledger.currency)}
                  </dd>
                </div>
                <div className="py-2.5 flex items-center justify-between gap-3">
                  <dt className="font-semibold text-slate-900 dark:text-slate-100">Total Expenses</dt>
                  <dd className="font-numeric font-bold text-slate-900 dark:text-slate-100">
                    {formatCurrency(profile.totalExpenses, ledger.currency)}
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
                    {formatCurrency(profile.savings, ledger.currency)}
                  </dd>
                </div>
              </dl>
            </article>

            {/* CARD 2: End-of-Year Forecast */}
            <article className="snap-start shrink-0 w-full lg:w-[86%] rounded-3xl bg-white dark:bg-[#131A22] border border-slate-200 dark:border-slate-800 p-5 sm:p-6">
              <div>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  {profile.member.name} · {profile.forecastYear} Projection · Card 2 of 3
                </p>
                <h3 className="text-lg font-bold text-slate-900 dark:text-slate-100 mt-0.5">
                  End-of-Year Forecast
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                  {profile.monthsElapsed} months actual · {profile.monthsRemaining} months projected from budgets &amp; run-rate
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
                  {formatCurrency(profile.projectedYearEndSavings, ledger.currency)}
                </div>
                <div className="mt-1 text-xs font-numeric text-slate-600 dark:text-slate-300">
                  Projected savings rate: {profile.projectedSavingsRatePct.toFixed(1)}%
                </div>
              </div>

              <dl className="mt-4 divide-y divide-slate-100 dark:divide-slate-800 text-sm">
                <div className="py-2.5 flex items-center justify-between gap-3">
                  <dt className="text-slate-600 dark:text-slate-300">Projected Annual Post-Tax Income</dt>
                  <dd className="font-numeric font-semibold text-slate-900 dark:text-slate-100">
                    {formatCurrency(profile.projectedAnnualIncome, ledger.currency)}
                  </dd>
                </div>
                <div className="py-2.5 flex items-center justify-between gap-3">
                  <dt className="text-slate-600 dark:text-slate-300">Projected Joint Proportional Share</dt>
                  <dd className="font-numeric font-semibold text-slate-900 dark:text-slate-100">
                    {formatCurrency(profile.projectedAnnualJointShare, ledger.currency)}
                  </dd>
                </div>
                <div className="py-2.5 flex items-center justify-between gap-3">
                  <dt className="text-slate-600 dark:text-slate-300">Projected Personal Expenses</dt>
                  <dd className="font-numeric font-semibold text-slate-900 dark:text-slate-100">
                    {formatCurrency(profile.projectedAnnualPersonal, ledger.currency)}
                  </dd>
                </div>
                <div className="pt-2.5 flex items-center justify-between gap-3">
                  <dt className="font-semibold text-slate-900 dark:text-slate-100">Projected Total Expenses</dt>
                  <dd className="font-numeric font-bold text-slate-900 dark:text-slate-100">
                    {formatCurrency(profile.projectedAnnualTotalExpenses, ledger.currency)}
                  </dd>
                </div>
              </dl>
            </article>

            {/* CARD 3: Investments */}
            <article className="snap-start shrink-0 w-full lg:w-[86%] rounded-3xl bg-white dark:bg-[#131A22] border border-slate-200 dark:border-slate-800 p-5 sm:p-6">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    {profile.member.name} · Card 3 of 3
                  </p>
                  <h3 className="text-lg font-bold text-slate-900 dark:text-slate-100 mt-0.5">
                    Investments
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setQuickError(null);
                    setRecAmount('');
                    setRecLabel('');
                    setRecDate(getTodayLocalISO());
                    setRecNote('');
                    setQuickRecordMode('investment');
                  }}
                  className="min-h-[36px] px-3 rounded-lg bg-teal-700 hover:bg-teal-800 text-white text-xs font-semibold inline-flex items-center gap-1 whitespace-nowrap"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Log
                </button>
              </div>

              <div className="mt-4 flex items-baseline justify-between gap-3 pb-4 border-b border-slate-100 dark:border-slate-800">
                <div>
                  <div className="text-xs text-slate-500 dark:text-slate-400">Total Invested</div>
                  <div className="mt-1 font-numeric text-2xl font-bold text-slate-900 dark:text-slate-100">
                    {formatCurrency(profile.totalInvested, ledger.currency)}
                  </div>
                </div>
                <div className="text-right">
                  <div className="text-xs text-slate-500 dark:text-slate-400">Share of Savings</div>
                  <div className="mt-1 font-numeric text-sm font-semibold text-teal-700 dark:text-teal-400">
                    {profile.savingsInvestedPct.toFixed(1)}%
                  </div>
                </div>
              </div>

              {profile.investmentsByAsset.length === 0 ? (
                <div className="py-8 text-center">
                  <p className="text-sm font-medium text-slate-700 dark:text-slate-300">
                    No investments recorded in this period
                  </p>
                  <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                    Log contributions to index funds, retirement accounts, or savings bonds.
                  </p>
                </div>
              ) : (
                <div className="mt-4 space-y-3">
                  <div className="space-y-2">
                    {profile.investmentsByAsset.map((group) => (
                      <div key={group.assetType} className="flex items-center justify-between text-sm">
                        <span className="text-slate-700 dark:text-slate-300">
                          {group.assetType} · {group.count} {group.count === 1 ? 'entry' : 'entries'}
                        </span>
                        <span className="font-numeric font-semibold text-slate-900 dark:text-slate-100">
                          {formatCurrency(group.amount, ledger.currency)}
                        </span>
                      </div>
                    ))}
                  </div>

                  <div className="pt-3 border-t border-slate-100 dark:border-slate-800 space-y-1.5">
                    {profile.investmentEntries.slice(0, 5).map((inv) => (
                      <div key={inv.id} className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
                        <span className="truncate">
                          {inv.assetType}
                          {inv.note ? ` · ${inv.note}` : ''} · {inv.date}
                        </span>
                        <span className="font-numeric font-medium text-slate-800 dark:text-slate-200 ml-2 shrink-0">
                          {formatCurrency(inv.amount, ledger.currency)}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </article>
          </div>

          {/* Swipe Dot Indicators */}
          <div className="flex items-center justify-center gap-2" role="tablist" aria-label="Member profile cards">
            {cardTitles.map((title, idx) => (
              <button
                key={title}
                type="button"
                role="tab"
                aria-selected={idx === activeCardIdx}
                aria-label={`View ${title}`}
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

      {/* DEBT & SETTLEMENT VIEW */}
      {subView === 'debts' && (
        <div className="space-y-4">
          <div className="flex items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-bold text-slate-900 dark:text-slate-100">
                Debt &amp; Settlement Matrix
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Tap any balance cell to inspect the itemized expense breakdown
              </p>
            </div>
            <button
              type="button"
              onClick={() => openSettleModalWithDefaults()}
              className="min-h-[44px] px-4 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
            >
              <HandCoins className="w-4 h-4" />
              <span>+ Settle Debt</span>
            </button>
          </div>

          {debtMatrix.members.length === 0 ? (
            <div className="rounded-3xl bg-white dark:bg-[#131A22] border border-slate-200 dark:border-slate-800 p-8 text-center text-sm text-slate-500 dark:text-slate-400">
              No active household members in this ledger yet.
            </div>
          ) : (
            <div className="rounded-3xl bg-white dark:bg-[#131A22] border border-slate-200 dark:border-slate-800 overflow-hidden shadow-xs">
              <div className="overflow-x-auto">
                <table className="w-full border-collapse text-left">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400">
                      <th
                        scope="col"
                        className="sticky left-0 z-20 bg-slate-50 dark:bg-[#161F29] px-4 py-3.5 font-semibold border-r border-slate-200 dark:border-slate-800 min-w-[132px]"
                      >
                        Member
                      </th>
                      <th
                        scope="col"
                        className="px-4 py-3.5 font-semibold whitespace-nowrap min-w-[135px] bg-slate-50 dark:bg-[#161F29]"
                      >
                        Joint Account
                      </th>
                      {debtMatrix.members.map((colMember) => (
                        <th
                          key={colMember.id}
                          scope="col"
                          className="px-4 py-3.5 font-semibold whitespace-nowrap min-w-[135px] bg-slate-50 dark:bg-[#161F29]"
                        >
                          {colMember.name}
                        </th>
                      ))}
                      <th
                        scope="col"
                        className="px-4 py-3.5 font-semibold whitespace-nowrap min-w-[135px] bg-slate-50 dark:bg-[#161F29]"
                      >
                        Net Balance
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-sm">
                    {debtMatrix.members.map((rowMember) => {
                      const jointCell = debtMatrix.cells.get(`${rowMember.id}::${JOINT_ACCOUNT_ID}`);
                      const net = debtMatrix.netByMember.get(rowMember.id) ?? 0;

                      const renderBalanceButton = (cell: DebtCell | undefined) => {
                        const val = cell?.balance ?? 0;
                        const absVal = Math.abs(val);
                        const isSettled = absVal < 0.01;
                        const owes = val > 0.01;

                        return (
                          <button
                            type="button"
                            onClick={() => cell && setBreakdownCell(cell)}
                            className="w-full min-h-[48px] text-left rounded-xl px-2.5 py-1.5 hover:bg-slate-50 dark:hover:bg-slate-800/70 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600"
                          >
                            {isSettled ? (
                              <span className="font-numeric text-xs text-slate-400 dark:text-slate-500">
                                Settled
                              </span>
                            ) : (
                              <>
                                <div
                                  className={`font-numeric text-sm font-bold ${
                                    owes
                                      ? 'text-rose-700 dark:text-rose-400'
                                      : 'text-emerald-700 dark:text-emerald-400'
                                  }`}
                                >
                                  {formatCurrency(absVal, ledger.currency)}
                                </div>
                                <div className="text-[11px] text-slate-500 dark:text-slate-400">
                                  {owes ? 'Owes' : 'Owed'} · {cell?.breakdown.length || 0} items
                                </div>
                              </>
                            )}
                          </button>
                        );
                      };

                      return (
                        <tr key={rowMember.id}>
                          {/* Sticky Left Member-Name Column */}
                          <th
                            scope="row"
                            className="sticky left-0 z-10 bg-white dark:bg-[#131A22] px-4 py-3 font-semibold text-slate-900 dark:text-slate-100 border-r border-slate-200 dark:border-slate-800 whitespace-nowrap"
                          >
                            <div>{rowMember.name}</div>
                            <div className="text-[11px] font-normal text-slate-500 dark:text-slate-400 truncate max-w-[116px]">
                              {rowMember.id === activeMember.id
                                ? 'You'
                                : rowMember.inviteStatus === 'RECORD_ONLY'
                                ? 'Record-only'
                                : rowMember.inviteStatus.toLowerCase()}
                            </div>
                          </th>

                          <td className="px-2 py-2 align-middle">
                            {renderBalanceButton(jointCell)}
                          </td>

                          {debtMatrix.members.map((colMember) => {
                            if (colMember.id === rowMember.id) {
                              return (
                                <td
                                  key={colMember.id}
                                  className="px-4 py-3 font-numeric text-xs text-slate-300 dark:text-slate-700"
                                >
                                  —
                                </td>
                              );
                            }
                            const cell = debtMatrix.cells.get(`${rowMember.id}::${colMember.id}`);
                            return (
                              <td key={colMember.id} className="px-2 py-2 align-middle">
                                {renderBalanceButton(cell)}
                              </td>
                            );
                          })}

                          <td className="px-4 py-3 align-middle whitespace-nowrap">
                            {Math.abs(net) < 0.01 ? (
                              <span className="font-numeric text-xs text-slate-500 dark:text-slate-400">
                                Settled
                              </span>
                            ) : (
                              <div>
                                <div
                                  className={`font-numeric text-sm font-bold ${
                                    net > 0
                                      ? 'text-rose-700 dark:text-rose-400'
                                      : 'text-emerald-700 dark:text-emerald-400'
                                  }`}
                                >
                                  {formatCurrency(Math.abs(net), ledger.currency)}
                                </div>
                                <div className="text-[11px] text-slate-500 dark:text-slate-400">
                                  {net > 0 ? 'Net owes' : 'Net owed'}
                                </div>
                              </div>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* Recent Settlements List */}
          {ledger.settlements.filter((s) => !s.isDeleted).length > 0 && (
            <div className="rounded-3xl bg-white dark:bg-[#131A22] border border-slate-200 dark:border-slate-800 p-5">
              <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100 mb-3">
                Recent Settlements
              </h3>
              <div className="divide-y divide-slate-100 dark:divide-slate-800">
                {ledger.settlements
                  .filter((s) => !s.isDeleted)
                  .sort((a, b) => b.date.localeCompare(a.date))
                  .slice(0, 8)
                  .map((st) => (
                    <div key={st.id} className="py-2.5 flex items-center justify-between gap-2 text-xs">
                      <div className="min-w-0">
                        <div className="font-medium text-slate-900 dark:text-slate-100 flex items-center gap-1.5 flex-wrap">
                          <span>{nameOfTarget(st.fromMemberId)}</span>
                          <ArrowRight className="w-3 h-3 text-slate-400" />
                          <span>{nameOfTarget(st.toMemberId)}</span>
                        </div>
                        <div className="text-slate-500 dark:text-slate-400 mt-0.5">
                          <span className="font-numeric">{st.date}</span>
                          {st.note ? ` · ${st.note}` : ''}
                        </div>
                      </div>
                      <span className="font-numeric font-bold text-emerald-700 dark:text-emerald-400 shrink-0">
                        {formatCurrency(st.amount, ledger.currency)}
                      </span>
                    </div>
                  ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* CLICKABLE EXPENSE BREAKDOWN POPUP */}
      {breakdownCell && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/55 backdrop-blur-xs p-0 sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="breakdown-popup-title"
        >
          <div className="w-full sm:max-w-lg max-h-[84dvh] flex flex-col rounded-t-3xl sm:rounded-3xl bg-white dark:bg-[#131A22] border-t sm:border border-slate-200 dark:border-slate-800 shadow-2xl">
            <div className="p-5 border-b border-slate-100 dark:border-slate-800 flex items-start justify-between gap-3">
              <div>
                <h3 id="breakdown-popup-title" className="text-base font-bold text-slate-900 dark:text-slate-100">
                  {nameOfTarget(breakdownCell.fromMemberId)} ↔ {nameOfTarget(breakdownCell.toTargetId)}
                </h3>
                <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                  {Math.abs(breakdownCell.balance) < 0.01
                    ? 'Balance is settled'
                    : breakdownCell.balance > 0
                    ? `${nameOfTarget(breakdownCell.fromMemberId)} owes ${nameOfTarget(
                        breakdownCell.toTargetId
                      )} ${formatCurrency(breakdownCell.balance, ledger.currency)}`
                    : `${nameOfTarget(breakdownCell.toTargetId)} owes ${nameOfTarget(
                        breakdownCell.fromMemberId
                      )} ${formatCurrency(Math.abs(breakdownCell.balance), ledger.currency)}`}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setBreakdownCell(null)}
                className="min-h-[44px] min-w-[44px] -mr-2 -mt-2 flex items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
                aria-label="Close breakdown"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-5 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800">
              {breakdownCell.breakdown.length === 0 ? (
                <p className="text-xs text-slate-500 dark:text-slate-400 text-center py-6">
                  No shared expenses, contributions, or settlements between these parties yet.
                </p>
              ) : (
                breakdownCell.breakdown.map((item, idx) => (
                  <div key={`${item.id}-${idx}`} className="py-3 flex items-start justify-between gap-3 text-xs">
                    <div className="min-w-0">
                      <div className="font-semibold text-slate-900 dark:text-slate-100">
                        {item.description}
                      </div>
                      <div className="text-slate-500 dark:text-slate-400 mt-0.5">
                        <span className="font-numeric">{item.date}</span> · {item.category}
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
                      {item.signedAmount > 0 ? '+' : ''}
                      {formatCurrency(item.signedAmount, ledger.currency)}
                    </span>
                  </div>
                ))
              )}
            </div>

            {Math.abs(breakdownCell.balance) >= 0.01 && (
              <div className="p-4 pb-safe border-t border-slate-100 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => {
                    const payer =
                      breakdownCell.balance > 0
                        ? breakdownCell.fromMemberId
                        : breakdownCell.toTargetId;
                    const payee =
                      breakdownCell.balance > 0
                        ? breakdownCell.toTargetId
                        : breakdownCell.fromMemberId;
                    if (payer === JOINT_ACCOUNT_ID) {
                      openSettleModalWithDefaults(
                        breakdownCell.fromMemberId,
                        JOINT_ACCOUNT_ID,
                        Math.abs(breakdownCell.balance)
                      );
                    } else {
                      openSettleModalWithDefaults(payer, payee, Math.abs(breakdownCell.balance));
                    }
                  }}
                  className="w-full min-h-[46px] rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-sm font-semibold"
                >
                  Settle {formatCurrency(Math.abs(breakdownCell.balance), ledger.currency)}
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {/* + SETTLE DEBT MODAL */}
      {showSettleModal && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/55 backdrop-blur-xs p-0 sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="settle-debt-title"
        >
          <div className="w-full sm:max-w-md rounded-t-3xl sm:rounded-3xl bg-white dark:bg-[#131A22] border-t sm:border border-slate-200 dark:border-slate-800 p-6 pb-safe shadow-2xl">
            <div className="flex items-center justify-between gap-2">
              <h3 id="settle-debt-title" className="text-base font-bold text-slate-900 dark:text-slate-100">
                Settle Debt
              </h3>
              <button
                type="button"
                onClick={() => setShowSettleModal(false)}
                className="min-h-[44px] min-w-[44px] -mr-2 flex items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
                aria-label="Close settlement modal"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSubmitSettlement} className="mt-4 space-y-3.5">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Paid By
                  </label>
                  <select
                    value={settleFrom}
                    onChange={(e) => setSettleFrom(e.target.value)}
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
                    Paid To
                  </label>
                  <select
                    value={settleTo}
                    onChange={(e) => setSettleTo(e.target.value)}
                    className="w-full min-h-[44px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm text-slate-900 dark:text-slate-100"
                  >
                    <option value={JOINT_ACCOUNT_ID}>Joint Account</option>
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
                    Amount ({ledger.currency})
                  </label>
                  <input
                    type="number"
                    required
                    min="0.01"
                    step="0.01"
                    inputMode="decimal"
                    value={settleAmount}
                    onChange={(e) => setSettleAmount(e.target.value)}
                    placeholder="0.00"
                    className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm font-numeric font-bold text-slate-900 dark:text-slate-100"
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
                  placeholder="Bank transfer, Zelle, cash…"
                  className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm text-slate-900 dark:text-slate-100"
                />
              </div>

              {settleError && (
                <div className="rounded-xl bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-900 px-3.5 py-2.5 text-xs text-rose-800 dark:text-rose-200 flex items-center gap-2">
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

      {/* HOUSEHOLD ROSTER & OPTIONAL INVITES VIEW */}
      {subView === 'roster' && (
        <div className="space-y-4">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h2 className="text-base font-bold text-slate-900 dark:text-slate-100">
                Household Members
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {isAdmin
                  ? 'Add members for tracking with or without email. Send an optional invite whenever ready.'
                  : 'Household roster managed by your ledger admin.'}
              </p>
            </div>
            {isAdmin && (
              <button
                type="button"
                onClick={openAddMemberModal}
                className="min-h-[44px] px-3.5 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
              >
                <UserPlus className="w-4 h-4" />
                <span>Add Member</span>
              </button>
            )}
          </div>

          <div className="rounded-3xl bg-white dark:bg-[#131A22] border border-slate-200 dark:border-slate-800 divide-y divide-slate-100 dark:divide-slate-800 overflow-hidden">
            {activeMembers.map((m) => {
              const memberIsAdmin = isMemberAdmin(ledger, m);
              const hasEmail = Boolean(m.email && m.email.trim().length > 0);
              const statusLabel =
                m.inviteStatus === 'ACTIVE'
                  ? 'Active'
                  : m.inviteStatus === 'INVITED' || m.inviteStatus === 'PENDING'
                  ? 'Invited'
                  : 'Record-only';
              const mailtoHref = hasEmail
                ? buildInviteMailtoUrl({
                    email: m.email,
                    memberName: m.name,
                    householdName: ledger.householdName,
                    fileId: linkedFileId,
                    inviterName: activeMember.name,
                  })
                : '';

              return (
                <div
                  key={m.id}
                  className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                >
                  <div className="min-w-0">
                    <div className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                      {m.name} {m.id === activeMember.id ? '(You)' : ''}
                    </div>
                    <div className="mt-0.5 text-xs text-slate-500 dark:text-slate-400 flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
                      <span>{memberIsAdmin ? 'Admin' : 'Member'}</span>
                      <span aria-hidden="true">·</span>
                      <span>{statusLabel}</span>
                      <span aria-hidden="true">·</span>
                      <span className="truncate max-w-[220px]">
                        {hasEmail ? m.email : 'No email (tracking only)'}
                      </span>
                    </div>
                  </div>

                  {isAdmin && (
                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      {hasEmail ? (
                        <>
                          {m.inviteStatus === 'RECORD_ONLY' ? (
                            <button
                              type="button"
                              onClick={() => handleSendInviteForRecordOnly(m)}
                              className="min-h-[40px] px-3 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap"
                            >
                              <Send className="w-3.5 h-3.5" />
                              <span>Send Invite</span>
                            </button>
                          ) : (
                            <a
                              href={mailtoHref}
                              onClick={() => setInviteModalMember(m)}
                              className="min-h-[40px] px-3 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap"
                            >
                              <Send className="w-3.5 h-3.5" />
                              <span>Send Invite</span>
                            </a>
                          )}

                          <button
                            type="button"
                            onClick={() => handleCopyInviteLink(m.id)}
                            className="min-h-[40px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 inline-flex items-center gap-1.5 whitespace-nowrap"
                          >
                            {copiedKey === m.id ? (
                              <>
                                <Check className="w-3.5 h-3.5 text-emerald-600" />
                                <span>Copied</span>
                              </>
                            ) : (
                              <>
                                <Copy className="w-3.5 h-3.5" />
                                <span>Copy Link</span>
                              </>
                            )}
                          </button>
                        </>
                      ) : (
                        <button
                          type="button"
                          onClick={() => openEditMemberModal(m)}
                          className="min-h-[40px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium text-teal-700 dark:text-teal-400 hover:bg-teal-50/70 dark:hover:bg-teal-950/40 inline-flex items-center gap-1.5 whitespace-nowrap"
                        >
                          <Mail className="w-3.5 h-3.5" />
                          <span>Add Email</span>
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={() => openEditMemberModal(m)}
                        className="min-h-[40px] min-w-[40px] rounded-xl border border-slate-200 dark:border-slate-700 flex items-center justify-center text-slate-500 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-800"
                        aria-label={`Edit ${m.name}`}
                        title="Edit member"
                      >
                        <Pencil className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          {isAdmin && (
            <div className="rounded-3xl bg-white dark:bg-[#131A22] border border-slate-200 dark:border-slate-800 p-4 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                  Cross-Platform Auto-Link Invite URL
                </span>
                <button
                  type="button"
                  onClick={() => handleCopyInviteLink('roster_banner')}
                  className="min-h-[36px] px-3 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 inline-flex items-center gap-1.5 whitespace-nowrap"
                >
                  {copiedKey === 'roster_banner' ? (
                    <>
                      <Check className="w-3.5 h-3.5 text-emerald-600" />
                      <span>Copied</span>
                    </>
                  ) : (
                    <>
                      <Copy className="w-3.5 h-3.5" />
                      <span>Copy Invite Link</span>
                    </>
                  )}
                </button>
              </div>
              <p className="font-numeric text-[11px] text-teal-800 dark:text-teal-300 break-all">
                {liveInviteUrl}
              </p>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
                iPhone users open this link in Safari and tap Share → Add to Home Screen. Android users can open it in Chrome or link the same File ID in the KinLedger Android app.
              </p>
            </div>
          )}
        </div>
      )}

      {/* SEND INVITE EMAIL + COPY LINK FALLBACK MODAL */}
      {inviteModalMember && inviteModalMember.email && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/55 backdrop-blur-xs p-0 sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="send-invite-modal-title"
        >
          <div className="w-full sm:max-w-md rounded-t-3xl sm:rounded-3xl bg-white dark:bg-[#131A22] border-t sm:border border-slate-200 dark:border-slate-800 p-6 pb-safe shadow-2xl space-y-4">
            <div className="flex items-start justify-between gap-2">
              <div>
                <h3
                  id="send-invite-modal-title"
                  className="text-base font-bold text-slate-900 dark:text-slate-100"
                >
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
                aria-label="Close invite dialog"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="rounded-2xl bg-slate-50 dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 p-3.5 text-xs text-slate-600 dark:text-slate-300 space-y-2">
              <div className="font-numeric text-[11px] text-teal-800 dark:text-teal-300 break-all">
                {liveInviteUrl}
              </div>
              <p className="leading-relaxed">
                iPhone users open the link in Safari and tap <strong>Share → Add to Home Screen</strong>. Android users can open it in Chrome or install the KinLedger Android app and link the same File ID.
              </p>
            </div>

            <details className="text-xs text-slate-600 dark:text-slate-400">
              <summary className="cursor-pointer font-medium text-slate-700 dark:text-slate-300">
                Preview invite email text
              </summary>
              <pre className="mt-2 rounded-xl bg-slate-50 dark:bg-slate-900 p-3 text-[11px] whitespace-pre-wrap font-sans leading-relaxed text-slate-700 dark:text-slate-300">
                {buildInviteEmailBody({
                  memberName: inviteModalMember.name,
                  householdName: ledger.householdName,
                  fileId: linkedFileId,
                  inviterName: activeMember.name,
                })}
              </pre>
            </details>

            <div className="flex flex-col gap-2.5">
              <a
                href={buildInviteMailtoUrl({
                  email: inviteModalMember.email,
                  memberName: inviteModalMember.name,
                  householdName: ledger.householdName,
                  fileId: linkedFileId,
                  inviterName: activeMember.name,
                })}
                className="w-full min-h-[46px] rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-sm font-semibold flex items-center justify-center gap-2 transition"
              >
                <Mail className="w-4 h-4" />
                <span>Open Email App (Send Invite)</span>
              </a>
              <button
                type="button"
                onClick={() => handleCopyInviteLink('invite_modal')}
                className="w-full min-h-[46px] rounded-xl border border-slate-300 dark:border-slate-700 text-sm font-medium text-slate-800 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-800 flex items-center justify-center gap-2 transition"
              >
                {copiedKey === 'invite_modal' ? (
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

      {/* QUICK RECORD MODAL (Salary / Contribution / Investment / Add or Edit Member) */}
      {quickRecordMode && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/55 backdrop-blur-xs p-0 sm:p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full sm:max-w-md rounded-t-3xl sm:rounded-3xl bg-white dark:bg-[#131A22] border-t sm:border border-slate-200 dark:border-slate-800 p-6 pb-safe shadow-2xl">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-base font-bold text-slate-900 dark:text-slate-100">
                {quickRecordMode === 'salary'
                  ? 'Record Salary Entry'
                  : quickRecordMode === 'contribution'
                  ? 'Log Joint Account Contribution'
                  : quickRecordMode === 'investment'
                  ? 'Log Investment'
                  : editingMember
                  ? 'Edit Household Member'
                  : 'Add Household Member'}
              </h3>
              <button
                type="button"
                onClick={() => {
                  setQuickRecordMode(null);
                  setEditingMember(null);
                }}
                className="min-h-[44px] min-w-[44px] -mr-2 flex items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
                aria-label="Close form"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleQuickRecordSubmit} className="mt-4 space-y-3.5">
              {quickRecordMode === 'member' ? (
                <>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                      Member Name
                    </label>
                    <input
                      type="text"
                      required
                      value={memberName}
                      onChange={(e) => setMemberName(e.target.value)}
                      placeholder="Full name"
                      className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm text-slate-900 dark:text-slate-100"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                      Email Address (optional)
                    </label>
                    <input
                      type="email"
                      value={memberEmail}
                      onChange={(e) => setMemberEmail(e.target.value)}
                      placeholder="Leave blank for record-only tracking"
                      className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm text-slate-900 dark:text-slate-100"
                    />
                    <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                      Members without an email still work for salary, expenses, and proportional splits. You can add an email and send an invite anytime later.
                    </p>
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                        Monthly Net Salary (optional)
                      </label>
                      <input
                        type="number"
                        min="0"
                        step="0.01"
                        inputMode="decimal"
                        value={memberNetSalary}
                        onChange={(e) => setMemberNetSalary(e.target.value)}
                        placeholder="0.00"
                        className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm font-numeric text-slate-900 dark:text-slate-100"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                        Role
                      </label>
                      <select
                        value={memberRole}
                        onChange={(e) => setMemberRole(e.target.value as 'MEMBER' | 'ADMIN')}
                        className="w-full min-h-[44px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm text-slate-900 dark:text-slate-100"
                      >
                        <option value="MEMBER">Member</option>
                        <option value="ADMIN">Admin</option>
                      </select>
                    </div>
                  </div>
                </>
              ) : (
                <>
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                        {quickRecordMode === 'salary' ? 'Amount (Net or Gross)' : `Amount (${ledger.currency})`}
                      </label>
                      <input
                        type="number"
                        required
                        min="0.01"
                        step="0.01"
                        inputMode="decimal"
                        value={recAmount}
                        onChange={(e) => setRecAmount(e.target.value)}
                        placeholder="0.00"
                        className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm font-numeric font-bold text-slate-900 dark:text-slate-100"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                        Date
                      </label>
                      <input
                        type="date"
                        required
                        max={quickRecordMode === 'salary' ? undefined : getTodayLocalISO()}
                        value={recDate}
                        onChange={(e) => setRecDate(e.target.value)}
                        className="w-full min-h-[44px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm font-numeric text-slate-900 dark:text-slate-100"
                      />
                    </div>
                  </div>

                  {quickRecordMode === 'salary' && (
                    <div className="grid grid-cols-2 gap-3">
                      <div>
                        <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                          Tax Rate % (optional)
                        </label>
                        <input
                          type="number"
                          min="0"
                          max="99"
                          step="0.1"
                          value={recTaxRate}
                          onChange={(e) => setRecTaxRate(e.target.value)}
                          placeholder="0 if already post-tax"
                          className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm font-numeric text-slate-900 dark:text-slate-100"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                          Status
                        </label>
                        <select
                          value={recStatus}
                          onChange={(e) => setRecStatus(e.target.value as 'CREDITED' | 'SCHEDULED')}
                          className="w-full min-h-[44px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm text-slate-900 dark:text-slate-100"
                        >
                          <option value="CREDITED">Credited</option>
                          <option value="SCHEDULED">Remain to Credit</option>
                        </select>
                      </div>
                    </div>
                  )}

                  {quickRecordMode === 'investment' && (
                    <div>
                      <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                        Asset Type
                      </label>
                      <input
                        type="text"
                        required
                        value={recLabel}
                        onChange={(e) => setRecLabel(e.target.value)}
                        placeholder="e.g., Index Fund, 401(k), Treasury, Cash"
                        className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm text-slate-900 dark:text-slate-100"
                      />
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
                      placeholder="Optional memo"
                      className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm text-slate-900 dark:text-slate-100"
                    />
                  </div>
                </>
              )}

              {quickError && (
                <div className="rounded-xl bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-900 px-3.5 py-2.5 text-xs text-rose-800 dark:text-rose-200">
                  {quickError}
                </div>
              )}

              <div className="flex gap-2.5 pt-2">
                <button
                  type="button"
                  onClick={() => setQuickRecordMode(null)}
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
