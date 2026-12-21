import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, unlinkSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildSbom, scanSecrets } from './security-scan.mjs';

test('AT-MF-170 detects harmless scanner fixture, passes after removal, and builds reproducible SBOM', t => {
  const dir = mkdtempSync(join(tmpdir(), 'mf-scan-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const fixtureFile = join(dir, 'sample.mjs');
  writeFileSync(fixtureFile, 'export const fixture = "MANFUND_SECRET_SCAN_FIXTURE_DEMO1";\n');
  const hits = scanSecrets(dir, { excludeFiles: new Set() });
  assert.equal(hits.length, 1);
  assert.equal(hits[0].rule, 'test-scanner-fixture');

  unlinkSync(fixtureFile);
  assert.deepEqual(scanSecrets(dir, { excludeFiles: new Set() }), []);

  const lock = readFileSync(new URL('../pnpm-lock.yaml', import.meta.url), 'utf8');
  const first = buildSbom(lock);
  const second = buildSbom(lock);
  assert.ok(first.componentCount > 100);
  assert.equal(first.digest, second.digest);
});

test('repository contains zero secret scan findings', () => {
  const root = new URL('../', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');
  assert.deepEqual(scanSecrets(root), []);
});

test('archived references are excluded while adopted application code stays scanned', t => {
  const root = mkdtempSync(join(tmpdir(), 'mf-archive-scan-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, 'reference'));
  mkdirSync(join(root, 'packages'));
  const harmlessMarker = 'MANFUND_SECRET_SCAN_FIXTURE' + '_ARCHIVE';
  writeFileSync(join(root, 'reference', 'upstream.mjs'), harmlessMarker);
  assert.deepEqual(scanSecrets(root), []);
  writeFileSync(join(root, 'packages', 'adopted.mjs'), harmlessMarker);
  assert.deepEqual(scanSecrets(root).map(hit => hit.file), ['packages/adopted.mjs']);
});
