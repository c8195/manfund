import assert from 'node:assert/strict';
import test from 'node:test';
import sharp from 'sharp';
import {
  buildOgCardSvg,
  HIDE_AVATAR_LABELS,
  isAvatarHidden,
  OG_CARD_HEIGHT,
  OG_CARD_WIDTH,
  renderOgCardMetadata,
  renderOgCardPng,
} from './og-card.mjs';
import { encodeQrMatrix, encodeQrSvg, QR_MAX_BYTES } from './qr-code.mjs';
import {
  evaluateSafeLinkRules,
  inspectDiscoverySafeLink,
  inspectSafeLink,
  isPrivateOrReservedHost,
  normalizeSafeLinkHost,
} from './safelink.mjs';
import { parseSearchDate, parseSearchOperators, SearchQueryError } from './search-operators.mjs';

test('SafeLink strict SSRF blocking covers localhost, RFC1918, loopback, link-local, CGNAT, IPv6, and integer/hex/octal hosts', () => {
  // Default inspectSafeLink preserves legacy superset-helpers behavior
  assert.equal(inspectSafeLink('https://127.0.0.1/admin').risk, 'WARN');

  const blockedUrls = [
    'https://localhost/admin',
    'https://api.localhost/v1',
    'https://printer.local/status',
    'https://db.internal/metrics',
    'https://127.0.0.1/admin',
    'https://127.255.0.1/',
    'https://10.0.0.1/',
    'https://172.16.0.1/',
    'https://172.31.255.254/',
    'https://192.168.1.1/',
    'https://169.254.169.254/latest/meta-data/',
    'https://100.64.0.1/',
    'https://100.127.255.254/',
    'https://0.0.0.0/',
    'https://[::1]/',
    'https://[fe80::1]/',
    'https://[fc00::1]/',
    'https://[fd12:3456::1]/',
    'https://[::ffff:127.0.0.1]/',
    'https://[::ffff:8.8.8.8]/',
    'https://2130706433/',
    'https://0x7f000001/',
    'https://0177.0.0.1/',
    'https://127.1/',
    'http://[::127.0.0.1]/',
    'http://[::7f00:1]/',
    'http://[::10.0.0.1]/',
    'http://[64:ff9b::127.0.0.1]/',
    'http://[64:ff9b:1::8.8.8.8]/',
    'https://localhost../',
    'https://127.0.0.1../',
    'http://224.0.0.1/',
    'http://255.255.255.255/',
    'http://198.18.0.1/',
    'javascript:alert(1)',
    'data:text/html,<script>alert(1)</script>',
    'https://example.invalid/\u202Eevil',
  ];

  for (const url of blockedUrls) {
    const res = inspectDiscoverySafeLink(url);
    assert.equal(res.allowed, false, `Expected ${url} to be blocked`);
    assert.equal(res.risk, 'BLOCKED', `Expected ${url} risk=BLOCKED`);
  }

  assert.equal(isPrivateOrReservedHost('2130706433'), true);
  assert.equal(isPrivateOrReservedHost('0x7f000001'), true);
  assert.equal(isPrivateOrReservedHost('example.invalid'), false);

  // WARN cases (public IP, HTTP, embedded credentials, punycode)
  assert.equal(inspectDiscoverySafeLink('http://manfund.example.invalid/pack').risk, 'WARN');
  assert.equal(inspectDiscoverySafeLink('https://user:pass@manfund.example.invalid/').risk, 'WARN');
  assert.equal(inspectDiscoverySafeLink('https://xn--pple-43d.example.invalid/').risk, 'WARN');
  for (const warnUrl of [
    'http://[64:ff9b::8.8.8.8]/',
    'https://8.8.8.8/dns',
    'https://198.51.100.1/',
    'https://203.0.113.1/',
  ]) {
    const res = inspectDiscoverySafeLink(warnUrl);
    assert.equal(res.allowed, true, `Expected ${warnUrl} to be allowed (WARN)`);
    assert.equal(res.risk, 'WARN', `Expected ${warnUrl} risk=WARN`);
  }

  // SAFE case
  const safe = inspectDiscoverySafeLink('https://manfund.example.invalid/starter-packs/indie');
  assert.equal(safe.allowed, true);
  assert.equal(safe.risk, 'SAFE');
  assert.equal(safe.interstitialRequired, false);
});

