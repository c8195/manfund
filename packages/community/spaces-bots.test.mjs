import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createServer as createHttpServer } from 'node:http';
import test from 'node:test';
import { createWebhookKeyRing } from '../moderation/moderation.mjs';
import { postgresSpacesBots } from './postgres-spaces-bots.mjs';
import {
  buildSlashCommandAad,
  computePkceS256Challenge,
  decryptSlashHmacSecret,
  encryptSlashHmacSecret,
  executeSlashCommandWebhook,
  M9_SPACES_BOTS_ROUTES,
  sanitizeSlashResponseText,
  signSlashCommandPayload,
  validateBotCreateInput,
  validateOAuthAppInput,
  validateOAuthAuthorizeInput,
  validateOAuthRedirectUri,
  validateOAuthTokenExchangeInput,
  validateSlashCommandInput,
  validateSubcommunityInput,
  verifyPkceS256,
  verifySlashCommandSignature,
} from './spaces-bots.mjs';
import { createSpacesBotsHttpHandler } from './spaces-bots-http.mjs';

test('subcommunity validation: slug, domain, locale, BIDI stripping, and bounds', () => {
  const valid = validateSubcommunityInput({
    slug: 'camera-guild',
    displayName: 'Camera \u202EGuild',
    domain: 'Camera.MANFUND.invalid',
    isRoot: true,
    defaultLocale: 'en-US',
    rulesMarkdown: 'Be respectful\u2066.',
    discoverable: false,
  });
  assert.equal(valid.slug, 'camera-guild');
  assert.equal(valid.displayName, 'Camera Guild');
  assert.equal(valid.domain, 'camera.manfund.invalid');
  assert.equal(valid.isRoot, true);
  assert.equal(valid.defaultLocale, 'en-US');
  assert.equal(valid.rulesMarkdown, 'Be respectful.');
  assert.equal(valid.discoverable, false);

  assert.throws(() => validateSubcommunityInput({ slug: 'a', displayName: 'Ok' }), err => err.code === 'INVALID_SLUG');
  assert.throws(() => validateSubcommunityInput({ slug: 'ok-slug', displayName: 'X' }), err => err.code === 'INVALID_DISPLAY_NAME');
  assert.throws(() => validateSubcommunityInput({ slug: 'ok-slug', displayName: 'Ok Space', domain: 'bad..domain' }), err => err.code === 'INVALID_DOMAIN');
  assert.throws(() => validateSubcommunityInput({ slug: 'ok-slug', displayName: 'Ok Space', defaultLocale: 'english_us' }), err => err.code === 'INVALID_LOCALE');
});

