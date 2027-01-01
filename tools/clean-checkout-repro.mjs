import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { listWorkspaceFiles, selectWorkspaceFiles } from './offline-bundle.mjs';
import { buildSbom } from './security-scan.mjs';

const DEFAULT_REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../');

const STEP_ARGS = {
  install: ['install', '--offline', '--frozen-lockfile', '--ignore-scripts'],
  build: ['-r', 'run', 'build'],
  lint: ['lint'],
  typecheck: ['typecheck'],
  test: ['test'],
};

const ENV_FILE_RE = /(^|\/)\.env(?:$|\.)/i;
const ENV_EXAMPLE_RE = /(^|\/)\.env\.example$/i;
const FORBIDDEN_TREE_RE = /(^|\/)(?:reference|node_modules|\.next)(?:\/|$)/i;

function sha256Buffer(buf) {
  return createHash('sha256').update(buf).digest('hex');
}

function sha256File(filePath) {
  return sha256Buffer(readFileSync(filePath));
}

function assertSafeRelativePath(relPath) {
  const normalized = String(relPath || '').replaceAll('\\', '/');
  assert.ok(
    normalized.length > 0 &&
      !isAbsolute(normalized) &&
      !normalized.startsWith('/') &&
      !/^[A-Za-z]:/.test(normalized) &&
      !normalized.split('/').some((seg) => !seg || seg === '.' || seg === '..'),
    `UNSAFE_RELATIVE_PATH: ${relPath}`,
  );
  return normalized;
}

export function buildOfflineReproEnv(baseEnv = process.env, isolatedDir = '') {
  const env = {};
  for (const [key, value] of Object.entries(baseEnv || {})) {
    if (value === undefined) continue;
    if (/^(npm_config_|pnpm_|corepack_)/i.test(key)) continue;
    env[key] = value;
  }
  Object.assign(env, {
    COREPACK_ENABLE_NETWORK: '0',
    COREPACK_ENABLE_AUTO_PIN: '0',
    COREPACK_DEFAULT_TO_LATEST: '0',
    PNPM_CONFIG_OFFLINE: 'true',
    NEXT_TELEMETRY_DISABLED: '1',
    CI: 'true',
  });
  if (isolatedDir) {
    const absIso = resolve(isolatedDir);
    Object.assign(env, {
      PNPM_CONFIG_STORE_DIR: join(absIso, 'store'),
      PNPM_CONFIG_STATE_DIR: join(absIso, 'state'),
      PNPM_HOME: join(absIso, 'pnpm'),
      COREPACK_HOME: join(absIso, 'corepack'),
      npm_config_userconfig: join(absIso, 'empty.npmrc'),
    });
  }
  return env;
}

export function verifyCleanCheckoutManifest(rootDir = DEFAULT_REPO_ROOT, { runGit } = {}) {
  const absRoot = resolve(rootDir);
  const rawFiles = listWorkspaceFiles(absRoot, runGit);
  const selected = selectWorkspaceFiles(rawFiles).map(assertSafeRelativePath);
  const sortedFiles = [...new Set(selected)].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));

  for (const rel of sortedFiles) {
    if (FORBIDDEN_TREE_RE.test(rel)) {
      throw new Error(`FORBIDDEN_CHECKOUT_TREE: ${rel}`);
    }
    if (ENV_FILE_RE.test(rel) && !ENV_EXAMPLE_RE.test(rel)) {
      throw new Error(`SECRET_ENV_FILE_FORBIDDEN: ${rel}`);
    }
  }

  const lockfilePath = join(absRoot, 'pnpm-lock.yaml');
  if (!existsSync(lockfilePath)) {
    throw new Error(`MISSING_LOCKFILE: ${lockfilePath}`);
  }
  const lockText = readFileSync(lockfilePath, 'utf8');
  const lockfileSha256 = sha256Buffer(Buffer.from(lockText, 'utf8'));
  const sbom = buildSbom(lockText);

  const hashEntries = sortedFiles.map((rel) => [rel, sha256File(join(absRoot, rel))]);
  const sourceFingerprintSha256 = sha256Buffer(Buffer.from(JSON.stringify(hashEntries), 'utf8'));

  return {
    ok: true,
    rootDir: absRoot,
    fileCount: sortedFiles.length,
    files: sortedFiles,
    sourceFingerprintSha256,
    lockfileSha256,
    sbom: {
      format: sbom.format,
      componentCount: sbom.componentCount,
      digest: sbom.digest,
    },
  };
}

