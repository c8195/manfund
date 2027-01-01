import assert from 'node:assert/strict';
import test from 'node:test';
import {
  computeOpenApiDrift,
  extractOpenApiNormalizedPaths,
  extractProxyAllowedPaths,
} from './check-openapi-drift.mjs';

test('extractProxyAllowedPaths and extractOpenApiNormalizedPaths detect missing routes', () => {
  const proxySrc = `const ALLOWED_PATHS = new Set(['credits/openapi.json', 'credits/orgs', 'hiring/interviews/cancel']);`;
  const proxyPaths = extractProxyAllowedPaths(proxySrc);
  assert.deepEqual(proxyPaths, ['credits/openapi.json', 'credits/orgs', 'hiring/interviews/cancel']);

  const oaPaths = extractOpenApiNormalizedPaths([
    {
      file: 'credits.json',
      spec: {
        servers: [{ url: 'http://127.0.0.1:3001' }],
        paths: { '/api/v1/credits/orgs': { get: {} } },
      },
    },
    { file: 'problem-details.json', spec: { paths: {} } },
  ]);
  assert.deepEqual(oaPaths, ['credits/orgs']);

  const drift = computeOpenApiDrift(proxyPaths, oaPaths);
  assert.deepEqual(drift.missingInOpenApi, ['credits/openapi.json', 'hiring/interviews/cancel']);
});
