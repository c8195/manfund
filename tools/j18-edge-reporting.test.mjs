import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { isIP } from 'node:net';
import path from 'node:path';
import { resolve } from 'node:path';
import test from 'node:test';

const repoRoot = resolve(import.meta.dirname, '..');

const SYNTHETIC_COMPOSE_ENV = {
  ...process.env,
  POSTGRES_USER: 'synthetic_user',
  POSTGRES_PASSWORD: 'synthetic-not-real-password',
  KC_DB_URL: 'jdbc:postgresql://postgres:5432/keycloak_staging',
  KC_DB_USERNAME: 'synthetic_kc_user',
  KC_DB_PASSWORD: 'synthetic-not-real-kc-db-password',
  KC_HOSTNAME: 'auth.staging.example.invalid',
  KC_BOOTSTRAP_ADMIN_USERNAME: 'synthetic_admin',
  KC_BOOTSTRAP_ADMIN_PASSWORD: 'synthetic-not-real-admin-password',
  MANFUND_PUBLIC_HOST: 'staging.example.invalid',
  MANFUND_ADMIN_HOST: 'admin.staging.example.invalid',
  MANFUND_PUBLIC_ORIGIN: 'https://staging.example.invalid',
  DATABASE_URL: 'postgresql://mf_auth@postgres:5432/manfund_staging',
  WORKER_DATABASE_URL: 'postgresql://mf_worker@postgres:5432/manfund_staging',
  OIDC_COOKIE_SECRET: 'synthetic-not-real-cookie-secret-0123456789',
  OIDC_ISSUER: 'https://auth.staging.example.invalid/realms/manfund',
  OIDC_CLIENT_ID: 'manfund-web',
  OIDC_BRIDGE_SECRET: 'synthetic-not-real-bridge-secret-0123456789',
  MANFUND_VAULT_BLOB_KEY: 'synthetic-not-real-vault-blob-key-0123456789',
  S3_ACCESS_KEY_ID: 'synthetic-access-key',
  S3_SECRET_ACCESS_KEY: 'synthetic-secret-key',
  S3_QUARANTINE_BUCKET: 'synthetic-quarantine',
  S3_DERIVATIVES_BUCKET: 'synthetic-derivatives',
  METRICS_BEARER_TOKEN: 'synthetic-metrics-token-0123456789',
};

const STOCK_CADDY_ENCODERS = new Set(['zstd', 'gzip']);

function stripCaddyComments(raw) {
  return raw
    .split(/\r?\n/)
    .map(line => {
      const trimmed = line.trimStart();
      if (trimmed.startsWith('#')) return '';
      return line;
    })
    .join('\n');
}

function findOpeningBrace(src, startIdx) {
  let i = startIdx;
  const len = src.length;
  while (i < len && src[i] !== '\n') {
    if (src[i] === '{' && src[i + 1] === '$') {
      const end = src.indexOf('}', i + 2);
      if (end !== -1) {
        i = end + 1;
        continue;
      }
    }
    if (src[i] === '{') return i;
    i += 1;
  }
  return -1;
}

function findMatchingCloseBrace(src, openIdx) {
  let i = openIdx + 1;
  const len = src.length;
  let depth = 1;
  while (i < len && depth > 0) {
    if (src[i] === '{' && src[i + 1] === '$') {
      const end = src.indexOf('}', i + 2);
      if (end !== -1) {
        i = end + 1;
        continue;
      }
    }
    if (src[i] === '{') depth += 1;
    else if (src[i] === '}') depth -= 1;
    i += 1;
  }
  assert.equal(depth, 0, 'Unbalanced braces in Caddyfile');
  return i - 1;
}

function parseTopLevelBlocks(src) {
  const blocks = [];
  let i = 0;
  const len = src.length;
  while (i < len) {
    while (i < len && /\s/.test(src[i])) i += 1;
    if (i >= len) break;
    const headerStart = i;
    const openIdx = findOpeningBrace(src, i);
    if (openIdx === -1) {
      while (i < len && src[i] !== '\n') i += 1;
      continue;
    }
    const header = src.slice(headerStart, openIdx).trim();
    const closeIdx = findMatchingCloseBrace(src, openIdx);
    blocks.push({ header, body: src.slice(openIdx + 1, closeIdx) });
    i = closeIdx + 1;
  }
  return blocks;
}

function parseDirectivesAndBlocks(body) {
  const items = [];
  let i = 0;
  const len = body.length;
  while (i < len) {
    while (i < len && /\s/.test(body[i])) i += 1;
    if (i >= len) break;
    const lineStart = i;
    const openIdx = findOpeningBrace(body, i);
    if (openIdx !== -1) {
      const header = body.slice(lineStart, openIdx).trim();
      const closeIdx = findMatchingCloseBrace(body, openIdx);
      items.push({ kind: 'block', header, body: body.slice(openIdx + 1, closeIdx) });
      i = closeIdx + 1;
    } else {
      let nl = body.indexOf('\n', i);
      if (nl === -1) nl = len;
      const line = body.slice(lineStart, nl).trim();
      if (line) items.push({ kind: 'line', text: line });
      i = nl + 1;
    }
  }
  return items;
}

