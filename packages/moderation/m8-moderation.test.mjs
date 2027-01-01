import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { createServer as createHttpServer, request as httpRequest } from 'node:http';
import test from 'node:test';
import { evaluateCustomFilters, verifyWebhookSignature } from '../platform/moderation-filters.mjs';
import { formatComplianceExportArtifact } from './compliance-worker.mjs';
import { parseCsv, sanitizeCsvCell, serializeCsv } from './csv-codec.mjs';
import {
  compileKeywordMatcher,
  contextMatchesFilter,
  escapeRegExp,
  evaluateCustomFiltersV2,
  normalizeFilterInput,
} from './custom-filters.mjs';
import { classifyContent, classifyModerationTarget, classifyProfile, MODERATION_LABELS } from './local-classifier.mjs';
import {
  buildVapidJwt,
  buildWebhookAad,
  createWebhookKeyRing,
  executePinnedPostRequest,
  generateVapidKeyPair,
  normalizeDomainBlockDomain,
  normalizeNotificationPolicyInput,
  obfuscateDomain,
  validateDomainBlockInput,
  validatePushSubscriptionInput,
  validateTargetUrlWithLoopbackPolicy,
  validateWebhookInput,
  verifyVapidJwt,
} from './moderation.mjs';
import { createModerationHttpHandler } from './moderation-http.mjs';
import { deliverWebPushMessage } from './web-push-worker.mjs';
import { deliverSignedWebhook } from './webhook-worker.mjs';

test('CustomFilter v2: regex-safe keywords (wholeWord true/false), special chars, expiry, 5 contexts + legacy equivalence, statusIds', () => {
  assert.equal(escapeRegExp('c++ [tag] (foo).*?'), 'c\\+\\+ \\[tag\\] \\(foo\\)\\.\\*\\?');

  const cppWhole = compileKeywordMatcher('c++', true);
  assert.equal(cppWhole.test('Using C++ on set'), true);
  assert.equal(cppWhole.test('Using c++20 compiler'), false);

  const bracketWhole = compileKeywordMatcher('[spoiler]', true);
  assert.equal(bracketWhole.test('Read [spoiler] before opening'), true);

  const parenPartial = compileKeywordMatcher('(foo)', false);
  assert.equal(parenPartial.test('bar(foo)baz'), true);

  // Context equivalence: 5 canonical contexts + legacy 'feed'/'search'
  assert.equal(contextMatchesFilter(['home'], 'feed'), true);
  assert.equal(contextMatchesFilter(['public'], 'feed'), true);
  assert.equal(contextMatchesFilter(['thread'], 'feed'), true);
  assert.equal(contextMatchesFilter(['notifications'], 'feed'), false);
  assert.equal(contextMatchesFilter(['public'], 'search'), true);
  assert.equal(contextMatchesFilter(['search'], 'public'), true);
  assert.equal(contextMatchesFilter(['account'], 'account'), true);

  const now = Date.parse('2026-12-28T12:00:00Z');
  const postA = randomUUID();
  const postB = randomUUID();

  const filters = [
    {
      id: 'f-warn',
      title: 'C++ & Tag Filter',
      action: 'warn',
      contexts: ['home', 'thread'],
      expiresAt: '2026-12-29T00:00:00Z',
      keywords: [
        { keyword: 'c++', wholeWord: true },
        { keyword: '[tag]', wholeWord: true },
        { keyword: '(foo)', wholeWord: false },
      ],
      statusIds: [],
    },
    {
      id: 'f-blur-expired',
      title: 'Expired Blur',
      action: 'blur',
      contexts: ['public'],
      expiresAt: '2026-12-28T11:59:00Z',
      keywords: [{ keyword: 'expiredword', wholeWord: false }],
      statusIds: [],
    },
    {
      id: 'f-hide-status',
      title: 'Specific Status Hide',
      action: 'hide',
      contexts: ['public'],
      expiresAt: null,
      keywords: [],
      statusIds: [postA],
    },
  ];

  // Legacy bridge evaluateCustomFilters matches v2 keywords
  const resWarn = evaluateCustomFilters('Testing [tag] and (foo) inside c++ note', filters, 'feed', now);
  assert.equal(resWarn.action, 'warn');
  assert.deepEqual(resWarn.matched, ['c++', '[tag]', '(foo)']);

  // Expired filter ignored
  const resExp = evaluateCustomFiltersV2('contains expiredword here', filters, 'public', now);
  assert.equal(resExp.action, 'none');

  // statusIds match + severity precedence (hide > warn)
  const resStatus = evaluateCustomFiltersV2('unrelated body with c++', filters, 'feed', now, { statusId: postA });
  assert.equal(resStatus.action, 'hide');
  assert.equal(resStatus.matchedFilters.length, 2);

  // Non-matching statusId does not trigger hide
  const resOtherStatus = evaluateCustomFiltersV2('unrelated body', filters, 'public', now, { statusId: postB });
  assert.equal(resOtherStatus.action, 'none');

  // normalizeFilterInput defaults to all 5 canonical contexts
  const norm = normalizeFilterInput({
    title: 'Set spoilers',
    action: 'blur',
    keywords: [{ keyword: 'finale', wholeWord: true }, { keyword: 'finale', wholeWord: true }],
    statusIds: [postA.toUpperCase()],
  });
  assert.deepEqual(norm.contexts, ['home', 'notifications', 'public', 'thread', 'account']);
  assert.equal(norm.keywords.length, 1);
  assert.deepEqual(norm.statusIds, [postA.toLowerCase()]);
  assert.throws(() => normalizeFilterInput({ title: '', phrase: '' }), /INVALID_FILTER_TITLE/);
  assert.throws(() => normalizeFilterInput({ title: 'x', action: 'ban' }), /INVALID_FILTER_ACTION/);
  assert.throws(() => normalizeFilterInput({ title: 'x', contexts: ['unknown_ctx'] }), /INVALID_FILTER_CONTEXT/);
  assert.throws(() => normalizeFilterInput({ title: 'x', statusIds: ['not-a-uuid'] }), /INVALID_FILTER_STATUS_ID/);
});

