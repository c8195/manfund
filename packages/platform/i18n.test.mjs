import test from 'node:test';
import assert from 'node:assert/strict';
import { CraftTaxonomy, formatUtcDate, supportedUiLocales, translate } from './i18n.mjs';

test('AT-MF-039 renders long Telugu and Hindi names on English form while keeping craft IDs stable across locale changes', () => {
  const tax = new CraftTaxonomy(1);
  tax.upsertNode('craft_edit', { en: 'Editor', te: 'ఎడిటర్', hi: 'संपादक', ta: 'படத்தொகுப்பாளர்' }, ['film editor']);
  const longTelugu = 'శ్రీ వెంకట సత్యనారాయణ రెడ్డి గారు - ముఖ్య సహాయక దర్శకులు';
  const longHindi = 'श्रीमती देविका रानी चौधरी - मुख्य ध्वनि अभिकल्पक';

  const submission = tax.createSubmission({
    uiLocale: 'en',
    profileLanguages: ['te', 'hi', 'ta', 'en'],
    dialogueLanguages: ['te'],
    craftIds: ['craft_edit'],
    applicantName: `${longTelugu} / ${longHindi}`,
  });

  assert.ok(submission.applicantName.includes(longTelugu));
  assert.ok(submission.applicantName.includes(longHindi));
  assert.deepEqual(submission.dialogueLanguages, ['te']);
  assert.deepEqual(submission.profileLanguages, ['te', 'hi', 'ta', 'en']);
  assert.deepEqual(supportedUiLocales, ['en', 'te', 'hi', 'ta']);
  assert.equal(translate('en', 'form.craft'), 'Craft');
  assert.equal(translate('te', 'form.craft'), 'విభాగం');
  assert.equal(translate('hi', 'form.craft'), 'कौशल विभाग');
  assert.equal(translate('ta', 'form.craft'), 'கலைப் பிரிவு');
  assert.equal(translate('ta', 'status.ready'), 'தயார்');
  assert.equal(translate('ta', 'status.unavailable'), 'கிடைக்கவில்லை');

  const enDate = formatUtcDate('2026-12-19T00:00:00Z', 'en');
  const teDate = formatUtcDate('2026-12-19T00:00:00Z', 'te');
  const hiDate = formatUtcDate('2026-12-19T00:00:00Z', 'hi');
  const taDate = formatUtcDate('2026-12-19T00:00:00Z', 'ta');
  assert.notEqual(enDate, teDate);
  assert.notEqual(enDate, hiDate);
  assert.notEqual(enDate, taDate);

  tax.renameLabel('craft_edit', 'en', 'Lead Editor');
  assert.equal(tax.getLabel('craft_edit', 'en'), 'Lead Editor');
  assert.deepEqual(submission.craftIds, ['craft_edit']);
  assert.equal(submission.catalogueRevision, 1);
});
