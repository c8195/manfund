import assert from 'node:assert/strict';
import test from 'node:test';
import { createHandleRegistry, normalizeHandle } from './handles.mjs';

const T0 = Date.parse('2026-12-19T05:00:00Z');
const COOLDOWN_MS = 30 * 24 * 60 * 60 * 1000;

test('normalizeHandle canonicalizes case, trims whitespace, and rejects ambiguous/invalid aliases', () => {
  assert.equal(normalizeHandle('  Priya_DP  '), 'priya_dp');
  assert.throws(() => normalizeHandle('ab'), /INVALID_HANDLE/);
  assert.throws(() => normalizeHandle('bad handle'), /INVALID_HANDLE/);
  assert.throws(() => normalizeHandle('admin'), /RESERVED_HANDLE/);
  assert.throws(() => normalizeHandle('priya..dp'), /INVALID_HANDLE/);
});

test('AT-MF-008 races two case variants of one name (exactly one wins) and enforces cooldown to the exact second', async () => {
  const reg = createHandleRegistry({ cooldownMs: COOLDOWN_MS });

  // Race two case variants for the same canonical handle
  const [resA, resB] = await Promise.all([
    reg.reserve({ accountId: 'acc_1', handle: 'CinemaCraft', now: T0 }),
    reg.reserve({ accountId: 'acc_2', handle: 'cinemacraft', now: T0 }),
  ]);
  const winners = [resA, resB].filter(r => r.status === 'RESERVED');
  const losers = [resA, resB].filter(r => r.status === 'HANDLE_TAKEN');
  assert.equal(winners.length, 1);
  assert.equal(losers.length, 1);

  const owner = winners[0].accountId;
  const other = owner === 'acc_1' ? 'acc_2' : 'acc_1';
  assert.equal(reg.ownerOf('CINEMACRAFT'), owner);

  // One second BEFORE cooldown expiry -> denied
  assert.throws(
    () => reg.rename({ accountId: owner, newHandle: 'CinemaCraft_V2', now: T0 + COOLDOWN_MS - 1000 }),
    /RENAME_COOLDOWN_ACTIVE/,
  );

  // Exactly AT cooldown expiry -> succeeds and retires old alias so it cannot be ambiguously reused
  const renamed = reg.rename({ accountId: owner, newHandle: 'CinemaCraft_V2', now: T0 + COOLDOWN_MS });
  assert.equal(renamed.handle, 'cinemacraft_v2');
  assert.equal(renamed.lastRenamedAt, T0 + COOLDOWN_MS);
  assert.equal(reg.ownerOf('cinemacraft_v2'), owner);

  // Retired alias cannot be claimed ambiguously by another account
  const reuseOld = await reg.reserve({ accountId: other, handle: 'CinemaCraft', now: T0 + COOLDOWN_MS + 1000 });
  assert.equal(reuseOld.status, 'HANDLE_RETIRED');
});