test('local-classifier: deterministic heuristics, zero network calls, reversible ADR-018 flags', () => {
  // Deterministic replay
  const input = {
    targetType: 'POST',
    title: 'Anamorphic Prime Bench Test',
    body: 'We tested our vintage anamorphic prime set on Stage 4 and measured edge flare tradeoffs. What do you use for call sheet lighting notes?',
    tags: ['cinematography', 'film'],
  };
  const r1 = classifyModerationTarget(input);
  const r2 = classifyModerationTarget(input);
  assert.deepEqual(r1, r2);
  assert.ok(MODERATION_LABELS.includes(r1.label));
  assert.equal(r1.reversible, true);
  assert.equal(r1.requiresHumanAppeal, true);
  assert.equal(r1.engine, 'local-heuristic-v1');
  assert.equal(r1.suggestedSeverity, 'NONE');
  assert.ok(r1.compellingnessScore > 0.3);

  // Spam / harmful / inciting / low-quality cases
  const spam = classifyContent({
    title: 'Buy cheap SEO backlinks',
    body: 'Guaranteed profit crypto airdrop! https://a.invalid https://b.invalid https://c.invalid https://d.invalid',
    duplicateCount: 4,
  });
  assert.equal(spam.label, 'clear_and_obvious_spam');
  assert.equal(spam.suggestedSeverity, 'TEMPORARY_HOLD');
  assert.equal(spam.reversible, true);
  assert.equal(spam.requiresHumanAppeal, true);

  const harmful = classifyContent({ body: 'Stop publishing home address and doxing crew members' });
  assert.equal(harmful.label, 'clear_and_obvious_harmful');
  assert.equal(harmful.suggestedSeverity, 'TEMPORARY_HOLD');

  const inciting = classifyContent({ body: 'We should incite violence and attack them tonight' });
  assert.equal(inciting.label, 'clear_and_obvious_inciting');
  assert.equal(inciting.suggestedSeverity, 'TEMPORARY_HOLD');

  const lowQ = classifyContent({ body: 'test' });
  assert.equal(lowQ.label, 'clear_and_obvious_low_quality');

  // Conservative profile classifier: normal creator profile gets no_moderation_label
  const okProf = classifyProfile({
    name: 'Asha Rao',
    username: 'asharao_dop',
    summary: 'Director of photography based in Hyderabad.',
  });
  assert.equal(okProf.label, 'no_moderation_label');
  assert.equal(okProf.reversible, true);
  assert.equal(okProf.requiresHumanAppeal, true);

  const spamProf = classifyModerationTarget({
    targetType: 'PROFILE',
    name: 'Crypto Airdrop Guaranteed Profit',
    username: 'spammer99',
    summary: 'Buy cheap backlinks now',
  });
  assert.equal(spamProf.label, 'clear_and_obvious_spam');
  assert.equal(spamProf.suggestedSeverity, 'TEMPORARY_HOLD');
});

