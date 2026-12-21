import { execFileSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { createServer as createHttpServer } from 'node:http';
import { createServer } from 'node:net';
import { spawn } from 'node:child_process';
import assert from 'node:assert/strict';
import test from 'node:test';

function runPython(script, inputJson) {
  return new Promise((resolve, reject) => {
    const py = process.env.STUDIO_PYTHON || 'python';
    const child = spawn(py, ['-B', script], { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', d => { stdout += d; });
    child.stderr.on('data', d => { stderr += d; });
    child.on('error', reject);
    child.on('close', code => {
      if (code === 0) resolve(stdout);
      else reject(new Error(`Python exited ${code}\n${stdout}\n${stderr}`));
    });
    child.stdin.end(JSON.stringify(inputJson));
  });
}

async function freePort() {
  const srv = createServer().listen(0, '127.0.0.1');
  await once(srv, 'listening');
  const { port } = srv.address();
  await new Promise(resolve => srv.close(resolve));
  return port;
}

test('AUTH lifecycle on isolated Keycloak 26.8.3 + Mailpit + Chromium (AUTH-014/016/017/020/021)', { timeout: 240000 }, async t => {
  const suffix = `${process.pid}-${Date.now()}`;
  const network = `manfund-auth-lc-${suffix}-net`;
  const kcName = `manfund-auth-lc-kc-${suffix}`;
  const mpName = `manfund-auth-lc-mp-${suffix}`;
  const kcImage = 'quay.io/keycloak/keycloak:26.8.3';
  const mpImage = 'axllent/mailpit:latest';
  const docker = args => execFileSync('docker', args, { encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], timeout: 30000 });

  docker(['image', 'inspect', kcImage]);
  docker(['image', 'inspect', mpImage]);
  docker(['network', 'create', '--opt', 'com.docker.network.bridge.enable_ip_masquerade=false', network]);
  let mpStarted = false;
  let kcStarted = false;
  t.after(() => {
    try { if (kcStarted) docker(['rm', '-f', kcName]); } catch { /* ignore */ }
    try { if (mpStarted) docker(['rm', '-f', mpName]); } catch { /* ignore */ }
    try { docker(['network', 'rm', network]); } catch { /* ignore */ }
  });

  const mpWebPort = await freePort();
  const kcPort = await freePort();
  docker([
    'run', '-d', '--pull=never', '--network', network, '--network-alias', 'mailpit', '--name', mpName,
    '-p', `127.0.0.1:${mpWebPort}:8025`,
    mpImage,
  ]);
  mpStarted = true;

  const adminPassword = randomBytes(24).toString('base64url');
  docker([
    'run', '-d', '--pull=never', '--network', network, '--name', kcName,
    '-p', `127.0.0.1:${kcPort}:8080`,
    '-e', 'KC_BOOTSTRAP_ADMIN_USERNAME=lc-admin',
    '-e', `KC_BOOTSTRAP_ADMIN_PASSWORD=${adminPassword}`,
    kcImage, 'start-dev',
  ]);
  kcStarted = true;

  const origin = `http://127.0.0.1:${kcPort}`;
  const mailpitUrl = `http://127.0.0.1:${mpWebPort}`;
  let ready = false;
  for (let i = 0; i < 100; i++) {
    try {
      const [kr, mr] = await Promise.all([
        fetch(`${origin}/realms/master/.well-known/openid-configuration`, { signal: AbortSignal.timeout(1000) }),
        fetch(`${mailpitUrl}/api/v1/messages`, { signal: AbortSignal.timeout(1000) }),
      ]);
      if (kr.ok && mr.ok) { ready = true; break; }
    } catch { /* cold start */ }
    await new Promise(resolve => setTimeout(resolve, 1000));
  }
  assert.ok(ready, 'Isolated Keycloak + Mailpit failed to become ready');

  const adminTokRes = await fetch(`${origin}/realms/master/protocol/openid-connect/token`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'password', client_id: 'admin-cli', username: 'lc-admin', password: adminPassword }),
  });
  assert.equal(adminTokRes.status, 200);
  const { access_token: adminToken } = await adminTokRes.json();
  const hdrs = { authorization: `Bearer ${adminToken}`, 'content-type': 'application/json' };
  const realm = 'auth-lc-realm';
  const issuer = `${origin}/realms/${realm}`;

  // Simple local callback server for PKCE + post_logout_redirect_uri
  let lastCode = null;
  const cbSrv = createHttpServer((req, res) => {
    const u = new URL(req.url || '/', 'http://127.0.0.1');
    if (u.pathname === '/cb') {
      lastCode = u.searchParams.get('code');
      res.writeHead(200, { 'content-type': 'text/html' });
      res.end('<html><body><h1>CB_OK</h1></body></html>');
      return;
    }
    res.writeHead(200, { 'content-type': 'text/html' });
    res.end('<html><body><h1>LOGGED_OUT_OK</h1></body></html>');
  }).listen(0, '127.0.0.1');
  await once(cbSrv, 'listening');
  t.after(() => cbSrv.close());
  const cbPort = cbSrv.address().port;
  const redirectUri = `http://127.0.0.1:${cbPort}/cb`;
  const logoutRedirect = `http://127.0.0.1:${cbPort}/logged-out`;

  assert.equal((await fetch(`${origin}/admin/realms`, {
    method: 'POST', headers: hdrs,
    body: JSON.stringify({
      realm,
      enabled: true,
      sslRequired: 'none',
      revokeRefreshToken: true,
      refreshTokenMaxReuse: 0,
      resetPasswordAllowed: true,
      registrationAllowed: true,
      verifyEmail: true,
      loginWithEmailAllowed: true,
      smtpServer: {
        host: 'mailpit', port: '1025', from: 'no-reply@manfund.local',
        ssl: 'false', starttls: 'false', auth: 'false',
      },
    }),
  })).status, 201);

  assert.equal((await fetch(`${origin}/admin/realms/${realm}/clients`, {
    method: 'POST', headers: hdrs,
    body: JSON.stringify({
      clientId: 'lc-client', enabled: true, publicClient: true,
      standardFlowEnabled: true, directAccessGrantsEnabled: true,
      redirectUris: [redirectUri],
      attributes: { 'post.logout.redirect.uris': logoutRedirect },
    }),
  })).status, 201);

  const initialPassword = randomBytes(18).toString('base64url');
  const nextPassword = randomBytes(18).toString('base64url');
  const createUserRes = await fetch(`${origin}/admin/realms/${realm}/users`, {
    method: 'POST', headers: hdrs,
    body: JSON.stringify({
      username: 'lc-user', email: 'lc@example.invalid', emailVerified: true, enabled: true,
      firstName: 'Lifecycle', lastName: 'User', requiredActions: [],
      credentials: [{ type: 'password', value: initialPassword, temporary: false }],
    }),
  });
  assert.equal(createUserRes.status, 201);
  const userId = createUserRes.headers.get('location').split('/').pop();

  // A real provider action link expires without granting access.
  assert.ok((await fetch(`${origin}/admin/realms/${realm}/users/${userId}/execute-actions-email?lifespan=1`, {
    method: 'PUT', headers: hdrs, body: JSON.stringify(['VERIFY_EMAIL']),
  })).ok);
  let expiredUrl;
  for (let i=0;i<30;i++) {
    const messages=await (await fetch(`${mailpitUrl}/api/v1/messages`)).json();
    if(messages.messages?.[0]?.ID) {
      const message=await (await fetch(`${mailpitUrl}/api/v1/message/${messages.messages[0].ID}`)).json();
      const match=/http:\/\/127\.0\.0\.1:\d+\/realms\/auth-lc-realm\/login-actions\/action-token\?[^\s"<>]+/.exec(`${message.Text}\n${message.HTML}`);
      if(match){expiredUrl=match[0].replaceAll('&amp;','&');break;}
    }
    await new Promise(resolve=>setTimeout(resolve,200));
  }
  assert.ok(expiredUrl);
  await new Promise(resolve=>setTimeout(resolve,2100));

  // AUTH-016: Refresh-token rotation — old refresh token rejected after rotation!
  const tok1Res = await fetch(`${issuer}/protocol/openid-connect/token`, {
    method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'password', client_id: 'lc-client', username: 'lc-user', password: initialPassword, scope: 'openid' }),
  });
  assert.equal(tok1Res.status, 200);
  const tok1 = await tok1Res.json();
  assert.ok(tok1.refresh_token);
  const rotRes = await fetch(`${issuer}/protocol/openid-connect/token`, {
    method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'refresh_token', client_id: 'lc-client', refresh_token: tok1.refresh_token }),
  });
  assert.equal(rotRes.status, 200);
  const reuseRes = await fetch(`${issuer}/protocol/openid-connect/token`, {
    method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'refresh_token', client_id: 'lc-client', refresh_token: tok1.refresh_token }),
  });
  assert.equal(reuseRes.status, 400);
  const reuseBody = await reuseRes.json();
  assert.equal(reuseBody.error, 'invalid_grant');

  // AUTH-014: Trigger real password-reset email via Keycloak -> Mailpit -> extract link
  const execMail = await fetch(`${origin}/admin/realms/${realm}/users/${userId}/execute-actions-email?lifespan=600`, {
    method: 'PUT', headers: hdrs,
    body: JSON.stringify(['UPDATE_PASSWORD']),
  });
  assert.ok(execMail.ok, `execute-actions-email failed: ${execMail.status}`);

  let resetUrl = null;
  for (let i = 0; i < 30; i++) {
    const listRes = await fetch(`${mailpitUrl}/api/v1/messages`);
    const listJson = await listRes.json();
    const msgId = listJson.messages?.[0]?.ID;
    if (msgId) {
      const msgJson = await (await fetch(`${mailpitUrl}/api/v1/message/${msgId}`)).json();
      const bodyText = `${msgJson.Text || ''}\n${msgJson.HTML || ''}`;
      const match = /http:\/\/127\.0\.0\.1:\d+\/realms\/auth-lc-realm\/login-actions\/action-token\?[^\s"<>]+/.exec(bodyText);
      if (match) {
        resetUrl = match[0].replaceAll('&amp;', '&');
        break;
      }
    }
    await new Promise(resolve => setTimeout(resolve, 500));
  }
  assert.ok(resetUrl, 'Password reset email with action-token link never arrived in Mailpit');

  // Build PKCE S256 auth URL for AUTH-017/020/021
  const verifier = randomBytes(32).toString('base64url');
  const challenge = createHash('sha256').update(verifier).digest('base64url');
  const authUrl = `${issuer}/protocol/openid-connect/auth?` + new URLSearchParams({
    client_id: 'lc-client', redirect_uri: redirectUri, response_type: 'code', scope: 'openid',
    state: 'st123456', code_challenge: challenge, code_challenge_method: 'S256',
  });
  const endSessionBase = `${issuer}/protocol/openid-connect/logout`;

  // Run Chromium browser lifecycle (AUTH-014 reset link, AUTH-021 reload mid-login, AUTH-020 multi-tab SSO, AUTH-017 provider logout)
  const pyOut = await runPython('tools/auth-lifecycle-browser.py', {
    expiredUrl, mailpitUrl,
    resetUrl,
    nextPassword,
    authUrl,
    endSessionBase,
    logoutRedirect,
    username: 'lc-user',
    redirectUri,
    issuer,
    verifier,
  });
  assert.match(pyOut, /AUTH lifecycle browser PASS/);
  assert.ok(lastCode, 'Expected PKCE code received by callback server');

  // Confirm old password rejected & new password accepted after Mailpit email reset!
  const oldPw = await fetch(`${issuer}/protocol/openid-connect/token`, {
    method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'password', client_id: 'lc-client', username: 'lc-user', password: initialPassword }),
  });
  assert.equal(oldPw.status, 400);
  const newPw = await fetch(`${issuer}/protocol/openid-connect/token`, {
    method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'password', client_id: 'lc-client', username: 'lc-user', password: nextPassword, scope: 'openid' }),
  });
  assert.equal(newPw.status, 200);
  const renewedAdmin=await fetch(`${origin}/realms/master/protocol/openid-connect/token`,{method:'POST',headers:{'content-type':'application/x-www-form-urlencoded'},body:new URLSearchParams({grant_type:'password',client_id:'admin-cli',username:'lc-admin',password:adminPassword})});
  assert.equal(renewedAdmin.status,200);
  const newUsers=await (await fetch(`${origin}/admin/realms/${realm}/users?email=lc-new%40example.invalid&exact=true`,{headers:{authorization:'Bearer '+(await renewedAdmin.json()).access_token}})).json();
  assert.equal(newUsers.length,1);
  assert.equal(newUsers[0].emailVerified,true);

  console.log('AUTH lifecycle PASS (AUTH-014/016/017/020/021)');
});
