import assert from 'node:assert/strict';
import test from 'node:test';
import { createPortfolioAndClaims } from './portfolio-claims.mjs';

test('AT-MF-023 clean eligible item supports application while flagged item is hidden from reviewer previews', () => {
  const mod = createPortfolioAndClaims();
  const clean = mod.addPortfolioItem({ accountId: 'p1', title: 'Short Reel', rightsDeclared: true, scanStatus: 'CLEAN', previewAllowed: true });
  const flagged = mod.addPortfolioItem({ accountId: 'p1', title: 'Flagged Clip', rightsDeclared: true, scanStatus: 'FLAGGED', previewAllowed: false });
  const previews = mod.getReviewerPreviews('p1');
  assert.deepEqual(previews.map(i => i.id), [clean.id]);
  assert.equal(mod.isEligibleForApplication('p1'), true);
  mod.clearFlag({ itemId: flagged.id, reviewerId: 'rev_1' });
  assert.equal(mod.getReviewerPreviews('p1').length, 2);
});

test('AT-MF-024 overnight night shoot excludes overlapping remote-only candidate from on-site filter without exposing calendar', () => {
  const mod = createPortfolioAndClaims();
  mod.setAvailability({
    accountId: 'remote_1',
    city: 'Hyderabad',
    workMode: 'REMOTE_ONLY',
    timezone: 'Asia/Kolkata',
    intervals: [{ start: Date.parse('2026-12-20T22:00:00+05:30'), end: Date.parse('2026-12-21T04:00:00+05:30') }],
  });
  mod.setAvailability({
    accountId: 'onsite_1',
    city: 'Hyderabad',
    workMode: 'ON_SITE',
    timezone: 'Asia/Kolkata',
    intervals: [{ start: Date.parse('2026-12-20T21:00:00+05:30'), end: Date.parse('2026-12-21T05:00:00+05:30') }],
  });
  const matches = mod.searchAvailability({
    city: 'Hyderabad',
    workMode: 'ON_SITE',
    start: Date.parse('2026-12-20T23:00:00+05:30'),
    end: Date.parse('2026-12-21T03:00:00+05:30'),
  });
  assert.deepEqual(matches.map(m => m.accountId), ['onsite_1']);
  assert.equal('intervals' in matches[0], false);
  assert.equal('homeAddress' in matches[0], false);
});

test('AT-MF-025 unverified diploma displays as self-reported and cannot satisfy identity gate until checked', () => {
  const mod = createPortfolioAndClaims();
  const diploma = mod.addCredential({ accountId: 'p2', kind: 'DIPLOMA', label: 'Sound Engineering Certificate' });
  assert.equal(diploma.tier, 'SELF_REPORTED');
  assert.equal(mod.satisfiesIdentityGate('p2'), false);
  mod.verifyCredential({ credentialId: diploma.id, officerId: 'officer_1', establishesIdentity: true });
  assert.equal(mod.satisfiesIdentityGate('p2'), true);
});
