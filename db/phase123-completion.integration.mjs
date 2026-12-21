import test from 'node:test';
import assert from 'node:assert/strict';
import { localPostgres } from './local-postgres.mjs';
import { startApi } from '../apps/api/dist/bootstrap.js';
import { checkB04Browser } from './b04-browser.mjs';
import { randomBytes } from 'node:crypto';
import { read } from './disposable.mjs';

test('opening plans preserve agreements, reviewed qualifications are reusable, recovery revokes every old session', async t => {
  const db = await localPostgres(t, { auth: true });
  let api = await startApi({ port: 0, authPool: db.authPool });
  t.after(() => api.close());
  t.after(() => db.pool.end());
  async function call(path, token, body, expected = 200) {
    const response = await fetch(await api.getUrl() + '/api/v1/' + path, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { 'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}), ...(path==='auth/oidc/local-login' ? {'x-mf-bridge-secret':process.env.OIDC_BRIDGE_SECRET} : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const result = await response.json();
    assert.equal(response.status, expected, path + ' ' + (result.error ?? ''));
    return result;
  }
  const accounts = [];
  for (const name of ['owner', 'candidate', 'reviewer', 'outsider']) {
    const registration = await call('auth/register', null, { issuer: 'https://idp.synthetic.invalid/realms/manfund',
      audience: 'manfund-web-synthetic', subject: 'completion-' + name, email: name + '@example.invalid' }, 201);
    accounts.push({ id: registration.account.accountId, token: registration.session.token });
  }
  const [owner, candidate, reviewer, outsider] = accounts;
  await api.close(); db.stop();
  db.sql(`UPDATE mf_identity.account SET email_verified_at=now(),phone_verified_at=now(),age_eligible=true;
    INSERT INTO mf_profile.handle_reservation(account_id,handle_canonical) VALUES ${accounts.map((account,index)=>`('${account.id}','completion${index}')`).join(',')};
    INSERT INTO mf_profile.person_profile(account_id,stage_name,bio) VALUES ${accounts.map((account,index)=>`('${account.id}','Completion ${index}','Synthetic fixture')`).join(',')};
    INSERT INTO mf_profile.admin_capability(account_id,capability,starts_at,expires_at) VALUES('${reviewer.id}','opportunities',now()-interval '1 minute',now()+interval '1 hour');
    INSERT INTO mf_identity.mfa_assertion(id,account_id,session_id,issuer,subject,audience,amr,verified_at,expires_at)
    SELECT gen_random_uuid(),account_id,id,issuer,subject,audience,ARRAY['totp'],now()-interval '1 second',now()+interval '5 minutes' FROM mf_identity.session WHERE account_id='${reviewer.id}';
    INSERT INTO mf_identity.review_case(id,sensitivity,subject_id,assigned_officer_id,purpose,grant_expires_at,trace_id)
    VALUES('completion-case','NORMAL','${candidate.id}','${reviewer.id}','review',now()+interval '1 hour','synthetic-completion');
    INSERT INTO mf_identity.officer_grant(case_id,account_id,purpose,starts_at,expires_at)
    VALUES('completion-case','${reviewer.id}','review',now()-interval '1 minute',now()+interval '1 hour');
    INSERT INTO mf_profile.badge(id,account_id,tier,issuer,scope,expires_at,disclosure,verification_source)
    VALUES(gen_random_uuid(),'${candidate.id}','PERSONAL_IDENTITY','synthetic-case','identity',now()+interval '1 hour','Synthetic fixture','synthetic-completion'),
    (gen_random_uuid(),'${outsider.id}','PERSONAL_IDENTITY','synthetic-case','identity',now()+interval '1 hour','Synthetic fixture','synthetic-completion');`);
  db.start(); api = await startApi({ port: 0, authPool: db.authPool });
  const project = await call('opportunities/projects', owner.token, { title: 'Completion film', format: 'short', region: 'Hyderabad', primaryLanguage: 'telugu' }, 201);
  await call('opportunities/admin/review', reviewer.token, { action: 'APPROVE_PROJECT', projectId: project.id, expectedVersion: project.version, evidenceRef: 'synthetic-source' });
  async function opening(title, craftId='cinematographer') {
    const result = await call('opportunities/create', owner.token, { projectId: project.id, craftId, title,
      engagementType: 'CONTRACT', payStatus: 'PAID', currency: 'INR', amountMin: 100, amountMax: 200, payBasis: 'DAY' }, 201);
    await call('opportunities/transition', owner.token, { opportunityId: result.id, nextStatus: 'REVIEW', expectedVersion: 1 });
    await call('opportunities/transition', owner.token, { opportunityId: result.id, nextStatus: 'PUBLISHED', expectedVersion: 2 });
    return result;
  }
  const opp = await opening('Director of photography');
  const planBody = { opportunityId: opp.id, expectedVersion: 0, closingAt:new Date(Date.now()+86400000).toISOString(), rounds: [{ title: 'Craft interview', evaluatorId: owner.id, optional: false }] };
  await call('hiring/plans', outsider.token, planBody, 404);
  const plan = await call('hiring/plans', owner.token, planBody, 201);
  assert.equal(plan.version, 1);
  const assessment=await call('opportunities/assessments/tasks',owner.token,{opportunityId:opp.id,craftId:'cinematographer',title:'Provisional lighting study',durationMinutes:15},201);
  await call('hiring/applications/submit',outsider.token,{opportunityId:opp.id,qualifyingBasis:'PROVISIONAL_PENDING_REVIEW'},403);
  await call('opportunities/assessments/attempt',outsider.token,{taskId:assessment.id,submissionSummary:'Submitted synthetic study pending independent expert review'},201);
  const provisional=await call('hiring/applications/submit',outsider.token,{opportunityId:opp.id,qualifyingBasis:'PROVISIONAL_PENDING_REVIEW'},201);
  assert.equal(provisional.qualifyingBasis,'PROVISIONAL_PENDING_REVIEW');
  assert.equal((await call('hiring/applications',owner.token)).applications.find(item=>item.id===provisional.id).qualifyingBasis,'PROVISIONAL_PENDING_REVIEW');
  const claim = await call('hiring/qualifications/claim', candidate.token, { kind: 'ASSESSMENT', craftId: 'cinematographer', title: 'Independent camera assessment' }, 201);
  const review = { qualificationId: claim.id, caseId: 'completion-case', action: 'APPROVE', sourceRef: 'synthetic-issuer-check', validUntil: new Date(Date.now() + 86400000).toISOString() };
  await call('hiring/qualifications/review', candidate.token, review, 403);
  await call('hiring/qualifications/review', outsider.token, review, 403);
  await call('hiring/qualifications/review', reviewer.token, review);
  const restricted=await db.authPool.connect();
  try {
    await restricted.query('BEGIN');
    await restricted.query("SELECT set_config('manfund.account_id',$1,true)",[candidate.id]);
    await assert.rejects(restricted.query("UPDATE mf_hiring.qualification SET status='VERIFIED' WHERE id=$1",[claim.id]),{code:'42501'});
  } finally { await restricted.query('ROLLBACK'); restricted.release(); }
  const application = await call('hiring/applications/submit', candidate.token, { opportunityId: opp.id, qualifyingBasis: 'ASSESSMENT_PASS', coverNote: 'Reviewed qualification' }, 201);
  const agreed = await call('hiring/plans/agreement?applicationId=' + application.id, candidate.token);
  assert.equal(agreed.planVersion, 1);
  const changed = await call('hiring/plans', owner.token, { ...planBody, expectedVersion: 1, rounds: [...planBody.rounds, { title: 'Panel discussion', evaluatorId: owner.id, optional: true }] }, 201);
  assert.equal(changed.version, 2);
  await call('hiring/plans', owner.token, { ...planBody, expectedVersion: 1 }, 409);
  assert.equal((await call('hiring/plans/agreement?applicationId=' + application.id, candidate.token)).planVersion, 1);
  await call('hiring/plans/migrate', candidate.token, { applicationId: application.id, expectedRevision: 1, planVersion: 2, notice: 'New optional panel' }, 403);
  await call('hiring/plans/migrate', owner.token, { applicationId: application.id, expectedRevision: 1, planVersion: 2, notice: '' }, 400);
  await call('hiring/plans/migrate', owner.token, { applicationId: application.id, expectedRevision: 1, planVersion: 2, notice: 'New optional panel' });
  const migrated = await call('hiring/plans/agreement?applicationId=' + application.id, candidate.token);
  assert.equal(migrated.planVersion, 2); assert.equal(migrated.history.length, 2);
  assert.equal(migrated.history[0].rounds.length, 1);
  await call('hiring/plans/migrate',owner.token,{applicationId:application.id,expectedRevision:1,planVersion:2,notice:'Stale concurrent migration'},409);
  await call('hiring/plans/agreement?applicationId=' + application.id, outsider.token, undefined, 404);
  const second = await opening('Second photography opening');
  await call('hiring/plans',owner.token,{...planBody,opportunityId:second.id,closingAt:new Date(Date.now()+1000).toISOString()},201);
  await new Promise(resolve=>setTimeout(resolve,1100));
  const closed=await call('hiring/applications/submit',candidate.token,{opportunityId:second.id,qualifyingBasis:'ASSESSMENT_PASS'},409);
  assert.equal(closed.error,'OPPORTUNITY_CLOSED');
  await call('hiring/plans',owner.token,{...planBody,opportunityId:second.id,expectedVersion:1,closingAt:new Date(Date.now()+86400000).toISOString()},201);
  const reused = await call('hiring/applications/submit', candidate.token, { opportunityId: second.id, qualifyingBasis: 'ASSESSMENT_PASS' }, 201);
  assert.notEqual(reused.id,application.id);
  const wrongCraft = await opening('Editing position','editor');
  await call('hiring/applications/submit',candidate.token,{opportunityId:wrongCraft.id,qualifyingBasis:'ASSESSMENT_PASS'},403);
  await call('hiring/qualifications/review', reviewer.token, { ...review, action: 'REVOKE' });
  const third=await opening('Third photography opening');
  await call('hiring/applications/submit', candidate.token, { opportunityId: third.id, qualifyingBasis: 'ASSESSMENT_PASS' }, 403);
  const expired=await call('hiring/qualifications/claim',candidate.token,{kind:'ASSESSMENT',craftId:'cinematographer',title:'Short-lived qualification'},201);
  await call('hiring/qualifications/review',reviewer.token,{...review,qualificationId:expired.id,validUntil:new Date(Date.now()+1000).toISOString()});
  await new Promise(resolve=>setTimeout(resolve,1100));
  await call('hiring/applications/submit',candidate.token,{opportunityId:third.id,qualifyingBasis:'ASSESSMENT_PASS'},403);
  if(process.env.STUDIO_PYTHON) await checkB04Browser(await api.getUrl(),owner.token,reviewer.token,{script:'tools/phase123-browser.py',payload:{candidateToken:candidate.token,opportunityId:opp.id,applicationId:application.id}});
  await call('opportunities/drafts',candidate.token,{opportunityId:third.id,coverNote:'Private interrupted draft',qualifyingBasis:'ASSESSMENT_PASS'});
  const beforeResume=await call('hiring/applications',candidate.token);
  const previousToken=candidate.token;
  await call('auth/session/revoke',candidate.token,{deviceId:'registration'});
  const previousEnvironment={};
  for(const key of ['OIDC_ISSUER','OIDC_CLIENT_ID','OIDC_BRIDGE_SECRET']) previousEnvironment[key]=process.env[key];
  t.after(()=>{for(const [key,value] of Object.entries(previousEnvironment)) if(value===undefined)delete process.env[key];else process.env[key]=value;});
  process.env.OIDC_ISSUER='https://idp.synthetic.invalid/realms/manfund';
  process.env.OIDC_CLIENT_ID='manfund-web-synthetic';
  process.env.OIDC_BRIDGE_SECRET=randomBytes(32).toString('base64url');
  const login={issuer:process.env.OIDC_ISSUER,audience:process.env.OIDC_CLIENT_ID,subject:'completion-candidate',email:'candidate@example.invalid',emailVerified:true};
  const resumed=await call('auth/oidc/local-login',null,login);
  candidate.token=resumed.session.token;
  assert.equal(resumed.account.stage,'READY');
  await call('opportunities/drafts',previousToken,{opportunityId:third.id,coverNote:'Stale write'},401);
  const savedDrafts=await call('opportunities/drafts',candidate.token);
  assert.equal(savedDrafts.drafts[0].coverNote,'Private interrupted draft');
  assert.equal((await call('opportunities/drafts',outsider.token)).drafts.length,0);
  assert.equal((await call('hiring/applications',candidate.token)).applications.length,beforeResume.applications.length);
  const anotherDevice=await call('auth/oidc/local-login',null,login);
  const reset = await call('auth/session/revoke-all', candidate.token, {});
  assert.equal(reset.revoked, true);
  await call('auth/me', candidate.token, undefined, 401);
  await call('auth/me',anotherDevice.session.token,undefined,401);
  assert.equal((await call('auth/me', owner.token)).accountId, owner.id);
  // Simulate a pre-plan application in this disposable database, then replay the
  // additive migration twice. A later round edit cannot rewrite the backfill.
  await api.close(); db.stop();
  db.sql(`INSERT INTO mf_hiring.application(id,opportunity_id,project_id,owner_id,applicant_id,qualifying_basis,cover_note,status)
    VALUES('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','${third.id}','${project.id}','${owner.id}','${outsider.id}','PROVISIONAL_PENDING_REVIEW','Legacy fixture','SUBMITTED');
    INSERT INTO mf_hiring.interview_round(id,application_id,owner_id,applicant_id,round_number,title,interviewer_label,status,coordinator_id)
    VALUES('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','${owner.id}','${outsider.id}',1,'Original legacy round','Owner','PLANNED','${owner.id}');`);
  db.sql(read('migrations/0030_phase123_completion.sql'));
  db.sql("UPDATE mf_hiring.interview_round SET title='Later edit' WHERE id='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';");
  db.sql(read('migrations/0030_phase123_completion.sql'));
  assert.match(db.sql("SELECT rounds->0->>'title' AS preserved FROM mf_hiring.application_plan WHERE application_id='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';"),/Original legacy round/);
  db.start(); api=await startApi({port:0,authPool:db.authPool});
});
