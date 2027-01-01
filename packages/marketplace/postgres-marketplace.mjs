import { createHash } from 'node:crypto';
import { canTransitionListing, INVENTORY_STATES, RESOURCE_TYPES, validateHoldWindow, validateListingInput } from './marketplace.mjs';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const digest = value => createHash('sha256').update(value).digest();

export const ALLOWED_RESOURCE_TYPES = new Set(RESOURCE_TYPES);

export function escapeLike(value) {
  return String(value ?? '').replace(/[\\%_]/g, '\\$&');
}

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

export function parseMarketplaceLimit(rawLimit) {
  if (rawLimit === undefined || rawLimit === null || String(rawLimit).trim() === '') {
    return 30;
  }
  const trimmed = String(rawLimit).trim();
  if (!/^\d+$/.test(trimmed)) {
    throw new Error('INVALID_LIMIT');
  }
  const n = Number(trimmed);
  if (!Number.isSafeInteger(n) || n < 1 || n > 100) {
    throw new Error('INVALID_LIMIT');
  }
  return n;
}

function toIsoTimestamp(val) {
  if (val instanceof Date) return val.toISOString();
  const ms = Date.parse(String(val ?? ''));
  return Number.isFinite(ms) ? new Date(ms).toISOString() : new Date(0).toISOString();
}

export function encodeMarketplaceCursor({ createdAt, id }) {
  if (!id || !UUID_RE.test(String(id))) {
    throw new Error('INVALID_CURSOR');
  }
  const ts = toIsoTimestamp(createdAt);
  return Buffer.from(JSON.stringify({ ts, id: String(id).trim() }), 'utf8').toString('base64url');
}

export function decodeMarketplaceCursor(rawCursor) {
  if (typeof rawCursor !== 'string' || !rawCursor.trim()) {
    throw new Error('INVALID_CURSOR');
  }
  let parsed;
  try {
    parsed = JSON.parse(Buffer.from(rawCursor.trim(), 'base64url').toString('utf8'));
  } catch {
    throw new Error('INVALID_CURSOR');
  }
  if (
    !parsed ||
    typeof parsed !== 'object' ||
    Array.isArray(parsed) ||
    typeof parsed.ts !== 'string' ||
    !Number.isFinite(Date.parse(parsed.ts)) ||
    typeof parsed.id !== 'string' ||
    !UUID_RE.test(parsed.id.trim())
  ) {
    throw new Error('INVALID_CURSOR');
  }
  return {
    ts: new Date(Date.parse(parsed.ts)).toISOString(),
    id: parsed.id.trim(),
  };
}

export function buildMarketplaceSearchWhere(paramsInput) {
  const params = normalizeSearchParams(paramsInput);
  const region = String(params.get('region') || '').trim();
  const type = String(params.get('type') || '').trim().toUpperCase();
  const limit = parseMarketplaceLimit(params.get('limit'));
  const rawCursor = params.get('cursor');
  const cursor = rawCursor !== null && rawCursor !== '' ? decodeMarketplaceCursor(rawCursor) : null;

  if (type && !ALLOWED_RESOURCE_TYPES.has(type)) {
    throw new Error('INVALID_RESOURCE_TYPE');
  }

  const conds = [];
  const args = [];
  if (region) {
    args.push(`%${escapeLike(region)}%`);
    conds.push(`region ILIKE $${args.length} ESCAPE '\\'`);
  }
  if (type) {
    args.push(type);
    conds.push(`resource_type = $${args.length}`);
  }
  if (cursor) {
    args.push(cursor.ts, cursor.id);
    const tsIdx = args.length - 1;
    const idIdx = args.length;
    conds.push(`(created_at, id) < ($${tsIdx}::timestamptz, $${idIdx}::uuid)`);
  }

  return {
    whereSql: conds.length ? `WHERE ${conds.join(' AND ')}` : '',
    args,
    limit,
  };
}

function mapPgError(err) {
  const msg = String(err?.message || '');
  const code = err?.code || '';
  if (msg.includes('UNAUTHORIZED')) return [401, { error: 'UNAUTHORIZED' }];
  if (msg.includes('HOLD_WINDOW_CONFLICT') || code === '23P01') return [409, { error: 'HOLD_WINDOW_CONFLICT' }];
  if (msg.includes('FORBIDDEN') || code === '42501') return [403, { error: 'FORBIDDEN' }];
  if (msg.includes('NOT_FOUND')) return [404, { error: 'NOT_FOUND' }];
  if (code === '23505') return [409, { error: 'CONFLICT' }];
  if (code === '22023' || msg.includes('INVALID_') || msg.includes('UNRELATED_')) return [400, { error: msg.split('\n')[0].trim() }];
  return [500, { error: 'MARKETPLACE_ERROR' }];
}

