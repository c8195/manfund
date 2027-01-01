import assert from 'node:assert/strict';
import test from 'node:test';
import { Pool } from 'pg';
import { localPostgres } from './local-postgres.mjs';
import { postgresAuth } from '../packages/identity/postgres-auth.mjs';
import { postgresProdops } from '../packages/prodops/postgres-prodops.mjs';

test('R05: prodops autosave enforces atomic first-create, versioned update, blind-overwrite refusal, forceOverwrite, and combined GET load', async (t) => {
  const db = await localPostgres(t, { auth: true });
  const authPool = new Pool({ ...db.authPool.options, max: 6 });
  authPool.on('error', () => {});
  t.after(() => authPool.end());

  const makeUser = async (subject, email) => {
    const [st, reg] = await postgresAuth(authPool, {
      route: 'register',
      body: {
        issuer: 'https://idp.synthetic.invalid/realms/manfund',
        audience: 'manfund-web-synthetic',
        subject,
        email,
      },
    });
    assert.equal(st, 201);
    const tok = reg.session.token;
    await postgresAuth(authPool, { route: 'email/verify', token: tok, body: { token: reg.challenge.token } });
    const [, otp] = await postgresAuth(authPool, { route: 'otp/issue', token: tok, body: { phone: '+910000000077', purpose: 'REGISTRATION' } });
    await postgresAuth(authPool, { route: 'otp/verify', token: tok, body: { code: otp.code, purpose: 'REGISTRATION' } });
    await postgresAuth(authPool, {
      route: 'consent',
      token: tok,
      body: {
        isAdultConfirmed: true,
        ageYears: 29,
        consents: [
          { purpose: 'terms_of_service', noticeVersion: '2026-12-v1', granted: true },
          { purpose: 'privacy_notice', noticeVersion: '2026-12-v1', granted: true },
        ],
      },
    });
    return { token: tok, id: reg.account.accountId };
  };

  const userA = await makeUser('r05-user-a', 'r05a@example.invalid');
  const userB = await makeUser('r05-user-b', 'r05b@example.invalid');

  // 1. Concurrent first-creates: exactly one wins (200 v1), the other gets 409 with winner content
  const [c1, c2] = await Promise.all([
    postgresProdops(authPool, {
      route: 'autosave',
      method: 'POST',
      token: userA.token,
      body: { resourceKey: 'race-create-1', content: { text: 'first-a' } },
    }),
    postgresProdops(authPool, {
      route: 'autosave',
      method: 'POST',
      token: userA.token,
      body: { resourceKey: 'race-create-1', content: { text: 'first-b' } },
    }),
  ]);
  const createStatuses = [c1[0], c2[0]].sort();
  assert.deepEqual(createStatuses, [200, 409], `expected [200, 409] on concurrent first-create, got ${JSON.stringify(createStatuses)}`);
  const createWinner = c1[0] === 200 ? c1[1] : c2[1];
  const createLoser = c1[0] === 409 ? c1[1] : c2[1];
  assert.equal(createWinner.version, 1);
  assert.equal(createLoser.currentVersion, 1);
  assert.deepEqual(createLoser.currentContent, createWinner.content);

  // 2. Blind overwrite without expectedVersion MUST fail closed (409 DRAFT_VERSION_REQUIRED) & preserve server text
  const [blindSt, blindBody] = await postgresProdops(authPool, {
    route: 'autosave',
    method: 'POST',
    token: userA.token,
    body: { resourceKey: 'race-create-1', content: { text: 'blind-clobber' } },
  });
  assert.equal(blindSt, 409, 'blind overwrite without expectedVersion must return 409');
  assert.equal(blindBody.error, 'DRAFT_VERSION_REQUIRED');
  assert.equal(blindBody.currentVersion, 1);
  assert.deepEqual(blindBody.currentContent, createWinner.content);

  // 3. Concurrent same-version edits (expectedVersion: 1) -> exactly one wins (200 v2), one gets 409 DRAFT_VERSION_CONFLICT
  const [e1, e2] = await Promise.all([
    postgresProdops(authPool, {
      route: 'autosave',
      method: 'POST',
      token: userA.token,
      body: { resourceKey: 'race-create-1', content: { text: 'edit-one' }, expectedVersion: 1 },
    }),
    postgresProdops(authPool, {
      route: 'autosave',
      method: 'POST',
      token: userA.token,
      body: { resourceKey: 'race-create-1', content: { text: 'edit-two' }, expectedVersion: 1 },
    }),
  ]);
  assert.deepEqual([e1[0], e2[0]].sort(), [200, 409]);
  const editWinner = e1[0] === 200 ? e1[1] : e2[1];
  const editLoser = e1[0] === 409 ? e1[1] : e2[1];
  assert.equal(editWinner.version, 2);
  assert.equal(editLoser.error, 'DRAFT_VERSION_CONFLICT');
  assert.equal(editLoser.currentVersion, 2);
  assert.deepEqual(editLoser.currentContent, editWinner.content);

  // 4. GET autosave loads content and version together; isolated per account
  const [getASt, getABody] = await postgresProdops(authPool, {
    route: 'autosave',
    method: 'GET',
    token: userA.token,
    params: new URLSearchParams({ resourceKey: 'race-create-1' }),
  });
  assert.equal(getASt, 200);
  assert.equal(getABody.draft.version, 2);
  assert.deepEqual(getABody.draft.content, editWinner.content);

  const [getBSt, getBBody] = await postgresProdops(authPool, {
    route: 'autosave',
    method: 'GET',
    token: userB.token,
    params: new URLSearchParams({ resourceKey: 'race-create-1' }),
  });
  assert.equal(getBSt, 200);
  assert.equal(getBBody.draft, null, 'account B must never read account A draft');

  // 5. Explicit deliberate overwrite (forceOverwrite: true) succeeds and increments version
  const [forceSt, forceBody] = await postgresProdops(authPool, {
    route: 'autosave',
    method: 'POST',
    token: userA.token,
    body: { resourceKey: 'race-create-1', content: { text: 'deliberate-overwrite' }, forceOverwrite: true },
  });
  assert.equal(forceSt, 200);
  assert.equal(forceBody.version, 3);
  assert.deepEqual(forceBody.content, { text: 'deliberate-overwrite' });
});
