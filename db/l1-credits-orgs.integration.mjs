import assert from 'node:assert/strict';
import test from 'node:test';
import { startApi } from '../apps/api/dist/bootstrap.js';
import { localPostgres } from './local-postgres.mjs';

test('Phase L1 credits, orgs, dual-approval owner transfer, fan/critic profile & passkey metadata', async t => {
  const db = await localPostgres(t, { auth: true });
  let app = await startApi({ port: 0, authPool: db.authPool });
  t.after(() => app.close());

  const runAdminSql = async sqlText => {
    await app.close();
    db.stop();
    try { return db.sql(sqlText); }
    finally { db.start(); app = await startApi({ port: 0, authPool: db.authPool }); }
  };

  const call = async (path, body, token, expected) => {
    const res = await fetch((await app.getUrl()) + '/api/v1/' + path, {
      method: body !== null ? 'POST' : 'GET',
      headers: {
        'content-type': 'application/json',
        ...(token ? { authorization: 'Bearer ' + token } : {}),
      },
      body: body !== null ? JSON.stringify(body) : undefined,
    });
    const json = await res.json();
    assert.equal(res.status, expected, `${path} -> expected ${expected}, got ${res.status} (${json.error || ''})`);
    return json;
  };

  const setup = async (sub, email, handle, name) => {
    const reg = await call('auth/register', {
      issuer: 'https://idp.synthetic.invalid/realms/manfund',
      audience: 'manfund-web-synthetic', subject: sub, email,
    }, null, 201);
    const tok = reg.session.token;
    await call('auth/email/verify', { token: reg.challenge.token }, tok, 200);
    const { code } = await call('auth/otp/issue', { phone: '+910000000077', purpose: 'REGISTRATION' }, tok, 201);
    await call('auth/otp/verify', { code, purpose: 'REGISTRATION' }, tok, 200);
    await call('auth/consent', {
      isAdultConfirmed: true, ageYears: 30,
      consents: [
        { purpose: 'terms_of_service', noticeVersion: '2026-12-v1', granted: true },
        { purpose: 'privacy_notice', noticeVersion: '2026-12-v1', granted: true },
      ],
    }, tok, 200);
    await call('profile/handles/reserve', { handle }, tok, 201);
    await call('profile/create', { stageName: name, bio: 'Synthetic bio' }, tok, 201);
    return { id: reg.account.accountId, tok };
  };

  const owner = await setup('l1-owner', 'o.l1@example.invalid', 'ownerl1', 'Owner L1');
  const crew = await setup('l1-crew', 'c.l1@example.invalid', 'crewl1', 'Crew L1');
  const nextOwner = await setup('l1-next', 'n.l1@example.invalid', 'nextl1', 'Next L1');
  const gov = await setup('l1-gov', 'g.l1@example.invalid', 'govl1', 'Gov L1');

  // MF-029 / MF-035 / MF-036: Studio org + role group bulk perms + member invite & accept
  const org = await call('credits/orgs', { orgType: 'COMPANY_STUDIO', displayName: 'Deccan Films', region: 'Hyderabad', websiteUrl: 'https://deccan.example.invalid' }, owner.tok, 201);
  const group = await call('credits/orgs/role-group', { orgId: org.id, name: 'Producers', permissions: ['LISTINGS_EDIT', 'MEMBERS_INVITE', 'INVALID'] }, owner.tok, 200);
  assert.deepEqual(group.permissions, ['LISTINGS_EDIT', 'MEMBERS_INVITE']);
  const inv = await call('credits/orgs/members/invite', { orgId: org.id, accountId: crew.id, roleGroupId: group.id }, owner.tok, 201);
  const acc = await call('credits/orgs/members/respond', { memberId: inv.id, decision: 'ACTIVE' }, crew.tok, 200);
  assert.equal(acc.status, 'ACTIVE');

  // MF-033: Limited fan/critic profile
  const fan = await call('credits/fan-profile', { personaKind: 'CRITIC', displayName: 'Cinema Notes', favoriteGenres: ['Thriller'] }, nextOwner.tok, 200);
  assert.equal(fan.persona_kind, 'CRITIC');

  // MF-026 / MF-027 / MF-095 / MF-143 / MF-140: Self-reported vs verified credit + self-confirm denial
  const selfCr = await call('credits/credits', { projectTitle: 'Old Indie', roleTitle: 'AD', creditYear: 2022 }, crew.tok, 201);
  assert.equal(selfCr.status, 'SELF_REPORTED');
  const proj = await call('opportunities/projects', { title: 'Harbor Lights', format: 'film', region: 'Vizag', primaryLanguage: 'telugu' }, owner.tok, 201);
  const ownerCr = await call('credits/credits', { projectId: proj.id, projectTitle: 'Harbor Lights', roleTitle: 'Producer', creditYear: 2026 }, owner.tok, 201);
  await call('credits/credits/corroborate', { creditId: ownerCr.id, evidenceRef: 'self' }, owner.tok, 403);
  const crewCr = await call('credits/credits', { projectId: proj.id, projectTitle: 'Harbor Lights', roleTitle: 'Gaffer', creditYear: 2026 }, crew.tok, 201);
  assert.equal(crewCr.status, 'PENDING_REVIEW');
  const ver = await call('credits/credits/corroborate', { creditId: crewCr.id, evidenceRef: 'call-sheet-12' }, owner.tok, 200);
  assert.equal(ver.status, 'VERIFIED');
  const pub = await call(`credits/public?projectId=${proj.id}`, null, null, 200);
  assert.equal(pub.credits.length, 1);
  assert.equal(pub.credits[0].role_title, 'Gaffer');

  // MF-153: Dual-approval project owner transfer
  const tr = await call('credits/transfers', { projectId: proj.id, toOwnerId: nextOwner.id, reason: 'Production entity handoff' }, owner.tok, 201);
  await call('credits/transfers/finalize', { transferId: tr.id }, gov.tok, 403);
  await runAdminSql(`
    INSERT INTO mf_profile.admin_capability(account_id, capability, starts_at, expires_at)
    VALUES ('${gov.id}', 'governance', now() - interval '1 minute', now() + interval '1 hour');
    INSERT INTO mf_identity.mfa_assertion(id, account_id, session_id, issuer, subject, audience, amr, verified_at, expires_at)
    SELECT gen_random_uuid(), account_id, id, issuer, subject, audience, ARRAY['totp'], now() - interval '5 seconds', now() + interval '30 minutes'
    FROM mf_identity.session WHERE account_id = '${gov.id}' AND revoked_at IS NULL LIMIT 1;
  `);
  // Cannot finalize before incoming owner accepts
  await call('credits/transfers/finalize', { transferId: tr.id }, gov.tok, 400);
  await call('credits/transfers/accept', { transferId: tr.id }, nextOwner.tok, 200);
  const done = await call('credits/transfers/finalize', { transferId: tr.id }, gov.tok, 200);
  assert.equal(done.status, 'COMPLETED');
  assert.equal(done.newOwnerId, nextOwner.id);

  // MF-005: Passkey metadata isolated per account
  const pk = await call('credits/passkeys', { label: 'Mac TouchID', credentialId: 'cred-synthetic-12345' }, owner.tok, 201);
  assert.equal(pk.status, 'REGISTERED_METADATA_ONLY');
  const otherPks = await call('credits/passkeys', null, crew.tok, 200);
  assert.equal(otherPks.passkeys.length, 0);
});
