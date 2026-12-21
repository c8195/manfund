import { randomUUID } from 'node:crypto';

export async function completionRoutes(client, { route, method, body, params, id }, fail) {
  const one = async (sql, args) => (await client.query(sql, args)).rows[0];
  if (route === 'plans' && method === 'GET') {
    const plan = await one('SELECT version,rounds,closing_at AS "closingAt" FROM mf_hiring.opening_plan WHERE opportunity_id=$1 ORDER BY version DESC LIMIT 1', [params.get('opportunityId')]);
    return [200, plan ?? { version: 0, rounds: [] }];
  }
  if (route === 'plans' && method === 'POST') {
    const opening = await one(`SELECT o.id,o.project_id,p.owner_id FROM mf_opportunities.opportunity o JOIN mf_opportunities.project p ON p.id=o.project_id WHERE o.id=$1 FOR UPDATE OF o`, [body.opportunityId]);
    if (!opening || opening.owner_id !== id) return fail('OPPORTUNITY_NOT_FOUND', 404);
    const rounds = body.rounds;
    if (!Number.isInteger(body.expectedVersion) || body.expectedVersion < 0 || !Array.isArray(rounds) || rounds.length < 1 || rounds.length > 12) return fail('INVALID_OPENING_PLAN', 400);
    const normalized = [];
    for (const round of rounds) {
      if (!round || typeof round.title !== 'string' || !round.title.trim() || round.title.length > 160 || typeof round.evaluatorId !== 'string' || (round.optional !== undefined && typeof round.optional !== 'boolean')) return fail('INVALID_OPENING_PLAN', 400);
      if (round.evaluatorId !== id && !(await one("SELECT mf_hiring.is_active_delegate($1,$2,'COORDINATOR') AS ok", [opening.project_id, round.evaluatorId]))?.ok) return fail('EVALUATOR_PERMISSION_REQUIRED', 403);
      if (round.requiredTaskId && !(await one('SELECT id FROM mf_assessments.assessment_task WHERE id=$1 AND opportunity_id=$2', [round.requiredTaskId, opening.id]))) return fail('INVALID_REQUIRED_TEST', 400);
      normalized.push({ title: round.title.trim(), evaluatorId: round.evaluatorId, optional: round.optional === true, ...(round.requiredTaskId ? { requiredTaskId: round.requiredTaskId } : {}) });
    }
    await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1,87030))', [opening.id]);
    const latest = await one('SELECT version,closing_at FROM mf_hiring.opening_plan WHERE opportunity_id=$1 ORDER BY version DESC LIMIT 1', [opening.id]) ?? {version:0,closing_at:null};
    if (latest.version !== body.expectedVersion) return fail('PLAN_VERSION_CONFLICT', 409);
    const closing = body.closingAt === undefined ? latest.closing_at : body.closingAt === null ? null : new Date(body.closingAt);
    if (closing !== null && (!Number.isFinite(closing.getTime()) || closing.getTime()<=Date.now())) return fail('INVALID_DEADLINE',400);
    const saved = await one('INSERT INTO mf_hiring.opening_plan(opportunity_id,version,owner_id,rounds,closing_at) VALUES($1,$2,$3,$4,$5) RETURNING version,rounds,closing_at AS "closingAt"', [opening.id, latest.version + 1, id, JSON.stringify(normalized),closing]);
    return [201, saved];
  }
  if (route === 'plans/agreement' && method === 'GET') {
    const { rows } = await client.query('SELECT revision,plan_version,rounds,closing_at,notice,created_at FROM mf_hiring.application_plan WHERE application_id=$1 ORDER BY revision', [params.get('applicationId')]);
    if (!rows.length) return fail('APPLICATION_NOT_FOUND', 404);
    const history = rows.map(row => ({ revision: row.revision, planVersion: row.plan_version, rounds: row.rounds, closingAt: row.closing_at, notice: row.notice, createdAt: row.created_at.getTime() }));
    return [200, { ...history.at(-1), history }];
  }
  if (route === 'plans/migrate' && method === 'POST') {
    const app = await one('SELECT owner_id FROM mf_hiring.application WHERE id=$1', [body.applicationId]);
    if (!app) return fail('APPLICATION_NOT_FOUND', 404);
    if (app.owner_id !== id) return fail('FORBIDDEN', 403);
    if (!Number.isInteger(body.expectedRevision) || !Number.isInteger(body.planVersion) || body.planVersion < 1 || typeof body.notice !== 'string' || body.notice.trim().length < 5 || body.notice.length > 400) return fail('PLAN_NOTICE_REQUIRED', 400);
    const saved = await one('SELECT mf_hiring.bind_application_plan($1,$2,$3,$4) AS agreement', [body.applicationId, body.expectedRevision, body.planVersion, body.notice.trim()]);
    return [200, saved.agreement];
  }
  if (route === 'qualifications' && method === 'GET') {
    if (params.get('caseId')) return [200, { qualifications: (await one('SELECT mf_hiring.list_case_qualifications($1) AS items', [params.get('caseId')])).items }];
    const { rows } = await client.query('SELECT id,kind,craft_id AS "craftId",title,status,valid_until AS "validUntil",version FROM mf_hiring.qualification WHERE account_id=$1 ORDER BY title,id', [id]);
    return [200, { qualifications: rows }];
  }
  if (route === 'qualifications/claim' && method === 'POST') {
    if (!['IDENTITY', 'TRAINING', 'ASSESSMENT'].includes(body.kind) || typeof body.title !== 'string' || !body.title.trim() || body.title.length > 160 || (body.kind === 'ASSESSMENT' && !body.craftId)) return fail('INVALID_QUALIFICATION', 400);
    if (body.craftId && !(await one('SELECT id FROM mf_profile.taxonomy_node WHERE id=$1 AND NOT retired', [body.craftId]))) return fail('INVALID_CRAFT', 400);
    const saved = await one('INSERT INTO mf_hiring.qualification(id,account_id,kind,craft_id,title) VALUES($1,$2,$3,$4,$5) RETURNING id,status', [randomUUID(), id, body.kind, body.craftId || null, body.title.trim()]);
    return [201, saved];
  }
  if (route === 'qualifications/review' && method === 'POST') {
    if (!['APPROVE','REVOKE'].includes(body.action)) return fail('INVALID_ACTION',400);
    if (body.action === 'APPROVE' && (!body.validUntil || !Number.isFinite(new Date(body.validUntil).getTime()) || new Date(body.validUntil).getTime() <= Date.now())) return fail('QUALIFICATION_EVIDENCE_REQUIRED',400);
    const result = await one('SELECT mf_hiring.review_qualification($1,$2,$3,$4,$5) AS result', [body.qualificationId, body.caseId, body.action, body.sourceRef || null, body.validUntil || null]);
    return [200, result.result];
  }
  return null;
}

export async function snapshotOpeningPlan(client, applicationId) {
  await client.query('SELECT mf_hiring.bind_application_plan($1,0,NULL,NULL)', [applicationId]);
}
