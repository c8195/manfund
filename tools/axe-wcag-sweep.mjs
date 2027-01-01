import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '..');
const DEFAULT_APP_DIR = path.join(REPO_ROOT, 'apps', 'web', 'app');
const DEFAULT_AXE_SCRIPT_PATH = path.join(REPO_ROOT, 'node_modules', 'axe-core', 'axe.min.js');
const DEFAULT_AXE_PKG_PATH = path.join(REPO_ROOT, 'node_modules', 'axe-core', 'package.json');

export const SWEEP_THEMES = Object.freeze(['light', 'dark']);
export const SWEEP_LOCALES = Object.freeze(['en', 'hi', 'te', 'ta']);
export const SWEEP_VIEWPORTS = Object.freeze([
  Object.freeze({ name: 'desktop', width: 1280, height: 800 }),
  Object.freeze({ name: 'mobile', width: 375, height: 812 }),
]);
export const WCAG_22_AA_TAGS = Object.freeze(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']);

function routeEntry(routePattern, samplePath, authRole, checkUuid = true) {
  return Object.freeze({ routePattern, samplePath, authRole, checkUuid });
}

export const SWEEP_ROUTES = Object.freeze([
  routeEntry('/', '/', 'anon', true),
  routeEntry('/admin/governance', '/admin/governance', 'admin', true),
  routeEntry('/admin/moderation', '/admin/moderation', 'admin', true),
  routeEntry('/admin/pilot', '/admin/pilot', 'admin', true),
  routeEntry('/admin/profile', '/admin/profile', 'admin', true),
  routeEntry('/admin/review', '/admin/review', 'admin', true),
  routeEntry('/applications', '/applications', 'user', true),
  routeEntry('/articles', '/articles', 'anon', true),
  routeEntry('/articles/[slug]', '/articles/sample-lighting-guide', 'anon', true),
  routeEntry('/articles/new', '/articles/new', 'user', true),
  routeEntry('/assessments', '/assessments', 'user', true),
  routeEntry('/bookmarks', '/bookmarks', 'user', true),
  routeEntry('/bots', '/bots', 'user', true),
  routeEntry('/channels', '/channels', 'user', true),
  routeEntry('/collections/[id]', '/collections/00000000-0000-4000-8000-000000000001', 'anon', true),
  routeEntry('/community', '/community', 'anon', true),
  routeEntry('/credits', '/credits', 'user', true),
  routeEntry('/discover', '/discover', 'anon', true),
  routeEntry('/embed/post/[id]', '/embed/post/00000000-0000-4000-8000-000000000002', 'anon', true),
  routeEntry('/engagements', '/engagements', 'user', true),
  routeEntry('/engagements/[id]', '/engagements/00000000-0000-4000-8000-000000000003', 'user', true),
  routeEntry('/events', '/events', 'anon', true),
  routeEntry('/help', '/help', 'anon', true),
  routeEntry('/l/[slug]', '/l/sample-safe-link', 'anon', true),
  routeEntry('/login', '/login', 'anon', true),
  routeEntry('/marketplace', '/marketplace', 'anon', true),
  routeEntry('/media', '/media', 'user', true),
  routeEntry('/messages', '/messages', 'user', true),
  routeEntry('/moderation', '/moderation', 'user', true),
  routeEntry('/oauth/authorize', '/oauth/authorize', 'user', true),
  routeEntry('/offers/[id]', '/offers/00000000-0000-4000-8000-000000000004', 'user', true),
  routeEntry('/onboarding', '/onboarding', 'onboarding', true),
  routeEntry('/opportunities', '/opportunities', 'user', true),
  routeEntry('/opportunities/[id]', '/opportunities/00000000-0000-4000-8000-000000000005', 'user', true),
  routeEntry('/orgs', '/orgs', 'anon', true),
  routeEntry('/orgs/[id]', '/orgs/00000000-0000-4000-8000-000000000006', 'anon', true),
  routeEntry('/podcasts', '/podcasts', 'anon', true),
  routeEntry('/portfolio', '/portfolio', 'user', true),
  routeEntry('/post/[id]', '/post/00000000-0000-4000-8000-000000000007', 'anon', true),
  routeEntry('/prodops', '/prodops', 'user', true),
  routeEntry('/profile/edit', '/profile/edit', 'user', true),
  routeEntry('/projects', '/projects', 'user', true),
  routeEntry('/reviews', '/reviews', 'admin', true),
  routeEntry('/reviews/profile', '/reviews/profile', 'admin', true),
  routeEntry('/safety', '/safety', 'anon', true),
  routeEntry('/sandbox', '/sandbox', 'user', false),
  routeEntry('/search', '/search', 'user', true),
  routeEntry('/settings/notifications', '/settings/notifications', 'user', true),
  routeEntry('/settings/security', '/settings/security', 'user', true),
  routeEntry('/signup', '/signup', 'anon', true),
  routeEntry('/spaces', '/spaces', 'anon', true),
  routeEntry('/spaces/[slug]', '/spaces/sample-craft-space', 'anon', true),
  routeEntry('/starter-packs/[slug]', '/starter-packs/sample-starter-pack', 'anon', true),
  routeEntry('/studio', '/studio', 'anon', true),
  routeEntry('/transparency', '/transparency', 'anon', true),
  routeEntry('/u/[handle]', '/u/sample_creator', 'anon', true),
  routeEntry('/vault', '/vault', 'user', true),
]);

const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost']);

function validateLoopbackBaseUrl(rawUrl) {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) {
    throw new Error('NON_LOOPBACK_SWEEP_TARGET_FORBIDDEN: empty baseUrl');
  }
  let parsed;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new Error(`NON_LOOPBACK_SWEEP_TARGET_FORBIDDEN: invalid baseUrl ${rawUrl}`);
  }
  if (parsed.protocol !== 'http:') {
    throw new Error(`NON_LOOPBACK_SWEEP_TARGET_FORBIDDEN: protocol ${parsed.protocol} is not http:`);
  }
  if (parsed.username !== '' || parsed.password !== '') {
    throw new Error('NON_LOOPBACK_SWEEP_TARGET_FORBIDDEN: embedded userinfo is forbidden');
  }
  if (!LOOPBACK_HOSTS.has(parsed.hostname.toLowerCase())) {
    throw new Error(`NON_LOOPBACK_SWEEP_TARGET_FORBIDDEN: host ${parsed.hostname} is not loopback`);
  }
  return parsed.origin;
}

