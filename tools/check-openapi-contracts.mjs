import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkProxyOpenApiParity } from './check-proxy-openapi-parity.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const VALID_METHODS = new Set(['get', 'post', 'put', 'patch', 'delete', 'head', 'options']);
const DEFAULT_BASELINE_PATH = join(root, 'tools/openapi-contract-baseline.json');

function loadBaseline(repoRoot, explicitBaseline) {
  if (explicitBaseline !== undefined) {
    return {
      emptyResponses: new Set(explicitBaseline?.emptyResponses ?? []),
      deliberateNon2xxOperations: explicitBaseline?.deliberateNon2xxOperations ?? {},
      maxMissingOperationIds: Number.isInteger(explicitBaseline?.maxMissingOperationIds)
        ? explicitBaseline.maxMissingOperationIds
        : null,
    };
  }
  const candidate = join(repoRoot, 'tools/openapi-contract-baseline.json');
  const file = existsSync(candidate) ? candidate : (repoRoot === root && existsSync(DEFAULT_BASELINE_PATH) ? DEFAULT_BASELINE_PATH : null);
  if (!file) {
    return { emptyResponses: new Set(), deliberateNon2xxOperations: {}, maxMissingOperationIds: null };
  }
  const parsed = JSON.parse(readFileSync(file, 'utf8'));
  return {
    emptyResponses: new Set(Array.isArray(parsed?.emptyResponses) ? parsed.emptyResponses : []),
    deliberateNon2xxOperations:
      parsed?.deliberateNon2xxOperations && typeof parsed.deliberateNon2xxOperations === 'object'
        ? parsed.deliberateNon2xxOperations
        : {},
    maxMissingOperationIds: Number.isInteger(parsed?.maxMissingOperationIds)
      ? parsed.maxMissingOperationIds
      : null,
  };
}

function extractTsInterfaceKeys(source, interfaceName) {
  const re = new RegExp(`export interface ${interfaceName}\\s*\\{([\\s\\S]*?)\\n\\}`);
  const match = source.match(re);
  if (!match) return new Set();
  const keys = new Set();
  for (const m of match[1].matchAll(/^\s*"([^"]+)"\s*:/gm)) {
    keys.add(m[1]);
  }
  return keys;
}

export function extractGeneratedOperations(genSource) {
  const blockMatch = genSource.match(/export const OPENAPI_OPERATIONS[^=]*=\s*\{([\s\S]*?)\n\}\s*as const;/);
  const ops = new Map();
  if (!blockMatch) return ops;
  const lineRe = /^\s*"([^"]+)":\s*\{\s*path:\s*"[^"]+",\s*domain:\s*"[^"]+",\s*methods:\s*\[([^\]]*)\],\s*summary:[\s\S]*?,\s*proxyAllowed:\s*(true|false)\s*\},?$/gm;
  for (const m of blockMatch[1].matchAll(lineRe)) {
    const path = m[1];
    const methods = [...m[2].matchAll(/"([A-Z]+)"/g)].map(x => x[1]).sort();
    const proxyAllowed = m[3] === 'true';
    ops.set(path, { path, methods, proxyAllowed });
  }
  return ops;
}

/**
 * Bidirectional OpenAPI contract validator (Findings #07, #08, #09, P1-08):
 * - Reuses proxy <-> OpenAPI path parity in both directions
 * - Validates HTTP methods, operationId uniqueness, and expected success responses (2xx/3xx/default)
 *   while allowing explicitly documented non-2xx exceptions and baselining pre-existing debt
 * - Reports separate counters for missing operationIds vs empty responses vs deliberate exceptions
 *   and asserts missingOperationIds.length <= operationCount
 * - Verifies generated apps/web/lib/generated-api.ts matches exact `method + path` operations
 *   plus ProxyGetResponseMap / ProxyPostRequestMap / ProxyPostResponseMap entries
 */
