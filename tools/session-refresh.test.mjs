import test from 'node:test';
import assert from 'node:assert/strict';
import { createRefreshGuard } from '../apps/web/lib/session-refresh.mjs';

test('a later refresh supersedes an earlier response and logout invalidates pending responses', () => {
  const guard = createRefreshGuard();
  const first = guard.begin();
  const second = guard.begin();
  assert.equal(guard.isCurrent(first), false);
  assert.equal(guard.isCurrent(second), true);
  guard.invalidate();
  assert.equal(guard.isCurrent(second), false);
  assert.equal(guard.isCurrent(guard.begin()), true);
});
