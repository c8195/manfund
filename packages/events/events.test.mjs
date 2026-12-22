import assert from 'node:assert/strict';
import test from 'node:test';
import { buildIcsInvite, validateEventInput } from './events.mjs';

test('validateEventInput blocks paid ticketing and unapproved meeting links', () => {
  assert.throws(() => validateEventInput({ title: 'Meetup', startsAt: '2026-12-25T10:00:00Z', endsAt: '2026-12-25T12:00:00Z', capacity: 20, ticketPrice: 500 }), /PAID_TICKETING_DISABLED_ADR012/);
  assert.throws(() => validateEventInput({ title: 'Meetup', startsAt: '2026-12-25T10:00:00Z', endsAt: '2026-12-25T12:00:00Z', capacity: 20, meetingUrl: 'https://evil.example/call' }), /UNAPPROVED_MEETING_PROVIDER/);
  assert.equal(validateEventInput({ title: 'Meetup', startsAt: '2026-12-25T10:00:00Z', endsAt: '2026-12-25T12:00:00Z', capacity: 20, meetingUrl: 'https://meet.google.com/abc-defg-hij' }).capacity, 20);
});

test('buildIcsInvite emits valid VCALENDAR block', () => {
  const ics = buildIcsInvite({ id: 'evt-1', title: 'Cinematography Q&A', startsAt: '2026-12-25T10:00:00Z', endsAt: '2026-12-25T11:00:00Z' });
  assert.match(ics, /BEGIN:VCALENDAR/);
  assert.match(ics, /SUMMARY:Cinematography Q&A/);
  assert.match(ics, /END:VCALENDAR/);
});