test('csv-codec: RFC 4180 round-trip and formula-injection neutralization (=, +, -, @, tab, CR)', () => {
  for (const dangerous of ['=cmd|calc', '+1+1', '-1+1', '@SUM(A1:A2)', '\t=1', '\r=1']) {
    const safe = sanitizeCsvCell(dangerous);
    assert.ok(safe.startsWith("'"), `Expected formula neutralization prefix for ${JSON.stringify(dangerous)}, got ${safe}`);
  }

  const headers = ['domain', 'severity', 'reason', 'public_comment', 'private_comment'];
  const rows = [
    {
      domain: 'spam.example.invalid',
      severity: 'suspend',
      reason: 'Quoted "comma, here"\nand newline',
      public_comment: '=HYPERLINK("http://evil.invalid","click")',
      private_comment: '+cmd|ops',
    },
    {
      domain: 'noisy.example.invalid',
      severity: 'silence',
      reason: '-2+3',
      public_comment: '@SUM(1,2)',
      private_comment: '\tinjected',
    },
  ];

  const csv = serializeCsv(headers, rows);
  assert.ok(!csv.includes(',=HYPERLINK'), 'Leading = must be neutralized');
  assert.ok(!csv.includes(',+cmd'), 'Leading + must be neutralized');
  assert.ok(!csv.includes(',-2+3'), 'Leading - must be neutralized');
  assert.ok(!csv.includes(',@SUM'), 'Leading @ must be neutralized');

  const parsed = parseCsv(csv);
  assert.deepEqual(parsed.headers, headers);
  assert.equal(parsed.rows.length, 2);
  assert.equal(parsed.rows[0].domain, 'spam.example.invalid');
  assert.equal(parsed.rows[0].reason, 'Quoted "comma, here"\nand newline');
  assert.equal(parsed.rows[0].public_comment, "'=HYPERLINK(\"http://evil.invalid\",\"click\")");
  assert.equal(parsed.rows[0].private_comment, "'+cmd|ops");
  assert.equal(parsed.rows[1].reason, "'-2+3");
  assert.equal(parsed.rows[1].public_comment, "'@SUM(1,2)");
  assert.equal(parsed.rows[1].private_comment, "'\tinjected");

  assert.throws(() => parseCsv('"unclosed quote'), /INVALID_CSV/);
});

