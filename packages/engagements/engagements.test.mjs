import assert from 'node:assert/strict';
import test from 'node:test';
import {
  compareCompensation,
  computeTermsHash,
  createLocalInternalAcceptanceAdapter,
  parseOnboardingDeadline,
  validateOfferDraft,
} from './offers.mjs';
import {
  CAPABILITY_MATRIX,
  evaluateBrowserCapability,
  ONBOARDING_STEPS,
  verifyLockdownAttestation,
} from './onboarding.mjs';
import { buildViewerWatermarkAlias, renderWatermarkedPreviewPage } from './vault-docs.mjs';
import { validateTaskInput, wouldCreateCycle } from './board.mjs';
import { createHash } from 'node:crypto';

test('AT-MF-092 validates offer drafts, deadline UTC/timezone, and below-range variance', () => {
  const draft = validateOfferDraft({
    engagementType: 'CONTRACT',
    payStatus: 'PAID',
    currency: 'inr',
    amount: 4500,
    payBasis: 'DAY',
    dutiesSummary: 'First Assistant Camera on principal photography.',
    termsText: 'Standard engagement agreement for synthetic principal photography schedule.',
    localDeadline: '2026-12-30T18:00',
    deadlineTimezone: 'Asia/Kolkata',
    deadlineUtc: '2026-12-30T12:30:00.000Z',
  });
  assert.equal(draft.currency, 'INR');
  assert.match(draft.termsHash, /^[a-f0-9]{64}$/);
  assert.equal(draft.deadlineTimezone, 'Asia/Kolkata');

  const cmp = compareCompensation({
    advertised_pay_status: 'PAID',
    advertised_currency: 'INR',
    advertised_min: 5000,
    advertised_max: 7000,
    advertised_pay_basis: 'DAY',
    negotiated_pay_status: 'PAID',
    negotiated_currency: 'INR',
    negotiated_amount: 4500,
    negotiated_pay_basis: 'DAY',
  });
  assert.equal(cmp.variance, 'BELOW_RANGE');

  assert.throws(() => parseOnboardingDeadline({
    localDeadline: '2026-12-30T18:00',
    deadlineTimezone: 'Mars/Olympus',
    deadlineUtc: '2026-12-30T12:30:00.000Z',
  }), /INVALID_TIMEZONE/);
});

test('AT-MF-093 termsHash changes when terms change and local acceptance adapter emits digest', async () => {
  const h1 = computeTermsHash({
    engagementType: 'CONTRACT', payStatus: 'PAID', currency: 'INR', amount: 5000,
    payBasis: 'DAY', dutiesSummary: 'Camera', termsText: 'Version 1 terms text here.',
  });
  const h2 = computeTermsHash({
    engagementType: 'CONTRACT', payStatus: 'PAID', currency: 'INR', amount: 4900,
    payBasis: 'DAY', dutiesSummary: 'Camera', termsText: 'Version 1 terms text here.',
  });
  assert.notEqual(h1, h2);

  const adapter = createLocalInternalAcceptanceAdapter();
  const receipt = await adapter.recordAcceptance({
    offerVersionId: '82000000-0000-4000-8000-000000000001',
    termsHash: h1,
    candidateId: '80000000-0000-4000-8000-000000000002',
    authMethod: 'SESSION',
  });
  assert.equal(receipt.provider, 'MANFUND_INTERNAL');
  assert.match(receipt.certificateDigest, /^[a-f0-9]{64}$/);
});

test('AT-MF-094 / AT-MF-147 / AT-MF-148 ordered 8 steps, zero sensor requests, lockdown live-mode guard', () => {
  assert.equal(ONBOARDING_STEPS.length, 8);
  assert.equal(ONBOARDING_STEPS[5].actor, 'OWNER'); // Step 6 owner grant
  assert.equal(ONBOARDING_STEPS[7].actor, 'OWNER'); // Step 8 MemberReady.v1 owner approval
  assert.ok(CAPABILITY_MATRIX.some(r => r.requiresLockdown && r.mobile === 'BLOCKED_ALTERNATIVE_OFFERED'));

  const routine = evaluateBrowserCapability({ isMobile: true });
  assert.equal(routine.capability, 'ROUTINE_ONLY');
  assert.equal(routine.requiresCamera, false);
  assert.equal(routine.requiresMicrophone, false);
  assert.equal(routine.requiresGeolocation, false);

  // Refuses sandbox fixture key in live mode (MASTER.md:102)
  assert.throws(() => verifyLockdownAttestation({
    requestUrl: '/api/v1/engagements/docs/preview-page',
    requestHashHeader: 'abc',
    configKey: 'local-lockdown-fixture-secret',
    mode: 'live',
  }), /TEST_LOCKDOWN_KEY_FORBIDDEN_IN_LIVE_MODE/);

  // Valid SHA-256(url + configKey) passes in local synthetic mode
  const key = 'local-lockdown-fixture-v1';
  const url = '/api/v1/engagements/docs/preview-page';
  const hash = createHash('sha256').update(`${url}${key}`).digest('hex');
  const ok = verifyLockdownAttestation({ requestUrl: url, requestHashHeader: hash, configKey: key, mode: 'local-synthetic' });
  assert.equal(ok.verified, true);
  assert.equal(ok.capability, 'CONFIDENTIAL_READY');
});

test('AT-MF-128 renders distinct watermarked PNG bytes per viewer with opaque alias', async () => {
  const docVer = '82000000-0000-4000-8000-000000000099';
  const p1 = await renderWatermarkedPreviewPage({
    title: 'Scene 12 Night Exterior',
    revisionLabel: 'Rev 2',
    page: 1,
    pageCount: 3,
    pageText: 'EXT. HYDERABAD METRO STATION - NIGHT. Rain reflects off the glass.',
    viewerId: 'viewer-alpha-111',
    documentVersionId: docVer,
  });
  const p2 = await renderWatermarkedPreviewPage({
    title: 'Scene 12 Night Exterior',
    revisionLabel: 'Rev 2',
    page: 1,
    pageCount: 3,
    pageText: 'EXT. HYDERABAD METRO STATION - NIGHT. Rain reflects off the glass.',
    viewerId: 'viewer-beta-222',
    documentVersionId: docVer,
  });
  assert.equal(p1.contentType, 'image/png');
  assert.notEqual(p1.alias, p2.alias);
  assert.notEqual(p1.sha256, p2.sha256);
  assert.equal(buildViewerWatermarkAlias('viewer-alpha-111', docVer), p1.alias);
  assert.ok(!p1.alias.includes('viewer-alpha'));
});

test('AT-MF-136 detects DAG cycles and validates task inputs', () => {
  assert.equal(wouldCreateCycle([], 'A', 'A'), true);
  assert.equal(wouldCreateCycle([{ taskId: 'A', dependsOnTaskId: 'B' }], 'B', 'A'), true);
  assert.equal(wouldCreateCycle([{ taskId: 'A', dependsOnTaskId: 'B' }], 'C', 'B'), false);
  const t = validateTaskInput({ title: 'Prep camera package', department: 'Camera', dueDate: '2026-12-31', isFirstResponsibility: true });
  assert.equal(t.isFirstResponsibility, true);
  assert.throws(() => validateTaskInput({ title: 'Bad date', department: 'Camera', dueDate: '31-12-2026' }), /INVALID_DUE_DATE/);
});
