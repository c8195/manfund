import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  buildOfflineReproEnv,
  copyCleanCheckout,
  runCleanCheckoutRepro,
  verifyCleanCheckoutManifest,
} from './clean-checkout-repro.mjs';

const REPO_ROOT = resolve(fileURLToPath(new URL('../', import.meta.url)));

test('buildOfflineReproEnv strips ambient npm/pnpm/corepack overrides and forces offline flags', () => {
  const env = buildOfflineReproEnv(
    {
      PATH: 'C:\\ProgramData\\nvm\\v26.15.1',
      npm_config_registry: 'https://registry.npmjs.org/',
      NPM_CONFIG_USERCONFIG: 'C:\\Users\\Admin\\.npmrc',
      pnpm_config_store_dir: 'C:\\ambient\\store',
      COREPACK_ENABLE_NETWORK: '1',
      COREPACK_ENABLE_AUTO_PIN: '1',
      COREPACK_DEFAULT_TO_LATEST: '1',
      PNPM_CONFIG_OFFLINE: 'false',
      SAFE_KEEP: 'ok',
    },
    'C:\\tmp\\iso-repro',
  );

  assert.equal(env.SAFE_KEEP, 'ok');
  assert.equal(env.npm_config_registry, undefined);
  assert.equal(env.NPM_CONFIG_USERCONFIG, undefined);
  assert.equal(env.pnpm_config_store_dir, undefined);
  assert.equal(env.COREPACK_ENABLE_NETWORK, '0');
  assert.equal(env.COREPACK_ENABLE_AUTO_PIN, '0');
  assert.equal(env.COREPACK_DEFAULT_TO_LATEST, '0');
  assert.equal(env.PNPM_CONFIG_OFFLINE, 'true');
  assert.equal(env.NEXT_TELEMETRY_DISABLED, '1');
  assert.equal(env.CI, 'true');
  assert.match(env.PNPM_CONFIG_STORE_DIR, /iso-repro/);
  assert.match(env.npm_config_userconfig, /empty\.npmrc$/);
});

test('copyCleanCheckout excludes .env secrets and reference trees while keeping .env.example and lockfile hash', (t) => {
  const tempBase = mkdtempSync(join(tmpdir(), 'mf-clean-copy-test-'));
  t.after(() => rmSync(tempBase, { recursive: true, force: true }));

  const srcDir = join(tempBase, 'src');
  const dstDir = join(tempBase, 'dst');
  mkdirSync(join(srcDir, 'reference/social-clone'), { recursive: true });
  mkdirSync(join(srcDir, 'apps/web'), { recursive: true });

  const lockContent = "lockfileVersion: '9.0'\npackages:\n  'zod@4.6.7':\n    resolution: {integrity: sha512-abc}\n";
  writeFileSync(join(srcDir, 'pnpm-lock.yaml'), lockContent);
  writeFileSync(join(srcDir, '.env.example'), 'MANFUND_ENV=local-synthetic\n');
  writeFileSync(join(srcDir, '.env'), 'SECRET_KEY=must-not-copy\n');
  writeFileSync(join(srcDir, '.env.local'), 'SECRET_LOCAL=must-not-copy\n');
  writeFileSync(join(srcDir, 'apps/web/page.tsx'), 'export default function Page() { return null; }\n');
  writeFileSync(join(srcDir, 'reference/social-clone/index.ts'), 'export const archived = true;\n');

  const result = copyCleanCheckout({
    sourceDir: srcDir,
    destDir: dstDir,
    files: [
      'pnpm-lock.yaml',
      '.env.example',
      '.env',
      '.env.local',
      'apps/web/page.tsx',
      'reference/social-clone/index.ts',
    ],
  });

  assert.equal(result.copiedCount, 3);
  assert.equal(existsSync(join(dstDir, '.env.example')), true);
  assert.equal(existsSync(join(dstDir, 'apps/web/page.tsx')), true);
  assert.equal(existsSync(join(dstDir, '.env')), false);
  assert.equal(existsSync(join(dstDir, '.env.local')), false);
  assert.equal(existsSync(join(dstDir, 'reference/social-clone/index.ts')), false);

  const expectedLockSha = createHash('sha256').update(lockContent).digest('hex');
  assert.equal(result.lockfileSha256, expectedLockSha);
  assert.equal(readFileSync(join(dstDir, 'pnpm-lock.yaml'), 'utf8'), lockContent);
});

