import { KinLedgerData, Member } from '../types/kinledger';

export const LIVE_PWA_BASE_URL = 'https://jaimintheexplorer.github.io/kinledger-pwa/';

export function buildInviteUrl(fileId: string): string {
  const cleanId = fileId.trim();
  return `${LIVE_PWA_BASE_URL}#fileId=${encodeURIComponent(cleanId)}`;
}

export function buildInviteEmailSubject(householdName: string): string {
  const name = householdName.trim() || 'KinLedger Household';
  return `You're invited to join ${name} on KinLedger`;
}

export function buildInviteEmailBody(params: {
  memberName: string;
  householdName: string;
  fileId: string;
  inviterName?: string;
}): string {
  const { memberName, householdName, fileId, inviterName } = params;
  const inviteUrl = buildInviteUrl(fileId);
  const cleanHousehold = householdName.trim() || 'KinLedger Household';
  const greeting = memberName.trim() ? `Hi ${memberName.trim()},` : 'Hi,';
  const senderLine = inviterName?.trim()
    ? `${inviterName.trim()} invited you to join "${cleanHousehold}" on KinLedger.`
    : `You have been invited to join "${cleanHousehold}" on KinLedger.`;

  return [
    greeting,
    '',
    senderLine,
    '',
    'Open this link to connect automatically (no manual File ID copy-pasting needed):',
    inviteUrl,
    '',
    'How to get started:',
    '- iPhone users: Open the link in Safari, then tap Share -> Add to Home Screen to install the KinLedger PWA.',
    `- Android users: Open the link in Chrome to use the PWA, or install the KinLedger Android app and link the same Google Drive File ID (${fileId.trim()}).`,
    '',
    'After signing in with Google, enter your email address to create your first-time password and activate your account.',
  ].join('\n');
}

export function buildInviteMailtoUrl(params: {
  email: string;
  memberName: string;
  householdName: string;
  fileId: string;
  inviterName?: string;
}): string {
  const cleanEmail = params.email.trim();
  const subject = encodeURIComponent(buildInviteEmailSubject(params.householdName));
  const body = encodeURIComponent(buildInviteEmailBody(params));
  return `mailto:${encodeURIComponent(cleanEmail)}?subject=${subject}&body=${body}`;
}

/**
 * Platform-agnostic Admin check.
 * Never hardcodes Admin to Android: whichever user created the ledger (iPhone PWA or Android)
 * or holds the ADMIN role can manage household members, send invites, and share the Drive File ID.
 */
export function isMemberAdmin(ledger: KinLedgerData, member: Member): boolean {
  if (member.role === 'ADMIN' || member.isAdmin === true) {
    return true;
  }

  // Fallback for legacy ledgers without explicit role fields: recognize ownerEmail or founding member
  const hasExplicitAdmin = ledger.members.some(
    (m) => m.inviteStatus !== 'DISABLED' && (m.role === 'ADMIN' || m.isAdmin === true)
  );
  if (hasExplicitAdmin) {
    return false;
  }

  const ownerEmail = typeof ledger.ownerEmail === 'string' ? ledger.ownerEmail.trim().toLowerCase() : '';
  if (ownerEmail && member.email && member.email.trim().toLowerCase() === ownerEmail) {
    return true;
  }

  const firstActive = ledger.members.find((m) => m.inviteStatus !== 'DISABLED');
  return firstActive?.id === member.id;
}
