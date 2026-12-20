import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

test('fresh directory installs the frozen workspace and builds and starts all apps offline', () => {
  const source = fileURLToPath(new URL('../', import.meta.url));
  const destination = mkdtempSync(join(tmpdir(), 'manfund-reproduce-'));
  const env = {
    ...process.env, COREPACK_ENABLE_NETWORK: '0', COREPACK_ENABLE_AUTO_PIN: '0',
    COREPACK_DEFAULT_TO_LATEST: '0', PNPM_CONFIG_OFFLINE: 'true',
    NEXT_TELEMETRY_DISABLED: '1', CI: 'true',
  };
  // Require the normal package cache, independent of a temporary override.
  delete env.PNPM_CONFIG_CACHE_DIR;
  // Use the same already installed package manager. Empty-cache bootstrapping is separate.
  assert.ok(env.npm_execpath, 'Run through pnpm test:reproduce to identify the package manager');
  function run(args) {
    const result = spawnSync(env.npm_execpath, args, {
      cwd: destination, env, encoding: 'utf8', timeout: 120000,
      shell: false, windowsHide: true,
    });
    if (result.error) throw result.error;
    assert.equal(result.status, 0, result.stdout + '\n' + result.stderr);
    console.log(args.join(' ') + ' PASS');
  }
  try {
    const files = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard', '-z'], { cwd: source }).toString().split('\0').filter(Boolean);
    for (const file of files) {
      if (/(^|\/)\.env(\.|$)/.test(file) && file !== '.env.example') continue;
      const target = join(destination, file);
      mkdirSync(dirname(target), { recursive: true });
      copyFileSync(join(source, file), target);
    }
    const before = readFileSync(join(destination, 'pnpm-lock.yaml'), 'utf8');
    run(['install', '--offline', '--frozen-lockfile', '--ignore-scripts']);
    run(['-r', 'run', 'build']);
    run(['test:scaffold']);
    assert.equal(readFileSync(join(destination, 'pnpm-lock.yaml'), 'utf8'), before);
  } finally {
    rmSync(destination, { recursive: true, force: true, maxRetries: 3 });
  }
});
