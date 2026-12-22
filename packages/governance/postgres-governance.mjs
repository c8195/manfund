import { createHash } from 'node:crypto';
import {
  checkRateLimitBucketKey,
  evaluateCohortBudget,
  generateReceiptCode,
  normalizeReceiptHash,
} from './governance.mjs';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const digest = value => createHash('sha256').update(value).digest();

function mapPgError(err) {
  const msg = String(err?.message || '');
  const code = err?.code || '';
  if (msg.includes('UNAUTHORIZED')) return [401, { error: 'UNAUTHORIZED' }];
  if (msg.includes('PRIVILEGED_CAPABILITY_REQUIRED') || msg.includes('MFA_STEP_UP_REQUIRED') || msg.includes('FORBIDDEN')) return [403, { error: msg.split('\n')[0].trim() }];
  if (msg.includes('APPEAL_WINDOW_EXPIRED') || msg.includes('APPEAL_STATE_CONFLICT')) return [409, { error: msg.split('\n')[0].trim() }];
  if (code === '23503') return [409, { error: 'GATE_NOT_CONFIGURED' }];
  if (msg.includes('NOT_FOUND')) return [404, { error: 'NOT_FOUND' }];
  if (code === '22023' || msg.startsWith('INVALID_')) return [400, { error: msg.split('\n')[0].trim() }];
  if (code === '42501') return [403, { error: 'FORBIDDEN' }];
  return [500, { error: 'GOVERNANCE_ERROR' }];
}

/**
 * PostgreSQL RLS-backed adapter for B08:
 * Privacy rights (MF-013/176), rolling-window rate limits (MF-016),
 * independent whistleblower queue (MF-055/151/183), moderation appeals (MF-056),
 * web-only privileged surface (MF-123), leak/incident response (MF-149/174),
 * cohort budgets (MF-178), beta release gate (MF-182), and public transparency (MF-183).
 */
