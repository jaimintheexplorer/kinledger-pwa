import { HouseholdMember, WorkspaceSnapshot } from '../types/kinledger';

export const LIVE_PWA_BASE_URL = 'https://jaimintheexplorer.github.io/kinledger-pwa/';

export function buildInviteUrl(fileId: string): string {
  const cleanId = fileId.trim();
  return `${LIVE_PWA_BASE_URL}#fileId=${encodeURIComponent(cleanId)}`;
}

export function buildInviteEmailSubject(): string {
  return `You're invited to join KinLedger`;
}

export function buildInviteEmailBody(params: {
  memberName: string;
  fileId: string;
  inviterName?: string;
}): string {
  const { memberName, fileId, inviterName } = params;
  const inviteUrl = buildInviteUrl(fileId);
  const greeting = memberName.trim() ? `Hi ${memberName.trim()},` : 'Hi,';
  const senderLine = inviterName?.trim()
    ? `${inviterName.trim()} invited you to join their shared household ledger on KinLedger.`
    : `You have been invited to join a shared household ledger on KinLedger.`;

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
  fileId: string;
  inviterName?: string;
}): string {
  const cleanEmail = params.email.trim();
  const subject = encodeURIComponent(buildInviteEmailSubject());
  const body = encodeURIComponent(buildInviteEmailBody(params));
  return `mailto:${encodeURIComponent(cleanEmail)}?subject=${subject}&body=${body}`;
}

/**
 * Platform-agnostic Admin check.
 * Uses Schema v6 `member.isAdmin === true`. Never hardcodes Admin to Android:
 * whichever user created the workspace (iPhone PWA or Android) has `isAdmin: true`.
 */
export function isMemberAdmin(snapshot: WorkspaceSnapshot, member: HouseholdMember): boolean {
  if (member.isAdmin === true) return true;
  const hasExplicitAdmin = snapshot.members.some((m) => m.isActive && m.isAdmin === true);
  if (hasExplicitAdmin) return false;
  const firstActive = snapshot.members.find((m) => m.isActive);
  return firstActive?.id === member.id;
}
