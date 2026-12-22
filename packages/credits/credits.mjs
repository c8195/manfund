/**
 * Pure domain helpers for Phase L1: Credits, Organizations, Ownership Transfer & Passkey Metadata.
 */
export const ALLOWED_ORG_TYPES = new Set(['COMPANY_STUDIO', 'SPONSOR_VENDOR']);
export const ALLOWED_FAN_KINDS = new Set(['FAN', 'CRITIC']);
export const ALLOWED_ORG_PERMS = new Set([
  'LISTINGS_EDIT', 'MEMBERS_INVITE', 'CREDITS_DRAFT', 'REPORTS_VIEW',
]);

export function validateHttpsUrl(url) {
  if (!url) return null;
  const trimmed = String(url).trim();
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:' || parsed.username || parsed.password) {
      throw new Error('INVALID_URL');
    }
    return parsed.toString();
  } catch {
    throw new Error('INVALID_URL');
  }
}

export function normalizePermissions(perms) {
  if (!Array.isArray(perms)) return [];
  return [...new Set(perms.map(p => String(p).trim().toUpperCase()).filter(p => ALLOWED_ORG_PERMS.has(p)))];
}

export function assertDistinctTransferParties(fromOwnerId, toOwnerId) {
  if (!fromOwnerId || !toOwnerId || fromOwnerId === toOwnerId) {
    throw new Error('SAME_OWNER_TRANSFER_DENIED');
  }
}

export function validateCreditDraft({ projectTitle, roleTitle, creditYear }) {
  const pt = String(projectTitle ?? '').trim();
  const rt = String(roleTitle ?? '').trim();
  if (pt.length < 2 || pt.length > 140) throw new Error('INVALID_PROJECT_TITLE');
  if (rt.length < 2 || rt.length > 100) throw new Error('INVALID_ROLE_TITLE');
  const yr = creditYear === undefined || creditYear === null || creditYear === '' ? null : Number(creditYear);
  if (yr !== null && (!Number.isInteger(yr) || yr < 1900 || yr > 2100)) {
    throw new Error('INVALID_CREDIT_YEAR');
  }
  return { projectTitle: pt, roleTitle: rt, creditYear: yr };
}
