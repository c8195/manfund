import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const image = process.env.KEYCLOAK_IMAGE || 'quay.io/keycloak/keycloak:26.8.3';
const containerName = `manfund-kc-trial-${process.pid}-${Date.now()}`;
const hostPort = Number(process.env.KEYCLOAK_PORT || 18080);

function docker(args, opts = {}) {
  return execFileSync('docker', args, { encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'], ...opts });
}

let started = false;
try {
  const digest = docker(['image', 'inspect', image, '--format', '{{index .RepoDigests 0}}']).trim();
  const platform = docker(['image', 'inspect', image, '--format', '{{.Os}}/{{.Architecture}}']).trim();

  // Ephemeral runtime-only value; never persisted or logged
  const tempVal = randomBytes(16).toString('hex');
  const t0 = Date.now();
  docker([
    'run', '-d', '--name', containerName,
    '-p', `127.0.0.1:${hostPort}:8080`,
    '-e', 'KC_BOOTSTRAP_ADMIN_USERNAME=trial-admin',
    '-e', `KC_BOOTSTRAP_ADMIN_PASSWORD=${tempVal}`,
    image,
    'start-dev',
  ]);
  started = true;

  const issuer = `http://127.0.0.1:${hostPort}/realms/master`;
  const discoveryUrl = `${issuer}/.well-known/openid-configuration`;
  const deadline = Date.now() + 90_000;
  let doc = null;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(discoveryUrl);
      if (res.ok) {
        doc = await res.json();
        break;
      }
    } catch {
      // Wait for cold start
    }
    await new Promise(r => setTimeout(r, 1000));
  }
  const coldStartMs = Date.now() - t0;
  assert.ok(doc, `Keycloak did not become ready within 90s at ${discoveryUrl}`);
  assert.equal(doc.issuer, issuer);
  assert.ok(doc.authorization_endpoint);
  assert.ok(doc.token_endpoint);
  assert.ok(doc.jwks_uri);
  assert.ok(doc.end_session_endpoint);

  // Measure memory footprint once ready
  const memUsage = docker(['stats', '--no-stream', '--format', '{{.MemUsage}}', containerName]).trim();

  // Fetch JWKS public keys to confirm token signing metadata is reachable
  const jwksRes = await fetch(doc.jwks_uri);
  assert.equal(jwksRes.status, 200);
  const jwks = await jwksRes.json();
  assert.ok(Array.isArray(jwks.keys) && jwks.keys.length >= 1);

  const evidence = {
    candidate: 'R01 (keycloak/keycloak)',
    decisionRef: 'ADR-008',
    checkedUtc: new Date().toISOString(),
    result: 'PASS_DISCOVERY_TRIAL',
    image,
    repoDigest: digest,
    platform,
    coldStartMs,
    memoryUsage: memUsage,
    issuer: doc.issuer,
    endpointsVerified: [
      'authorization_endpoint',
      'token_endpoint',
      'jwks_uri',
      'end_session_endpoint',
    ],
    jwksKeyCount: jwks.keys.length,
    notRun: [
      'full browser authorization-code + PKCE login',
      'MFA enrollment & recovery flow in Keycloak realm',
      'comparison trial vs R02 (ZITADEL) and R03 (SuperTokens)',
    ],
  };
  if (process.env.WRITE_EVIDENCE === '1') {
    writeFileSync(resolve(root, 'docs/evidence/R01-keycloak-trial.json'), JSON.stringify(evidence, null, 2) + '\n', 'utf8');
  }
  console.log('PASS R01 Keycloak local trial', JSON.stringify({ digest, coldStartMs, memoryUsage: memUsage, jwksKeyCount: jwks.keys.length }));
} finally {
  if (started) {
    try {
      docker(['rm', '-f', '-v', containerName]);
    } catch (e) {
      console.error('Failed to remove Keycloak container:', containerName, e.message);
    }
  }
}