export async function postgresGovernance(pool, {
  route,
  method,
  body = {},
  token,
  params = new URLSearchParams(),
  headers = {},
  remoteIp = '127.0.0.1',
}) {
  if (!pool) return [503, { error: 'GOVERNANCE_UNAVAILABLE' }];

  let client;
  let discard = false;
  try {
    client = await pool.connect();
    await client.query('BEGIN');
    await client.query('SET LOCAL search_path = pg_catalog, mf_governance, mf_engagements, mf_hiring, mf_opportunities, mf_profile, mf_identity');
    await client.query("SET LOCAL statement_timeout = '3s'");

    // Public endpoints (no auth required): transparency policies, anonymous whistleblower report & receipt lookup, beta gate check
    if (route === 'transparency' && method === 'GET') {
      const { rows } = await client.query('SELECT policy_key, version, title, body_md, contact_route, published_at FROM mf_governance.transparency_policy ORDER BY policy_key, version DESC');
      await client.query('COMMIT');
      return [200, { policies: rows }];
    }

    if (route === 'release/check' && method === 'GET') {
      const buildSha = String(params.get('buildSha') || process.env.MANFUND_BUILD_SHA || 'd4aa0d3');
      const { rows } = await client.query('SELECT mf_governance.check_beta_gate($1) AS data', [buildSha]);
      await client.query('COMMIT');
      return [rows[0].data.enrollmentOpen ? 200 : 403, rows[0].data];
    }

    if (route === 'whistleblower/lookup' && method === 'POST') {
      const hash = normalizeReceiptHash(body.receiptCode);
      const { rows } = await client.query('SELECT mf_governance.lookup_whistleblower_receipt($1) AS data', [hash]);
      await client.query('COMMIT');
      return [rows[0].data.found ? 200 : 404, rows[0].data];
    }

    // Resolve optional/required authenticated session
    let actorId = null;
    let bearerHash = null;
    if (token && /^[A-Za-z0-9_-]+$/.test(token)) {
      bearerHash = digest(token);
      await client.query("SELECT set_config('manfund.bearer_hash', $1, true)", [bearerHash.toString('hex')]);
      const res = await client.query('SELECT mf_engagements.require_active_actor($1) AS account_id', [bearerHash]);
      actorId = res.rows[0].account_id;
      await client.query("SELECT set_config('manfund.account_id', $1, true)", [actorId]);
    }

    // Whistleblower report filing works both anonymously AND signed-in (MF-055 / MF-151 / MF-183)
    if (route === 'whistleblower/report' && method === 'POST') {
      const summary = String(body.summary || '').trim();
      if (summary.length < 10) return [400, { error: 'INVALID_SUMMARY' }];
      const category = String(body.category || 'OTHER').toUpperCase();
      const accused = body.accusedAccountId && UUID_RE.test(body.accusedAccountId) ? body.accusedAccountId : null;
      const projectId = body.projectId && UUID_RE.test(body.projectId) ? body.projectId : null;
      const receipt = generateReceiptCode();
      const { rows } = await client.query(
        'SELECT mf_governance.file_whistleblower_report($1, $2::uuid, $3::uuid, $4::uuid, $5, $6) AS data',
        [receipt.hash, actorId, accused, projectId, category, summary]
      );
      await client.query('COMMIT');
      return [201, { ...rows[0].data, receiptCode: receipt.code }];
    }

    // Every remaining route requires active authentication
    if (!actorId || !bearerHash) {
      await client.query('ROLLBACK');
      return [401, { error: 'UNAUTHORIZED' }];
    }

    // MF-016: Server-side rolling-window rate limit check (works without edge proxy!)
    if (route === 'rate-limit/check' && method === 'POST') {
      const keys = checkRateLimitBucketKey({ bucket: body.bucket || 'challenge', accountId: actorId, ip: remoteIp });
      const acctLimit = Math.max(1, Math.min(200, Number(body.accountLimit || 3)));
      const netLimit = Math.max(acctLimit, Math.min(500, Number(body.networkLimit || 30)));
      const windowSec = Math.max(10, Math.min(3600, Number(body.windowSeconds || 60)));

      const aRes = await client.query('SELECT mf_governance.check_rate_limit($1, $2, $3::int, $4::int) AS data', [keys.bucket, keys.accountKey, acctLimit, windowSec]);
      const nRes = await client.query('SELECT mf_governance.check_rate_limit($1, $2, $3::int, $4::int) AS data', [keys.bucket, keys.networkKey, netLimit, windowSec]);
      await client.query('COMMIT');
      if (!aRes.rows[0].data.allowed) {
        return [429, { error: 'RATE_LIMITED', scope: 'ACCOUNT', retryAfterSeconds: aRes.rows[0].data.retryAfterSeconds }];
      }
      if (!nRes.rows[0].data.allowed) {
        return [429, { error: 'RATE_LIMITED', scope: 'NETWORK', retryAfterSeconds: nRes.rows[0].data.retryAfterSeconds }];
      }
      return [200, { allowed: true, remainingAccount: aRes.rows[0].data.remaining, remainingNetwork: nRes.rows[0].data.remaining }];
    }

    // MF-013: Privacy requests (EXPORT / WITHDRAW_SHARING / DELETE_ACCOUNT)
    if (route === 'privacy/requests' && method === 'GET') {
      const reqs = await client.query('SELECT id, kind, status, export_payload, note, version, created_at, completed_at FROM mf_governance.privacy_request ORDER BY created_at DESC');
      const policies = await client.query('SELECT * FROM mf_governance.retention_policy ORDER BY evidence_class');
      const cases = await client.query('SELECT * FROM mf_governance.evidence_retention_case ORDER BY created_at DESC');
      await client.query('COMMIT');
      return [200, { requests: reqs.rows, retentionPolicies: policies.rows, retentionCases: cases.rows }];
    }

    if (route === 'privacy/requests' && method === 'POST') {
      const kind = String(body.kind || '').toUpperCase();
      const { rows } = await client.query('SELECT mf_governance.create_privacy_request($1, $2, $3) AS data', [bearerHash, kind, String(body.note || '')]);
      await client.query('COMMIT');
      return [201, { request: rows[0].data }];
    }

    if (route === 'privacy/export/complete' && method === 'POST') {
      if (!UUID_RE.test(body.requestId || '')) return [400, { error: 'INVALID_REQUEST_ID' }];
      const { rows } = await client.query('SELECT mf_governance.complete_privacy_export($1, $2::uuid) AS data', [bearerHash, body.requestId]);
      await client.query('COMMIT');
      return [200, { request: rows[0].data }];
    }

    // MF-176: Retention 7-day appeal hold / purge
    if (route === 'privacy/retention' && method === 'POST') {
      if (!UUID_RE.test(body.caseId || '')) return [400, { error: 'INVALID_CASE_ID' }];
      const { rows } = await client.query('SELECT mf_governance.manage_retention_case($1, $2::uuid, $3) AS data', [bearerHash, body.caseId, String(body.action || '').toUpperCase()]);
      await client.query('COMMIT');
      return [200, { retentionCase: rows[0].data }];
    }

    // MF-056: User can file moderation appeal without privileged session
    if (route === 'moderation/appeal' && method === 'POST') {
      if (!UUID_RE.test(body.actionId || '')) return [400, { error: 'INVALID_ACTION_ID' }];
      const { rows } = await client.query('SELECT mf_governance.file_moderation_appeal($1, $2::uuid, $3) AS data', [bearerHash, body.actionId, String(body.reason || '')]);
      await client.query('COMMIT');
      return [201, { appeal: rows[0].data }];
    }

    // MF-178: Budget read (any auth user)
    if (route === 'budget' && method === 'GET') {
      const { rows } = await client.query('SELECT * FROM mf_governance.cohort_budget_state WHERE id = 1');
      await client.query('COMMIT');
      return [200, { budget: rows[0], ...evaluateCohortBudget(rows[0]) }];
    }

    // Capabilities probe (shows real server-side admin_capability grants + fresh MFA)
    if (route === 'capabilities' && method === 'GET') {
      const { rows } = await client.query('SELECT mf_governance.my_capabilities($1) AS data', [bearerHash]);
      await client.query('COMMIT');
      return [200, rows[0].data];
    }

    // MF-123 FIX: NEVER trust client-supplied x-mf-privileged-session or x-client headers!
    // Every privileged RPC below enforces DB-backed mf_profile.admin_capability('governance') + fresh MFA.
    const capRes = await client.query('SELECT mf_governance.my_capabilities($1) AS data', [bearerHash]);
    const myCaps = capRes.rows[0].data;
    if (!myCaps.hasFreshMfa || !myCaps.capabilities.includes('governance')) {
      const reason = headers['x-client'] && String(headers['x-client']).toLowerCase() === 'web'
        ? 'SPOOFED_WEB_HEADER_DENIED'
        : !myCaps.hasFreshMfa ? 'MFA_STEP_UP_REQUIRED' : 'PRIVILEGED_CAPABILITY_REQUIRED';
      await client.query('SELECT mf_governance.log_privileged_deny($1, $2)', [actorId, `${route}:${reason}`]);
      await client.query('COMMIT');
      return [403, { error: reason }];
    }

    if (route === 'whistleblower/queue' && method === 'GET') {
      const { rows } = await client.query('SELECT mf_governance.list_whistleblower_queue($1) AS data', [bearerHash]);
      await client.query('COMMIT');
      return [200, { reports: rows[0].data }];
    }

    if (route === 'moderation/cases' && method === 'GET') {
      const { rows } = await client.query('SELECT mf_governance.list_moderation_cases($1) AS data', [bearerHash]);
      await client.query('COMMIT');
      return [200, rows[0].data];
    }

    if (route === 'incidents' && method === 'GET') {
      const { rows } = await client.query('SELECT mf_governance.list_incidents($1) AS data', [bearerHash]);
      await client.query('COMMIT');
      return [200, { incidents: rows[0].data }];
    }

    if (route === 'incidents/resolve' && method === 'POST') {
      if (!UUID_RE.test(body.incidentId || '')) return [400, { error: 'INVALID_INCIDENT_ID' }];
      const { rows } = await client.query(
        'SELECT mf_governance.resolve_incident($1, $2::uuid, $3, $4) AS data',
        [bearerHash, body.incidentId, String(body.status || 'CLOSED').toUpperCase(), String(body.attributionStatus || 'REVIEWED_NO_BAN').toUpperCase()]
      );
      await client.query('COMMIT');
      return [200, { incident: rows[0].data }];
    }

    if (route === 'moderation/hide' && method === 'POST') {
      if (!UUID_RE.test(body.targetId || '')) return [400, { error: 'INVALID_TARGET_ID' }];
      const { rows } = await client.query(
        'SELECT mf_governance.create_moderation_action($1, $2, $3::uuid, $4::int, $5, $6) AS data',
        [bearerHash, String(body.targetType || 'OPPORTUNITY').toUpperCase(), body.targetId, Number(body.targetRevision || 1), String(body.reason || ''), body.classifierSuggestion || null]
      );
      await client.query('COMMIT');
      return [201, { action: rows[0].data }];
    }

    if (route === 'moderation/appeal/decide' && method === 'POST') {
      if (!UUID_RE.test(body.appealId || '')) return [400, { error: 'INVALID_APPEAL_ID' }];
      const { rows } = await client.query(
        'SELECT mf_governance.decide_moderation_appeal($1, $2::uuid, $3, $4) AS data',
        [bearerHash, body.appealId, String(body.decision || '').toUpperCase(), String(body.note || '')]
      );
      await client.query('COMMIT');
      if (rows[0].data?.denied) return [403, { error: rows[0].data.reason }];
      return [200, rows[0].data];
    }

    if (route === 'incidents/leak' && method === 'POST') {
      const projectId = body.projectId && UUID_RE.test(body.projectId) ? body.projectId : null;
      const { rows } = await client.query(
        'SELECT mf_governance.open_leak_incident($1, $2, $3, $4, $5::uuid, $6) AS data',
        [bearerHash, String(body.severity || 'HIGH').toUpperCase(), String(body.dataCategory || 'VAULT_PREVIEW'), body.watermarkAlias || null, projectId, String(body.summary || '')]
      );
      await client.query('COMMIT');
      return [201, { incident: rows[0].data }];
    }

    if (route === 'budget' && method === 'POST') {
      const { rows } = await client.query(
        'SELECT mf_governance.update_cohort_budget($1, $2::int, $3::int, $4::bigint, $5::int, $6::numeric) AS data',
        [bearerHash, body.invitations ?? null, body.sessions ?? null, body.storageBytes ?? null, body.backlog ?? null, body.remainingBudgetInr ?? null]
      );
      await client.query('COMMIT');
      return [200, rows[0].data];
    }

    if (route === 'release/gate' && method === 'POST') {
      const { rows } = await client.query(
        'SELECT mf_governance.configure_release_gate($1, $2, $3::bool, $4, $5) AS data',
        [bearerHash, String(body.buildSha || ''), Boolean(body.enrollmentEnabled), String(body.rollbackOwner || 'Founder'), String(body.notes || '')]
      );
      await client.query('COMMIT');
      return [200, { gate: rows[0].data }];
    }

    if (route === 'release/approve' && method === 'POST') {
      const { rows } = await client.query('SELECT mf_governance.approve_release($1, $2, $3) AS data', [bearerHash, String(body.buildSha || ''), String(body.roleLabel || 'Security Reviewer')]);
      await client.query('COMMIT');
      return [200, rows[0].data];
    }

    if (route === 'release/revoke' && method === 'POST') {
      if (!UUID_RE.test(body.reviewerId || '')) return [400, { error: 'INVALID_REVIEWER_ID' }];
      const { rows } = await client.query('SELECT mf_governance.revoke_release_approval($1, $2, $3::uuid) AS data', [bearerHash, String(body.buildSha || ''), body.reviewerId]);
      await client.query('COMMIT');
      return [200, rows[0].data];
    }

    await client.query('ROLLBACK');
    return [404, { error: 'ROUTE_NOT_FOUND' }];
  } catch (err) {
    try { await client?.query('ROLLBACK'); } catch { discard = true; }
    return mapPgError(err);
  } finally {
    // Validation returns also pass here; never return an open transaction to pg.
    try { await client?.query('ROLLBACK'); } catch { discard = true; }
    client?.release(discard);
  }
}