test('moderation helpers: NotificationPolicy v2, domain_block normalization/obfuscation, KeyRing AES-GCM + AAD, ES256 VAPID JWT, SSRF policy', () => {
  // NotificationPolicy v2
  const pol = normalizeNotificationPolicyInput({
    forNotFollowing: 'drop',
    forNotFollowers: 'filter',
    forNewAccounts: 'accept',
    forPrivateMentions: 'drop',
    forLimitedAccounts: 'filter',
    forBots: 'drop',
  });
  assert.deepEqual(pol, {
    forNotFollowing: 'drop',
    forNotFollowers: 'filter',
    forNewAccounts: 'accept',
    forPrivateMentions: 'drop',
    forLimitedAccounts: 'filter',
    forBots: 'drop',
  });
  const polFallback = normalizeNotificationPolicyInput({ filterNotFollowing: true, filterBots: false });
  assert.equal(polFallback.forNotFollowing, 'filter');
  assert.equal(polFallback.forBots, 'accept');
  assert.throws(() => normalizeNotificationPolicyInput({ forBots: 'block_all' }), err => err.code === 'INVALID_NOTIFICATION_POLICY');

  // domain_block normalization & obfuscation
  assert.equal(normalizeDomainBlockDomain('https://Spam.Example.COM/'), 'spam.example.com');
  const obf = obfuscateDomain('bad-actor.example.invalid');
  assert.ok(obf.includes('*'));
  assert.notEqual(obf, 'bad-actor.example.invalid');
  assert.throws(() => normalizeDomainBlockDomain('localhost'), err => err.code === 'INVALID_DOMAIN');
  assert.throws(() => normalizeDomainBlockDomain('service.internal'), err => err.code === 'INVALID_DOMAIN');
  const validBlock = validateDomainBlockInput({
    domain: 'Bad.Example.Invalid',
    severity: 'suspend',
    reason: 'Abuse',
    obfuscate: true,
    privateComment: 'internal note',
  });
  assert.equal(validBlock.domain, 'bad.example.invalid');
  assert.equal(validBlock.obfuscate, true);

  // Webhook KeyRing AES-256-GCM seal/open with exact AAD
  const ring = createWebhookKeyRing();
  const aad = buildWebhookAad('11111111-1111-4111-8111-111111111111', '22222222-2222-4222-8222-222222222222');
  const env = ring.encrypt('whsec_super_secret_value_123456', aad);
  assert.equal(env.alg, 'aes-256-gcm');
  assert.equal(ring.decrypt(env, aad), 'whsec_super_secret_value_123456');
  assert.throws(() => ring.decrypt(env, buildWebhookAad('99999999-9999-4999-8999-999999999999', '22222222-2222-4222-8222-222222222222')));

  // ES256 VAPID JWT build & verify
  const vapid = generateVapidKeyPair();
  const nowSec = Math.floor(Date.now() / 1000);
  const jwt = buildVapidJwt({ audience: 'https://push.example.invalid/send/123', privateKey: vapid.privateKey, nowSec });
  const verified = verifyVapidJwt(jwt, vapid.publicKey);
  assert.equal(verified.ok, true);
  assert.equal(verified.payload.aud, 'https://push.example.invalid');
  const otherKeys = generateVapidKeyPair();
  assert.equal(verifyVapidJwt(jwt, otherKeys.publicKey).ok, false);

  // SSRF policy: strict default blocks loopback & private IPs; explicit loopback opt-in allows ONLY loopback
  assert.throws(() => validateTargetUrlWithLoopbackPolicy('http://127.0.0.1:8080/hook'), /HTTPS_REQUIRED|PRIVATE_HOST/);
  assert.throws(() => validateTargetUrlWithLoopbackPolicy('https://169.254.169.254/latest/meta-data'), /PRIVATE_HOST/);
  assert.throws(() => validateTargetUrlWithLoopbackPolicy('https://10.0.0.1/hook'), /PRIVATE_HOST/);
  assert.throws(() => validateTargetUrlWithLoopbackPolicy('https://192.168.1.1/hook'), /PRIVATE_HOST/);
  assert.equal(
    validateTargetUrlWithLoopbackPolicy('http://127.0.0.1:9000/hook', { allowLoopbackHttp: true }),
    'http://127.0.0.1:9000/hook',
  );
  // Even with allowLoopbackHttp=true, private/link-local targets MUST still fail closed!
  assert.throws(() => validateTargetUrlWithLoopbackPolicy('https://169.254.169.254/latest', { allowLoopbackHttp: true }), /PRIVATE_HOST/);
  assert.throws(() => validateTargetUrlWithLoopbackPolicy('https://10.0.0.1/hook', { allowLoopbackHttp: true }), /PRIVATE_HOST/);
  assert.throws(() => validateTargetUrlWithLoopbackPolicy('https://192.168.1.1/hook', { allowLoopbackHttp: true }), /PRIVATE_HOST/);

  assert.equal(
    validatePushSubscriptionInput({ endpoint: 'http://127.0.0.1:9001/push', p256dh: 'key1', authSecret: 'auth1' }, { allowLoopbackHttp: true }).endpoint,
    'http://127.0.0.1:9001/push',
  );
  assert.throws(
    () => validateWebhookInput({ name: 'Bad', targetUrl: 'https://192.168.1.1/wh', eventTypes: ['*'] }, { allowLoopbackHttp: true }),
    err => err.code === 'PRIVATE_HOST_BLOCKED',
  );
});

