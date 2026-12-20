import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, existsSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { verifyBundle } from './offline-bundle.mjs';

test('bundled runtimes restore from empty package stores and build offline', t => {
  assert.ok(process.env.MANFUND_OFFLINE_BUNDLE, 'Set MANFUND_OFFLINE_BUNDLE to the exported directory');
  const bundle = resolve(process.env.MANFUND_OFFLINE_BUNDLE);
  const manifest = verifyBundle(bundle);
  const root = mkdtempSync(join(tmpdir(), 'manfund-bundle-test-'));
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 3 }));
  const target = join(root, 'workspace');
  assert.equal(existsSync(target), false);
  const result = spawnSync(join(bundle, 'runtime/node.exe'),
    [join(bundle, 'restore.mjs'), 'restore', target], {
      env: { ...process.env, COREPACK_HOME: join(root, 'empty-corepack'),
        PNPM_HOME: join(root, 'empty-pnpm'), PNPM_CONFIG_STORE_DIR: join(root, 'empty-store'),
        PNPM_CONFIG_CACHE_DIR: join(root, 'empty-cache'), npm_config_cache: join(root, 'empty-npm') },
      encoding: 'utf8', timeout: 900000,
    });
  if (result.error) throw result.error;
  if (process.env.MANFUND_BUNDLE_LOG) writeFileSync(process.env.MANFUND_BUNDLE_LOG,result.stdout+'\n'+result.stderr);
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.match(result.stdout, /Offline restore, builds and smoke tests PASS/);
  assert.ok(existsSync(join(target, '.offline/store')));
  assert.ok(existsSync(join(target, '.offline/cache')));
  assert.equal(readFileSync(join(target, 'pnpm-lock.yaml'), 'utf8'),
    readFileSync(join(bundle, 'workspace/pnpm-lock.yaml'), 'utf8'));
  const locked = [...readFileSync(join(bundle, 'workspace/pnpm-lock.yaml'), 'utf8')
    .matchAll(/^  '?([^\n]+?)'?:\r?\n    resolution: \{integrity: (\S+)\}/gm)];
  assert.equal(manifest.packages.length + (manifest.excluded?.length ?? 0), locked.length);
});
