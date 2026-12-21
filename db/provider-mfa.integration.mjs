import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { localPostgres } from './local-postgres.mjs';
import { startApi } from '../apps/api/dist/bootstrap.js';

test('provider MFA is bound to one live session, never grants reviewer permission, and fails closed',async t=>{
  const saved={...process.env};const issuer='http://127.0.0.1:18080/realms/manfund';const subject=randomUUID();
  Object.assign(process.env,{OIDC_ISSUER:issuer,OIDC_CLIENT_ID:'manfund-web',OIDC_BRIDGE_SECRET:'synthetic-bridge-in-memory'});
  t.after(()=>{for(const key of ['OIDC_ISSUER','OIDC_CLIENT_ID','OIDC_BRIDGE_SECRET'])if(saved[key]===undefined)delete process.env[key];else process.env[key]=saved[key];});
  const db=await localPostgres(t,{auth:true,reviewerAssignment:{issuer,subject,accountId:randomUUID(),expiresAt:Date.now()+3600000}});t.after(()=>db.pool.end());
  const app=await startApi({port:0,authPool:db.authPool});t.after(()=>app.close());
  const call=async(path,body,token,expected=200,secret=process.env.OIDC_BRIDGE_SECRET)=>{
    const response=await fetch(await app.getUrl()+'/api/v1/'+path,{method:body?'POST':'GET',headers:{'content-type':'application/json','x-mf-bridge-secret':secret,...(token?{authorization:'Bearer '+token}:{})},body:body?JSON.stringify(body):undefined});
    const data=await response.json();assert.equal(response.status,expected,path+' '+(data.error??''));return data;
  };
  const identity={issuer,subject,audience:'manfund-web',email:'reviewer.local@example.invalid',emailVerified:true};
  await call('auth/oidc/local-login',{...identity,mfa:{amr:['totp'],verifiedAt:Date.now()}},null,403,'wrong-secret');
  const passwordOnly=await call('auth/oidc/local-login',identity);
  const before=await call('auth/me',null,passwordOnly.session.token);
  assert.ok(before.reviewAccess.grantExpiresAt);assert.equal(before.reviewAccess.mfaExpiresAt,null);
  await call('opportunities/admin/review',{action:'LIST'},passwordOnly.session.token,403);
  const fresh=await call('auth/oidc/local-login',{...identity,mfa:{amr:['totp'],verifiedAt:Date.now()}});
  assert.ok((await call('auth/me',null,fresh.session.token)).reviewAccess.mfaExpiresAt);
  await call('opportunities/admin/review',{action:'LIST'},fresh.session.token);
  await call('opportunities/admin/review',{action:'LIST'},passwordOnly.session.token,403);
  const stale=await call('auth/oidc/local-login',{...identity,mfa:{amr:['totp'],verifiedAt:Date.now()-301000}});
  await call('opportunities/admin/review',{action:'LIST'},stale.session.token,403);
  const ordinary=await call('auth/oidc/local-login',{...identity,subject:randomUUID(),email:'ordinary@example.invalid',mfa:{amr:['totp'],verifiedAt:Date.now()}});
  assert.equal((await call('auth/me',null,ordinary.session.token)).reviewAccess.grantExpiresAt,null);
  await call('opportunities/admin/review',{action:'LIST'},ordinary.session.token,403);
  await assert.rejects(db.authPool.query('SELECT * FROM mf_identity.local_reviewer_assignment'),{code:'42501'});
  await assert.rejects(db.authPool.query('INSERT INTO mf_profile.admin_capability DEFAULT VALUES'),{code:'42501'});
  db.stop();
  db.sql(`UPDATE mf_identity.mfa_assertion SET revoked_at=now() WHERE account_id='${fresh.account.accountId}';`);
  db.start();
  await call('opportunities/admin/review',{action:'LIST'},fresh.session.token,403);
});
