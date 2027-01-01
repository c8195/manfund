import { createHash } from 'node:crypto';
import { validateCommunityPost, validatePoll } from './community.mjs';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const digest = value => createHash('sha256').update(value).digest();

function mapPgError(err) {
  const msg = String(err?.message || '').split('\n')[0].trim();
  const code = err?.code || '';
  if (msg.includes('UNAUTHORIZED')) return [401, { error: 'UNAUTHORIZED' }];
  if (msg.includes('THREADGATE_REPLY_DENIED')) return [403, { error: 'THREADGATE_REPLY_DENIED' }];
  if (msg.includes('QUOTE_NOT_ALLOWED')) return [403, { error: 'QUOTE_NOT_ALLOWED' }];
  if (msg.includes('BLOCKED_USER')) return [403, { error: 'BLOCKED_USER' }];
  if (code === '42501' || msg.includes('FORBIDDEN')) return [403, { error: 'FORBIDDEN' }];
  if (msg.includes('NOT_FOUND')) return [404, { error: 'NOT_FOUND' }];
  if (msg.includes('POLL_CLOSED')) return [409, { error: 'POLL_CLOSED' }];
  if (msg.includes('POLL_ALREADY_SKIPPED')) return [409, { error: 'POLL_ALREADY_SKIPPED' }];
  if (msg.includes('POLL_ALREADY_VOTED')) return [409, { error: 'POLL_ALREADY_VOTED' }];
  if (code === '23505') return [409, { error: 'CONFLICT' }];
  if (
    code === '23514' ||
    code === '22023' ||
    code === '22P02' ||
    msg.includes('INVALID_') ||
    msg.includes('SPAM_') ||
    msg.includes('SOURCE_')
  ) {
    const safe = /^[A-Z0-9_]{3,64}$/.test(msg) ? msg : 'INVALID_REQUEST';
    return [400, { error: safe }];
  }
  return [500, { error: 'COMMUNITY_ERROR' }];
}

