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

const read = path => readFileSync(new URL(path, root), 'utf8');
const inventory = () => JSON.parse(read('tools/toolchain.json'));
const evidence = () => read('docs/evidence/B01-toolchain.txt');

test('the offline inventory matches recorded observations and project pins', () => {
  const snapshot = inventory();
  checkInventory(snapshot, evidence());
  const { engines } = JSON.parse(read('package.json'));
  assert.equal(snapshot.versions.node, engines.node);
  assert.equal(snapshot.versions.pnpm, engines.pnpm);
});

test('a local version observation cannot authorize upstream support or runtime use', () => {
  for (const key of ['support', 'runtime']) {
    assert.throws(() => checkInventory({ ...inventory(), [key]: 'PASS' }, evidence()), /requires independent evidence/);
  }
});

test('missing tools, unsupported versions and empty evidence fail closed', () => {
  const snapshot = inventory();
  assert.throws(() => checkInventory(snapshot, ''), /missing observation/);
  delete snapshot.versions.git;
  assert.throws(() => checkInventory(snapshot, evidence()), /missing version for git/);
  snapshot.versions.git = '0.0.0';
  assert.throws(() => checkInventory(snapshot, evidence()), /missing observation for git/);
});

// This snapshot records local observations only. It has no approval authority.
function checkInventory({ observedUtc, versions, support, runtime }, text) {
  for (const status of [support, runtime]) {
    assert.equal(status, 'BLOCKED', 'approval requires independent evidence');
  }
  const lines = new Set(text.split(/\r?\n/));
  assert.ok(lines.has('observedUtc=' + observedUtc), 'missing observation timestamp');
  const tools = ['git', 'node', 'corepack', 'pnpm', 'dockerDesktop', 'dockerCli',
    'compose', 'psql', 'postgres', 'python'];
  for (const tool of tools) {
    assert.ok(versions[tool]?.trim(), 'missing version for ' + tool);
    assert.ok(lines.has(tool + '=' + versions[tool]), 'missing observation for ' + tool);
  }
}

test('B01.2 requires both an LTS designation and the exact project pin', async () => {
  const { checkLts } = await import('./check-lts.mjs');
  assert.throws(() => checkLts('1.2.3', '1.2.3', undefined), /LTS required/);
  assert.throws(() => checkLts('1.2.3', '1.2.4', 'Example'), /pin mismatch/);
  assert.doesNotThrow(() => checkLts('1.2.3', '1.2.3', 'Example'));
});
