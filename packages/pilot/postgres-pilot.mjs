import { createHash } from 'node:crypto';
import { assertWebOnlyPrivilegedSession } from '../governance/governance.mjs';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const digest = value => createHash('sha256').update(value).digest();

function mapPgError(err) {
  const msg = String(err?.message || '');
  const code = err?.code || '';
  if (msg.includes('UNAUTHORIZED')) return [401, { error: 'UNAUTHORIZED' }];
  if (msg.includes('MFA_STEP_UP_REQUIRED') || msg.includes('FORBIDDEN')) return [403, { error: msg.split('\n')[0].trim() }];
  if (msg.includes('COHORT_CLOSED') || msg.includes('SYNTHETIC_EXCLUDED_FROM_LIVE_PILOT')) return [409, { error: msg.split('\n')[0].trim() }];
  if (msg.includes('NOT_FOUND')) return [404, { error: 'NOT_FOUND' }];
  if (code === '22023' || msg.startsWith('INVALID_')) return [400, { error: msg.split('\n')[0].trim() }];
  if (code === '42501') return [403, { error: 'FORBIDDEN' }];
  return [500, { error: 'PILOT_ERROR' }];
}

/**
 * PostgreSQL RLS-backed adapter for B09 Pilot Operations, T14 Counting Engine,
 * Kill-Switch Evaluator, Recovery Receipts, and Actual Cost Ledger.
 */
