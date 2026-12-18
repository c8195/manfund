import assert from 'node:assert/strict';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { start } from './health.mjs';

const live = '/api/v1/health/live';
const ready = '/api/v1/health/ready';
const contract = () => JSON.parse(readFileSync(new URL('../openapi/health.json', import.meta.url), 'utf8'));

test('OpenAPI describes exactly the two public GET operations', () => {
  const { openapi, info, paths } = contract();
  assert.equal(openapi, '3.0.3');
  assert.ok(info.title && info.version);
  assert.deepEqual(Object.keys(paths).sort(), [live, ready]);
  for (const [path, id, codes] of [[live, 'getLiveness', ['200']], [ready, 'getReadiness', ['200', '503']]]) {
    assert.deepEqual(Object.keys(paths[path]), ['get']);
    const op = paths[path].get;
    assert.equal(op.operationId, id);
    assert.deepEqual(op.security, []);
    assert.deepEqual(Object.keys(op.responses).sort(), codes);
  }
});

for (const [path, code, status] of [[live, 200, 'live'], [ready, 200, 'ready'], [ready, 503, 'unavailable']]) {
  test(path + ' returns the documented ' + code + ' response', async t => {
    const response = contract().paths[path].get.responses[code];
    assert.ok(response.description);
    assert.deepEqual(Object.keys(response.content), ['application/json']);
    const schema = response.content['application/json'].schema;
    assert.deepEqual(schema, {
      type: 'object', required: ['status'], additionalProperties: false,
      properties: { status: { type: 'string', enum: [status] } },
    });
    const cache = response.headers['Cache-Control'];
    assert.equal(cache.required, true);
    assert.deepEqual(cache.schema, { type: 'string', enum: ['no-store'] });

    const server = start(() => {
      if (code === 503) throw new Error('synthetic private detail');
      return true;
    });
    t.after(() => new Promise(resolve => server.close(resolve)));
    await once(server, 'listening');
    const actual = await fetch('http://127.0.0.1:' + server.address().port + path);
    assert.equal(actual.status, code);
    assert.equal(actual.headers.get('content-type').split(';')[0], 'application/json');
    assert.equal(actual.headers.get('cache-control'), cache.schema.enum[0]);
    assert.deepEqual(await actual.json(), { status: schema.properties.status.enum[0] });
  });
}
