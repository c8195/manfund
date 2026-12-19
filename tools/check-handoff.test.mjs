import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { inspectHandoff } from './check-handoff.mjs';

test('AT-MF-180 clean session locates ticket, revision, dirty state and next test from handoff alone', () => {
  const md = readFileSync(new URL('../SESSION_HANDOFF.md', import.meta.url), 'utf8');
  const result = inspectHandoff(md);
  assert.equal(result.ok, true, result.missing.join('\n'));
  assert.ok(result.found.activeTicket);
  assert.ok(result.found.lastVerifiedRevision);
  assert.ok(result.found.dirtyChanges);
  assert.ok(result.found.nextAction);
});

test('incomplete handoff fails closed', () => {
  const res = inspectHandoff('Just a note with no ticket or hash');
  assert.equal(res.ok, false);
  assert.ok(res.missing.length >= 3);
});