test('bot validation: handle format, scopes, and non-bot creator / duplicate handle PG mapping', async () => {
  const validBot = validateBotCreateInput({
    botHandle: '@Slate_Bot1',
    displayName: 'Slate Assistant',
    description: 'Automates \u202Ecall sheets',
    scopes: ['post:write', 'channel:read', 'post:write'],
  });
  assert.equal(validBot.botHandle, 'slate_bot1');
  assert.equal(validBot.displayName, 'Slate Assistant');
  assert.equal(validBot.description, 'Automates call sheets');
  assert.deepEqual(validBot.scopes, ['post:write', 'channel:read']);

  assert.throws(() => validateBotCreateInput({ botHandle: 'ab', displayName: 'Bot' }), err => err.code === 'INVALID_BOT_HANDLE');
  assert.throws(() => validateBotCreateInput({ botHandle: 'a'.repeat(31), displayName: 'Bot' }), err => err.code === 'INVALID_BOT_HANDLE');
  assert.throws(() => validateBotCreateInput({ botHandle: 'good_bot', displayName: 'Bot', scopes: ['admin:all'] }), err => err.code === 'INVALID_BOT_SCOPES');

  // Mock PG errors: BOT_CANNOT_CREATE_BOT -> 403, BOT_HANDLE_TAKEN -> 409
  const botActorPool = {
    async connect() {
      return {
        async query(sql) {
          if (sql.includes('require_active_actor')) {
            return { rows: [{ account_id: '11111111-1111-4111-8111-111111111111' }] };
          }
          if (sql.includes('create_bot_account')) {
            throw Object.assign(new Error('BOT_CANNOT_CREATE_BOT'), { code: '42501' });
          }
          return { rows: [] };
        },
        release() {},
      };
    },
  };
  const [stBotDeny, dBotDeny] = await postgresSpacesBots(botActorPool, {
    route: 'bots/create',
    method: 'POST',
    token: 'tok_bot_123456',
    body: { botHandle: 'sub_bot', displayName: 'Sub Bot' },
  });
  assert.equal(stBotDeny, 403);
  assert.equal(dBotDeny.error, 'BOT_CANNOT_CREATE_BOT');

  const dupHandlePool = {
    async connect() {
      return {
        async query(sql) {
          if (sql.includes('require_active_actor')) {
            return { rows: [{ account_id: '11111111-1111-4111-8111-111111111111' }] };
          }
          if (sql.includes('create_bot_account')) {
            throw Object.assign(new Error('BOT_HANDLE_TAKEN'), { code: '23505' });
          }
          return { rows: [] };
        },
        release() {},
      };
    },
  };
  const [stDup, dDup] = await postgresSpacesBots(dupHandlePool, {
    route: 'bots/create',
    method: 'POST',
    token: 'tok_human_123456',
    body: { botHandle: 'taken_bot', displayName: 'Taken Bot' },
  });
  assert.equal(stDup, 409);
  assert.equal(dDup.error, 'BOT_HANDLE_TAKEN');
});

test('bots/post: authenticates via botToken only, checks disabled/scopes, and posts with authorIsBot=true', async () => {
  const botAccountId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  const channelId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

  const makeBotPool = ({ botInfo = null, isMember = true } = {}) => ({
    async connect() {
      return {
        async query(sql) {
          if (sql.includes('verify_bot_token')) {
            return { rows: [{ bot: botInfo }] };
          }
          if (sql.includes('FROM mf_community.workspace_channel')) {
            return { rows: [{ id: channelId, archived_at: null, is_member: isMember }] };
          }
          if (sql.includes('INSERT INTO mf_community.channel_post')) {
            return {
              rows: [{
                id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
                seq: 7,
                channel_id: channelId,
                author_id: botAccountId,
                root_post_id: null,
                body: 'Automated slate check',
                priority: 'standard',
                created_at: '2026-12-28T10:00:00Z',
              }],
            };
          }
          return { rows: [] };
        },
        release() {},
      };
    },
  });

  // Missing botToken -> 401
  const [stNoTok, dNoTok] = await postgresSpacesBots(makeBotPool(), {
    route: 'bots/post',
    method: 'POST',
    token: 'user_session_not_accepted_as_bot_token',
    botToken: null,
    body: { channelId, body: 'Hello' },
  });
  assert.equal(stNoTok, 401);
  assert.equal(dNoTok.error, 'INVALID_BOT_TOKEN');

  // Disabled/invalid bot token -> 401
  const [stDisabled, dDisabled] = await postgresSpacesBots(makeBotPool({ botInfo: null }), {
    route: 'bots/post',
    method: 'POST',
    botToken: 'mfb_disabled_token_123456',
    body: { channelId, body: 'Hello' },
  });
  assert.equal(stDisabled, 401);
  assert.equal(dDisabled.error, 'INVALID_BOT_TOKEN');

  // Missing scope -> 403 BOT_SCOPE_REQUIRED
  const [stScope, dScope] = await postgresSpacesBots(makeBotPool({
    botInfo: { accountId: botAccountId, botHandle: 'slate_bot', displayName: 'Slate Bot', scopes: ['channel:read'] },
  }), {
    route: 'bots/post',
    method: 'POST',
    botToken: 'mfb_read_only_123456',
    body: { channelId, body: 'Hello' },
  });
  assert.equal(stScope, 403);
  assert.equal(dScope.error, 'BOT_SCOPE_REQUIRED');

  // Valid bot post -> 201 with authorIsBot = true
  const [stOk, dOk] = await postgresSpacesBots(makeBotPool({
    botInfo: { accountId: botAccountId, botHandle: 'slate_bot', displayName: 'Slate Bot', scopes: ['post:write'] },
    isMember: true,
  }), {
    route: 'bots/post',
    method: 'POST',
    botToken: 'mfb_valid_token_123456',
    body: { channelId, body: 'Automated slate check' },
  });
  assert.equal(stOk, 201);
  assert.equal(dOk.target, 'channel');
  assert.equal(dOk.post.authorIsBot, true);
  assert.equal(dOk.post.authorHandle, 'slate_bot');
});

