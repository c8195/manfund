import assert from 'node:assert/strict';
import test from 'node:test';
import { startApi } from '../apps/api/dist/bootstrap.js';
import { localPostgres } from './local-postgres.mjs';

test('Phase L2 introductions-only marketplace: no prices, overlap-guarded holds, consent enquiries & disputes', async t => {
  const db = await localPostgres(t, { auth: true });
  const app = await startApi({ port: 0, authPool: db.authPool });
  t.after(() => app.close());

  const call = async (path, body, token, expected) => {
    const res = await fetch((await app.getUrl()) + '/api/v1/' + path, {
      method: body !== null ? 'POST' : 'GET',
      headers: { 'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}) },
      body: body !== null ? JSON.stringify(body) : undefined,
    });
    const json = await res.json();
    assert.equal(res.status, expected, `${path} -> expected ${expected}, got ${res.status} (${json.error || ''})`);
    return json;
  };

  const setup = async (sub, email, handle, name) => {
    const reg = await call('auth/register', { issuer: 'https://idp.synthetic.invalid/realms/manfund', audience: 'manfund-web-synthetic', subject: sub, email }, null, 201);
    const tok = reg.session.token;
    await call('auth/email/verify', { token: reg.challenge.token }, tok, 200);
    const { code } = await call('auth/otp/issue', { phone: '+910000000088', purpose: 'REGISTRATION' }, tok, 201);
    await call('auth/otp/verify', { code, purpose: 'REGISTRATION' }, tok, 200);
    await call('auth/consent', { isAdultConfirmed: true, ageYears: 29, consents: [{ purpose: 'terms_of_service', noticeVersion: '2026-12-v1', granted: true }, { purpose: 'privacy_notice', noticeVersion: '2026-12-v1', granted: true }] }, tok, 200);
    await call('profile/handles/reserve', { handle }, tok, 201);
    await call('profile/create', { stageName: name, bio: 'Synthetic bio' }, tok, 201);
    return { id: reg.account.accountId, tok };
  };

  const vendor = await setup('l2-vendor', 'v.l2@example.invalid', 'vendorl2', 'Vendor L2');
  const makerA = await setup('l2-maker-a', 'a.l2@example.invalid', 'makeral2', 'Maker A');
  const makerB = await setup('l2-maker-b', 'b.l2@example.invalid', 'makerbl2', 'Maker B');

  // MF-115: Reject unrelated promotion
  await call('marketplace/listings', { resourceType: 'SERVICE', title: 'Crypto loan offer', region: 'Hyderabad' }, vendor.tok, 400);

  // MF-102..MF-104: Create & publish camera listing with NO price & off-platform disclaimer
  const draft = await call('marketplace/listings', { resourceType: 'EQUIPMENT', title: 'ARRI Alexa Mini LF Kit', region: 'Hyderabad', privacySafeArea: 'Jubilee Hills' }, vendor.tok, 201);
  assert.equal((await call('marketplace/search?region=Hyderabad', null, null, 200)).listings.length, 0);
  await call('marketplace/listings/transition', { listingId: draft.id, nextStatus: 'REVIEW' }, vendor.tok, 200);
  const pub = await call('marketplace/listings/transition', { listingId: draft.id, nextStatus: 'PUBLISHED' }, vendor.tok, 200);
  assert.match(pub.off_platform_disclaimer, /off-platform/i);
  assert.equal((await call('marketplace/search?region=Hyderabad&type=EQUIPMENT', null, null, 200)).listings.length, 1);

  // MF-106 / MF-107: Concurrency-safe overlapping hold rejected with 409 HOLD_WINDOW_CONFLICT
  await call('marketplace/holds', { listingId: draft.id, startIso: '2026-12-26T09:00:00Z', endIso: '2026-12-28T18:00:00Z', ttlHours: 24 }, makerA.tok, 201);
  const conflict = await call('marketplace/holds', { listingId: draft.id, startIso: '2026-12-27T12:00:00Z', endIso: '2026-12-29T12:00:00Z', ttlHours: 24 }, makerB.tok, 409);
  assert.equal(conflict.error, 'HOLD_WINDOW_CONFLICT');
  // Non-overlapping window succeeds
  await call('marketplace/holds', { listingId: draft.id, startIso: '2026-12-30T09:00:00Z', endIso: '2026-12-31T18:00:00Z', ttlHours: 24 }, makerB.tok, 201);

  // MF-108..MF-110 / MF-116: Enquiry does not reserve inventory; contact consent off by default
  const enq = await call('marketplace/enquiries', { listingId: draft.id, message: 'Interested in 3-day indie feature shoot.', isInKindSponsorship: true }, makerA.tok, 201);
  assert.equal(enq.contact_consent_email, false);
  const acc = await call('marketplace/enquiries/respond', { enquiryId: enq.id, status: 'ACCEPTED', responseNote: 'Let us discuss terms off-platform.' }, vendor.tok, 200);
  assert.equal(acc.status, 'ACCEPTED');

  // MF-112: Dispute filing
  const disp = await call('marketplace/disputes', { listingId: draft.id, reason: 'Synthetic test dispute checking availability details.' }, makerB.tok, 201);
  assert.equal(disp.status, 'OPEN');
});
