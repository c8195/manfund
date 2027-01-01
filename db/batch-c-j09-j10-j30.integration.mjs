import assert from 'node:assert/strict';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import test from 'node:test';
import { localPostgres } from './local-postgres.mjs';
import { postgresFeed } from '../packages/community/postgres-feed.mjs';
import { postgresCommunity } from '../packages/community/postgres-community.mjs';
import { postgresModeration } from '../packages/moderation/postgres-moderation.mjs';
import { postgresCredits } from '../packages/credits/postgres-credits.mjs';
import { postgresOpportunities } from '../packages/opportunities/postgres-opportunities.mjs';

const ISSUER = 'https://idp.synthetic.invalid/realms/manfund';
const AUDIENCE = 'manfund-web';
const shaHex = val => createHash('sha256').update(val).digest('hex');

function makeUser(opts) {
  return {
    accountId: randomUUID(),
    sessionId: randomUUID(),
    token: randomBytes(24).toString('base64url'),
    ...opts,
  };
}

function buildUserSeedSql(u) {
  const sub = `batchc-sub-${u.handle}`;
  return `
    INSERT INTO mf_identity.account (id, email_normalized, email_verified_at, phone_verified_at, age_eligible, lifecycle_status, created_at)
    VALUES ('${u.accountId}', '${u.email}', now(), now(), true, 'ACTIVE', now() - interval '30 days');

    INSERT INTO mf_identity.external_identity (issuer, subject, account_id, audience, subject_expires_at)
    VALUES ('${ISSUER}', '${sub}', '${u.accountId}', '${AUDIENCE}', now() + interval '4 hours');

    INSERT INTO mf_identity.session (id, account_id, device_id, epoch, token_sha256, issuer, subject, audience, expires_at)
    VALUES ('${u.sessionId}', '${u.accountId}', 'dev-${u.handle}', 1, decode('${shaHex(u.token)}', 'hex'), '${ISSUER}', '${sub}', '${AUDIENCE}', now() + interval '4 hours');

    INSERT INTO mf_profile.handle_reservation (account_id, handle_canonical)
    VALUES ('${u.accountId}', '${u.handle}');

    INSERT INTO mf_profile.person_profile (account_id, stage_name, bio)
    VALUES ('${u.accountId}', '${u.stageName}', 'Synthetic Batch C test account');

    ${u.mfa ? `
      INSERT INTO mf_identity.mfa_assertion (id, session_id, account_id, issuer, subject, audience, amr, verified_at, expires_at)
      VALUES ('${randomUUID()}', '${u.sessionId}', '${u.accountId}', '${ISSUER}', '${sub}', '${AUDIENCE}', ARRAY['totp'], now(), now() + interval '5 minutes');
    ` : ''}

    ${u.gov ? `
      INSERT INTO mf_profile.admin_capability (account_id, capability, starts_at, expires_at)
      VALUES ('${u.accountId}', 'governance', now() - interval '1 minute', now() + interval '2 hours');
    ` : ''}
  `;
}