/**
 * Discovers all App Router `page.tsx` routes under `appDir` and normalizes to route patterns.
 */
export function discoverAppPageRoutes(appDir = DEFAULT_APP_DIR) {
  if (!existsSync(appDir)) {
    throw new Error(`APP_DIR_NOT_FOUND: ${appDir}`);
  }
  const routes = [];
  function walk(dir) {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full);
      } else if (entry.isFile() && entry.name === 'page.tsx') {
        const relDir = path.relative(appDir, dir);
        const segments = relDir
          ? relDir
              .split(path.sep)
              .filter((seg) => seg.length > 0 && !(seg.startsWith('(') && seg.endsWith(')')))
          : [];
        routes.push(segments.length === 0 ? '/' : `/${segments.join('/')}`);
      }
    }
  }
  walk(appDir);
  return [...new Set(routes)].sort();
}

/**
 * Verifies 100% parity between `apps/web/app/.../page.tsx` and `SWEEP_ROUTES`.
 */
export function assertSweepCoversAllAppPages(appDir = DEFAULT_APP_DIR, routes = SWEEP_ROUTES) {
  const discovered = discoverAppPageRoutes(appDir);
  const configured = routes.map((r) => r.routePattern);
  const configuredSet = new Set(configured);
  if (configuredSet.size !== configured.length) {
    throw new Error('DUPLICATE_SWEEP_ROUTES_DETECTED');
  }
  const discoveredSet = new Set(discovered);
  const missing = discovered.filter((r) => !configuredSet.has(r));
  const extra = configured.filter((r) => !discoveredSet.has(r));
  if (missing.length > 0 || extra.length > 0) {
    throw new Error(
      `SWEEP_ROUTE_COVERAGE_MISMATCH: missing=[${missing.join(', ')}] extra=[${extra.join(', ')}]`,
    );
  }
  return discovered;
}

/**
 * Builds the deterministic Theme × Locale × Viewport × Route WCAG 2.2 AA sweep matrix.
 */
export function buildSweepMatrix({
  routes = SWEEP_ROUTES,
  themes = SWEEP_THEMES,
  locales = SWEEP_LOCALES,
  viewports = SWEEP_VIEWPORTS,
} = {}) {
  const matrix = [];
  for (const route of routes) {
    for (const theme of themes) {
      for (const locale of locales) {
        for (const viewport of viewports) {
          matrix.push({
            routePattern: route.routePattern,
            samplePath: route.samplePath,
            authRole: route.authRole,
            checkUuid: route.checkUuid,
            theme,
            locale,
            viewport: { ...viewport },
            tags: [...WCAG_22_AA_TAGS],
          });
        }
      }
    }
  }
  return matrix;
}

/**
 * Evaluates collected axe-core and horizontal-overflow observations.
 */
