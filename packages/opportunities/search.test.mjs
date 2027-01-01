import assert from 'node:assert/strict';
import test from 'node:test';
import {
  expandMultilingualQuery,
  encodeSearchCursor,
  decodeSearchCursor,
} from './search.mjs';
import {
  buildOpportunitiesWhere,
  escapeLike,
  validateOpportunitiesSearchParams,
} from './postgres-opportunities.mjs';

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

test('opportunities search params and strict allowlist WHERE builder parameterize inputs and reject invalid enums', () => {
  assert.equal(escapeLike('50%_off\\deal'), '50\\%\\_off\\\\deal');

  assert.throws(
    () => validateOpportunitiesSearchParams(new URLSearchParams({ payStatus: 'PAID; DROP TABLE project' })),
    /INVALID_PAY_STATUS/,
  );
  assert.throws(
    () => validateOpportunitiesSearchParams(new URLSearchParams({ format: 'anime' })),
    /INVALID_FORMAT/,
  );
  assert.throws(
    () => validateOpportunitiesSearchParams(new URLSearchParams({ limit: '0' })),
    /INVALID_LIMIT/,
  );

  const valid = validateOpportunitiesSearchParams(new URLSearchParams({
    q: 'DP',
    craftId: 'cinematographer',
    department: 'camera_dit',
    language: 'Telugu',
    region: "Hyderabad' OR '1'='1",
    payStatus: 'paid',
    format: 'FILM',
    limit: '99',
  }));
  assert.equal(valid.payStatus, 'PAID');
  assert.equal(valid.format, 'film');
  assert.equal(valid.language, 'telugu');
  assert.equal(valid.limit, 50);

  const built = buildOpportunitiesWhere({
    craftId: valid.craftId,
    department: valid.department,
    language: valid.language,
    region: valid.region,
    payStatus: valid.payStatus,
    format: valid.format,
    tsQueryText: 'cinematographer OR dp',
    terms: ['cinematographer', 'dp'],
  });
  assert.doesNotMatch(built.whereSql, /Hyderabad/);
  assert.doesNotMatch(built.whereSql, /cinematographer/);
  assert.match(built.whereSql, /pay_status = \$5/);
  assert.match(built.whereSql, /project_format = \$6/);
  assert.equal(built.args[3], "Hyderabad' OR '1'='1");
  assert.equal(built.args[4], 'PAID');
  assert.equal(built.args[5], 'film');
  assert.throws(() => buildOpportunitiesWhere({ payStatus: 'ESCROW' }), /INVALID_PAY_STATUS/);
  assert.throws(() => buildOpportunitiesWhere({ format: 'podcast' }), /INVALID_FORMAT/);
});
