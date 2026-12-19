import sharp from 'sharp';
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
  await call('profile/badge', { tier:'PERSONAL_IDENTITY', issuer:'synthetic-review', scope:'identity', expiresAt:Date.now()+60000 }, tokA, 201);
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
  db.stop();
  assert.match(db.sql("SELECT (count(*)=1 AND bool_and(bucket='QUARANTINE' AND scan_status='PENDING_SCAN' AND byte_size=octet_length(private_bytes))) AS ok FROM mf_uploads.media_object;"), /ok = "t"/);
  db.sql(read('migrations/0009_b04_profile_access.sql'));
  db.sql("UPDATE mf_profile.portfolio_item SET scan_status='CLEAN',preview_allowed=true WHERE title='Night Reel 2026'; UPDATE mf_profile.portfolio_item SET scan_status='FLAGGED' WHERE title='held';");
  db.start();
  // Restart NestJS API -> verify persistence in PostgreSQL
  await app.close();
  await open();

  const pub = await call('profile/public?accountId=' + regA.account.accountId, null, tokA, 200);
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
  assert.equal(meA.badges.length, 1);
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
  db.sql('ALTER TABLE mf_profile.portfolio_item DISABLE ROW LEVEL SECURITY;');
  db.start();
  await call(publicPath, null, null, 503);
});