test('slash commands: SSRF rejection, AES-256-GCM AAD sealing, HMAC-SHA256 signing & replay, loopback execution & DNS rebinding block', async t => {
  // SSRF validation on upsert input
  assert.throws(() => validateSlashCommandInput({ triggerWord: 'meta', targetUrl: 'https://169.254.169.254/latest' }), err => err.code === 'PRIVATE_HOST_BLOCKED');
  assert.throws(() => validateSlashCommandInput({ triggerWord: 'lan', targetUrl: 'https://10.0.0.1/cmd' }), err => err.code === 'PRIVATE_HOST_BLOCKED');
  assert.throws(() => validateSlashCommandInput({ triggerWord: 'lan2', targetUrl: 'https://192.168.1.50/cmd' }), err => err.code === 'PRIVATE_HOST_BLOCKED');
  assert.throws(() => validateSlashCommandInput({ triggerWord: 'plain', targetUrl: 'http://example.invalid/cmd' }), err => err.code === 'HTTPS_REQUIRED');
  assert.throws(() => validateSlashCommandInput({ triggerWord: 'badflag', targetUrl: 'https://cmd.example.invalid/hook', enabled: 'yes' }), err => err.code === 'INVALID_ENABLED_FLAG');

  // AES-256-GCM AAD sealing
  const ring = createWebhookKeyRing();
  const cmdId = randomUUID();
  const ownerId = randomUUID();
  const secret = 'mfh_slash_secret_value_0123456789';
  const env = encryptSlashHmacSecret(secret, cmdId, ownerId, ring);
  assert.equal(buildSlashCommandAad(cmdId, ownerId), `slash:${cmdId}:${ownerId}`);
  assert.equal(decryptSlashHmacSecret(env, cmdId, ownerId, ring), secret);
  assert.throws(() => decryptSlashHmacSecret(env, randomUUID(), ownerId, ring));

  // HMAC sign + verify + replay tolerance
  const nowSec = Math.floor(Date.now() / 1000);
  const rawBody = JSON.stringify({ commandId: cmdId, text: '/slate day1' });
  const sig = signSlashCommandPayload(secret, nowSec, rawBody);
  assert.equal(verifySlashCommandSignature(secret, sig, rawBody, { nowSec }), true);
  assert.equal(verifySlashCommandSignature(secret, sig, rawBody, { nowSec: nowSec + 600 }), false);
  assert.equal(verifySlashCommandSignature('wrong_secret', sig, rawBody, { nowSec }), false);

  // Sanitization: BIDI stripped + <= 4000 chars
  const dirty = `Result \u202Eok ${'x'.repeat(4500)}`;
  const cleaned = sanitizeSlashResponseText(dirty);
  assert.equal(cleaned.length, 4000);
  assert.equal(cleaned.includes('\u202E'), false);

  // Loopback execution + DNS rebind blocking
  const received = [];
  const srv = createHttpServer(async (req, res) => {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const body = Buffer.concat(chunks).toString('utf8');
    received.push({ headers: req.headers, body });
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ responseType: 'in_channel', text: 'Call sheet \u202Eready' }));
  });
  await new Promise(resolve => srv.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => srv.close(resolve)));
  const port = srv.address().port;

  const prevLoopback = process.env.MANFUND_TEST_LOOPBACK_TARGETS;
  process.env.MANFUND_TEST_LOOPBACK_TARGETS = '1';
  t.after(() => {
    if (prevLoopback === undefined) delete process.env.MANFUND_TEST_LOOPBACK_TARGETS;
    else process.env.MANFUND_TEST_LOOPBACK_TARGETS = prevLoopback;
  });

  const okCmd = validateSlashCommandInput({
    triggerWord: 'slate',
    targetUrl: `http://127.0.0.1:${port}/slash`,
    enabled: true,
  });
  assert.equal(okCmd.enabled, true);

  const execOk = await executeSlashCommandWebhook({
    commandId: cmdId,
    ownerId,
    triggerWord: 'slate',
    targetUrl: okCmd.targetUrl,
    callerId: ownerId,
    callerHandle: 'director_a',
    commandText: '/slate scene-4',
    hmacSecretEnvelope: env,
    keyRing: ring,
    nowSec,
  });
  assert.equal(execOk.ok, true);
  assert.equal(execOk.blockedSsrf, false);
  assert.equal(execOk.responseType, 'in_channel');
  assert.equal(execOk.responseText, 'Call sheet ready');
  assert.equal(received.length, 1);
  assert.equal(verifySlashCommandSignature(secret, received[0].headers['x-manfund-signature-256'], received[0].body, { nowSec }), true);

  // DNS rebinding to private IP blocked
  const execRebind = await executeSlashCommandWebhook({
    commandId: cmdId,
    ownerId,
    triggerWord: 'slate',
    targetUrl: 'https://rebind.example.invalid/slash',
    callerId: ownerId,
    commandText: '/slate scene-4',
    hmacSecretEnvelope: env,
    keyRing: ring,
    dnsLookup: async () => [{ address: '169.254.169.254', family: 4 }],
  });
  assert.equal(execRebind.ok, false);
  assert.equal(execRebind.blockedSsrf, true);
  assert.equal(execRebind.reason, 'SSRF_NON_PUBLIC_IP');

  // Disabled command rejected with 403 COMMAND_DISABLED in postgresSpacesBots
  const disabledCmdPool = {
    async connect() {
      return {
        async query(sql) {
          if (sql.includes('require_active_actor')) {
            return { rows: [{ account_id: ownerId }] };
          }
          if (sql.includes('FROM mf_community.slash_command')) {
            return {
              rows: [{
                id: cmdId,
                owner_id: ownerId,
                channel_id: null,
                subcommunity_id: null,
                trigger_word: 'slate',
                display_name: '/slate',
                description: '',
                auto_complete: true,
                auto_complete_hint: '',
                target_url: `http://127.0.0.1:${port}/slash`,
                enabled: false,
              }],
            };
          }
          return { rows: [] };
        },
        release() {},
      };
    },
  };
  const [stDisabledCmd, dDisabledCmd] = await postgresSpacesBots(disabledCmdPool, {
    route: 'commands/execute',
    method: 'POST',
    token: 'tok_user_123456',
    body: { commandId: cmdId, commandText: '/slate test' },
  });
  assert.equal(stDisabledCmd, 403);
  assert.equal(dDisabledCmd.error, 'COMMAND_DISABLED');
});

