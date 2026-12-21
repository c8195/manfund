import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import ts from 'typescript';
import { signCookiePayload } from '../apps/web/lib/oidc-server.ts';

const require=createRequire(new URL('../apps/web/package.json',import.meta.url));
const nextServer=pathToFileURL(require.resolve('next/server')).href;
const {NextRequest}=await import(nextServer);
async function route(path){
  const source=readFileSync(new URL('../apps/web/app/api/auth/'+path+'/route.ts',import.meta.url),'utf8');
  const js=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2022}}).outputText
    .replace(/from ['"][.\/]+packages\/identity\/provider-mfa.mjs['"]/g,'from '+JSON.stringify(new URL('../packages/identity/provider-mfa.mjs',import.meta.url).href))
    .replace(/from ['"][.\/]+packages\/identity\/provider-recovery.mjs['"]/g,'from '+JSON.stringify(new URL('../packages/identity/provider-recovery.mjs',import.meta.url).href))
    .replaceAll("'next/server'",JSON.stringify(nextServer))
    .replace(/from ['"][.\/]+lib\/oidc-server['"]/g,'from '+JSON.stringify(new URL('../apps/web/lib/oidc-server.ts',import.meta.url).href))
    .replace(/from ['"][.\/]+lib\/onboarding-machine['"]/g,'from '+JSON.stringify(new URL('../apps/web/lib/onboarding-machine.ts',import.meta.url).href));
  return import('data:text/javascript;base64,'+Buffer.from(js).toString('base64'));
}
const issuer='http://127.0.0.1:18080/realms/manfund';
test('provider start requires fresh Keycloak login and Google account selection',async t=>{
  t.mock.method(globalThis,'fetch',async()=>Response.json({authorization_endpoint:issuer+'/protocol/openid-connect/auth'}));
  const {GET}=await route('oidc/start');
  for(const provider of ['google','keycloak']){
    const res=await GET(new NextRequest('http://127.0.0.1:3000/api/auth/oidc/start?provider='+provider,{headers:{host:'127.0.0.1:3000'}}));
    const url=new URL(res.headers.get('location'));
    assert.equal(url.searchParams.get('prompt'),provider==='google'?'select_account':'login');
    assert.equal(url.searchParams.get('max_age'),'0');
    assert.equal(url.searchParams.get('kc_idp_hint'),provider==='google'?'google':null);
    assert.equal(url.searchParams.get('code_challenge_method'),'S256');
    assert.equal(url.searchParams.get('redirect_uri'),'http://127.0.0.1:3000/api/auth/callback');
    assert.ok(url.searchParams.get('state'));assert.ok(url.searchParams.get('nonce'));
  }
});

test('OIDC callback reads authoritative saved stage before choosing the landing page',async t=>{
  const previous={...process.env};
  process.env.OIDC_ISSUER=issuer;process.env.OIDC_CLIENT_ID='manfund-web';process.env.OIDC_BRIDGE_SECRET='synthetic-memory-only';
  t.after(()=>{for(const key of ['OIDC_ISSUER','OIDC_CLIENT_ID','OIDC_BRIDGE_SECRET']) if(previous[key]===undefined)delete process.env[key];else process.env[key]=previous[key];});
  const {privateKey,publicKey}=generateKeyPairSync('rsa',{modulusLength:2048});
  const key={...publicKey.export({format:'jwk'}),kid:'local-test'};
  const header=Buffer.from(JSON.stringify({alg:'RS256',kid:key.kid})).toString('base64url');
  const payload=Buffer.from(JSON.stringify({iss:issuer,aud:'manfund-web',sub:'saved-user',nonce:'test-nonce',exp:Math.floor(Date.now()/1000)+3600,email:'saved@example.invalid',email_verified:true})).toString('base64url');
  let token=header+'.'+payload+'.'+sign('RSA-SHA256',Buffer.from(header+'.'+payload),privateKey).toString('base64url');
  let stage='READY';let failRead=false;
  t.mock.method(globalThis,'fetch',async(url,options)=>{
    url=String(url);
    if(url.endsWith('/.well-known/openid-configuration'))return Response.json({token_endpoint:issuer+'/token',jwks_uri:issuer+'/keys'});
    if(url.endsWith('/token'))return Response.json({id_token:token});
    if(url.endsWith('/keys'))return Response.json({keys:[key]});
    if(url.endsWith('/auth/oidc/local-login'))return Response.json({account:{accountId:'a',status:'CONTACTS_VERIFIED',ageEligible:true},session:{token:'synthetic-transient'}});
    if(url.endsWith('/auth/me')){
      assert.equal(options.headers.authorization,'Bearer synthetic-transient');
      return Response.json(failRead?{error:'AUTH_UNAVAILABLE'}:{accountId:'a',status:'CONTACTS_VERIFIED',ageEligible:true,stage},{status:failRead?503:200});
    }
    assert.fail('Unexpected URL '+url);
  });
  const {GET}=await route('callback');
  const request=(extra={})=>new NextRequest('http://127.0.0.1:3000/api/auth/callback?code=test&state=test-state',{headers:{host:'127.0.0.1:3000',cookie:'mf_session=original; mf_oidc_tx='+signCookiePayload({state:'test-state',nonce:'test-nonce',codeVerifier:'test-verifier',callbackUrl:'http://127.0.0.1:3000/api/auth/callback',provider:'keycloak',exp:Date.now()+60000,...extra})}});
  for(const [savedStage,path] of [['READY','/'],['NEEDS_ONBOARDING','/onboarding'],['NEEDS_PROFILE','/profile/edit'],['NEEDS_PHONE_OTP','/signup?step=otp']]){
    stage=savedStage;const res=await GET(request());assert.equal(new URL(res.headers.get('location')).pathname+new URL(res.headers.get('location')).search,path);
  }
  for (const next of ['/applications?tab=owner','/projects','/settings/security']) {
    stage='READY';
    assert.equal((await GET(request({next}))).headers.get('location'), 'http://127.0.0.1:3000'+next);
    stage='NEEDS_ONBOARDING';
    assert.match((await GET(request({next}))).headers.get('location'), /\/onboarding$/);
  }
  stage='READY';
  for (const next of ['//other.invalid','/api/auth/oidc/start','/projects/../login','/onboarding']) {
    assert.equal((await GET(request({next}))).headers.get('location'), 'http://127.0.0.1:3000/');
  }
  const validToken=token;
  for(const patch of [{exp:'not-a-number'},{azp:'other-client'},{aud:['manfund-web','other-client']},{sub:42}]) {
    const claims={...JSON.parse(Buffer.from(payload,'base64url')), ...patch};
    const jwt=header+'.'+Buffer.from(JSON.stringify(claims)).toString('base64url');
    token=jwt+'.'+sign('RSA-SHA256',Buffer.from(jwt),privateKey).toString('base64url');
    const invalid=await GET(request());
    assert.match(invalid.headers.get('location'),/oidc_error=token_verification_failed/);
    assert.equal(invalid.cookies.get('mf_session'),undefined);
  }
  token=validToken;
  failRead=true;
  const res=await GET(request());assert.equal(new URL(res.headers.get('location')).search,'?oidc_error=account_state_unavailable');
  assert.ok(!res.headers.get('set-cookie')?.includes('mf_session=synthetic-transient'));
  const bound={purpose:'verify-mfa',expectedSubject:'saved-user',sessionHash:createHash('sha256').update('original').digest('hex')};
  assert.match((await GET(request(bound))).headers.get('location'),/mfa_error=verification_required/);
  assert.match((await GET(request({...bound,expectedSubject:'another-user'}))).headers.get('location'),/mfa_error=account_changed/);
  assert.match((await GET(request({...bound,sessionHash:'changed'}))).headers.get('location'),/mfa_error=session_changed/);
  assert.match((await GET(request({...bound,purpose:'setup-recovery',expectedSubject:'another-user'}))).headers.get('location'),/mfa_error=account_changed/);
  assert.match((await GET(request({...bound,purpose:'setup-recovery',sessionHash:'changed'}))).headers.get('location'),/mfa_error=session_changed/);
});

test('logout clears app and OIDC cookies and returns provider logout without accepting cross-origin requests',async()=>{
  const {POST}=await route('oidc/logout');
  const denied=await POST(new NextRequest('http://127.0.0.1:3000/api/auth/oidc/logout',{method:'POST',headers:{host:'127.0.0.1:3000',origin:'https://other.invalid'}}));
  assert.equal(denied.status,403);
  const response=await POST(new NextRequest('http://127.0.0.1:3000/api/auth/oidc/logout',{method:'POST',headers:{host:'127.0.0.1:3000',origin:'http://127.0.0.1:3000'}}));
  assert.equal(response.status,200);
  const data=await response.json();const url=new URL(data.logoutUrl);
  assert.equal(url.pathname,'/realms/manfund/protocol/openid-connect/logout');
  assert.equal(url.searchParams.get('post_logout_redirect_uri'),'http://127.0.0.1:3000/login');
  for(const name of ['mf_session','mf_oidc_session','mf_oidc_tx'])assert.equal(response.cookies.get(name)?.maxAge,0);
});

test('MFA start binds the intended account/session and does not treat enrollment as verification',async t=>{
  const {verifyCookiePayload}=await import('../apps/web/lib/oidc-server.ts');
  t.mock.method(globalThis,'fetch',async()=>Response.json({authorization_endpoint:issuer+'/protocol/openid-connect/auth'}));
  const {GET}=await route('oidc/start');
  const user=signCookiePayload({issuer,subject:'expected-user',expiresAt:Date.now()+60000});
  for(const purpose of ['setup-mfa','verify-mfa','setup-recovery']){
    const request=new NextRequest('http://127.0.0.1:3000/api/auth/oidc/start?purpose='+purpose,{headers:{host:'127.0.0.1:3000',cookie:'mf_session=test-session; mf_oidc_session='+user}});
    const response=await GET(request);const target=new URL(response.headers.get('location'));
    assert.equal(target.searchParams.get('kc_action'),purpose==='setup-mfa'?'CONFIGURE_TOTP':purpose==='setup-recovery'?'CONFIGURE_RECOVERY_AUTHN_CODES':null);
    assert.equal(target.searchParams.get('prompt'),'login');
    const tx=verifyCookiePayload(response.cookies.get('mf_oidc_tx').value);
    assert.equal(tx.expectedSubject,'expected-user');assert.equal(tx.purpose,purpose);
    assert.equal(tx.sessionHash,createHash('sha256').update('test-session').digest('hex'));
  }
  for (const purpose of ['verify-mfa','setup-recovery']) {
    const missing=await GET(new NextRequest('http://127.0.0.1:3000/api/auth/oidc/start?purpose='+purpose));
    assert.match(missing.headers.get('location'),/session_required/);
  }
});

test('MFA start preserves google provider hint so Google-only users are not sent to a Keycloak password form',async t=>{
  t.mock.method(globalThis,'fetch',async()=>Response.json({authorization_endpoint:issuer+'/protocol/openid-connect/auth'}));
  const {GET}=await route('oidc/start');
  const googleUser=signCookiePayload({issuer,subject:'google-user',provider:'google',expiresAt:Date.now()+60000});
  const request=new NextRequest('http://127.0.0.1:3000/api/auth/oidc/start?purpose=setup-mfa',{headers:{host:'127.0.0.1:3000',cookie:'mf_session=test-session; mf_oidc_session='+googleUser}});
  const response=await GET(request);
  const target=new URL(response.headers.get('location'));
  assert.equal(target.searchParams.get('kc_idp_hint'),'google');
  assert.equal(target.searchParams.get('kc_action'),'CONFIGURE_TOTP');
});

test('OIDC transaction preserves a local page only and excludes unsafe query parameters',async t=>{
  const {verifyCookiePayload}=await import('../apps/web/lib/oidc-server.ts');
  t.mock.method(globalThis,'fetch',async()=>Response.json({authorization_endpoint:issuer+'/protocol/openid-connect/auth'}));
  const {GET}=await route('oidc/start');
  for(const [next,expected] of [['/applications?tab=owner&code=private','/applications?tab=owner'],['//other.invalid',undefined],['/api/auth/oidc/logout',undefined]]) {
    const response=await GET(new NextRequest('http://127.0.0.1:3000/api/auth/oidc/start?next='+encodeURIComponent(next)));
    const tx=verifyCookiePayload(response.cookies.get('mf_oidc_tx').value);
    assert.equal(tx.next,expected);
    assert.ok(!response.headers.get('location').includes('private'));
  }
});