test('SafeLink rule evaluation handles userinfo stripping, dot-boundary subdomains, removeRule supersession, and precedence', () => {
  assert.equal(normalizeSafeLinkHost('https://trusted.invalid@evil.invalid:8443/phish'), 'evil.invalid');

  const rules = [
    { id: 1, eventType: 'addRule', pattern: 'domain', url: 'trusted.invalid', action: 'whitelist', reason: 'trusted' },
    { id: 2, eventType: 'addRule', pattern: 'subdomain', url: 'evil.invalid', action: 'warn', reason: 'sub-warn' },
    { id: 3, eventType: 'addRule', pattern: 'domain', url: 'evil.invalid', action: 'block', reason: 'domain-block' },
    { id: 4, eventType: 'addRule', pattern: 'url', url: 'https://sub.evil.invalid/safe-appeal', action: 'allow', reason: 'appeal-ok' },
    { id: 5, eventType: 'addRule', pattern: 'domain', url: 'temp.example.invalid', action: 'block', reason: 'temp-block' },
    { id: 6, eventType: 'removeRule', pattern: 'domain', url: 'temp.example.invalid', action: 'block' },
  ];

  // Userinfo spoof: trusted@evil.invalid parses host as evil.invalid
  const spoof = evaluateSafeLinkRules('https://trusted.invalid@evil.invalid/login', rules);
  assert.equal(spoof.action, 'block');
  assert.equal(spoof.matchedPattern, 'domain');

  // Subdomain dot-boundary: sub.evil.invalid matches subdomain rule, not-evil.invalid does not
  const sub = evaluateSafeLinkRules('https://sub.evil.invalid/path', rules);
  assert.equal(sub.action, 'warn');
  assert.equal(sub.matchedPattern, 'subdomain');

  const lookalike = evaluateSafeLinkRules('https://not-evil.invalid/path', rules);
  assert.equal(lookalike.action, 'none');

  // Exact URL rule outranks subdomain rule
  const urlOverride = evaluateSafeLinkRules('https://sub.evil.invalid/safe-appeal', rules);
  assert.equal(urlOverride.action, 'allow');
  assert.equal(urlOverride.matchedPattern, 'url');

  // removeRule supersedes earlier addRule
  const removed = evaluateSafeLinkRules('https://temp.example.invalid/', rules);
  assert.equal(removed.action, 'none');

  // removeRule on wrong pattern does not delete domain rule
  const wrongPatternRemove = [
    { id: 1, eventType: 'addRule', pattern: 'domain', url: 'kept.example.invalid', action: 'block', reason: 'kept' },
    { id: 2, eventType: 'removeRule', pattern: 'url', url: 'kept.example.invalid', action: 'block' },
  ];
  assert.equal(evaluateSafeLinkRules('https://kept.example.invalid/', wrongPatternRemove).action, 'block');
});