export function checkOpenApiContracts(repoRoot = root, options = {}) {
  const checkParity = options.checkParity !== false;
  const checkGeneratedClient = options.checkGeneratedClient !== false;
  const enforceBaseline = options.enforceBaseline !== false;
  const baseline = loadBaseline(repoRoot, options.baseline);

  const errors = [];
  const parity = checkParity
    ? checkProxyOpenApiParity(repoRoot)
    : { ok: true, overlap: [], missingInOpenApi: [], unaccountedInProxy: [], allowedCount: 0, nonProxyCount: 0, openApiCount: 0 };

  if (checkParity && !parity.ok) {
    errors.push(`PROXY_PARITY_FAILED: overlap=${parity.overlap.length} missing=${parity.missingInOpenApi.length} unaccounted=${parity.unaccountedInProxy.length}`);
  }

  const oaDir = join(repoRoot, 'openapi');
  const files = readdirSync(oaDir).filter(name => name.endsWith('.json')).sort();
  const seenOperationIds = new Set();
  const methodCounts = {};
  const sandboxPaths = [];
  const expectedOpsByPath = new Map();
  const expectedOperationKeys = new Set();
  const missingOperationIds = [];
  const emptyResponses = [];
  const unexpectedEmptyResponses = [];
  const missingSuccessResponses = [];
  const deliberateExceptions = [];
  const seenEmptyResponseKeys = new Set();
  let operationCount = 0;

  for (const file of files) {
    const spec = JSON.parse(readFileSync(join(oaDir, file), 'utf8'));
    if (file === 'problem-details.json') continue;
    const dom = file.replace(/\.json$/, '');
    const base = spec?.servers?.[0]?.url || '';
    if (!spec?.openapi || !spec?.info?.title) {
      errors.push(`${file}: MISSING_OPENAPI_HEADER`);
    }
    for (const [rawPath, pathItem] of Object.entries(spec?.paths || {})) {
      if (!pathItem || typeof pathItem !== 'object') {
        errors.push(`${file}:${rawPath}: INVALID_PATH_ITEM`);
        continue;
      }
      let full = rawPath.replace(/^\/api\/v1\//, '');
      if (!full.startsWith(`${dom}/`) && dom !== 'auth' && !full.startsWith('docs')) {
        const match = base.match(/\/api\/v1\/([^/]+)/);
        if (match) full = `${match[1]}/${full.replace(/^\//, '')}`;
      } else if (dom === 'auth' && !full.startsWith('auth/') && full !== 'docs') {
        full = `auth/${full.replace(/^\//, '')}`;
      }
      full = full.replace(/^\/+/, '').replace(/\/+/g, '/');
      if (full.startsWith('sandbox/') && !sandboxPaths.includes(full)) sandboxPaths.push(full);
      if (!expectedOpsByPath.has(full)) expectedOpsByPath.set(full, new Set());

      const methods = Object.keys(pathItem).filter(k => VALID_METHODS.has(k.toLowerCase()));
      if (methods.length === 0) {
        errors.push(`${file}:${rawPath}: NO_HTTP_METHODS`);
        continue;
      }
      for (const method of methods) {
        const upper = method.toUpperCase();
        const opKey = `${file}:${upper} ${rawPath}`;
        const op = pathItem[method];
        operationCount += 1;
        methodCounts[upper] = (methodCounts[upper] || 0) + 1;
        expectedOpsByPath.get(full).add(upper);
        expectedOperationKeys.add(`${upper} ${full}`);

        if (!op || typeof op !== 'object') {
          errors.push(`${opKey}: INVALID_OPERATION`);
          continue;
        }
        if (op.operationId) {
          if (seenOperationIds.has(op.operationId)) {
            errors.push(`${opKey}: DUPLICATE_OPERATION_ID:${op.operationId}`);
          }
          seenOperationIds.add(op.operationId);
        } else {
          missingOperationIds.push({ file, method: upper, path: rawPath });
        }

        const responsesMap = op.responses && typeof op.responses === 'object' && !Array.isArray(op.responses) ? op.responses : null;
        const responses = responsesMap ? Object.keys(responsesMap) : [];
        if (responses.length === 0) {
          emptyResponses.push({ file, method: upper, path: rawPath });
          seenEmptyResponseKeys.add(opKey);
          if (!enforceBaseline || !baseline.emptyResponses.has(opKey)) {
            unexpectedEmptyResponses.push({ file, method: upper, path: rawPath });
            errors.push(`${opKey}: EMPTY_RESPONSES`);
          }
        } else {
          let hasInvalidResponseEntry = false;
          for (const code of responses) {
            const val = responsesMap[code];
            if (!val || typeof val !== 'object' || Array.isArray(val) || Object.keys(val).length === 0) {
              errors.push(`${opKey}: INVALID_RESPONSE_OBJECT:${code}`);
              hasInvalidResponseEntry = true;
            }
          }
          if (!hasInvalidResponseEntry && !responses.some(code => /^([23]\d\d|default)$/.test(code))) {
            const reason = baseline.deliberateNon2xxOperations[opKey];
            if (typeof reason === 'string' && reason.trim().length > 0) {
              deliberateExceptions.push({ file, method: upper, path: rawPath, codes: responses, reason: reason.trim() });
            } else {
              missingSuccessResponses.push({ file, method: upper, path: rawPath, codes: responses });
              errors.push(`${opKey}: NO_EXPECTED_SUCCESS_RESPONSE`);
            }
          }
        }
      }
    }
  }

  if (missingOperationIds.length > operationCount) {
    errors.push(`INVARIANT_VIOLATION: missingOperationIds (${missingOperationIds.length}) > operationCount (${operationCount})`);
  }
  if (
    enforceBaseline &&
    baseline.maxMissingOperationIds !== null &&
    missingOperationIds.length > baseline.maxMissingOperationIds
  ) {
    errors.push(
      `MISSING_OPERATION_ID_RATCHET_EXCEEDED: actual=${missingOperationIds.length} max=${baseline.maxMissingOperationIds}`,
    );
  }

  const staleBaselineEmptyResponses = enforceBaseline
    ? [...baseline.emptyResponses].filter(k => !seenEmptyResponseKeys.has(k)).sort()
    : [];

  let missingInGenerated = [];
  let missingOperationsInGenerated = [];
  let extraOperationsInGenerated = [];
  let missingTypedMaps = [];

  if (checkGeneratedClient) {
    const genPath = join(repoRoot, 'apps/web/lib/generated-api.ts');
    const genSource = readFileSync(genPath, 'utf8');
    const genOps = extractGeneratedOperations(genSource);
    const getRespKeys = extractTsInterfaceKeys(genSource, 'ProxyGetResponseMap');
    const postReqKeys = extractTsInterfaceKeys(genSource, 'ProxyPostRequestMap');
    const postRespKeys = extractTsInterfaceKeys(genSource, 'ProxyPostResponseMap');

    const generatedOperationKeys = new Set();
    for (const [p, entry] of genOps.entries()) {
      for (const m of entry.methods) {
        generatedOperationKeys.add(`${m} ${p}`);
      }
    }

    missingInGenerated = [...expectedOpsByPath.keys()].filter(p => !genOps.has(p)).sort();
    missingOperationsInGenerated = [...expectedOperationKeys].filter(k => !generatedOperationKeys.has(k)).sort();
    extraOperationsInGenerated = [...generatedOperationKeys].filter(k => !expectedOperationKeys.has(k)).sort();

    for (const [p, entry] of genOps.entries()) {
      if (!entry.proxyAllowed) continue;
      if (entry.methods.includes('GET') && !getRespKeys.has(p)) {
        missingTypedMaps.push(`ProxyGetResponseMap:${p}`);
      }
      if (entry.methods.includes('POST') && !postReqKeys.has(p)) {
        missingTypedMaps.push(`ProxyPostRequestMap:${p}`);
      }
      if (entry.methods.includes('POST') && !postRespKeys.has(p)) {
        missingTypedMaps.push(`ProxyPostResponseMap:${p}`);
      }
    }

    if (missingInGenerated.length > 0) {
      errors.push(`GENERATED_CLIENT_MISSING_PATHS:${missingInGenerated.slice(0, 10).join(',')}`);
    }
    if (missingOperationsInGenerated.length > 0) {
      errors.push(`GENERATED_CLIENT_MISSING_OPERATIONS:${missingOperationsInGenerated.slice(0, 10).join(',')}`);
    }
    if (extraOperationsInGenerated.length > 0) {
      errors.push(`GENERATED_CLIENT_EXTRA_OPERATIONS:${extraOperationsInGenerated.slice(0, 10).join(',')}`);
    }
    if (missingTypedMaps.length > 0) {
      errors.push(`GENERATED_CLIENT_MISSING_TYPED_MAPS:${missingTypedMaps.slice(0, 10).join(',')}`);
    }
  }

  return {
    ok: errors.length === 0,
    filesCount: files.length,
    pathCount: expectedOpsByPath.size,
    operationCount,
    methodCounts,
    sandboxPathCount: sandboxPaths.length,
    sandboxPaths: sandboxPaths.sort(),
    missingInGenerated,
    missingOperationsInGenerated,
    extraOperationsInGenerated,
    missingTypedMaps,
    missingOperationIdCount: missingOperationIds.length,
    missingOperationIds,
    emptyResponseCount: emptyResponses.length,
    emptyResponses,
    unexpectedEmptyResponseCount: unexpectedEmptyResponses.length,
    missingSuccessResponseCount: missingSuccessResponses.length,
    missingSuccessResponses,
    deliberateExceptionCount: deliberateExceptions.length,
    deliberateExceptions,
    staleBaselineEmptyResponses,
    // Keep legacy alias equal only to non-baseline warning total for callers that inspect it.
    warningCount: missingOperationIds.length + emptyResponses.length,
    errors,
  };
}

if (import.meta.main) {
  const result = checkOpenApiContracts();
  if (process.argv.includes('--json')) {
    console.log(JSON.stringify(result, null, 2));
    if (!result.ok) process.exitCode = 1;
  } else if (!result.ok) {
    console.error('FAIL OpenAPI contract check');
    for (const err of result.errors) console.error('  -', err);
    process.exitCode = 1;
  } else {
    console.log(
      `PASS OpenAPI contracts (${result.pathCount} paths, ${result.operationCount} ops, ${result.sandboxPathCount} sandbox-gated, ${result.missingOperationIdCount} missing operationIds, ${result.emptyResponseCount} legacy empty responses baselined, ${result.deliberateExceptionCount} deliberate non-2xx exception${result.deliberateExceptionCount === 1 ? '' : 's'})`,
    );
  }
}
