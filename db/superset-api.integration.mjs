import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import test from 'node:test';
import { startApi } from '../apps/api/dist/bootstrap.js';
import { fixtureDb } from './disposable.mjs';
import { localPostgres } from './local-postgres.mjs';

const A = '00000000-0000-4000-8000-0000000003a1';
const B = '00000000-0000-4000-8000-0000000003b2';

test('/api/v1/superset/ HTTP routes enforce auth, RLS, RFC 9457, ADR-012/019, SSRF, and audited burn-on-read', async t => {
  const db = await localPostgres(t, { auth: true });
  t.after(() => db.pool.end());
  assert.equal(fixtureDb, 'manfund_synthetic');

  const tokA = randomBytes(24).toString('base64url');
  const tokB = randomBytes(24).toString('base64url');
  const shaA = createHash('sha256').update(tokA).digest('hex');
  const shaB = createHash('sha256').update(tokB).digest('hex');

  db.stop();
  db.sql(`
    INSERT INTO mf_identity.account (id, email_normalized, email_verified_at, phone_verified_at, age_eligible) VALUES
      ('${A}', 'api-a@example.invalid', now(), now(), true),
      ('${B}', 'api-b@example.invalid', now(), now(), true);
    INSERT INTO mf_identity.external_identity (issuer, subject, account_id, audience, subject_expires_at) VALUES
      ('https://idp.synthetic.invalid/realms/manfund', 'sub-a', '${A}', 'manfund-web', now() + interval '1 hour'),
      ('https://idp.synthetic.invalid/realms/manfund', 'sub-b', '${B}', 'manfund-web', now() + interval '1 hour');
    INSERT INTO mf_identity.session (id, account_id, device_id, epoch, token_sha256, issuer, subject, audience, expires_at) VALUES
      (gen_random_uuid(), '${A}', 'dev-a', 1, decode('${shaA}', 'hex'), 'https://idp.synthetic.invalid/realms/manfund', 'sub-a', 'manfund-web', now() + interval '1 hour'),
      (gen_random_uuid(), '${B}', 'dev-b', 1, decode('${shaB}', 'hex'), 'https://idp.synthetic.invalid/realms/manfund', 'sub-b', 'manfund-web', now() + interval '1 hour');
  `);
  db.start();

  const app = await startApi({ port: 0, authPool: db.authPool });
  t.after(() => app.close());
  const base = `${await app.getUrl()}/api/v1/superset/`;

  const req = async (route, { method = 'GET', token, body } = {}) => {
    const res = await fetch(base + route, {
      method,
      headers: {
        ...(token ? { authorization: `Bearer ${token}` } : {}),
        ...(body ? { 'content-type': 'application/json' } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    const ct = res.headers.get('content-type') || '';
    const payload = ct.includes('json') ? await res.json() : await res.text();
    return { status: res.status, ct, payload };
  };

  // Public endpoints
  const metrics = await req('metrics');
  assert.equal(metrics.status, 200);
  assert.match(metrics.payload, /manfund_adr012_enabled 0/);

  const fed = await req('federation/gates');
  assert.equal(fed.status, 200);
  assert.ok(fed.payload.gates.every(g => g.enabled === false));

  const safe = await req('safelink/inspect', { method: 'POST', body: { url: 'https://xn--pple-43d.example/' } });
  assert.equal(safe.status, 200);
  assert.equal(safe.payload.interstitialRequired, true);

  // ADR-012 non-executable port probe returns 403 RFC 9457
  const probe = await req('future-ports/probe', { method: 'POST', body: { port: 'PaymentEscrowPort' } });
  assert.equal(probe.status, 403);
  assert.match(probe.ct, /^application\/problem\+json/);
  assert.equal(probe.payload.code, 'ADR_012_DISABLED');

  // Unauthenticated protected route returns 401 RFC 9457
  const unauth = await req('passkeys');
  assert.equal(unauth.status, 401);
  assert.match(unauth.ct, /^application\/problem\+json/);

  // Wave S1: Passkey challenge (allowlist enforcement + valid), Age assurance (self-promotion & ADR-019 blocked)
  const badRp = await req('passkeys/challenge', { method: 'POST', token: tokA, body: { purpose: 'register', rpId: 'evil.invalid', origin: 'https://evil.invalid' } });
  assert.equal(badRp.status, 400);
  assert.equal(badRp.payload.code, 'INVALID_WEBAUTHN_RP_ID');

  const chal = await req('passkeys/challenge', { method: 'POST', token: tokA, body: { purpose: 'register', rpId: 'localhost', origin: 'http://127.0.0.1:3000' } });
  assert.equal(chal.status, 201);
  assert.ok(chal.payload.challenge.length >= 32);

  const bio = await req('age-assurance', { method: 'POST', token: tokA, body: { ageYears: 25, biometricRequested: true } });
  assert.equal(bio.status, 400);
  assert.equal(bio.payload.code, 'ADR_019_BIOMETRIC_FORBIDDEN');

  const spoofAge = await req('age-assurance', { method: 'POST', token: tokA, body: { ageYears: 25, inviteVerified: true } });
  assert.equal(spoofAge.status, 403);
  assert.equal(spoofAge.payload.code, 'VERIFIED_SIGNAL_REQUIRED');

  const age = await req('age-assurance', { method: 'POST', token: tokA, body: { ageYears: 25, regionCode: 'IN' } });
  assert.equal(age.status, 200);
  assert.equal(age.payload.status, 'REVIEW_REQUIRED');
  assert.equal(age.payload.biometricCollected, false);

  const ssrf = await req('links/verify', { method: 'POST', token: tokA, body: { url: 'https://127.0.0.1/internal' } });
  assert.equal(ssrf.status, 400);
  assert.equal(ssrf.payload.code, 'PRIVATE_HOST_BLOCKED');

  const linkOk = await req('links/verify', { method: 'POST', token: tokA, body: { url: 'https://creator.example/me' } });
  assert.equal(linkOk.status, 201);

  // Wave S2: Private channel creation, cross-account denial, burn-on-read
  const ch = await req('channels', { method: 'POST', token: tokA, body: { slug: 'vault-notes', displayName: 'Vault Notes', channelType: 'private' } });
  assert.equal(ch.status, 201);
  const chId = ch.payload.channel.id;

  const crossPost = await req('channels/posts', { method: 'POST', token: tokB, body: { channelId: chId, body: 'Intrusion' } });
  assert.equal(crossPost.status, 403);

  const post = await req('channels/posts', { method: 'POST', token: tokA, body: { channelId: chId, body: 'Burn me', burnOnRead: true } });
  assert.equal(post.status, 201);

  const burnDenied = await req('channels/burn', { method: 'POST', token: tokB, body: { postId: post.payload.post.id } });
  assert.equal(burnDenied.status, 403);

  const burnOk = await req('channels/burn', { method: 'POST', token: tokA, body: { postId: post.payload.post.id } });
  assert.equal(burnOk.status, 200);
  assert.equal(burnOk.payload.burned, true);

  // Wave S3: Article with XSS sanitization
  const art = await req('articles', { method: 'POST', token: tokA, body: { slug: 'on-set', title: 'On Set Notes', bodyMarkdown: '# Day 1\n<script>alert(1)</script>', status: 'PUBLISHED' } });
  assert.equal(art.status, 201);
  assert.doesNotMatch(art.payload.html, /<script>/);
  const arts = await req('articles');
  assert.equal(arts.status, 200);
  assert.equal(arts.payload.articles.length, 1);

  // Wave S4: CustomFilter RLS isolation across A and B
  const fA = await req('filters', { method: 'POST', token: tokA, body: { phrase: 'spoiler-tag', action: 'blur' } });
  assert.equal(fA.status, 201);
  const listB = await req('filters', { token: tokB });
  assert.equal(listB.status, 200);
  assert.equal(listB.payload.filters.length, 0);

  // Wave S5: Podcasts public read
  const pods = await req('podcasts');
  assert.equal(pods.status, 200);
  assert.deepEqual(pods.payload.shows, []);
});
