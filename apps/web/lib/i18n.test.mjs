import test from 'node:test';
import assert from 'node:assert/strict';
import {
  LOCALE_LABELS,
  STRINGS,
  SUPPORTED_LOCALES,
  formatLocaleDate,
  formatLocaleNumber,
  resolveLocale,
  translate,
} from './i18n-catalog.ts';

test('supported locales cover en, hi, te, ta with non-empty labels', () => {
  assert.deepEqual([...SUPPORTED_LOCALES], ['en', 'hi', 'te', 'ta']);
  for (const loc of SUPPORTED_LOCALES) {
    assert.ok(typeof LOCALE_LABELS[loc] === 'string' && LOCALE_LABELS[loc].trim().length > 0);
  }
});

test('every key in STRINGS.en exists and is non-empty in hi, te, and ta', () => {
  const enKeys = Object.keys(STRINGS.en);
  assert.ok(enKeys.length >= 100, `Expected rich dictionary, got ${enKeys.length} keys`);

  for (const loc of ['hi', 'te', 'ta']) {
    const dict = STRINGS[loc];
    assert.ok(dict, `Missing dictionary for ${loc}`);
    for (const key of enKeys) {
      const val = dict[key];
      assert.equal(typeof val, 'string', `Missing key "${key}" in locale "${loc}"`);
      assert.ok(val.trim().length > 0, `Empty translation for "${key}" in locale "${loc}"`);
    }
  }
});

test('resolveLocale normalizes regional tags and falls back to en', () => {
  assert.equal(resolveLocale('ta'), 'ta');
  assert.equal(resolveLocale('ta-IN'), 'ta');
  assert.equal(resolveLocale('HI_in'), 'hi');
  assert.equal(resolveLocale('te'), 'te');
  assert.equal(resolveLocale('fr'), 'en');
  assert.equal(resolveLocale(null), 'en');
  assert.equal(resolveLocale(undefined), 'en');
});

test('translate interpolates single and double braces and falls back cleanly', () => {
  assert.equal(translate('en', 'navSignOut'), 'Sign out');
  assert.equal(translate('ta', 'navSignOut'), 'வெளியேறு');
  assert.equal(
    translate('en', 'stepOfTotal', { step: 2, total: 5, label: 'Verify phone' }),
    'Step 2 of 5 · Verify phone',
  );
  assert.equal(
    translate('hi', 'stepOfTotal', { step: 2, total: 5, label: 'फ़ोन सत्यापित करें' }),
    'चरण 2 / 5 · फ़ोन सत्यापित करें',
  );
  assert.equal(translate('ta', 'nonExistentKey'), 'nonExistentKey');
});

test('formatLocaleDate and formatLocaleNumber format cleanly for all 4 locales', () => {
  const iso = '2026-12-19T00:00:00Z';
  const enDate = formatLocaleDate(iso, 'en');
  const hiDate = formatLocaleDate(iso, 'hi');
  const teDate = formatLocaleDate(iso, 'te');
  const taDate = formatLocaleDate(iso, 'ta');
  assert.ok(enDate.length > 0);
  assert.ok(hiDate.length > 0);
  assert.ok(teDate.length > 0);
  assert.ok(taDate.length > 0);
  assert.notEqual(enDate, hiDate);
  assert.notEqual(enDate, taDate);
  assert.equal(formatLocaleDate('not-a-date', 'en'), '');

  assert.equal(formatLocaleNumber(125000, 'en'), '1,25,000');
  assert.ok(formatLocaleNumber(125000, 'ta').length > 0);
  assert.equal(formatLocaleNumber(Number.NaN, 'en'), '0');
});
