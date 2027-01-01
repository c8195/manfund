import test from 'node:test';
import assert from 'node:assert/strict';
import { readBoundedErrorBody } from './error-report-body.ts';

test('H4 web error-report body reader enforces 16 KiB bound', async () => {
  const smallReq = new Request('http://127.0.0.1:3000/api/error-report', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ name: 'RenderError', message: 'boom', route: '/community' }),
  });
  const ok = await readBoundedErrorBody(smallReq);
  assert.equal(ok.ok, true);

  const big = 'x'.repeat(20 * 1024);
  const bigReq = new Request('http://127.0.0.1:3000/api/error-report', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'content-length': String(big.length) },
    body: big,
  });
  const tooLarge = await readBoundedErrorBody(bigReq);
  assert.equal(tooLarge.ok, false);
});
