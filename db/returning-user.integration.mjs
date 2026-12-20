import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, existsSync, rmSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startApi } from '../apps/api/dist/bootstrap.js';
import { localPostgres } from './local-postgres.mjs';

test('returning OIDC users retain their own onboarding and profile across complete database restart', async t => {
  const root=mkdtempSync(join(tmpdir(),'manfund-returning-'));
  const storageRoot=join(root,'saved');
  const saved={...process.env};
  process.env.OIDC_ISSUER='http://127.0.0.1:18080/realms/manfund';
  process.env.OIDC_CLIENT_ID='manfund-web';
  process.env.OIDC_BRIDGE_SECRET='synthetic-in-memory-bridge';
  let cleanup=[];
  const close=async()=>{for(const fn of cleanup.reverse())await fn();cleanup=[];};
  t.after(async()=>{await close();for(const key of ['OIDC_ISSUER','OIDC_CLIENT_ID','OIDC_BRIDGE_SECRET']){
    if(saved[key]===undefined)delete process.env[key];else process.env[key]=saved[key];
  }rmSync(root,{recursive:true,force:true});});
  let app,db;
  const open=async()=>{
    db=await localPostgres({after(fn){cleanup.push(fn);}},{auth:true,storageRoot});
    cleanup.push(()=>db.pool.end());
    app=await startApi({port:0,authPool:db.authPool});cleanup.push(()=>app.close());
  };
  const call=async(path,body,token,expected=200)=>{
    const response=await fetch(await app.getUrl()+'/api/v1/'+path,{
      method:body?'POST':'GET',headers:{'content-type':'application/json','x-mf-bridge-secret':process.env.OIDC_BRIDGE_SECRET,...(token?{authorization:'Bearer '+token}:{})},body:body?JSON.stringify(body):undefined});
    const result=await response.json();assert.equal(response.status,expected,path+' '+JSON.stringify(result));return result;
  };
  const login=subject=>call('auth/oidc/local-login',{issuer:process.env.OIDC_ISSUER,audience:'manfund-web',subject,email:subject+'@example.invalid',emailVerified:true});
  await open();
  await assert.rejects(()=>localPostgres({after(){}},{auth:true,storageRoot}),/already running/);
  const first=await login('returning');
  assert.equal(first.account.stage,'NEEDS_PHONE_OTP');
  const token=first.session.token;
  const otp=await call('auth/otp/issue',{phone:'+910000000001',purpose:'REGISTRATION'},token,201);
  await call('auth/otp/verify',{code:otp.code,purpose:'REGISTRATION'},token);
  await call('auth/consent',{ageYears:25,isAdultConfirmed:true,consents:['terms_of_service','privacy_notice'].map(purpose=>({purpose,granted:true,noticeVersion:'2026-12-v1'}))},token);
  await call('profile/onboarding/step',{step:'craft',data:{craftId:'sound'}},token);
  await call('profile/onboarding/step',{step:'languages',data:{languages:['Telugu']}},token);
  await call('profile/handles/reserve',{handle:'returningcreator'},token,201);
  await call('profile/create',{stageName:'Saved creator',bio:'Saved biography'},token,201);
  await call('profile/availability',{city:'Hyderabad',workMode:'HYBRID',timezone:'Asia/Kolkata',intervals:[{start:'09:00',end:'18:00'}]},token);
  await call('profile/skills',{craftIds:['sound'],languages:['Telugu']},token);
  await call('profile/credential',{title:'Synthetic saved diploma'},token,201);
  assert.equal((await call('auth/me',null,token)).stage,'READY');
  await call('auth/session/revoke',{deviceId:'keycloak-oidc'},token);
  await close();
  assert.ok(existsSync(join(storageRoot,'data','PG_VERSION')),'database data must survive launcher shutdown');
  // A fresh verified login must renew an expired identity assertion, not lose the account.
  db.sql("UPDATE mf_identity.external_identity SET subject_expires_at=now()-interval '1 day' WHERE subject='returning';");
  const version=readFileSync(join(storageRoot,'data','PG_VERSION'),'utf8');
  await open();
  const again=await login('returning');
  assert.equal(again.account.accountId,first.account.accountId);
  assert.equal(again.account.stage,'READY');
  assert.equal(again.account.handle,'returningcreator');
  await call('auth/oidc/local-login',{issuer:process.env.OIDC_ISSUER,audience:'manfund-web',subject:'returning',email:'returning@example.invalid',emailVerified:true,subjectExpiresAt:Date.now()-1000},null,400);
  const profile=await call('profile/me',null,again.session.token);
  assert.equal(profile.stageName,'Saved creator');assert.equal(profile.bio,'Saved biography');
  assert.equal(profile.availability.city,'Hyderabad');
  assert.deepEqual(profile.skills,{craftIds:['sound'],languages:['telugu']});
  assert.equal(profile.credentials[0].title,'Synthetic saved diploma');
  const progress=await call('profile/onboarding/resume',null,again.session.token);
  assert.equal(progress.craftId,'sound');assert.deepEqual(progress.languages,['Telugu']);
  const other=await login('different');
  assert.notEqual(other.account.accountId,again.account.accountId);
  assert.equal(other.account.stage,'NEEDS_PHONE_OTP');assert.equal(other.account.hasProfile,false);
  await call('profile/me',null,other.session.token,403);
  await call('auth/me',null,token,401);
  db.stop();
  db.sql('REVOKE SELECT ON mf_profile.person_profile FROM mf_auth;');
  db.start();
  await call('auth/me',null,again.session.token,503);
  db.stop();
  db.sql('GRANT SELECT ON mf_profile.person_profile TO mf_auth;');
  db.start();
  assert.equal((await call('auth/me',null,again.session.token)).stage,'READY');
  if(process.env.MANFUND_RETURNING_BROWSER==='1'){
    const {checkB04Browser}=await import('./b04-browser.mjs');
    await checkB04Browser(await app.getUrl(),again.session.token,other.session.token,{script:'tools/returning-user-browser.py'});
  }
  assert.equal(readFileSync(join(storageRoot,'data','PG_VERSION'),'utf8'),version);
  await close();
  const manifest=join(storageRoot,'manfund-local.json');
  writeFileSync(manifest,'{}');
  await assert.rejects(()=>localPostgres({after(){}},{auth:true,storageRoot}),/incompatible|manifest/i);
  assert.equal(readFileSync(join(storageRoot,'data','PG_VERSION'),'utf8'),version);
});
