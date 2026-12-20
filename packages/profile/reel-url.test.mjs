import test from 'node:test';
import assert from 'node:assert/strict';
import { approvedReelUrl } from './reel-url.mjs';
test('reel references retain only canonical approved provider URLs',()=>{
  assert.equal(approvedReelUrl('https://youtu.be/AAAAAAAAAAA?tracking=secret'),'https://www.youtube.com/watch?v=AAAAAAAAAAA');
  assert.equal(approvedReelUrl('https://vimeo.com/123456'),'https://vimeo.com/123456');
});
test('unsafe, credential-bearing and lookalike reel links are rejected',()=>{
  for(const url of ['http://youtu.be/AAAAAAAAAAA','https://youtube.com.evil.invalid/watch?v=AAAAAAAAAAA','https://user:password@vimeo.com/123','https://127.0.0.1/123','javascript:alert(1)']) assert.throws(()=>approvedReelUrl(url));
});