test('web-push-worker & webhook-worker: loopback HTTP delivery, HMAC-SHA256 verification, VAPID JWT verification, and strict SSRF rejection', async t => {
  const receivedHooks = [];
  const receivedPushes = [];

  const mockSrv = createHttpServer(async (req, res) => {
    const chunks = [];
    for await (const ch of req) chunks.push(ch);
    const body = Buffer.concat(chunks).toString('utf8');
    if (req.url === '/webhook') {
      receivedHooks.push({ headers: req.headers, body });
      res.writeHead(202, { 'content-type': 'application/json' });
      res.end('{"accepted":true}');
      return;
    }
    if (req.url === '/push') {
      receivedPushes.push({ headers: req.headers, body });
      res.writeHead(201);
      res.end();
      return;
    }
    res.writeHead(404);
    res.end();
  });

  await new Promise(resolve => mockSrv.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => mockSrv.close(resolve)));
  const port = mockSrv.address().port;

  // 1. Outbound signed webhook delivery over explicit loopback opt-in
  const ring = createWebhookKeyRing();
  const webhookId = randomUUID();
  const ownerId = randomUUID();
  const rawSecret = 'whsec_local_test_secret_abcdef0123456789';
  const envelope = ring.encrypt(rawSecret, buildWebhookAad(webhookId, ownerId));
  const nowSec = Math.floor(Date.now() / 1000);

  const hookRes = await deliverSignedWebhook(
    {
      deliveryId: randomUUID(),
      webhookId,
      ownerId,
      targetUrl: `http://127.0.0.1:${port}/webhook`,
      eventType: 'content_flag.decided',
      payloadJson: { flagId: 'f-1', decision: 'RETAINED' },
      secretEnvelope: envelope,
    },
    { keyRing: ring, nowSec, testLoopbackTransport: { allowLoopback: true, allowHttp: true } },
  );
  assert.equal(hookRes.ok, true);
  assert.equal(hookRes.statusCode, 202);
  assert.equal(receivedHooks.length, 1);
  const sigHeader = receivedHooks[0].headers['x-manfund-signature-256'];
  assert.equal(verifyWebhookSignature(rawSecret, sigHeader, receivedHooks[0].body, { nowSec }), true);
  assert.equal(verifyWebhookSignature('wrong_secret', sigHeader, receivedHooks[0].body, { nowSec }), false);

  // 2. Web Push delivery over explicit loopback opt-in + ES256 VAPID JWT verify
  const vapid = generateVapidKeyPair();
  const pushRes = await deliverWebPushMessage(
    {
      deliveryId: randomUUID(),
      endpoint: `http://127.0.0.1:${port}/push`,
      title: 'Moderation Notice',
      body: 'Your appeal was reviewed.',
      targetPath: '/moderation',
    },
    { vapidKeys: vapid, testLoopbackTransport: { allowLoopback: true, allowHttp: true } },
  );
  assert.equal(pushRes.ok, true);
  assert.equal(pushRes.statusCode, 201);
  assert.equal(receivedPushes.length, 1);
  const authHeader = String(receivedPushes[0].headers.authorization || '');
  const jwtMatch = /^vapid t=([^,]+),\s*k=([^\s,]+)$/.exec(authHeader);
  assert.ok(jwtMatch, `Expected vapid Authorization header, got ${authHeader}`);
  assert.equal(jwtMatch[2], vapid.publicKeyBase64Url);
  assert.equal(verifyVapidJwt(jwtMatch[1], vapid.publicKey).ok, true);

  // 3. Strict SSRF rejection for 169.254.169.254, 10.0.0.1, 192.168.1.1 & DNS rebinding to private IP
  for (const blockedUrl of [
    'https://169.254.169.254/latest/meta-data',
    'https://10.0.0.1/internal',
    'https://192.168.1.1/admin',
  ]) {
    const blockedPush = await deliverWebPushMessage({ endpoint: blockedUrl, title: 'x', body: 'y' });
    assert.equal(blockedPush.ok, false);
    assert.equal(blockedPush.blockedSsrf, true);

    const blockedHook = await deliverSignedWebhook({
      webhookId,
      ownerId,
      targetUrl: blockedUrl,
      eventType: 'test',
      payloadJson: {},
      secret: rawSecret,
    });
    assert.equal(blockedHook.ok, false);
    assert.equal(blockedHook.blockedSsrf, true);
  }

  // DNS resolution returning 169.254.169.254 or 10.0.0.1 is blocked even for https://public-name.invalid
  const rebindRes = await executePinnedPostRequest({
    url: 'https://rebind-check.example.invalid/hook',
    body: '{}',
    dnsLookup: async () => [{ address: '169.254.169.254', family: 4 }],
  });
  assert.equal(rebindRes.ok, false);
  assert.equal(rebindRes.blockedSsrf, true);
  assert.equal(rebindRes.reason, 'SSRF_NON_PUBLIC_IP');
});