function expandCaddyEnvDefault(expr, env = {}) {
  return expr.replace(/\{\$([A-Z0-9_]+)(?::([^}]*))?\}/g, (_m, name, defVal = '') => {
    const val = env[name];
    return val !== undefined && val !== '' ? val : defVal;
  });
}

function parseMatchers(items, env = {}) {
  const matchers = new Map();
  for (const item of items) {
    if (item.kind === 'line' && item.text.startsWith('@')) {
      const expanded = expandCaddyEnvDefault(item.text, env);
      const tokens = expanded.split(/\s+/).filter(Boolean);
      const name = tokens[0];
      const matcherType = tokens[1];
      const args = tokens.slice(2);
      matchers.set(name, [{ type: matcherType, args }]);
    } else if (item.kind === 'block' && item.header.startsWith('@')) {
      const name = item.header.trim();
      const subItems = parseDirectivesAndBlocks(item.body);
      const conditions = subItems
        .filter(sub => sub.kind === 'line')
        .map(sub => {
          const expanded = expandCaddyEnvDefault(sub.text, env);
          const tokens = expanded.split(/\s+/).filter(Boolean);
          return {
            type: tokens[0],
            args: tokens.slice(1),
          };
        });
      matchers.set(name, conditions);
    }
  }
  return matchers;
}

function parseSiteHandlers(body, env = {}) {
  const items = parseDirectivesAndBlocks(body);
  const matchers = parseMatchers(items, env);
  const handles = [];
  const strayResponds = [];

  for (const item of items) {
    if (item.kind === 'line' && /^respond\b/.test(item.text)) {
      strayResponds.push(item.text);
    } else if (item.kind === 'block' && (item.header === 'handle' || item.header.startsWith('handle @'))) {
      const matcherName = item.header === 'handle' ? null : item.header.slice('handle '.length).trim();
      const innerItems = parseDirectivesAndBlocks(item.body);
      const respondLine = innerItems.find(sub => sub.kind === 'line' && /^respond\b/.test(sub.text));
      const proxyBlock = innerItems.find(sub => sub.kind === 'block' && sub.header.startsWith('reverse_proxy '));
      const bodyBlock = innerItems.find(sub => sub.kind === 'block' && sub.header === 'request_body');
      const nestedHandles = innerItems.some(
        sub => sub.kind === 'block' && (sub.header === 'handle' || sub.header.startsWith('handle @')),
      );
      let maxSize = null;
      if (bodyBlock) {
        const m = /max_size\s+(\S+)/.exec(bodyBlock.body);
        maxSize = m ? m[1] : null;
      }
      const upstream = proxyBlock
        ? expandCaddyEnvDefault(proxyBlock.header.slice('reverse_proxy '.length).trim(), env)
        : null;
      handles.push({
        matcherName,
        conditions: matcherName ? matchers.get(matcherName) : null,
        status: respondLine ? Number(/\b(\d{3})\b/.exec(respondLine.text)?.[1] || 0) : null,
        upstream,
        maxSize,
        nested: nestedHandles ? parseSiteHandlers(item.body, env) : null,
      });
    }
  }
  return { matchers, handles, strayResponds };
}