test('verifyCleanCheckoutManifest rejects secret .env files and reference paths in enumerated list', (t) => {
  const tempBase = mkdtempSync(join(tmpdir(), 'mf-clean-manifest-neg-'));
  t.after(() => rmSync(tempBase, { recursive: true, force: true }));
  writeFileSync(join(tempBase, 'pnpm-lock.yaml'), "lockfileVersion: '9.0'\n");
  writeFileSync(join(tempBase, '.env'), 'SECRET=1\n');

  assert.throws(
    () =>
      verifyCleanCheckoutManifest(tempBase, {
        runGit: () => Buffer.from('pnpm-lock.yaml\0.env\0'),
      }),
    /SECRET_ENV_FILE_FORBIDDEN/,
  );

  assert.throws(
    () =>
      verifyCleanCheckoutManifest(tempBase, {
        runGit: () => Buffer.from('pnpm-lock.yaml\0node_modules/pkg/index.js\0'),
      }),
    /FORBIDDEN_CHECKOUT_TREE/,
  );
});

test('case-insensitive forbidden tree paths (Reference/b.txt, NODE_MODULES/foo.js, .NEXT/cache) are excluded in copyCleanCheckout and rejected in verifyCleanCheckoutManifest', (t) => {
  const tempBase = mkdtempSync(join(tmpdir(), 'mf-clean-case-forbidden-'));
  t.after(() => rmSync(tempBase, { recursive: true, force: true }));

  const srcDir = join(tempBase, 'src');
  const dstDir = join(tempBase, 'dst');
  mkdirSync(join(srcDir, 'Reference'), { recursive: true });
  mkdirSync(join(srcDir, 'NODE_MODULES'), { recursive: true });
  mkdirSync(join(srcDir, '.NEXT'), { recursive: true });
  mkdirSync(join(srcDir, 'apps/web'), { recursive: true });

  const lockContent = "lockfileVersion: '9.0'\n";
  writeFileSync(join(srcDir, 'pnpm-lock.yaml'), lockContent);
  writeFileSync(join(srcDir, 'apps/web/index.js'), 'export const ok = true;\n');
  writeFileSync(join(srcDir, 'Reference/b.txt'), 'archived\n');
  writeFileSync(join(srcDir, 'NODE_MODULES/foo.js'), 'module.exports = {};\n');
  writeFileSync(join(srcDir, '.NEXT/cache'), 'build-cache\n');

  const copyResult = copyCleanCheckout({
    sourceDir: srcDir,
    destDir: dstDir,
    files: [
      'pnpm-lock.yaml',
      'apps/web/index.js',
      'Reference/b.txt',
      'NODE_MODULES/foo.js',
      '.NEXT/cache',
    ],
  });

  assert.equal(copyResult.copiedCount, 2);
  assert.deepEqual(copyResult.copiedFiles, ['pnpm-lock.yaml', 'apps/web/index.js']);
  assert.deepEqual(copyResult.skippedFiles, [
    'Reference/b.txt',
    'NODE_MODULES/foo.js',
    '.NEXT/cache',
  ]);
  assert.equal(existsSync(join(dstDir, 'Reference/b.txt')), false);
  assert.equal(existsSync(join(dstDir, 'NODE_MODULES/foo.js')), false);
  assert.equal(existsSync(join(dstDir, '.NEXT/cache')), false);

  for (const forbidden of ['Reference/b.txt', 'NODE_MODULES/foo.js', '.NEXT/cache']) {
    assert.throws(
      () =>
        verifyCleanCheckoutManifest(srcDir, {
          runGit: () => Buffer.from(`pnpm-lock.yaml\0${forbidden}\0`),
        }),
      /FORBIDDEN_CHECKOUT_TREE/,
      `Expected verifyCleanCheckoutManifest to reject ${forbidden}`,
    );
  }
});

test('verifyCleanCheckoutManifest and runCleanCheckoutRepro dry-run validate repository with 312 SBOM components', async () => {
  const manifest = verifyCleanCheckoutManifest(REPO_ROOT);
  assert.equal(manifest.ok, true);
  assert.equal(manifest.sbom.componentCount, 312);
  assert.equal(manifest.files.some((f) => f.startsWith('reference/')), false);
  assert.equal(manifest.files.some((f) => f === '.env' || f === '.env.local'), false);
  assert.match(manifest.sourceFingerprintSha256, /^[0-9a-f]{64}$/);
  assert.match(manifest.lockfileSha256, /^[0-9a-f]{64}$/);

  const dry = await runCleanCheckoutRepro({ sourceDir: REPO_ROOT, dryRun: true });
  assert.equal(dry.ok, true);
  assert.equal(dry.mode, 'dry-run');
  assert.equal(dry.sbom.componentCount, 312);
  assert.equal(dry.envPolicy.COREPACK_ENABLE_NETWORK, '0');
  assert.equal(dry.envPolicy.PNPM_CONFIG_OFFLINE, 'true');
  assert.deepEqual(dry.executedSteps, []);
  assert.deepEqual(
    dry.commandPlan.map((c) => c.step),
    ['install', 'build', 'lint', 'typecheck', 'test'],
  );
  assert.deepEqual(dry.commandPlan[0].args, ['install', '--offline', '--frozen-lockfile', '--ignore-scripts']);
});
