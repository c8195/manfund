import assert from 'node:assert/strict';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { extractProxyAllowedPaths } from './check-openapi-drift.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const targetPath = join(root, 'apps/web/lib/generated-api.ts');

function normalizeOpenApiPath(file, spec, rawPath) {
  const dom = file.replace(/\.json$/, '');
  const base = spec?.servers?.[0]?.url || '';
  let full = rawPath.replace(/^\/api\/v1\//, '');
  if (!full.startsWith(`${dom}/`) && dom !== 'auth' && !full.startsWith('docs')) {
    const match = base.match(/\/api\/v1\/([^/]+)/);
    if (match) full = `${match[1]}/${full.replace(/^\//, '')}`;
  } else if (dom === 'auth' && !full.startsWith('auth/') && full !== 'docs') {
    full = `auth/${full.replace(/^\//, '')}`;
  }
  return full.replace(/^\/+/, '').replace(/\/+/g, '/');
}

function toPascalCase(input) {
  return input
    .split(/[^A-Za-z0-9]+/)
    .filter(Boolean)
    .map(part => part[0].toUpperCase() + part.slice(1))
    .join('');
}

function formatPropKey(key) {
  return /^[A-Za-z_$][A-Za-z0-9_$]*$/.test(key) ? key : JSON.stringify(key);
}

function schemaToTs(schema, knownSchemas, depth = 0) {
  if (!schema || typeof schema !== 'object') return 'unknown';

  if (typeof schema.$ref === 'string') {
    const refName = schema.$ref.split('/').pop();
    if (refName && knownSchemas.has(refName)) return refName;
    return 'Record<string, unknown>';
  }

  if (Array.isArray(schema.enum) && schema.enum.length > 0) {
    return schema.enum.map(v => JSON.stringify(v)).join(' | ');
  }

  if (Array.isArray(schema.oneOf) && schema.oneOf.length > 0) {
    const parts = [...new Set(schema.oneOf.map(sub => schemaToTs(sub, knownSchemas, depth)))];
    return parts.join(' | ');
  }

  const rawType = schema.type;
  if (Array.isArray(rawType)) {
    const nonNull = rawType.filter(t => t !== 'null');
    const hasNull = rawType.includes('null');
    const baseSchema = { ...schema, type: nonNull.length === 1 ? nonNull[0] : nonNull };
    const tsTypes = nonNull.length === 0
      ? []
      : nonNull.length === 1
        ? [schemaToTs(baseSchema, knownSchemas, depth)]
        : nonNull.map(t => schemaToTs({ ...schema, type: t }, knownSchemas, depth));
    if (hasNull) tsTypes.push('null');
    return [...new Set(tsTypes)].join(' | ') || 'unknown';
  }

  if (rawType === 'string') return 'string';
  if (rawType === 'integer' || rawType === 'number') return 'number';
  if (rawType === 'boolean') return 'boolean';
  if (rawType === 'null') return 'null';

  if (rawType === 'array') {
    const itemType = schemaToTs(schema.items, knownSchemas, depth + 1);
    return itemType.includes(' | ') ? `Array<${itemType}>` : `${itemType}[]`;
  }

  if (rawType === 'object' || schema.properties) {
    const props = schema.properties && typeof schema.properties === 'object' ? Object.entries(schema.properties) : [];
    if (props.length === 0) {
      if (schema.additionalProperties && typeof schema.additionalProperties === 'object') {
        return `Record<string, ${schemaToTs(schema.additionalProperties, knownSchemas, depth + 1)}>`;
      }
      return 'Record<string, unknown>';
    }
    const reqSet = new Set(Array.isArray(schema.required) ? schema.required : []);
    const indent = '  '.repeat(depth + 1);
    const closeIndent = '  '.repeat(depth);
    const lines = props
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([k, propSchema]) => {
        const optional = reqSet.has(k) ? '' : '?';
        const valType = schemaToTs(propSchema, knownSchemas, depth + 1);
        return `${indent}${formatPropKey(k)}${optional}: ${valType};`;
      });
    return `{\n${lines.join('\n')}\n${closeIndent}}`;
  }

  return 'Record<string, unknown>';
}

function extractOperationRequestType(op, knownSchemas, baseDepth) {
  const jsonBody = op?.requestBody?.content?.['application/json']?.schema;
  if (!jsonBody) return 'Record<string, unknown>';
  return schemaToTs(jsonBody, knownSchemas, baseDepth);
}

