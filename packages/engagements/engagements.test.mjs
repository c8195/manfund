import assert from 'node:assert/strict';
import test from 'node:test';
import {
  compareCompensation,
  computeTermsHash,
  createLocalInternalAcceptanceAdapter,
  parseOnboardingDeadline,
  validateOfferDraft,
  zonedLocalToUtcIso,
} from './offers.mjs';
import {
  CAPABILITY_MATRIX,
  evaluateBrowserCapability,
  ONBOARDING_STEPS,
  verifyLockdownAttestation,
} from './onboarding.mjs';
import { buildViewerWatermarkAlias, renderWatermarkedPreviewPage } from './vault-docs.mjs';
import { postgresEngagements } from './postgres-engagements.mjs';
import { validateTaskInput, wouldCreateCycle } from './board.mjs';
import { createHash } from 'node:crypto';

const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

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

  // J15: derive UTC accurately from explicit local time + IANA zone (DST-aware)
  assert.equal(zonedLocalToUtcIso('2026-12-30T18:00', 'Asia/Kolkata'), '2026-12-30T12:30:00.000Z');
  assert.equal(zonedLocalToUtcIso('2026-07-15T10:00', 'America/New_York'), '2026-07-15T14:00:00.000Z');
  assert.equal(zonedLocalToUtcIso('2026-01-15T10:00', 'America/New_York'), '2026-01-15T15:00:00.000Z');
  assert.deepEqual(
    parseOnboardingDeadline({ localDeadline: '2026-12-30T18:00', deadlineTimezone: 'Asia/Kolkata' }),
    { localDeadline: '2026-12-30T18:00', deadlineTimezone: 'Asia/Kolkata', deadlineUtc: '2026-12-30T12:30:00.000Z' },
  );
  assert.throws(() => zonedLocalToUtcIso('2026-03-08T02:30', 'America/New_York'), /DST_NONEXISTENT_LOCAL_TIME/);
  assert.throws(() => zonedLocalToUtcIso('2026-02-30T10:00', 'UTC'), /INVALID_LOCAL_DEADLINE/);
  assert.throws(() => zonedLocalToUtcIso('not-a-date', 'Asia/Kolkata'), /INVALID_LOCAL_DEADLINE/);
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

test('AT-MF-128 renders distinct watermarked PNG bytes per viewer with opaque alias and valid base64 data URLs', async () => {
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
  assert.equal(Buffer.isBuffer(p1.bytes), true);
  assert.equal(Buffer.isBuffer(p2.bytes), true);
  assert.deepEqual(p1.bytes.subarray(0, 8), PNG_MAGIC);
  assert.deepEqual(p2.bytes.subarray(0, 8), PNG_MAGIC);
  assert.equal(p1.bytes.equals(p2.bytes), false);
  assert.notEqual(p1.alias, p2.alias);
  assert.notEqual(p1.sha256, p2.sha256);
  assert.equal(buildViewerWatermarkAlias('viewer-alpha-111', docVer), p1.alias);
  assert.ok(!p1.alias.includes('viewer-alpha'));

  const makeMockPool = (actorId) => ({
    async connect() {
      return {
        async query(sql) {
          if (sql.includes('require_active_actor')) return { rows: [{ account_id: actorId }] };
          if (sql.includes('verify_preview_page')) {
            return {
              rows: [{
                data: {
                  title: 'Scene 12 Night Exterior',
                  revisionLabel: 'Rev 2',
                  page: 1,
                  pageCount: 3,
                  pageText: 'EXT. HYDERABAD METRO STATION - NIGHT. Rain reflects off the glass.',
                  documentVersionId: docVer,
                },
              }],
            };
          }
          return { rows: [] };
        },
        release() {},
      };
    },
  });

  const [s1, d1] = await postgresEngagements(makeMockPool('viewer-alpha-111'), {
    route: 'docs/preview-page',
    method: 'POST',
    token: 'tok-alpha',
    body: { previewToken: 'preview-tok-1', page: 1 },
  });
  const [s2, d2] = await postgresEngagements(makeMockPool('viewer-beta-222'), {
    route: 'docs/preview-page',
    method: 'POST',
    token: 'tok-beta',
    body: { previewToken: 'preview-tok-2', page: 1 },
  });
  assert.equal(s1, 200);
  assert.equal(s2, 200);
  assert.match(d1.imageDataUrl, /^data:image\/png;base64,[A-Za-z0-9+/=]+$/);
  assert.match(d2.imageDataUrl, /^data:image\/png;base64,[A-Za-z0-9+/=]+$/);
  const b1 = Buffer.from(d1.imageDataUrl.slice('data:image/png;base64,'.length), 'base64');
  const b2 = Buffer.from(d2.imageDataUrl.slice('data:image/png;base64,'.length), 'base64');
  assert.equal(Buffer.isBuffer(b1), true);
  assert.equal(Buffer.isBuffer(b2), true);
  assert.deepEqual(b1.subarray(0, 8), PNG_MAGIC);
  assert.deepEqual(b2.subarray(0, 8), PNG_MAGIC);
  assert.equal(b1.equals(p1.bytes), true);
  assert.equal(b2.equals(p2.bytes), true);
  assert.equal(b1.equals(b2), false);
});