export function copyCleanCheckout({ sourceDir = DEFAULT_REPO_ROOT, destDir, files } = {}) {
  assert.ok(destDir, 'DEST_DIR_REQUIRED');
  const absSrc = resolve(sourceDir);
  const absDest = resolve(destDir);
  const sourceFiles = (files ?? listWorkspaceFiles(absSrc)).map(assertSafeRelativePath);

  const copiedFiles = [];
  const skippedFiles = [];

  for (const rel of sourceFiles) {
    if (FORBIDDEN_TREE_RE.test(rel)) {
      skippedFiles.push(rel);
      continue;
    }
    if (ENV_FILE_RE.test(rel) && !ENV_EXAMPLE_RE.test(rel)) {
      skippedFiles.push(rel);
      continue;
    }
    const srcPath = join(absSrc, rel);
    const dstPath = join(absDest, rel);
    mkdirSync(dirname(dstPath), { recursive: true });
    copyFileSync(srcPath, dstPath);
    copiedFiles.push(rel);
  }

  const srcLock = join(absSrc, 'pnpm-lock.yaml');
  const dstLock = join(absDest, 'pnpm-lock.yaml');
  assert.ok(existsSync(srcLock), 'SOURCE_LOCKFILE_MISSING');
  assert.ok(existsSync(dstLock), 'DEST_LOCKFILE_MISSING');
  const srcLockSha256 = sha256File(srcLock);
  const dstLockSha256 = sha256File(dstLock);
  assert.equal(dstLockSha256, srcLockSha256, 'LOCKFILE_COPY_MISMATCH');

  return {
    sourceDir: absSrc,
    destDir: absDest,
    copiedCount: copiedFiles.length,
    copiedFiles,
    skippedFiles,
    lockfileSha256: dstLockSha256,
  };
}

function resolvePnpmExecutable(env) {
  if (env.npm_execpath && existsSync(env.npm_execpath)) {
    return { command: process.execPath, prefixArgs: [env.npm_execpath] };
  }
  const bundled = process.env.LOCALAPPDATA
    ? join(process.env.LOCALAPPDATA, 'node/corepack/v1/pnpm/12.30.1/pnpm-native.exe')
    : '';
  if (bundled && existsSync(bundled)) {
    return { command: bundled, prefixArgs: [] };
  }
  return { command: process.platform === 'win32' ? 'pnpm.cmd' : 'pnpm', prefixArgs: [] };
}

