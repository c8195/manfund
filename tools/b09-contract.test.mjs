import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

test('B07 hardening routes used by the web client are present in the API inventory', () => {
  const api = JSON.parse(readFileSync(new URL('../openapi/engagements.json', import.meta.url)));
  for (const [path, method] of [
    ['/vacancies/detail', 'get'], ['/members', 'get'], ['/docs/version', 'post'],
    ['/docs/versions', 'get'], ['/tasks/list', 'get'], ['/tasks/status', 'post'],
  ]) assert.ok(api.paths[path]?.[method], `${method.toUpperCase()} ${path}`);
});