test('B-11 catches live-mode verifyLockdownAttestation rejection in postgresEngagements and returns 403', async (t) => {
  const prevEnv = process.env.MANFUND_ENV;
  const prevKey = process.env.MANFUND_LOCKDOWN_CONFIG_KEY;
  process.env.MANFUND_ENV = 'live';
  process.env.MANFUND_LOCKDOWN_CONFIG_KEY = 'local-lockdown-fixture-secret';
  t.after(() => {
    if (prevEnv === undefined) delete process.env.MANFUND_ENV;
    else process.env.MANFUND_ENV = prevEnv;
    if (prevKey === undefined) delete process.env.MANFUND_LOCKDOWN_CONFIG_KEY;
    else process.env.MANFUND_LOCKDOWN_CONFIG_KEY = prevKey;
  });

  let connected = false;
  const mockPool = {
    async connect() {
      connected = true;
      return { async query() { return { rows: [] }; }, release() {} };
    },
  };

  const [status, payload] = await postgresEngagements(mockPool, {
    route: 'docs/preview-page',
    method: 'POST',
    token: 'tok-live-guard',
    headers: { 'x-safeexambrowser-requesthash': 'abc123' },
    requestUrl: '/api/v1/engagements/docs/preview-page',
    body: { previewToken: 'tok-1', page: 1 },
  });
  assert.equal(connected, false);
  assert.equal(status, 403);
  assert.equal(payload.error, 'TEST_LOCKDOWN_KEY_FORBIDDEN_IN_LIVE_MODE');
});

test('AT-MF-136 detects DAG cycles and validates task inputs', () => {
  assert.equal(wouldCreateCycle([], 'A', 'A'), true);
  assert.equal(wouldCreateCycle([{ taskId: 'A', dependsOnTaskId: 'B' }], 'B', 'A'), true);
  assert.equal(wouldCreateCycle([{ taskId: 'A', dependsOnTaskId: 'B' }], 'C', 'B'), false);
  const t = validateTaskInput({ title: 'Prep camera package', department: 'Camera', dueDate: '2026-12-31', isFirstResponsibility: true });
  assert.equal(t.isFirstResponsibility, true);
  assert.throws(() => validateTaskInput({ title: 'Bad date', department: 'Camera', dueDate: '31-12-2026' }), /INVALID_DUE_DATE/);
});

