import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import test from 'node:test';
import {
  inspectServiceDiscoveryEnv,
  isReleaseServiceMode,
  resolveApiListenPort,
  resolvePublicRealtimeOrigin,
  resolveServiceHostPort,
  resolveServiceUrl,
  resolveTrustedPublicOrigin,
} from './service-discovery.mjs';

const repoRoot = resolve(import.meta.dirname, '../..');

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

test('J16: docker-compose.staging.yml renders matching new & legacy service URLs and distinct public origin', () => {
  const rendered = execFileSync(
    'docker',
    ['compose', '-f', 'docker-compose.staging.yml', 'config', '--format', 'json'],
    { cwd: repoRoot, env: SYNTHETIC_COMPOSE_ENV, encoding: 'utf8' },
  );
  const cfg = JSON.parse(rendered);
  const webEnv = cfg.services.web.environment;
  const apiEnv = cfg.services.api.environment;
  const rtEnv = cfg.services.realtime.environment;

  // Web declares both new canonical vars and matching legacy rollout aliases
  assert.equal(webEnv.API_INTERNAL_URL, 'http://api:3001');
  assert.equal(webEnv.API_BASE_URL, 'http://api:3001');
  assert.equal(webEnv.REALTIME_INTERNAL_URL, 'http://realtime:3002');
  assert.equal(webEnv.REALTIME_BASE_URL, 'http://realtime:3002');
  assert.equal(webEnv.MANFUND_PUBLIC_ORIGIN, 'https://staging.example.invalid');

  // API & realtime explicitly bind all interfaces inside their containers
  assert.equal(apiEnv.API_HOST, '0.0.0.0');
  assert.equal(apiEnv.API_PORT, '3001');
  assert.equal(rtEnv.REALTIME_HOST, '0.0.0.0');
  assert.equal(rtEnv.REALTIME_PORT, '3002');
  assert.equal(rtEnv.MANFUND_PUBLIC_ORIGIN, 'https://staging.example.invalid');

  // Network isolation preserved
  assert.equal(cfg.networks.manfund_internal.internal, true);

  // Rendered web env resolves cleanly through shared resolver with zero drift
  const apiInfo = inspectServiceDiscoveryEnv('api', webEnv);
  assert.equal(apiInfo.release, true);
  assert.equal(apiInfo.source, 'API_INTERNAL_URL');
  assert.equal(apiInfo.url, 'http://api:3001');
  assert.equal(apiInfo.legacyFallbackUsed, false);
  assert.deepEqual(apiInfo.conflictingVars, []);

  const rtInfo = inspectServiceDiscoveryEnv('realtime', webEnv);
  assert.equal(rtInfo.release, true);
  assert.equal(rtInfo.source, 'REALTIME_INTERNAL_URL');
  assert.equal(rtInfo.url, 'http://realtime:3002');
  assert.equal(rtInfo.legacyFallbackUsed, false);
  assert.deepEqual(rtInfo.conflictingVars, []);

  assert.equal(resolveTrustedPublicOrigin({ env: webEnv }), 'https://staging.example.invalid');

  // J17: OIDC issuer, client, bridge secret, and public realtime origin are explicitly wired
  assert.equal(webEnv.OIDC_ISSUER, 'https://auth.staging.example.invalid/realms/manfund');
  assert.equal(apiEnv.OIDC_ISSUER, 'https://auth.staging.example.invalid/realms/manfund');
  assert.equal(webEnv.OIDC_CLIENT_ID, 'manfund-web');
  assert.equal(apiEnv.OIDC_CLIENT_ID, 'manfund-web');
  assert.equal(webEnv.OIDC_BRIDGE_SECRET, apiEnv.OIDC_BRIDGE_SECRET);
  assert.equal(webEnv.PUBLIC_REALTIME_ORIGIN, 'https://staging.example.invalid');
  assert.equal(apiEnv.REALTIME_ALLOWED_ORIGINS, 'https://staging.example.invalid');
  assert.equal(rtEnv.REALTIME_ALLOWED_ORIGINS, 'https://staging.example.invalid');
  assert.equal(resolveServiceUrl('oidc', { env: webEnv }), 'https://auth.staging.example.invalid/realms/manfund');
  assert.equal(resolvePublicRealtimeOrigin({ env: webEnv }), 'https://staging.example.invalid');
  assert.throws(
    () => resolveServiceUrl('oidc', { env: { MANFUND_MODE: 'staging' } }),
    /MISSING_SERVICE_URL:oidc/,
  );

  // J17: separate realtime subdomain renders cleanly while preserving web origin allowlist
  const splitRendered = execFileSync(
    'docker',
    ['compose', '-f', 'docker-compose.staging.yml', 'config', '--format', 'json'],
    {
      cwd: repoRoot,
      env: { ...SYNTHETIC_COMPOSE_ENV, PUBLIC_REALTIME_ORIGIN: 'wss://rt.staging.example.invalid' },
      encoding: 'utf8',
    },
  );
  const splitCfg = JSON.parse(splitRendered);
  assert.equal(splitCfg.services.web.environment.PUBLIC_REALTIME_ORIGIN, 'wss://rt.staging.example.invalid');
  assert.equal(resolvePublicRealtimeOrigin({ env: splitCfg.services.web.environment }), 'https://rt.staging.example.invalid');
  assert.equal(splitCfg.services.api.environment.REALTIME_ALLOWED_ORIGINS, 'https://staging.example.invalid');
  assert.equal(splitCfg.services.realtime.environment.REALTIME_ALLOWED_ORIGINS, 'https://staging.example.invalid');
});

