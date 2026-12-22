import assert from 'node:assert/strict';
import test from 'node:test';
import {
  assertDistinctTransferParties,
  normalizePermissions,
  validateCreditDraft,
  validateHttpsUrl,
} from './credits.mjs';

test('validateHttpsUrl accepts https and rejects http or credentials', () => {
  assert.equal(validateHttpsUrl('https://studio.example.invalid/about'), 'https://studio.example.invalid/about');
  assert.equal(validateHttpsUrl(''), null);
  assert.throws(() => validateHttpsUrl('http://studio.example.invalid'), /INVALID_URL/);
  assert.throws(() => validateHttpsUrl('https://user:pass@studio.example.invalid'), /INVALID_URL/);
});

test('normalizePermissions filters unknown values and deduplicates', () => {
  assert.deepEqual(
    normalizePermissions(['listings_edit', 'BAD_PERM', 'LISTINGS_EDIT', 'members_invite']),
    ['LISTINGS_EDIT', 'MEMBERS_INVITE'],
  );
});

test('assertDistinctTransferParties blocks self-transfer', () => {
  assert.throws(() => assertDistinctTransferParties('a', 'a'), /SAME_OWNER_TRANSFER_DENIED/);
  assert.doesNotThrow(() => assertDistinctTransferParties('a', 'b'));
});

test('validateCreditDraft enforces title length and valid year range', () => {
  assert.deepEqual(validateCreditDraft({ projectTitle: 'Monsoon Echoes', roleTitle: 'Colorist', creditYear: 2026 }), {
    projectTitle: 'Monsoon Echoes', roleTitle: 'Colorist', creditYear: 2026,
  });
  assert.throws(() => validateCreditDraft({ projectTitle: 'X', roleTitle: 'DP' }), /INVALID_PROJECT_TITLE/);
  assert.throws(() => validateCreditDraft({ projectTitle: 'Film', roleTitle: 'DP', creditYear: 1850 }), /INVALID_CREDIT_YEAR/);
});