test('J14 compareCompensation handles single-sided ranges, null bounds, basis/currency change, and status change', () => {
  assert.equal(compareCompensation({
    advertised_pay_status: 'PAID', advertised_currency: 'INR', advertised_min: 5000, advertised_max: null, advertised_pay_basis: 'DAY',
    negotiated_pay_status: 'PAID', negotiated_currency: 'INR', negotiated_amount: 4000, negotiated_pay_basis: 'DAY',
  }).variance, 'BELOW_RANGE');
  assert.equal(compareCompensation({
    advertised_pay_status: 'PAID', advertised_currency: 'INR', advertised_min: null, advertised_max: 6000, advertised_pay_basis: 'DAY',
    negotiated_pay_status: 'PAID', negotiated_currency: 'INR', negotiated_amount: 7000, negotiated_pay_basis: 'DAY',
  }).variance, 'ABOVE_RANGE');
  assert.equal(compareCompensation({
    advertised_pay_status: 'PAID', advertised_currency: 'INR', advertised_min: null, advertised_max: null, advertised_pay_basis: 'DAY',
    negotiated_pay_status: 'PAID', negotiated_currency: 'INR', negotiated_amount: 4500, negotiated_pay_basis: 'DAY',
  }).variance, 'RANGE_UNSPECIFIED');
  assert.equal(compareCompensation({
    advertised_pay_status: 'PAID', advertised_currency: 'USD', advertised_min: null, advertised_max: null, advertised_pay_basis: 'DAY',
    negotiated_pay_status: 'PAID', negotiated_currency: 'INR', negotiated_amount: 4500, negotiated_pay_basis: 'DAY',
  }).variance, 'BASIS_OR_CURRENCY_CHANGED');
  assert.equal(compareCompensation({
    advertised_pay_status: 'PAID', advertised_currency: 'INR', advertised_min: 5000, advertised_max: 7000, advertised_pay_basis: 'DAY',
    negotiated_pay_status: 'UNPAID', negotiated_currency: null, negotiated_amount: null, negotiated_pay_basis: null,
  }).variance, 'STATUS_CHANGED');
  assert.equal(compareCompensation({
    advertised_pay_status: 'PAID', advertised_currency: 'INR', advertised_min: 5000, advertised_max: 7000, advertised_pay_basis: 'DAY',
    negotiated_pay_status: 'PAID', negotiated_currency: 'INR', negotiated_amount: null, negotiated_pay_basis: 'DAY',
  }).variance, 'RANGE_UNSPECIFIED');
});

test('J14 offers/accept validates idempotency key length/consistency, strict If-Match, and lowercase offerId digest normalization', async () => {
  const seenCalls = [];
  const makeMockPool = () => ({
    async connect() {
      return {
        async query(sql, params) {
          if (sql.includes('require_active_actor')) return { rows: [{ account_id: '80000000-0000-4000-8000-000000000002' }] };
          if (sql.includes('mf_engagements.accept_offer')) {
            seenCalls.push(params);
            return { rows: [{ data: { replayed: seenCalls.length > 1, engagementId: '81000000-0000-4000-8000-000000000001' } }] };
          }
          return { rows: [] };
        },
        release() {},
      };
    },
  });
  const offerId = '82000000-0000-4000-8000-0000000000ab';
  const termsHash = 'a'.repeat(64);

  const [missSt, missBody] = await postgresEngagements(makeMockPool(), {
    route: 'offers/accept', method: 'POST', token: 'tok-j14',
    headers: { 'if-match': '"2"' },
    body: { offerId, termsHash },
  });
  assert.equal(missSt, 400);
  assert.equal(missBody.error, 'IDEMPOTENCY_KEY_REQUIRED');

  const [longSt, longBody] = await postgresEngagements(makeMockPool(), {
    route: 'offers/accept', method: 'POST', token: 'tok-j14',
    headers: { 'if-match': '"2"', 'idempotency-key': 'k'.repeat(129) },
    body: { offerId, termsHash },
  });
  assert.equal(longSt, 400);
  assert.equal(longBody.error, 'INVALID_IDEMPOTENCY_KEY');

  const [diffSt, diffBody] = await postgresEngagements(makeMockPool(), {
    route: 'offers/accept', method: 'POST', token: 'tok-j14',
    headers: { 'if-match': '"2"', 'idempotency-key': 'key-1' },
    body: { offerId, idempotencyKey: 'key-2', termsHash },
  });
  assert.equal(diffSt, 400);
  assert.equal(diffBody.error, 'INVALID_IDEMPOTENCY_KEY');

  // Malformed If-Match sends NULL expectedVersion to SQL (never silently falls back to body.expectedVersion)
  await postgresEngagements(makeMockPool(), {
    route: 'offers/accept', method: 'POST', token: 'tok-j14',
    headers: { 'if-match': 'invalid-etag', 'idempotency-key': 'key-bad-im' },
    body: { offerId, expectedVersion: 2, termsHash },
  });
  assert.equal(seenCalls[0][2], null);

  // Uppercase vs lowercase offerId produces identical requestDigest
  await postgresEngagements(makeMockPool(), {
    route: 'offers/accept', method: 'POST', token: 'tok-j14',
    headers: { 'if-match': '"2"', 'idempotency-key': 'key-case' },
    body: { offerId: offerId.toUpperCase(), termsHash: termsHash.toUpperCase() },
  });
  await postgresEngagements(makeMockPool(), {
    route: 'offers/accept', method: 'POST', token: 'tok-j14',
    headers: { 'if-match': '"2"', 'idempotency-key': 'key-case' },
    body: { offerId, termsHash },
  });
  assert.equal(seenCalls[1][1], offerId);
  assert.equal(seenCalls[2][1], offerId);
  assert.equal(seenCalls[1][5], seenCalls[2][5]);

  // Extra quote, int4 overflow, whitespace-only If-Match, and boolean expectedVersion all resolve to NULL
  for (const [headers, body] of [
    [{ 'if-match': '"2""', 'idempotency-key': 'key-q' }, { offerId, termsHash }],
    [{ 'if-match': '"999999999999999999"', 'idempotency-key': 'key-ovf' }, { offerId, termsHash }],
    [{ 'if-match': '   ', 'idempotency-key': 'key-ws-im' }, { offerId, expectedVersion: 2, termsHash }],
    [{}, { offerId, expectedVersion: true, idempotencyKey: 'key-bool', termsHash }],
  ]) {
    await postgresEngagements(makeMockPool(), {
      route: 'offers/accept', method: 'POST', token: 'tok-j14', headers, body,
    });
    assert.equal(seenCalls.at(-1)[2], null);
  }

  // Control characters (including NUL) in idempotency-key rejected with 400
  const [ctrlSt, ctrlBody] = await postgresEngagements(makeMockPool(), {
    route: 'offers/accept', method: 'POST', token: 'tok-j14',
    headers: { 'if-match': '"2"', 'idempotency-key': 'abc\x00def' },
    body: { offerId, termsHash },
  });
  assert.equal(ctrlSt, 400);
  assert.equal(ctrlBody.error, 'INVALID_IDEMPOTENCY_KEY');

  // Client-supplied authMethod is ignored; server records 'SESSION'
  await postgresEngagements(makeMockPool(), {
    route: 'offers/accept', method: 'POST', token: 'tok-j14',
    headers: { 'if-match': '"2"', 'idempotency-key': 'key-auth' },
    body: { offerId, termsHash, authMethod: 'WEBAUTHN_MFA_SPOOF' },
  });
  assert.equal(seenCalls.at(-1)[6], 'SESSION');
});

