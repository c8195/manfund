import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';

const root = new URL('../', import.meta.url);
const target = new URL('clients/health.mts', root);
const spec = JSON.parse(readFileSync(new URL('openapi/health.json', root), 'utf8'));

// Only the public, parameterless health GETs with single-value status schemas.
const names = new Set();
const methods = Object.entries(spec.paths).map(([path, item]) => {
  assert.match(path, /^\/api\/v1\/health\/[a-z]+$/);
  assert.deepEqual(Object.keys(item), ['get']);
  const { operationId, security, responses, parameters, requestBody } = item.get;
  assert.match(operationId, /^get[A-Z][a-zA-Z]*$/);
  assert(!names.has(operationId) && !parameters && !requestBody);
  names.add(operationId);
  assert.deepEqual(security, []);
  const cases = Object.entries(responses).map(([code, response]) => {
    assert.match(code, /^[1-5]\d\d$/);
    const schema = response.content['application/json'].schema;
    const values = schema.properties.status.enum;
    assert.equal(values.length, 1);
    assert.equal(typeof values[0], 'string');
    assert.deepEqual(schema.required, ['status']);
    assert.equal(schema.additionalProperties, false);
    assert.deepEqual(response.headers['Cache-Control'].schema.enum, ['no-store']);
    const status = JSON.stringify(values[0]);
    return `      if (code === ${code} && status === ${status}) return { code, status } as const;`;
  });
  assert(cases.length);
  return `    async ${operationId}() {
      const { code, status } = await request(${JSON.stringify(path)});
${cases.join('\n')}
      throw new Error('Health request failed');
    },`;
});
assert(methods.length);

const output = `// Generated from openapi/health.json by pnpm client:generate. Do not edit.
export function createHealthClient(baseUrl: string, transport: typeof fetch = fetch) {
  async function request(path: string) {
    try {
      const response = await transport(new URL(path, baseUrl), {
        method: 'GET', credentials: 'omit', redirect: 'error', cache: 'no-store',
      });
      const media = response.headers.get('content-type')?.split(';')[0].trim().toLowerCase();
      if (media === 'application/json' && response.headers.get('cache-control') === 'no-store') {
        const body: unknown = await response.json();
        if (body && typeof body === 'object' && 'status' in body && Object.keys(body).length === 1) {
          return { code: response.status, status: body.status };
        }
      }
    } catch {
      // Never forward transport or parsing details to the caller.
    }
    throw new Error('Health request failed');
  }

  return {
${methods.join('\n')}
  };
}
`;

if (process.argv.includes('--check')) {
  assert.equal(readFileSync(target, 'utf8').replaceAll('\r\n', '\n'), output,
    'Generated client is stale. Run pnpm client:generate.');
} else {
  mkdirSync(new URL('clients/', root), { recursive: true });
  writeFileSync(target, output);
}