test('OAuth2 PKCE (S256): trusted bypass forbidden, redirect URI rules, S256 verification, and zero secret bypass', async () => {
  // Reject isTrusted = true & requirePkce = false
  assert.throws(
    () => validateOAuthAppInput({
      displayName: 'Sneaky App',
      redirectUris: ['https://app.example.invalid/cb'],
      isTrusted: true,
    }),
    err => err.code === 'OAUTH_TRUSTED_BYPASS_FORBIDDEN',
  );
  assert.throws(
    () => validateOAuthAppInput({
      displayName: 'No PKCE App',
      redirectUris: ['https://app.example.invalid/cb'],
      requirePkce: false,
    }),
    err => err.code === 'OAUTH_PKCE_REQUIRED',
  );

  // Redirect URI strict validation
  assert.equal(validateOAuthRedirectUri('https://app.example.invalid/callback'), 'https://app.example.invalid/callback');
  assert.equal(validateOAuthRedirectUri('http://127.0.0.1:4123/cb'), 'http://127.0.0.1:4123/cb');
  assert.equal(validateOAuthRedirectUri('http://localhost:3000/cb'), 'http://localhost:3000/cb');
  assert.equal(validateOAuthRedirectUri('manfund://oauth/callback'), 'manfund://oauth/callback');
  assert.throws(() => validateOAuthRedirectUri('http://evil.example.invalid/cb'), err => err.code === 'INVALID_REDIRECT_URI');
  assert.throws(() => validateOAuthRedirectUri('https://app.example.invalid/cb#frag'), err => err.code === 'INVALID_REDIRECT_URI');
  assert.throws(() => validateOAuthRedirectUri('https://user:pass@app.example.invalid/cb'), err => err.code === 'INVALID_REDIRECT_URI');

  // PKCE S256 verifier <-> challenge
  const verifier = 'dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk';
  const challenge = computePkceS256Challenge(verifier);
  assert.equal(verifyPkceS256(verifier, challenge), true);
  assert.equal(verifyPkceS256('wrong_verifier_value_012345678901234567890123', challenge), false);

  const authReq = validateOAuthAuthorizeInput({
    clientId: 'mfoa_demo_client_1',
    redirectUri: 'http://127.0.0.1:3000/cb',
    codeChallenge: challenge,
    codeChallengeMethod: 'S256',
    scopes: ['read:profile', 'read:spaces'],
  });
  assert.equal(authReq.challengeMethod, 'S256');
  assert.throws(
    () => validateOAuthAuthorizeInput({
      clientId: 'mfoa_demo_client_1',
      redirectUri: 'http://127.0.0.1:3000/cb',
      codeChallenge: challenge,
      codeChallengeMethod: 'plain',
    }),
    err => err.code === 'INVALID_CODE_CHALLENGE_METHOD',
  );

  // Client-secret bypass attempt without codeVerifier -> 401 INVALID_PKCE_GRANT
  assert.throws(
    () => validateOAuthTokenExchangeInput({
      clientId: 'mfoa_demo_client_1',
      code: 'mfoc_code_1234',
      clientSecret: 'secret_bypass',
      redirectUri: 'http://127.0.0.1:3000/cb',
    }),
    err => err.status === 401 && err.code === 'INVALID_PKCE_GRANT',
  );

  // Mock PG PKCE exchange: 28P01 -> 401 INVALID_PKCE_GRANT, success -> 200 Bearer token
  const pkceFailPool = {
    async connect() {
      return {
        async query(sql) {
          if (sql.includes('exchange_oauth_pkce_code')) {
            throw Object.assign(new Error('PKCE_INVALID'), { code: '28P01' });
          }
          return { rows: [] };
        },
        release() {},
      };
    },
  };
  const [stFail, dFail] = await postgresSpacesBots(pkceFailPool, {
    route: 'oauth/token',
    method: 'POST',
    body: {
      clientId: 'mfoa_demo_client_1',
      code: 'mfoc_code_1234',
      codeVerifier: verifier,
      redirectUri: 'http://127.0.0.1:3000/cb',
    },
  });
  assert.equal(stFail, 401);
  assert.equal(dFail.error, 'INVALID_PKCE_GRANT');

  const pkceOkPool = {
    async connect() {
      return {
        async query(sql) {
          if (sql.includes('exchange_oauth_pkce_code')) {
            return {
              rows: [{
                info: {
                  accountId: '11111111-1111-4111-8111-111111111111',
                  clientId: 'mfoa_demo_client_1',
                  scopes: ['read:profile'],
                  expiresAt: '2026-12-28T11:00:00Z',
                },
              }],
            };
          }
          return { rows: [] };
        },
        release() {},
      };
    },
  };
  const [stOk, dOk] = await postgresSpacesBots(pkceOkPool, {
    route: 'oauth/token',
    method: 'POST',
    body: {
      clientId: 'mfoa_demo_client_1',
      code: 'mfoc_code_1234',
      codeVerifier: verifier,
      redirectUri: 'http://127.0.0.1:3000/cb',
    },
  });
  assert.equal(stOk, 200);
  assert.equal(dOk.tokenType, 'Bearer');
  assert.equal(dOk.scope, 'read:profile');
  assert.ok(dOk.accessToken.startsWith('mfoat_'));
});

