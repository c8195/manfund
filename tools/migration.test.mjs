import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

test('bootstrap migration and synthetic seed are separate atomic SQL files', () => {
  const read = path => readFileSync(new URL('../db/' + path, import.meta.url), 'utf8');
  const migration = read('migrations/0001_bootstrap.sql');
  const seed = read('seeds/synthetic.sql');
  for (const sql of [migration, seed]) {
    assert.match(sql.trim(), /^BEGIN;[\s\S]+COMMIT;$/);
  }
  assert.doesNotMatch(migration, /synthetic/i);
  assert.match(seed, /current_database\(\)/);
});