test('J16: rollout compatibility honors both old and new env vars and reports conflicts', () => {
  const stagingLegacyOnly = {
    NODE_ENV: 'production',
    MANFUND_MODE: 'staging',
    API_BASE_URL: 'http://api:3001',
    REALTIME_BASE_URL: 'http://realtime:3002',
  };
  assert.equal(resolveServiceUrl('api', { env: stagingLegacyOnly }), 'http://api:3001');
  assert.equal(resolveServiceUrl('realtime', { env: stagingLegacyOnly }), 'http://realtime:3002');
  const legacyInfo = inspectServiceDiscoveryEnv('api', stagingLegacyOnly);
  assert.equal(legacyInfo.source, 'API_BASE_URL');
  assert.equal(legacyInfo.legacyFallbackUsed, true);
  assert.deepEqual(legacyInfo.conflictingVars, []);

  const stagingNewWins = {
    MANFUND_MODE: 'staging',
    API_INTERNAL_URL: 'http://api.internal:3001',
    API_URL: 'http://api:3001',
    API_BASE_URL: 'http://legacy-api.internal:3001',
  };
  assert.equal(resolveServiceUrl('api', { env: stagingNewWins }), 'http://api.internal:3001');
  const conflictInfo = inspectServiceDiscoveryEnv('api', stagingNewWins);
  assert.equal(conflictInfo.source, 'API_INTERNAL_URL');
  assert.equal(conflictInfo.legacyFallbackUsed, false);
  assert.deepEqual(conflictInfo.conflictingVars, [
    { varName: 'API_URL', url: 'http://api:3001' },
    { varName: 'API_BASE_URL', url: 'http://legacy-api.internal:3001' },
  ]);

  const stagingUrlBeatsBase = {
    MANFUND_MODE: 'staging',
    API_URL: 'http://api:3001',
    API_BASE_URL: 'http://old-api:3001',
  };
  assert.equal(resolveServiceUrl('api', { env: stagingUrlBeatsBase }), 'http://api:3001');
});