function extractOperationResponseType(op, knownSchemas, baseDepth) {
  const responses = op?.responses || {};
  for (const code of ['200', '201', '202']) {
    const jsonResp = responses[code]?.content?.['application/json']?.schema;
    if (jsonResp) return schemaToTs(jsonResp, knownSchemas, baseDepth);
  }
  return 'Record<string, unknown>';
}

export function extractOpenApiCatalog(repoRoot = root) {
  const proxySource = readFileSync(join(repoRoot, 'apps/web/app/api/proxy/[...path]/route.ts'), 'utf8');
  const proxyPathList = extractProxyAllowedPaths(proxySource);
  const proxySet = new Set(proxyPathList);

  const oaDir = join(repoRoot, 'openapi');
  const files = readdirSync(oaDir).filter(name => name.endsWith('.json')).sort();
  const specs = files.map(file => ({
    file,
    spec: JSON.parse(readFileSync(join(oaDir, file), 'utf8')),
  }));

  const schemas = new Map();
  for (const { spec } of specs) {
    for (const [name, schema] of Object.entries(spec?.components?.schemas || {})) {
      schemas.set(name, schema);
    }
  }

  const operations = new Map();
  for (const { file, spec } of specs) {
    if (file === 'problem-details.json') continue;
    const domain = file.replace(/\.json$/, '');
    for (const [rawPath, item] of Object.entries(spec?.paths || {})) {
      const normalized = normalizeOpenApiPath(file, spec, rawPath);
      const existing = operations.get(normalized) ?? {
        path: normalized,
        domain: normalized === 'docs' ? 'docs' : domain,
        methods: [],
        summary: '',
        proxyAllowed: proxySet.has(normalized),
        getSchema: null,
        postReqSchema: null,
        postRespSchema: null,
      };
      for (const methodKey of ['get', 'post']) {
        const op = item?.[methodKey];
        if (!op) continue;
        const upper = methodKey.toUpperCase();
        if (!existing.methods.includes(upper)) existing.methods.push(upper);
        if (!existing.summary && typeof op.summary === 'string') existing.summary = op.summary;
        if (upper === 'GET') {
          existing.getSchema = extractOperationResponseType(op, schemas, 1);
        } else if (upper === 'POST') {
          existing.postReqSchema = extractOperationRequestType(op, schemas, 1);
          existing.postRespSchema = extractOperationResponseType(op, schemas, 1);
        }
      }
      existing.methods.sort();
      operations.set(normalized, existing);
    }
  }

  return {
    schemas,
    operations,
    proxyPathList,
  };
}

