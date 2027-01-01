import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { diffOfferDraft, formatOfferCompensation } from './offer-diff.ts';

const WEB_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

test('J14 formatOfferCompensation formats original and negotiated compensation across all range shapes', () => {
  assert.deepEqual(
    formatOfferCompensation({
      advertised: { status: 'PAID', currency: 'INR', min: 5000, max: 7000, basis: 'DAY' },
      negotiated: { status: 'PAID', currency: 'INR', amount: 4500, basis: 'DAY' },
      variance: 'BELOW_RANGE',
    }),
    { advertised: 'INR 5000 – 7000 / DAY', negotiated: 'INR 4500 / DAY' },
  );
  assert.deepEqual(
    formatOfferCompensation({
      advertised: { status: 'PAID', currency: 'INR', min: 5000, max: null, basis: 'DAY' },
      negotiated: { status: 'PAID', currency: 'INR', amount: 4500, basis: 'DAY' },
      variance: 'BELOW_RANGE',
    }),
    { advertised: 'INR ≥ 5000 / DAY', negotiated: 'INR 4500 / DAY' },
  );
  assert.deepEqual(
    formatOfferCompensation({
      advertised: { status: 'PAID', currency: 'INR', min: null, max: null, basis: 'DAY' },
      negotiated: { status: 'UNPAID', currency: null, amount: null, basis: null },
      variance: 'STATUS_CHANGED',
    }),
    { advertised: 'INR unspecified / DAY', negotiated: 'Unpaid / credit' },
  );
  assert.deepEqual(
    formatOfferCompensation({
      advertised: { status: 'PAID', currency: 'INR', min: 5000, max: 7000, basis: null },
      negotiated: { status: 'PAID', currency: 'INR', amount: null, basis: null },
      variance: 'RANGE_UNSPECIFIED',
    }),
    { advertised: 'INR 5000 – 7000', negotiated: 'INR unspecified' },
  );
  assert.equal(formatOfferCompensation(null), null);
});

test('J14 diffOfferDraft detects field-level compensation diffs and line-level duties/terms diffs without mutating draft', () => {
  const serverVersion = {
    negotiated_pay_status: 'PAID',
    negotiated_currency: 'INR',
    negotiated_amount: '5500.00',
    negotiated_pay_basis: 'DAY',
    duties_summary: 'Camera unit A duties\nPre-light setup',
    terms_text: 'Clause 1: Standard hours.\nClause 2: Revised overtime rate.',
    local_deadline: '2028-02-20T18:00',
    deadline_timezone: 'Asia/Kolkata',
  };
  const draft = {
    payStatus: 'PAID',
    currency: 'INR',
    amount: '4800',
    payBasis: 'WEEK',
    dutiesSummary: 'Camera unit A duties\nNight exterior prep',
    termsText: 'Clause 1: Standard hours.\nClause 2: Original overtime rate.',
    localDeadline: '2028-02-15T18:00',
    deadlineTimezone: 'Asia/Kolkata',
  };
  const draftBefore = JSON.stringify(draft);
  const diff = diffOfferDraft(serverVersion, draft);
  assert.equal(JSON.stringify(draft), draftBefore);
  assert.equal(diff.hasChanges, true);
  assert.deepEqual(
    diff.fieldDiffs.map((d) => [d.field, d.serverValue, d.draftValue]),
    [
      ['amount', '5500.00', '4800.00'],
      ['payBasis', 'DAY', 'WEEK'],
      ['localDeadline', '2028-02-20T18:00', '2028-02-15T18:00'],
    ],
  );
  assert.ok(diff.dutiesLineDiff.some((l) => l.kind === 'removed' && l.text === 'Pre-light setup'));
  assert.ok(diff.dutiesLineDiff.some((l) => l.kind === 'added' && l.text === 'Night exterior prep'));
  assert.ok(diff.termsLineDiff.some((l) => l.kind === 'removed' && l.text.includes('Revised overtime')));
  assert.ok(diff.termsLineDiff.some((l) => l.kind === 'added' && l.text.includes('Original overtime')));

  const clean = diffOfferDraft(serverVersion, {
    payStatus: 'PAID',
    currency: 'INR',
    amount: '5500',
    payBasis: 'DAY',
    dutiesSummary: serverVersion.duties_summary,
    termsText: serverVersion.terms_text,
    localDeadline: '2028-02-20T18:00',
    deadlineTimezone: 'Asia/Kolkata',
  });
  assert.equal(clean.hasChanges, false);
  assert.equal(clean.fieldDiffs.length, 0);
});

test('J14 offer UI preserves draft on 412 STALE_VERSION, renders TextDiffViewer, and displays original vs negotiated pay', () => {
  const detailSrc = readFileSync(resolve(WEB_ROOT, 'app/offers/[id]/page.tsx'), 'utf8');
  assert.match(detailSrc, /data-testid="offer-compensation-comparison"/);
  assert.match(detailSrc, /data-testid="stale-edit-conflict"/);
  assert.match(detailSrc, /<TextDiffViewer/);
  assert.match(detailSrc, /res\.status === 412 \|\| res\.error === 'STALE_VERSION'/);
  assert.match(detailSrc, /offer\.status === 'DRAFT' \|\| offer\.status === 'ISSUED'/);
  assert.match(detailSrc, /Keep my draft &amp; rebase onto v/);
  assert.match(detailSrc, /Discard draft &amp; load latest/);
  assert.match(detailSrc, /Enter a valid non-negative compensation amount before saving\./);
  assert.match(detailSrc, /id="rev-curr"/);
  assert.match(detailSrc, /id="rev-basis"/);
  assert.match(detailSrc, /TERMS_HASH_MISMATCH/);
  assert.match(detailSrc, /setConsentChecked\(false\)/);

  const listSrc = readFileSync(resolve(WEB_ROOT, 'app/engagements/page.tsx'), 'utf8');
  assert.match(listSrc, /formatOfferCompensation\(o\.comparison\)/);
  assert.match(listSrc, /data-testid="offer-list-compensation"/);
});