export async function postgresMarketplace(pool, { route, method, body = {}, token, params = new URLSearchParams() }) {
  if (!pool) return [503, { error: 'MARKETPLACE_UNAVAILABLE' }];
  const searchParams = normalizeSearchParams(params);
  let client;
  let discard = false;
  try {
    client = await pool.connect();
    await client.query('BEGIN');
    await client.query('SET LOCAL search_path = pg_catalog, mf_marketplace, mf_orgs, mf_engagements, mf_identity');
    await client.query("SET LOCAL statement_timeout = '3s'");

    // Public privacy-safe search (MF-104 / MF-113: no mandatory price, no exact street address)
    if (route === 'search' && method === 'GET') {
      const { whereSql, args, limit } = buildMarketplaceSearchWhere(searchParams);
      const pageArgs = [...args, limit + 1];
      const { rows } = await client.query(
        `SELECT * FROM mf_marketplace.public_listings ${whereSql} ORDER BY created_at DESC, id DESC LIMIT $${pageArgs.length}`,
        pageArgs,
      );
      const hasMore = rows.length > limit;
      const page = rows.slice(0, limit);
      const last = page[page.length - 1];
      const nextCursor = hasMore && last
        ? encodeMarketplaceCursor({ createdAt: last.created_at, id: last.id })
        : null;
      await client.query('COMMIT');
      return [200, { listings: page, nextCursor }];
    }

    if (!token || !/^[A-Za-z0-9_-]+$/.test(token)) { await client.query('ROLLBACK'); return [401, { error: 'UNAUTHORIZED' }]; }
    const bearerHash = digest(token);
    await client.query("SELECT set_config('manfund.bearer_hash', $1, true)", [bearerHash.toString('hex')]);
    const actorId = (await client.query('SELECT mf_engagements.require_active_actor($1) AS account_id', [bearerHash])).rows[0].account_id;
    await client.query("SELECT set_config('manfund.account_id', $1, true)", [actorId]);

    if (route === 'listings' && method === 'GET') {
      const limit = parseMarketplaceLimit(searchParams.get('limit'));
      const rawCursor = searchParams.get('cursor');
      const cursor = rawCursor !== null && rawCursor !== '' ? decodeMarketplaceCursor(rawCursor) : null;
      const args = [];
      let whereSql = '';
      if (cursor) {
        args.push(cursor.ts, cursor.id);
        whereSql = 'WHERE (created_at, id) < ($1::timestamptz, $2::uuid)';
      }
      args.push(limit + 1);
      const { rows } = await client.query(
        `SELECT * FROM mf_marketplace.resource_listing ${whereSql} ORDER BY created_at DESC, id DESC LIMIT $${args.length}`,
        args,
      );
      const hasMore = rows.length > limit;
      const page = rows.slice(0, limit);
      const last = page[page.length - 1];
      const nextCursor = hasMore && last
        ? encodeMarketplaceCursor({ createdAt: last.created_at, id: last.id })
        : null;
      await client.query('COMMIT');
      return [200, { listings: page, nextCursor }];
    }

    if (route === 'listings' && method === 'POST') {
      const valid = validateListingInput(body);
      const orgId = body.orgId && UUID_RE.test(String(body.orgId)) ? String(body.orgId) : null;
      const { rows } = await client.query(
        `INSERT INTO mf_marketplace.resource_listing(owner_id, org_id, resource_type, title, description, region, privacy_safe_area, portfolio_notes)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,
        [actorId, orgId, valid.resourceType, valid.title, valid.description, valid.region, String(body.privacySafeArea ?? '').trim(), String(body.portfolioNotes ?? '').trim()],
      );
      await client.query('COMMIT');
      return [201, rows[0]];
    }

    if (route === 'listings/transition' && method === 'POST') {
      const id = String(body.listingId ?? '');
      const nextStatus = String(body.nextStatus ?? '').toUpperCase();
      if (!UUID_RE.test(id)) { await client.query('ROLLBACK'); return [400, { error: 'INVALID_ID' }]; }
      const cur = (await client.query('SELECT * FROM mf_marketplace.resource_listing WHERE id=$1 AND owner_id=$2 FOR UPDATE', [id, actorId])).rows[0];
      if (!cur) { await client.query('ROLLBACK'); return [404, { error: 'NOT_FOUND' }]; }
      if (!canTransitionListing(cur.status, nextStatus)) { await client.query('ROLLBACK'); return [409, { error: 'INVALID_TRANSITION' }]; }
      const inv = body.inventoryState && INVENTORY_STATES.has(String(body.inventoryState).toUpperCase())
        ? String(body.inventoryState).toUpperCase() : cur.inventory_state;
      const { rows } = await client.query(
        `UPDATE mf_marketplace.resource_listing SET status=$2, inventory_state=$3, version=version+1, updated_at=clock_timestamp()
         WHERE id=$1 RETURNING *`,
        [id, nextStatus, inv],
      );
      await client.query('COMMIT');
      return [200, rows[0]];
    }

    if (route === 'holds' && method === 'POST') {
      const listingId = String(body.listingId ?? '');
      if (!UUID_RE.test(listingId)) { await client.query('ROLLBACK'); return [400, { error: 'INVALID_ID' }]; }
      const win = validateHoldWindow(body);
      const { rows } = await client.query(
        `INSERT INTO mf_marketplace.resource_hold(listing_id, holder_id, hold_window, status, expires_at, note)
         VALUES ($1,$2,tstzrange($3::timestamptz,$4::timestamptz,'[)'),'TENTATIVE',clock_timestamp()+make_interval(hours=>$5::int),$6)
         RETURNING *`,
        [listingId, actorId, win.startIso, win.endIso, win.ttlHours, String(body.note ?? '').trim()],
      );
      await client.query('COMMIT');
      return [201, rows[0]];
    }

    if (route === 'enquiries' && method === 'GET') {
      const limit = parseMarketplaceLimit(searchParams.get('limit'));
      const rawCursor = searchParams.get('cursor');
      const cursor = rawCursor !== null && rawCursor !== '' ? decodeMarketplaceCursor(rawCursor) : null;
      const args = [];
      let whereSql = '';
      if (cursor) {
        args.push(cursor.ts, cursor.id);
        whereSql = 'WHERE (created_at, id) < ($1::timestamptz, $2::uuid)';
      }
      args.push(limit + 1);
      const { rows } = await client.query(
        `SELECT * FROM mf_marketplace.resource_enquiry ${whereSql} ORDER BY created_at DESC, id DESC LIMIT $${args.length}`,
        args,
      );
      const hasMore = rows.length > limit;
      const page = rows.slice(0, limit);
      const last = page[page.length - 1];
      const nextCursor = hasMore && last
        ? encodeMarketplaceCursor({ createdAt: last.created_at, id: last.id })
        : null;
      await client.query('COMMIT');
      return [200, { enquiries: page, nextCursor }];
    }

    if (route === 'enquiries' && method === 'POST') {
      const listingId = String(body.listingId ?? '');
      const message = String(body.message ?? '').trim();
      if (!UUID_RE.test(listingId) || message.length < 10) { await client.query('ROLLBACK'); return [400, { error: 'INVALID_ENQUIRY' }]; }
      const listing = (await client.query('SELECT owner_id, status FROM mf_marketplace.resource_listing WHERE id=$1', [listingId])).rows[0];
      if (!listing || listing.status !== 'PUBLISHED') { await client.query('ROLLBACK'); return [404, { error: 'NOT_FOUND' }]; }
      if (listing.owner_id === actorId) { await client.query('ROLLBACK'); return [403, { error: 'FORBIDDEN' }]; }
      const { rows } = await client.query(
        `INSERT INTO mf_marketplace.resource_enquiry(listing_id, requester_id, owner_id, message, is_in_kind_sponsorship, contact_consent_email, contact_consent_phone)
         VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *`,
        [listingId, actorId, listing.owner_id, message, body.isInKindSponsorship === true, body.contactConsentEmail === true, body.contactConsentPhone === true],
      );
      await client.query('COMMIT');
      return [201, rows[0]];
    }

    if (route === 'enquiries/respond' && method === 'POST') {
      const enquiryId = String(body.enquiryId ?? '');
      const status = String(body.status ?? '').toUpperCase();
      if (!UUID_RE.test(enquiryId) || !['ACCEPTED', 'REJECTED', 'CLOSED'].includes(status)) {
        await client.query('ROLLBACK'); return [400, { error: 'INVALID_DECISION' }];
      }
      const { rows } = await client.query(
        `UPDATE mf_marketplace.resource_enquiry SET status=$2, response_note=$3, version=version+1, updated_at=clock_timestamp()
         WHERE id=$1 AND owner_id=$4 RETURNING *`,
        [enquiryId, status, body.responseNote ? String(body.responseNote).trim() : null, actorId],
      );
      if (!rows.length) { await client.query('ROLLBACK'); return [404, { error: 'NOT_FOUND' }]; }
      await client.query('COMMIT');
      return [200, rows[0]];
    }

    if (route === 'disputes' && method === 'POST') {
      const listingId = String(body.listingId ?? '');
      const reason = String(body.reason ?? '').trim();
      if (!UUID_RE.test(listingId) || reason.length < 10) { await client.query('ROLLBACK'); return [400, { error: 'INVALID_DISPUTE' }]; }
      const { rows } = await client.query(
        'INSERT INTO mf_marketplace.resource_dispute(listing_id, reporter_id, reason) VALUES ($1,$2,$3) RETURNING *',
        [listingId, actorId, reason],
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
