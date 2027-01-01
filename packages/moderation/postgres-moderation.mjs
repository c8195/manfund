import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { serializeCsv, parseCsv } from './csv-codec.mjs';
import { normalizeFilterInput } from './custom-filters.mjs';
import { classifyModerationTarget } from './local-classifier.mjs';
import {
  buildWebhookAad,
  createWebhookKeyRing,
  getRuntimeVapidKeys,
  isTestLoopbackAllowed,
  M8_MODERATION_ROUTES,
  ModerationValidationError,
  normalizeDomainBlockDomain,
  normalizeNotificationPolicyInput,
  obfuscateDomain,
  sanitizeContentDispositionFilename,
  VALID_COMPLIANCE_FORMATS,
  VALID_COMPLIANCE_SCOPES,
  VALID_FLAG_REASONS,
  VALID_FLAG_TARGET_TYPES,
  VALID_WARNING_SEVERITIES,
  validateDomainBlockInput,
  validatePushSubscriptionInput,
  validateTargetUrlWithLoopbackPolicy,
  validateWebhookInput,
} from './moderation.mjs';
import { formatPrometheusMetrics } from '../platform/moderation-filters.mjs';
import { sharedHttpMetrics } from '../platform/telemetry.mjs';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const digest = value => createHash('sha256').update(value).digest();

export { M8_MODERATION_ROUTES };

const PUBLIC_OR_TOKEN_ROUTES = new Set([
  'metrics',
  'email/unsubscribe',
  'push/unsubscribe',
]);