test('J15 engagements/steps and members/authorize reject invalid outcome, tier, and empty scopes instead of coercing', async () => {
  const engId = '81000000-0000-4000-8000-000000000001';
  const mockPool = {
    async connect() {
      return {
        async query(sql) {
          if (sql.includes('require_active_actor')) return { rows: [{ account_id: '80000000-0000-4000-8000-000000000002' }] };
          if (/^(BEGIN|COMMIT|ROLLBACK|SET LOCAL)/i.test(sql.trim()) || sql.includes('set_config')) {
            return { rows: [] };
          }
          throw new Error(`Unexpected SQL call: ${sql}`);
        },
        release() {},
      };
    },
  };

  const [outSt, outBody] = await postgresEngagements(mockPool, {
    route: 'engagements/steps', method: 'POST', token: 'tok-j15',
    body: { engagementId: engId, step: 1, outcome: 'BOGUS_OUTCOME' },
  });
  assert.equal(outSt, 400);
  assert.equal(outBody.error, 'INVALID_OUTCOME');

  const [tierSt, tierBody] = await postgresEngagements(mockPool, {
    route: 'members/authorize', method: 'POST', token: 'tok-j15',
    body: { engagementId: engId, accessTier: 'SUPERUSER', scopes: ['READ_METADATA'] },
  });
  assert.equal(tierSt, 400);
  assert.equal(tierBody.error, 'INVALID_ROLE_SCOPE');

  const [scopeSt, scopeBody] = await postgresEngagements(mockPool, {
    route: 'members/authorize', method: 'POST', token: 'tok-j15',
    body: { engagementId: engId, accessTier: 'ROUTINE', scopes: [] },
  });
  assert.equal(scopeSt, 400);
  assert.equal(scopeBody.error, 'INVALID_ROLE_SCOPE');

  const [blankSt, blankBody] = await postgresEngagements(mockPool, {
    route: 'members/authorize', method: 'POST', token: 'tok-j15',
    body: { engagementId: engId, accessTier: 'ROUTINE', scopes: ['   '] },
  });
  assert.equal(blankSt, 400);
  assert.equal(blankBody.error, 'INVALID_ROLE_SCOPE');

  // DST fall-back ambiguous wall-clock time deterministically resolves to earlier EDT instant
  assert.equal(zonedLocalToUtcIso('2026-11-01T01:30', 'America/New_York'), '2026-11-01T05:30:00.000Z');
});
