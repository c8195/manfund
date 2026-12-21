import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { join, relative } from 'node:path';

const secretPatterns = [
  ['aws-access-key', /\bAKIA[0-9A-Z]{16}\b/],
  ['private-key-header', /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/],
  ['github-token', /\bghp_[A-Za-z0-9]{36}\b/],
  ['jwt-like', /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/],
  ['db-url-with-password', /postgres(?:ql)?:\/\/[^/\s:@]+:[^@\s]+@[^/\s]+/i],
  ['test-scanner-fixture', /MANFUND_SECRET_SCAN_FIXTURE_[A-Z0-9]+/],
];

const skipDirs = new Set(['.git', 'node_modules', '.next', 'dist', '.generated', '.offline']);

function walk(dir, out = [], root = dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (skipDirs.has(entry.name)) continue;
    // Archived upstream source is separate from the application release. Any
    // adopted code must live in first-party paths, where it is scanned normally.
    if (dir === root && entry.name === 'reference') continue;
    const full = join(dir, entry.name);
    if (entry.isDirectory()) walk(full, out, root);
    else if (/\.(mjs|cjs|js|mts|ts|tsx|json|ya?ml|sql|md|env|example|ps1|py)$/i.test(entry.name)) out.push(full);
  }
  return out;
}

export function scanSecrets(rootDir, { excludeFiles = new Set(['tools/security-scan.mjs', 'tools/security-scan.test.mjs']) } = {}) {
  const findings = [];
  for (const file of walk(rootDir)) {
    const rel = relative(rootDir, file).replaceAll('\\', '/');
    if (excludeFiles.has(rel)) continue;
    const text = readFileSync(file, 'utf8');
    for (const [rule, pattern] of secretPatterns) {
      if (pattern.test(text)) findings.push({ file: rel, rule });
    }
  }
  return findings;
}

export function buildSbom(lockfileText) {
  const packages = [];
  const re = /^  '?([^\n]+?)'?:\r?\n    resolution: \{integrity: (\S+)\}/gm;
  for (const [, id, integrity] of lockfileText.matchAll(re)) {
    const at = id.lastIndexOf('@');
    packages.push({
      name: id.slice(0, at),
      version: id.slice(at + 1),
      integrity,
      source: 'npm',
    });
  }
  packages.sort((a, b) => (a.name + '@' + a.version).localeCompare(b.name + '@' + b.version));
  const payload = { format: 'manfund-sbom-v1', componentCount: packages.length, components: packages };
  const digest = createHash('sha256').update(JSON.stringify(payload)).digest('hex');
  return { ...payload, digest };
}

if (import.meta.main) {
  const root = new URL('../', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');
  const findings = scanSecrets(root);
  const lock = readFileSync(join(root, 'pnpm-lock.yaml'), 'utf8');
  const sbom = buildSbom(lock);
  if (findings.length) {
    console.error('FAIL secret scan', JSON.stringify(findings));
    process.exitCode = 1;
  } else {
    console.log('PASS secret scan (0 findings), SBOM components=' + sbom.componentCount + ' sha256=' + sbom.digest);
  }
}