test('J16: release profiles forbid missing URLs, loopback fallback, wildcard client hosts, and external plaintext', () => {
  const releaseEnvs = [
    { MANFUND_MODE: 'staging' },
    { MANFUND_MODE: 'pilot' },
    { MANFUND_MODE: 'production' },
    { MANFUND_MODE: 'live' },
    { MANFUND_MODE: 'prod' },
    { MANFUND_ENV: 'staging' },
    { MANFUND_ENV: 'pilot' },
    { MANFUND_ENV: 'production' },
    { MANFUND_ENV: 'live' },
  ];

  for (const env of releaseEnvs) {
    assert.equal(isReleaseServiceMode(env), true);
    for (const service of ['api', 'realtime', 'oidc', 'web']) {
      assert.throws(() => resolveServiceUrl(service, { env }), new RegExp(`MISSING_SERVICE_URL:${service}`));
    }
    assert.throws(
      () => resolveServiceUrl('api', { env: { ...env, API_INTERNAL_URL: 'http://127.0.0.1:3001' } }),
      /LOOPBACK_SERVICE_URL_FORBIDDEN:api/,
    );
    assert.throws(
      () => resolveServiceUrl('api', { env: { ...env, API_BASE_URL: 'http://localhost:3001' } }),
      /LOOPBACK_SERVICE_URL_FORBIDDEN:api/,
    );
    assert.throws(
      () => resolveServiceUrl('oidc', { env: { ...env, OIDC_ISSUER: 'http://127.0.0.1:18080/realms/manfund' } }),
      /LOOPBACK_SERVICE_URL_FORBIDDEN:oidc/,
    );
    assert.throws(
      () => resolveServiceUrl('api', { env: { ...env, API_HOST: '127.0.0.1', API_PORT: '3001' } }),
      /LOOPBACK_SERVICE_URL_FORBIDDEN:api/,
    );
    assert.throws(
      () => resolveServiceUrl('api', { env: { ...env, API_HOST: '0.0.0.0', API_PORT: '3001' } }),
      /INVALID_SERVICE_URL:api/,
    );
    assert.throws(
      () => resolveServiceUrl('api', { env: { ...env, API_INTERNAL_URL: 'http://api.manfund.example:3001' } }),
      /NON_LOCAL_TLS_REQUIRED:api/,
    );
  }

  // Internal Compose & cluster DNS names allowed over private network HTTP in release mode
  for (const okUrl of [
    'http://api:3001',
    'http://api.internal:3001',
    'http://api.svc.cluster.local:3001',
    'https://api.manfund.example',
  ]) {
    assert.equal(
      resolveServiceUrl('api', { env: { MANFUND_MODE: 'staging', API_INTERNAL_URL: okUrl } }),
      okUrl,
    );
  }
  assert.equal(
    resolveServiceUrl('oidc', { env: { MANFUND_MODE: 'staging', OIDC_INTERNAL_URL: 'http://keycloak:8080/realms/manfund' } }),
    'http://keycloak:8080/realms/manfund',
  );

  // Explicit bind host allowed only for server listen validation
  assert.equal(
    resolveServiceUrl('api', {
      env: { MANFUND_MODE: 'staging', API_HOST: '0.0.0.0', API_PORT: '3001' },
      allowBindHost: true,
      allowLoopback: true,
    }),
    'http://0.0.0.0:3001',
  );
  assert.deepEqual(
    resolveServiceHostPort('realtime', {
      env: { MANFUND_MODE: 'staging', REALTIME_HOST: '0.0.0.0', REALTIME_PORT: '3002' },
      allowBindHost: true,
      allowLoopback: true,
    }),
    { host: '0.0.0.0', port: 3002, protocol: 'http:', url: 'http://0.0.0.0:3002' },
  );
  // allowBindHost must never bypass TLS enforcement for external non-wildcard hosts
  assert.throws(
    () => resolveServiceUrl('api', {
      env: { MANFUND_MODE: 'staging', API_INTERNAL_URL: 'http://api.manfund.example:3001' },
      allowBindHost: true,
      allowLoopback: true,
    }),
    /NON_LOCAL_TLS_REQUIRED:api/,
  );

  // Invalid protocols, embedded credentials, query/fragment, and port 0 rejected
  assert.throws(
    () => resolveServiceUrl('api', { env: { API_INTERNAL_URL: 'ftp://api:3001' } }),
    /INVALID_SERVICE_URL:api/,
  );
  assert.throws(
    () => resolveServiceUrl('api', { env: { API_INTERNAL_URL: 'http://user:pass@api:3001' } }),
    /INVALID_SERVICE_URL:api/,
  );
  assert.throws(
    () => resolveServiceUrl('api', { env: { API_INTERNAL_URL: 'http://api:3001?foo=bar' } }),
    /INVALID_SERVICE_URL:api/,
  );
  assert.throws(
    () => resolveServiceUrl('api', { env: { API_INTERNAL_URL: 'http://api:3001#frag' } }),
    /INVALID_SERVICE_URL:api/,
  );
  assert.throws(
    () => resolveServiceUrl('api', { env: { MANFUND_MODE: 'staging', API_INTERNAL_URL: 'http://api:0' } }),
    /INVALID_SERVICE_PORT:api/,
  );
  assert.throws(
    () => resolveServiceUrl('api', { env: { API_INTERNAL_URL: 'not-a-url' } }),
    /INVALID_SERVICE_URL:api/,
  );

  // Extended loopback aliases (IPv4-mapped/compatible IPv6, trailing dot, *.localhost, Docker host aliases) rejected in release mode
  for (const badLoopback of [
    'https://[::ffff:127.0.0.1]:3001',
    'https://[::ffff:7f00:1]:3001',
    'https://[::127.0.0.1]:3001',
    'https://[0:0:0:0:0:ffff:127.0.0.1]:3001',
    'https://localhost.:3001',
    'https://api.localhost:3001',
    'http://host.docker.internal:3001',
    'https://host.docker.internal:3001',
    'http://gateway.docker.internal:3001',
    'http://kubernetes.docker.internal:3001',
  ]) {
    assert.throws(
      () => resolveServiceUrl('api', { env: { MANFUND_MODE: 'staging', API_INTERNAL_URL: badLoopback } }),
      /LOOPBACK_SERVICE_URL_FORBIDDEN:api/,
      `Expected LOOPBACK_SERVICE_URL_FORBIDDEN:api for ${badLoopback}`,
    );
  }

  // Overlapping /api/v1 base path must not double-prefix
  assert.equal(
    resolveServiceUrl('api', {
      env: { MANFUND_MODE: 'staging', API_INTERNAL_URL: 'http://api:3001/api/v1/' },
      path: '/api/v1/profile/me',
    }),
    'http://api:3001/api/v1/profile/me',
  );
  assert.equal(
    resolveServiceUrl('api', {
      env: { MANFUND_MODE: 'staging', API_INTERNAL_URL: 'http://api:3001/api/v1' },
      path: '/api/v1/profile/me',
    }),
    'http://api:3001/api/v1/profile/me',
  );
  assert.equal(
    resolveServiceUrl('oidc', {
      env: { MANFUND_MODE: 'staging', OIDC_INTERNAL_URL: 'http://keycloak:8080/realms/manfund/' },
      path: '/.well-known/openid-configuration',
    }),
    'http://keycloak:8080/realms/manfund/.well-known/openid-configuration',
  );
});

