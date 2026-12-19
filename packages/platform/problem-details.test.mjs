import test from 'node:test';
import assert from 'node:assert/strict';
import { inaccessibleResourceProblem, validationProblem } from './problem-details.mjs';

test('AT-MF-160 malformed field returns field-level problem; inaccessible project hides existence and stack traces', () => {
  const bad = validationProblem([{ field: 'startDate', reason: 'INVALID_DATE' }], 'tr_123');
  assert.equal(bad.status, 400);
  assert.equal(bad.headers['Content-Type'], 'application/problem+json; charset=utf-8');
  assert.equal(bad.headers['Cache-Control'], 'no-store');
  assert.equal(bad.body.code, 'VALIDATION_FAILED');
  assert.equal(bad.body.traceId, 'tr_123');
  assert.deepEqual(bad.body.errors, [{ field: 'startDate', reason: 'INVALID_DATE' }]);
  assert.equal('stack' in bad.body, false);

  const missing = inaccessibleResourceProblem('tr_a');
  const forbidden = inaccessibleResourceProblem('tr_b');
  assert.equal(missing.status, 404);
  assert.equal(forbidden.status, 404);
  assert.equal(missing.body.code, forbidden.body.code);
  assert.equal(missing.body.title, forbidden.body.title);
  assert.doesNotMatch(JSON.stringify(forbidden.body), /project|forbidden|secret|stack|SELECT/i);
});
