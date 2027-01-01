import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');

export function extractProxyAllowedPaths(proxySource) {
  const allowBlock = proxySource.match(/ALLOWED_PATHS\s*=\s*new Set\(\[([\s\S]*?)\]\)/);
  const target = allowBlock ? allowBlock[1] : proxySource;
  return [...new Set([...target.matchAll(/'([^']+)'/g)].map(m => m[1]))].sort();
}

export function extractOpenApiNormalizedPaths(specs) {
  const normalized = new Set();
  for (const { file, spec } of specs) {
    if (file === 'problem-details.json') continue;
    const dom = file.replace(/\.json$/, '');
    const base = spec?.servers?.[0]?.url || '';
    for (const rawPath of Object.keys(spec?.paths || {})) {
      let full = rawPath.replace(/^\/api\/v1\//, '');
      if (!full.startsWith(`${dom}/`) && dom !== 'auth' && !full.startsWith('docs')) {
        const match = base.match(/\/api\/v1\/([^/]+)/);
        if (match) full = `${match[1]}/${full.replace(/^\//, '')}`;
      } else if (dom === 'auth' && !full.startsWith('auth/') && full !== 'docs') {
        full = `auth/${full.replace(/^\//, '')}`;
      }
      normalized.add(full.replace(/^\/+/, '').replace(/\/+/g, '/'));
    }
  }
  return [...normalized].sort();
}

export function computeOpenApiDrift(proxyPaths, openApiPaths) {
  const oaSet = new Set(openApiPaths);
  const missingInOpenApi = proxyPaths.filter(p => !oaSet.has(p)).sort();
  return { missingInOpenApi };
}

export function checkRepoOpenApiDrift(repoRoot = root) {
  const proxySource = readFileSync(join(repoRoot, 'apps/web/app/api/proxy/[...path]/route.ts'), 'utf8');
  const oaDir = join(repoRoot, 'openapi');
  const specs = readdirSync(oaDir)
    .filter(name => name.endsWith('.json'))
    .sort()
    .map(file => ({ file, spec: JSON.parse(readFileSync(join(oaDir, file), 'utf8')) }));

  const proxyPaths = extractProxyAllowedPaths(proxySource);
  const openApiPaths = extractOpenApiNormalizedPaths(specs);
  const { missingInOpenApi } = computeOpenApiDrift(proxyPaths, openApiPaths);
  return {
    ok: missingInOpenApi.length === 0,
    proxyCount: proxyPaths.length,
    openApiCount: openApiPaths.length,
    missingInOpenApi,
  };
}

if (import.meta.main) {
  const result = checkRepoOpenApiDrift();
  if (!result.ok) {
    console.error(`FAIL OpenAPI drift: ${result.missingInOpenApi.length} proxy paths missing in openapi/*.json`);
    for (const p of result.missingInOpenApi) console.error('  - ' + p);
    process.exitCode = 1;
  } else {
    console.log(`PASS OpenAPI drift 0 (${result.proxyCount} proxy paths, ${result.openApiCount} OpenAPI paths)`);
  }
}
