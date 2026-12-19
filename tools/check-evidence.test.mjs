import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluateEvidenceFreshness } from './check-evidence.mjs';

test('AT-MF-179 code change after passing run marks old evidence stale and blocks authorization', () => {
  const evidence = {
    ticket: 'B02',
    reviewOwner: 'Release owner',
    revision: 'abc1234',
    fallback: 'Revert commit abc1234',
    checks: [{ name: 'test', result: 'PASS' }],
  };
  assert.deepEqual(evaluateEvidenceFreshness(evidence, { revision: 'abc1234', dirtyCodePaths: [] }), {
    fresh: true, stale: false, reasons: [],
  });

  const moved = evaluateEvidenceFreshness(evidence, { revision: 'def5678', dirtyCodePaths: [] });
  assert.equal(moved.fresh, false);
  assert.equal(moved.stale, true);
  assert.match(moved.reasons.join('\n'), /STALE.*abc1234.*def5678/);

  const dirty = evaluateEvidenceFreshness(evidence, { revision: 'abc1234', dirtyCodePaths: ['apps/api/src/main.ts'] });
  assert.equal(dirty.fresh, false);
  assert.equal(dirty.stale, true);
  assert.match(dirty.reasons.join('\n'), /apps\/api\/src\/main\.ts/);

  const missingOwner = evaluateEvidenceFreshness({ ...evidence, reviewOwner: '' }, { revision: 'abc1234', dirtyCodePaths: [] });
  assert.equal(missingOwner.fresh, false);
});