export async function runCleanCheckoutRepro({
  sourceDir = DEFAULT_REPO_ROOT,
  dryRun = true,
  execute = false,
  steps = ['install', 'build', 'lint', 'typecheck', 'test'],
} = {}) {
  const absSrc = resolve(sourceDir);
  const manifest = verifyCleanCheckoutManifest(absSrc);
  const commandPlan = steps.map((step) => {
    const args = STEP_ARGS[step];
    if (!args) {
      throw new Error(`UNKNOWN_REPRO_STEP: ${step}`);
    }
    return { step, command: 'pnpm', args: [...args] };
  });

  const envPreview = buildOfflineReproEnv(process.env);
  const envPolicy = {
    COREPACK_ENABLE_NETWORK: envPreview.COREPACK_ENABLE_NETWORK,
    COREPACK_ENABLE_AUTO_PIN: envPreview.COREPACK_ENABLE_AUTO_PIN,
    COREPACK_DEFAULT_TO_LATEST: envPreview.COREPACK_DEFAULT_TO_LATEST,
    PNPM_CONFIG_OFFLINE: envPreview.PNPM_CONFIG_OFFLINE,
    NEXT_TELEMETRY_DISABLED: envPreview.NEXT_TELEMETRY_DISABLED,
    CI: envPreview.CI,
  };

  if (dryRun || !execute) {
    return {
      ok: true,
      mode: 'dry-run',
      sourceDir: absSrc,
      fileCount: manifest.fileCount,
      sourceFingerprintSha256: manifest.sourceFingerprintSha256,
      lockfileSha256: manifest.lockfileSha256,
      sbom: manifest.sbom,
      envPolicy,
      commandPlan,
      executedSteps: [],
    };
  }

  const tempRoot = mkdtempSync(join(tmpdir(), 'manfund-clean-repro-'));
  const checkoutDir = join(tempRoot, 'checkout');
  const isolatedDir = join(tempRoot, 'offline-env');
  mkdirSync(checkoutDir, { recursive: true });
  mkdirSync(isolatedDir, { recursive: true });

  try {
    const copyResult = copyCleanCheckout({
      sourceDir: absSrc,
      destDir: checkoutDir,
      files: manifest.files,
    });
    const execEnv = buildOfflineReproEnv(process.env, isolatedDir);
    if (execEnv.npm_config_userconfig) {
      writeFileSync(execEnv.npm_config_userconfig, '');
    }
    const pnpmExec = resolvePnpmExecutable(process.env);
    const executedSteps = [];

    for (const item of commandPlan) {
      const started = Date.now();
      const res = spawnSync(pnpmExec.command, [...pnpmExec.prefixArgs, ...item.args], {
        cwd: checkoutDir,
        env: execEnv,
        encoding: 'utf8',
        timeout: 180000,
        shell: false,
        windowsHide: true,
      });
      if (res.error) throw res.error;
      if (res.status !== 0) {
        throw new Error(`REPRO_STEP_FAILED(${item.step}): ${res.stderr || res.stdout}`);
      }
      executedSteps.push({
        step: item.step,
        status: 'PASS',
        durationMs: Date.now() - started,
      });
    }

    const lockAfter = sha256File(join(checkoutDir, 'pnpm-lock.yaml'));
    assert.equal(lockAfter, copyResult.lockfileSha256, 'LOCKFILE_MUTATED_DURING_REPRO');

    return {
      ok: true,
      mode: 'execute',
      sourceDir: absSrc,
      copiedCount: copyResult.copiedCount,
      sourceFingerprintSha256: manifest.sourceFingerprintSha256,
      lockfileSha256: lockAfter,
      sbom: manifest.sbom,
      envPolicy,
      commandPlan,
      executedSteps,
    };
  } finally {
    rmSync(tempRoot, { recursive: true, force: true, maxRetries: 3 });
  }
}

function parseCliArgs(argv) {
  let dryRun = true;
  let execute = false;
  let json = false;
  let sourceDir = DEFAULT_REPO_ROOT;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--dry-run') {
      dryRun = true;
      execute = false;
    } else if (arg === '--execute') {
      execute = true;
      dryRun = false;
    } else if (arg === '--json') {
      json = true;
    } else if (arg === '--source' && argv[i + 1]) {
      sourceDir = resolve(argv[i + 1]);
      i += 1;
    }
  }
  return { dryRun, execute, json, sourceDir };
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  const opts = parseCliArgs(process.argv.slice(2));
  try {
    const result = await runCleanCheckoutRepro({
      sourceDir: opts.sourceDir,
      dryRun: opts.dryRun,
      execute: opts.execute,
    });
    if (opts.json) {
      console.log(JSON.stringify(result, null, 2));
    } else {
      console.log(
        `PASS clean-checkout-repro mode=${result.mode} files=${result.fileCount ?? result.copiedCount} sbom=${result.sbom.componentCount} lockSha256=${result.lockfileSha256.slice(0, 12)}`,
      );
    }
    process.exit(0);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    if (opts.json) {
      console.error(JSON.stringify({ ok: false, error: message }, null, 2));
    } else {
      console.error(`FAIL clean-checkout-repro: ${message}`);
    }
    process.exit(1);
  }
}
