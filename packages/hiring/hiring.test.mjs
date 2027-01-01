import assert from 'node:assert/strict';
import test from 'node:test';
import {
  assertOwnerDecision,
  isWithinAvailabilityWindows,
  projectApplicationForViewer,
  validateDataSharingConsent,
  validateMeetingUrl,
  validateNotificationPreference,
  validateTimezone,
} from './hiring.mjs';

test('MF-088 meeting URL validator allows only approved HTTPS providers without credentials', () => {
  assert.equal(validateMeetingUrl('https://meet.google.com/abc-defg-hij'), 'https://meet.google.com/abc-defg-hij');
  assert.equal(validateMeetingUrl('https://zoom.us/j/123456789'), 'https://zoom.us/j/123456789');
  assert.equal(validateMeetingUrl('https://teams.microsoft.com/l/meetup-join/xyz'), 'https://teams.microsoft.com/l/meetup-join/xyz');
  assert.equal(validateMeetingUrl(''), null);
  assert.throws(() => validateMeetingUrl('http://meet.google.com/abc'), /INVALID_MEETING_URL/);
  assert.throws(() => validateMeetingUrl('https://user:pass@meet.google.com/abc'), /INVALID_MEETING_URL/);
  assert.throws(() => validateMeetingUrl('javascript:alert(1)'), /INVALID_MEETING_URL/);
  assert.throws(() => validateMeetingUrl('https://evil.example/room'), /UNAPPROVED_MEETING_PROVIDER/);
});

test('MF-086 / MF-098 blocks automated consequential hiring decisions and invalid transitions', () => {
  assert.equal(assertOwnerDecision({ currentStatus: 'SUBMITTED', nextStatus: 'SHORTLISTED', humanActorId: 'u1' }), true);
  assert.throws(() => assertOwnerDecision({ currentStatus: 'SUBMITTED', nextStatus: 'SHORTLISTED', humanActorId: null }), /HUMAN_ACTOR_REQUIRED/);
  assert.throws(() => assertOwnerDecision({ currentStatus: 'SUBMITTED', nextStatus: 'REJECTED', humanActorId: 'u1', automatedOnly: true }), /AUTOMATED_DECISION_FORBIDDEN/);
  assert.throws(() => assertOwnerDecision({ currentStatus: 'REJECTED', nextStatus: 'SHORTLISTED', humanActorId: 'u1' }), /INVALID_APPLICATION_TRANSITION/);
  assert.throws(() => assertOwnerDecision({ currentStatus: 'WITHDRAWN', nextStatus: 'INTERVIEWING', humanActorId: 'u1' }), /INVALID_APPLICATION_TRANSITION/);
});

test('MF-052 mandatory security notification events cannot be muted', () => {
  assert.deepEqual(validateNotificationPreference({ eventType: 'INQUIRY_MESSAGE', inApp: true, email: false }), {
    eventType: 'INQUIRY_MESSAGE', inApp: true, email: false, mandatory: false,
  });
  assert.throws(() => validateNotificationPreference({ eventType: 'VAULT_SECURITY', inApp: true, email: false }), /MANDATORY_NOTIFICATION_LOCKED/);
  assert.throws(() => validateNotificationPreference({ eventType: 'SECURITY_ALERT', inApp: false, email: true }), /MANDATORY_NOTIFICATION_LOCKED/);
  assert.throws(() => validateNotificationPreference({ eventType: 'UNKNOWN', inApp: true, email: true }), /INVALID_EVENT_TYPE/);
});

test('MF-084 / MF-096 hides internal notes from applicants and hides email without explicit consent', () => {
  const row = {
    id: 'app-1',
    opportunity_id: 'opp-1',
    project_id: 'proj-1',
    owner_id: 'owner-1',
    applicant_id: 'cand-1',
    cover_note: 'Hi',
    qualifying_basis: 'PROVISIONAL_PENDING_REVIEW',
    contact_consent_email: false,
    contact_consent_phone: false,
    applicant_email: 'cand@example.invalid',
    status: 'UNDER_REVIEW',
    respectful_message: '',
    internal_notes: 'SECRET PANEL NOTE',
    advisory_suggestion: 'AI: 88',
    version: 2,
  };
  const asApplicant = projectApplicationForViewer(row, 'cand-1');
  assert.equal('internalNotes' in asApplicant, false);
  assert.equal('advisorySuggestion' in asApplicant, false);
  assert.equal('applicantEmail' in asApplicant, false);

  const asOwnerNoConsent = projectApplicationForViewer(row, 'owner-1');
  assert.equal(asOwnerNoConsent.internalNotes, 'SECRET PANEL NOTE');
  assert.equal('applicantEmail' in asOwnerNoConsent, false);

  const asOwnerWithConsent = projectApplicationForViewer({ ...row, contact_consent_email: true }, 'owner-1');
  assert.equal(asOwnerWithConsent.applicantEmail, 'cand@example.invalid');
});