export async function postgresCommunity(pool, { route, method, body = {}, token }) {
  if (!pool) return [503, { error: 'COMMUNITY_UNAVAILABLE' }];
  let client;
  let discard = false;
  try {
    client = await pool.connect();
    await client.query('BEGIN');
    await client.query('SET LOCAL search_path = pg_catalog, mf_community, mf_engagements, mf_identity');
    await client.query("SET LOCAL statement_timeout = '3s'");

    if (route === 'feed' && method === 'GET') {
      const { rows } = await client.query('SELECT * FROM mf_community.public_feed LIMIT 50');
      await client.query('COMMIT');
      return [200, { posts: rows }];
    }

    if (!token || !/^[A-Za-z0-9_-]+$/.test(token)) { await client.query('ROLLBACK'); return [401, { error: 'UNAUTHORIZED' }]; }
    const bearerHash = digest(token);
    await client.query("SELECT set_config('manfund.bearer_hash', $1, true)", [bearerHash.toString('hex')]);
    const actorId = (await client.query('SELECT mf_engagements.require_active_actor($1) AS account_id', [bearerHash])).rows[0].account_id;
    await client.query("SELECT set_config('manfund.account_id', $1, true)", [actorId]);

    if (route === 'posts' && method === 'POST') {
      const v = validateCommunityPost(body);
      const vis = ['PUBLIC', 'PRIVATE', 'DRAFT'].includes(body.visibility) ? body.visibility : 'PUBLIC';
      const mod = v.postKind === 'NEWS_SUBMISSION' ? 'PENDING_EDITORIAL' : 'VISIBLE';
      const tags = Array.isArray(body.tags) ? body.tags.map(t => String(t).trim()).filter(Boolean).slice(0, 8) : [];
      const { rows } = await client.query(
        `INSERT INTO mf_community.feed_post(author_id, post_kind, title, body, visibility, tags, source_attribution, moderation_state)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,
        [actorId, v.postKind, String(body.title ?? '').trim(), v.body, vis, tags, v.sourceAttribution, mod],
      );
      await client.query('COMMIT');
      return [201, rows[0]];
    }

    if (route === 'follow' && method === 'POST') {
      const targetId = String(body.targetId ?? '');
      if (!UUID_RE.test(targetId) || targetId === actorId) { await client.query('ROLLBACK'); return [400, { error: 'INVALID_TARGET' }]; }
      const rawReqId = body.requestId;
      let requestId = null;
      if (rawReqId !== undefined && rawReqId !== null && rawReqId !== '') {
        if (typeof rawReqId !== 'string' || rawReqId.trim().length > 128 || /[\u0000-\u001F\u007F]/.test(rawReqId)) {
          await client.query('ROLLBACK'); return [400, { error: 'INVALID_REQUEST_ID' }];
        }
        requestId = rawReqId.trim() || null;
      }
      const hasExplicitFollowing = body.following !== undefined && body.following !== null;
      if (hasExplicitFollowing && typeof body.following !== 'boolean') {
        await client.query('ROLLBACK'); return [400, { error: 'INVALID_DESIRED_STATE' }];
      }
      const wantFollow = hasExplicitFollowing ? body.following : body.unfollow !== true;
      if (!wantFollow) {
        await client.query('DELETE FROM mf_community.follow_edge WHERE follower_id=$1 AND target_id=$2', [actorId, targetId]);
        await client.query('COMMIT');
        return [200, { following: false, targetId, ...(requestId ? { requestId } : {}) }];
      }
      const { rows: [checkRow] } = await client.query(
        'SELECT mf_community.can_follow_account($1::uuid, $2::uuid) AS status',
        [actorId, targetId],
      );
      const status = checkRow?.status ?? 'TARGET_NOT_FOUND';
      if (status === 'INVALID_TARGET') {
        await client.query('ROLLBACK'); return [400, { error: 'INVALID_TARGET' }];
      }
      if (status === 'TARGET_NOT_FOUND') {
        await client.query('ROLLBACK'); return [404, { error: 'TARGET_NOT_FOUND' }];
      }
      if (status === 'BLOCKED_USER') {
        await client.query('ROLLBACK'); return [403, { error: 'BLOCKED_USER' }];
      }
      const { rowCount } = await client.query(
        'INSERT INTO mf_community.follow_edge(follower_id, target_id) VALUES ($1,$2) ON CONFLICT DO NOTHING',
        [actorId, targetId],
      );
      await client.query('COMMIT');
      return [rowCount > 0 ? 201 : 200, { following: true, targetId, ...(requestId ? { requestId } : {}) }];
    }

    if (route === 'comments' && method === 'POST') {
      const postId = String(body.postId ?? '');
      const text = String(body.body ?? '').trim();
      if (!UUID_RE.test(postId) || text.length < 2) { await client.query('ROLLBACK'); return [400, { error: 'INVALID_COMMENT' }]; }
      const { rows } = await client.query(
        'INSERT INTO mf_community.post_comment(post_id, author_id, body) VALUES ($1,$2,$3) RETURNING *',
        [postId, actorId, text],
      );
      await client.query('COMMIT');
      return [201, rows[0]];
    }

    if (route === 'comments/accept' && method === 'POST') {
      const commentId = String(body.commentId ?? '');
      if (!UUID_RE.test(commentId)) { await client.query('ROLLBACK'); return [400, { error: 'INVALID_ID' }]; }
      const { rows } = await client.query(
        `UPDATE mf_community.post_comment c SET is_accepted_answer=true, updated_at=clock_timestamp()
         FROM mf_community.feed_post p WHERE c.id=$1 AND c.post_id=p.id AND p.author_id=$2 RETURNING c.*`,
        [commentId, actorId],
      );
      if (!rows.length) { await client.query('ROLLBACK'); return [403, { error: 'FORBIDDEN' }]; }
      await client.query('COMMIT');
      return [200, rows[0]];
    }

    if (route === 'dm/request' && method === 'POST') {
      const recipientId = String(body.recipientId ?? '');
      if (!UUID_RE.test(recipientId) || recipientId === actorId) { await client.query('ROLLBACK'); return [400, { error: 'INVALID_RECIPIENT' }]; }
      const { rows } = await client.query(
        'INSERT INTO mf_community.dm_thread(initiator_id, recipient_id, status) VALUES ($1,$2,\'REQUESTED\') RETURNING *',
        [actorId, recipientId],
      );
      await client.query('COMMIT');
      return [201, rows[0]];
    }

    if (route === 'dm/respond' && method === 'POST') {
      const threadId = String(body.threadId ?? '');
      const status = String(body.status ?? '').toUpperCase();
      if (!UUID_RE.test(threadId) || !['ACCEPTED', 'DECLINED'].includes(status)) { await client.query('ROLLBACK'); return [400, { error: 'INVALID_DECISION' }]; }
      const { rows } = await client.query(
        'UPDATE mf_community.dm_thread SET status=$2, allow_attachments=$3 WHERE id=$1 AND recipient_id=$4 RETURNING *',
        [threadId, status, body.allowAttachments === true, actorId],
      );
      if (!rows.length) { await client.query('ROLLBACK'); return [404, { error: 'NOT_FOUND' }]; }
      await client.query('COMMIT');
      return [200, rows[0]];
    }

    if (route === 'dm/send' && method === 'POST') {
      const threadId = String(body.threadId ?? '');
      const text = String(body.body ?? '').trim();
      if (!UUID_RE.test(threadId) || !text) { await client.query('ROLLBACK'); return [400, { error: 'INVALID_MESSAGE' }]; }
      const { rows } = await client.query(
        'INSERT INTO mf_community.dm_message(thread_id, sender_id, body) VALUES ($1,$2,$3) RETURNING *',
        [threadId, actorId, text],
      );
      await client.query('COMMIT');
      return [201, rows[0]];
    }

    if (route === 'polls' && method === 'POST') {
      const v = validatePoll(body);
      const { rows } = await client.query(
        'INSERT INTO mf_community.creative_poll(creator_id, question, options) VALUES ($1,$2,$3) RETURNING *',
        [actorId, v.question, v.options],
      );
      await client.query('COMMIT');
      return [201, rows[0]];
    }

    if (route === 'polls/vote' && method === 'POST') {
      const pollId = String(body.pollId ?? '');
      const idx = Number(body.optionIndex);
      if (!UUID_RE.test(pollId) || !Number.isInteger(idx) || idx < 0) { await client.query('ROLLBACK'); return [400, { error: 'INVALID_VOTE' }]; }
      await client.query(
        'INSERT INTO mf_community.poll_vote(poll_id, voter_id, option_index) VALUES ($1,$2,$3) ON CONFLICT (poll_id, voter_id) DO UPDATE SET option_index=EXCLUDED.option_index',
        [pollId, actorId, idx],
      );
      await client.query('COMMIT');
      return [200, { voted: true, optionIndex: idx }];
    }

    if (route === 'newsletter' && method === 'POST') {
      const freq = body.frequency === 'MONTHLY' ? 'MONTHLY' : 'WEEKLY';
      const { rows } = await client.query(
        `INSERT INTO mf_community.newsletter_pref(account_id, opted_in, frequency) VALUES ($1,$2,$3)
         ON CONFLICT (account_id) DO UPDATE SET opted_in=EXCLUDED.opted_in, frequency=EXCLUDED.frequency, updated_at=clock_timestamp() RETURNING *`,
        [actorId, body.optedIn === true, freq],
      );
      await client.query('COMMIT');
      return [200, rows[0]];
    }

    await client.query('ROLLBACK');
    return [404, { error: 'NOT_FOUND' }];
  } catch (err) {
    if (client) {
      try { await client.query('ROLLBACK'); } catch { discard = true; }
    }
    return mapPgError(err);
  } finally {
    client?.release(discard);
  }
}
