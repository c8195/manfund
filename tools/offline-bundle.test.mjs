import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { verifyBundle, supportsPlatform } from './offline-bundle.mjs';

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
