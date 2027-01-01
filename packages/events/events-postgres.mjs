import { createHash } from 'node:crypto';
import {
  buildEventSessionTree,
  buildEventWithSessionsIcs,
  computeEventLiveState,
  validateEventInput,
  validateEventSessionInput,
  validatePodcastShowInput,
} from './events.mjs';
import {
  deduplicatePodcastEpisodes,
  fetchSafePodcastFeed,
  isSsrfErrorCode,
  parsePodcastFeedXml,
  PodcastValidationError,
} from './podcasts-rss.mjs';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const digest = value => createHash('sha256').update(value).digest();

export const M9_EVENTS_ROUTES = new Set([
  'openapi.json',
  'list',
  'catalog-gates',
  'catalog-ingest-runs',
  'detail',
  'ics',
  'create',
  'rsvp',
  'alerts',
  'takedown',
  'sessions/upsert',
  'sessions/delete',
  'podcasts',
  'podcasts/detail',
  'podcasts/upsert',
  'podcasts/ingest',
]);

const OPTIONAL_AUTH_ROUTES = new Set([
  'list',
  'catalog-gates',
  'catalog-ingest-runs',
  'detail',
  'ics',
  'podcasts',
  'podcasts/detail',
]);

function normalizeSearchParams(params) {
  if (params instanceof URLSearchParams) return params;
  if (params && typeof params === 'object') {
    const sp = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) {
      if (v !== undefined && v !== null) sp.set(k, String(v));
    }
    return sp;
  }
  return new URLSearchParams();
}

function formatEventRow(row, { includePrivateJoinInfo = false } = {}) {
  return {
    id: row.id,
    organizerId: row.organizer_id,
    title: row.title,
    description: row.description ?? '',
    startsAt: row.starts_at,
    endsAt: row.ends_at,
    capacity: row.capacity,
    isOnline: Boolean(row.is_online),
    publicArea: row.public_area ?? '',
    venuePrivate: includePrivateJoinInfo ? (row.venue_private_until_rsvp ?? '') : null,
    meetingUrl: includePrivateJoinInfo ? (row.meeting_url ?? null) : null,
    ticketPriceEnabled: Boolean(row.ticket_price_enabled),
    status: row.status,
    liveState: computeEventLiveState(row),
    createdAt: row.created_at,
  };
}

