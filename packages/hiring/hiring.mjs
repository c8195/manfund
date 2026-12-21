export const APPLICATION_STATUSES = [
  'DRAFT',
  'SUBMITTED',
  'UNDER_REVIEW',
  'SHORTLISTED',
  'INTERVIEWING',
  'REJECTED',
  'WITHDRAWN',
];

export const NOTIFICATION_EVENT_TYPES = [
  'APPLICATION_STATUS',
  'INTERVIEW_SCHEDULED',
  'INQUIRY_MESSAGE',
  'VAULT_SECURITY',
  'SECURITY_ALERT',
];

export const MANDATORY_NOTIFICATION_EVENTS = new Set(['VAULT_SECURITY', 'SECURITY_ALERT']);

const OWNER_TRANSITIONS = {
  SUBMITTED: new Set(['UNDER_REVIEW', 'SHORTLISTED', 'REJECTED']),
  UNDER_REVIEW: new Set(['SHORTLISTED', 'REJECTED']),
  SHORTLISTED: new Set(['INTERVIEWING', 'REJECTED']),
  INTERVIEWING: new Set(['REJECTED']),
  DRAFT: new Set([]),
  REJECTED: new Set([]),
  WITHDRAWN: new Set([]),
};

const APPROVED_MEETING_HOST = /^https:\/\/(meet\.google\.com|teams\.microsoft\.com|([a-z0-9-]+\.)?zoom\.us)\/[A-Za-z0-9/?=&._%-]+$/;

/**
 * Validates external meeting URLs strictly (MF-088).
 * Blocks http:, javascript:, data:, embedded credentials, and unapproved hosts.
 */
export function validateMeetingUrl(raw) {
  if (raw === null || raw === undefined || String(raw).trim() === '') return null;
  const trimmed = String(raw).trim();
  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error('INVALID_MEETING_URL');
  }
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password) {
    throw new Error('INVALID_MEETING_URL');
  }
  if (!APPROVED_MEETING_HOST.test(trimmed)) {
    throw new Error('UNAPPROVED_MEETING_PROVIDER');
  }
  return trimmed;
}

/**
 * Enforces owner transition state machine (MF-086 / MF-098).
 * Rejects automated consequential decisions lacking a human actor ID.
 */
export function assertOwnerDecision({ currentStatus, nextStatus, humanActorId, automatedOnly = false }) {
  if (automatedOnly) throw new Error('AUTOMATED_DECISION_FORBIDDEN');
  if (!OWNER_TRANSITIONS[currentStatus]?.has(nextStatus)) {
    throw new Error('INVALID_APPLICATION_TRANSITION');
  }
  if (['SHORTLISTED', 'INTERVIEWING', 'REJECTED'].includes(nextStatus) && !humanActorId) {
    throw new Error('HUMAN_ACTOR_REQUIRED');
  }
  return true;
}

/**
 * Enforces MF-052 mandatory security notifications cannot be muted.
 */
export function validateNotificationPreference({ eventType, inApp, email }) {
  if (!NOTIFICATION_EVENT_TYPES.includes(eventType)) {
    throw new Error('INVALID_EVENT_TYPE');
  }
  const mandatory = MANDATORY_NOTIFICATION_EVENTS.has(eventType);
  if (mandatory && (!inApp || !email)) {
    throw new Error('MANDATORY_NOTIFICATION_LOCKED');
  }
  return {
    eventType,
    inApp: mandatory ? true : Boolean(inApp),
    email: mandatory ? true : Boolean(email),
    mandatory,
  };
}

/**
 * Strips owner-only internal notes and unconsented contact fields before returning to applicants (MF-084 / MF-096).
 */
export function projectApplicationForViewer(row, viewerId) {
  const isOwner = row.owner_id === viewerId;
  return {
    id: row.id,
    opportunityId: row.opportunity_id,
    opportunityTitle: row.opportunity_title ?? null,
    projectId: row.project_id,
    projectTitle: row.project_title ?? null,
    applicantId: row.applicant_id,
    applicantStageName: row.applicant_stage_name ?? null,
    coverNote: row.cover_note,
    qualifyingBasis: row.qualifying_basis,
    contactConsentEmail: Boolean(row.contact_consent_email),
    contactConsentPhone: Boolean(row.contact_consent_phone),
    // Never expose applicant email unless explicit contact_consent_email is granted.
    ...(isOwner && row.contact_consent_email && row.applicant_email ? { applicantEmail: row.applicant_email } : {}),
    status: row.status,
    respectfulMessage: row.respectful_message,
    // Strictly hide internal_notes and advisory_suggestion from applicants!
    ...(isOwner ? { internalNotes: row.internal_notes, advisorySuggestion: row.advisory_suggestion } : {}),
    version: row.version,
    isOwner,
    submittedAt: row.submitted_at ? new Date(row.submitted_at).getTime() : null,
    decidedAt: row.decided_at ? new Date(row.decided_at).getTime() : null,
    updatedAt: row.updated_at ? new Date(row.updated_at).getTime() : null,
  };
}
