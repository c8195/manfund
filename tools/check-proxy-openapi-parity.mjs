import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  extractOpenApiNormalizedPaths,
  extractProxyAllowedPaths,
} from './check-openapi-drift.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');

export function extractNonProxyOpenApiPaths(proxySource) {
  const block = proxySource.match(/NON_PROXY_OPENAPI_PATHS\s*=\s*new Set\(\[([\s\S]*?)\]\)/);
  if (!block) return [];
  return [...new Set([...block[1].matchAll(/'([^']+)'/g)].map(m => m[1]))].sort();
}

export function checkProxyOpenApiParity(repoRoot = root) {
  const proxySource = readFileSync(join(repoRoot, 'apps/web/app/api/proxy/[...path]/route.ts'), 'utf8');
  const oaDir = join(repoRoot, 'openapi');
  const specs = readdirSync(oaDir)
    .filter(name => name.endsWith('.json'))
    .sort()
    .map(file => ({ file, spec: JSON.parse(readFileSync(join(oaDir, file), 'utf8')) }));

  const allowedPaths = extractProxyAllowedPaths(proxySource);
  const nonProxyPaths = extractNonProxyOpenApiPaths(proxySource);
  const openApiPaths = extractOpenApiNormalizedPaths(specs);

  const allowedSet = new Set(allowedPaths);
  const nonProxySet = new Set(nonProxyPaths);
  const oaSet = new Set(openApiPaths);

  const overlap = allowedPaths.filter(p => nonProxySet.has(p)).sort();
  const missingInOpenApi = [...allowedPaths, ...nonProxyPaths].filter(p => !oaSet.has(p)).sort();
  const unaccountedInProxy = openApiPaths
    .filter(p => !allowedSet.has(p) && !nonProxySet.has(p))
    .sort();

  const ok =
    overlap.length === 0 &&
    missingInOpenApi.length === 0 &&
    unaccountedInProxy.length === 0;

  return {
    ok,
    allowedCount: allowedPaths.length,
    nonProxyCount: nonProxyPaths.length,
    openApiCount: openApiPaths.length,
    overlap,
    missingInOpenApi,
    unaccountedInProxy,
  };
}

if (import.meta.main) {
  const result = checkProxyOpenApiParity();
  if (!result.ok) {
    console.error('FAIL proxy-openapi parity');
    if (result.overlap.length) {
      console.error('  overlap:', result.overlap.join(', '));
    }
    if (result.missingInOpenApi.length) {
      console.error('  missing in openapi/*.json:', result.missingInOpenApi.join(', '));
    }
    if (result.unaccountedInProxy.length) {
      console.error('  unaccounted OpenAPI paths:', result.unaccountedInProxy.join(', '));
    }
    process.exitCode = 1;
  } else {
    console.log(
      `PASS proxy-openapi parity (${result.allowedCount} allowed + ${result.nonProxyCount} non-proxy = ${result.openApiCount} OpenAPI paths)`,
    );
  }
}