export async function postgresPilot(pool, {
  route,
  method,
  body = {},
  token,
  params = new URLSearchParams(),
  headers = {},
}) {
  if (!pool) return [503, { error: 'PILOT_UNAVAILABLE' }];

  let client;
  let discard = false;
  try {
    client = await pool.connect();
    await client.query('BEGIN');
    await client.query('SET LOCAL search_path = pg_catalog, mf_pilot, mf_governance, mf_engagements, mf_opportunities, mf_identity');
    await client.query("SET LOCAL statement_timeout = '3s'");

    if (route === 'kill-switch' && method === 'GET') {
      const buildSha = String(params.get('buildSha') || process.env.MANFUND_BUILD_SHA || '3ed19fa');
      const { rows } = await client.query('SELECT mf_pilot.evaluate_pilot_kill_switch($1) AS data', [buildSha]);
      await client.query('COMMIT');
      return [rows[0].data.enrollmentPermitted ? 200 : 403, rows[0].data];
    }

    if (!token || !/^[A-Za-z0-9_-]+$/.test(token)) {
      await client.query('ROLLBACK');
      return [401, { error: 'UNAUTHORIZED' }];
    }
    const bearerHash = digest(token);
    await client.query("SELECT set_config('manfund.bearer_hash', $1, true)", [bearerHash.toString('hex')]);
    const res = await client.query('SELECT mf_engagements.require_active_actor($1) AS account_id', [bearerHash]);
    const actorId = res.rows[0].account_id;
    await client.query("SELECT set_config('manfund.account_id', $1, true)", [actorId]);

    if (route === 'overview' && method === 'GET') {
      const buildSha = String(params.get('buildSha') || process.env.MANFUND_BUILD_SHA || '3ed19fa');
      const ks = (await client.query('SELECT mf_pilot.evaluate_pilot_kill_switch($1) AS data', [buildSha])).rows[0].data;
      const cohorts = (await client.query('SELECT * FROM mf_pilot.pilot_cohort ORDER BY created_at DESC LIMIT 10')).rows;
      const snapshots = (await client.query('SELECT * FROM mf_pilot.pilot_score_snapshot ORDER BY computed_at DESC LIMIT 20')).rows;
      const costs = (await client.query('SELECT * FROM mf_pilot.pilot_cost_entry ORDER BY recorded_at DESC LIMIT 30')).rows;
      const recoveries = (await client.query('SELECT * FROM mf_pilot.pilot_recovery_check ORDER BY checked_at DESC LIMIT 10')).rows;
      const totalMonthlyInr = costs.reduce((acc, c) => acc + Number(c.monthly_cost_inr || 0), 0);
      await client.query('COMMIT');
      return [200, { killSwitch: ks, cohorts, snapshots, costs, totalMonthlyInr, recoveries }];
    }

    // All mutating pilot controls require privileged web session + fresh MFA (MF-123).
    const mfaRes = await client.query(`
      SELECT EXISTS (
        SELECT FROM mf_identity.session s
        JOIN mf_identity.mfa_assertion m ON m.session_id = s.id AND m.account_id = s.account_id
        WHERE s.token_sha256 = $1 AND s.revoked_at IS NULL AND m.revoked_at IS NULL
          AND m.verified_at BETWEEN clock_timestamp() - interval '5 minutes' AND clock_timestamp()
          AND m.expires_at > clock_timestamp() AND m.amr && ARRAY['totp', 'otp', 'mfa']
      ) AS ok
    `, [bearerHash]);
    const privCheck = assertWebOnlyPrivilegedSession({
      hasFreshMfa: Boolean(mfaRes.rows[0]?.ok),
      isPrivilegedSession: headers['x-mf-privileged-session'] === '1',
      clientHeader: headers['x-client'] || headers['x-mf-client-surface'],
    });
    if (!privCheck.allowed) {
      await client.query('SELECT mf_governance.log_privileged_deny($1, $2)', [actorId, `pilot/${route}:${privCheck.reason}`]);
      await client.query('COMMIT');
      return [403, { error: privCheck.reason }];
    }

    if (route === 'cohorts' && method === 'POST') {
      const { rows } = await client.query(
        'SELECT mf_pilot.create_cohort($1, $2, $3, $4::timestamptz, $5::timestamptz) AS data',
        [bearerHash, String(body.name || 'Pilot Cohort 1'), String(body.buildSha || '3ed19fa'), body.observationStartUtc, body.observationEndUtc]
      );
      await client.query('COMMIT');
      return [201, { cohort: rows[0].data }];
    }

    if (route === 'cohorts/enroll' && method === 'POST') {
      if (!UUID_RE.test(body.cohortId || '') || !UUID_RE.test(body.projectId || '')) return [400, { error: 'INVALID_ID' }];
      const { rows } = await client.query(
        'SELECT mf_pilot.enroll_production($1, $2::uuid, $3::uuid, $4::bool) AS data',
        [bearerHash, body.cohortId, body.projectId, Boolean(body.isSynthetic)]
      );
      await client.query('COMMIT');
      return [201, rows[0].data];
    }

    if (route === 'cohorts/freeze' && method === 'POST') {
      if (!UUID_RE.test(body.cohortId || '')) return [400, { error: 'INVALID_COHORT_ID' }];
      const { rows } = await client.query('SELECT mf_pilot.freeze_cohort($1, $2::uuid) AS data', [bearerHash, body.cohortId]);
      await client.query('COMMIT');
      return [200, { cohort: rows[0].data }];
    }

    if (route === 'cohorts/reversal' && method === 'POST') {
      if (!UUID_RE.test(body.cohortId || '') || !UUID_RE.test(body.engagementId || '')) return [400, { error: 'INVALID_ID' }];
      const { rows } = await client.query(
        'SELECT mf_pilot.record_adjudication_reversal($1, $2::uuid, $3::uuid, $4) AS data',
        [bearerHash, body.cohortId, body.engagementId, String(body.reason || '')]
      );
      await client.query('COMMIT');
      return [201, { reversal: rows[0].data }];
    }

    if (route === 'cohorts/score' && method === 'POST') {
      if (!UUID_RE.test(body.cohortId || '')) return [400, { error: 'INVALID_COHORT_ID' }];
      const { rows } = await client.query('SELECT mf_pilot.compute_pilot_score($1, $2::uuid) AS data', [bearerHash, body.cohortId]);
      await client.query('COMMIT');
      return [200, rows[0].data];
    }

    if (route === 'recovery-checks' && method === 'POST') {
      const { rows } = await client.query(
        'SELECT mf_pilot.record_recovery_check($1, $2::int, $3::bool, $4) AS data',
        [bearerHash, Number(body.measuredRtoMs || 0), Boolean(body.tombstonesVerified), String(body.notes || '')]
      );
      await client.query('COMMIT');
      return [201, { recoveryCheck: rows[0].data }];
    }

    if (route === 'costs' && method === 'POST') {
      const { rows } = await client.query(
        'SELECT mf_pilot.record_cost_entry($1, $2, $3, $4::numeric, $5, $6::date) AS data',
        [bearerHash, String(body.serviceName || ''), String(body.tier || 'Free'), Number(body.monthlyCostInr || 0), String(body.freeLimitNote || ''), body.expiryDate || null]
      );
      await client.query('COMMIT');
      return [201, { cost: rows[0].data }];
    }

    await client.query('ROLLBACK');
    return [404, { error: 'ROUTE_NOT_FOUND' }];
  } catch (err) {
    try { await client?.query('ROLLBACK'); } catch { discard = true; }
    return mapPgError(err);
  } finally {
    client?.release(discard);
  }
}
