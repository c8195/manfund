import sharp from 'sharp';
import { processNextUpload } from '../packages/uploads/postgres-worker.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';
import { startApi } from '../apps/api/dist/bootstrap.js';
import { read } from './disposable.mjs';
import { localPostgres } from './local-postgres.mjs';

test('AT-B04-PG profile API persists handles, profiles, and portfolio items in PostgreSQL across restart with RLS', async t => {
  const db = await localPostgres(t, { auth: true });
  let app;
  const open = async () => {
    app = await startApi({ port: 0, authPool: db.authPool });
  };
  await open();
  t.after(() => app.close());
  t.after(() => db.pool.end());

  const call = async (path, body, token, expected) => {
    const res = await fetch(await app.getUrl() + '/api/v1/' + path, {
      method: body ? 'POST' : 'GET',
      headers: { 'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    const json = await res.json();
    assert.equal(res.status, expected, `${path} -> ${json.error || res.status}`);
    return json;
  };

  const spec = await call('profile/openapi.json',null,null,200);
  for (const route of ['create','portfolio','me','onboarding/resume']) assert.ok(spec.paths['/api/v1/profile/' + route]);
  for (const route of ['availability','skills','block','credential','badge']) assert.ok(spec.paths['/api/v1/profile/' + route]);
  await call('profile/create', null, null, 405);
  // Register two synthetic accounts via real B03 auth API
  const regA = await call('auth/register', {
    issuer: 'https://idp.synthetic.invalid/realms/manfund',
    audience: 'manfund-web-synthetic',
    subject: 'b04-a',
    email: 'b04a@example.invalid',
  }, null, 201);
  const regB = await call('auth/register', {
    issuer: 'https://idp.synthetic.invalid/realms/manfund',
    audience: 'manfund-web-synthetic',
    subject: 'b04-b',
    email: 'b04b@example.invalid',
  }, null, 201);
  const tokA = regA.session.token;
  const tokB = regB.session.token;
  await call('profile/availability', { city:'Hyderabad', workMode:'ON_SITE', timezone:'Asia/Kolkata', intervals:[{start:'09:00',end:'18:00'}] }, tokA, 200);
  await call('profile/skills', { craftIds:['sound'], languages:['Telugu','English','Telugu'] }, tokA, 200);
  await call('profile/credential', { title:'Synthetic diploma' }, tokA, 201);
  await call('profile/badge', { tier:'PERSONAL_IDENTITY', issuer:'synthetic-review', scope:'identity', expiresAt:Date.now()+60000 }, tokA, 403);
  await assert.rejects(db.authPool.query('INSERT INTO mf_profile.badge DEFAULT VALUES'), { code: '42501' });
  await call('profile/block', { blockedId:regB.account.accountId }, tokA, 200);
  await call('profile/availability', { city:'Pune', workMode:'REMOTE', timezone:'Asia/Kolkata', intervals:[] }, tokB, 200);
  await call('profile/availability', { accountId:regB.account.accountId, city:'Pune', workMode:'REMOTE', timezone:'Asia/Kolkata', intervals:[] }, tokA, 403);

  // Unauthenticated profile write fails closed (401)
  await call('profile/handles/reserve', { handle: 'CinemaCraft' }, null, 401);

  await call('profile/create', { stageName: 'blocked' }, tokA, 403);
  const help = await call('profile/help/case', { correlationId: 'ref', narrative: 'private' }, tokA, 201);
  assert.equal(help.narrative, null);
  const report = await call('profile/safety/report', { reporterId: 'forged', reportedId: regB.account.accountId }, tokA, 201);
  assert.equal(report.reporterId, regA.account.accountId);
  for (const reg of [regA, regB]) {
    const token = reg.session.token;
    await call('auth/email/verify', { token: reg.challenge.token }, token, 200);
    const purpose = 'REGISTRATION';
    const { code } = await call('auth/otp/issue', { phone: '+910000000001', purpose }, token, 201);
    await call('auth/otp/verify', { code, purpose }, token, 200);
    const consents = ['terms_of_service','privacy_notice'].map(purpose => ({ purpose, granted: true, noticeVersion: '2026-12-v1' }));
    await call('auth/consent', { isAdultConfirmed: true, ageYears: 17, consents }, token, 200);
    await call('profile/create', { stageName: 'blocked' }, token, 403);
    await call('auth/consent', { isAdultConfirmed: true, ageYears: 25, consents }, token, 200);
  }
  await call('profile/onboarding/step', { step: 'craft', data: { isStaff: true } }, tokA, 403);
  await call('profile/onboarding/step', { step: 'craft', data: { craftId: 'unknown-craft' } }, tokA, 400);
  await call('profile/onboarding/step', { step: 'craft', data: { craftId: '' } }, tokA, 400);
  await call('profile/onboarding/step', { step: 'craft', data: { craftId: 'sound' } }, tokA, 200);
  await call('profile/onboarding/step', { step: 'credits', skip: true }, tokA, 200);
  await call('profile/create', { stageName: 'x', links: ['javascript:alert(1)'] }, tokA, 400);
  // Reserve canonical handle -> case-variant conflict returns 409
  const h1 = await call('profile/handles/reserve', { handle: 'CinemaCraft' }, tokA, 201);
  assert.equal(h1.handle, 'cinemacraft');
  await call('profile/handles/reserve', { handle: 'cinemacraft' }, tokB, 409);

  // Save profile with private legal name + public stage name
  await call('profile/create', {
    stageName: 'Priya DP (ప్రియ)',
    legalName: 'SECRET LEGAL NAME',
    pronouns: null,
    bio: 'Director of photography.',
    visibility: { bio: 'PUBLIC' },
  }, tokA, 201);

  // A rights declaration never clears a scan.
  const item = await call('profile/portfolio', {
    title: 'Night Reel 2026',
    rightsDeclared: true, scanStatus: 'CLEAN', previewAllowed: true,
  }, tokA, 201);
  assert.ok(item.id);
  assert.equal(item.scanStatus, 'PENDING');
  assert.equal(item.previewAllowed, false);

  await call('profile/portfolio', { title: 'invalid', rightsDeclared: true, png: 'eA==' }, tokA, 400);
  const png = (await sharp({ create: { width: 2, height: 3, channels: 3, background: 'blue' } }).png().toBuffer()).toString('base64');
  const held = await call('profile/portfolio', { title: 'held', rightsDeclared: true, png }, tokA, 201);
  assert.equal(held.scanStatus, 'PENDING');
  assert.equal(held.quarantined, true);
  await assert.rejects(db.authPool.query('SELECT * FROM mf_uploads.media_object'), { code: '42501' });
  const publicPath = 'profile/public?accountId=' + regA.account.accountId;
  assert.equal((await call(publicPath, null, null, 200)).portfolioCount, 0);
  await assert.rejects(db.authPool.query('UPDATE mf_profile.portfolio_item SET preview_allowed=true'), { code: '42501' });
  assert.equal((await db.authPool.query('SELECT * FROM mf_profile.portfolio_item')).rowCount, 0);
  assert.equal((await processNextUpload(db.workerPool, async () => 'UNAVAILABLE')).status, 'PENDING_SCAN');
  assert.equal((await call(publicPath, null, null, 200)).portfolioCount, 0);
  assert.equal((await processNextUpload(db.workerPool)).status, 'CLEARED');
  assert.equal((await processNextUpload(db.workerPool)).status, 'IDLE');
  assert.equal((await call(publicPath, null, null, 200)).portfolioCount, 1);
  const published = await call(publicPath,null,null,200);
  assert.equal(published.json.portfolio.length,1);
  assert.match(published.json.portfolio[0].previewDataUrl,/^data:image\/png;base64,/);
  const processed = (await db.workerPool.query('SELECT derivative_bytes,metadata_stripped FROM mf_uploads.media_object')).rows[0];
  assert.ok(processed.derivative_bytes.length > 0);
  assert.equal(processed.metadata_stripped, true);
  const crossOwner = await db.authPool.connect();
  try {
    await crossOwner.query('BEGIN');
    await crossOwner.query("SELECT set_config('manfund.account_id',$1,true)",[regB.account.accountId]);
    await assert.rejects(crossOwner.query(`INSERT INTO mf_uploads.media_object(id,owner_id,bucket,object_key,original_sha256,byte_size,portfolio_id)
      VALUES(gen_random_uuid(),$1,'QUARANTINE','cross-owner',repeat('a',64),1,$2)`,[regB.account.accountId,item.id]),{code:'23503'});
    await crossOwner.query('ROLLBACK');
  } finally { crossOwner.release(); }
  db.stop();
  assert.match(db.sql("SELECT (count(*)=1 AND bool_and(bucket='QUARANTINE' AND scan_status='CLEARED' AND byte_size=octet_length(private_bytes))) AS ok FROM mf_uploads.media_object;"), /ok = "t"/);
  db.sql(read('migrations/0009_b04_profile_access.sql'));
  db.sql('GRANT INSERT ON mf_profile.badge TO mf_auth;');
  db.sql(read('migrations/0014_b04_processing_review.sql'));
  db.sql(read('migrations/0014_b04_processing_review.sql'));
  db.sql("UPDATE mf_profile.portfolio_item SET scan_status='CLEAN',preview_allowed=true WHERE title='Night Reel 2026'; UPDATE mf_profile.portfolio_item SET scan_status='FLAGGED' WHERE title='held';");
  db.start();
  // Restart NestJS API -> verify persistence in PostgreSQL
  await app.close();
  await open();

  const pub = await call('profile/public?accountId=' + regA.account.accountId, null, tokA, 200);
  await assert.rejects(db.authPool.query('INSERT INTO mf_profile.badge DEFAULT VALUES'), { code:'42501' });
  assert.equal(pub.json.stageName, 'Priya DP (ప్రియ)');
  assert.equal(pub.json.bio, 'Director of photography.');
  assert.ok(!JSON.stringify(pub).includes('SECRET LEGAL NAME'));
  assert.equal(pub.handle, 'cinemacraft');
  assert.equal(pub.portfolioCount, 1);

  // Account B cannot read Account A's private profile via owner route
  await call('profile/me', null, tokB, 404);
  const meA = await call('profile/me', null, tokA, 200);
  assert.equal(meA.legalName, 'SECRET LEGAL NAME');
  assert.equal(meA.portfolio.length, 2);
  assert.equal(meA.availability.city, 'Hyderabad');
  assert.equal(meA.skills.craftIds[0], 'sound');
  assert.equal(meA.credentials.length, 1);
  assert.equal(meA.badges.length, 0);
  const review = tier => ({ caseId:'badge-review',action:'ISSUE',tier,scope:'identity',expiresAt:Date.now()+600000,verificationSource:'synthetic-proof' });
  await call('profile/badge/review',review('PERSONAL_IDENTITY'),tokA,403);
  db.stop();
  db.sql(`INSERT INTO mf_identity.review_case(id,sensitivity,subject_id,assigned_officer_id,purpose,grant_expires_at,trace_id)
    VALUES('badge-review','NORMAL','${regA.account.accountId}','${regB.account.accountId}','review',now()+interval '10 minutes','synthetic-badge');
    INSERT INTO mf_identity.officer_grant(case_id,account_id,purpose,starts_at,expires_at)
    VALUES('badge-review','${regB.account.accountId}','review',now()-interval '1 minute',now()+interval '10 minutes');`);
  db.start();
  await call('profile/badge/review',review('PERSONAL_IDENTITY'),tokB,403);
  db.stop();
  db.sql(`INSERT INTO mf_identity.mfa_assertion(id,account_id,session_id,issuer,subject,audience,amr,verified_at,expires_at)
      SELECT gen_random_uuid(),account_id,id,issuer,subject,audience,ARRAY['totp'],now(),now()+interval '5 minutes'
      FROM mf_identity.session WHERE account_id='${regB.account.accountId}';`);
  db.start();
  const personal = await call('profile/badge/review',review('PERSONAL_IDENTITY'),tokB,200);
  const org = await call('profile/badge/review',review('ORG_REPRESENTATION'),tokB,200);
  assert.equal((await call('profile/me',null,tokA,200)).badges.length,2);
  assert.equal((await call(publicPath,null,null,200)).json.badges.length,2);
  assert.doesNotMatch(JSON.stringify(await call(publicPath,null,null,200)),/synthetic-proof/);
  db.stop();
  db.sql(`UPDATE mf_profile.badge SET expires_at=now()-interval '1 second' WHERE id='${org.badgeId}';`);
  db.start();
  assert.deepEqual((await call('profile/me',null,tokA,200)).badges.map(b=>b.tier),['PERSONAL_IDENTITY']);
  assert.deepEqual((await call(publicPath,null,null,200)).json.badges.map(b=>b.tier),['PERSONAL_IDENTITY']);
  await call('profile/badge/review',{caseId:'badge-review',action:'REVOKE',badgeId:personal.badgeId},tokA,403);
  await call('profile/badge/review',{caseId:'badge-review',action:'REVOKE',badgeId:personal.badgeId},tokB,200);
  assert.equal((await call('profile/me',null,tokA,200)).badges.length,0);
  await assert.rejects(db.authPool.query('UPDATE mf_profile.badge_review_event SET action=action'), { code:'42501' });
  db.stop();
  assert.match(db.sql('SELECT count(*) AS decisions FROM mf_profile.badge_review_event;'), /decisions = "3"/);
  db.sql("UPDATE mf_identity.officer_grant SET expires_at=now()-interval '1 second' WHERE case_id='badge-review';");
  db.start();
  await call('profile/badge/review',review('PERSONAL_IDENTITY'),tokB,403);
  assert.equal(meA.blockedAccounts.length, 1);
  assert.ok(meA.uploadBytes > 0);
  assert.equal(meA.uploadQuotaBytes, 10485760);

  // Public shareable handle lookup (/u/[handle]) works unauthenticated with zero private leakage
  const byHandle = await call('profile/public?handle=CinemaCraft', null, null, 200);
  assert.equal(byHandle.handle, 'cinemacraft');
  assert.equal(byHandle.json.stageName, 'Priya DP (ప్రియ)');
  assert.ok(!JSON.stringify(byHandle).includes('SECRET LEGAL NAME'));
  await call('profile/public?handle=nonexistent999', null, null, 404);
  // Blocked account B cannot resolve A via handle either
  await call('profile/public?handle=cinemacraft', null, tokB, 404);

  // Handle rename enforces 30-day cooldown, retires old handle after cooldown
  await call('profile/handles/rename', { newHandle: 'priyadp2' }, tokA, 409);
  db.stop();
  db.sql("UPDATE mf_profile.handle_reservation SET last_renamed_at = now() - interval '31 days' WHERE handle_canonical = 'cinemacraft';");
  db.start();
  await app.close();
  await open();
  const renamed = await call('profile/handles/rename', { newHandle: 'PriyaDP2' }, tokA, 200);
  assert.equal(renamed.handle, 'priyadp2');
  assert.equal(renamed.previousHandle, 'cinemacraft');
  await call('profile/handles/reserve', { handle: 'cinemacraft' }, tokB, 409);
  // Restore canonical handle for remaining assertions
  db.stop();
  db.sql("DELETE FROM mf_profile.retired_handle WHERE handle_canonical='cinemacraft'; UPDATE mf_profile.handle_reservation SET handle_canonical='cinemacraft', last_renamed_at=now() WHERE handle_canonical='priyadp2';");
  db.start();
  await app.close();
  await open();

  // 0011 craft taxonomy (11 departments / 55 roles) & private-by-default per-craft details
  const tax = await call('profile/taxonomy', null, null, 200);
  assert.equal(tax.departments.length, 11);
  assert.equal(tax.total, 55);
  const dpSearch = await call('profile/taxonomy?department=camera_dit&q=dp', null, null, 200);
  assert.equal(dpSearch.crafts[0].id, 'cinematographer');
  await assert.rejects(db.authPool.query("INSERT INTO mf_profile.taxonomy_node(id,label) VALUES ('bad','Bad')"), { code: '42501' });

  // Non-legacy persona allowed, invalid persona rejected
  await call('profile/create', { stageName: 'Priya DP', activePersona: 'not_a_real_craft' }, tokA, 400);
  await call('profile/create', { stageName: 'Priya DP (ప్రియ)', activePersona: 'cinematographer', bio: 'Director of photography.', visibility: { bio: 'PUBLIC' } }, tokA, 201);

  // Save DP department fields with only cameraSystems public (dayRateNotes MUST stay private)
  await call('profile/crafts/details', { craftId: 'cinematographer', attributes: { homeAddress: 'Secret' } }, tokA, 400);
  const savedCraft = await call('profile/crafts/details', {
    craftId: 'cinematographer',
    attributes: { cameraSystems: ['ARRI Alexa Mini LF'], dayRateNotes: 'PRIVATE RATE NOTE' },
    publicFields: ['cameraSystems'],
  }, tokA, 200);
  assert.deepEqual(savedCraft.publicAttributes, { cameraSystems: ['ARRI Alexa Mini LF'] });
  const pubWithCraft = await call(publicPath, null, tokA, 200);
  assert.equal(pubWithCraft.crafts.length, 1);
  assert.doesNotMatch(JSON.stringify(pubWithCraft), /PRIVATE RATE NOTE/);
  const ownerCrafts = await call('profile/crafts/details', null, tokA, 200);
  assert.equal(ownerCrafts.crafts[0].attributes.dayRateNotes, 'PRIVATE RATE NOTE');
  assert.equal((await call('profile/crafts/details', null, tokB, 200)).crafts.length, 0);
  const resume = await call('profile/onboarding/resume', null, tokA, 200);
  assert.equal(resume.craftId, 'sound');
  assert.deepEqual(resume.skippedSteps, ['credits']);
  assert.equal(resume.isStaff, false);
  await call('profile/create', { stageName: 'New', bio: 'PRIVATE BIO' }, tokA, 201);
  for (const [bearer, expected] of [[null,200],[tokB,404]]) {
    const preview = await call(publicPath,null,bearer,expected);
    if (expected !== 200) continue;
    assert.doesNotMatch(JSON.stringify(preview), /PRIVATE BIO|SECRET LEGAL|held/);
    assert.equal(preview.portfolioCount, 1);
  }
  db.stop();
  db.sql(`INSERT INTO mf_profile.admin_capability VALUES('${regB.account.accountId}','taxonomy',now()-interval '1 minute',now()+interval '10 minutes'),('${regB.account.accountId}','reels',now()-interval '1 minute',now()+interval '10 minutes');`);
  db.start();
  await call('profile/taxonomy/admin',{action:'LIST'},tokA,403);
  await call('profile/portfolio/reel',{title:'unsafe',url:'https://127.0.0.1/private',rightsDeclared:true},tokA,400);
  const reel=await call('profile/portfolio/reel',{title:'Synthetic showreel',url:'https://youtu.be/AAAAAAAAAAA?tracking=removed',rightsDeclared:true},tokA,201);
  assert.equal((await call(publicPath,null,null,200)).json.reels.length,0);
  await call('profile/portfolio/review',{action:'APPROVE',id:reel.id},tokA,403);
  const catalogue=await call('profile/taxonomy/admin',{action:'LIST'},tokB,200);
  const source=catalogue.nodes.find(n=>n.id==='boom_operator');
  assert.ok(source);
  await call('profile/crafts/details',{craftId:source.id,attributes:{},publicFields:[]},tokA,200);
  await call('profile/taxonomy/admin',{action:'EDIT',id:source.id,expectedRevision:source.revision,label:'Boom specialist',localizedLabels:{te:'బూమ్'},aliases:['boom craft']},tokB,200);
  await call('profile/taxonomy/admin',{action:'EDIT',id:source.id,expectedRevision:source.revision,label:'stale',localizedLabels:{},aliases:[]},tokB,409);
  await call('profile/taxonomy/admin',{action:'MERGE',id:source.id,expectedRevision:source.revision+1,successorId:'sound'},tokB,200);
  const historical=(await call('profile/crafts/details',null,tokA,200)).crafts.find(c=>c.craftId===source.id);
  assert.equal(historical.historicalLabel,source.label);
  assert.ok((await call('profile/taxonomy?q=boom_operator',null,null,200)).crafts.some(c=>c.id==='sound'));
  await call('profile/portfolio/review',{action:'APPROVE',id:reel.id},tokB,200);
  const rejected=await call('profile/portfolio/reel',{title:'Rejected reference',url:'https://vimeo.com/123456',rightsDeclared:true},tokA,201);
  await call('profile/portfolio/review',{action:'REJECT',id:rejected.id},tokB,200);
  const publicReels=(await call(publicPath,null,null,200)).json.reels;
  assert.equal(publicReels.length,1);
  assert.equal(publicReels[0].url,'https://www.youtube.com/watch?v=AAAAAAAAAAA');
  const privateRejected=(await call('profile/me',null,tokA,200)).portfolio.find(p=>p.id===rejected.id);
  assert.equal(privateRejected.referenceStatus,'REJECTED');
  assert.equal(privateRejected.scanStatus,'NOT_APPLICABLE');
  assert.equal(privateRejected.previewAllowed,false);
  await assert.rejects(db.authPool.query('UPDATE mf_profile.taxonomy_history SET revision=revision'),{code:'42501'});
  await assert.rejects(db.authPool.query('UPDATE mf_profile.admin_event SET action=action'),{code:'42501'});
  await call('profile/portfolio/review',{action:'WITHDRAW',id:reel.id},tokB,200);
  assert.equal((await call(publicPath,null,null,200)).json.reels.length,0);
  await assert.rejects(db.authPool.query('UPDATE mf_profile.portfolio_item SET reference_status=\'APPROVED\''),{code:'42501'});
  if(process.env.MANFUND_B04_BROWSER==='1') {
    // Staff also follows the current application's ordinary onboarding gates.
    await call('profile/handles/reserve',{handle:'SyntheticReviewerB'},tokB,201);
    await call('profile/create',{stageName:'Synthetic reviewer'},tokB,201);
    const {checkB04Browser}=await import('./b04-browser.mjs');
    await checkB04Browser(await app.getUrl(),tokA,tokB);
  }
  db.stop();
  db.sql(`UPDATE mf_identity.mfa_assertion SET revoked_at=now() WHERE account_id='${regB.account.accountId}';`);
  db.start();
  await app.close();
  await open();
  await call('profile/taxonomy/admin',{action:'LIST'},tokB,403);
  await call('profile/badge/review',review('PERSONAL_IDENTITY'),tokB,403);
  db.stop();
  db.sql(`UPDATE mf_identity.mfa_assertion SET revoked_at=NULL WHERE account_id='${regB.account.accountId}';`);
  db.sql("UPDATE mf_profile.admin_capability SET expires_at=now()-interval '1 second';");
  db.start();
  await app.close();
  await open();
  await call('profile/taxonomy/admin',{action:'LIST'},tokB,403);
  db.stop();
  db.sql('ALTER TABLE mf_profile.portfolio_item DISABLE ROW LEVEL SECURITY;');
  db.start();
  await call(publicPath, null, null, 503);
});