test('J16: resolveTrustedPublicOrigin stays distinct from internal API vars and fails closed in release mode', () => {
  assert.equal(
    resolveTrustedPublicOrigin({ env: { NODE_ENV: 'production' } }),
    'http://127.0.0.1:3000',
  );
  assert.equal(
    resolveTrustedPublicOrigin({ env: { PORT: '43123' } }),
    'http://127.0.0.1:43123',
  );
  assert.equal(
    resolveTrustedPublicOrigin({ env: { WEB_PORT: '43999', PORT: '43123' } }),
    'http://127.0.0.1:43999',
  );
  assert.equal(
    resolveTrustedPublicOrigin({
      env: {
        MANFUND_MODE: 'staging',
        MANFUND_PUBLIC_ORIGIN: 'https://staging.example.invalid/',
      },
    }),
    'https://staging.example.invalid',
  );

  // Never reads internal service URLs or NEXT_PUBLIC_API_URL
  assert.throws(
    () => resolveTrustedPublicOrigin({
      env: {
        MANFUND_MODE: 'staging',
        API_INTERNAL_URL: 'http://api:3001',
        API_BASE_URL: 'http://api:3001',
        NEXT_PUBLIC_API_URL: 'https://evil.example.invalid',
      },
    }),
    /MANFUND_PUBLIC_ORIGIN_REQUIRED/,
  );
  assert.throws(
    () => resolveTrustedPublicOrigin({
      env: { MANFUND_MODE: 'staging', MANFUND_PUBLIC_ORIGIN: 'http://staging.example.invalid' },
    }),
    /HTTPS_PUBLIC_ORIGIN_REQUIRED/,
  );
  assert.throws(
    () => resolveTrustedPublicOrigin({
      env: { MANFUND_MODE: 'production', MANFUND_PUBLIC_ORIGIN: 'https://127.0.0.1:3000' },
    }),
    /LOOPBACK_PUBLIC_ORIGIN_FORBIDDEN/,
  );
  assert.throws(
    () => resolveTrustedPublicOrigin({
      env: { MANFUND_MODE: 'pilot', MANFUND_PUBLIC_ORIGIN: 'https://staging.example.invalid/subpath' },
    }),
    /INVALID_PUBLIC_ORIGIN/,
  );
  assert.throws(
    () => resolveTrustedPublicOrigin({
      env: { MANFUND_MODE: 'staging', MANFUND_PUBLIC_ORIGIN: 'https://user:pass@staging.example.invalid' },
    }),
    /INVALID_PUBLIC_ORIGIN/,
  );
  // Extended loopback aliases & Docker host aliases rejected as public browser origins
  for (const badOrigin of [
    'https://[::ffff:127.0.0.1]:3000',
    'https://localhost.:3000',
    'https://app.localhost',
    'https://host.docker.internal:3000',
    'https://0.0.0.0:3000',
  ]) {
    assert.throws(
      () => resolveTrustedPublicOrigin({ env: { MANFUND_MODE: 'staging', MANFUND_PUBLIC_ORIGIN: badOrigin } }),
      /LOOPBACK_PUBLIC_ORIGIN_FORBIDDEN/,
      `Expected LOOPBACK_PUBLIC_ORIGIN_FORBIDDEN for ${badOrigin}`,
    );
  }
  // Internal Compose/cluster service hostnames cannot serve as the public browser origin in release mode
  for (const internalOrigin of [
    'https://api:3001',
    'https://web:3000',
    'https://api.internal',
    'https://web.svc.cluster.local',
  ]) {
    assert.throws(
      () => resolveTrustedPublicOrigin({ env: { MANFUND_MODE: 'staging', MANFUND_PUBLIC_ORIGIN: internalOrigin } }),
      /INVALID_PUBLIC_ORIGIN/,
      `Expected INVALID_PUBLIC_ORIGIN for ${internalOrigin}`,
    );
  }
});