test('compliance-worker: formatComplianceExportArtifact outputs formula-safe CSV and JSON with SHA-256', () => {
  const sample = {
    scope: 'moderation_report',
    retentionDaysApplied: 180,
    rows: [
      {
        record_type: 'account_warning',
        record_id: 'w-1',
        account_id: 'a-1',
        created_at: '2026-12-28T00:00:00Z',
        summary: '=cmd|calc',
      },
      {
        record_type: 'content_flag',
        record_id: 'f-1',
        account_id: 'a-2',
        created_at: '2026-12-28T01:00:00Z',
        summary: '@SUM(A1:A2)',
      },
    ],
  };

  const csvOut = formatComplianceExportArtifact(sample, 'csv');
  assert.equal(csvOut.format, 'csv');
  assert.equal(csvOut.rowCount, 2);
  assert.equal(csvOut.retentionDays, 180);
  assert.equal(csvOut.artifactSha256, createHash('sha256').update(csvOut.artifactText, 'utf8').digest('hex'));
  const parsed = parseCsv(csvOut.artifactText);
  assert.equal(parsed.rows[0].summary, "'=cmd|calc");
  assert.equal(parsed.rows[1].summary, "'@SUM(A1:A2)");

  const jsonOut = formatComplianceExportArtifact(sample, 'json');
  assert.equal(jsonOut.format, 'json');
  const parsedJson = JSON.parse(jsonOut.artifactText);
  assert.equal(parsedJson.retentionDaysApplied, 180);
  assert.equal(parsedJson.rowCount, 2);
  assert.equal(parsedJson.rows.length, 2);
  assert.equal(jsonOut.artifactSha256, createHash('sha256').update(jsonOut.artifactText, 'utf8').digest('hex'));
});

test('moderation-http: RFC 8058 form validation, 405 method enforcement, 404 traversal, and 413 payload cap', async t => {
  const srv = createHttpServer(createModerationHttpHandler({ authPool: null }));
  await new Promise(resolve => srv.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => srv.close(resolve)));
  const base = `http://127.0.0.1:${srv.address().port}`;

  // Malformed RFC 8058 form body -> 400 INVALID_RFC8058_BODY
  const badForm = await fetch(`${base}/api/v1/moderation/email/unsubscribe?token=abc`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: 'foo=bar',
  });
  assert.equal(badForm.status, 400);
  assert.equal((await badForm.json()).error, 'INVALID_RFC8058_BODY');

  // Public openapi.json & metrics work without authPool
  const oai = await fetch(`${base}/api/v1/moderation/openapi.json`);
  assert.equal(oai.status, 200);
  assert.equal((await oai.json()).openapi, '3.1.0');

  const metrics = await fetch(`${base}/metrics`);
  assert.equal(metrics.status, 200);
  assert.match(await metrics.text(), /manfund_up 1/);

  // 405 & 404 traversal & 413 payload limit
  assert.equal((await fetch(`${base}/api/v1/moderation/filters`, { method: 'DELETE' })).status, 405);
  assert.equal((await fetch(`${base}/api/v1/moderation/filters/upsert`, { method: 'GET' })).status, 405);
  assert.equal((await fetch(`${base}/api/v1/moderation/../auth/me`)).status, 404);

  const oversizedForm = await fetch(`${base}/api/v1/moderation/email/unsubscribe`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: `List-Unsubscribe=One-Click&token=${'a'.repeat(5000)}`,
  });
  assert.equal(oversizedForm.status, 413);
  assert.equal((await oversizedForm.json()).error, 'PAYLOAD_TOO_LARGE');
});

test('Gate 2 regression 1: CSV leading-whitespace/newline formula injection neutralization', () => {
  for (const wsFormula of [' =cmd|calc', '   +1', ' -2+3', ' @SUM(A1)', '\n=cmd|calc']) {
    const safe = sanitizeCsvCell(wsFormula);
    assert.ok(safe.startsWith("'"), `Expected leading ' neutralization for ${JSON.stringify(wsFormula)}, got ${JSON.stringify(safe)}`);
  }
});

test('Gate 2 regression 2: verifyVapidJwt rejects expired ES256 VAPID JWTs', () => {
  const vapid = generateVapidKeyPair();
  const nowSec = Math.floor(Date.now() / 1000);
  const expiredJwt = buildVapidJwt({
    audience: 'https://push.example.invalid/ep',
    privateKey: vapid.privateKey,
    expiresInSeconds: -60,
    nowSec,
  });
  const expResult = verifyVapidJwt(expiredJwt, vapid.publicKey);
  assert.equal(expResult.ok, false, 'Expired VAPID JWT must be rejected');
});

