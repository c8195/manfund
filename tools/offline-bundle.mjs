import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { DatabaseSync, backup } from 'node:sqlite';
import { execFileSync, spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const hash = file => createHash('sha256').update(readFileSync(file)).digest('hex');
const source = fileURLToPath(new URL('../', import.meta.url));
// Reference material is evidence for review, never part of an application release.
export function selectWorkspaceFiles(names) {
  const references = new Set(['CROSSWALK.csv', 'EARLIER.md', 'Model.mmd', 'SOURCES.csv', 'TEAM.txt']);
  return names.filter(name => !name.startsWith('reference/') && !references.has(name));
}
export function listWorkspaceFiles(root, run = execFileSync) {
  const excluded = ['reference/**', 'CROSSWALK.csv', 'EARLIER.md', 'Model.mmd', 'SOURCES.csv', 'TEAM.txt'];
  const output = run('git', ['ls-files', '--cached', '--others', '--exclude-standard', '-z', '--', '.',
    ...excluded.map(name => ':(exclude)' + name)], { cwd: root, maxBuffer: 16 * 1024 * 1024 });
  return selectWorkspaceFiles(output.toString().split('\0').filter(Boolean));
}
export function supportsPlatform(block, platform = process.platform, arch = process.arch) {
  for (const [key, value] of [['os', platform], ['cpu', arch]]) {
    const match = new RegExp('^    ' + key + ': \\[([^\\]]+)\\]', 'm').exec(block);
    if (!match) continue;
    const values = match[1].split(',').map(v => v.trim().replace(/['"]/g, ''));
    if (values.includes('!' + value) || (!values.includes(value) && values.some(v => !v.startsWith('!')))) return false;
  }
  return true;
}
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
  const lock = readFileSync(join(source, 'pnpm-lock.yaml'), 'utf8');
  const packages = [...lock.matchAll(/^  '?([^\n]+?)'?:\r?\n    resolution: \{integrity: (\S+)\}/gm)];
  assert.ok(packages.length, 'no locked packages');
  mkdirSync(target, { recursive: true });
  const records = packages.map(([,id,integrity]) => ({ id,integrity }));
  const excluded = [];
  const store = execFileSync(join(process.env.LOCALAPPDATA, 'node/corepack/v1/pnpm/12.30.1/pnpm-native.exe'), ['store','path'], {cwd:source,encoding:'utf8'}).trim();
  assert.ok(existsSync(join(store,'index.db')), 'pnpm content store index missing');
  for (const name of files(join(store,'files'))) copy(safe(join(store,'files'),name),safe(target,'store/v11/files/'+name));
  mkdirSync(join(target,'store/v11'), {recursive:true});
  const index = new DatabaseSync(join(store,'index.db'), {readOnly:true});
  try { await backup(index,join(target,'store/v11/index.db')); } finally { index.close(); }
  for (const [,id] of packages) {
    const name=id.slice(0,id.lastIndexOf('@'));
    for (const kind of ['metadata','metadata-full']) {
      const path=join(process.env.LOCALAPPDATA,'pnpm-cache/v12',kind,'https%3A+registry.npmjs.org',name+'.jsonl');
      if (existsSync(path)) copy(path,safe(target,'cache/v12/'+kind+'/https%3A+registry.npmjs.org/'+name+'.jsonl'));
    }
  }
  // Export non-ignored working source, including reviewed files awaiting commit.
  const tracked = listWorkspaceFiles(source);
  for (const name of tracked) {
    assert.ok(!/(^|\/)\.env(?!\.example$)|(^|\/)node_modules\//.test(name), 'private file in export');
    if (/(^|\/)\.env(?!\.example$)/.test(name)) continue;
    copy(safe(source, name), safe(target, 'workspace/' + name));
  }
  const pnpm = join(process.env.LOCALAPPDATA, 'node/corepack/v1/pnpm/12.30.1');
  copy(join(pnpm, 'pnpm-native.exe'), join(target, 'runtime/pnpm.exe'));
  copy(join(pnpm, 'THIRD-PARTY-NOTICES.md'), join(target, 'runtime/PNPM-NOTICES.md'));
  copy(join(pnpm, 'package.json'), join(target, 'runtime/pnpm-package.json'));
  copy(join(pnpm, 'README.md'), join(target, 'runtime/PNPM-README.md'));
  copy(process.execPath, join(target, 'runtime/node.exe'));
  copy(join(dirname(process.execPath), 'LICENSE'), join(target, 'runtime/NODE-LICENSE'));
  copy(fileURLToPath(import.meta.url), join(target, 'restore.mjs'));
  writeFileSync(join(target, 'bundle.json'), JSON.stringify({
    format: 2, platform: process.platform, arch: process.arch, node: process.version,
    pnpm: '12.30.1', lockSha256: hash(join(source, 'pnpm-lock.yaml')), packages: records, excluded,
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
  for (const name of Object.keys(manifest.files).filter(name => name.startsWith('cache/') || name.startsWith('store/'))) {
    copy(safe(root, name), safe(isolated, name));
  }
  const env = { ...process.env };
  for (const key of Object.keys(env)) if (/^(npm_config_|pnpm_|corepack_)/i.test(key) || /^path$/i.test(key)) delete env[key];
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
  if (manifest.format === 1) run(['store', 'add', join(root, 'archives')]);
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

function refreshBundle(root) {
  const manifest = verifyBundle(root);
  assert.equal(manifest.format, 2, 'refresh requires a content-store bundle');
  assert.equal(hash(join(source,'pnpm-lock.yaml')),manifest.lockSha256,'dependencies changed; create a new bundle');
  const names = listWorkspaceFiles(source);
  const available = new Set(names.map(name=>'workspace/'+name));
  for (const name of Object.keys(manifest.files).filter(name=>name.startsWith('workspace/'))) {
    assert.ok(available.has(name),'source removed; create a new bundle');
  }
  for (const name of names) {
    assert.ok(!/(^|\/)\.env(?!\.example$)|(^|\/)node_modules\//.test(name),'private file in export');
    const target=safe(root,'workspace/'+name);
    copy(safe(source,name),target);
    manifest.files['workspace/'+name]=hash(target);
  }
  copy(fileURLToPath(import.meta.url),join(root,'restore.mjs'));
  manifest.files['restore.mjs']=hash(join(root,'restore.mjs'));
  writeFileSync(join(root,'bundle.json'),JSON.stringify(manifest,null,2)+'\n');
  console.log('Bundle source refreshed',root);
  console.log('Manifest SHA256',hash(join(root,'bundle.json')));
}

if (import.meta.main) {
  const [action, destination] = process.argv.slice(2);
  assert.ok(destination, 'Usage: node offline-bundle.mjs create|restore DESTINATION');
  if (action === 'create') await createBundle(resolve(destination));
  else if (action === 'refresh') refreshBundle(resolve(destination));
  else if (action === 'verify') { verifyBundle(resolve(destination)); console.log('PASS bundle hashes'); }
  else if (action === 'restore') restoreBundle(dirname(fileURLToPath(import.meta.url)), resolve(destination));
  else throw new Error('Unknown bundle action');
}
