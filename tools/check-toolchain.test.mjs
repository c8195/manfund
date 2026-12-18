import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import test from 'node:test';

const root = new URL('../', import.meta.url);
const exact = /^\d+\.\d+\.\d+$/;

function checkPins({ engines, packageManager }, node, manager) {
  assert.match(engines?.node ?? '', exact, 'exact Node version required');
  assert.match(engines?.pnpm ?? '', exact, 'exact pnpm version required');
  assert.equal(packageManager, 'pnpm@' + engines.pnpm, 'inconsistent packageManager');
  assert.equal(node, engines.node, 'Node version mismatch');
  if (manager) assert.equal(manager, 'pnpm/' + engines.pnpm, 'package manager mismatch');
}

test('local tool declarations match the running tools', () => {
  const manifest = JSON.parse(readFileSync(new URL('package.json', root), 'utf8'));
  const manager = process.env.npm_config_user_agent?.split(' ')[0];
  if (process.env.npm_lifecycle_event === 'check:tools') assert.ok(manager, 'missing package manager identity');
  checkPins(manifest, process.versions.node, manager);
  assert.equal(manifest.private, true);
});

test('the only root package lock is a nonempty pnpm lockfile', () => {
  const locks = readdirSync(root).filter(name =>
    /^(pnpm-lock\.yaml|package-lock\.json|npm-shrinkwrap\.json|yarn\.lock|bun\.lockb?)$/.test(name));
  assert.deepEqual(locks, ['pnpm-lock.yaml']);
  assert.match(readFileSync(new URL(locks[0], root), 'utf8'), /^lockfileVersion: \S/m);
});

const sample = { engines: { node: '1.2.3', pnpm: '4.5.6' }, packageManager: 'pnpm@4.5.6' };
test('missing, loose and conflicting pins fail closed', () => {
  assert.throws(() => checkPins({}, '1.2.3'), /exact Node/);
  assert.throws(() => checkPins({ engines: { node: '1.2.3', pnpm: '^4' } }, '1.2.3'), /exact pnpm/);
  assert.throws(() => checkPins({ ...sample, packageManager: 'pnpm@4.5.7' }, '1.2.3'), /inconsistent/);
});

test('a different runtime or package manager cannot pass the tool check', () => {
  assert.throws(() => checkPins(sample, '1.2.4'), /Node version mismatch/);
  assert.throws(() => checkPins(sample, '1.2.3', 'pnpm/4.5.7'), /package manager mismatch/);
  assert.throws(() => checkPins(sample, '1.2.3', 'npm/4.5.6'), /package manager mismatch/);
  checkPins(sample, '1.2.3', 'pnpm/4.5.6');
});
