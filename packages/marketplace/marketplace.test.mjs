import assert from 'node:assert/strict';
import test from 'node:test';
import { canTransitionListing, validateHoldWindow, validateListingInput } from './marketplace.mjs';

test('validateListingInput enforces film resource types and blocks unrelated promotions', () => {
  assert.equal(validateListingInput({ resourceType: 'equipment', title: 'ARRI Alexa Mini', region: 'Hyderabad' }).resourceType, 'EQUIPMENT');
  assert.throws(() => validateListingInput({ resourceType: 'GADGET', title: 'Phone', region: 'Mumbai' }), /INVALID_RESOURCE_TYPE/);
  assert.throws(() => validateListingInput({ resourceType: 'SERVICE', title: 'Crypto loan offer', region: 'Delhi' }), /UNRELATED_PROMOTION_DENIED/);
});

test('validateHoldWindow rejects reversed windows and caps TTL', () => {
  const ok = validateHoldWindow({ startIso: '2026-12-25T10:00:00Z', endIso: '2026-12-26T10:00:00Z', ttlHours: 999 });
  assert.equal(ok.ttlHours, 168);
  assert.throws(() => validateHoldWindow({ startIso: '2026-12-26T10:00:00Z', endIso: '2026-12-25T10:00:00Z' }), /INVALID_HOLD_WINDOW/);
});

test('listing transitions follow DRAFT -> REVIEW -> PUBLISHED -> CLOSED', () => {
  assert.equal(canTransitionListing('DRAFT', 'PUBLISHED'), false);
  assert.equal(canTransitionListing('DRAFT', 'REVIEW'), true);
  assert.equal(canTransitionListing('REVIEW', 'PUBLISHED'), true);
  assert.equal(canTransitionListing('PUBLISHED', 'CLOSED'), true);
});
