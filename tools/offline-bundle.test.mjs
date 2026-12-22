import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { verifyBundle, supportsPlatform } from './offline-bundle.mjs';
import * as exporter from './offline-bundle.mjs';

test('release source excludes archived research while retaining current application and migration files', () => {
  assert.equal(typeof exporter.selectWorkspaceFiles, 'function');
  const selected = exporter.selectWorkspaceFiles([
    'reference/social-clone/package.json', 'CROSSWALK.csv', 'EARLIER.md', 'Model.mmd', 'SOURCES.csv', 'TEAM.txt',
    'apps/web/app/page.tsx', 'db/migrations/0036_b07_b09_hardening.sql', 'MASTER.md', 'AGENTS.md',
  ]);
  assert.deepEqual(selected, ['apps/web/app/page.tsx', 'db/migrations/0036_b07_b09_hardening.sql', 'MASTER.md', 'AGENTS.md']);
});

test('export enumeration excludes reference trees before Git writes its output buffer', () => {
  assert.equal(typeof exporter.listWorkspaceFiles, 'function');
  let invoked = false;
  const selected = exporter.listWorkspaceFiles('synthetic-root', (command, args, options) => {
    invoked = true;
    assert.equal(command, 'git');
    assert.ok(args.includes(':(exclude)reference/**'));
    assert.equal(options.cwd, 'synthetic-root');
    return Buffer.from('MASTER.md\0db/migrations/0036_b07_b09_hardening.sql\0');
  });
  assert.equal(invoked, true);
  assert.deepEqual(selected, ['MASTER.md', 'db/migrations/0036_b07_b09_hardening.sql']);
});

test('Windows bundle retains matching and portable packages and excludes foreign binaries', () => {
  assert.equal(supportsPlatform('    os: [darwin]\n    cpu: [arm64]', 'win32', 'x64'), false);
  assert.equal(supportsPlatform('    os: [win32]\n    cpu: [x64]', 'win32', 'x64'), true);
  assert.equal(supportsPlatform('', 'win32', 'x64'), true);
  assert.equal(supportsPlatform('    os: [!win32]', 'win32', 'x64'), false);
});

test('missing manifest fails before restore', () => {
  assert.throws(() => verifyBundle('missing-offline-bundle'), /ENOENT/);
});

test('corrupted contents and traversal paths fail closed', t => {
  const directory = mkdtempSync(join(tmpdir(), 'mf-bundle-negative-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  writeFileSync(join(directory, 'payload'), 'corrupted');
  const save = files => writeFileSync(join(directory, 'bundle.json'), JSON.stringify({
    platform: process.platform, arch: process.arch, files,
  }));
  save({ payload: '0'.repeat(64) });
  assert.throws(() => verifyBundle(directory), /hash mismatch/);
  save({ '../outside': '0'.repeat(64) });
  assert.throws(() => verifyBundle(directory), /invalid bundle path/);
});

test('a bundle for another platform is rejected', t => {
  const directory = mkdtempSync(join(tmpdir(), 'mf-bundle-platform-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  writeFileSync(join(directory, 'bundle.json'), JSON.stringify({ platform: 'unsupported' }));
  assert.throws(() => verifyBundle(directory), /bundle platform mismatch/);
});
