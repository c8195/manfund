import { createHash } from 'node:crypto';
import { buildIcsInvite, validateEventInput } from './events.mjs';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const digest = value => createHash('sha256').update(value).digest();

function mapPgError(err) {
  const msg = String(err?.message || '');
  const code = err?.code || '';
  if (msg.includes('UNAUTHORIZED')) return [401, { error: 'UNAUTHORIZED' }];
  if (code === '42501' || msg.includes('FORBIDDEN') || msg.includes('PAID_TICKETING')) return [403, { error: msg.split('\n')[0].trim() }];
  if (msg.includes('NOT_FOUND')) return [404, { error: 'NOT_FOUND' }];
  if (code === '22023' || msg.includes('INVALID_') || msg.includes('UNAPPROVED_')) return [400, { error: msg.split('\n')[0].trim() }];
  return [500, { error: 'EVENTS_ERROR' }];
}

export async function postgresEvents(pool, { route, method, body = {}, token, params = new URLSearchParams() }) {
  if (!pool) return [503, { error: 'EVENTS_UNAVAILABLE' }];
  let client;
  let discard = false;
  try {
    client = await pool.connect();
    await client.query('BEGIN');
    await client.query('SET LOCAL search_path = pg_catalog, mf_events, mf_engagements, mf_identity');
    await client.query("SET LOCAL statement_timeout = '3s'");

    if (route === 'list' && method === 'GET') {
      const { rows } = await client.query('SELECT * FROM mf_events.public_events ORDER BY starts_at ASC LIMIT 100');
      await client.query('COMMIT');
      return [200, { events: rows }];
    }

    if (route === 'catalog-gates' && method === 'GET') {
      const { rows } = await client.query('SELECT * FROM mf_events.licensed_source_gate ORDER BY source_key');
      await client.query('COMMIT');
      return [200, { gates: rows }];
    }

    if (route === 'ics' && method === 'GET') {
      const eventId = String(params.get('eventId') ?? '');
      if (!UUID_RE.test(eventId)) { await client.query('ROLLBACK'); return [400, { error: 'INVALID_ID' }]; }
      const ev = (await client.query('SELECT id, title, starts_at, ends_at FROM mf_events.public_events WHERE id=$1', [eventId])).rows[0];
      if (!ev) { await client.query('ROLLBACK'); return [404, { error: 'NOT_FOUND' }]; }
      await client.query('COMMIT');
      return [200, { ics: buildIcsInvite({ id: ev.id, title: ev.title, startsAt: ev.starts_at, endsAt: ev.ends_at }) }];
    }

    if (!token || !/^[A-Za-z0-9_-]+$/.test(token)) { await client.query('ROLLBACK'); return [401, { error: 'UNAUTHORIZED' }]; }
    const bearerHash = digest(token);
    await client.query("SELECT set_config('manfund.bearer_hash', $1, true)", [bearerHash.toString('hex')]);
    const actorId = (await client.query('SELECT mf_engagements.require_active_actor($1) AS account_id', [bearerHash])).rows[0].account_id;
    await client.query("SELECT set_config('manfund.account_id', $1, true)", [actorId]);

    if (route === 'create' && method === 'POST') {
      const v = validateEventInput(body);
      const { rows } = await client.query(
        `INSERT INTO mf_events.community_event(organizer_id, title, description, starts_at, ends_at, capacity, is_online, public_area, venue_private_until_rsvp, meeting_url)
         VALUES ($1,$2,$3,$4::timestamptz,$5::timestamptz,$6,$7,$8,$9,$10) RETURNING *`,
        [actorId, v.title, String(body.description ?? '').trim(), v.startsIso, v.endsIso, v.capacity,
          body.isOnline !== false, String(body.publicArea ?? '').trim(), String(body.venuePrivate ?? '').trim(), v.meetingUrl],
      );
      await client.query('COMMIT');
      return [201, rows[0]];
    }

    if (route === 'rsvp' && method === 'POST') {
      const eventId = String(body.eventId ?? '');
      if (!UUID_RE.test(eventId)) { await client.query('ROLLBACK'); return [400, { error: 'INVALID_ID' }]; }
      const { rows } = await client.query('SELECT mf_events.rsvp_event($1,$2) AS data', [bearerHash, eventId]);
      await client.query('COMMIT');
      return [200, rows[0].data];
    }

    if (route === 'alerts' && method === 'POST') {
      const label = String(body.label ?? '').trim();
      const queryText = String(body.queryText ?? '').trim();
      if (label.length < 2 || !queryText) { await client.query('ROLLBACK'); return [400, { error: 'INVALID_ALERT' }]; }
      const { rows } = await client.query(
        'INSERT INTO mf_events.saved_search_alert(account_id, label, query_text, region) VALUES ($1,$2,$3,$4) RETURNING *',
        [actorId, label, queryText, body.region ? String(body.region).trim() : null],
      );
      await client.query('COMMIT');
      return [201, rows[0]];
    }

    if (route === 'takedown' && method === 'POST') {
      const sourceKey = String(body.sourceKey ?? '').toUpperCase();
      const reason = String(body.reason ?? '').trim();
      if (reason.length < 10) { await client.query('ROLLBACK'); return [400, { error: 'INVALID_TAKEDOWN' }]; }
      const { rows } = await client.query(
        'INSERT INTO mf_events.attribution_takedown(source_key, reporter_id, reason) VALUES ($1,$2,$3) RETURNING *',
        [sourceKey, actorId, reason],
      );
      await client.query('COMMIT');
      return [201, rows[0]];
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
