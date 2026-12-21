import assert from 'node:assert/strict';
import test from 'node:test';
import {
  assertOwnerDecision,
  projectApplicationForViewer,
  validateMeetingUrl,
  validateNotificationPreference,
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
