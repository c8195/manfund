import { createHash } from 'node:crypto';
import { assertConsentNoBiometric, buildEpkExport, classifyExpenseAnomaly } from './prodops.mjs';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const digest = value => createHash('sha256').update(value).digest();

function mapPgError(err) {
  const msg = String(err?.message || '');
  const code = err?.code || '';
  if (msg.includes('UNAUTHORIZED')) return [401, { error: 'UNAUTHORIZED' }];
  if (msg.includes('SELF_APPROVAL_DENIED') || msg.includes('DISTINCT_SECOND_APPROVER') || msg.includes('FORBIDDEN') || code === '42501') {
    return [403, { error: msg.split('\n')[0].trim() }];
  }
  if (msg.includes('NOT_FOUND')) return [404, { error: 'NOT_FOUND' }];
  if (code === '23505') return [409, { error: 'CONFLICT' }];
  if (code === '22023' || msg.includes('INVALID_') || msg.includes('BIOMETRICS_') || msg.includes('CONSENT_')) {
    return [400, { error: msg.split('\n')[0].trim() }];
  }
  return [500, { error: 'PRODOPS_ERROR' }];
}

export async function postgresProdops(pool, { route, method, body = {}, token, params = new URLSearchParams() }) {
  if (!pool) return [503, { error: 'PRODOPS_UNAVAILABLE' }];
  let client;
  let discard = false;
  try {
    client = await pool.connect();
    await client.query('BEGIN');
    await client.query('SET LOCAL search_path = pg_catalog, mf_prodops, mf_orgs, mf_engagements, mf_opportunities, mf_identity');
    await client.query("SET LOCAL statement_timeout = '3s'");

    if (!token || !/^[A-Za-z0-9_-]+$/.test(token)) { await client.query('ROLLBACK'); return [401, { error: 'UNAUTHORIZED' }]; }
    const bearerHash = digest(token);
    await client.query("SELECT set_config('manfund.bearer_hash', $1, true)", [bearerHash.toString('hex')]);
    const actorId = (await client.query('SELECT mf_engagements.require_active_actor($1) AS account_id', [bearerHash])).rows[0].account_id;
    await client.query("SELECT set_config('manfund.account_id', $1, true)", [actorId]);

    if (route === 'baseline' && method === 'POST') {
      const projectId = String(body.projectId ?? '');
      if (!UUID_RE.test(projectId)) { await client.query('ROLLBACK'); return [400, { error: 'INVALID_ID' }]; }
      const phase = String(body.phase ?? 'PRODUCTION_LOCKED').toUpperCase();
      const { rows } = await client.query(
        `INSERT INTO mf_prodops.production_baseline(project_id, owner_id, phase, baseline_label, locked_at, snapshot)
         VALUES ($1,$2,$3,$4,CASE WHEN $3='PRODUCTION_LOCKED' THEN clock_timestamp() ELSE NULL END,$5::jsonb) RETURNING *`,
        [projectId, actorId, phase, String(body.label ?? 'Lock v1').trim(), JSON.stringify(body.snapshot ?? {})],
      );
      await client.query('INSERT INTO mf_prodops.activity_event(project_id, actor_id, event_type, summary) VALUES ($1,$2,$3,$4)',
        [projectId, actorId, 'BASELINE_SAVED', `Baseline ${rows[0].baseline_label} (${phase})`]);
      await client.query('COMMIT');
      return [201, rows[0]];
    }

    if (route === 'autosave' && method === 'POST') {
      const key = String(body.resourceKey ?? '').trim();
      if (key.length < 2) { await client.query('ROLLBACK'); return [400, { error: 'INVALID_KEY' }]; }
      const cur = (await client.query('SELECT version FROM mf_prodops.draft_autosave WHERE account_id=$1 AND resource_key=$2 FOR UPDATE', [actorId, key])).rows[0];
      if (cur && Number.isInteger(body.expectedVersion) && cur.version !== body.expectedVersion) {
        await client.query('ROLLBACK'); return [409, { error: 'AUTOSAVE_VERSION_CONFLICT' }];
      }
      const { rows } = await client.query(
        `INSERT INTO mf_prodops.draft_autosave(account_id, resource_key, content, version) VALUES ($1,$2,$3::jsonb,1)
         ON CONFLICT (account_id, resource_key) DO UPDATE SET content=EXCLUDED.content, version=draft_autosave.version+1, updated_at=clock_timestamp()
         RETURNING *`,
        [actorId, key, JSON.stringify(body.content ?? {})],
      );
      await client.query('COMMIT');
      return [200, rows[0]];
    }

    if (route === 'budgets' && method === 'POST') {
      const projectId = String(body.projectId ?? '');
      if (!UUID_RE.test(projectId)) { await client.query('ROLLBACK'); return [400, { error: 'INVALID_ID' }]; }
      const { rows } = await client.query(
        `INSERT INTO mf_prodops.budget_line(project_id, owner_id, department, category, planned_amount, currency)
         VALUES ($1,$2,$3,$4,$5,$6) RETURNING *`,
        [projectId, actorId, String(body.department ?? 'GENERAL'), String(body.category ?? 'MISC'), Number(body.plannedAmount ?? 0), String(body.currency ?? 'INR')],
      );
      await client.query('COMMIT');
      return [201, rows[0]];
    }

    if (route === 'expenses' && method === 'POST') {
      const projectId = String(body.projectId ?? '');
      if (!UUID_RE.test(projectId)) { await client.query('ROLLBACK'); return [400, { error: 'INVALID_ID' }]; }
      const budgetLineId = body.budgetLineId && UUID_RE.test(String(body.budgetLineId)) ? String(body.budgetLineId) : null;
      let planned = null;
      if (budgetLineId) {
        planned = (await client.query('SELECT planned_amount FROM mf_prodops.budget_line WHERE id=$1', [budgetLineId])).rows[0]?.planned_amount ?? null;
      }
      const anomaly = classifyExpenseAnomaly(body.amount, planned);
      const receiptHash = createHash('sha256').update(String(body.receiptRef ?? 'synthetic-receipt')).digest('hex');
      const { rows } = await client.query(
        `INSERT INTO mf_prodops.expense_claim(project_id, budget_line_id, claimant_id, description, amount, currency, receipt_sha256, anomaly_review_flag)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,
        [projectId, budgetLineId, actorId, String(body.description ?? '').trim(), Number(body.amount), String(body.currency ?? 'INR'), receiptHash, anomaly],
      );
      await client.query('COMMIT');
      return [201, rows[0]];
    }

    if (route === 'expenses/approve' && method === 'POST') {
      const claimId = String(body.claimId ?? '');
      const stage = Number(body.stage);
      if (!UUID_RE.test(claimId) || ![1, 2].includes(stage)) { await client.query('ROLLBACK'); return [400, { error: 'INVALID_APPROVAL' }]; }
      const { rows } = await client.query('SELECT mf_prodops.approve_expense_claim($1,$2,$3) AS data', [bearerHash, claimId, stage]);
      await client.query('COMMIT');
      return [200, rows[0].data];
    }

    if (route === 'attendance' && method === 'POST') {
      assertConsentNoBiometric({ consentOptIn: body.consentOptIn, biometricRequested: body.biometricRequested });
      const projectId = String(body.projectId ?? '');
      if (!UUID_RE.test(projectId)) { await client.query('ROLLBACK'); return [400, { error: 'INVALID_ID' }]; }
      const { rows } = await client.query(
        `INSERT INTO mf_prodops.attendance_checkin(project_id, account_id, shoot_date, consent_opt_in, check_in_note)
         VALUES ($1,$2,$3::date,true,$4) RETURNING *`,
        [projectId, actorId, String(body.shootDate ?? new Date().toISOString().slice(0, 10)), String(body.note ?? '').trim()],
      );
      await client.query('COMMIT');
      return [201, rows[0]];
    }

    if (route === 'lookbook' && method === 'POST') {
      const projectId = String(body.projectId ?? '');
      if (!UUID_RE.test(projectId)) { await client.query('ROLLBACK'); return [400, { error: 'INVALID_ID' }]; }
      const { rows } = await client.query(
        'INSERT INTO mf_prodops.lookbook_item(project_id, owner_id, title, embed_url, rights_note) VALUES ($1,$2,$3,$4,$5) RETURNING *',
        [projectId, actorId, String(body.title ?? '').trim(), String(body.embedUrl ?? '').trim(), String(body.rightsNote ?? 'Reference embed only').trim()],
      );
      await client.query('COMMIT');
      return [201, rows[0]];
    }

    if (route === 'epk' && method === 'GET') {
      const projectId = String(params.get('projectId') ?? '');
      if (!UUID_RE.test(projectId)) { await client.query('ROLLBACK'); return [400, { error: 'INVALID_ID' }]; }
      const proj = (await client.query('SELECT title FROM mf_opportunities.project WHERE id=$1 AND owner_id=$2', [projectId, actorId])).rows[0];
      if (!proj) { await client.query('ROLLBACK'); return [404, { error: 'NOT_FOUND' }]; }
      const baselines = (await client.query('SELECT * FROM mf_prodops.production_baseline WHERE project_id=$1', [projectId])).rows;
      const lookbook = (await client.query('SELECT * FROM mf_prodops.lookbook_item WHERE project_id=$1', [projectId])).rows;
      const verifiedCredits = (await client.query('SELECT * FROM mf_orgs.public_project_crew_credits WHERE project_id=$1', [projectId])).rows;
      await client.query('COMMIT');
      return [200, buildEpkExport({ projectTitle: proj.title, baselines, lookbook, verifiedCredits })];
    }

    if (route === 'graph' && method === 'GET') {
      const projectId = String(params.get('projectId') ?? '');
      if (!UUID_RE.test(projectId)) { await client.query('ROLLBACK'); return [400, { error: 'INVALID_ID' }]; }
      const timeline = (await client.query('SELECT * FROM mf_prodops.activity_event WHERE project_id=$1 ORDER BY created_at DESC LIMIT 50', [projectId])).rows;
      await client.query('COMMIT');
      return [200, { nodes: [{ id: projectId, type: 'PROJECT' }], timeline }];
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
