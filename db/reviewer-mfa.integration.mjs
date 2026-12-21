import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomBytes,randomUUID } from 'node:crypto';
import { createServer } from 'node:net';
import { once } from 'node:events';
import { localPostgres } from './local-postgres.mjs';
import { startApi } from '../apps/api/dist/bootstrap.js';
import { configureLocalReviewer } from '../tools/local-reviewer-provider.mjs';
import { checkB04Browser } from './b04-browser.mjs';

test('real local Keycloak authenticator enrollment, MFA step-up and reviewer approval', {timeout:240000},async t=>{
  const suffix=process.pid+'-'+Date.now();const container='manfund-mfa-test-'+suffix;const network=container+'-net';
  const image='quay.io/keycloak/keycloak:26.8.3';
  const docker=args=>execFileSync('docker',args,{encoding:'utf8',windowsHide:true,stdio:['ignore','pipe','pipe'],timeout:30000});
  docker(['image','inspect',image]);
  docker(['network','create','--opt','com.docker.network.bridge.enable_ip_masquerade=false',network]);
  let started=false;
  t.after(()=>{try{if(started)docker(['rm','-f',container]);}finally{docker(['network','rm',network]);}});
  const reservation=createServer().listen(0,'127.0.0.1');await once(reservation,'listening');const port=reservation.address().port;await new Promise(resolve=>reservation.close(resolve));
  const origin='http://127.0.0.1:'+port;
  const adminPassword=randomBytes(24).toString('base64url');
  docker(['run','-d','--pull=never','--network',network,'--name',container,'-p','127.0.0.1:'+port+':8080','-e','KC_BOOTSTRAP_ADMIN_USERNAME=synthetic-bootstrap','-e','KC_BOOTSTRAP_ADMIN_PASSWORD='+adminPassword,image,'start-dev']);
  started=true;
  let ready=false;
  for(let tries=0;tries<100;tries++){
    try{if((await fetch(origin+'/realms/master/.well-known/openid-configuration',{signal:AbortSignal.timeout(1000)})).ok){ready=true;break;}}catch{/* cold start */}
    await new Promise(resolve=>setTimeout(resolve,1000));
  }
  assert.ok(ready,'isolated Keycloak starts without downloads');
  const adminResponse=await fetch(origin+'/realms/master/protocol/openid-connect/token',{method:'POST',headers:{'content-type':'application/x-www-form-urlencoded'},body:new URLSearchParams({grant_type:'password',client_id:'admin-cli',username:'synthetic-bootstrap',password:adminPassword})});
  assert.equal(adminResponse.status,200);const {access_token}=await adminResponse.json();
  const realm='mfa-local-test';const issuer=origin+'/realms/'+realm;
  const webReservation=createServer().listen(0,'127.0.0.1');await once(webReservation,'listening');const webPort=webReservation.address().port;await new Promise(resolve=>webReservation.close(resolve));
  const headers={authorization:'Bearer '+access_token,'content-type':'application/json'};
  assert.equal((await fetch(origin+'/admin/realms',{method:'POST',headers,body:JSON.stringify({realm,enabled:true,sslRequired:'none'})})).status,201);
  assert.equal((await fetch(origin+'/admin/realms/'+realm+'/clients',{method:'POST',headers,body:JSON.stringify({clientId:'manfund-web',enabled:true,publicClient:true,standardFlowEnabled:true,directAccessGrantsEnabled:false,redirectUris:['http://127.0.0.1:'+webPort+'/api/auth/callback'],webOrigins:['+'],attributes:{'pkce.code.challenge.method':'S256'}})})).status,201);
  const reviewer=await configureLocalReviewer({origin,adminToken:access_token,realm});
  assert.ok(reviewer.password);
  const saved={...process.env};
  Object.assign(process.env,{OIDC_ISSUER:issuer,OIDC_CLIENT_ID:'manfund-web',OIDC_BRIDGE_SECRET:randomBytes(32).toString('base64url'),OIDC_COOKIE_SECRET:randomBytes(32).toString('base64url')});
  t.after(()=>{for(const key of ['OIDC_ISSUER','OIDC_CLIENT_ID','OIDC_BRIDGE_SECRET','OIDC_COOKIE_SECRET'])if(saved[key]===undefined)delete process.env[key];else process.env[key]=saved[key];});
  const assignment={issuer,subject:reviewer.subject,accountId:randomUUID(),expiresAt:Date.now()+3600000};
  const db=await localPostgres(t,{auth:true,reviewerAssignment:assignment});t.after(()=>db.pool.end());
  const app=await startApi({port:0,authPool:db.authPool});t.after(()=>app.close());
  const base=await app.getUrl();
  const call=async(path,body,token,expected=200)=>{
    const res=await fetch(base+'/api/v1/'+path,{method:body?'POST':'GET',headers:{'content-type':'application/json',...(token?{authorization:'Bearer '+token}:{})},body:body?JSON.stringify(body):undefined});
    const data=await res.json();assert.equal(res.status,expected,path+' '+(data.error??''));return data;
  };
  const owner=await call('auth/register',{issuer:'https://idp.synthetic.invalid/realms/manfund',audience:'manfund-web-synthetic',subject:'mfa-project-owner',email:'mfa-owner@example.invalid'},null,201);
  const ownerToken=owner.session.token;
  await call('auth/email/verify',{token:owner.challenge.token},ownerToken);
  const otp=await call('auth/otp/issue',{phone:'+910000000001',purpose:'REGISTRATION'},ownerToken,201);
  await call('auth/otp/verify',{code:otp.code,purpose:'REGISTRATION'},ownerToken);
  await call('auth/consent',{ageYears:25,isAdultConfirmed:true,consents:['terms_of_service','privacy_notice'].map(purpose=>({purpose,granted:true,noticeVersion:'2026-12-v1'}))},ownerToken);
  const project=await call('opportunities/projects',{title:'MFA review target',format:'short',region:'Hyderabad',primaryLanguage:'telugu'},ownerToken,201);
  await call('opportunities/admin/review',{action:'LIST'},ownerToken,403);
  await checkB04Browser(base,ownerToken,'',{port:webPort,script:'tools/reviewer-mfa-browser.py',payload:{reviewer,projectId:project.id,issuer}});
  console.log('Real local provider MFA and independent project approval PASS');
});