export function generateWebOpenApiClientSource(repoRoot = root) {
  const { schemas, operations, proxyPathList } = extractOpenApiCatalog(repoRoot);
  const allPaths = [...operations.keys()].sort();
  const openApiGetPaths = allPaths.filter(p => operations.get(p).methods.includes('GET'));
  const openApiPostPaths = allPaths.filter(p => operations.get(p).methods.includes('POST'));
  const proxyGetPaths = proxyPathList.filter(p => operations.get(p)?.methods.includes('GET'));
  const proxyPostPaths = proxyPathList.filter(p => operations.get(p)?.methods.includes('POST'));

  const schemaBlocks = [...schemas.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([name, schema]) => {
      const tsBody = schemaToTs(schema, schemas, 0);
      if (tsBody.startsWith('{')) {
        return `export interface ${name} ${tsBody}`;
      }
      return `export type ${name} = ${tsBody};`;
    });

  const formatUnion = (items) => items.map(p => `  | ${JSON.stringify(p)}`).join('\n');

  const metaEntries = allPaths.map((p) => {
    const op = operations.get(p);
    const methodsLiteral = op.methods.map(m => JSON.stringify(m)).join(', ');
    return `  ${JSON.stringify(p)}: { path: ${JSON.stringify(p)}, domain: ${JSON.stringify(op.domain)}, methods: [${methodsLiteral}], summary: ${JSON.stringify(op.summary)}, proxyAllowed: ${op.proxyAllowed} },`;
  });

  const getRespEntries = proxyGetPaths.map((p) => {
    const op = operations.get(p);
    return `  ${JSON.stringify(p)}: ${op.getSchema ?? 'Record<string, unknown>'};`;
  });

  const postReqEntries = proxyPostPaths.map((p) => {
    const op = operations.get(p);
    return `  ${JSON.stringify(p)}: ${op.postReqSchema ?? 'Record<string, unknown>'};`;
  });

  const postRespEntries = proxyPostPaths.map((p) => {
    const op = operations.get(p);
    return `  ${JSON.stringify(p)}: ${op.postRespSchema ?? 'Record<string, unknown>'};`;
  });

  const domains = [...new Set(proxyPathList.map(p => p.split('/')[0]))].sort();
  const domainBlocks = domains.map((domain) => {
    const domainPaths = proxyPathList.filter(p => p.split('/')[0] === domain);
    const methods = [];
    for (const p of domainPaths) {
      const op = operations.get(p);
      const sub = p.slice(domain.length + 1);
      const pascal = toPascalCase(sub);
      if (op.methods.includes('GET')) {
        methods.push(
          `      get${pascal}: <T = ProxyGetResponseMap[${JSON.stringify(p)}]>(query?: ApiQueryParams, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>(appendQueryString(${JSON.stringify(p)}, query), { ...options, method: 'GET' }),`,
        );
      }
      if (op.methods.includes('POST')) {
        methods.push(
          `      post${pascal}: <T = ProxyPostResponseMap[${JSON.stringify(p)}]>(body?: ProxyPostRequestMap[${JSON.stringify(p)}] | Record<string, unknown>, options?: Omit<TypedRequestOptions, 'method' | 'body'>) => requestFn<T>(${JSON.stringify(p)}, { ...options, method: 'POST', body: body ?? {} }),`,
        );
      }
    }
    return `    ${domain}: {\n${methods.join('\n')}\n    },`;
  });

  return `// Generated from openapi/*.json and apps/web/app/api/proxy/[...path]/route.ts by pnpm web-client:generate. Do not edit.

export type HttpMethod = 'GET' | 'POST';

export type ApiQueryParams = Record<string, string | number | boolean | null | undefined>;

export interface TypedRequestOptions {
  method?: HttpMethod;
  body?: unknown;
  headers?: Record<string, string>;
  timeoutMs?: number;
  signal?: AbortSignal;
}

export interface TypedApiResult<T = unknown> {
  ok: boolean;
  status: number;
  data: T;
  error?: string;
}

${schemaBlocks.join('\n\n')}

export type OpenApiGetEndpoint =
${formatUnion(openApiGetPaths)};

export type OpenApiPostEndpoint =
${formatUnion(openApiPostPaths)};

export type OpenApiEndpoint = OpenApiGetEndpoint | OpenApiPostEndpoint;

export type ProxyApiGetEndpoint =
${formatUnion(proxyGetPaths)};

export type ProxyApiPostEndpoint =
${formatUnion(proxyPostPaths)};

export type ProxyApiEndpoint = ProxyApiGetEndpoint | ProxyApiPostEndpoint;

export type TypedRequestFn = <T = Record<string, unknown>>(
  endpoint: ProxyApiEndpoint | \`\${ProxyApiEndpoint}?\${string}\`,
  options?: TypedRequestOptions,
) => Promise<TypedApiResult<T>>;

export interface OpenApiOperationMeta {
  readonly path: OpenApiEndpoint;
  readonly domain: string;
  readonly methods: readonly HttpMethod[];
  readonly summary: string;
  readonly proxyAllowed: boolean;
}

export const OPENAPI_OPERATIONS: Record<OpenApiEndpoint, OpenApiOperationMeta> = {
${metaEntries.join('\n')}
} as const;

export interface ProxyGetResponseMap {
${getRespEntries.join('\n')}
}

export interface ProxyPostRequestMap {
${postReqEntries.join('\n')}
}

export interface ProxyPostResponseMap {
${postRespEntries.join('\n')}
}

export function appendQueryString<P extends ProxyApiEndpoint>(
  path: P,
  query?: ApiQueryParams,
): P | \`\${P}?\${string}\` {
  if (!query) return path;
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined && value !== null && value !== '') {
      params.set(key, String(value));
    }
  }
  const qs = params.toString();
  return qs ? \`\${path}?\${qs}\` : path;
}

export function createTypedApiClient(requestFn: TypedRequestFn) {
  return {
${domainBlocks.join('\n')}
  };
}
`;
}

if (import.meta.main) {
  const output = generateWebOpenApiClientSource(root);
  if (process.argv.includes('--check')) {
    const existing = readFileSync(targetPath, 'utf8').replaceAll('\r\n', '\n');
    assert.equal(existing, output, 'Generated web OpenAPI client is stale. Run pnpm web-client:generate.');
    console.log('PASS web OpenAPI client up to date');
  } else {
    writeFileSync(targetPath, output, 'utf8');
    console.log(`Generated ${targetPath}`);
  }
}
