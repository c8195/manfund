import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

test('environment example never supplies bootstrap administrator credentials', () => {
  const example = readFileSync(new URL('../.env.example', import.meta.url), 'utf8');
  for (const key of ['KC_BOOTSTRAP_ADMIN_USERNAME', 'KC_BOOTSTRAP_ADMIN_PASSWORD']) {
    assert.match(example, new RegExp(`^${key}=$`, 'm'));
  }
  const compose = readFileSync(new URL('../docker-compose.local-services.yml', import.meta.url), 'utf8');
  assert.doesNotMatch(compose, /KC_BOOTSTRAP_ADMIN_PASSWORD:\s*[^\n]*:\-/);
  assert.match(compose, /KC_BOOTSTRAP_ADMIN_PASSWORD:\s*[^\n]*:\?/);
});
