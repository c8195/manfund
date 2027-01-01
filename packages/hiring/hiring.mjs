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

export const CONSENT_PURPOSES = [
  'HIRING_REVIEW',
  'INTERVIEW_COORDINATION',
  'OFFER_PREPARATION',
];

export const CONSENT_CATEGORIES = [
  'EMAIL',
  'PHONE',
  'PORTFOLIO_LINK',
  'CONTACT_SUMMARY',
];

const OWNER_TRANSITIONS = {
  SUBMITTED: new Set(['UNDER_REVIEW', 'SHORTLISTED', 'REJECTED']),
  UNDER_REVIEW: new Set(['SHORTLISTED', 'REJECTED']),
  SHORTLISTED: new Set(['INTERVIEWING', 'REJECTED']),
  INTERVIEWING: new Set(['REJECTED']),
  DRAFT: new Set([]),
  REJECTED: new Set([]),
  WITHDRAWN: new Set([]),
};

const RECONSIDER_FROM_STATUSES = new Set(['WITHDRAWN', 'REJECTED']);

const DTF_CACHE = new Map();
function getTimeZoneFormatter(tz) {
  let fmt = DTF_CACHE.get(tz);
  if (!fmt) {
    fmt = new Intl.DateTimeFormat('en-US', {
      timeZone: tz,
      weekday: 'short',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    });
    DTF_CACHE.set(tz, fmt);
  }
  return fmt;
}

/**
 * Validates an IANA timezone identifier (MF-088 / J13).
 */
export function validateTimezone(raw = 'Asia/Kolkata') {
  const tz = String(raw ?? 'Asia/Kolkata').trim() || 'Asia/Kolkata';
  try {
    getTimeZoneFormatter(tz);
  } catch {
    throw new Error('INVALID_TIMEZONE');
  }
  return tz;
}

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
 * Enforces owner/permitted-reviewer transition state machine (MF-086 / MF-098 / J13).
 * Rejects automated consequential decisions lacking a human actor ID.
 * Reconsideration requires explicit reconsider=true, human actor, and reason, and only reopens to UNDER_REVIEW.
 */
export function assertOwnerDecision({ currentStatus, nextStatus, humanActorId, automatedOnly = false, reconsider = false, reason = '' }) {
  if (automatedOnly) throw new Error('AUTOMATED_DECISION_FORBIDDEN');
  if (reconsider) {
    if (!RECONSIDER_FROM_STATUSES.has(currentStatus) || nextStatus !== 'UNDER_REVIEW') {
      throw new Error('INVALID_APPLICATION_TRANSITION');
    }
    if (!humanActorId) throw new Error('HUMAN_ACTOR_REQUIRED');
    if (String(reason ?? '').trim().length < 3) throw new Error('REASON_REQUIRED');
    return true;
  }
  if (!OWNER_TRANSITIONS[currentStatus]?.has(nextStatus)) {
    throw new Error('INVALID_APPLICATION_TRANSITION');
  }
  if (['SHORTLISTED', 'INTERVIEWING', 'REJECTED'].includes(nextStatus) && !humanActorId) {
    throw new Error('HUMAN_ACTOR_REQUIRED');
  }
  return true;
}

/**
 * Validates scoped data-sharing consent binding (MF-096 / J13).
 * Supports optional time-bounded startsAt (defaulting to nowMs).
 */
