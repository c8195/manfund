import assert from 'node:assert/strict';
import test from 'node:test';
import { createLoopbackSmtpTransport } from './email-outbox-worker.mjs';
import { encodeKeysetCursor, isWithinAvailabilityWindows, parseKeysetCursor, validateAvailabilityWindow } from './hiring.mjs';

test('createLoopbackSmtpTransport rejects non-loopback hosts', () => {
  assert.throws(() => createLoopbackSmtpTransport({ host: 'smtp.example.com', port: 1025 }), /NON_LOOPBACK_SMTP_DENIED/);
  assert.throws(() => createLoopbackSmtpTransport({ host: '127.0.0.1', port: 99999 }), /INVALID_SMTP_PORT/);
  const t = createLoopbackSmtpTransport({ host: '127.0.0.1', port: 1025 });
  assert.ok(t);
  t.close();
});

test('keyset cursor round-trips timestamp + uuid and rejects malformed cursors', () => {
  const id = '11111111-2222-4333-8444-555555555555';
  const ms = 1766289600000;
  const cursor = encodeKeysetCursor(ms, id);
  const parsed = parseKeysetCursor(cursor);
  assert.equal(parsed.timestamp.getTime(), ms);
  assert.equal(parsed.id, id);
  assert.throws(() => parseKeysetCursor('not-a-valid-cursor'), /MESSAGE_CURSOR_INVALID/);
});

test('availability window validation and timezone containment check', () => {
  const win = validateAvailabilityWindow({ dayOfWeek: 1, startMinute: 600, endMinute: 1080, timezone: 'Asia/Kolkata' });
  assert.equal(win.dayOfWeek, 1);
  assert.throws(() => validateAvailabilityWindow({ dayOfWeek: 7, startMinute: 600, endMinute: 1080 }), /INVALID_AVAILABILITY_WINDOW/);
  assert.throws(() => validateAvailabilityWindow({ dayOfWeek: 1, startMinute: 1080, endMinute: 600 }), /INVALID_AVAILABILITY_WINDOW/);
  assert.throws(() => validateAvailabilityWindow({ dayOfWeek: 1, startMinute: 600, endMinute: 1080, timezone: 'Mars/Phobos' }), /INVALID_TIMEZONE/);

  // 2026-12-21 is a Monday (dayOfWeek=1): 11:00 IST = 05:30 UTC
  assert.equal(isWithinAvailabilityWindows([win], '2026-12-21T05:30:00.000Z', 30), true);
  // 20:00 IST = 14:30 UTC -> outside 10:00–18:00 IST window
  assert.equal(isWithinAvailabilityWindows([win], '2026-12-21T14:30:00.000Z', 30), false);
  // No declared windows -> open
  assert.equal(isWithinAvailabilityWindows([], '2026-12-21T14:30:00.000Z', 30), true);
});
