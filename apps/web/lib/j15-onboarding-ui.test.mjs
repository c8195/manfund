import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { zonedLocalToUtcIso } from './deadline-time.ts';

const WEB_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

test('J15 zonedLocalToUtcIso converts wall-clock local time in explicit IANA timezone (DST & validation)', () => {
  // Asia/Kolkata (UTC+05:30, no DST)
  assert.equal(zonedLocalToUtcIso('2026-12-30T18:00', 'Asia/Kolkata'), '2026-12-30T12:30:00.000Z');
  // America/New_York summer EDT (UTC-04:00) vs winter EST (UTC-05:00)
  assert.equal(zonedLocalToUtcIso('2026-07-15T10:00', 'America/New_York'), '2026-07-15T14:00:00.000Z');
  assert.equal(zonedLocalToUtcIso('2026-01-15T10:00', 'America/New_York'), '2026-01-15T15:00:00.000Z');
  // With explicit seconds
  assert.equal(zonedLocalToUtcIso('2027-01-10T18:00:45', 'Asia/Kolkata'), '2027-01-10T12:30:45.000Z');

  // Nonexistent DST spring-forward local time (2026-03-08 02:30 America/New_York)
  assert.throws(() => zonedLocalToUtcIso('2026-03-08T02:30', 'America/New_York'), /DST_NONEXISTENT_LOCAL_TIME/);
  // Invalid calendar date
  assert.throws(() => zonedLocalToUtcIso('2026-02-30T12:00', 'Asia/Kolkata'), /INVALID_LOCAL_DEADLINE/);
  // Invalid timezone
  assert.throws(() => zonedLocalToUtcIso('2026-12-30T18:00', 'Mars/Olympus'), /INVALID_TIMEZONE/);
  assert.throws(() => zonedLocalToUtcIso('2026-12-30T18:00', ''), /INVALID_TIMEZONE/);
  // Invalid format
  assert.throws(() => zonedLocalToUtcIso('2026-12-30 18:00', 'Asia/Kolkata'), /INVALID_LOCAL_DEADLINE/);
});

test('J15 UI pages use zonedLocalToUtcIso instead of browser-local Date parsing and wire projectId/UTC display', () => {
  const offerPage = readFileSync(resolve(WEB_ROOT, 'app/offers/[id]/page.tsx'), 'utf8');
  assert.match(offerPage, /zonedLocalToUtcIso\(localVal,\s*tz\)/);
  assert.doesNotMatch(offerPage, /function toUtcIso\(/);
  assert.doesNotMatch(offerPage, /Date\.now\(\)\s*\+\s*7\s*\*\s*86400_000/);

  const engPage = readFileSync(resolve(WEB_ROOT, 'app/engagements/[id]/page.tsx'), 'utf8');
  assert.match(engPage, /zonedLocalToUtcIso\(dlNewLocal,\s*dlNewTz\)/);
  assert.doesNotMatch(engPage, /new Date\(dlNewLocal\)/);
  assert.match(engPage, /eng\.deadline_utc/);
  assert.match(engPage, /setDlNewTz\(res\.data\.engagement\.deadline_timezone\)/);
  assert.match(engPage, /pendingReason === 'LOCKDOWN_PROOF_REQUIRED'/);
  assert.match(engPage, /eng\.state === 'ONBOARDING_CLOSED'/);
  assert.match(engPage, /eng\.state === 'ESCALATED'/);
  assert.match(engPage, /projectId:\s*eng\.project_id/);
  assert.match(engPage, /eng\.confidential_required\s*&&\s*eng\.confidential_capability\s*===\s*'CONFIDENTIAL_READY'/);
});