test('J16: local ephemeral ports continue to work when NODE_ENV=production without release profile', () => {
  assert.equal(isReleaseServiceMode({ NODE_ENV: 'production' }), false);
  assert.deepEqual(resolveApiListenPort({ API_PORT: '0' }), {
    port: 0,
    source: 'API_PORT',
    conflict: false,
  });
  assert.equal(
    resolveServiceUrl('api', { env: { NODE_ENV: 'production', API_PORT: '43001' } }),
    'http://127.0.0.1:43001',
  );
  assert.equal(
    resolveServiceUrl('realtime', { env: { NODE_ENV: 'production', REALTIME_PORT: '43002' } }),
    'http://127.0.0.1:43002',
  );
});

test('J16: SSR pages and oembed route use shared service-discovery resolver with no literal loopback', () => {
  const ssrFiles = [
    'apps/web/app/page.tsx',
    'apps/web/app/u/[handle]/page.tsx',
    'apps/web/app/post/[id]/page.tsx',
    'apps/web/app/collections/[id]/page.tsx',
    'apps/web/app/embed/post/[id]/page.tsx',
    'apps/web/app/l/[slug]/page.tsx',
    'apps/web/app/starter-packs/[slug]/page.tsx',
    'apps/web/app/oembed/route.ts',
  ];
  for (const rel of ssrFiles) {
    const src = readFileSync(join(repoRoot, rel), 'utf8');
    assert.ok(src.includes('resolveServiceUrl'), `${rel} must import resolveServiceUrl`);
    assert.ok(!src.includes('http://127.0.0.1'), `${rel} must not contain literal loopback URL`);
    assert.ok(!src.includes('resolveBackendApiBase'), `${rel} must not duplicate resolveBackendApiBase`);
    assert.ok(!src.includes('NEXT_PUBLIC_API_URL'), `${rel} must not use NEXT_PUBLIC_API_URL for server calls`);
  }

  const layoutSrc = readFileSync(join(repoRoot, 'apps/web/app/layout.tsx'), 'utf8');
  assert.ok(layoutSrc.includes('resolveTrustedPublicOrigin'), 'layout.tsx must use resolveTrustedPublicOrigin');
  assert.ok(layoutSrc.includes('export async function generateMetadata'), 'layout.tsx must compute metadataBase at render time');
  assert.ok(!layoutSrc.includes('http://127.0.0.1'), 'layout.tsx must not contain literal loopback URL');
});