test('Batch C PG19 integration (v73): J09 desired-state social intent, J10 cursor normalization, J30 governance & credits hardening', { timeout: 180_000 }, async (t) => {
  const db = await localPostgres(t, { auth: true });
  const authPool = db.authPool;

  const alice = makeUser({ handle: 'bc_alice', stageName: 'BC Alice', email: 'bc-alice@example.invalid' });
  const bob = makeUser({ handle: 'bc_bob', stageName: 'BC Bob', email: 'bc-bob@example.invalid' });
  const carol = makeUser({ handle: 'bc_carol', stageName: 'BC Carol', email: 'bc-carol@example.invalid' });
  const blocked = makeUser({ handle: 'bc_blocked', stageName: 'BC Blocked', email: 'bc-blocked@example.invalid' });
  const modAccused = makeUser({ handle: 'bc_modacc', stageName: 'BC Mod Accused', email: 'bc-modacc@example.invalid', mfa: true, gov: true });
  const modIndep = makeUser({ handle: 'bc_modind', stageName: 'BC Mod Indep', email: 'bc-modind@example.invalid', mfa: true, gov: true });
  const projId = randomUUID();

  db.stop();
  const verOut = db.sql('SELECT max(version) FROM mf_meta.schema_version;');
  assert.match(verOut, /\b73\b/, `expected schema v73 applied, got: ${verOut}`);

  db.sql(`
    BEGIN;
    ${[alice, bob, carol, blocked, modAccused, modIndep].map(buildUserSeedSql).join('\n')}
    INSERT INTO mf_profile.safety_block (blocker_id, blocked_id)
    VALUES ('${alice.accountId}', '${blocked.accountId}')
    ON CONFLICT DO NOTHING;
    INSERT INTO mf_opportunities.project (id, owner_id, title, format, region, primary_language)
    VALUES ('${projId}', '${alice.accountId}', 'Batch C Film', 'film', 'Hyderabad', 'telugu');
    COMMIT;
  `);
  db.start();

  // ── J09: Posts, likes, reposts, bookmarks, follow, thread-mute, polls ────
  const [postStatus, postData] = await postgresFeed(authPool, {
    route: 'feed/posts/create',
    method: 'POST',
    token: alice.token,
    body: { body: 'Batch C public test post', visibility: 'PUBLIC' },
  });
  assert.equal(postStatus, 201, JSON.stringify(postData));
  const postId = postData.post.id;

  // Desired-state like repeated twice stays liked=true and likeCount=1
  const [l1Status, l1] = await postgresFeed(authPool, {
    route: 'feed/likes/toggle',
    method: 'POST',
    token: bob.token,
    body: { postId, liked: true, requestId: 'req-like-1' },
  });
  assert.equal(l1Status, 200);
  assert.equal(l1.liked, true);
  assert.equal(l1.likeCount, 1);
  assert.equal(l1.requestId, 'req-like-1');

  const [l2Status, l2] = await postgresFeed(authPool, {
    route: 'feed/likes/toggle',
    method: 'POST',
    token: bob.token,
    body: { postId, liked: true, requestId: 'req-like-1' },
  });
  assert.equal(l2Status, 200);
  assert.equal(l2.liked, true, 'retry with liked:true must never flip to false');
  assert.equal(l2.likeCount, 1);

  // Legacy toggle (no `liked` field) still flips cleanly
  const [l3Status, l3] = await postgresFeed(authPool, {
    route: 'feed/likes/toggle',
    method: 'POST',
    token: bob.token,
    body: { postId },
  });
  assert.equal(l3Status, 200);
  assert.equal(l3.liked, false);
  assert.equal(l3.likeCount, 0);

  // Blocked user cannot like (fail-closed 404 anti-oracle privacy via RLS + is_feed_post_visible)
  const [lbStatus, lb] = await postgresFeed(authPool, {
    route: 'feed/likes/toggle',
    method: 'POST',
    token: blocked.token,
    body: { postId, liked: true },
  });
  assert.equal(lbStatus, 404);
  assert.equal(lb.error, 'POST_NOT_FOUND');

  // Repost desired-state idempotency
  const [r1Status, r1] = await postgresFeed(authPool, {
    route: 'feed/reposts/toggle',
    method: 'POST',
    token: bob.token,
    body: { postId, reposted: true, requestId: 'req-rp-1' },
  });
  assert.equal(r1Status, 200);
  assert.equal(r1.reposted, true);
  assert.equal(r1.repostCount, 1);
  const [r2Status, r2] = await postgresFeed(authPool, {
    route: 'feed/reposts/toggle',
    method: 'POST',
    token: bob.token,
    body: { postId, reposted: true, requestId: 'req-rp-1' },
  });
  assert.equal(r2Status, 200);
  assert.equal(r2.reposted, true);
  assert.equal(r2.repostCount, 1);

  // Private (FOLLOWERS-only) post blocks non-follower like/bookmark/mute
  const [privStatus, privPost] = await postgresFeed(authPool, {
    route: 'feed/posts/create',
    method: 'POST',
    token: alice.token,
    body: { body: 'Followers only post', visibility: 'FOLLOWERS' },
  });
  assert.equal(privStatus, 201);
  const [privLikeStatus] = await postgresFeed(authPool, {
    route: 'feed/likes/toggle',
    method: 'POST',
    token: bob.token,
    body: { postId: privPost.post.id, liked: true },
  });
  assert.equal(privLikeStatus, 404);
  const [privSaveStatus] = await postgresFeed(authPool, {
    route: 'feed/bookmarks/toggle',
    method: 'POST',
    token: bob.token,
    body: { postId: privPost.post.id, saved: true },
  });
  assert.equal(privSaveStatus, 404);

  // Bookmark save then remove after post deletion succeeds (J30 saved-list removal)
  const [delPostStatus, delPost] = await postgresFeed(authPool, {
    route: 'feed/posts/create',
    method: 'POST',
    token: alice.token,
    body: { body: 'Post to bookmark then delete', visibility: 'PUBLIC' },
  });
  assert.equal(delPostStatus, 201);
  const [bmSaveStatus, bmSave] = await postgresFeed(authPool, {
    route: 'feed/bookmarks/toggle',
    method: 'POST',
    token: bob.token,
    body: { postId: delPost.post.id, saved: true, requestId: 'req-bm-1' },
  });
  assert.equal(bmSaveStatus, 200);
  assert.equal(bmSave.saved, true);
  assert.equal(bmSave.requestId, 'req-bm-1');
  await postgresFeed(authPool, {
    route: 'feed/posts/delete',
    method: 'POST',
    token: alice.token,
    body: { postId: delPost.post.id },
  });
  const [bmRemoveStatus, bmRemove] = await postgresFeed(authPool, {
    route: 'feed/bookmarks/toggle',
    method: 'POST',
    token: bob.token,
    body: { postId: delPost.post.id, saved: false },
  });
  assert.equal(bmRemoveStatus, 200);
  assert.equal(bmRemove.saved, false);

  // Follow desired-state idempotency + block check
  const [f1Status, f1] = await postgresCommunity(authPool, {
    route: 'follow',
    method: 'POST',
    token: bob.token,
    body: { targetId: alice.accountId, following: true, requestId: 'req-fol-1' },
  });
  assert.equal(f1Status, 201, JSON.stringify(f1));
  assert.equal(f1.following, true);
  const [f2Status, f2] = await postgresCommunity(authPool, {
    route: 'follow',
    method: 'POST',
    token: bob.token,
    body: { targetId: alice.accountId, following: true, requestId: 'req-fol-1' },
  });
  assert.equal(f2Status, 200);
  assert.equal(f2.following, true);
  const [fbStatus, fb] = await postgresCommunity(authPool, {
    route: 'follow',
    method: 'POST',
    token: blocked.token,
    body: { targetId: alice.accountId, following: true },
  });
  assert.equal(fbStatus, 403);
  assert.equal(fb.error, 'BLOCKED_USER');

  // Thread mute denies invisible/blocked post and allows muting visible post
  const [mPrivStatus] = await postgresModeration(authPool, {
    route: 'thread-mutes/toggle',
    method: 'POST',
    token: blocked.token,
    body: { postId: privPost.post.id, muted: true },
  });
  assert.equal(mPrivStatus, 404);
  const [mOkStatus, mOk] = await postgresModeration(authPool, {
    route: 'thread-mutes/toggle',
    method: 'POST',
    token: bob.token,
    body: { postId, muted: true, requestId: 'req-mute-1' },
  });
  assert.equal(mOkStatus, 200, JSON.stringify(mOk));
  assert.equal(mOk.muted, true);
  assert.equal(mOk.requestId, 'req-mute-1');

  // Poll vote requestId echo & expectedVotesCount conflict guard
  const [pollStatus, pollData] = await postgresFeed(authPool, {
    route: 'feed/polls/create',
    method: 'POST',
    token: alice.token,
    body: {
      postId,
      question: 'Best lens for night shoots?',
      pollType: 'single',
      options: ['35mm', '50mm'],
    },
  });
  assert.equal(pollStatus, 201);
  const [vStaleStatus, vStale] = await postgresFeed(authPool, {
    route: 'feed/polls/vote',
    method: 'POST',
    token: bob.token,
    body: { pollId: pollData.poll.id, optionIndex: 0, expectedVotesCount: 99, requestId: 'req-v-stale' },
  });
  assert.equal(vStaleStatus, 409);
  assert.equal(vStale.error, 'POLL_STATE_CONFLICT');
  const [vOkStatus, vOk] = await postgresFeed(authPool, {
    route: 'feed/polls/vote',
    method: 'POST',
    token: bob.token,
    body: { pollId: pollData.poll.id, optionIndex: 1, expectedVotesCount: 0, requestId: 'req-v-ok' },
  });
  assert.equal(vOkStatus, 200);
  assert.equal(vOk.requestId, 'req-v-ok');
  assert.equal(vOk.poll.votesCount, 1);

  // ── J10: Server search cursor validation ─────────────────────────────────
  const [badCurStatus, badCur] = await postgresOpportunities(authPool, {
    route: 'search',
    method: 'GET',
    params: new URLSearchParams({ q: 'camera', cursor: 'tampered.cursor' }),
  });
  assert.equal(badCurStatus, 400);
  assert.equal(badCur.error, 'INVALID_CURSOR');

  // ── J30 Moderation: Accused reviewer exclusion & reporter confidentiality ─
  const [flagStatus, flagData] = await postgresModeration(authPool, {
    route: 'flags/create',
    method: 'POST',
    token: bob.token,
    body: {
      targetType: 'PROFILE',
      targetId: modAccused.accountId,
      reason: 'HARASSMENT',
      comment: 'Synthetic accused-reviewer test flag',
    },
  });
  assert.equal(flagStatus, 201);
  const flagId = flagData.flag.id;

  // Accused moderator cannot see flag targeting themselves in governance queue
  const [accusedListStatus, accusedList] = await postgresModeration(authPool, {
    route: 'flags',
    method: 'GET',
    token: modAccused.token,
    params: new URLSearchParams({ scope: 'all' }),
  });
  assert.equal(accusedListStatus, 200);
  assert.equal(accusedList.flags.some((f) => f.id === flagId), false, 'accused reviewer must not see own flag in queue');

  // Accused moderator cannot decide flag targeting themselves
  const [accusedDecideStatus, accusedDecide] = await postgresModeration(authPool, {
    route: 'flags/decide',
    method: 'POST',
    token: modAccused.token,
    body: { flagId, decision: 'DISMISSED', note: 'Self dismissal attempt' },
  });
  assert.equal(accusedDecideStatus, 403, JSON.stringify(accusedDecide));
  assert.equal(accusedDecide.error, 'FLAG_REQUIRES_INDEPENDENT_REVIEWER');

  // Independent moderator sees flag with redacted reporter identity
  const [indepListStatus, indepList] = await postgresModeration(authPool, {
    route: 'flags',
    method: 'GET',
    token: modIndep.token,
    params: new URLSearchParams({ scope: 'all' }),
  });
  assert.equal(indepListStatus, 200);
  const seenFlag = indepList.flags.find((f) => f.id === flagId);
  assert.ok(seenFlag, 'independent reviewer should see flag');
  assert.equal(seenFlag.reporterId, null);
  assert.equal(seenFlag.reporterHandle, null);
  assert.equal(seenFlag.reporterConfidential, true);

  // Independent moderator can decide flag
  const [indepDecideStatus] = await postgresModeration(authPool, {
    route: 'flags/decide',
    method: 'POST',
    token: modIndep.token,
    body: { flagId, decision: 'RETAINED', note: 'Reviewed independently' },
  });
  assert.equal(indepDecideStatus, 200);

  // ── J30 Credits & Orgs: self-reactivation & self-dispute & open dispute ──
  const [orgStatus, org] = await postgresCredits(authPool, {
    route: 'orgs',
    method: 'POST',
    token: alice.token,
    body: { orgType: 'COMPANY_STUDIO', displayName: 'Batch C Studio' },
  });
  assert.equal(orgStatus, 201);
  const [memStatus, member] = await postgresCredits(authPool, {
    route: 'orgs/members/invite',
    method: 'POST',
    token: alice.token,
    body: { orgId: org.id, accountId: carol.accountId },
  });
  assert.equal(memStatus, 201, JSON.stringify(member));
  // Owner revokes Carol
  const [revStatus] = await postgresCredits(authPool, {
    route: 'orgs/members/respond',
    method: 'POST',
    token: alice.token,
    body: { memberId: member.id, decision: 'REVOKED' },
  });
  assert.equal(revStatus, 200);
  // Carol tries to self-reactivate -> denied
  const [reactivateStatus, reactivateErr] = await postgresCredits(authPool, {
    route: 'orgs/members/respond',
    method: 'POST',
    token: carol.token,
    body: { memberId: member.id, decision: 'ACTIVE' },
  });
  assert.equal(reactivateStatus, 403);
  assert.equal(reactivateErr.error, 'INVALID_MEMBERSHIP_TRANSITION');

  // Credit self-dispute denied; open dispute blocks owner corroboration
  const [credStatus, cred] = await postgresCredits(authPool, {
    route: 'credits',
    method: 'POST',
    token: bob.token,
    body: { projectId: projId, projectTitle: 'Batch C Film', roleTitle: 'Gaffer', creditYear: 2026 },
  });
  assert.equal(credStatus, 201);

  const [selfDisputeStatus, selfDisputeErr] = await postgresCredits(authPool, {
    route: 'credits/dispute',
    method: 'POST',
    token: bob.token,
    body: { creditId: cred.id, reason: 'Trying to dispute my own credit' },
  });
  assert.equal(selfDisputeStatus, 403);
  assert.equal(selfDisputeErr.error, 'SELF_DISPUTE_FORBIDDEN');

  // Project owner (not self) disputes pending credit; open dispute blocks corroboration
  const [extDisputeStatus, extDispute] = await postgresCredits(authPool, {
    route: 'credits/dispute',
    method: 'POST',
    token: alice.token,
    body: { creditId: cred.id, reason: 'Needs independent call-sheet verification' },
  });
  assert.equal(extDisputeStatus, 201, JSON.stringify(extDispute));

  const [corrobStatus, corrobErr] = await postgresCredits(authPool, {
    route: 'credits/corroborate',
    method: 'POST',
    token: alice.token,
    body: { creditId: cred.id, evidenceRef: 'call-sheet-1' },
  });
  assert.equal(corrobStatus, 409, JSON.stringify(corrobErr));
  assert.equal(corrobErr.error, 'CREDIT_HAS_OPEN_DISPUTE');
});
