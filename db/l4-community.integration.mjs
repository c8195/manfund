import assert from 'node:assert/strict';
import test from 'node:test';
import { startApi } from '../apps/api/dist/bootstrap.js';
import { localPostgres } from './local-postgres.mjs';

test('Phase L4 community: feed, news editorial hold, Q&A accept, consent-gated DM & non-financial polls', async t => {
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
    const { code } = await call('auth/otp/issue', { phone: '+910000000055', purpose: 'REGISTRATION' }, tok, 201);
    await call('auth/otp/verify', { code, purpose: 'REGISTRATION' }, tok, 200);
    await call('auth/consent', { isAdultConfirmed: true, ageYears: 26, consents: [{ purpose: 'terms_of_service', noticeVersion: '2026-12-v1', granted: true }, { purpose: 'privacy_notice', noticeVersion: '2026-12-v1', granted: true }] }, tok, 200);
    await call('profile/handles/reserve', { handle }, tok, 201);
    await call('profile/create', { stageName: name, bio: 'Synthetic bio' }, tok, 201);
    return { id: reg.account.accountId, tok };
  };

  const alice = await setup('l4-alice', 'a.l4@example.invalid', 'alicel4', 'Alice L4');
  const bob = await setup('l4-bob', 'b.l4@example.invalid', 'bobl4', 'Bob L4');

  // MF-046 / MF-047: Question + answer + accept
  const q = await call('community/posts', { postKind: 'QUESTION', title: 'Lighting?', body: 'Best softbox for low ceiling indie shoot?' }, alice.tok, 201);
  assert.equal((await call('community/feed', null, null, 200)).posts.length, 1);
  const ans = await call('community/comments', { postId: q.id, body: 'Use a skirted LED mat taped overhead.' }, bob.tok, 201);
  const acc = await call('community/comments/accept', { commentId: ans.id }, alice.tok, 200);
  assert.equal(acc.is_accepted_answer, true);

  // MF-057: News submission held in PENDING_EDITORIAL (never public immediately)
  const news = await call('community/posts', { postKind: 'NEWS_SUBMISSION', body: 'Film festival announces dates.', sourceAttribution: 'https://festival.example.invalid' }, bob.tok, 201);
  assert.equal(news.moderation_state, 'PENDING_EDITORIAL');
  assert.equal((await call('community/feed', null, null, 200)).posts.length, 1);

  // MF-050 / MF-051: DM denied until recipient accepts consent request
  const dm = await call('community/dm/request', { recipientId: bob.id }, alice.tok, 201);
  await call('community/dm/send', { threadId: dm.id, body: 'Blocked before accept' }, alice.tok, 403);
  await call('community/dm/respond', { threadId: dm.id, status: 'ACCEPTED', allowAttachments: false }, bob.tok, 200);
  await call('community/dm/send', { threadId: dm.id, body: 'Hello after consent!' }, alice.tok, 201);

  // MF-053 / MF-059: Non-financial poll + opt-in newsletter
  const poll = await call('community/polls', { question: 'Which teaser cut?', options: ['Cut A', 'Cut B'] }, alice.tok, 201);
  assert.equal(poll.is_financial_offering, false);
  await call('community/polls/vote', { pollId: poll.id, optionIndex: 1 }, bob.tok, 200);
  const nl = await call('community/newsletter', { optedIn: true, frequency: 'WEEKLY' }, bob.tok, 200);
  assert.equal(nl.opted_in, true);
});