function asUuid(val, field = 'ID') {
  if (typeof val !== 'string' || !UUID_RE.test(val.trim())) {
    throw new ModerationValidationError(400, `INVALID_${field.toUpperCase()}`);
  }
  return val.trim().toLowerCase();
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

function toSnakeMetricKey(key) {
  return String(key || '')
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .replace(/[^a-zA-Z0-9_]/g, '_')
    .toLowerCase();
}

function mapPgError(err) {
  if (err instanceof ModerationValidationError) {
    return [err.status, { error: err.code, ...(err.extra || {}) }];
  }
  const rawMsg = String(err?.message || '').split('\n')[0].trim();
  const code = err?.code || '';

  if (rawMsg.includes('UNAUTHORIZED')) return [401, { error: 'UNAUTHORIZED' }];
  if (rawMsg.includes('APPEAL_REQUIRES_INDEPENDENT_REVIEWER')) {
    return [403, { error: 'APPEAL_REQUIRES_INDEPENDENT_REVIEWER' }];
  }
  if (rawMsg.includes('FLAG_REQUIRES_INDEPENDENT_REVIEWER')) {
    return [403, { error: 'FLAG_REQUIRES_INDEPENDENT_REVIEWER' }];
  }
  if (rawMsg.includes('SELF_WARNING_FORBIDDEN')) {
    return [403, { error: 'SELF_WARNING_FORBIDDEN' }];
  }
  if (rawMsg.includes('PRIVILEGED_CAPABILITY_REQUIRED')) {
    return [403, { error: 'PRIVILEGED_CAPABILITY_REQUIRED' }];
  }
  if (rawMsg.includes('MFA_STEP_UP_REQUIRED')) {
    return [403, { error: 'MFA_STEP_UP_REQUIRED' }];
  }
  if (rawMsg.includes('MANDATORY_NOTIFICATION_LOCKED')) {
    return [403, { error: 'MANDATORY_NOTIFICATION_LOCKED' }];
  }
  if (rawMsg.includes('REGISTRATION_INCOMPLETE')) {
    return [403, { error: 'REGISTRATION_INCOMPLETE' }];
  }
  if (rawMsg === 'INVALID_UNSUBSCRIBE_TOKEN' && code === 'P0001') {
    return [404, { error: 'INVALID_UNSUBSCRIBE_TOKEN' }];
  }
  if (rawMsg === 'UNSUBSCRIBE_TOKEN_EXPIRED') {
    return [400, { error: 'UNSUBSCRIBE_TOKEN_EXPIRED' }];
  }
  if (rawMsg === 'NOT_FOUND' || rawMsg.endsWith('_NOT_FOUND')) {
    return [404, { error: rawMsg }];
  }
  if (code === '42501' || rawMsg.includes('FORBIDDEN')) {
    const safe = /^[A-Z0-9_]{3,64}$/.test(rawMsg) ? rawMsg : 'FORBIDDEN';
    return [403, { error: safe }];
  }
  if (code === '23505' || code === '23P01' || rawMsg === 'APPEAL_STATE_CONFLICT') {
    const safe = /^[A-Z0-9_]{3,64}$/.test(rawMsg) ? rawMsg : 'CONFLICT';
    return [409, { error: safe }];
  }
  if (
    code === '23514' ||
    code === '22023' ||
    code === '22P02' ||
    code === 'P0001' ||
    rawMsg.startsWith('INVALID_') ||
    rawMsg.startsWith('MAX_') ||
    rawMsg.startsWith('TOO_MANY_') ||
    rawMsg.startsWith('PRIVATE_HOST_') ||
    rawMsg.startsWith('HTTPS_REQUIRED') ||
    rawMsg.startsWith('CREDENTIALS_')
  ) {
    const safe = /^[A-Z0-9_]{3,64}$/.test(rawMsg) ? rawMsg : 'INVALID_REQUEST';
    return [400, { error: safe }];
  }
  if (code === '23503') return [400, { error: 'REFERENCE_NOT_FOUND' }];
  return [500, { error: 'MODERATION_ERROR' }];
}

async function isGovernanceOperator(client, actorId) {
  if (!actorId) return false;
  const { rows: [row] } = await client.query('SELECT mf_identity.is_governance_operator($1) AS ok', [actorId]);
  return Boolean(row?.ok);
}

async function hasFreshMfa(client, bearerHash) {
  if (!bearerHash) return false;
  const { rows: [row] } = await client.query(
    `SELECT EXISTS (
       SELECT 1
       FROM mf_identity.session s
       JOIN mf_identity.mfa_assertion m
         ON m.session_id = s.id AND m.account_id = s.account_id
        AND m.issuer = s.issuer AND m.subject = s.subject AND m.audience = s.audience
       WHERE s.token_sha256 = $1
         AND m.revoked_at IS NULL
         AND m.verified_at BETWEEN pg_catalog.clock_timestamp() - interval '5 minutes' AND pg_catalog.clock_timestamp()
         AND m.expires_at > pg_catalog.clock_timestamp()
         AND m.amr && ARRAY['totp', 'otp', 'mfa']
     ) AS ok`,
    [bearerHash],
  );
  return Boolean(row?.ok);
}

async function requireGovernanceMfa(client, actorId, bearerHash) {
  if (!actorId || !bearerHash) {
    throw new ModerationValidationError(401, 'UNAUTHORIZED');
  }
  if (!(await isGovernanceOperator(client, actorId))) {
    throw new ModerationValidationError(403, 'PRIVILEGED_CAPABILITY_REQUIRED');
  }
  if (!(await hasFreshMfa(client, bearerHash))) {
    throw new ModerationValidationError(403, 'MFA_STEP_UP_REQUIRED');
  }
}

async function resolveAccountIdByHandleOrUuid(client, rawValue, fieldName = 'ACCOUNT') {
  const raw = String(rawValue ?? '').trim();
  if (!raw) {
    throw new ModerationValidationError(400, `INVALID_${fieldName.toUpperCase()}`);
  }
  if (UUID_RE.test(raw)) {
    return raw.toLowerCase();
  }
  const handle = raw.replace(/^@+/, '').trim().toLowerCase();
  if (!handle || !/^[a-z0-9._-]{2,64}$/.test(handle)) {
    throw new ModerationValidationError(400, `INVALID_${fieldName.toUpperCase()}`);
  }

  const { rows: [pub] } = await client.query(
    'SELECT account_id FROM mf_profile.public_search_profiles WHERE lower(handle) = $1 LIMIT 1',
    [handle],
  );
  if (pub?.account_id) return pub.account_id;

  const { rows: [own] } = await client.query(
    'SELECT account_id FROM mf_profile.handle_reservation WHERE lower(handle_canonical) = $1 LIMIT 1',
    [handle],
  );
  if (own?.account_id) return own.account_id;

  await client.query("SELECT pg_catalog.set_config('manfund.public_handle', $1, true)", [handle]);
  const { rows: [card] } = await client.query(
    'SELECT account_id FROM mf_profile.public_card_by_handle LIMIT 1',
  );
  if (card?.account_id) return card.account_id;

  throw new ModerationValidationError(404, 'ACCOUNT_NOT_FOUND');
}

async function loadBotSet(client, accountIds) {
  const uniqueIds = [...new Set(accountIds.filter(Boolean))];
  const set = new Set();
  if (uniqueIds.length === 0) return set;
  const res = await client.query(
    'SELECT mf_community.get_bot_badges($1::uuid[]) AS badges',
    [uniqueIds],
  );
  const badges = Array.isArray(res?.rows?.[0]?.badges) ? res.rows[0].badges : [];
  for (const b of badges) {
    if (b?.accountId) set.add(b.accountId);
  }
  return set;
}

async function loadProfilesMap(client, accountIds) {
  const uniqueIds = [...new Set(accountIds.filter(Boolean))];
  const map = new Map();
  if (uniqueIds.length === 0) return map;
  const { rows } = await client.query(
    `SELECT account_id, handle, stage_name
     FROM mf_profile.public_search_profiles
     WHERE account_id = ANY($1::uuid[])`,
    [uniqueIds],
  );
  for (const r of rows) {
    map.set(r.account_id, r);
  }
  return map;
}

/**
 * Collects real aggregate non-PII Prometheus exposition text from PostgreSQL
 * (or static baseline gauges when pool is null).
 */
export async function collectPrometheusMetricsText(pool) {
  const metrics = [
    { name: 'manfund_up', type: 'gauge', help: 'MAN-FUND API process up', value: 1 },
    { name: 'manfund_adr012_enabled', type: 'gauge', help: 'ADR-012 financial execution disabled', value: 0 },
    { name: 'manfund_federation_enabled', type: 'gauge', help: 'Federation gate disabled', value: 0 },
  ];

  if (pool) {
    let client;
    let discard = false;
    try {
      client = await pool.connect();
      const { rows: [row] } = await client.query('SELECT mf_platform.collect_prometheus_metrics() AS data');
      const data = row?.data && typeof row.data === 'object' ? row.data : {};
      for (const [k, v] of Object.entries(data)) {
        const num = Number(v);
        if (!Number.isFinite(num)) continue;
        const metricName = k.startsWith('manfund_') ? toSnakeMetricKey(k) : `manfund_${toSnakeMetricKey(k)}`;
        if (metrics.some(m => m.name === metricName)) continue;
        metrics.push({
          name: metricName,
          type: 'gauge',
          help: `Aggregate ${toSnakeMetricKey(k)} count`,
          value: num,
        });
      }
    } catch {
      discard = true;
    } finally {
      client?.release(discard);
    }
  }

  const allMetrics = [...metrics, ...sharedHttpMetrics.toPrometheusMetrics()];
  return formatPrometheusMetrics(allMetrics);
}

async function hydrateFilters(client, filterRows) {
  if (!Array.isArray(filterRows) || filterRows.length === 0) return [];
  const filterIds = filterRows.map(r => r.id);

  const { rows: kwRows } = await client.query(
    `SELECT id, filter_id, keyword, whole_word, created_at
     FROM mf_governance.custom_filter_keyword
     WHERE filter_id = ANY($1::uuid[])
     ORDER BY created_at ASC, keyword ASC`,
    [filterIds],
  );
  const { rows: stRows } = await client.query(
    `SELECT filter_id, post_id, created_at
     FROM mf_governance.custom_filter_status
     WHERE filter_id = ANY($1::uuid[])
     ORDER BY created_at ASC`,
    [filterIds],
  );

  const kwByFilter = new Map();
  for (const k of kwRows) {
    const arr = kwByFilter.get(k.filter_id) ?? [];
    arr.push({ id: k.id, keyword: k.keyword, wholeWord: Boolean(k.whole_word) });
    kwByFilter.set(k.filter_id, arr);
  }
  const stByFilter = new Map();
  for (const s of stRows) {
    const arr = stByFilter.get(s.filter_id) ?? [];
    arr.push(s.post_id);
    stByFilter.set(s.filter_id, arr);
  }

  return filterRows.map(r => ({
    id: r.id,
    accountId: r.account_id,
    title: r.title || r.phrase,
    phrase: r.phrase,
    action: r.action,
    contexts: Array.isArray(r.contexts) ? r.contexts : ['home', 'notifications', 'public', 'thread', 'account'],
    expiresAt: r.expires_at ?? null,
    keywords: kwByFilter.get(r.id) ?? [],
    statusIds: stByFilter.get(r.id) ?? [],
    createdAt: r.created_at,
    updatedAt: r.updated_at ?? r.created_at,
  }));
}

function formatNotificationPolicy(row) {
  if (!row) {
    return {
      forNotFollowing: 'accept',
      forNotFollowers: 'accept',
      forNewAccounts: 'filter',
      forPrivateMentions: 'filter',
      forLimitedAccounts: 'filter',
      forBots: 'accept',
    };
  }
  return {
    accountId: row.account_id,
    forNotFollowing: row.for_not_following ?? (row.filter_not_following ? 'filter' : 'accept'),
    forNotFollowers: row.for_not_followers ?? 'accept',
    forNewAccounts: row.for_new_accounts ?? (row.filter_new_accounts ? 'filter' : 'accept'),
    forPrivateMentions: row.for_private_mentions ?? 'filter',
    forLimitedAccounts: row.for_limited_accounts ?? 'filter',
    forBots: row.for_bots ?? (row.filter_bots ? 'filter' : 'accept'),
    updatedAt: row.updated_at,
  };
}

function formatFlagRow(row, profiles = new Map(), { viewerId = null, redactReporter = false } = {}) {
  const isReporter = Boolean(viewerId && row.reporter_id === viewerId);
  const hideReporter = redactReporter && !isReporter;
  const rep = hideReporter ? null : profiles.get(row.reporter_id);
  const targetProf = row.target_type === 'PROFILE' ? profiles.get(row.target_id) : null;
  return {
    id: row.id,
    targetType: row.target_type,
    targetId: row.target_id,
    targetHandle: targetProf?.handle ?? null,
    reporterId: hideReporter ? null : row.reporter_id,
    reporterHandle: hideReporter ? null : (rep?.handle ?? null),
    reporterConfidential: hideReporter,
    reason: row.reason,
    comment: row.comment ?? '',
    status: row.status,
    assignedReviewerId: row.assigned_reviewer_id ?? null,
    decidedBy: row.decided_by ?? null,
    decisionNote: row.decision_note ?? '',
    classifierLabel: row.classifier_label ?? null,
    classifierScore: row.classifier_score !== null && row.classifier_score !== undefined
      ? Number(row.classifier_score)
      : null,
    createdAt: row.created_at,
    decidedAt: row.decided_at ?? null,
    updatedAt: row.updated_at ?? row.created_at,
  };
}

function formatWarningRow(row, profiles = new Map()) {
  const subj = profiles.get(row.account_id);
  const issuer = profiles.get(row.issuer_id);
  const rev = row.appeal_reviewer_id ? profiles.get(row.appeal_reviewer_id) : null;
  return {
    id: row.id,
    accountId: row.account_id,
    accountHandle: subj?.handle ?? null,
    accountStageName: subj?.stage_name ?? null,
    issuerId: row.issuer_id,
    issuerHandle: issuer?.handle ?? null,
    severity: row.severity,
    reason: row.reason,
    reversible: Boolean(row.reversible),
    status: row.status ?? 'ACTIVE',
    flagId: row.flag_id ?? null,
    classifierLabel: row.classifier_label ?? null,
    classifierScore: row.classifier_score !== null && row.classifier_score !== undefined
      ? Number(row.classifier_score)
      : null,
    expiresAt: row.expires_at ?? null,
    appealedAt: row.appealed_at ?? null,
    appealReason: row.appeal_reason ?? null,
    appealDecision: row.appeal_decision ?? null,
    appealReviewerId: row.appeal_reviewer_id ?? null,
    appealReviewerHandle: rev?.handle ?? null,
    appealReviewNote: row.appeal_review_note ?? null,
    appealReviewedAt: row.appeal_reviewed_at ?? null,
    overruledAt: row.overruled_at ?? null,
    overruledBy: row.overruled_by ?? null,
    createdAt: row.created_at,
  };
}

function formatWebhookRow(row) {
  return {
    id: row.id,
    ownerId: row.owner_id,
    name: row.name ?? 'Webhook',
    targetUrl: row.target_url,
    eventTypes: Array.isArray(row.event_types) ? row.event_types : [],
    secretPrefix: row.secret_prefix ?? '',
    enabled: Boolean(row.enabled),
    createdAt: row.created_at,
    updatedAt: row.updated_at ?? row.created_at,
  };
}

export async function postgresModeration(
  pool,
  { route, method, body = {}, token, params = new URLSearchParams() } = {},
) {
  if (!M8_MODERATION_ROUTES.has(route) || route === 'openapi.json') {
    return [404, { error: 'NOT_FOUND' }];
  }
  const normalizedMethod = (method || 'GET').toUpperCase();
  const searchParams = normalizeSearchParams(params);

  if (route === 'metrics' && normalizedMethod === 'GET') {
    const text = await collectPrometheusMetricsText(pool);
    return [200, text, { 'content-type': 'text/plain; version=0.0.4; charset=utf-8' }];
  }

  if (!pool) {
    return [503, { error: 'MODERATION_UNAVAILABLE' }];
  }

  const isPublicOrToken = PUBLIC_OR_TOKEN_ROUTES.has(route);
  if (!token && !isPublicOrToken) {
    return [401, { error: 'UNAUTHORIZED' }];
  }
  if (token && !/^[A-Za-z0-9_-]+$/.test(token) && !isPublicOrToken) {
    return [401, { error: 'UNAUTHORIZED' }];
  }

  let client;
  let discard = false;
  try {
    client = await pool.connect();
    await client.query('BEGIN');
    await client.query("SET LOCAL statement_timeout = '5s'");

    let actorId = null;
    let bearerHash = null;
    if (token && /^[A-Za-z0-9_-]+$/.test(token)) {
      bearerHash = digest(token);
      if (isPublicOrToken) {
        await client.query('SAVEPOINT optional_actor');
        try {
          await client.query("SELECT pg_catalog.set_config('manfund.bearer_hash', $1, true)", [bearerHash.toString('hex')]);
          const { rows: [actorRow] } = await client.query(
            'SELECT mf_engagements.require_active_actor($1) AS account_id',
            [bearerHash],
          );
          actorId = actorRow?.account_id ?? null;
          await client.query('RELEASE SAVEPOINT optional_actor');
        } catch {
          await client.query('ROLLBACK TO SAVEPOINT optional_actor');
          await client.query('RELEASE SAVEPOINT optional_actor');
          actorId = null;
          bearerHash = null;
        }
      } else {
        await client.query("SELECT pg_catalog.set_config('manfund.bearer_hash', $1, true)", [bearerHash.toString('hex')]);
        const { rows: [actorRow] } = await client.query(
          'SELECT mf_engagements.require_active_actor($1) AS account_id',
          [bearerHash],
        );
        actorId = actorRow?.account_id ?? null;
        if (!actorId) throw new ModerationValidationError(401, 'UNAUTHORIZED');
      }
    }

    await client.query(
      "SELECT pg_catalog.set_config('manfund.account_id', $1, true)",
      [actorId ?? ''],
    );

    const result = await dispatchModerationRoute(client, {
      actorId,
      bearerHash,
      route,
      method: normalizedMethod,
      body: body || {},
      params: searchParams,
    });

    await client.query('COMMIT');
    return result;
  } catch (err) {
    if (client) {
      try {
        await client.query('ROLLBACK');
      } catch {
        discard = true;
      }
    }
    return mapPgError(err);
  } finally {
    client?.release(discard);
  }
}

async function dispatchModerationRoute(client, { actorId, bearerHash, route, method, body, params }) {
  // ── 1. RFC 8058 Unsubscribe & Web Push ──────────────────────────────────────
  if ((route === 'email/unsubscribe' || route === 'push/unsubscribe') && method === 'POST') {
    const rawToken = typeof params.get('token') === 'string' && params.get('token').trim()
      ? params.get('token').trim()
      : (typeof body.token === 'string' ? body.token.trim() : '');

    if (rawToken) {
      const tokenHash = digest(rawToken);
      const { rows: [row] } = await client.query(
        'SELECT mf_hiring.unsubscribe_rfc8058($1::bytea) AS res',
        [tokenHash],
      );
      const res = row?.res ?? {};
      if (res.error === 'MANDATORY_NOTIFICATION_LOCKED') {
        throw new ModerationValidationError(403, 'MANDATORY_NOTIFICATION_LOCKED');
      }
      if (!res.ok) {
        throw new ModerationValidationError(404, res.error || 'UNSUBSCRIBE_TOKEN_NOT_FOUND');
      }
      return [200, { ok: true, unsubscribed: true, kind: res.kind ?? (route === 'email/unsubscribe' ? 'email' : 'push') }];
    }

    if (route === 'push/unsubscribe') {
      if (!actorId) throw new ModerationValidationError(401, 'UNAUTHORIZED');
      const subscriptionId = body.subscriptionId || body.id ? asUuid(body.subscriptionId ?? body.id, 'subscription_id') : null;
      const endpoint = typeof body.endpoint === 'string' ? body.endpoint.trim() : null;
      if (!subscriptionId && !endpoint) {
        throw new ModerationValidationError(400, 'INVALID_SUBSCRIPTION_ID');
      }
      const { rows: [updated] } = await client.query(
        `UPDATE mf_hiring.web_push_subscription
         SET enabled = false,
             unsubscribed_at = pg_catalog.clock_timestamp(),
             updated_at = pg_catalog.clock_timestamp()
         WHERE account_id = $1
           AND ($2::uuid IS NOT NULL AND id = $2::uuid OR $3::text IS NOT NULL AND endpoint = $3::text)
         RETURNING id, endpoint, enabled, unsubscribed_at`,
        [actorId, subscriptionId, endpoint],
      );
      if (!updated) throw new ModerationValidationError(404, 'SUBSCRIPTION_NOT_FOUND');
      return [200, { ok: true, unsubscribed: true, subscriptionId: updated.id }];
    }

    throw new ModerationValidationError(400, 'INVALID_UNSUBSCRIBE_TOKEN');
  }

  if (!actorId) {
    throw new ModerationValidationError(401, 'UNAUTHORIZED');
  }

  // ── 2. CustomFilter v2 ──────────────────────────────────────────────────────
  if (route === 'filters' && method === 'GET') {
    const { rows } = await client.query(
      `SELECT id, account_id, title, phrase, action, contexts, expires_at, created_at, updated_at
       FROM mf_governance.custom_filter
       WHERE account_id = $1
       ORDER BY created_at DESC
       LIMIT 200`,
      [actorId],
    );
    const filters = await hydrateFilters(client, rows);
    return [200, { filters }];
  }

  if (route === 'filters/upsert' && method === 'POST') {
    const normalized = normalizeFilterInput(body);
    const existingId = body.id || body.filterId ? asUuid(body.id ?? body.filterId, 'filter_id') : null;
    let savedRow;
    let isUpdate = false;

    if (existingId) {
      const { rows: [updated] } = await client.query(
        `UPDATE mf_governance.custom_filter
         SET title = $3,
             phrase = $4,
             action = $5,
             contexts = $6::text[],
             expires_at = $7::timestamptz,
             updated_at = pg_catalog.clock_timestamp()
         WHERE id = $1 AND account_id = $2
         RETURNING id, account_id, title, phrase, action, contexts, expires_at, created_at, updated_at`,
        [existingId, actorId, normalized.title, normalized.phrase, normalized.action, normalized.contexts, normalized.expiresAt],
      );
      if (!updated) throw new ModerationValidationError(404, 'FILTER_NOT_FOUND');
      savedRow = updated;
      isUpdate = true;
      await client.query('DELETE FROM mf_governance.custom_filter_keyword WHERE filter_id = $1', [existingId]);
      await client.query('DELETE FROM mf_governance.custom_filter_status WHERE filter_id = $1', [existingId]);
    } else {
      const { rows: [inserted] } = await client.query(
        `INSERT INTO mf_governance.custom_filter (account_id, title, phrase, action, contexts, expires_at)
         VALUES ($1, $2, $3, $4, $5::text[], $6::timestamptz)
         RETURNING id, account_id, title, phrase, action, contexts, expires_at, created_at, updated_at`,
        [actorId, normalized.title, normalized.phrase, normalized.action, normalized.contexts, normalized.expiresAt],
      );
      savedRow = inserted;
    }

    for (const kw of normalized.keywords) {
      await client.query(
        `INSERT INTO mf_governance.custom_filter_keyword (filter_id, account_id, keyword, whole_word)
         VALUES ($1, $2, $3, $4)
         ON CONFLICT (filter_id, keyword, whole_word) DO NOTHING`,
        [savedRow.id, actorId, kw.keyword, kw.wholeWord],
      );
    }

    for (const postId of normalized.statusIds) {
      await client.query(
        `INSERT INTO mf_governance.custom_filter_status (filter_id, account_id, post_id)
         VALUES ($1, $2, $3::uuid)
         ON CONFLICT (filter_id, post_id) DO NOTHING`,
        [savedRow.id, actorId, postId],
      );
    }

    const [hydrated] = await hydrateFilters(client, [savedRow]);
    return [isUpdate ? 200 : 201, { filter: hydrated }];
  }

  if (route === 'filters/delete' && method === 'POST') {
    const filterId = asUuid(body.filterId ?? body.id, 'filter_id');
    const { rows: [deleted] } = await client.query(
      'DELETE FROM mf_governance.custom_filter WHERE id = $1 AND account_id = $2 RETURNING id',
      [filterId, actorId],
    );
    if (!deleted) throw new ModerationValidationError(404, 'FILTER_NOT_FOUND');
    return [200, { deleted: true, filterId: deleted.id }];
  }

  // ── 3. Labeler Subscriptions (Max 20) ───────────────────────────────────────
  if (route === 'labelers' && method === 'GET') {
    const { rows: catalog } = await client.query(
      `SELECT id, slug, display_name AS "displayName", description, default_action AS "defaultAction", active, created_at AS "createdAt"
       FROM mf_governance.labeler_catalog
       WHERE active = true
       ORDER BY slug ASC`,
    );
    const { rows: subs } = await client.query(
      `SELECT ls.labeler_id AS "labelerId",
              lc.slug,
              ls.labeler_name AS "labelerName",
              ls.enabled,
              ls.created_at AS "createdAt",
              ls.updated_at AS "updatedAt"
       FROM mf_governance.labeler_subscription ls
       LEFT JOIN mf_governance.labeler_catalog lc ON lc.id = ls.labeler_id
       WHERE ls.account_id = $1
       ORDER BY ls.created_at ASC`,
      [actorId],
    );
    return [200, { catalog, subscriptions: subs, count: subs.length, max: 20 }];
  }

  if (route === 'labelers/subscribe' && method === 'POST') {
    let labelerId = body.labelerId ? asUuid(body.labelerId, 'labeler_id') : null;
    let labelerName = typeof body.labelerName === 'string' ? body.labelerName.trim() : '';
    const slug = typeof body.slug === 'string' ? body.slug.trim().toLowerCase() : '';

    if (slug && !labelerId) {
      const { rows: [cat] } = await client.query(
        'SELECT id, display_name FROM mf_governance.labeler_catalog WHERE slug = $1 AND active = true',
        [slug],
      );
      if (!cat) throw new ModerationValidationError(404, 'LABELER_NOT_FOUND');
      labelerId = cat.id;
      if (!labelerName) labelerName = cat.display_name;
    } else if (labelerId && !labelerName) {
      const { rows: [cat] } = await client.query(
        'SELECT display_name FROM mf_governance.labeler_catalog WHERE id = $1',
        [labelerId],
      );
      labelerName = cat?.display_name ?? `Labeler ${labelerId.slice(0, 8)}`;
    }
    if (!labelerId) throw new ModerationValidationError(400, 'INVALID_LABELER_ID');
    if (!labelerName || labelerName.length > 100) {
      throw new ModerationValidationError(400, 'INVALID_LABELER_NAME');
    }

    const enabled = body.enabled !== undefined ? Boolean(body.enabled) : true;
    const { rows: [sub] } = await client.query(
      `INSERT INTO mf_governance.labeler_subscription (account_id, labeler_id, labeler_name, enabled)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (account_id, labeler_id) DO UPDATE
       SET labeler_name = EXCLUDED.labeler_name,
           enabled = EXCLUDED.enabled,
           updated_at = pg_catalog.clock_timestamp()
       RETURNING account_id AS "accountId", labeler_id AS "labelerId", labeler_name AS "labelerName", enabled, created_at AS "createdAt", updated_at AS "updatedAt"`,
      [actorId, labelerId, labelerName, enabled],
    );
    return [201, { subscription: sub }];
  }

  if (route === 'labelers/unsubscribe' && method === 'POST') {
    let labelerId = body.labelerId ? asUuid(body.labelerId, 'labeler_id') : null;
    const slug = typeof body.slug === 'string' ? body.slug.trim().toLowerCase() : '';
    if (slug && !labelerId) {
      const { rows: [cat] } = await client.query(
        'SELECT id FROM mf_governance.labeler_catalog WHERE slug = $1',
        [slug],
      );
      if (!cat) throw new ModerationValidationError(404, 'LABELER_NOT_FOUND');
      labelerId = cat.id;
    }
    if (!labelerId) throw new ModerationValidationError(400, 'INVALID_LABELER_ID');

    const { rows: [deleted] } = await client.query(
      'DELETE FROM mf_governance.labeler_subscription WHERE account_id = $1 AND labeler_id = $2 RETURNING labeler_id',
      [actorId, labelerId],
    );
    if (!deleted) throw new ModerationValidationError(404, 'SUBSCRIPTION_NOT_FOUND');
    return [200, { unsubscribed: true, labelerId: deleted.labeler_id }];
  }

  // ── 4. Mod Lists & Thread Mutes ─────────────────────────────────────────────
  if (route === 'mod-lists' && method === 'GET') {
    const { rows } = await client.query(
      `SELECT id, owner_id, title, purpose, member_account_ids, created_at
       FROM mf_governance.mod_list
       WHERE owner_id = $1
       ORDER BY created_at DESC
       LIMIT 100`,
      [actorId],
    );
    const allMembers = rows.flatMap(r => (Array.isArray(r.member_account_ids) ? r.member_account_ids : []));
    const profiles = await loadProfilesMap(client, allMembers);
    const lists = rows.map(r => {
      const ids = Array.isArray(r.member_account_ids) ? r.member_account_ids : [];
      return {
        id: r.id,
        ownerId: r.owner_id,
        title: r.title,
        purpose: r.purpose,
        memberAccountIds: ids,
        members: ids.map(id => {
          const p = profiles.get(id);
          return {
            accountId: id,
            handle: p?.handle ?? null,
            stageName: p?.stage_name ?? null,
          };
        }),
        createdAt: r.created_at,
      };
    });
    return [200, { lists }];
  }

  if (route === 'mod-lists/upsert' && method === 'POST') {
    const title = String(body.title ?? '').trim();
    if (title.length < 2 || title.length > 100) {
      throw new ModerationValidationError(400, 'INVALID_MOD_LIST_TITLE');
    }
    const purpose = String(body.purpose ?? 'mute').trim().toLowerCase();
    if (!['mute', 'block', 'curate'].includes(purpose)) {
      throw new ModerationValidationError(400, 'INVALID_MOD_LIST_PURPOSE');
    }
    const rawMemberInputs = [
      ...(Array.isArray(body.memberAccountIds) ? body.memberAccountIds : []),
      ...(Array.isArray(body.memberHandles) ? body.memberHandles : []),
      ...(Array.isArray(body.members) ? body.members : []),
    ];
    const resolvedIds = [];
    const seen = new Set();
    for (const item of rawMemberInputs) {
      const val = typeof item === 'object' && item !== null ? (item.accountId ?? item.handle) : item;
      if (!val) continue;
      const memberId = await resolveAccountIdByHandleOrUuid(client, val, 'MEMBER');
      if (!seen.has(memberId)) {
        seen.add(memberId);
        resolvedIds.push(memberId);
      }
      if (resolvedIds.length > 500) {
        throw new ModerationValidationError(400, 'TOO_MANY_MOD_LIST_MEMBERS');
      }
    }

    const existingId = body.id || body.listId ? asUuid(body.id ?? body.listId, 'list_id') : null;
    let row;
    let isUpdate = false;
    if (existingId) {
      const { rows: [updated] } = await client.query(
        `UPDATE mf_governance.mod_list
         SET title = $3,
             purpose = $4,
             member_account_ids = $5::uuid[]
         WHERE id = $1 AND owner_id = $2
         RETURNING id, owner_id, title, purpose, member_account_ids, created_at`,
        [existingId, actorId, title, purpose, resolvedIds],
      );
      if (!updated) throw new ModerationValidationError(404, 'MOD_LIST_NOT_FOUND');
      row = updated;
      isUpdate = true;
    } else {
      const { rows: [inserted] } = await client.query(
        `INSERT INTO mf_governance.mod_list (owner_id, title, purpose, member_account_ids)
         VALUES ($1, $2, $3, $4::uuid[])
         RETURNING id, owner_id, title, purpose, member_account_ids, created_at`,
        [actorId, title, purpose, resolvedIds],
      );
      row = inserted;
    }

    const profiles = await loadProfilesMap(client, resolvedIds);
    return [isUpdate ? 200 : 201, {
      list: {
        id: row.id,
        ownerId: row.owner_id,
        title: row.title,
        purpose: row.purpose,
        memberAccountIds: row.member_account_ids,
        members: row.member_account_ids.map(id => {
          const p = profiles.get(id);
          return { accountId: id, handle: p?.handle ?? null, stageName: p?.stage_name ?? null };
        }),
        createdAt: row.created_at,
      },
    }];
  }

  if (route === 'mod-lists/delete' && method === 'POST') {
    const listId = asUuid(body.listId ?? body.id, 'list_id');
    const { rows: [deleted] } = await client.query(
      'DELETE FROM mf_governance.mod_list WHERE id = $1 AND owner_id = $2 RETURNING id',
      [listId, actorId],
    );
    if (!deleted) throw new ModerationValidationError(404, 'MOD_LIST_NOT_FOUND');
    return [200, { deleted: true, listId: deleted.id }];
  }

  if (route === 'thread-mutes' && method === 'GET') {
    const { rows } = await client.query(
      `SELECT tm.root_post_id AS "rootPostId",
              tm.muted_at AS "mutedAt",
              fp.title AS "postTitle",
              left(fp.body, 140) AS "postSnippet"
       FROM mf_governance.thread_mute tm
       LEFT JOIN mf_community.feed_post fp ON fp.id = tm.root_post_id AND fp.deleted_at IS NULL
       WHERE tm.account_id = $1
       ORDER BY tm.muted_at DESC
       LIMIT 200`,
      [actorId],
    );
    return [200, { mutes: rows }];
  }

  if (route === 'thread-mutes/toggle' && method === 'POST') {
    const inputPostId = asUuid(body.rootPostId ?? body.postId, 'post_id');
    let requestId = null;
    if (body.requestId !== undefined && body.requestId !== null && body.requestId !== '') {
      if (typeof body.requestId !== 'string' || body.requestId.trim().length > 128 || /[\u0000-\u001F\u007F]/.test(body.requestId)) {
        throw new ModerationValidationError(400, 'INVALID_REQUEST_ID');
      }
      requestId = body.requestId.trim() || null;
    }
    const { rows: [post] } = await client.query(
      'SELECT id, root_post_id, deleted_at FROM mf_community.feed_post WHERE id = $1',
      [inputPostId],
    );
    const rootPostId = post?.root_post_id ?? inputPostId;

    const { rows: [existing] } = await client.query(
      'SELECT 1 FROM mf_governance.thread_mute WHERE account_id = $1 AND root_post_id = $2',
      [actorId, rootPostId],
    );
    const hasExplicitMuted = body.muted !== undefined && body.muted !== null;
    if (hasExplicitMuted && typeof body.muted !== 'boolean') {
      throw new ModerationValidationError(400, 'INVALID_DESIRED_STATE');
    }
    const wantMuted = hasExplicitMuted ? body.muted : !existing;

    if (wantMuted) {
      const { rows: [vis] } = await client.query(
        'SELECT mf_community.is_feed_post_visible($1, $2) AS ok',
        [inputPostId, actorId],
      );
      if (!vis?.ok) {
        throw new ModerationValidationError(404, 'POST_NOT_FOUND');
      }
      await client.query(
        `INSERT INTO mf_governance.thread_mute (account_id, root_post_id)
         VALUES ($1, $2)
         ON CONFLICT (account_id, root_post_id) DO NOTHING`,
        [actorId, rootPostId],
      );
      return [200, { rootPostId, muted: true, ...(requestId ? { requestId } : {}) }];
    }
    await client.query(
      'DELETE FROM mf_governance.thread_mute WHERE account_id = $1 AND root_post_id = $2',
      [actorId, rootPostId],
    );
    return [200, { rootPostId, muted: false, ...(requestId ? { requestId } : {}) }];
  }

  // ── 5. NotificationPolicy v2, Requests & Inbox ──────────────────────────────
  if (route === 'notifications/policy' && method === 'GET') {
    const { rows: [row] } = await client.query(
      `SELECT account_id, filter_not_following, filter_new_accounts, filter_bots,
              for_not_following, for_not_followers, for_new_accounts,
              for_private_mentions, for_limited_accounts, for_bots, updated_at
       FROM mf_hiring.notification_policy
       WHERE account_id = $1`,
      [actorId],
    );
    return [200, { policy: formatNotificationPolicy(row) }];
  }

  if (route === 'notifications/policy' && method === 'POST') {
    const p = normalizeNotificationPolicyInput(body);
    const { rows: [saved] } = await client.query(
      `INSERT INTO mf_hiring.notification_policy (
         account_id,
         for_not_following, for_not_followers, for_new_accounts,
         for_private_mentions, for_limited_accounts, for_bots,
         filter_not_following, filter_new_accounts, filter_bots,
         updated_at
       )
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, pg_catalog.clock_timestamp())
       ON CONFLICT (account_id) DO UPDATE
       SET for_not_following = EXCLUDED.for_not_following,
           for_not_followers = EXCLUDED.for_not_followers,
           for_new_accounts = EXCLUDED.for_new_accounts,
           for_private_mentions = EXCLUDED.for_private_mentions,
           for_limited_accounts = EXCLUDED.for_limited_accounts,
           for_bots = EXCLUDED.for_bots,
           filter_not_following = EXCLUDED.filter_not_following,
           filter_new_accounts = EXCLUDED.filter_new_accounts,
           filter_bots = EXCLUDED.filter_bots,
           updated_at = pg_catalog.clock_timestamp()
       RETURNING account_id, filter_not_following, filter_new_accounts, filter_bots,
                 for_not_following, for_not_followers, for_new_accounts,
                 for_private_mentions, for_limited_accounts, for_bots, updated_at`,
      [
        actorId,
        p.forNotFollowing,
        p.forNotFollowers,
        p.forNewAccounts,
        p.forPrivateMentions,
        p.forLimitedAccounts,
        p.forBots,
        p.forNotFollowing !== 'accept',
        p.forNewAccounts !== 'accept',
        p.forBots !== 'accept',
      ],
    );
    return [200, { policy: formatNotificationPolicy(saved) }];
  }

  if (route === 'notifications/requests' && method === 'GET') {
    const statusFilter = String(params.get('status') || 'PENDING').trim().toUpperCase();
    const { rows } = statusFilter === 'ALL'
      ? await client.query(
          `SELECT id, account_id, sender_id, notifications_count, status,
                  latest_event_type, latest_title, latest_summary, latest_resource_ref,
                  buffered_items, created_at, updated_at
           FROM mf_hiring.notification_request
           WHERE account_id = $1
           ORDER BY updated_at DESC
           LIMIT 100`,
          [actorId],
        )
      : await client.query(
          `SELECT id, account_id, sender_id, notifications_count, status,
                  latest_event_type, latest_title, latest_summary, latest_resource_ref,
                  buffered_items, created_at, updated_at
           FROM mf_hiring.notification_request
           WHERE account_id = $1 AND status = $2
           ORDER BY updated_at DESC
           LIMIT 100`,
          [actorId, statusFilter],
        );

    const profiles = await loadProfilesMap(client, rows.map(r => r.sender_id));
    const botSet = await loadBotSet(client, rows.map(r => r.sender_id));
    const requests = rows.map(r => {
      const sp = profiles.get(r.sender_id);
      return {
        id: r.id,
        accountId: r.account_id,
        senderId: r.sender_id,
        senderHandle: sp?.handle ?? null,
        senderStageName: sp?.stage_name ?? null,
        senderIsBot: botSet.has(r.sender_id),
        notificationsCount: Number(r.notifications_count ?? 1),
        status: r.status,
        latestEventType: r.latest_event_type,
        latestTitle: r.latest_title,
        latestSummary: r.latest_summary,
        latestResourceRef: r.latest_resource_ref,
        bufferedItems: Array.isArray(r.buffered_items) ? r.buffered_items : [],
        createdAt: r.created_at,
        updatedAt: r.updated_at,
      };
    });
    return [200, { requests }];
  }

  if (route === 'notifications/requests/accept' && method === 'POST') {
    const requestId = asUuid(body.requestId ?? body.id, 'request_id');
    const { rows: [row] } = await client.query(
      'SELECT mf_hiring.accept_notification_request($1::uuid) AS res',
      [requestId],
    );
    return [200, row?.res ?? { accepted: true, requestId }];
  }

  if (route === 'notifications/requests/dismiss' && method === 'POST') {
    const requestId = asUuid(body.requestId ?? body.id, 'request_id');
    const { rows: [row] } = await client.query(
      'SELECT mf_hiring.dismiss_notification_request($1::uuid) AS res',
      [requestId],
    );
    return [200, row?.res ?? { dismissed: true, requestId }];
  }

  if (route === 'notifications/inbox' && method === 'GET') {
    const unreadOnly = params.get('unreadOnly') === '1' || params.get('unreadOnly') === 'true';
    const rawLimit = params.get('limit');
    const limit = rawLimit ? Math.max(1, Math.min(100, Number.parseInt(rawLimit, 10) || 50)) : 50;
    const { rows } = await client.query(
      `SELECT id, recipient_id, actor_id, source_kind, event_type, title, summary, resource_ref, read_at, created_at
       FROM mf_hiring.notification_inbox
       WHERE recipient_id = $1
         AND ($2::boolean = false OR read_at IS NULL)
       ORDER BY created_at DESC
       LIMIT $3`,
      [actorId, unreadOnly, limit],
    );
    const profiles = await loadProfilesMap(client, rows.map(r => r.actor_id).filter(Boolean));
    const botSet = await loadBotSet(client, rows.map(r => r.actor_id).filter(Boolean));
    const notifications = rows.map(r => {
      const ap = r.actor_id ? profiles.get(r.actor_id) : null;
      return {
        id: r.id,
        recipientId: r.recipient_id,
        actorId: r.actor_id ?? null,
        actorHandle: ap?.handle ?? null,
        actorStageName: ap?.stage_name ?? null,
        actorIsBot: Boolean(r.actor_id && botSet.has(r.actor_id)),
        sourceKind: r.source_kind ?? 'HIRING',
        eventType: r.event_type,
        title: r.title,
        summary: r.summary ?? '',
        resourceRef: r.resource_ref ?? '',
        readAt: r.read_at ?? null,
        createdAt: r.created_at,
      };
    });
    return [200, { notifications }];
  }

  if (route === 'notifications/deliver' && method === 'POST') {
    const recipientRaw = body.recipientId ?? body.recipientHandle;
    if (!recipientRaw) throw new ModerationValidationError(400, 'INVALID_RECIPIENT');
    const recipientId = await resolveAccountIdByHandleOrUuid(client, recipientRaw, 'RECIPIENT');
    const senderId = body.actorId || body.actorHandle
      ? await resolveAccountIdByHandleOrUuid(client, body.actorId ?? body.actorHandle, 'ACTOR')
      : actorId;
    const eventType = String(body.eventType ?? 'SOCIAL_MENTION').trim().toUpperCase();
    const sourceKind = String(body.sourceKind ?? 'SOCIAL').trim().toUpperCase();
    const title = String(body.title ?? '').trim();
    if (!title || title.length > 160) throw new ModerationValidationError(400, 'INVALID_TITLE');
    const summary = String(body.summary ?? '').trim().slice(0, 400);
    const resourceRef = String(body.resourceRef ?? '').trim().slice(0, 512);
    const idempotencyKey = String(body.idempotencyKey ?? `m8:${randomUUID()}`).trim();
    const isPrivateMention = Boolean(body.isPrivateMention ?? false);
    const botCheck = await client.query(
      'SELECT mf_community.is_bot_account($1::uuid) AS is_bot',
      [senderId],
    );
    const isBot = Boolean(body.isBot ?? false) || Boolean(botCheck?.rows?.[0]?.is_bot);

    const { rows: [row] } = await client.query(
      `SELECT mf_hiring.deliver_policy_notification(
         $1::uuid, $2::uuid, $3::text, $4::text, $5::text, $6::text, $7::text, $8::text, $9::boolean, $10::boolean
       ) AS res`,
      [recipientId, senderId, eventType, sourceKind, title, summary, resourceRef, idempotencyKey, isPrivateMention, isBot],
    );
    return [201, row?.res ?? { route: 'inbox', delivered: true }];
  }

  if (route === 'notifications/read' && method === 'POST') {
    if (body.all === true) {
      const { rowCount } = await client.query(
        `UPDATE mf_hiring.notification_inbox
         SET read_at = pg_catalog.clock_timestamp()
         WHERE recipient_id = $1 AND read_at IS NULL`,
        [actorId],
      );
      return [200, { ok: true, markedCount: rowCount ?? 0 }];
    }
    const notifId = asUuid(body.notificationId ?? body.id, 'notification_id');
    const { rows: [updated] } = await client.query(
      `UPDATE mf_hiring.notification_inbox
       SET read_at = pg_catalog.clock_timestamp()
       WHERE id = $1 AND recipient_id = $2
       RETURNING id, read_at`,
      [notifId, actorId],
    );
    if (!updated) throw new ModerationValidationError(404, 'NOTIFICATION_NOT_FOUND');
    return [200, { ok: true, id: updated.id, readAt: updated.read_at }];
  }

  // ── 6. Web Push Subscriptions & Test Queue ──────────────────────────────────
  if (route === 'push/subscriptions' && method === 'GET') {
    const { rows } = await client.query(
      `SELECT id, account_id, endpoint, enabled, user_agent, failure_count,
              last_pushed_at, last_error, unsubscribed_at, created_at, updated_at
       FROM mf_hiring.web_push_subscription
       WHERE account_id = $1
       ORDER BY created_at DESC`,
      [actorId],
    );
    return [200, {
      vapidPublicKey: getRuntimeVapidKeys().publicKeyBase64Url,
      subscriptions: rows.map(r => ({
        id: r.id,
        accountId: r.account_id,
        endpoint: r.endpoint,
        enabled: Boolean(r.enabled),
        userAgent: r.user_agent ?? '',
        failureCount: Number(r.failure_count ?? 0),
        lastPushedAt: r.last_pushed_at ?? null,
        lastError: r.last_error ?? null,
        unsubscribedAt: r.unsubscribed_at ?? null,
        createdAt: r.created_at,
        updatedAt: r.updated_at ?? r.created_at,
      })),
    }];
  }

  if (route === 'push/subscribe' && method === 'POST') {
    const subInput = validatePushSubscriptionInput(body, {
      allowLoopbackHttp: isTestLoopbackAllowed(),
    });
    const unsubscribeToken = randomBytes(24).toString('base64url');
    const unsubscribeHash = digest(unsubscribeToken);

    const { rows: [saved] } = await client.query(
      `INSERT INTO mf_hiring.web_push_subscription (
         account_id, endpoint, p256dh, auth_secret, enabled, user_agent, unsubscribe_token_sha256, unsubscribed_at, failure_count, last_error, updated_at
       )
       VALUES ($1, $2, $3, $4, true, $5, $6, NULL, 0, NULL, pg_catalog.clock_timestamp())
       ON CONFLICT (endpoint) DO UPDATE
       SET p256dh = EXCLUDED.p256dh,
           auth_secret = EXCLUDED.auth_secret,
           enabled = true,
           user_agent = EXCLUDED.user_agent,
           unsubscribe_token_sha256 = EXCLUDED.unsubscribe_token_sha256,
           unsubscribed_at = NULL,
           failure_count = 0,
           last_error = NULL,
           updated_at = pg_catalog.clock_timestamp()
       WHERE mf_hiring.web_push_subscription.account_id = $1
       RETURNING id, account_id, endpoint, enabled, user_agent, created_at, updated_at`,
      [actorId, subInput.endpoint, subInput.p256dh, subInput.authSecret, subInput.userAgent, unsubscribeHash],
    );
    if (!saved) {
      throw new ModerationValidationError(409, 'ENDPOINT_OWNED_BY_OTHER_ACCOUNT');
    }
    return [201, {
      subscription: {
        id: saved.id,
        accountId: saved.account_id,
        endpoint: saved.endpoint,
        enabled: Boolean(saved.enabled),
        userAgent: saved.user_agent ?? '',
        createdAt: saved.created_at,
        updatedAt: saved.updated_at,
      },
      unsubscribeToken,
      vapidPublicKey: getRuntimeVapidKeys().publicKeyBase64Url,
    }];
  }

  if (route === 'push/test' && method === 'POST') {
    const requestedSubId = body.subscriptionId ? asUuid(body.subscriptionId, 'subscription_id') : null;
    const { rows: [sub] } = requestedSubId
      ? await client.query(
          'SELECT id, endpoint FROM mf_hiring.web_push_subscription WHERE id = $1 AND account_id = $2 AND enabled = true',
          [requestedSubId, actorId],
        )
      : await client.query(
          'SELECT id, endpoint FROM mf_hiring.web_push_subscription WHERE account_id = $1 AND enabled = true ORDER BY created_at DESC LIMIT 1',
          [actorId],
        );
    if (!sub) {
      throw new ModerationValidationError(404, 'PUSH_SUBSCRIPTION_NOT_FOUND');
    }
    validateTargetUrlWithLoopbackPolicy(sub.endpoint, {
      allowLoopbackHttp: isTestLoopbackAllowed(),
      codePrefix: 'PUSH_ENDPOINT',
    });

    const title = String(body.title ?? 'MAN-FUND Web Push Test').trim().slice(0, 160) || 'MAN-FUND Web Push Test';
    const messageBody = String(body.body ?? 'Your Web Push channel is active.').trim().slice(0, 500);
    const targetPath = String(body.targetPath ?? '/settings/notifications').trim().slice(0, 256);

    const { rows: [delivery] } = await client.query(
      `INSERT INTO mf_hiring.web_push_delivery (subscription_id, account_id, title, body, target_path)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING id, subscription_id AS "subscriptionId", status, title, body, target_path AS "targetPath", created_at AS "createdAt"`,
      [sub.id, actorId, title, messageBody, targetPath],
    );
    return [201, { queued: true, delivery }];
  }

  // ── 7. Local Deterministic Classifier ───────────────────────────────────────
  if (route === 'classify' && method === 'POST') {
    const result = classifyModerationTarget(body);
    return [200, result];
  }

  // ── 8. Content Flagging Queue ───────────────────────────────────────────────
  if (route === 'flags' && method === 'GET') {
    const canAdminView = (await isGovernanceOperator(client, actorId)) && (await hasFreshMfa(client, bearerHash));
    const scope = String(params.get('scope') || (canAdminView ? 'all' : 'mine')).toLowerCase();
    if (scope === 'all' && !canAdminView) {
      await requireGovernanceMfa(client, actorId, bearerHash);
    }
    const statusFilter = String(params.get('status') || '').trim().toUpperCase();
    const isGovView = scope === 'all' && canAdminView;
    const { rows } = await client.query(
      `SELECT cf.id, cf.target_type, cf.target_id, cf.reporter_id, cf.reason, cf.comment, cf.status,
              cf.assigned_reviewer_id, cf.decided_by, cf.decision_note,
              cf.classifier_label, cf.classifier_score, cf.created_at, cf.decided_at, cf.updated_at
       FROM mf_governance.content_flag cf
       WHERE ($1::boolean = true OR cf.reporter_id = $2)
         AND ($3::text = '' OR cf.status = $3::text)
         AND (
           $1::boolean = false
           OR NOT (
             (cf.target_type = 'PROFILE' AND cf.target_id = $2)
             OR (cf.target_type = 'POST' AND EXISTS (
               SELECT 1 FROM mf_community.feed_post fp
               WHERE fp.id = cf.target_id AND fp.author_id = $2
             ))
           )
         )
       ORDER BY cf.created_at DESC
       LIMIT 200`,
      [isGovView, actorId, statusFilter],
    );
    const ids = rows.flatMap(r => [
      (!isGovView || r.reporter_id === actorId) ? r.reporter_id : null,
      r.target_type === 'PROFILE' ? r.target_id : null,
    ].filter(Boolean));
    const profiles = await loadProfilesMap(client, ids);
    return [200, {
      flags: rows.map(r => formatFlagRow(r, profiles, { viewerId: actorId, redactReporter: isGovView })),
      isGovernanceView: isGovView,
    }];
  }

  if (route === 'flags/create' && method === 'POST') {
    const targetType = String(body.targetType ?? 'POST').trim().toUpperCase();
    if (!VALID_FLAG_TARGET_TYPES.includes(targetType)) {
      throw new ModerationValidationError(400, 'INVALID_FLAG_TARGET_TYPE');
    }
    const rawTarget = body.targetId ?? body.targetHandle;
    const targetId = targetType === 'PROFILE'
      ? await resolveAccountIdByHandleOrUuid(client, rawTarget, 'TARGET')
      : asUuid(rawTarget, 'target_id');
    const reason = String(body.reason ?? 'OTHER').trim().toUpperCase();
    if (!VALID_FLAG_REASONS.includes(reason)) {
      throw new ModerationValidationError(400, 'INVALID_FLAG_REASON');
    }
    const comment = String(body.comment ?? '').trim();
    if (comment.length > 1000) {
      throw new ModerationValidationError(400, 'INVALID_FLAG_COMMENT');
    }

    const classification = classifyModerationTarget({
      targetType,
      title: body.targetTitle ?? '',
      body: body.targetBody ?? comment,
      name: body.targetName ?? '',
      username: body.targetHandle ?? '',
      summary: body.targetSummary ?? comment,
    });

    const { rows: [created] } = await client.query(
      `INSERT INTO mf_governance.content_flag (
         target_type, target_id, reporter_id, reason, comment, classifier_label, classifier_score
       )
       VALUES ($1, $2::uuid, $3, $4, $5, $6, $7)
       RETURNING id, target_type, target_id, reporter_id, reason, comment, status,
                 assigned_reviewer_id, decided_by, decision_note,
                 classifier_label, classifier_score, created_at, decided_at, updated_at`,
      [targetType, targetId, actorId, reason, comment, classification.label, classification.compellingnessScore],
    );
    const profiles = await loadProfilesMap(client, [actorId, targetType === 'PROFILE' ? targetId : null].filter(Boolean));
    return [201, { flag: formatFlagRow(created, profiles), classification }];
  }

  if (route === 'flags/decide' && method === 'POST') {
    await requireGovernanceMfa(client, actorId, bearerHash);
    const flagId = asUuid(body.flagId ?? body.id, 'flag_id');
    const decision = String(body.decision ?? '').trim().toUpperCase();
    if (!['ASSIGNED', 'REMOVED', 'RETAINED', 'DISMISSED'].includes(decision)) {
      throw new ModerationValidationError(400, 'INVALID_FLAG_DECISION');
    }
    const note = String(body.note ?? body.decisionNote ?? '').trim().slice(0, 1000);
    const { rows: [row] } = await client.query(
      'SELECT mf_governance.decide_content_flag($1::bytea, $2::uuid, $3::text, $4::text) AS res',
      [bearerHash, flagId, decision, note],
    );
    return [200, { flag: row?.res ?? { id: flagId, status: decision } }];
  }

  // ── 9. Reversible Account Warnings & Independent Appeals ────────────────────
  if (route === 'warnings' && method === 'GET') {
    const canAdminView = (await isGovernanceOperator(client, actorId)) && (await hasFreshMfa(client, bearerHash));
    const filterAccount = params.get('accountId') || params.get('handle');
    const filterAccountId = filterAccount ? await resolveAccountIdByHandleOrUuid(client, filterAccount, 'ACCOUNT') : null;
    const { rows } = await client.query(
      `SELECT id, account_id, issuer_id, severity, reason, reversible, status, flag_id,
              classifier_label, classifier_score, expires_at,
              appealed_at, appeal_reason, appeal_decision, appeal_reviewer_id, appeal_review_note, appeal_reviewed_at,
              overruled_at, overruled_by, created_at
       FROM mf_governance.account_warning
       WHERE ($1::boolean = true OR account_id = $2 OR issuer_id = $2)
         AND ($3::uuid IS NULL OR account_id = $3::uuid)
       ORDER BY created_at DESC
       LIMIT 200`,
      [canAdminView, actorId, filterAccountId],
    );
    const ids = rows.flatMap(r => [r.account_id, r.issuer_id, r.appeal_reviewer_id].filter(Boolean));
    const profiles = await loadProfilesMap(client, ids);
    return [200, { warnings: rows.map(r => formatWarningRow(r, profiles)) }];
  }

  if (route === 'warnings/issue' && method === 'POST') {
    await requireGovernanceMfa(client, actorId, bearerHash);
    const rawTarget = body.accountId ?? body.targetAccountId ?? body.handle ?? body.targetHandle;
    const targetAccountId = await resolveAccountIdByHandleOrUuid(client, rawTarget, 'ACCOUNT');
    const severity = String(body.severity ?? 'LIMITED').trim().toUpperCase();
    if (!VALID_WARNING_SEVERITIES.includes(severity)) {
      throw new ModerationValidationError(400, 'INVALID_WARNING_SEVERITY');
    }
    const reason = String(body.reason ?? '').trim();
    if (reason.length < 10 || reason.length > 2000) {
      throw new ModerationValidationError(400, 'INVALID_WARNING_REASON');
    }
    const flagId = body.flagId ? asUuid(body.flagId, 'flag_id') : null;
    let expiresAt = null;
    if (body.expiresInHours !== undefined && body.expiresInHours !== null && body.expiresInHours !== '') {
      const hrs = Number(body.expiresInHours);
      if (!Number.isFinite(hrs) || hrs < 1 || hrs > 24 * 365) {
        throw new ModerationValidationError(400, 'INVALID_WARNING_EXPIRY');
      }
      expiresAt = new Date(Date.now() + hrs * 3600 * 1000).toISOString();
    } else if (body.expiresAt) {
      const ms = Date.parse(String(body.expiresAt));
      if (!Number.isFinite(ms)) throw new ModerationValidationError(400, 'INVALID_WARNING_EXPIRY');
      expiresAt = new Date(ms).toISOString();
    }

    const classifierLabel = typeof body.classifierLabel === 'string' ? body.classifierLabel.trim().slice(0, 80) : null;
    const classifierScore = body.classifierScore !== undefined && body.classifierScore !== null
      ? Number(body.classifierScore)
      : null;

    const { rows: [row] } = await client.query(
      `SELECT mf_governance.issue_account_warning(
         $1::bytea, $2::uuid, $3::text, $4::text, $5::uuid, $6::text, $7::numeric, $8::timestamptz
       ) AS res`,
      [bearerHash, targetAccountId, severity, reason, flagId, classifierLabel, classifierScore, expiresAt],
    );
    return [201, { warning: row?.res }];
  }

  if (route === 'warnings/appeal' && method === 'POST') {
    const warningId = asUuid(body.warningId ?? body.id, 'warning_id');
    const reason = String(body.reason ?? body.appealReason ?? '').trim();
    if (reason.length < 5 || reason.length > 1000) {
      throw new ModerationValidationError(400, 'INVALID_APPEAL_REASON');
    }
    const { rows: [row] } = await client.query(
      'SELECT mf_governance.appeal_account_warning($1::bytea, $2::uuid, $3::text) AS res',
      [bearerHash, warningId, reason],
    );
    return [200, { warning: row?.res }];
  }

  if (route === 'warnings/appeal/decide' && method === 'POST') {
    await requireGovernanceMfa(client, actorId, bearerHash);
    const warningId = asUuid(body.warningId ?? body.id, 'warning_id');
    const decision = String(body.decision ?? '').trim().toUpperCase();
    if (!['UPHELD', 'REVERSED'].includes(decision)) {
      throw new ModerationValidationError(400, 'INVALID_APPEAL_DECISION');
    }
    const note = String(body.note ?? body.reviewNote ?? '').trim().slice(0, 1000);
    const { rows: [row] } = await client.query(
      'SELECT mf_governance.decide_account_warning_appeal($1::bytea, $2::uuid, $3::text, $4::text) AS res',
      [bearerHash, warningId, decision, note],
    );
    return [200, { warning: row?.res }];
  }

  // ── 10. Domain Blocks & CSV Import/Export ───────────────────────────────────
  if (route === 'domain-blocks' && method === 'GET') {
    const canAdminView = (await isGovernanceOperator(client, actorId)) && (await hasFreshMfa(client, bearerHash));
    if (canAdminView) {
      const { rows: [row] } = await client.query(
        'SELECT mf_governance.list_domain_blocks_admin($1::bytea) AS blocks',
        [bearerHash],
      );
      const blocks = (Array.isArray(row?.blocks) ? row.blocks : []).map(b => ({
        domain: b.domain,
        publicDomain: b.obfuscate ? obfuscateDomain(b.domain) : b.domain,
        severity: b.severity,
        reason: b.reason,
        rejectMedia: Boolean(b.reject_media ?? b.rejectMedia),
        rejectReports: Boolean(b.reject_reports ?? b.rejectReports),
        obfuscate: Boolean(b.obfuscate),
        publicComment: b.public_comment ?? b.publicComment ?? '',
        privateComment: b.private_comment ?? b.privateComment ?? '',
        createdBy: b.created_by ?? b.createdBy ?? null,
        createdAt: b.created_at ?? b.createdAt,
        updatedAt: b.updated_at ?? b.updatedAt ?? b.created_at ?? b.createdAt,
      }));
      return [200, { blocks, isGovernanceView: true }];
    }

    const { rows } = await client.query(
      `SELECT domain, severity, reason, reject_media, reject_reports, obfuscate, public_comment, created_by, created_at, updated_at
       FROM mf_governance.domain_block
       ORDER BY domain ASC`,
    );
    const blocks = rows.map(r => {
      const displayDomain = r.obfuscate ? obfuscateDomain(r.domain) : r.domain;
      return {
        domain: displayDomain,
        publicDomain: displayDomain,
        severity: r.severity,
        reason: r.reason,
        rejectMedia: Boolean(r.reject_media),
        rejectReports: Boolean(r.reject_reports),
        obfuscate: Boolean(r.obfuscate),
        publicComment: r.public_comment ?? '',
        createdAt: r.created_at,
        updatedAt: r.updated_at ?? r.created_at,
      };
    });
    return [200, { blocks, isGovernanceView: false }];
  }

  if (route === 'domain-blocks/upsert' && method === 'POST') {
    await requireGovernanceMfa(client, actorId, bearerHash);
    const validated = validateDomainBlockInput(body);
    const { rows: [row] } = await client.query(
      "SELECT mf_governance.manage_domain_block($1::bytea, 'upsert', $2::jsonb) AS res",
      [bearerHash, JSON.stringify(validated)],
    );
    return [200, { block: row?.res }];
  }

  if (route === 'domain-blocks/delete' && method === 'POST') {
    await requireGovernanceMfa(client, actorId, bearerHash);
    const domain = normalizeDomainBlockDomain(body.domain);
    const { rows: [row] } = await client.query(
      "SELECT mf_governance.manage_domain_block($1::bytea, 'delete', $2::jsonb) AS res",
      [bearerHash, JSON.stringify({ domain })],
    );
    return [200, { deleted: true, domain, ...(row?.res ?? {}) }];
  }

  if (route === 'domain-blocks/export.csv' && method === 'GET') {
    await requireGovernanceMfa(client, actorId, bearerHash);
    const { rows: [row] } = await client.query(
      'SELECT mf_governance.list_domain_blocks_admin($1::bytea) AS blocks',
      [bearerHash],
    );
    const blocks = Array.isArray(row?.blocks) ? row.blocks : [];
    const csv = serializeCsv(
      ['domain', 'severity', 'reason', 'reject_media', 'reject_reports', 'obfuscate', 'public_comment', 'private_comment'],
      blocks.map(b => ({
        domain: b.domain,
        severity: b.severity,
        reason: b.reason,
        reject_media: Boolean(b.reject_media ?? b.rejectMedia),
        reject_reports: Boolean(b.reject_reports ?? b.rejectReports),
        obfuscate: Boolean(b.obfuscate),
        public_comment: b.public_comment ?? b.publicComment ?? '',
        private_comment: b.private_comment ?? b.privateComment ?? '',
      })),
    );
    return [200, csv, {
      'content-type': 'text/csv; charset=utf-8',
      'content-disposition': 'attachment; filename="domain-blocks.csv"',
    }];
  }

  if (route === 'domain-blocks/import.csv' && method === 'POST') {
    await requireGovernanceMfa(client, actorId, bearerHash);
    let parsedRows = [];
    if (typeof body.csv === 'string') {
      const parsed = parseCsv(body.csv, { maxRows: 1000 });
      parsedRows = parsed.rows;
    } else if (Array.isArray(body.rows)) {
      parsedRows = body.rows;
    } else {
      throw new ModerationValidationError(400, 'INVALID_CSV');
    }
    if (parsedRows.length === 0) {
      throw new ModerationValidationError(400, 'EMPTY_CSV');
    }

    const imported = [];
    for (const rawRow of parsedRows) {
      const toBool = v => v === true || String(v).trim().toLowerCase() === 'true' || String(v).trim() === '1';
      const validated = validateDomainBlockInput({
        domain: rawRow.domain,
        severity: rawRow.severity || 'silence',
        reason: rawRow.reason || 'Imported domain block',
        rejectMedia: toBool(rawRow.reject_media ?? rawRow.rejectMedia),
        rejectReports: toBool(rawRow.reject_reports ?? rawRow.rejectReports),
        obfuscate: toBool(rawRow.obfuscate),
        publicComment: rawRow.public_comment ?? rawRow.publicComment ?? '',
        privateComment: rawRow.private_comment ?? rawRow.privateComment ?? '',
      });
      await client.query(
        "SELECT mf_governance.manage_domain_block($1::bytea, 'upsert', $2::jsonb) AS res",
        [bearerHash, JSON.stringify(validated)],
      );
      imported.push(validated.domain);
    }
    return [200, { ok: true, importedCount: imported.length, domains: imported }];
  }

  // ── 11. Data Retention & Compliance Export Jobs ─────────────────────────────
  if (route === 'retention' && method === 'GET') {
    await requireGovernanceMfa(client, actorId, bearerHash);
    const { rows } = await client.query(
      `SELECT id, scope_type AS "scopeType", scope_id AS "scopeId", display_name AS "displayName",
              retention_days AS "retentionDays", enabled, updated_by AS "updatedBy", updated_at AS "updatedAt"
       FROM mf_governance.data_retention_policy
       ORDER BY scope_type ASC, display_name ASC`,
    );
    return [200, { policies: rows }];
  }

  if (route === 'retention/upsert' && method === 'POST') {
    await requireGovernanceMfa(client, actorId, bearerHash);
    const scopeType = String(body.scopeType ?? 'global').trim().toLowerCase();
    const scopeId = body.scopeId ? asUuid(body.scopeId, 'scope_id') : null;
    const displayName = String(body.displayName ?? 'Global Retention Policy').trim().slice(0, 120);
    const retentionDays = Number(body.retentionDays);
    if (!Number.isInteger(retentionDays) || retentionDays < 1 || retentionDays > 3650) {
      throw new ModerationValidationError(400, 'INVALID_RETENTION_DAYS');
    }
    const enabled = body.enabled !== undefined ? Boolean(body.enabled) : true;
    const { rows: [row] } = await client.query(
      'SELECT mf_governance.upsert_data_retention_policy($1::bytea, $2::jsonb) AS res',
      [bearerHash, JSON.stringify({ scopeType, scopeId, displayName, retentionDays, enabled })],
    );
    return [200, { policy: row?.res }];
  }

  if (route === 'compliance/jobs' && method === 'GET') {
    const canAdminView = (await isGovernanceOperator(client, actorId)) && (await hasFreshMfa(client, bearerHash));
    const { rows } = await client.query(
      `SELECT id, requested_by AS "requestedBy", scope, format, status,
              date_from AS "dateFrom", date_to AS "dateTo", keywords,
              row_count AS "rowCount", retention_days_applied AS "retentionDaysApplied",
              artifact_sha256 AS "artifactSha256", attempts, last_error AS "lastError",
              created_at AS "createdAt", completed_at AS "completedAt", expires_at AS "expiresAt"
       FROM mf_governance.compliance_export_job
       WHERE ($1::boolean = true OR requested_by = $2)
       ORDER BY created_at DESC
       LIMIT 100`,
      [canAdminView, actorId],
    );
    return [200, { jobs: rows }];
  }

  if (route === 'compliance/jobs/create' && method === 'POST') {
    const scope = String(body.scope ?? 'audit_csv').trim().toLowerCase();
    if (!VALID_COMPLIANCE_SCOPES.includes(scope)) {
      throw new ModerationValidationError(400, 'INVALID_COMPLIANCE_SCOPE');
    }
    if (scope !== 'account_archive') {
      await requireGovernanceMfa(client, actorId, bearerHash);
    }
    const format = String(body.format ?? 'csv').trim().toLowerCase();
    if (!VALID_COMPLIANCE_FORMATS.includes(format)) {
      throw new ModerationValidationError(400, 'INVALID_COMPLIANCE_FORMAT');
    }
    let dateFrom = null;
    if (body.dateFrom !== undefined && body.dateFrom !== null && String(body.dateFrom).trim() !== '') {
      const ms = Date.parse(String(body.dateFrom));
      if (!Number.isFinite(ms)) {
        throw new ModerationValidationError(400, 'INVALID_DATE_RANGE');
      }
      dateFrom = new Date(ms).toISOString();
    }
    let dateTo = null;
    if (body.dateTo !== undefined && body.dateTo !== null && String(body.dateTo).trim() !== '') {
      const ms = Date.parse(String(body.dateTo));
      if (!Number.isFinite(ms)) {
        throw new ModerationValidationError(400, 'INVALID_DATE_RANGE');
      }
      dateTo = new Date(ms).toISOString();
    }
    if (dateFrom && dateTo && Date.parse(dateTo) < Date.parse(dateFrom)) {
      throw new ModerationValidationError(400, 'INVALID_DATE_RANGE');
    }
    const keywords = String(body.keywords ?? '').trim().slice(0, 200);

    const { rows: [row] } = await client.query(
      `SELECT mf_governance.create_compliance_export_job(
         $1::bytea, $2::text, $3::text, $4::timestamptz, $5::timestamptz, $6::text
       ) AS res`,
      [bearerHash, scope, format, dateFrom, dateTo, keywords],
    );
    return [201, { job: row?.res }];
  }

  if (route === 'compliance/jobs/download' && method === 'GET') {
    const jobId = asUuid(params.get('jobId'), 'job_id');
    const { rows: [job] } = await client.query(
      `SELECT id, requested_by, scope, format, status, artifact_text, artifact_sha256
       FROM mf_governance.compliance_export_job
       WHERE id = $1`,
      [jobId],
    );
    if (!job) throw new ModerationValidationError(404, 'COMPLIANCE_JOB_NOT_FOUND');
    if (job.requested_by !== actorId) {
      await requireGovernanceMfa(client, actorId, bearerHash);
    }
    if (job.status !== 'READY' || job.artifact_text === null) {
      throw new ModerationValidationError(409, 'COMPLIANCE_JOB_NOT_READY');
    }
    const ext = job.format === 'json' ? 'json' : 'csv';
    const safeName = sanitizeContentDispositionFilename(`compliance-${job.scope}-${job.id}.${ext}`);
    return [200, String(job.artifact_text), {
      'content-type': ext === 'json' ? 'application/json; charset=utf-8' : 'text/csv; charset=utf-8',
      'content-disposition': `attachment; filename="${safeName}"`,
      'x-artifact-sha256': String(job.artifact_sha256 || ''),
    }];
  }

  // ── 12. Outbound Webhooks ───────────────────────────────────────────────────
  if (route === 'webhooks' && method === 'GET') {
    const { rows } = await client.query(
      `SELECT id, owner_id, name, target_url, event_types, secret_prefix, enabled, created_at, updated_at
       FROM mf_platform.outbound_webhook
       WHERE owner_id = $1
       ORDER BY created_at DESC
       LIMIT 100`,
      [actorId],
    );
    const { rows: deliveries } = await client.query(
      `SELECT id, webhook_id AS "webhookId", event_type AS "eventType", status, attempts,
              http_status AS "httpStatus", last_error AS "lastError",
              created_at AS "createdAt", delivered_at AS "deliveredAt"
       FROM mf_platform.outbound_webhook_delivery
       WHERE owner_id = $1
       ORDER BY created_at DESC
       LIMIT 50`,
      [actorId],
    );
    return [200, { webhooks: rows.map(formatWebhookRow), deliveries }];
  }

  if (route === 'webhooks/upsert' && method === 'POST') {
    const validated = validateWebhookInput(body, {
      allowLoopbackHttp: isTestLoopbackAllowed(),
    });
    const existingId = body.id || body.webhookId ? asUuid(body.id ?? body.webhookId, 'webhook_id') : null;
    const webhookId = existingId ?? randomUUID();
    const keyRing = createWebhookKeyRing();

    if (existingId) {
      const { rows: [cur] } = await client.query(
        'SELECT id, owner_id, hmac_secret_sha256, secret_envelope, secret_prefix FROM mf_platform.outbound_webhook WHERE id = $1 AND owner_id = $2',
        [existingId, actorId],
      );
      if (!cur) throw new ModerationValidationError(404, 'WEBHOOK_NOT_FOUND');

      let secretSha = cur.hmac_secret_sha256;
      let secretEnvelope = cur.secret_envelope;
      let secretPrefix = cur.secret_prefix;
      if (validated.secret) {
        secretSha = digest(validated.secret);
        secretEnvelope = keyRing.encrypt(validated.secret, buildWebhookAad(webhookId, actorId));
        secretPrefix = `${validated.secret.slice(0, 6)}...`;
      }

      const { rows: [updated] } = await client.query(
        `UPDATE mf_platform.outbound_webhook
         SET name = $3,
             target_url = $4,
             event_types = $5::text[],
             hmac_secret_sha256 = $6,
             secret_envelope = $7::jsonb,
             secret_prefix = $8,
             enabled = $9,
             updated_at = pg_catalog.clock_timestamp()
         WHERE id = $1 AND owner_id = $2
         RETURNING id, owner_id, name, target_url, event_types, secret_prefix, enabled, created_at, updated_at`,
        [
          existingId,
          actorId,
          validated.name,
          validated.targetUrl,
          validated.eventTypes,
          secretSha,
          secretEnvelope ? JSON.stringify(secretEnvelope) : null,
          secretPrefix,
          validated.enabled,
        ],
      );
      return [200, { webhook: formatWebhookRow(updated) }];
    }

    const plainSecret = validated.secret ?? randomBytes(24).toString('hex');
    const secretSha = digest(plainSecret);
    const secretEnvelope = keyRing.encrypt(plainSecret, buildWebhookAad(webhookId, actorId));
    const secretPrefix = `${plainSecret.slice(0, 6)}...`;

    const { rows: [inserted] } = await client.query(
      `INSERT INTO mf_platform.outbound_webhook (
         id, owner_id, name, target_url, event_types, hmac_secret_sha256, secret_envelope, secret_prefix, enabled
       )
       VALUES ($1, $2, $3, $4, $5::text[], $6, $7::jsonb, $8, $9)
       RETURNING id, owner_id, name, target_url, event_types, secret_prefix, enabled, created_at, updated_at`,
      [
        webhookId,
        actorId,
        validated.name,
        validated.targetUrl,
        validated.eventTypes,
        secretSha,
        JSON.stringify(secretEnvelope),
        secretPrefix,
        validated.enabled,
      ],
    );
    return [201, {
      webhook: formatWebhookRow(inserted),
      secret: validated.secret ? undefined : plainSecret,
    }];
  }

  if (route === 'webhooks/delete' && method === 'POST') {
    const webhookId = asUuid(body.webhookId ?? body.id, 'webhook_id');
    const { rows: [deleted] } = await client.query(
      'DELETE FROM mf_platform.outbound_webhook WHERE id = $1 AND owner_id = $2 RETURNING id',
      [webhookId, actorId],
    );
    if (!deleted) throw new ModerationValidationError(404, 'WEBHOOK_NOT_FOUND');
    return [200, { deleted: true, webhookId: deleted.id }];
  }

  if (route === 'webhooks/test' && method === 'POST') {
    const webhookId = asUuid(body.webhookId ?? body.id, 'webhook_id');
    const { rows: [hook] } = await client.query(
      'SELECT id, owner_id, target_url, event_types, enabled FROM mf_platform.outbound_webhook WHERE id = $1 AND owner_id = $2',
      [webhookId, actorId],
    );
    if (!hook) throw new ModerationValidationError(404, 'WEBHOOK_NOT_FOUND');
    validateTargetUrlWithLoopbackPolicy(hook.target_url, {
      allowLoopbackHttp: isTestLoopbackAllowed(),
      codePrefix: 'WEBHOOK_URL',
    });

    const eventType = String(body.eventType ?? hook.event_types?.[0] ?? 'moderation.test').trim();
    const payload = body.payload && typeof body.payload === 'object'
      ? body.payload
      : { event: eventType, webhookId: hook.id, synthetic: true, ts: new Date().toISOString() };

    const { rows: [delivery] } = await client.query(
      `INSERT INTO mf_platform.outbound_webhook_delivery (
         webhook_id, owner_id, event_type, payload_json
       )
       VALUES ($1, $2, $3, $4::jsonb)
       RETURNING id, webhook_id AS "webhookId", event_type AS "eventType", status, created_at AS "createdAt"`,
      [hook.id, actorId, eventType, JSON.stringify(payload)],
    );
    return [201, { queued: true, delivery }];
  }

  // ── 13. Unified Worker Health & DLQ Admin API (H3) ──────────────────────────
  if (route === 'worker/health' && method === 'GET') {
    await requireGovernanceMfa(client, actorId, bearerHash);
    const { rows: [row] } = await client.query(
      'SELECT mf_platform.get_worker_health_summary($1::bytea) AS res',
      [bearerHash],
    );
    return [200, row?.res ?? { workers: [], dlqCounts: {}, queueCounts: {}, outboxCounts: {} }];
  }

  if (route === 'worker/dlq' && method === 'GET') {
    await requireGovernanceMfa(client, actorId, bearerHash);
    const rawStatus = params.get('status');
    const status = rawStatus && rawStatus.trim() ? rawStatus.trim().toUpperCase() : null;
    if (status !== null && !['DEAD', 'REPLAYED', 'DISCARDED'].includes(status)) {
      throw new ModerationValidationError(400, 'INVALID_DLQ_STATUS');
    }
    const rawLane = params.get('lane');
    const lane = rawLane && rawLane.trim() ? rawLane.trim().toLowerCase() : null;
    if (lane !== null && !['critical', 'default', 'media', 'export', 'maintenance'].includes(lane)) {
      throw new ModerationValidationError(400, 'INVALID_WORKER_LANE');
    }
    const rawLimit = params.get('limit');
    let limit = 50;
    if (rawLimit !== null && rawLimit.trim() !== '') {
      const trimmed = rawLimit.trim();
      const parsed = Number.parseInt(trimmed, 10);
      if (!/^\d+$/.test(trimmed) || !Number.isFinite(parsed) || parsed < 1) {
        throw new ModerationValidationError(400, 'INVALID_LIMIT');
      }
      limit = Math.min(200, parsed);
    }
    const { rows: [row] } = await client.query(
      'SELECT mf_platform.list_worker_dlq($1::bytea, $2::text, $3::text, $4::integer) AS res',
      [bearerHash, status, lane, limit],
    );
    return [200, row?.res ?? { items: [], count: 0 }];
  }

  if (route === 'worker/dlq/replay' && method === 'POST') {
    await requireGovernanceMfa(client, actorId, bearerHash);
    const dlqId = asUuid(body.dlqId ?? body.id, 'dlq_id');
    const { rows: [row] } = await client.query(
      'SELECT mf_platform.replay_worker_dlq($1::bytea, $2::uuid) AS res',
      [bearerHash, dlqId],
    );
    return [200, row?.res ?? { ok: true, replayed: true }];
  }

  if (route === 'worker/dlq/discard' && method === 'POST') {
    await requireGovernanceMfa(client, actorId, bearerHash);
    const dlqId = asUuid(body.dlqId ?? body.id, 'dlq_id');
    const reason = String(body.reason ?? '').trim();
    if (reason.length > 500) {
      throw new ModerationValidationError(400, 'INVALID_DISCARD_REASON');
    }
    const { rows: [row] } = await client.query(
      'SELECT mf_platform.discard_worker_dlq($1::bytea, $2::uuid, $3::text) AS res',
      [bearerHash, dlqId, reason],
    );
    return [200, row?.res ?? { ok: true, discarded: true }];
  }

  return [404, { error: 'NOT_FOUND' }];
}
