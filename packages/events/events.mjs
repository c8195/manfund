/**
 * Pure domain helpers for Phase L5: Free Events, RFC 5545 .ics export & Licensed Catalog Gates.
 */
const APPROVED_MEETING_RE = /^https:\/\/(meet\.google\.com|teams\.microsoft\.com|([a-z0-9-]+\.)?zoom\.us)\/[^@\s]+$/;

export function validateEventInput({ title, startsAt, endsAt, capacity, meetingUrl, ticketPrice }) {
  if (ticketPrice !== undefined && ticketPrice !== null && Number(ticketPrice) !== 0) {
    throw new Error('PAID_TICKETING_DISABLED_ADR012');
  }
  const t = String(title ?? '').trim();
  const s = new Date(startsAt);
  const e = new Date(endsAt);
  const cap = Number(capacity);
  if (t.length < 3 || t.length > 140) throw new Error('INVALID_TITLE');
  if (Number.isNaN(s.getTime()) || Number.isNaN(e.getTime()) || e <= s) throw new Error('INVALID_EVENT_WINDOW');
  if (!Number.isInteger(cap) || cap < 1 || cap > 5000) throw new Error('INVALID_CAPACITY');
  const url = meetingUrl ? String(meetingUrl).trim() : null;
  if (url && !APPROVED_MEETING_RE.test(url)) throw new Error('UNAPPROVED_MEETING_PROVIDER');
  return { title: t, startsIso: s.toISOString(), endsIso: e.toISOString(), capacity: cap, meetingUrl: url };
}

export function buildIcsInvite({ id, title, startsAt, endsAt }) {
  const fmt = d => new Date(d).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
  return [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//MAN-FUND//Free Community Events//EN',
    'BEGIN:VEVENT',
    `UID:${id}@manfund.synthetic.invalid`,
    `SUMMARY:${String(title).replace(/[\r\n]/g, ' ')}`,
    `DTSTART:${fmt(startsAt)}`,
    `DTEND:${fmt(endsAt)}`,
    'END:VEVENT',
    'END:VCALENDAR',
  ].join('\r\n');
}