test('spaces-bots-http: route dispatch, 405 method enforcement, 404 traversal, 413 cap, and 503 pool check', async t => {
  assert.equal(M9_SPACES_BOTS_ROUTES.size, 22);
  const srv = createHttpServer(createSpacesBotsHttpHandler({ authPool: null }));
  await new Promise(resolve => srv.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => srv.close(resolve)));
  const base = `http://127.0.0.1:${srv.address().port}`;

  assert.equal((await fetch(`${base}/api/v1/community/spaces`)).status, 503);
  assert.equal((await fetch(`${base}/api/v1/community/spaces`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })).status, 405);
  assert.equal((await fetch(`${base}/api/v1/community/spaces/upsert`, { method: 'GET' })).status, 405);
  assert.equal((await fetch(`${base}/api/v1/community/bots`, { method: 'DELETE' })).status, 405);
  assert.equal((await fetch(`${base}/api/v1/community/../auth/me`)).status, 404);

  const oversized = await fetch(`${base}/api/v1/community/spaces/upsert`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ slug: 'x', displayName: 'y', rulesMarkdown: 'a'.repeat(70 * 1024) }),
  });
  assert.equal(oversized.status, 413);
  assert.equal((await oversized.json()).error, 'PAYLOAD_TOO_LARGE');

  // Verify Bot header / X-Bot-Token and OAuth form-urlencoded exchange pass through HTTP handler
  let capturedBotToken = null;
  let capturedTokenBody = null;
  const mockPool = {
    async connect() {
      return {
        async query(sql, params) {
          if (sql.includes('verify_bot_token')) {
            capturedBotToken = params[0];
            return { rows: [{ bot: null }] };
          }
          if (sql.includes('exchange_oauth_pkce_code')) {
            capturedTokenBody = params;
            return {
              rows: [{
                info: {
                  accountId: '11111111-1111-4111-8111-111111111111',
                  clientId: params[0],
                  scopes: ['read'],
                  expiresAt: '2026-12-28T11:00:00Z',
                },
              }],
            };
          }
          return { rows: [] };
        },
        release() {},
      };
    },
  };
  const srv2 = createHttpServer(createSpacesBotsHttpHandler({ authPool: mockPool }));
  await new Promise(resolve => srv2.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => srv2.close(resolve)));
  const base2 = `http://127.0.0.1:${srv2.address().port}`;

  const botPostRes = await fetch(`${base2}/api/v1/community/bots/post`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      authorization: 'Bot mfb_header_token_123456',
    },
    body: JSON.stringify({ body: 'Hello' }),
  });
  assert.equal(botPostRes.status, 401);
  assert.ok(Buffer.isBuffer(capturedBotToken));

  const verifier = 'dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk';
  const formRes = await fetch(`${base2}/api/v1/community/oauth/token`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'authorization_code',
      client_id: 'mfoa_client_123',
      code: 'mfoc_auth_code_123',
      code_verifier: verifier,
      redirect_uri: 'http://127.0.0.1:3000/cb',
    }).toString(),
  });
  assert.equal(formRes.status, 200);
  const formJson = await formRes.json();
  assert.equal(formJson.tokenType, 'Bearer');
  assert.equal(capturedTokenBody[0], 'mfoa_client_123');
});