function normalizeCaddyPath(rawPath) {
  let decoded = rawPath.split(/[?#]/, 1)[0];
  for (let pass = 0; pass < 3; pass += 1) {
    try {
      const next = decodeURIComponent(decoded);
      if (next === decoded) break;
      decoded = next;
    } catch {
      break;
    }
  }
  const hasTrailingSlash = decoded.length > 1 && decoded.endsWith('/');
  let cleaned = path.posix.normalize(decoded.replace(/\\/g, '/'));
  if (!cleaned.startsWith('/')) cleaned = `/${cleaned}`;
  if (hasTrailingSlash && !cleaned.endsWith('/')) cleaned += '/';
  return cleaned;
}

function ipv4ToInt(ip) {
  return ip.split('.').reduce((acc, octet) => ((acc << 8) | Number(octet)) >>> 0, 0);
}

function ipv6ToBigInt(ip) {
  const [leftRaw, rightRaw] = ip.split('::');
  const left = leftRaw ? leftRaw.split(':').filter(Boolean) : [];
  const right = rightRaw !== undefined ? rightRaw.split(':').filter(Boolean) : [];
  const missing = rightRaw !== undefined ? 8 - left.length - right.length : 0;
  const groups = [...left, ...Array(Math.max(0, missing)).fill('0'), ...right];
  return groups.reduce((acc, grp) => (acc << 16n) | BigInt(parseInt(grp || '0', 16)), 0n);
}

function matchesCidr(ip, cidrs) {
  const family = isIP(ip);
  if (!family) return false;
  for (const cidrToken of cidrs) {
    const [netAddr, prefixRaw] = cidrToken.split('/');
    const netFamily = isIP(netAddr);
    if (netFamily !== family) continue;
    const prefix = prefixRaw !== undefined ? Number(prefixRaw) : family === 4 ? 32 : 128;
    if (family === 4) {
      const mask = prefix === 0 ? 0 : (0xffffffff << (32 - prefix)) >>> 0;
      if ((ipv4ToInt(ip) & mask) === (ipv4ToInt(netAddr) & mask)) return true;
    } else {
      const shift = BigInt(128 - prefix);
      if ((ipv6ToBigInt(ip) >> shift) === (ipv6ToBigInt(netAddr) >> shift)) return true;
    }
  }
  return false;
}

function matchesConditions(conditions, req) {
  if (!conditions) return true;
  const cleanPath = normalizeCaddyPath(req.path).toLowerCase();
  const method = req.method.toUpperCase();
  for (const cond of conditions) {
    if (cond.type === 'method') {
      if (!cond.args.map(a => a.toUpperCase()).includes(method)) return false;
    } else if (cond.type === 'path') {
      const hit = cond.args.some(patternRaw => {
        const pattern = patternRaw.toLowerCase();
        if (pattern.endsWith('*')) {
          return cleanPath.startsWith(pattern.slice(0, -1));
        }
        return cleanPath === pattern;
      });
      if (!hit) return false;
    } else if (cond.type === 'remote_ip') {
      const cidrs = cond.args.flatMap(arg => arg.split(/\s+/)).filter(Boolean);
      if (!matchesCidr(req.remoteIp, cidrs)) return false;
    } else {
      assert.fail(`Unsupported matcher directive in test evaluator: ${cond.type}`);
    }
  }
  return true;
}

function evaluateHandles(site, req) {
  for (const h of site.handles) {
    if (h.matcherName && !h.conditions) {
      assert.fail(`Handle references undefined matcher ${h.matcherName}`);
    }
    if (!matchesConditions(h.conditions, req)) continue;
    if (h.nested) return evaluateHandles(h.nested, req);
    if (h.status !== null) return { action: 'respond', status: h.status, matcher: h.matcherName };
    return { action: 'proxy', upstream: h.upstream, maxSize: h.maxSize, matcher: h.matcherName };
  }
  return { action: 'fallthrough' };
}

test('J18: docker-compose.staging.yml configures caddy env, required hosts, service DNS upstreams, and startup ordering', () => {
  // 1. Missing required host variables fail closed
  for (const requiredHostVar of ['MANFUND_PUBLIC_HOST', 'MANFUND_ADMIN_HOST']) {
    const missingEnv = { ...SYNTHETIC_COMPOSE_ENV };
    delete missingEnv[requiredHostVar];
    assert.throws(
      () =>
        execFileSync('docker', ['compose', '-f', 'docker-compose.staging.yml', 'config', '--format', 'json'], {
          cwd: repoRoot,
          env: missingEnv,
          encoding: 'utf8',
          stdio: ['ignore', 'pipe', 'pipe'],
        }),
      err => err.status !== 0 && String(err.stderr || err.message).includes(requiredHostVar),
      `Expected missing ${requiredHostVar} to fail compose config`,
    );
  }

  // 2. Valid staging env renders complete caddy upstream & host settings
  const rendered = execFileSync(
    'docker',
    ['compose', '-f', 'docker-compose.staging.yml', 'config', '--format', 'json'],
    { cwd: repoRoot, env: SYNTHETIC_COMPOSE_ENV, encoding: 'utf8' },
  );
  const cfg = JSON.parse(rendered);
  const caddyEnv = cfg.services.caddy.environment;

  assert.equal(caddyEnv.MANFUND_PUBLIC_HOST, 'staging.example.invalid');
  assert.equal(caddyEnv.MANFUND_ADMIN_HOST, 'admin.staging.example.invalid');
  assert.equal(caddyEnv.MANFUND_WEB_UPSTREAM, 'web:3000');
  assert.equal(caddyEnv.MANFUND_API_UPSTREAM, 'api:3001');
  assert.equal(caddyEnv.MANFUND_REALTIME_UPSTREAM, 'realtime:3002');
  assert.ok(caddyEnv.MANFUND_ACME_EMAIL);
  assert.ok(caddyEnv.MANFUND_TRUSTED_PROXY_CIDRS);
  assert.ok(caddyEnv.MANFUND_ADMIN_ALLOWLIST_CIDRS);

  for (const [k, v] of Object.entries(caddyEnv)) {
    if (k.endsWith('_UPSTREAM')) {
      assert.doesNotMatch(String(v), /(^|\/\/)(127\.0\.0\.1|localhost|\[?::1\]?)(:|$)/i, `${k} must not use loopback`);
    }
  }

  // Dependencies and isolated network preserved
  for (const dep of ['web', 'api', 'realtime']) {
    assert.ok(dep in cfg.services.caddy.depends_on, `caddy must depend_on ${dep}`);
  }
  assert.ok('manfund_edge' in cfg.services.caddy.networks);
  assert.ok('manfund_internal' in cfg.services.caddy.networks);
  assert.equal(cfg.networks.manfund_internal.internal, true);

  // Custom upstream override renders cleanly
  const customRendered = execFileSync(
    'docker',
    ['compose', '-f', 'docker-compose.staging.yml', 'config', '--format', 'json'],
    {
      cwd: repoRoot,
      env: { ...SYNTHETIC_COMPOSE_ENV, MANFUND_API_UPSTREAM: 'api-blue:3001' },
      encoding: 'utf8',
    },
  );
  assert.equal(JSON.parse(customRendered).services.caddy.environment.MANFUND_API_UPSTREAM, 'api-blue:3001');
});

test('J18: Caddyfile uses only stock caddy:2-alpine encoders, service DNS upstream defaults, deterministic handles, and wired env vars', () => {
  const rawCaddy = readFileSync(resolve(repoRoot, 'infra/caddy/Caddyfile'), 'utf8');
  const activeCaddy = stripCaddyComments(rawCaddy);

  // Balanced braces and top-level blocks parse cleanly
  const topBlocks = parseTopLevelBlocks(activeCaddy);
  assert.equal(topBlocks.length, 6, 'Expected global, 2 snippets, public site, admin site, and auth (Keycloak) site blocks');

  const encodeLines = activeCaddy
    .split(/\r?\n/)
    .map(l => l.trim())
    .filter(l => /^encode\b/.test(l));
  assert.equal(encodeLines.length, 3, 'Expected encode directive in public, admin, and auth (Keycloak) site blocks');
  for (const line of encodeLines) {
    const encoders = line.split(/\s+/).slice(1);
    assert.ok(encoders.length > 0, `Empty encode directive: ${line}`);
    for (const enc of encoders) {
      assert.ok(STOCK_CADDY_ENCODERS.has(enc), `Unsupported encoder "${enc}" in stock caddy:2-alpine (${line})`);
    }
  }

  // Zero loopback defaults in any reverse_proxy directive; every default matches a real Compose service:port
  const rendered = execFileSync(
    'docker',
    ['compose', '-f', 'docker-compose.staging.yml', 'config', '--format', 'json'],
    { cwd: repoRoot, env: SYNTHETIC_COMPOSE_ENV, encoding: 'utf8' },
  );
  const cfg = JSON.parse(rendered);
  const caddyEnv = cfg.services.caddy.environment;
  const knownServices = new Map([
    ['web', '3000'],
    ['api', '3001'],
    ['realtime', '3002'],
    ['keycloak', '8080'],
  ]);

  const proxyMatches = [...activeCaddy.matchAll(/reverse_proxy\s+(\{\$[A-Z0-9_]+:[^}]+\})/g)];
  assert.ok(proxyMatches.length >= 9, `Expected >=9 reverse_proxy directives, got ${proxyMatches.length}`);
  for (const [, expr] of proxyMatches) {
    assert.doesNotMatch(expr, /(127\.0\.0\.1|localhost|::1)/i, `Loopback default forbidden in ${expr}`);
    const resolved = expandCaddyEnvDefault(expr, {});
    const [host, port] = resolved.split(':');
    assert.ok(knownServices.has(host), `Unknown service DNS name "${host}" in ${expr}`);
    assert.equal(port, knownServices.get(host), `Port mismatch for "${host}" in ${expr}`);
    assert.ok(host in cfg.services, `Service "${host}" missing from docker-compose.staging.yml`);
  }

  // No request_body { max_size 0 } (means unlimited in Caddy v2)
  assert.doesNotMatch(activeCaddy, /max_size\s+0\b/);

  // Do not clobber trusted-proxy X-Forwarded-For chains with raw remote.host
  assert.doesNotMatch(activeCaddy, /header_up\s+X-Forwarded-For\s+\{http\.request\.remote\.host\}/);

  // Every active MANFUND_* env var placeholder in Caddyfile is wired in Compose caddy.environment
  const placeholders = new Set([...activeCaddy.matchAll(/\{\$(MANFUND_[A-Z0-9_]+)/g)].map(m => m[1]));
  for (const envName of placeholders) {
    assert.ok(envName in caddyEnv, `Caddyfile placeholder ${envName} not wired in docker-compose.staging.yml caddy.environment`);
  }

  // Both site blocks import security_headers and contain no stray top-level respond directives
  const publicBlock = topBlocks.find(b => b.header.includes('MANFUND_PUBLIC_HOST'));
  const adminBlock = topBlocks.find(b => b.header.includes('MANFUND_ADMIN_HOST'));
  assert.ok(publicBlock && adminBlock);
  assert.match(publicBlock.body, /^\s*import\s+security_headers\s*$/m);
  assert.match(adminBlock.body, /^\s*import\s+security_headers\s*$/m);

  const parsedPublic = parseSiteHandlers(publicBlock.body, caddyEnv);
  const parsedAdmin = parseSiteHandlers(adminBlock.body, caddyEnv);
  assert.deepEqual(parsedPublic.strayResponds, []);
  assert.deepEqual(parsedAdmin.strayResponds, []);

  // Every leaf reverse_proxy handle on both origins must declare a bounded request_body max_size
  const assertBoundedHandles = (site, label) => {
    for (const h of site.handles) {
      if (h.nested) assertBoundedHandles(h.nested, `${label} > ${h.matcherName || 'default'}`);
      else if (h.upstream) {
        assert.ok(h.maxSize, `${label} (${h.matcherName || 'default'} -> ${h.upstream}) must set request_body max_size`);
      }
    }
  };
  assertBoundedHandles(parsedPublic, 'public');
  assertBoundedHandles(parsedAdmin, 'admin');

  // security_headers snippet defines required hardened response headers and removes Server
  const secSnippet = topBlocks.find(b => b.header === '(security_headers)');
  assert.ok(secSnippet, 'Missing (security_headers) snippet');
  for (const hdr of ['Strict-Transport-Security', 'X-Content-Type-Options', 'Referrer-Policy', 'Permissions-Policy', '-Server']) {
    assert.ok(secSnippet.body.includes(hdr), `security_headers snippet missing ${hdr}`);
  }
});

test('J18: both origins enforce exact method+path public reporting exceptions and keep administrative decisions private', () => {
  const rendered = execFileSync(
    'docker',
    ['compose', '-f', 'docker-compose.staging.yml', 'config', '--format', 'json'],
    { cwd: repoRoot, env: SYNTHETIC_COMPOSE_ENV, encoding: 'utf8' },
  );
  const caddyEnv = JSON.parse(rendered).services.caddy.environment;
  const activeCaddy = stripCaddyComments(readFileSync(resolve(repoRoot, 'infra/caddy/Caddyfile'), 'utf8'));
  const topBlocks = parseTopLevelBlocks(activeCaddy);
  const publicSite = parseSiteHandlers(
    topBlocks.find(b => b.header.includes('MANFUND_PUBLIC_HOST')).body,
    caddyEnv,
  );
  const adminSite = parseSiteHandlers(
    topBlocks.find(b => b.header.includes('MANFUND_ADMIN_HOST')).body,
    caddyEnv,
  );

  // --- 1. Public origin: exact reviewed exceptions ALLOWED ---
  const allowedPublicCases = [
    { method: 'GET', path: '/api/v1/governance/transparency', upstream: 'api:3001', maxSize: '16KB' },
    { method: 'GET', path: '/api/proxy/governance/transparency', upstream: 'web:3000', maxSize: '16KB' },
    { method: 'POST', path: '/api/v1/governance/whistleblower/report', upstream: 'api:3001', maxSize: '64KB' },
    { method: 'POST', path: '/api/proxy/governance/whistleblower/report', upstream: 'web:3000', maxSize: '64KB' },
    { method: 'POST', path: '/api/v1/governance/whistleblower/lookup', upstream: 'api:3001', maxSize: '64KB' },
    { method: 'POST', path: '/api/proxy/governance/whistleblower/lookup', upstream: 'web:3000', maxSize: '64KB' },
  ];
  for (const tc of allowedPublicCases) {
    const res = evaluateHandles(publicSite, { method: tc.method, path: tc.path, remoteIp: '203.0.113.42' });
    assert.equal(res.action, 'proxy', `Public ${tc.method} ${tc.path} must be allowed`);
    assert.equal(res.upstream, tc.upstream, `Public ${tc.method} ${tc.path} wrong upstream`);
    assert.equal(res.maxSize, tc.maxSize, `Public ${tc.method} ${tc.path} wrong body cap`);
  }

  // --- 2. Public origin: wrong methods on reviewed public paths DENIED 403 ---
  for (const prefix of ['/api/v1/governance', '/api/proxy/governance']) {
    for (const badMethod of ['POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS']) {
      const res = evaluateHandles(publicSite, { method: badMethod, path: `${prefix}/transparency`, remoteIp: '203.0.113.42' });
      assert.deepEqual(res.action, 'respond');
      assert.equal(res.status, 403, `Public ${badMethod} ${prefix}/transparency must be 403`);
    }
    for (const wbPath of ['/whistleblower/report', '/whistleblower/lookup']) {
      for (const badMethod of ['GET', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS']) {
        const res = evaluateHandles(publicSite, { method: badMethod, path: `${prefix}${wbPath}`, remoteIp: '203.0.113.42' });
        assert.equal(res.action, 'respond');
        assert.equal(res.status, 403, `Public ${badMethod} ${prefix}${wbPath} must be 403`);
      }
    }
  }

  // --- 3. Public origin: EVERY other governance OpenAPI path DENIED 403 ---
  const govOpenApi = JSON.parse(readFileSync(resolve(repoRoot, 'openapi/governance.json'), 'utf8'));
  const reviewedPublic = new Set([
    'GET /transparency',
    'POST /whistleblower/report',
    'POST /whistleblower/lookup',
  ]);
  for (const [subPath, ops] of Object.entries(govOpenApi.paths)) {
    for (const methodKey of Object.keys(ops)) {
      const method = methodKey.toUpperCase();
      if (reviewedPublic.has(`${method} ${subPath}`)) continue;
      for (const prefix of ['/api/v1/governance', '/api/proxy/governance']) {
        const res = evaluateHandles(publicSite, { method, path: `${prefix}${subPath}`, remoteIp: '203.0.113.42' });
        assert.equal(res.action, 'respond', `Public ${method} ${prefix}${subPath} must be blocked`);
        assert.equal(res.status, 403, `Public ${method} ${prefix}${subPath} must return 403`);
      }
    }
  }

  // --- 3b. Public origin: EVERY pilot OpenAPI path DENIED 403 ---
  const pilotOpenApi = JSON.parse(readFileSync(resolve(repoRoot, 'openapi/pilot.json'), 'utf8'));
  for (const [subPath, ops] of Object.entries(pilotOpenApi.paths)) {
    for (const methodKey of Object.keys(ops)) {
      const method = methodKey.toUpperCase();
      for (const prefix of ['/api/v1/pilot', '/api/proxy/pilot']) {
        const res = evaluateHandles(publicSite, { method, path: `${prefix}${subPath}`, remoteIp: '203.0.113.42' });
        assert.equal(res.action, 'respond', `Public ${method} ${prefix}${subPath} must be blocked`);
        assert.equal(res.status, 403, `Public ${method} ${prefix}${subPath} must return 403`);
      }
    }
  }

  // --- 4. Public origin: query strings on allowed path work; traversal, encoding, mixed case, admin, pilot & metrics DENIED 403 ---
  assert.equal(
    evaluateHandles(publicSite, { method: 'GET', path: '/api/v1/governance/transparency?v=1', remoteIp: '203.0.113.42' }).action,
    'proxy',
  );
  assert.equal(
    evaluateHandles(publicSite, { method: 'GET', path: '/api/proxy/governance/transparency?tab=policy', remoteIp: '203.0.113.42' }).action,
    'proxy',
  );
  const bypassAttempts = [
    { method: 'GET', path: '/api/v1/governance' },
    { method: 'GET', path: '/api/proxy/governance' },
    { method: 'GET', path: '/api/v1/pilot' },
    { method: 'GET', path: '/api/proxy/pilot' },
    { method: 'GET', path: '/api/v1/governance/transparency/' },
    { method: 'GET', path: '/api/proxy/governance/transparency/extra' },
    { method: 'GET', path: '/api/v1/governance/transparency/../whistleblower/queue' },
    { method: 'POST', path: '/api/proxy/governance/whistleblower/report/../appeal/decide' },
    { method: 'GET', path: '/api/v1/governance/transparency/%2e%2e/whistleblower/queue' },
    { method: 'GET', path: '/api/v1/governance/transparency/%252e%252e/whistleblower/queue' },
    { method: 'GET', path: '/api/v1/governance/transparency\\..\\whistleblower\\queue' },
    { method: 'GET', path: '/api/v1/governance/whistleblower/queue?limit=1' },
    { method: 'GET', path: '/api/v1/governance%2fwhistleblower%2fqueue' },
    { method: 'GET', path: '/API/V1/GOVERNANCE/WHISTLEBLOWER/QUEUE' },
    { method: 'GET', path: '/api//v1/governance/whistleblower/queue' },
    { method: 'GET', path: '/admin' },
    { method: 'GET', path: '/admin/governance' },
    { method: 'GET', path: '/admin/pilot' },
    { method: 'GET', path: '/metrics' },
    { method: 'GET', path: '/metrics/scrape' },
  ];
  for (const tc of bypassAttempts) {
    const res = evaluateHandles(publicSite, { ...tc, remoteIp: '203.0.113.42' });
    assert.equal(res.action, 'respond', `Public ${tc.method} ${tc.path} must be blocked`);
    assert.equal(res.status, 403, `Public ${tc.method} ${tc.path} must return 403`);
  }

  // --- 5. Public origin: normal routes preserve expected upstreams & body caps ---
  assert.deepEqual(
    evaluateHandles(publicSite, { method: 'GET', path: '/transparency', remoteIp: '203.0.113.42' }),
    { action: 'proxy', upstream: 'web:3000', maxSize: '10MB', matcher: null },
  );
  assert.deepEqual(
    evaluateHandles(publicSite, { method: 'POST', path: '/api/proxy/media/uploads/chunk', remoteIp: '203.0.113.42' }),
    { action: 'proxy', upstream: 'web:3000', maxSize: '7MB', matcher: '@upload_chunks_proxy' },
  );
  assert.deepEqual(
    evaluateHandles(publicSite, { method: 'POST', path: '/api/v1/media/uploads/chunk', remoteIp: '203.0.113.42' }),
    { action: 'proxy', upstream: 'api:3001', maxSize: '7MB', matcher: '@upload_chunks_api' },
  );
  assert.deepEqual(
    evaluateHandles(publicSite, { method: 'GET', path: '/api/v1/realtime/stream', remoteIp: '203.0.113.42' }),
    { action: 'proxy', upstream: 'realtime:3002', maxSize: '10MB', matcher: '@realtime' },
  );
  assert.deepEqual(
    evaluateHandles(publicSite, { method: 'GET', path: '/api/v1/health/live', remoteIp: '203.0.113.42' }),
    { action: 'proxy', upstream: 'api:3001', maxSize: '10MB', matcher: '@api' },
  );

  // --- 6. Admin origin: non-allowlisted public IPs fail closed (403) ---
  for (const externalIp of ['203.0.113.50', '198.51.100.10', '2001:db8::1']) {
    for (const reqPath of [
      '/metrics',
      '/admin/governance',
      '/api/v1/governance/whistleblower/queue',
      '/api/v1/governance/moderation/appeal/decide',
      '/api/v1/governance/transparency',
      '/api/proxy/governance/whistleblower/queue',
      '/api/v1/pilot/overview',
      '/api/proxy/pilot/overview',
    ]) {
      const res = evaluateHandles(adminSite, { method: 'GET', path: reqPath, remoteIp: externalIp });
      assert.equal(res.action, 'respond', `Admin origin must block ${externalIp} on ${reqPath}`);
      assert.equal(res.status, 403);
    }
  }

  // --- 7. Admin origin: allowlisted operator IPs reach private admin & telemetry surfaces with bounded body caps ---
  for (const allowedIp of ['10.2.3.4', '127.0.0.1', '::1']) {
    assert.deepEqual(
      evaluateHandles(adminSite, { method: 'GET', path: '/metrics', remoteIp: allowedIp }),
      { action: 'proxy', upstream: 'api:3001', maxSize: '16KB', matcher: '@metrics' },
    );
    for (const badMethod of ['POST', 'PUT', 'DELETE']) {
      const mRes = evaluateHandles(adminSite, { method: badMethod, path: '/metrics', remoteIp: allowedIp });
      assert.equal(mRes.action, 'respond', `Admin origin must block ${badMethod} /metrics`);
      assert.equal(mRes.status, 403);
    }
    assert.deepEqual(
      evaluateHandles(adminSite, { method: 'GET', path: '/metrics/debug', remoteIp: allowedIp }),
      { action: 'respond', status: 403, matcher: '@metrics_blocked' },
    );
    assert.deepEqual(
      evaluateHandles(adminSite, { method: 'GET', path: '/api/v1/governance/whistleblower/queue', remoteIp: allowedIp }),
      { action: 'proxy', upstream: 'api:3001', maxSize: '2MB', matcher: '@gov_api' },
    );
    assert.deepEqual(
      evaluateHandles(adminSite, { method: 'POST', path: '/api/v1/governance/moderation/appeal/decide', remoteIp: allowedIp }),
      { action: 'proxy', upstream: 'api:3001', maxSize: '2MB', matcher: '@gov_api' },
    );
    assert.deepEqual(
      evaluateHandles(adminSite, { method: 'GET', path: '/api/v1/pilot/overview', remoteIp: allowedIp }),
      { action: 'proxy', upstream: 'api:3001', maxSize: '2MB', matcher: '@gov_api' },
    );
    const adminPageRes = evaluateHandles(adminSite, { method: 'GET', path: '/admin/governance', remoteIp: allowedIp });
    assert.equal(adminPageRes.upstream, 'web:3000');
    assert.equal(adminPageRes.maxSize, '2MB');
    const adminProxyRes = evaluateHandles(adminSite, { method: 'POST', path: '/api/proxy/governance/moderation/appeal/decide', remoteIp: allowedIp });
    assert.equal(adminProxyRes.upstream, 'web:3000');
    assert.equal(adminProxyRes.maxSize, '2MB');
  }

  // --- 8. Cross-check actual web page callers against both origins ---
  const transparencySrc = readFileSync(resolve(repoRoot, 'apps/web/app/transparency/page.tsx'), 'utf8');
  const publicCalls = [...transparencySrc.matchAll(/api(Get|Post)(?:<[^>]*>)?\('(governance\/[^']+)'/g)];
  assert.equal(publicCalls.length, 3, 'Expected 3 governance calls in apps/web/app/transparency/page.tsx');
  for (const [, verb, rel] of publicCalls) {
    const method = verb.toUpperCase();
    const res = evaluateHandles(publicSite, { method, path: `/api/proxy/${rel}`, remoteIp: '203.0.113.42' });
    assert.equal(res.action, 'proxy', `transparency/page.tsx call ${method} /api/proxy/${rel} must be allowed on public origin`);
    assert.equal(res.upstream, 'web:3000');
  }

  const adminGovSrc = readFileSync(resolve(repoRoot, 'apps/web/app/admin/governance/page.tsx'), 'utf8');
  const adminGetCalls = [...adminGovSrc.matchAll(/apiGet[\s\S]{0,160}?\(\s*'(governance\/[^']+)'/g)].map(m => ({
    method: 'GET',
    rel: m[1],
  }));
  const adminPostCalls = [...adminGovSrc.matchAll(/callPriv\(\s*'(governance\/[^']+)'/g)].map(m => ({
    method: 'POST',
    rel: m[1],
  }));
  const adminCalls = [...adminGetCalls, ...adminPostCalls];
  assert.ok(adminGetCalls.length >= 6, `Expected >=6 GET governance calls in admin/governance/page.tsx, got ${adminGetCalls.length}`);
  assert.ok(adminPostCalls.length >= 6, `Expected >=6 POST governance calls in admin/governance/page.tsx, got ${adminPostCalls.length}`);
  for (const { method, rel } of adminCalls) {
    const pubRes = evaluateHandles(publicSite, { method, path: `/api/proxy/${rel}`, remoteIp: '203.0.113.42' });
    assert.equal(pubRes.action, 'respond', `admin/governance call ${method} /api/proxy/${rel} must be blocked on public origin`);
    assert.equal(pubRes.status, 403);
    const admRes = evaluateHandles(adminSite, { method, path: `/api/proxy/${rel}`, remoteIp: '10.2.3.4' });
    assert.equal(admRes.action, 'proxy', `admin/governance call ${method} /api/proxy/${rel} must work on allowlisted admin origin`);
    assert.equal(admRes.upstream, 'web:3000');
  }

  const adminPilotSrc = readFileSync(resolve(repoRoot, 'apps/web/app/admin/pilot/page.tsx'), 'utf8');
  const pilotGetCalls = [...adminPilotSrc.matchAll(/apiGet[\s\S]{0,400}?\(\s*'(pilot\/[^']+)'/g)].map(m => ({
    method: 'GET',
    rel: m[1],
  }));
  const pilotPostCalls = [...adminPilotSrc.matchAll(/runAction\(\s*'(pilot\/[^']+)'/g)].map(m => ({
    method: 'POST',
    rel: m[1],
  }));
  const pilotCalls = [...pilotGetCalls, ...pilotPostCalls];
  assert.ok(pilotGetCalls.length >= 1, `Expected >=1 GET pilot call in admin/pilot/page.tsx, got ${pilotGetCalls.length}`);
  assert.ok(pilotPostCalls.length >= 6, `Expected >=6 POST pilot calls in admin/pilot/page.tsx, got ${pilotPostCalls.length}`);
  for (const { method, rel } of pilotCalls) {
    const pubRes = evaluateHandles(publicSite, { method, path: `/api/proxy/${rel}`, remoteIp: '203.0.113.42' });
    assert.equal(pubRes.action, 'respond', `admin/pilot call ${method} /api/proxy/${rel} must be blocked on public origin`);
    assert.equal(pubRes.status, 403);
    const admRes = evaluateHandles(adminSite, { method, path: `/api/proxy/${rel}`, remoteIp: '10.2.3.4' });
    assert.equal(admRes.action, 'proxy', `admin/pilot call ${method} /api/proxy/${rel} must work on allowlisted admin origin`);
    assert.equal(admRes.upstream, 'web:3000');
  }

  // R03: Keycloak auth site routes only /realms/*, /resources/*, /robots.txt publicly and allowlists /admin/*
  const authBlock = topBlocks.find(b => b.header.includes('MANFUND_AUTH_HOST'));
  assert.ok(authBlock, 'Missing Keycloak auth site block in Caddyfile');
  const authSite = parseSiteHandlers(authBlock.body, {});
  const kcRealm = evaluateHandles(authSite, { method: 'GET', path: '/realms/manfund/.well-known/openid-configuration', remoteIp: '203.0.113.42' });
  assert.equal(kcRealm.action, 'proxy');
  assert.equal(kcRealm.upstream, 'keycloak:8080');
  const kcAdminPublic = evaluateHandles(authSite, { method: 'GET', path: '/admin/master/console', remoteIp: '203.0.113.42' });
  assert.equal(kcAdminPublic.action, 'respond');
  assert.equal(kcAdminPublic.status, 403);
  const kcAdminAllow = evaluateHandles(authSite, { method: 'GET', path: '/admin/master/console', remoteIp: '10.2.3.4' });
  assert.equal(kcAdminAllow.action, 'proxy');
  assert.equal(kcAdminAllow.upstream, 'keycloak:8080');
  const kcOther = evaluateHandles(authSite, { method: 'GET', path: '/metrics', remoteIp: '203.0.113.42' });
  assert.equal(kcOther.action, 'respond');
  assert.equal(kcOther.status, 404);
});
