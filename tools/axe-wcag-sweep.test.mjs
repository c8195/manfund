import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  SWEEP_LOCALES,
  SWEEP_ROUTES,
  SWEEP_THEMES,
  SWEEP_VIEWPORTS,
  WCAG_22_AA_TAGS,
  assertSweepCoversAllAppPages,
  buildSweepMatrix,
  discoverAppPageRoutes,
  evaluateAxeResults,
  runAxeSweep,
} from './axe-wcag-sweep.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..');
const APP_DIR = path.join(REPO_ROOT, 'apps', 'web', 'app');
const AXE_SCRIPT = path.join(REPO_ROOT, 'node_modules', 'axe-core', 'axe.min.js');

test('SWEEP_ROUTES covers 100% of apps/web/app/**/page.tsx (57 routes) with /sandbox checkUuid=false', () => {
  const discovered = discoverAppPageRoutes(APP_DIR);
  assert.equal(discovered.length, 57);
  assert.equal(SWEEP_ROUTES.length, 57);
  assertSweepCoversAllAppPages(APP_DIR, SWEEP_ROUTES);

  const sandbox = SWEEP_ROUTES.find((r) => r.routePattern === '/sandbox');
  assert.ok(sandbox);
  assert.equal(sandbox.checkUuid, false);

  const nonSandbox = SWEEP_ROUTES.filter((r) => r.routePattern !== '/sandbox');
  assert.equal(nonSandbox.length, 56);
  assert.ok(nonSandbox.every((r) => r.checkUuid === true));

  assert.throws(
    () => assertSweepCoversAllAppPages(APP_DIR, SWEEP_ROUTES.slice(0, 56)),
    /SWEEP_ROUTE_COVERAGE_MISMATCH/,
  );
});

test('buildSweepMatrix creates full 2x4x2 theme/locale/viewport cells with WCAG 2.2 AA tags', () => {
  assert.deepEqual(SWEEP_THEMES, ['light', 'dark']);
  assert.deepEqual(SWEEP_LOCALES, ['en', 'hi', 'te', 'ta']);
  assert.equal(SWEEP_VIEWPORTS.length, 2);
  assert.ok(WCAG_22_AA_TAGS.includes('wcag22aa'));

  const matrix = buildSweepMatrix();
  assert.equal(matrix.length, 57 * 2 * 4 * 2);
  assert.ok(matrix.every((c) => c.tags.includes('wcag22aa')));
  assert.ok(matrix.some((c) => c.theme === 'dark' && c.locale === 'ta' && c.viewport.width === 375));
});

test('evaluateAxeResults catches critical/serious violations and horizontal overflow while passing moderate/minor', () => {
  const clean = evaluateAxeResults([
    {
      route: '/community',
      theme: 'light',
      locale: 'en',
      viewport: 'desktop',
      violations: [{ id: 'minor-note', impact: 'minor', help: 'Minor note', nodes: [{}] }],
      scrollWidth: 1280,
      innerWidth: 1280,
    },
    {
      route: '/vault',
      theme: 'dark',
      locale: 'hi',
      viewport: 'mobile',
      violations: [],
      scrollWidth: 376,
      innerWidth: 375,
    },
  ]);
  assert.equal(clean.ok, true);
  assert.equal(clean.failureCount, 0);

  const broken = evaluateAxeResults([
    {
      route: '/opportunities',
      theme: 'dark',
      locale: 'te',
      viewport: 'mobile',
      violations: [{ id: 'color-contrast', impact: 'serious', help: 'Contrast', nodes: [{}, {}] }],
      scrollWidth: 375,
      innerWidth: 375,
    },
    {
      route: '/projects',
      theme: 'light',
      locale: 'ta',
      viewport: 'mobile',
      violations: [],
      scrollWidth: 420,
      innerWidth: 375,
    },
  ]);
  assert.equal(broken.ok, false);
  assert.equal(broken.failureCount, 2);
  assert.equal(broken.failures[0].severeViolations[0].id, 'color-contrast');
  assert.deepEqual(broken.failures[1].horizontalOverflow, { scrollWidth: 420, innerWidth: 375 });
});

test('axe-core bundle exists and runAxeSweep defaults to dryRun while rejecting non-loopback baseUrl', async () => {
  assert.equal(existsSync(AXE_SCRIPT), true);

  const dry = await runAxeSweep();
  assert.equal(dry.ok, true);
  assert.equal(dry.mode, 'dry-run');
  assert.equal(dry.routeCount, 57);
  assert.equal(dry.matrixCells, 912);
  assert.equal(dry.axeVersion, '4.14.1');

  await assert.rejects(
    () => runAxeSweep({ baseUrl: 'https://manfund.example.com', dryRun: true }),
    /NON_LOOPBACK_SWEEP_TARGET_FORBIDDEN/,
  );

  await assert.rejects(
    () => runAxeSweep({ baseUrl: 'http://user:pass@127.0.0.1:3000', dryRun: true }),
    /NON_LOOPBACK_SWEEP_TARGET_FORBIDDEN/,
  );
});