function formatSessionRow(row, { includeStreamUrl = false, eventStatus = 'PUBLISHED' } = {}) {
  return {
    id: row.id,
    eventId: row.event_id,
    parentSessionId: row.parent_session_id ?? null,
    title: row.title,
    description: row.description ?? '',
    trackName: row.track_name ?? '',
    speakerNames: Array.isArray(row.speaker_names) ? row.speaker_names : [],
    speakerHandles: Array.isArray(row.speaker_handles) ? row.speaker_handles : [],
    streamUrl: includeStreamUrl ? (row.stream_url ?? null) : null,
    roomOrArea: row.room_or_area ?? '',
    sortOrder: Number(row.sort_order ?? 0),
    startsAt: row.starts_at,
    endsAt: row.ends_at,
    ticketPriceEnabled: Boolean(row.ticket_price_enabled),
    liveState: computeEventLiveState({ startsAt: row.starts_at, endsAt: row.ends_at, status: eventStatus }),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function formatPodcastShowRow(row) {
  return {
    id: row.id,
    ownerId: row.owner_id,
    slug: row.slug,
    title: row.title,
    feedUrl: row.feed_url,
    description: row.description ?? '',
    authorName: row.author_name ?? '',
    imageUrl: row.image_url ?? null,
    websiteUrl: row.website_url ?? null,
    language: row.language ?? 'en',
    monetizationEnabled: Boolean(row.monetization_enabled),
    published: Boolean(row.published),
    lastIngestedAt: row.last_ingested_at ?? null,
    lastIngestStatus: row.last_ingest_status ?? 'IDLE',
    lastIngestError: row.last_ingest_error ?? null,
    ingestRequestedAt: row.ingest_requested_at ?? null,
    episodeCount: row.episode_count !== undefined ? Number(row.episode_count) : undefined,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function formatPodcastEpisodeRow(row) {
  return {
    id: row.id,
    showId: row.show_id,
    guid: row.guid,
    title: row.title,
    description: row.description ?? '',
    audioUrl: row.audio_url,
    websiteUrl: row.website_url ?? null,
    mimeType: row.mime_type ?? 'audio/mpeg',
    byteSize: row.byte_size !== null && row.byte_size !== undefined ? Number(row.byte_size) : null,
    durationSeconds: row.duration_seconds !== null && row.duration_seconds !== undefined ? Number(row.duration_seconds) : null,
    episodeNumber: row.episode_number !== null && row.episode_number !== undefined ? Number(row.episode_number) : null,
    publishedAt: row.published_at,
    createdAt: row.created_at,
  };
}

function mapPgError(err) {
  if (err instanceof PodcastValidationError) {
    return [err.status, { error: err.code, ...(err.extra || {}) }];
  }
  const msg = String(err?.message || '').split('\n')[0].trim();
  const code = err?.code || '';
  if (msg.includes('UNAUTHORIZED')) return [401, { error: 'UNAUTHORIZED' }];
  if (msg.includes('SESSION_HIERARCHY_CYCLE') || code === '23P01') {
    return [409, { error: 'SESSION_HIERARCHY_CYCLE' }];
  }
  if (msg.includes('ADR_012_DISABLED')) return [403, { error: 'ADR_012_DISABLED' }];
  if (msg.includes('PAID_TICKETING_DISABLED_ADR012') || msg.includes('PAID_TICKETING')) {
    return [403, { error: 'PAID_TICKETING_DISABLED_ADR012' }];
  }
  if (code === '42501' || msg.includes('FORBIDDEN')) {
    const safe = /^[A-Z0-9_]{3,64}$/.test(msg) ? msg : 'FORBIDDEN';
    return [403, { error: safe }];
  }
  if (msg === 'NOT_FOUND' || msg.endsWith('_NOT_FOUND')) {
    return [404, { error: msg }];
  }
  if (code === '23505') return [409, { error: 'CONFLICT' }];
  if (
    code === '22023' ||
    code === '23514' ||
    code === '22P02' ||
    msg.startsWith('INVALID_') ||
    msg.startsWith('UNAPPROVED_') ||
    msg.startsWith('PARENT_SESSION_') ||
    msg.startsWith('RSS_') ||
    msg.startsWith('SSRF_') ||
    msg === 'PRIVATE_HOST_BLOCKED' ||
    msg === 'HTTPS_REQUIRED' ||
    msg === 'CREDENTIALS_FORBIDDEN'
  ) {
    const safe = /^[A-Z0-9_]{3,64}$/.test(msg) ? msg : 'INVALID_REQUEST';
    return [400, { error: safe }];
  }
  return [500, { error: 'EVENTS_ERROR' }];
}

async function resolveActor(client, token, { required }) {
  if (!token) {
    if (required) {
      throw new Error('UNAUTHORIZED');
    }
    return { actorId: null, bearerHash: null };
  }
  if (!/^[A-Za-z0-9_-]+$/.test(token)) {
    throw new Error('UNAUTHORIZED');
  }
  const bearerHash = digest(token);
  await client.query("SELECT set_config('manfund.bearer_hash', $1, true)", [bearerHash.toString('hex')]);
  const actorId = (await client.query('SELECT mf_engagements.require_active_actor($1) AS account_id', [bearerHash])).rows[0].account_id;
  await client.query("SELECT set_config('manfund.account_id', $1, true)", [actorId]);
  return { actorId, bearerHash };
}

export async function postgresEvents(
  pool,
  {
    route,
    method,
    body = {},
    token,
    params = new URLSearchParams(),
    testLoopbackTransport = null,
    dnsLookup = undefined,
    allowLoopbackHttp = undefined,
  },
) {
  if (!pool) return [503, { error: 'EVENTS_UNAVAILABLE' }];
  const sp = normalizeSearchParams(params);
  const rssOpts = {
    ...(testLoopbackTransport ? { testLoopbackTransport } : {}),
    ...(dnsLookup ? { dnsLookup } : {}),
    ...(allowLoopbackHttp !== undefined ? { allowLoopbackHttp } : {}),
  };

  let client;
  let discard = false;
  try {
    client = await pool.connect();
    await client.query('BEGIN');
    await client.query('SET LOCAL search_path = pg_catalog, mf_events, mf_engagements, mf_identity');
    await client.query("SET LOCAL statement_timeout = '3s'");

    const isOptionalAuth = OPTIONAL_AUTH_ROUTES.has(route) && method === 'GET';
    const { actorId, bearerHash } = await resolveActor(client, token, { required: !isOptionalAuth });

    if (route === 'list' && method === 'GET') {
      const { rows } = await client.query('SELECT * FROM mf_events.public_events ORDER BY starts_at ASC LIMIT 100');
      await client.query('COMMIT');
      return [200, {
        events: rows.map(r => ({
          ...r,
          liveState: computeEventLiveState(r),
        })),
      }];
    }

    if (route === 'catalog-gates' && method === 'GET') {
      const { rows } = await client.query('SELECT * FROM mf_events.licensed_source_gate ORDER BY source_key');
      await client.query('COMMIT');
      return [200, { gates: rows }];
    }

    if (route === 'catalog-ingest-runs' && method === 'GET') {
      const gatesRes = await client.query('SELECT * FROM mf_events.licensed_source_gate ORDER BY source_key');
      const runsRes = await client.query(
        `SELECT id, source_key AS "sourceKey", status, rate_budget_remaining AS "rateBudgetRemaining", note, ran_at AS "ranAt"
         FROM mf_events.catalog_ingest_run
         ORDER BY ran_at DESC, id ASC
         LIMIT 50`,
      );
      await client.query('COMMIT');
      return [200, { gates: gatesRes.rows, runs: runsRes.rows }];
    }

    if (route === 'detail' && method === 'GET') {
      const eventId = String(sp.get('eventId') ?? sp.get('id') ?? '').trim();
      if (!UUID_RE.test(eventId)) {
        await client.query('ROLLBACK');
        return [400, { error: 'INVALID_ID' }];
      }
      const ev = (await client.query('SELECT * FROM mf_events.community_event WHERE id = $1', [eventId])).rows[0];
      if (!ev) {
        await client.query('ROLLBACK');
        return [404, { error: 'NOT_FOUND' }];
      }

      let rsvpStatus = null;
      if (actorId) {
        const rsvpRow = (await client.query(
          'SELECT status FROM mf_events.event_rsvp WHERE event_id = $1 AND account_id = $2',
          [eventId, actorId],
        )).rows[0];
        rsvpStatus = rsvpRow?.status ?? null;
      }

      const isOrganizer = Boolean(actorId && actorId === ev.organizer_id);
      const includePrivateJoinInfo = isOrganizer || rsvpStatus === 'CONFIRMED';

      const sessRows = (await client.query(
        `SELECT * FROM mf_events.event_session
         WHERE event_id = $1
         ORDER BY sort_order ASC, starts_at ASC, id ASC`,
        [eventId],
      )).rows;

      const sessions = sessRows.map(r => formatSessionRow(r, {
        includeStreamUrl: includePrivateJoinInfo,
        eventStatus: ev.status,
      }));
      const sessionTree = buildEventSessionTree(sessions);

      await client.query('COMMIT');
      return [200, {
        event: formatEventRow(ev, { includePrivateJoinInfo }),
        sessions,
        sessionTree,
        rsvpStatus,
        isOrganizer,
      }];
    }

    if (route === 'ics' && method === 'GET') {
      const eventId = String(sp.get('eventId') ?? '').trim();
      const sessionId = String(sp.get('sessionId') ?? '').trim();
      if (!UUID_RE.test(eventId) || (sessionId && !UUID_RE.test(sessionId))) {
        await client.query('ROLLBACK');
        return [400, { error: 'INVALID_ID' }];
      }

      const ev = (await client.query('SELECT * FROM mf_events.community_event WHERE id = $1', [eventId])).rows[0];
      if (!ev) {
        await client.query('ROLLBACK');
        return [404, { error: 'NOT_FOUND' }];
      }

      let rsvpStatus = null;
      if (actorId) {
        const rsvpRow = (await client.query(
          'SELECT status FROM mf_events.event_rsvp WHERE event_id = $1 AND account_id = $2',
          [eventId, actorId],
        )).rows[0];
        rsvpStatus = rsvpRow?.status ?? null;
      }
      const includePrivateJoinInfo = Boolean(actorId && (actorId === ev.organizer_id || rsvpStatus === 'CONFIRMED'));

      const sessQuery = sessionId
        ? 'SELECT * FROM mf_events.event_session WHERE event_id = $1 AND id = $2'
        : 'SELECT * FROM mf_events.event_session WHERE event_id = $1 ORDER BY sort_order ASC, starts_at ASC, id ASC';
      const sessParams = sessionId ? [eventId, sessionId] : [eventId];
      const sessRows = (await client.query(sessQuery, sessParams)).rows;
      if (sessionId && sessRows.length === 0) {
        await client.query('ROLLBACK');
        return [404, { error: 'SESSION_NOT_FOUND' }];
      }

      await client.query('COMMIT');
      return [200, {
        ics: buildEventWithSessionsIcs({
          event: ev,
          sessions: sessRows,
          includePrivateJoinInfo,
        }),
      }];
    }

    if (route === 'podcasts' && method === 'GET') {
      const { rows } = await client.query(
        `SELECT ps.*,
                (SELECT count(*)::int FROM mf_events.podcast_episode pe WHERE pe.show_id = ps.id) AS episode_count
         FROM mf_events.podcast_show ps
         ORDER BY ps.created_at DESC, ps.id ASC
         LIMIT 100`,
      );
      await client.query('COMMIT');
      return [200, { shows: rows.map(formatPodcastShowRow) }];
    }

    if (route === 'podcasts/detail' && method === 'GET') {
      const showId = String(sp.get('showId') ?? sp.get('id') ?? '').trim();
      const slug = String(sp.get('slug') ?? '').trim().toLowerCase();
      if (!showId && !slug) {
        await client.query('ROLLBACK');
        return [400, { error: 'INVALID_PODCAST_QUERY' }];
      }
      if (showId && !UUID_RE.test(showId)) {
        await client.query('ROLLBACK');
        return [400, { error: 'INVALID_ID' }];
      }
      const showRow = (await client.query(
        showId
          ? `SELECT ps.*, (SELECT count(*)::int FROM mf_events.podcast_episode pe WHERE pe.show_id = ps.id) AS episode_count
             FROM mf_events.podcast_show ps WHERE ps.id = $1`
          : `SELECT ps.*, (SELECT count(*)::int FROM mf_events.podcast_episode pe WHERE pe.show_id = ps.id) AS episode_count
             FROM mf_events.podcast_show ps WHERE ps.slug = $1`,
        [showId || slug],
      )).rows[0];
      if (!showRow) {
        await client.query('ROLLBACK');
        return [404, { error: 'NOT_FOUND' }];
      }
      const epRows = (await client.query(
        `SELECT * FROM mf_events.podcast_episode
         WHERE show_id = $1
         ORDER BY episode_number DESC NULLS LAST, published_at DESC, created_at DESC, id ASC
         LIMIT 200`,
        [showRow.id],
      )).rows;
      await client.query('COMMIT');
      return [200, {
        show: formatPodcastShowRow(showRow),
        episodes: epRows.map(formatPodcastEpisodeRow),
      }];
    }

    if (route === 'create' && method === 'POST') {
      const v = validateEventInput(body);
      const rawStatus = String(body.status ?? 'PUBLISHED').trim().toUpperCase();
      const evStatus = rawStatus === 'DRAFT' || rawStatus === 'PUBLISHED' ? rawStatus : 'PUBLISHED';
      const { rows } = await client.query(
        `INSERT INTO mf_events.community_event(organizer_id, title, description, starts_at, ends_at, capacity, is_online, public_area, venue_private_until_rsvp, meeting_url, status)
         VALUES ($1,$2,$3,$4::timestamptz,$5::timestamptz,$6,$7,$8,$9,$10,$11) RETURNING *`,
        [actorId, v.title, String(body.description ?? '').trim(), v.startsIso, v.endsIso, v.capacity,
          body.isOnline !== false, String(body.publicArea ?? '').trim(), String(body.venuePrivate ?? '').trim(), v.meetingUrl, evStatus],
      );
      await client.query('COMMIT');
      return [201, { ...rows[0], liveState: computeEventLiveState(rows[0]) }];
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

    if (route === 'sessions/upsert' && method === 'POST') {
      const eventId = String(body.eventId ?? body.event_id ?? '').trim();
      if (!UUID_RE.test(eventId)) {
        await client.query('ROLLBACK');
        return [400, { error: 'INVALID_ID' }];
      }
      const ev = (await client.query('SELECT id, organizer_id, status FROM mf_events.community_event WHERE id = $1', [eventId])).rows[0];
      if (!ev) {
        await client.query('ROLLBACK');
        return [404, { error: 'EVENT_NOT_FOUND' }];
      }
      if (ev.organizer_id !== actorId) {
        await client.query('ROLLBACK');
        return [403, { error: 'FORBIDDEN' }];
      }

      const v = validateEventSessionInput(body);
      if (v.id) {
        const existing = (await client.query('SELECT id, event_id FROM mf_events.event_session WHERE id = $1', [v.id])).rows[0];
        if (!existing) {
          await client.query('ROLLBACK');
          return [404, { error: 'SESSION_NOT_FOUND' }];
        }
        if (existing.event_id !== eventId) {
          await client.query('ROLLBACK');
          return [403, { error: 'FORBIDDEN' }];
        }
        const { rows } = await client.query(
          `UPDATE mf_events.event_session
           SET parent_session_id = $3,
               title = $4,
               description = $5,
               track_name = $6,
               speaker_names = $7::text[],
               speaker_handles = $8::text[],
               stream_url = $9,
               room_or_area = $10,
               sort_order = $11,
               starts_at = $12::timestamptz,
               ends_at = $13::timestamptz
           WHERE id = $1 AND event_id = $2
           RETURNING *`,
          [
            v.id, eventId, v.parentSessionId, v.title, v.description,
            v.trackName, v.speakerNames, v.speakerHandles, v.streamUrl,
            v.roomOrArea, v.sortOrder, v.startsIso, v.endsIso,
          ],
        );
        await client.query('COMMIT');
        return [200, { session: formatSessionRow(rows[0], { includeStreamUrl: true, eventStatus: ev.status }) }];
      }

      const { rows } = await client.query(
        `INSERT INTO mf_events.event_session (
           event_id, parent_session_id, title, description, track_name,
           speaker_names, speaker_handles, stream_url, room_or_area, sort_order,
           starts_at, ends_at
         ) VALUES ($1,$2,$3,$4,$5,$6::text[],$7::text[],$8,$9,$10,$11::timestamptz,$12::timestamptz)
         RETURNING *`,
        [
          eventId, v.parentSessionId, v.title, v.description, v.trackName,
          v.speakerNames, v.speakerHandles, v.streamUrl, v.roomOrArea, v.sortOrder,
          v.startsIso, v.endsIso,
        ],
      );
      await client.query('COMMIT');
      return [201, { session: formatSessionRow(rows[0], { includeStreamUrl: true, eventStatus: ev.status }) }];
    }

    if (route === 'sessions/delete' && method === 'POST') {
      const eventId = String(body.eventId ?? body.event_id ?? '').trim();
      const sessionId = String(body.sessionId ?? body.id ?? body.session_id ?? '').trim();
      if (!UUID_RE.test(eventId) || !UUID_RE.test(sessionId)) {
        await client.query('ROLLBACK');
        return [400, { error: 'INVALID_ID' }];
      }
      const ev = (await client.query('SELECT id, organizer_id FROM mf_events.community_event WHERE id = $1', [eventId])).rows[0];
      if (!ev) {
        await client.query('ROLLBACK');
        return [404, { error: 'EVENT_NOT_FOUND' }];
      }
      if (ev.organizer_id !== actorId) {
        await client.query('ROLLBACK');
        return [403, { error: 'FORBIDDEN' }];
      }
      const del = (await client.query(
        'DELETE FROM mf_events.event_session WHERE id = $1 AND event_id = $2 RETURNING id',
        [sessionId, eventId],
      )).rows[0];
      if (!del) {
        await client.query('ROLLBACK');
        return [404, { error: 'SESSION_NOT_FOUND' }];
      }
      await client.query('COMMIT');
      return [200, { ok: true, deletedId: del.id, eventId }];
    }

    if (route === 'podcasts/upsert' && method === 'POST') {
      const rawId = body.id ?? body.showId ?? body.show_id;
      let showId = null;
      if (rawId !== undefined && rawId !== null && String(rawId).trim() !== '') {
        showId = String(rawId).trim();
        if (!UUID_RE.test(showId)) {
          await client.query('ROLLBACK');
          return [400, { error: 'INVALID_ID' }];
        }
      }

      const v = validatePodcastShowInput(body, rssOpts);
      if (showId) {
        const existing = (await client.query('SELECT id, owner_id FROM mf_events.podcast_show WHERE id = $1', [showId])).rows[0];
        if (!existing) {
          await client.query('ROLLBACK');
          return [404, { error: 'NOT_FOUND' }];
        }
        if (existing.owner_id !== actorId) {
          await client.query('ROLLBACK');
          return [403, { error: 'FORBIDDEN' }];
        }
        const { rows } = await client.query(
          `UPDATE mf_events.podcast_show
           SET slug = $2,
               title = $3,
               feed_url = $4,
               description = $5,
               author_name = $6,
               image_url = $7,
               website_url = $8,
               language = $9,
               published = $10,
               updated_at = pg_catalog.clock_timestamp()
           WHERE id = $1
           RETURNING *`,
          [showId, v.slug, v.title, v.feedUrl, v.description, v.authorName, v.imageUrl, v.websiteUrl, v.language, v.published],
        );
        await client.query('COMMIT');
        return [200, { show: formatPodcastShowRow(rows[0]) }];
      }

      const { rows } = await client.query(
        `INSERT INTO mf_events.podcast_show (
           owner_id, slug, title, feed_url, description, author_name,
           image_url, website_url, language, published
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
         RETURNING *`,
        [actorId, v.slug, v.title, v.feedUrl, v.description, v.authorName, v.imageUrl, v.websiteUrl, v.language, v.published],
      );
      await client.query('COMMIT');
      return [201, { show: formatPodcastShowRow(rows[0]) }];
    }

    if (route === 'podcasts/ingest' && method === 'POST') {
      const showId = String(body.showId ?? body.id ?? body.show_id ?? '').trim();
      const slug = String(body.slug ?? '').trim().toLowerCase();
      if (!showId && !slug) {
        await client.query('ROLLBACK');
        return [400, { error: 'INVALID_PODCAST_QUERY' }];
      }
      if (showId && !UUID_RE.test(showId)) {
        await client.query('ROLLBACK');
        return [400, { error: 'INVALID_ID' }];
      }

      const show = (await client.query(
        showId
          ? 'SELECT * FROM mf_events.podcast_show WHERE id = $1'
          : 'SELECT * FROM mf_events.podcast_show WHERE slug = $1',
        [showId || slug],
      )).rows[0];

      if (!show) {
        await client.query('ROLLBACK');
        return [404, { error: 'NOT_FOUND' }];
      }
      if (show.owner_id !== actorId) {
        await client.query('ROLLBACK');
        return [403, { error: 'FORBIDDEN' }];
      }

      if (body.sync !== true) {
        const { rows } = await client.query(
          `UPDATE mf_events.podcast_show
           SET last_ingest_status = 'QUEUED',
               last_ingest_error = NULL,
               ingest_requested_at = pg_catalog.clock_timestamp(),
               updated_at = pg_catalog.clock_timestamp()
           WHERE id = $1
           RETURNING *`,
          [show.id],
        );
        await client.query('COMMIT');
        return [200, {
          ok: true,
          queued: true,
          showId: show.id,
          status: 'QUEUED',
          show: formatPodcastShowRow(rows[0]),
        }];
      }

      // Release Tx 1 before executing bounded HTTP RSS fetch so no DB lock is held during network I/O.
      await client.query(
        `UPDATE mf_events.podcast_show
         SET last_ingest_status = 'RUNNING',
             last_ingest_error = NULL,
             ingest_requested_at = pg_catalog.clock_timestamp(),
             updated_at = pg_catalog.clock_timestamp()
         WHERE id = $1`,
        [show.id],
      );
      await client.query('COMMIT');

      let ingestStatus = 'FAILED';
      let ingestError = null;
      let parsedFeed = null;
      try {
        const fetched = await fetchSafePodcastFeed(show.feed_url, rssOpts);
        if (!fetched.ok) {
          ingestStatus = fetched.blockedSsrf || isSsrfErrorCode(fetched.reason) ? 'BLOCKED_SSRF' : 'FAILED';
          ingestError = String(fetched.reason || 'RSS_FETCH_FAILED').slice(0, 400);
        } else {
          parsedFeed = parsePodcastFeedXml(fetched.body, rssOpts);
          ingestStatus = 'SUCCEEDED';
        }
      } catch (err) {
        const code = String(err?.code || err?.message || 'RSS_PARSE_FAILED').slice(0, 400);
        ingestStatus = isSsrfErrorCode(code) ? 'BLOCKED_SSRF' : 'FAILED';
        ingestError = code;
      }

      // Tx 2: persist ingest outcome + deduplicated episodes under caller's RLS session.
      await client.query('BEGIN');
      await client.query('SET LOCAL search_path = pg_catalog, mf_events, mf_engagements, mf_identity');
      await client.query("SET LOCAL statement_timeout = '3s'");
      await client.query("SELECT set_config('manfund.bearer_hash', $1, true)", [bearerHash.toString('hex')]);
      await client.query("SELECT set_config('manfund.account_id', $1, true)", [actorId]);

      let insertedCount = 0;
      let deduplicatedCount = 0;

      if (ingestStatus === 'SUCCEEDED' && parsedFeed) {
        const existingRows = (await client.query(
          'SELECT id, guid, title, audio_url FROM mf_events.podcast_episode WHERE show_id = $1',
          [show.id],
        )).rows;

        const dedupBatch = deduplicatePodcastEpisodes(parsedFeed.episodes, []);
        deduplicatedCount += dedupBatch.deduplicatedCount;

        const existingByKey = existingRows.map(r => ({
          id: r.id,
          guid: String(r.guid || '').trim(),
          audioUrl: String(r.audio_url || '').trim(),
          title: String(r.title || '').trim().toLowerCase(),
        }));

        for (const ep of dedupBatch.episodes) {
          const normTitle = ep.title.trim().toLowerCase();
          const match = existingByKey.find(
            ex => ex.guid === ep.guid || ex.audioUrl === ep.audioUrl || ex.title === normTitle,
          );
          if (match) {
            await client.query(
              `UPDATE mf_events.podcast_episode
               SET description = CASE WHEN pg_catalog.btrim($2) <> '' THEN $2 ELSE description END,
                   website_url = COALESCE($3, website_url),
                   mime_type = $4,
                   duration_seconds = COALESCE($5, duration_seconds),
                   byte_size = COALESCE($6, byte_size),
                   episode_number = COALESCE($7, episode_number)
               WHERE id = $1`,
              [match.id, ep.description, ep.websiteUrl, ep.mimeType, ep.durationSeconds, ep.byteSize, ep.episodeNumber],
            );
            deduplicatedCount += 1;
          } else {
            const ins = (await client.query(
              `INSERT INTO mf_events.podcast_episode (
                 show_id, guid, title, audio_url, duration_seconds, published_at,
                 description, website_url, mime_type, byte_size, episode_number
               ) VALUES ($1,$2,$3,$4,$5,$6::timestamptz,$7,$8,$9,$10,$11)
               RETURNING id`,
              [
                show.id, ep.guid, ep.title, ep.audioUrl, ep.durationSeconds, ep.publishedAt,
                ep.description, ep.websiteUrl, ep.mimeType, ep.byteSize, ep.episodeNumber,
              ],
            )).rows[0];
            existingByKey.push({
              id: ins.id,
              guid: ep.guid,
              audioUrl: ep.audioUrl,
              title: normTitle,
            });
            insertedCount += 1;
          }
        }
      }

      const updatedShow = (await client.query(
        `UPDATE mf_events.podcast_show
         SET last_ingest_status = $2,
             last_ingest_error = $3,
             last_ingested_at = CASE WHEN $2 = 'SUCCEEDED' THEN pg_catalog.clock_timestamp() ELSE last_ingested_at END,
             description = CASE WHEN pg_catalog.btrim(description) = '' AND $4 <> '' THEN $4 ELSE description END,
             author_name = CASE WHEN pg_catalog.btrim(author_name) = '' AND $5 <> '' THEN $5 ELSE author_name END,
             image_url = COALESCE(image_url, $6),
             website_url = COALESCE(website_url, $7),
             updated_at = pg_catalog.clock_timestamp()
         WHERE id = $1
         RETURNING *`,
        [
          show.id,
          ingestStatus,
          ingestStatus === 'SUCCEEDED' ? null : ingestError,
          parsedFeed?.show?.description ?? '',
          parsedFeed?.show?.authorName ?? '',
          parsedFeed?.show?.imageUrl ?? null,
          parsedFeed?.show?.websiteUrl ?? null,
        ],
      )).rows[0];

      const epRows = (await client.query(
        `SELECT * FROM mf_events.podcast_episode
         WHERE show_id = $1
         ORDER BY episode_number DESC NULLS LAST, published_at DESC, created_at DESC, id ASC
         LIMIT 200`,
        [show.id],
      )).rows;

      await client.query('COMMIT');

      if (ingestStatus === 'BLOCKED_SSRF') {
        return [403, {
          error: 'BLOCKED_SSRF',
          blockedSsrf: true,
          status: 'BLOCKED_SSRF',
          reason: ingestError,
          show: formatPodcastShowRow(updatedShow),
        }];
      }
      if (ingestStatus !== 'SUCCEEDED') {
        return [400, {
          error: ingestError || 'RSS_INGEST_FAILED',
          status: 'FAILED',
          reason: ingestError,
          show: formatPodcastShowRow(updatedShow),
        }];
      }

      return [200, {
        ok: true,
        status: 'SUCCEEDED',
        showId: show.id,
        insertedCount,
        deduplicatedCount,
        show: formatPodcastShowRow(updatedShow),
        episodes: epRows.map(formatPodcastEpisodeRow),
      }];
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
