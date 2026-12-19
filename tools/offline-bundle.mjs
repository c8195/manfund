import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { execFileSync, spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const hash = file => createHash('sha256').update(readFileSync(file)).digest('hex');
const source = fileURLToPath(new URL('../', import.meta.url));
function safe(base, name) {
  assert.ok(!isAbsolute(name) && !name.includes('\\') && !name.split('/').some(p => !p || p === '..' || p === '.'), 'invalid bundle path');
  return join(base, name);
}
function copy(from, to) {
  mkdirSync(dirname(to), { recursive: true });
  copyFileSync(from, to);
}
function files(root, prefix = '') {
  return readdirSync(join(root, prefix), { withFileTypes: true }).flatMap(entry => {
    assert.ok(!entry.isSymbolicLink(), 'bundle symlinks are unsupported');
    const name = prefix + entry.name;
    return entry.isDirectory() ? files(root, name + '/') : [name];
  });
}

export function verifyBundle(root) {
  const manifest = JSON.parse(readFileSync(join(root, 'bundle.json'), 'utf8'));
  assert.equal(manifest.platform, process.platform, 'bundle platform mismatch');
  assert.equal(manifest.arch, process.arch, 'bundle architecture mismatch');
  assert.ok(manifest.files && Object.keys(manifest.files).length, 'empty bundle');
  for (const [name, expected] of Object.entries(manifest.files)) {
    const file = safe(root, name);
    assert.ok(lstatSync(file).isFile(), 'bundle entry must be a regular file');
    assert.equal(hash(file), expected, 'hash mismatch for ' + name);
  }
  assert.deepEqual(files(root).filter(f => f !== 'bundle.json').sort(), Object.keys(manifest.files).sort(), 'unexpected bundle files');
  return manifest;
}

async function createBundle(target) {
  assert.equal(process.platform, 'win32', 'Windows bundle exporter only');
  assert.ok(!existsSync(target), 'bundle destination already exists');
  assert.equal(process.version, 'v' + JSON.parse(readFileSync(join(source, 'package.json'))).engines.node);
  const npm = createRequire(join(dirname(process.execPath), 'node_modules/npm/package.json'));
  const cache = npm('./node_modules/cacache');
  const npmCache = join(process.env.LOCALAPPDATA, 'npm-cache/_cacache');
  const metadata = join(process.env.LOCALAPPDATA, 'pnpm-cache/v12/metadata-full/https%3A+registry.npmjs.org');
  const lock = readFileSync(join(source, 'pnpm-lock.yaml'), 'utf8');
  const packages = [...lock.matchAll(/^  '?([^\n]+?)'?:\r?\n    resolution: \{integrity: (\S+)\}/gm)];
  assert.ok(packages.length, 'no locked packages');
  mkdirSync(target, { recursive: true });
  const records = [];
  for (const [, id, integrity] of packages) {
    const at = id.lastIndexOf('@');
    const name = id.slice(0, at), version = id.slice(at + 1);
    const archive = await cache.get.byDigest(npmCache, integrity);
    const [algorithm, digest] = integrity.split('-');
    assert.equal(createHash(algorithm).update(archive).digest('base64'), digest, 'archive integrity ' + id);
    const archiveName = 'archives/' + createHash('sha256').update(id).digest('hex') + '.tgz';
    mkdirSync(join(target, 'archives'), { recursive: true });
    writeFileSync(join(target, archiveName), archive);
    const metaName = 'cache/v12/metadata-full/https%3A+registry.npmjs.org/' + name + '.jsonl';
    copy(join(metadata, name + '.jsonl'), safe(target, metaName));
    records.push({ name, version, integrity, archive: archiveName });
  }
  // Export tracked working files only. Never include environment secrets or node_modules.
  const tracked = execFileSync('git', ['ls-files', '-z'], { cwd: source }).toString().split('\0').filter(Boolean);
  for (const name of tracked) {
    assert.ok(!/(^|\/)\.env(?!\.example$)|(^|\/)node_modules\//.test(name), 'private file in export');
    copy(safe(source, name), safe(target, 'workspace/' + name));
  }
  const pnpm = join(process.env.LOCALAPPDATA, 'node/corepack/v1/pnpm/12.30.1');
  copy(join(pnpm, 'pnpm-native.exe'), join(target, 'runtime/pnpm.exe'));
  copy(join(pnpm, 'THIRD-PARTY-NOTICES.md'), join(target, 'runtime/PNPM-NOTICES.md'));
  copy(join(pnpm, 'package.json'), join(target, 'runtime/pnpm-package.json'));
  copy(join(pnpm, 'README.md'), join(target, 'runtime/PNPM-README.md'));
  copy(process.execPath, join(target, 'runtime/node.exe'));
  // Retain the original Node distribution installer and its embedded license.
  copy(join(process.env.USERPROFILE, 'Downloads/node-v26.5.0-x64.msi'), join(target, 'runtime/node-v26.5.0-x64.msi'));
  copy(fileURLToPath(import.meta.url), join(target, 'restore.mjs'));
  writeFileSync(join(target, 'bundle.json'), JSON.stringify({
    format: 1, platform: process.platform, arch: process.arch, node: process.version,
    pnpm: '12.30.1', lockSha256: hash(join(source, 'pnpm-lock.yaml')), packages: records,
    files: Object.fromEntries(files(target).sort().map(name => [name, hash(join(target, name))])),
  }, null, 2) + '\n');
  verifyBundle(target);
  console.log('Bundle ready', target, packages.length, 'packages');
  console.log('Manifest SHA256', hash(join(target, 'bundle.json')));
}

function restoreBundle(root, target) {
  const manifest = verifyBundle(root);
  assert.equal(process.version, manifest.node, 'use bundled runtime/node.exe');
  assert.ok(!existsSync(target), 'restore destination must not exist');
  assert.equal(hash(join(root, 'workspace/pnpm-lock.yaml')), manifest.lockSha256);
  mkdirSync(target, { recursive: true });
  for (const name of Object.keys(manifest.files).filter(name => name.startsWith('workspace/'))) {
    copy(safe(root, name), safe(target, name.slice('workspace/'.length)));
  }
  const isolated = join(target, '.offline');
  for (const name of Object.keys(manifest.files).filter(name => name.startsWith('cache/'))) {
    copy(safe(root, name), safe(isolated, name));
  }
  const env = { ...process.env };
  for (const key of Object.keys(env)) if (/^(npm_config_|pnpm_|corepack_)/i.test(key)) delete env[key];
  Object.assign(env, {
    PATH: join(root, 'runtime') + ';' + process.env.PATH,
    COREPACK_ENABLE_NETWORK: '0', PNPM_CONFIG_OFFLINE: 'true', CI: 'true',
    NEXT_TELEMETRY_DISABLED: '1', PNPM_CONFIG_CACHE_DIR: join(isolated, 'cache'),
    PNPM_CONFIG_STORE_DIR: join(isolated, 'store'), PNPM_CONFIG_STATE_DIR: join(isolated, 'state'),
    PNPM_HOME: join(isolated, 'pnpm'), COREPACK_HOME: join(isolated, 'corepack'),
    npm_config_userconfig: join(isolated, 'empty.npmrc'),
  });
  mkdirSync(isolated, { recursive: true });
  writeFileSync(env.npm_config_userconfig, '');
  const pnpm = join(root, 'runtime/pnpm.exe');
  function run(args) {
    const result = spawnSync(pnpm, args, { cwd: target, env, stdio: 'inherit', timeout: 180000 });
    if (result.error) throw result.error;
    assert.equal(result.status, 0, 'offline command failed ' + args.join(' '));
  }
  run(['store', 'add', join(root, 'archives')]);
  run(['install', '--offline', '--frozen-lockfile', '--ignore-scripts']);
  run(['-r', 'run', 'build']);
  run(['lint']);
  run(['typecheck']);
  run(['test']);
  run(['contract:check']);
  run(['client:check']);
  run(['test:scaffold']);
  assert.equal(hash(join(target, 'pnpm-lock.yaml')), manifest.lockSha256, 'lockfile changed');
  console.log('Offline restore, builds and smoke tests PASS', target);
}

if (import.meta.main) {
  const [action, destination] = process.argv.slice(2);
  assert.ok(destination, 'Usage: node offline-bundle.mjs create|restore DESTINATION');
  if (action === 'create') await createBundle(resolve(destination));
  else if (action === 'restore') restoreBundle(dirname(fileURLToPath(import.meta.url)), resolve(destination));
  else throw new Error('Unknown bundle action');
}