test('J13 reconsideration, scoped consent validation, timezone & DST/midnight availability windows', () => {
  // Reconsideration requires explicit flag, human actor, reason, and ONLY targets UNDER_REVIEW
  assert.equal(assertOwnerDecision({
    currentStatus: 'WITHDRAWN',
    nextStatus: 'UNDER_REVIEW',
    humanActorId: 'owner-1',
    reconsider: true,
    reason: 'Candidate withdrew by mistake',
  }), true);
  assert.equal(assertOwnerDecision({
    currentStatus: 'REJECTED',
    nextStatus: 'UNDER_REVIEW',
    humanActorId: 'rev-2',
    reconsider: true,
    reason: 'New portfolio submitted',
  }), true);
  assert.throws(() => assertOwnerDecision({
    currentStatus: 'WITHDRAWN',
    nextStatus: 'UNDER_REVIEW',
    humanActorId: 'owner-1',
    reconsider: true,
    reason: '',
  }), /REASON_REQUIRED/);
  assert.throws(() => assertOwnerDecision({
    currentStatus: 'REJECTED',
    nextStatus: 'SHORTLISTED',
    humanActorId: 'owner-1',
    reconsider: true,
    reason: 'Skip review',
  }), /INVALID_APPLICATION_TRANSITION/);
  assert.throws(() => assertOwnerDecision({
    currentStatus: 'WITHDRAWN',
    nextStatus: 'UNDER_REVIEW',
    humanActorId: 'owner-1',
    reconsider: true,
    reason: 'Auto reopen',
    automatedOnly: true,
  }), /AUTOMATED_DECISION_FORBIDDEN/);

  // Scoped consent validation (including optional startsAt)
  const now = Date.parse('2026-12-30T12:00:00Z');
  const valid = validateDataSharingConsent({
    purpose: 'hiring_review',
    category: 'email',
    expiresAt: '2027-01-15T12:00:00Z',
    nowMs: now,
  });
  assert.deepEqual(valid, {
    purpose: 'HIRING_REVIEW',
    category: 'EMAIL',
    startsAt: new Date(now),
    expiresAt: new Date('2027-01-15T12:00:00Z'),
  });
  const futureWindow = validateDataSharingConsent({
    purpose: 'OFFER_PREPARATION',
    category: 'EMAIL',
    startsAt: '2027-01-05T12:00:00Z',
    expiresAt: '2027-01-15T12:00:00Z',
    nowMs: now,
  });
  assert.deepEqual(futureWindow.startsAt, new Date('2027-01-05T12:00:00Z'));
  assert.throws(() => validateDataSharingConsent({ purpose: 'HIRING_REVIEW', category: 'EMAIL', startsAt: 'not-a-date', expiresAt: '2027-01-15T12:00:00Z', nowMs: now }), /INVALID_CONSENT_START/);
  assert.throws(() => validateDataSharingConsent({ purpose: 'HIRING_REVIEW', category: 'EMAIL', startsAt: '2027-01-20T12:00:00Z', expiresAt: '2027-01-15T12:00:00Z', nowMs: now }), /INVALID_CONSENT_EXPIRY/);
  assert.throws(() => validateDataSharingConsent({ purpose: 'MARKETING', category: 'EMAIL', expiresAt: '2027-01-15T12:00:00Z', nowMs: now }), /INVALID_CONSENT_PURPOSE/);
  assert.throws(() => validateDataSharingConsent({ purpose: 'HIRING_REVIEW', category: 'ID_SCAN', expiresAt: '2027-01-15T12:00:00Z', nowMs: now }), /INVALID_CONSENT_CATEGORY/);
  assert.throws(() => validateDataSharingConsent({ purpose: 'HIRING_REVIEW', category: 'EMAIL', expiresAt: '2026-12-29T12:00:00Z', nowMs: now }), /INVALID_CONSENT_EXPIRY/);
  assert.throws(() => validateDataSharingConsent({ purpose: 'HIRING_REVIEW', category: 'EMAIL', expiresAt: '2028-02-01T12:00:00Z', nowMs: now }), /INVALID_CONSENT_EXPIRY/);

  // Defense-in-depth JS projection: future startsAt and OFFER_PREPARATION without active offer hide email
  const baseApp = {
    id: 'app-1', opportunity_id: 'opp-1', project_id: 'proj-1', owner_id: 'owner-1', applicant_id: 'cand-1',
    cover_note: 'Hi', qualifying_basis: 'PROVISIONAL_PENDING_REVIEW', contact_consent_email: true,
    contact_consent_phone: false, applicant_email: 'cand@example.invalid', status: 'SHORTLISTED',
    respectful_message: '', version: 1,
  };
  assert.equal(projectApplicationForViewer({
    ...baseApp,
    consent_grants: [{ recipientId: 'owner-1', category: 'EMAIL', purpose: 'HIRING_REVIEW', startsAt: Date.now() + 60_000, expiresAt: Date.now() + 120_000, revokedAt: null }],
  }, 'owner-1').applicantEmail, undefined);
  assert.equal(projectApplicationForViewer({
    ...baseApp,
    has_active_offer: false,
    consent_grants: [{ recipientId: 'owner-1', category: 'EMAIL', purpose: 'OFFER_PREPARATION', startsAt: Date.now() - 60_000, expiresAt: Date.now() + 120_000, revokedAt: null }],
  }, 'owner-1').applicantEmail, undefined);
  assert.equal(projectApplicationForViewer({
    ...baseApp,
    has_active_offer: true,
    consent_grants: [{ recipientId: 'owner-1', category: 'EMAIL', purpose: 'OFFER_PREPARATION', startsAt: Date.now() - 60_000, expiresAt: Date.now() + 120_000, revokedAt: null }],
  }, 'owner-1').applicantEmail, 'cand@example.invalid');

  // Timezone validation
  assert.equal(validateTimezone('Asia/Kolkata'), 'Asia/Kolkata');
  assert.equal(validateTimezone('America/New_York'), 'America/New_York');
  assert.throws(() => validateTimezone('Mars/Olympus'), /INVALID_TIMEZONE/);

  // DST spring-forward: 2026-03-08 America/New_York 01:45 EST + 30m = 03:15 EDT (exceeds 01:00-02:30 window!)
  assert.equal(
    isWithinAvailabilityWindows(
      [{ dayOfWeek: 0, startMinute: 60, endMinute: 150, timezone: 'America/New_York', active: true }],
      new Date('2026-03-08T06:45:00Z'),
      30,
    ),
    false,
  );
  // DST fall-back: 2026-11-01 America/New_York 01:30 EDT + 60m = 01:30 EST; window 01:00-01:45 must reject
  assert.equal(
    isWithinAvailabilityWindows(
      [{ dayOfWeek: 0, startMinute: 60, endMinute: 105, timezone: 'America/New_York', active: true }],
      new Date('2026-11-01T05:30:00Z'),
      60,
    ),
    false,
  );
  // DST fall-back inside 01:00-02:00 window accepts full 60m inside repeated 01:00 hour
  assert.equal(
    isWithinAvailabilityWindows(
      [{ dayOfWeek: 0, startMinute: 60, endMinute: 120, timezone: 'America/New_York', active: true }],
      new Date('2026-11-01T05:30:00Z'),
      60,
    ),
    true,
  );
  // Midnight crossing across contiguous Sun [23:30,24:00] + Mon [00:00,01:00] UTC windows
  assert.equal(
    isWithinAvailabilityWindows(
      [
        { dayOfWeek: 0, startMinute: 1410, endMinute: 1440, timezone: 'UTC', active: true },
        { dayOfWeek: 1, startMinute: 0, endMinute: 60, timezone: 'UTC', active: true },
      ],
      new Date('2026-03-08T23:45:00Z'),
      30,
    ),
    true,
  );
  // Midnight crossing without Monday window must reject
  assert.equal(
    isWithinAvailabilityWindows(
      [{ dayOfWeek: 0, startMinute: 1410, endMinute: 1440, timezone: 'UTC', active: true }],
      new Date('2026-03-08T23:45:00Z'),
      30,
    ),
    false,
  );
  // Exact midnight end (23:30 UTC + 30m = 00:00) fits single Sun [23:30, 24:00] window
  assert.equal(
    isWithinAvailabilityWindows(
      [{ dayOfWeek: 0, startMinute: 1410, endMinute: 1440, timezone: 'UTC', active: true }],
      new Date('2026-03-08T23:30:00Z'),
      30,
    ),
    true,
  );
  // IST/UTC boundary: 04:30 UTC = 10:00 IST on Monday
  assert.equal(
    isWithinAvailabilityWindows(
      [{ dayOfWeek: 1, startMinute: 600, endMinute: 660, timezone: 'Asia/Kolkata', active: true }],
      new Date('2026-03-09T04:30:00Z'),
      30,
    ),
    true,
  );
});
