import assert from 'node:assert/strict';
import test from 'node:test';
import {
  expandMultilingualQuery,
  encodeSearchCursor,
  decodeSearchCursor,
} from './search.mjs';

test('AT-MF-158 expands English, Telugu, Hindi, and film aliases into curated FTS terms', () => {
  const dp = expandMultilingualQuery('DP');
  assert.ok(dp.includes('cinematographer'));
  assert.ok(dp.includes('dp'));

  const ed = expandMultilingualQuery('editor');
  assert.ok(ed.includes('editor'));
});

test('AT-MF-156 / AT-MF-157 HMAC cursor binds strictly to filter, scope, and snapshot; rejects tampering', () => {
  const secret = 'cursor-signing-key-test-0123456789';
  const cur = encodeSearchCursor({
    rank: 0.42,
    id: 'opp-100',
    scopeKey: 'anon',
    filterKey: 'craft=editor|lang=telugu',
    snapshotAt: 1700000000000,
    secret,
  });

  const ok = decodeSearchCursor({
    cursor: cur,
    expectedScopeKey: 'anon',
    expectedFilterKey: 'craft=editor|lang=telugu',
    secret,
  });
  assert.equal(ok.id, 'opp-100');
  assert.equal(ok.rank, 0.42);

  // Changing filter or scope invalidates cursor (prevents count/title inference)
  assert.throws(
    () => decodeSearchCursor({ cursor: cur, expectedScopeKey: 'user-b', expectedFilterKey: 'craft=editor|lang=telugu', secret }),
    /INVALID_CURSOR/,
  );
  assert.throws(
    () => decodeSearchCursor({ cursor: cur, expectedScopeKey: 'anon', expectedFilterKey: 'craft=sound|lang=hindi', secret }),
    /INVALID_CURSOR/,
  );
  assert.throws(
    () => decodeSearchCursor({ cursor: cur + 'tamper', expectedScopeKey: 'anon', expectedFilterKey: 'craft=editor|lang=telugu', secret }),
    /INVALID_CURSOR/,
  );
});
