import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { contrastRatio, validateApplicationDate } from './a11y-form-check.mjs';

test('AT-MF-175 keyboard invalid date focuses translated error and web palette meets WCAG 2.2 AA contrast', () => {
  for (const [locale, expected] of [
    ['en', 'Enter a valid date.'],
    ['te', 'సరైన తేదీని నమోదు చేయండి.'],
    ['hi', 'सही तिथि दर्ज करें।'],
  ]) {
    const res = validateApplicationDate({ value: '2026-02-31', uiLocale: locale });
    assert.equal(res.valid, false);
    assert.equal(res.focusTargetId, 'field-start-date');
    assert.equal(res.ariaInvalid, true);
    assert.equal(res.errorRole, 'alert');
    assert.equal(res.message, expected);
  }
  const valid = validateApplicationDate({ value: '2026-12-19', uiLocale: 'en' });
  assert.equal(valid.valid, true);
  assert.equal(valid.focusTargetId, 'btn-next-step');

  // Verify actual web CSS palette meets >= 4.5:1 AA contrast
  const css = readFileSync(new URL('../../apps/web/app/globals.css', import.meta.url), 'utf8');
  assert.match(css, /#163431/);
  assert.match(css, /#f6f5ef/);
  assert.match(css, /#14605a/);
  assert.ok(contrastRatio('#163431', '#f6f5ef') >= 4.5);
  assert.ok(contrastRatio('#14605a', '#f6f5ef') >= 4.5);
});