export function validateDataSharingConsent({ purpose, category, startsAt, expiresAt, nowMs = Date.now() }) {
  const normPurpose = String(purpose ?? '').trim().toUpperCase();
  const normCategory = String(category ?? '').trim().toUpperCase();
  if (!CONSENT_PURPOSES.includes(normPurpose)) throw new Error('INVALID_CONSENT_PURPOSE');
  if (!CONSENT_CATEGORIES.includes(normCategory)) throw new Error('INVALID_CONSENT_CATEGORY');
  let start = new Date(nowMs);
  if (startsAt !== undefined && startsAt !== null && startsAt !== '') {
    start = new Date(startsAt);
    if (typeof startsAt !== 'string' || !Number.isFinite(start.getTime())) {
      throw new Error('INVALID_CONSENT_START');
    }
    if (start.getTime() > nowMs + 365 * 24 * 60 * 60_000) {
      throw new Error('INVALID_CONSENT_START');
    }
  }
  const exp = new Date(expiresAt);
  if (typeof expiresAt !== 'string' || !Number.isFinite(exp.getTime())) {
    throw new Error('INVALID_CONSENT_EXPIRY');
  }
  if (exp.getTime() <= nowMs || exp.getTime() <= start.getTime() || exp.getTime() > Math.max(nowMs, start.getTime()) + 365 * 24 * 60 * 60_000) {
    throw new Error('INVALID_CONSENT_EXPIRY');
  }
  return { purpose: normPurpose, category: normCategory, startsAt: start, expiresAt: exp };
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
  const rawGrants = Array.isArray(row.consent_grants) ? row.consent_grants : null;
  const visibleGrants = rawGrants
    ? rawGrants.filter(g => isApplicant || g.recipientId === viewerId)
    : null;
  const nowMs = row.server_now_ms !== undefined && row.server_now_ms !== null && Number.isFinite(Number(row.server_now_ms))
    ? Number(row.server_now_ms)
    : Date.now();
  const hasActiveOffer = row.has_active_offer === true;
  const hasScopedEmailGrant = Boolean(
    visibleGrants && visibleGrants.some(g => {
      if (g.recipientId !== viewerId || g.category !== 'EMAIL' || g.revokedAt) return false;
      const startMs = g.startsAt ? new Date(g.startsAt).getTime() : 0;
      const expMs = g.expiresAt ? new Date(g.expiresAt).getTime() : Infinity;
      if (!Number.isFinite(startMs) || startMs > nowMs) return false;
      if (!Number.isFinite(expMs) || expMs <= nowMs) return false;
      if (g.purpose === 'OFFER_PREPARATION') return hasActiveOffer;
      return !g.purpose || g.purpose === 'HIRING_REVIEW' || g.purpose === 'INTERVIEW_COORDINATION';
    }),
  );
  const canSeeEmail = (isOwner && Boolean(row.contact_consent_email) && (!visibleGrants || hasScopedEmailGrant))
    || (isDelegate && hasScopedEmailGrant);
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
    // Never expose applicant email unless explicit, active, scoped consent is granted to this authorized recipient.
    ...(canSeeEmail && row.applicant_email ? { applicantEmail: row.applicant_email } : {}),
    status: row.status,
    respectfulMessage: row.respectful_message,
    ...(row.decision_reason !== undefined ? { decisionReason: row.decision_reason || '' } : {}),
    ...(row.human_actor_id !== undefined ? { decidedBy: row.human_actor_id || null } : {}),
    // Strictly hide internal_notes and advisory_suggestion from applicants and delegates!
    ...(isOwner ? { internalNotes: row.internal_notes, advisorySuggestion: row.advisory_suggestion } : {}),
    version: row.version,
    isOwner,
    isDelegate,
    canCoordinate: isOwner || row.can_coordinate === true,
    canMessageDelegate: row.can_message_delegate === true,
    canDecide: isOwner || row.can_decide === true,
    ...(row.effective_plan_version !== undefined ? { effectivePlanVersion: row.effective_plan_version ?? null } : {}),
    ...(row.plan_agreement_revision !== undefined ? { planAgreementRevision: row.plan_agreement_revision ?? null } : {}),
    ...(visibleGrants !== null ? { consentGrants: visibleGrants } : {}),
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
  const tz = validateTimezone(timezone);
  return { dayOfWeek: day, startMinute: start, endMinute: end, timezone: tz };
}

const WEEKDAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
function wallClockMinute(fmt, dateMs) {
  const parts = fmt.formatToParts(new Date(dateMs));
  const wd = parts.find(p => p.type === 'weekday')?.value;
  const hh = Number(parts.find(p => p.type === 'hour')?.value ?? -1);
  const mm = Number(parts.find(p => p.type === 'minute')?.value ?? -1);
  return { dayIdx: WEEKDAY_NAMES.indexOf(wd), minute: hh * 60 + mm };
}

/**
 * Checks whether the real UTC instant interval [scheduledAt, scheduledAt + durationMinutes)
 * is completely covered by active weekly availability windows within a single timezone.
 * Handles DST spring-forward, DST fall-back, and midnight-crossing contiguous windows accurately.
 * Returns true if no windows are defined.
 */
export function isWithinAvailabilityWindows(windows, scheduledAt, durationMinutes) {
  if (!Array.isArray(windows) || windows.length === 0) return true;
  const startDate = scheduledAt instanceof Date ? scheduledAt : new Date(scheduledAt);
  const startMs = startDate.getTime();
  const duration = Number(durationMinutes || 30);
  if (!Number.isFinite(startMs) || !Number.isFinite(duration) || duration <= 0) return false;
  const endMs = startMs + duration * 60_000;

  // Group active windows by timezone so contiguous midnight-spanning windows in the same zone compose cleanly.
  const byTz = new Map();
  for (const w of windows) {
    if (w.active === false) continue;
    const tz = String(w.timezone || 'Asia/Kolkata').trim() || 'Asia/Kolkata';
    let list = byTz.get(tz);
    if (!list) {
      list = [];
      byTz.set(tz, list);
    }
    list.push(w);
  }
  if (byTz.size === 0) return true;

  for (const [tz, tzWindows] of byTz.entries()) {
    let fmt;
    try {
      fmt = getTimeZoneFormatter(tz);
    } catch {
      continue;
    }
    const coversInstant = (ms) => {
      const { dayIdx, minute } = wallClockMinute(fmt, ms);
      return tzWindows.some(w =>
        dayIdx === Number(w.dayOfWeek)
        && minute >= Number(w.startMinute)
        && minute < Number(w.endMinute),
      );
    };
    let allCovered = true;
    const stepMs = 60_000;
    for (let t = startMs; t < endMs; t += stepMs) {
      if (!coversInstant(t)) {
        allCovered = false;
        break;
      }
    }
    if (allCovered && coversInstant(endMs - 1)) {
      return true;
    }
  }
  return false;
}
