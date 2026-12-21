import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { recoverStaleLauncherLock } from './local-lock.mjs';

test('stale launcher lock is archived only after its owner is gone', () => {
  const root = mkdtempSync(join(tmpdir(), 'manfund-lock-'));
  try {
    mkdirSync(join(root, 'data'));
    writeFileSync(join(root, 'launcher.lock'), '999999');
    const archive = recoverStaleLauncherLock(root, { isProcessRunning: () => false });
    assert.ok(archive && existsSync(archive));
    assert.equal(existsSync(join(root, 'launcher.lock')), false);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('active launcher and active PostgreSQL fail closed', () => {
  const root = mkdtempSync(join(tmpdir(), 'manfund-lock-'));
  try {
    mkdirSync(join(root, 'data'));
    writeFileSync(join(root, 'launcher.lock'), '1234');
    assert.throws(() => recoverStaleLauncherLock(root, { isProcessRunning: () => true }), /Stop your saved local app launcher/);
    writeFileSync(join(root, 'data', 'postmaster.pid'), '1234');
    assert.throws(() => recoverStaleLauncherLock(root, { isProcessRunning: () => false }), /Stop your saved local app launcher/);
  } finally { rmSync(root, { recursive: true, force: true }); }
});