export function evaluateAxeResults(entries = []) {
  const failures = [];
  for (const entry of entries) {
    const violations = Array.isArray(entry?.violations) ? entry.violations : [];
    const severe = violations.filter(
      (v) => v?.impact === 'critical' || v?.impact === 'serious',
    );
    const scrollWidth = Number(entry?.scrollWidth ?? 0);
    const innerWidth = Number(entry?.innerWidth ?? 0);
    const hasOverflow = Number.isFinite(scrollWidth) && Number.isFinite(innerWidth) && innerWidth > 0 && scrollWidth > innerWidth + 1;

    if (severe.length > 0 || hasOverflow) {
      failures.push({
        route: entry?.route ?? entry?.routePattern ?? 'unknown',
        theme: entry?.theme ?? 'unknown',
        locale: entry?.locale ?? 'unknown',
        viewport: entry?.viewport ?? 'unknown',
        severeViolations: severe.map((v) => ({
          id: v.id,
          impact: v.impact,
          help: v.help,
          nodeCount: Array.isArray(v.nodes) ? v.nodes.length : 0,
        })),
        horizontalOverflow: hasOverflow ? { scrollWidth, innerWidth } : null,
      });
    }
  }
  return {
    ok: failures.length === 0,
    totalChecked: entries.length,
    failureCount: failures.length,
    failures,
  };
}

function readAxeVersion(axeScriptPath) {
  const pkgPath = path.join(path.dirname(axeScriptPath), 'package.json');
  const candidate = existsSync(pkgPath) ? pkgPath : DEFAULT_AXE_PKG_PATH;
  if (!existsSync(candidate)) return 'unknown';
  try {
    const pkg = JSON.parse(readFileSync(candidate, 'utf8'));
    return String(pkg.version || 'unknown');
  } catch {
    return 'unknown';
  }
}

/**
 * Plans (dryRun default) the WCAG 2.2 AA sweep across all discovered routes, themes, locales, and viewports.
 * Never launches Playwright/Chromium when `dryRun` is true or `execute` is false.
 */
export async function runAxeSweep({
  baseUrl = 'http://127.0.0.1:3000',
  appDir = DEFAULT_APP_DIR,
  axeScriptPath = DEFAULT_AXE_SCRIPT_PATH,
  themes = SWEEP_THEMES,
  locales = SWEEP_LOCALES,
  viewports = SWEEP_VIEWPORTS,
  dryRun = true,
  execute = false,
} = {}) {
  const validatedBaseUrl = validateLoopbackBaseUrl(baseUrl);
  if (!existsSync(axeScriptPath)) {
    throw new Error(`AXE_SCRIPT_NOT_FOUND: ${axeScriptPath}`);
  }
  const axeVersion = readAxeVersion(axeScriptPath);
  assertSweepCoversAllAppPages(appDir, SWEEP_ROUTES);
  const matrix = buildSweepMatrix({ routes: SWEEP_ROUTES, themes, locales, viewports });

  if (dryRun || !execute) {
    return {
      ok: true,
      mode: 'dry-run',
      baseUrl: validatedBaseUrl,
      routeCount: SWEEP_ROUTES.length,
      matrixCells: matrix.length,
      axeVersion,
      axeScriptPath,
      themes: [...themes],
      locales: [...locales],
      viewports: viewports.map((v) => ({ ...v })),
      tags: [...WCAG_22_AA_TAGS],
    };
  }

  return {
    ok: false,
    mode: 'live',
    status: 'DEFERRED_POST_H10',
    reason: 'LIVE_PLAYWRIGHT_SWEEP_DEFERRED_POST_H10',
    baseUrl: validatedBaseUrl,
    routeCount: SWEEP_ROUTES.length,
    matrixCells: matrix.length,
    axeVersion,
  };
}

function parseCliArgs(argv) {
  const opts = {
    baseUrl: 'http://127.0.0.1:3000',
    themes: [...SWEEP_THEMES],
    locales: [...SWEEP_LOCALES],
    dryRun: true,
    execute: false,
    json: false,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--base' && argv[i + 1]) {
      opts.baseUrl = argv[++i];
    } else if (arg === '--themes' && argv[i + 1]) {
      opts.themes = argv[++i].split(',').map((s) => s.trim()).filter(Boolean);
    } else if (arg === '--locales' && argv[i + 1]) {
      opts.locales = argv[++i].split(',').map((s) => s.trim()).filter(Boolean);
    } else if (arg === '--dry-run') {
      opts.dryRun = true;
    } else if (arg === '--execute') {
      opts.execute = true;
      opts.dryRun = false;
    } else if (arg === '--json') {
      opts.json = true;
    } else {
      throw new Error(`UNKNOWN_ARG: ${arg}`);
    }
  }
  return opts;
}

if (import.meta.main) {
  try {
    const opts = parseCliArgs(process.argv.slice(2));
    const result = await runAxeSweep(opts);
    if (opts.json) {
      console.log(JSON.stringify(result, null, 2));
    } else {
      console.log(
        `${result.ok ? 'PASS' : 'FAIL'} axe-wcag-sweep (${result.mode}) routes=${result.routeCount} cells=${result.matrixCells} axe=${result.axeVersion}`,
      );
    }
    if (!result.ok) process.exitCode = 1;
  } catch (err) {
    console.error(err instanceof Error ? err.message : String(err));
    process.exitCode = 1;
  }
}
