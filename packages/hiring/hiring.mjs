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
  const isApplicant = row.applicant_id === viewerId;
  const isDelegate = !isOwner && !isApplicant;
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
    // Never expose applicant email unless explicit contact_consent_email is granted to the owner.
    ...(isOwner && row.contact_consent_email && row.applicant_email ? { applicantEmail: row.applicant_email } : {}),
    status: row.status,
    respectfulMessage: row.respectful_message,
    // Strictly hide internal_notes and advisory_suggestion from applicants and delegates!
    ...(isOwner ? { internalNotes: row.internal_notes, advisorySuggestion: row.advisory_suggestion } : {}),
    version: row.version,
    isOwner,
    isDelegate,
    canCoordinate: isOwner || row.can_coordinate === true,
    canMessageDelegate: row.can_message_delegate === true,
    submittedAt: row.submitted_at ? new Date(row.submitted_at).getTime() : null,
    decidedAt: row.decided_at ? new Date(row.decided_at).getTime() : null,
    updatedAt: row.updated_at ? new Date(row.updated_at).getTime() : null,
  };
}

/**
 * Encodes an opaque keyset pagination cursor (Mastodon/Bluesky pattern — avoids OFFSET drift).
 */
export function encodeKeysetCursor(timestampMs, id) {
  if (!Number.isFinite(timestampMs) || !id) return null;
  return Buffer.from(`${Math.trunc(timestampMs)}:${id}`, 'utf8').toString('base64url');
}

/**
 * Decodes and validates a keyset pagination cursor.
 */
export function parseKeysetCursor(raw) {
  if (!raw || typeof raw !== 'string') return null;
  let decoded;
  try {
    decoded = Buffer.from(raw, 'base64url').toString('utf8');
  } catch {
    throw new Error('MESSAGE_CURSOR_INVALID');
  }
  const m = /^(\d{10,16}):([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i.exec(decoded);
  if (!m) throw new Error('MESSAGE_CURSOR_INVALID');
  const ms = Number(m[1]);
  if (!Number.isSafeInteger(ms) || ms <= 0) throw new Error('MESSAGE_CURSOR_INVALID');
  return { timestamp: new Date(ms), id: m[2] };
}

/**
 * Validates a weekly interviewer availability window (Cal.com-style read-side constraint).
 */
export function validateAvailabilityWindow({ dayOfWeek, startMinute, endMinute, timezone = 'Asia/Kolkata' }) {
  const day = Number(dayOfWeek);
  const start = Number(startMinute);
  const end = Number(endMinute);
  if (!Number.isInteger(day) || day < 0 || day > 6) throw new Error('INVALID_AVAILABILITY_WINDOW');
  if (!Number.isInteger(start) || start < 0 || start > 1439) throw new Error('INVALID_AVAILABILITY_WINDOW');
  if (!Number.isInteger(end) || end < 1 || end > 1440 || start >= end) throw new Error('INVALID_AVAILABILITY_WINDOW');
  const tz = String(timezone || 'Asia/Kolkata').trim();
  try {
    Intl.DateTimeFormat('en-US', { timeZone: tz });
  } catch {
    throw new Error('INVALID_TIMEZONE');
  }
  return { dayOfWeek: day, startMinute: start, endMinute: end, timezone: tz };
}

/**
 * Checks whether a [scheduledAt, scheduledAt + durationMinutes) slot falls inside at least one
 * active weekly availability window for its timezone. Returns true if no windows are defined.
 */
export function isWithinAvailabilityWindows(windows, scheduledAt, durationMinutes) {
  if (!Array.isArray(windows) || windows.length === 0) return true;
  const startDate = scheduledAt instanceof Date ? scheduledAt : new Date(scheduledAt);
  const dayNames = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  for (const w of windows) {
    if (w.active === false) continue;
    const tz = w.timezone || 'Asia/Kolkata';
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: tz,
      weekday: 'short',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    }).formatToParts(startDate);
    const wd = parts.find(p => p.type === 'weekday')?.value;
    const hh = Number(parts.find(p => p.type === 'hour')?.value ?? -1);
    const mm = Number(parts.find(p => p.type === 'minute')?.value ?? -1);
    const dayIdx = dayNames.indexOf(wd);
    const startMin = hh * 60 + mm;
    const endMin = startMin + Number(durationMinutes || 30);
    if (dayIdx === Number(w.dayOfWeek) && startMin >= Number(w.startMinute) && endMin <= Number(w.endMinute)) {
      return true;
    }
  }
  return false;
}