test('Gate 2 regression 3: CustomFilter v2 wholeWord respects Unicode word boundaries', () => {
  assert.equal(compileKeywordMatcher('über', true).test('äüber'), false);
  assert.equal(compileKeywordMatcher('café', true).test('caféé'), false);
  assert.equal(compileKeywordMatcher('café', true).test('great café!'), true);
});

test('Gate 2 regression 4: compliance/jobs/create rejects invalid dateFrom/dateTo with 400 instead of 500', async () => {
  const { postgresModeration } = await import('./postgres-moderation.mjs');
  const mockPool = {
    async connect() {
      return {
        async query(sql) {
          if (sql.includes('require_active_actor')) {
            return { rows: [{ account_id: '11111111-1111-4111-8111-111111111111' }] };
          }
          return { rows: [] };
        },
        release() {},
      };
    },
  };
  const badDateRes = await postgresModeration(mockPool, {
    route: 'compliance/jobs/create',
    method: 'POST',
    token: 'validtoken12345678',
    body: { scope: 'account_archive', dateFrom: 'not-a-date' },
  });
  assert.equal(badDateRes[0], 400, `Expected 400 on invalid dateFrom, got ${JSON.stringify(badDateRes)}`);
});

test('Gate 2 regression 5: moderation-http returns clean 413 PAYLOAD_TOO_LARGE with connection: close for content-length and streaming JSON & CSV overflows', async t => {
  const srv = createHttpServer(createModerationHttpHandler({ authPool: null }));
  await new Promise(resolve => srv.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => srv.close(resolve)));
  const base = `http://127.0.0.1:${srv.address().port}`;

  const bigJsonRes = await fetch(`${base}/api/v1/moderation/classify`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ body: 'x'.repeat(140 * 1024) }),
  });
  assert.equal(bigJsonRes.status, 413);
  assert.equal(bigJsonRes.headers.get('connection'), 'close');
  assert.equal((await bigJsonRes.json()).error, 'PAYLOAD_TOO_LARGE');

  const bigCsvRes = await fetch(`${base}/api/v1/moderation/domain-blocks/import.csv`, {
    method: 'POST',
    headers: { 'content-type': 'text/csv' },
    body: `domain,severity,reason\n${'a'.repeat(1024 * 1024 + 64)},suspend,spam\n`,
  });
  assert.equal(bigCsvRes.status, 413);
  assert.equal(bigCsvRes.headers.get('connection'), 'close');
  assert.equal((await bigCsvRes.json()).error, 'PAYLOAD_TOO_LARGE');

  const sendChunked = (path, contentType, payload) =>
    new Promise((resolve, reject) => {
      const req = httpRequest(`${base}${path}`, {
        method: 'POST',
        headers: { 'content-type': contentType, 'transfer-encoding': 'chunked' },
      }, (res) => {
        const chunks = [];
        res.on('data', c => chunks.push(c));
        res.on('end', () => resolve({
          status: res.statusCode,
          headers: res.headers,
          json: JSON.parse(Buffer.concat(chunks).toString('utf8')),
        }));
      });
      req.on('error', reject);
      const mid = Math.floor(payload.length / 2);
      req.write(payload.subarray(0, mid));
      setTimeout(() => req.end(payload.subarray(mid)), 10);
    });

  const streamJsonRes = await sendChunked(
    '/api/v1/moderation/classify',
    'application/json',
    Buffer.from(JSON.stringify({ body: 'y'.repeat(140 * 1024) })),
  );
  assert.equal(streamJsonRes.status, 413);
  assert.equal(streamJsonRes.headers.connection, 'close');
  assert.equal(streamJsonRes.json.error, 'PAYLOAD_TOO_LARGE');

  const streamCsvRes = await sendChunked(
    '/api/v1/moderation/domain-blocks/import.csv',
    'text/csv',
    Buffer.from(`domain,severity,reason\n${'b'.repeat(1024 * 1024 + 128)},suspend,spam\n`),
  );
  assert.equal(streamCsvRes.status, 413);
  assert.equal(streamCsvRes.headers.connection, 'close');
  assert.equal(streamCsvRes.json.error, 'PAYLOAD_TOO_LARGE');
});
