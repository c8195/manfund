import assert from 'node:assert/strict';
import test from 'node:test';
import { readBoundedProxyBody, resolveProxyMaxBodyBytes } from './proxy-body.ts';

test('resolveProxyMaxBodyBytes returns route-appropriate caps', () => {
  assert.equal(resolveProxyMaxBodyBytes('media/uploads/chunk', 'application/octet-stream'), 4_718_592);
  assert.equal(resolveProxyMaxBodyBytes('media/uploads/chunk', 'application/json; charset=utf-8'), 6_291_456);
  assert.equal(resolveProxyMaxBodyBytes('moderation/domain-blocks/import.csv', 'text/csv'), 1_048_576);
  assert.equal(resolveProxyMaxBodyBytes('community/feed/posts/create', 'application/json'), 262_144);
});

test('readBoundedProxyBody enforces content-length and streaming chunk caps with 413', async () => {
  // 1. Valid text body within cap
  const okTextReq = new Request('http://127.0.0.1/api/proxy/community/feed/posts/create', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ body: 'Hello crew' }),
  });
  const okTextRes = await readBoundedProxyBody(okTextReq, 1024, 'text');
  assert.equal(okTextRes.ok, true);
  if (okTextRes.ok) {
    assert.equal(JSON.parse(String(okTextRes.body)).body, 'Hello crew');
  }

  // 2. Valid binary body within cap
  const bytes = new Uint8Array([1, 2, 3, 4]);
  const okBinReq = new Request('http://127.0.0.1/api/proxy/media/uploads/chunk', {
    method: 'POST',
    headers: { 'content-type': 'application/octet-stream' },
    body: bytes,
  });
  const okBinRes = await readBoundedProxyBody(okBinReq, 1024, 'bytes');
  assert.equal(okBinRes.ok, true);
  if (okBinRes.ok) {
    assert.deepEqual(okBinRes.body, bytes);
  }

  // 3. Content-Length overflow -> fast 413 PAYLOAD_TOO_LARGE
  let cancelled = false;
  const fakeHeaderOverflowReq = {
    headers: new Headers({ 'content-length': '2048' }),
    body: {
      async cancel() {
        cancelled = true;
      },
    },
  };
  const hdrRes = await readBoundedProxyBody(fakeHeaderOverflowReq, 1024, 'text');
  assert.deepEqual(hdrRes, { ok: false, status: 413, error: 'PAYLOAD_TOO_LARGE' });
  assert.equal(cancelled, true);

  // 4. Streaming overflow without Content-Length -> cancels reader and returns 413 PAYLOAD_TOO_LARGE
  let streamCancelled = false;
  let chunkCount = 0;
  const stream = new ReadableStream({
    pull(controller) {
      chunkCount += 1;
      controller.enqueue(new Uint8Array(600));
      if (chunkCount >= 10) controller.close();
    },
    cancel() {
      streamCancelled = true;
    },
  });
  const streamReq = new Request('http://127.0.0.1/api/proxy/articles/upsert', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: stream,
    duplex: 'half',
  });
  const streamRes = await readBoundedProxyBody(streamReq, 1024, 'text');
  assert.deepEqual(streamRes, { ok: false, status: 413, error: 'PAYLOAD_TOO_LARGE' });
  assert.equal(streamCancelled, true);
  assert.ok(chunkCount <= 3, `Expected streaming read to abort early, got ${chunkCount} chunks`);
});