test('QR encoder produces deterministic ISO/IEC 18004 EC-M SVG & matrix up to 213 bytes with XML escaping', () => {
  const url = 'https://manfund.example.invalid/starter-packs/indie-directors-hyd-2026';
  const a = encodeQrSvg(url, { title: 'Pack <One> & "Two"\u202E' });
  const b = encodeQrSvg(url, { title: 'Pack <One> & "Two"\u202E' });

  assert.equal(a.svg, b.svg);
  assert.equal(a.ecc, 'M');
  assert.ok(a.version >= 1 && a.version <= 10);
  assert.match(a.svg, /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" viewBox="0 0 \d+ \d+"/);
  assert.match(a.svg, /<title>Pack &lt;One&gt; &amp; &quot;Two&quot;<\/title>/);
  assert.doesNotMatch(a.svg, /\u202E/);
  assert.match(a.svg, /<rect x="0" y="0" width="\d+" height="\d+" fill="#ffffff"\/>/);
  assert.match(a.svg, /<rect x="\d+" y="\d+" width="\d+" height="\d+" fill="#0f172a"\/>/);

  // Verify structural finder/timing/dark modules on matrix for 180-char and 213-byte URLs
  const url180 = `https://manfund.example.invalid/starter-packs/${'a'.repeat(134)}`;
  assert.equal(url180.length, 180);
  const m180 = encodeQrMatrix(url180);
  assert.equal(m180.ecc, 'M');
  assert.ok(m180.version >= 8 && m180.version <= 10);
  const s = m180.size;
  // Top-left 7x7 finder outer ring + center 3x3 dark
  assert.equal(m180.modules[0][0], true);
  assert.equal(m180.modules[3][3], true);
  assert.equal(m180.modules[1][1], false);
  // Top-right & bottom-left finders
  assert.equal(m180.modules[0][s - 1], true);
  assert.equal(m180.modules[s - 1][0], true);
  // Dark module at (4*version + 9, 8)
  assert.equal(m180.modules[4 * m180.version + 9][8], true);
  // Timing pattern alternation
  assert.equal(m180.modules[6][8], true);
  assert.equal(m180.modules[6][9], false);

  // Max capacity 213 bytes fits in version 10
  const maxUrl = 'x'.repeat(QR_MAX_BYTES);
  const mMax = encodeQrMatrix(maxUrl);
  assert.equal(mMax.version, 10);

  assert.throws(() => encodeQrSvg(''), /QR_INPUT_EMPTY/);
  assert.throws(() => encodeQrSvg('x'.repeat(QR_MAX_BYTES + 1)), /QR_INPUT_TOO_LONG/);
});

test('OG PNG card renders valid 1200x630 PNG, escapes XML/BIDI, and hides sensitive/muted/blocked/labeled avatars', async () => {
  const hiddenCases = [
    { handle: 'sensitive_user', displayName: 'Sensitive Alpha', initials: 'SA', sensitive: true },
    { handle: 'muted_user', displayName: 'Muted Beta', initials: 'MB', muted: true },
    { handle: 'blocked_user', displayName: 'Blocked Gamma', initials: 'BG', blocked: true },
    { handle: 'lbl_hide', displayName: 'Labeled Hide', initials: 'LH', labels: ['!hide'] },
    { handle: 'lbl_warn', displayName: 'Labeled Warn', initials: 'LW', labels: ['!warn'] },
    { handle: 'lbl_gore', displayName: 'Labeled Gore', initials: 'LG', labels: ['gore'] },
    { handle: 'lbl_scam', displayName: 'Labeled Scam', initials: 'LS', labels: ['SCAM'] },
  ];

  // Verify HIDE_AVATAR_LABELS completeness
  for (const required of ['!hide', '!warn', 'porn', 'sexual', 'nudity', 'graphic-media', 'gore', 'sensitive', 'impersonation', 'scam', 'spam']) {
    assert.equal(HIDE_AVATAR_LABELS.has(required), true);
  }
  for (const h of hiddenCases) {
    assert.equal(isAvatarHidden(h), true);
  }

  const visibleAvatar = { handle: 'safe_director', displayName: 'Asha Rao', initials: 'AR' };
  assert.equal(isAvatarHidden(visibleAvatar), false);

  const result = await renderOgCardPng({
    kind: 'starter_pack',
    title: 'Crew <A&B>\u202E Pack',
    subtitle: 'Indie Cinematography & Sound <script>alert(1)</script>',
    meta: '8 members',
    avatars: [visibleAvatar, ...hiddenCases.slice(0, 6)],
  });

  // Verify PNG magic bytes and IHDR 1200x630
  assert.equal(result.width, OG_CARD_WIDTH);
  assert.equal(result.height, OG_CARD_HEIGHT);
  assert.deepEqual(result.png.subarray(0, 8), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  assert.equal(result.png.subarray(12, 16).toString('ascii'), 'IHDR');
  assert.equal(result.png.readUInt32BE(16), 1200);
  assert.equal(result.png.readUInt32BE(20), 630);

  const meta = await sharp(result.png).metadata();
  assert.equal(meta.format, 'png');
  assert.equal(meta.width, 1200);
  assert.equal(meta.height, 630);

  // Sensitive/muted/blocked/labeled avatars omitted from SVG
  assert.equal(result.visibleAvatarCount, 1);
  assert.equal(result.hiddenAvatarCount, 6);
  assert.match(result.svg, />AR<\/text>/);
  for (const hidden of hiddenCases.slice(0, 6)) {
    assert.doesNotMatch(result.svg, new RegExp(`>${hidden.initials}<`));
    assert.doesNotMatch(result.svg, new RegExp(hidden.handle));
  }
  assert.doesNotMatch(result.svg, /<script>/);
  assert.doesNotMatch(result.svg, /\u202E/);
  assert.match(result.svg, /Crew &lt;A&amp;B&gt; Pack/);

  // Explicit check of remaining HIDE_AVATAR_LABELS via buildOgCardSvg
  const extraSvg = buildOgCardSvg({
    kind: 'collection',
    title: 'Nudity Label Check',
    avatars: [
      { initials: 'NP', labels: ['nudity'] },
      { initials: 'PR', labels: ['porn'] },
      { initials: 'SX', labels: ['sexual'] },
      { initials: 'GM', labels: ['graphic-media'] },
      { initials: 'IM', labels: ['impersonation'] },
      { initials: 'SP', labels: ['spam'] },
      { initials: 'SN', labels: ['sensitive'] },
    ],
  });
  assert.equal(extraSvg.hiddenAvatarCount, 7);
  assert.equal(extraSvg.visibleAvatarCount, 0);

  // Metadata gating
  const pubMeta = renderOgCardMetadata({
    kind: 'starter_pack',
    slug: 'indie-crew',
    title: 'Indie Crew',
    description: 'Verified members',
    visibility: 'public',
  });
  assert.equal(pubMeta.openGraph.images.length, 1);
  assert.match(pubMeta.ogImageUrl, /^\/api\/proxy\/discovery\/og-card\?/);

  const privMeta = renderOgCardMetadata({
    kind: 'collection',
    id: 'col-1',
    title: 'Secret Casting List',
    visibility: 'private',
  });
  assert.equal(privMeta.ogImageUrl, null);
  assert.equal(privMeta.openGraph.images.length, 0);
  assert.doesNotMatch(privMeta.title, /Secret Casting List/);
});

test('Search operator parser extracts operators, quoted values, and rejects invalid dates or ranges', () => {
  const parsed = parseSearchOperators(
    'FROM:@Director.One tag:Indie #Cine_Noir tag:"film noir" has:media LANG:TE since:2026-01-01 until:2026-01-31 "camera crew" lighting\u202E',
  );
  assert.equal(parsed.from, 'director.one');
  assert.deepEqual(parsed.tags, ['indie', 'cine_noir', 'film-noir']);
  assert.equal(parsed.hasMedia, true);
  assert.equal(parsed.lang, 'te');
  assert.equal(parsed.since, '2026-01-01T00:00:00.000Z');
  assert.equal(parsed.until, '2026-01-31T23:59:59.999Z');
  assert.equal(parsed.freeText, '"camera crew" lighting');

  // Leap year check: 2024-02-29 valid, 2026-02-29 and 2026-02-30 invalid
  assert.equal(parseSearchDate('2024-02-29', 'since'), '2024-02-29T00:00:00.000Z');

  for (const bad of ['since:2026-02-30', 'since:2026-02-29', 'until:2026-04-31', 'since:2026-13-01', 'since:2026-02-30T12:00:00Z', 'until:bad-date', 'since:']) {
    assert.throws(
      () => parseSearchOperators(bad),
      err => err instanceof SearchQueryError && err.code === 'INVALID_SEARCH_DATE' && err.status === 400,
      `Expected INVALID_SEARCH_DATE for ${bad}`,
    );
  }

  assert.throws(
    () => parseSearchOperators('since:2026-05-10 until:2026-05-01'),
    err => err instanceof SearchQueryError && err.code === 'INVALID_DATE_RANGE' && err.status === 400,
  );
});
