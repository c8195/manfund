import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import vm from 'node:vm';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DOCKERFILE_WEB = path.join(REPO_ROOT, 'infra/docker/Dockerfile.web');
const PUBLIC_DIR = path.join(REPO_ROOT, 'apps/web/public');

function parseDockerfileStages(text) {
  const stages = [];
  let current = null;
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const fromMatch = /^FROM\s+(\S+)\s+AS\s+(\S+)$/i.exec(line);
    if (fromMatch) {
      current = { base: fromMatch[1], name: fromMatch[2], copies: [], user: null };
      stages.push(current);
      continue;
    }
    if (!current) continue;
    if (/^COPY\b/i.test(line)) {
      const tokens = line.split(/\s+/).slice(1);
      const flags = [];
      const positional = [];
      for (const tok of tokens) {
        if (tok.startsWith('--')) flags.push(tok);
        else positional.push(tok);
      }
      if (positional.length >= 2) {
        current.copies.push({
          flags,
          src: positional[0],
          sources: positional.slice(0, -1),
          dst: positional[positional.length - 1],
          raw: line,
        });
      }
    } else if (/^USER\s+/i.test(line)) {
      current.user = line.replace(/^USER\s+/i, '').trim();
    }
  }
  return stages;
}

function getFreePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      const port = typeof addr === 'object' && addr ? addr.port : 0;
      server.close((err) => (err ? reject(err) : resolve(port)));
    });
  });
}

function createMockCacheStorage(initialEntries = {}) {
  const stores = new Map();
  for (const [name, entries] of Object.entries(initialEntries)) {
    stores.set(name, new Map(Object.entries(entries)));
  }
  const keyFor = (req) => (typeof req === 'string' ? req : req.url);
  return {
    stores,
    async open(name) {
      if (!stores.has(name)) stores.set(name, new Map());
      const store = stores.get(name);
      return {
        async match(req) {
          return store.get(keyFor(req)) ?? undefined;
        },
        async put(req, res) {
          store.set(keyFor(req), res);
        },
        async delete(req) {
          return store.delete(keyFor(req));
        },
      };
    },
    async keys() {
      return [...stores.keys()];
    },
    async delete(name) {
      return stores.delete(name);
    },
  };
}

function loadServiceWorkerFromSource(swSource, { origin, fetchImpl, cacheStorage }) {
  const listeners = new Map();
  let skipWaitingCalls = 0;
  let clientsClaimCalls = 0;
  const fetchCalls = [];

  const selfMock = {
    location: { origin },
    clients: {
      async claim() {
        clientsClaimCalls += 1;
      },
    },
    async skipWaiting() {
      skipWaitingCalls += 1;
    },
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
    },
  };

  const context = {
    self: selfMock,
    caches: cacheStorage,
    fetch: async (input, init) => {
      const url = typeof input === 'string' ? input : input.url;
      fetchCalls.push({ url, init });
      return fetchImpl(input, init);
    },
    Headers,
    URL,
    Request,
    Response,
    Promise,
    String,
    Object,
    Array,
    RegExp,
    decodeURIComponent,
  };

  vm.runInNewContext(swSource, context, { filename: 'served-sw.js' });

  async function dispatch(type, eventInit = {}) {
    const waitPromises = [];
    let respondWithPromise = null;
    const event = {
      ...eventInit,
      waitUntil(p) {
        waitPromises.push(Promise.resolve(p));
      },
      respondWith(p) {
        respondWithPromise = Promise.resolve(p);
      },
    };
    for (const handler of listeners.get(type) ?? []) {
      handler(event);
    }
    if (waitPromises.length) await Promise.all(waitPromises);
    const response = respondWithPromise ? await respondWithPromise : undefined;
    return { intercepted: respondWithPromise !== null, response };
  }

  return {
    dispatch,
    fetchCalls,
    getSkipWaitingCalls: () => skipWaitingCalls,
    getClientsClaimCalls: () => clientsClaimCalls,
  };
}

function collectExternalDepsFromWeb() {
  const visited = new Set();
  const external = new Map();
  const missing = [];
  const importRe =
    /(?:import|export)\s+(?:[^'"`]*?\s+from\s+)?['"]([^'"]+)['"]|import\(\s*['"]([^'"]+)['"]\s*\)|require\(\s*['"]([^'"]+)['"]\s*\)/g;

  function walkWeb(dir) {
    const out = [];
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.name === 'node_modules' || entry.name === '.next' || entry.name === '.generated') {
        continue;
      }
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) out.push(...walkWeb(full));
      else if (/\.(ts|tsx|js|jsx|mjs|mts|cjs)$/.test(entry.name) && !/\.test\./.test(entry.name)) {
        out.push(full);
      }
    }
    return out;
  }

  function trace(file, from) {
    const resolved = path.resolve(file);
    if (visited.has(resolved)) return;
    visited.add(resolved);
    const rel = path.relative(REPO_ROOT, resolved).replace(/\\/g, '/');
    if (!rel.startsWith('apps/web/') && !rel.startsWith('packages/')) {
      const set = external.get(rel) ?? new Set();
      set.add(path.relative(REPO_ROOT, from).replace(/\\/g, '/'));
      external.set(rel, set);
      return;
    }
    if (!fs.existsSync(resolved)) return;
    const src = fs.readFileSync(resolved, 'utf8');
    let m;
    importRe.lastIndex = 0;
    while ((m = importRe.exec(src))) {
      const spec = m[1] || m[2] || m[3];
      if (!spec || (!spec.startsWith('.') && !spec.startsWith('/'))) continue;
      const target = path.resolve(path.dirname(resolved), spec);
      const found = [
        target,
        `${target}.ts`,
        `${target}.tsx`,
        `${target}.mts`,
        `${target}.mjs`,
        `${target}.js`,
        `${target}.cjs`,
        `${target}.d.mts`,
        `${target}.d.ts`,
        path.join(target, 'index.ts'),
        path.join(target, 'index.mjs'),
      ].find((cand) => fs.existsSync(cand) && fs.statSync(cand).isFile());
      if (!found) {
        missing.push(`${spec} (from ${rel})`);
        continue;
      }
      trace(found, resolved);
    }
  }

  for (const file of walkWeb(path.join(REPO_ROOT, 'apps/web'))) {
    trace(file, file);
  }
  return { external, missing };
}

function stageCleanBuilderFromDockerfile(builderCopies, destRoot) {
  const links = [];
  for (const copy of builderCopies) {
    const isDirDst = copy.dst === '.' || copy.dst === './' || copy.dst.endsWith('/');
    const relDstBase = copy.dst === '.' || copy.dst === './' ? '' : copy.dst.replace(/^\.\//, '');
    for (const rawSrc of copy.sources) {
      const relSrc = rawSrc.replace(/^\.\//, '');
      const srcPath = path.join(REPO_ROOT, relSrc);
      const dstPath = isDirDst
        ? path.join(destRoot, relDstBase, path.basename(relSrc))
        : path.join(destRoot, relDstBase);
      assert.ok(fs.existsSync(srcPath), `Dockerfile builder COPY source missing: ${relSrc}`);
      const stat = fs.statSync(srcPath);
      if (stat.isDirectory()) {
        fs.mkdirSync(dstPath, { recursive: true });
        fs.cpSync(srcPath, dstPath, {
          recursive: true,
          filter: (p) => {
            const base = path.basename(p);
            return base !== 'node_modules' && base !== '.next' && base !== '.generated';
          },
        });
      } else {
        fs.mkdirSync(path.dirname(dstPath), { recursive: true });
        fs.copyFileSync(srcPath, dstPath);
      }
    }
  }
  const rootNm = path.join(destRoot, 'node_modules');
  const webNm = path.join(destRoot, 'apps/web/node_modules');
  fs.symlinkSync(path.join(REPO_ROOT, 'node_modules'), rootNm, 'junction');
  links.push(rootNm);
  fs.symlinkSync(path.join(REPO_ROOT, 'apps/web/node_modules'), webNm, 'junction');
  links.push(webNm);

  const tscBin = path.join(
    destRoot,
    'node_modules/.bin',
    process.platform === 'win32' ? 'tsc.cmd' : 'tsc',
  );
  const webDir = path.join(destRoot, 'apps/web');
  const tscResult = spawnSync(
    tscBin,
    [
      '../../clients/health.mts',
      '--skipLibCheck',
      '--declaration',
      '--target',
      'es2022',
      '--module',
      'nodenext',
      '--outDir',
      '.generated',
    ],
    { cwd: webDir, shell: process.platform === 'win32', encoding: 'utf8' },
  );
  assert.equal(tscResult.status, 0, `staged tsc failed: ${tscResult.stderr || tscResult.stdout}`);
  const nextBin = path.join(destRoot, 'apps/web/node_modules/next/dist/bin/next');
  const buildResult = spawnSync(process.execPath, [nextBin, 'build', '--webpack'], {
    cwd: webDir,
    env: { ...process.env, NEXT_TELEMETRY_DISABLED: '1' },
    encoding: 'utf8',
  });
  assert.equal(
    buildResult.status,
    0,
    `staged next build failed: ${buildResult.stderr || buildResult.stdout}`,
  );
  return links;
}

async function withStagedRunner({ copyTargets, sourceRoot = REPO_ROOT, extraEnv = {}, fn }) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mf-j19-stage-'));
  const links = [];
  let child;

  try {
    for (const copy of copyTargets) {
      const relFromApp = copy.src.replace(/^\/app\//, '');
      const relDstFromApp = copy.dst.replace(/^\/app\//, '');
      const isNm = relFromApp === 'node_modules' || relFromApp === 'apps/web/node_modules';
      const srcPath = path.join(isNm ? REPO_ROOT : sourceRoot, relFromApp);
      const dstPath = path.join(tmp, relDstFromApp);
      assert.ok(fs.existsSync(srcPath), `Dockerfile COPY source missing: ${relFromApp}`);
      const stat = fs.statSync(srcPath);
      if (isNm) {
        fs.mkdirSync(path.dirname(dstPath), { recursive: true });
        fs.symlinkSync(srcPath, dstPath, 'junction');
        links.push(dstPath);
      } else if (stat.isDirectory()) {
        fs.mkdirSync(path.dirname(dstPath), { recursive: true });
        fs.cpSync(srcPath, dstPath, { recursive: true });
      } else {
        fs.mkdirSync(path.dirname(dstPath), { recursive: true });
        fs.copyFileSync(srcPath, dstPath);
      }
    }

    const port = await getFreePort();
    const nextBin = path.join(tmp, 'apps/web/node_modules/next/dist/bin/next');
    child = spawn(process.execPath, [nextBin, 'start', '-H', '127.0.0.1', '-p', String(port)], {
      cwd: path.join(tmp, 'apps/web'),
      env: {
        ...process.env,
        NODE_ENV: 'production',
        NEXT_TELEMETRY_DISABLED: '1',
        HOSTNAME: '127.0.0.1',
        PORT: String(port),
        ...extraEnv,
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stderr = '';
    child.stderr.on('data', (chunk) => {
      stderr += chunk.toString();
    });

    const baseUrl = `http://127.0.0.1:${port}`;
    let ready = false;
    for (let i = 0; i < 60; i += 1) {
      try {
        const res = await fetch(`${baseUrl}/login`, { redirect: 'manual' });
        if (res.status > 0) {
          ready = true;
          break;
        }
      } catch {
        // Wait for Next.js listener
      }
      await new Promise((r) => setTimeout(r, 250));
    }
    assert.ok(ready, `Staged Next.js runner failed to start. stderr=${stderr}`);
    await fn({ tmp, baseUrl });
  } finally {
    if (child && !child.killed) {
      child.kill('SIGTERM');
      await new Promise((r) => setTimeout(r, 300));
      if (!child.killed) child.kill('SIGKILL');
    }
    for (const link of links.reverse()) {
      try {
        fs.unlinkSync(link);
      } catch {
        // Ignore cleanup race
      }
    }
    try {
      fs.rmSync(tmp, { recursive: true, force: true });
    } catch {
      // Ignore cleanup race
    }
  }
}

describe('J19 — Dockerfile.web static assets and least-privilege runtime closure', () => {
  it('Dockerfile.web pins node:26.15.1-alpine, runs as manfund, copies public/, and copies only required tools/postgres-readiness', () => {
    const dockerfile = fs.readFileSync(DOCKERFILE_WEB, 'utf8');
    const stages = parseDockerfileStages(dockerfile);
    const builder = stages.find((s) => s.name === 'builder');
    const runner = stages.find((s) => s.name === 'runner');
    assert.ok(builder && runner, 'Expected builder and runner stages');
    assert.equal(builder.base, 'node:26.15.1-alpine');
    assert.equal(runner.base, 'node:26.15.1-alpine');
    assert.equal(runner.user, 'manfund');

    // Builder stage must include tools/postgres-readiness.{mjs,d.mts} (not all of tools/)
    assert.ok(
      builder.copies.some(
        (c) =>
          c.src === 'tools/postgres-readiness.mjs' && c.dst === 'tools/postgres-readiness.mjs',
      ),
      'builder must copy tools/postgres-readiness.mjs',
    );
    assert.ok(
      builder.copies.some(
        (c) =>
          c.src === 'tools/postgres-readiness.d.mts' && c.dst === 'tools/postgres-readiness.d.mts',
      ),
      'builder must copy tools/postgres-readiness.d.mts',
    );
    assert.equal(
      builder.copies.some((c) => c.src === 'tools' || c.src === 'tools/'),
      false,
      'builder must not bulk-copy dev/seed/test scripts from tools/',
    );

    // Runner stage must copy /app/apps/web/public and /app/tools/postgres-readiness.mjs with --chown=manfund:manfund
    const publicCopy = runner.copies.find(
      (c) => c.src === '/app/apps/web/public' && c.dst === '/app/apps/web/public',
    );
    assert.ok(publicCopy, 'runner must copy /app/apps/web/public');
    assert.ok(
      publicCopy.flags.includes('--from=builder'),
      'public copy must come --from=builder',
    );
    assert.ok(
      publicCopy.flags.includes('--chown=manfund:manfund'),
      'public copy must set --chown=manfund:manfund',
    );

    const readinessCopy = runner.copies.find(
      (c) =>
        c.src === '/app/tools/postgres-readiness.mjs' &&
        c.dst === '/app/tools/postgres-readiness.mjs',
    );
    assert.ok(readinessCopy, 'runner must copy /app/tools/postgres-readiness.mjs');
    assert.ok(readinessCopy.flags.includes('--from=builder'));
    assert.ok(readinessCopy.flags.includes('--chown=manfund:manfund'));
    assert.equal(
      runner.copies.some((c) => c.src === '/app/tools' || c.src === '/app/tools/'),
      false,
      'runner must not bulk-copy dev/seed/test scripts from /app/tools',
    );

    // Every static repo-root dependency reachable from apps/web + packages must be covered by runner copies
    const { external: externalDeps, missing } = collectExternalDepsFromWeb();
    assert.deepEqual(missing, [], `Unresolved relative imports from apps/web: ${missing.join(', ')}`);
    assert.deepEqual([...externalDeps.keys()].sort(), ['tools/postgres-readiness.mjs']);
    assert.ok(
      builder.copies.some((c) => c.src === 'clients' && c.dst === './clients'),
      'builder must copy clients for tsc ../../clients/health.mts',
    );
    assert.ok(
      builder.copies.some((c) => c.src === 'openapi' && c.dst === './openapi'),
      'builder must copy openapi',
    );
  });

  it('wires /sw.js registration, updatefound upgrade, manifest/icon links, and proxy exclusions cleanly', () => {
    const offlineBanner = fs.readFileSync(
      path.join(REPO_ROOT, 'apps/web/components/offline-banner.tsx'),
      'utf8',
    );
    assert.match(offlineBanner, /\.register\(\s*'\/sw\.js'\s*,\s*\{\s*scope:\s*'\/'\s*\}\s*\)/);
    assert.match(offlineBanner, /postMessage\(\s*\{\s*type:\s*'SKIP_WAITING'\s*\}\s*\)/);
    assert.match(offlineBanner, /addEventListener\(\s*'updatefound'/);
    assert.match(offlineBanner, /addEventListener\(\s*'statechange'/);
    assert.match(offlineBanner, /removeEventListener\(\s*'updatefound'/);
    assert.match(offlineBanner, /removeEventListener\(\s*'statechange'/);
    assert.match(offlineBanner, /else if \(reg\.installing\)/);
    assert.match(offlineBanner, /purgeServiceWorkerCaches/);

    const layout = fs.readFileSync(path.join(REPO_ROOT, 'apps/web/app/layout.tsx'), 'utf8');
    assert.match(layout, /href="\/manifest\.webmanifest"/);
    assert.match(layout, /href="\/icon\.svg"/);

    const proxy = fs.readFileSync(path.join(REPO_ROOT, 'apps/web/proxy.ts'), 'utf8');
    assert.ok(proxy.includes('sw\\\\.js'), 'proxy.ts matcher must exclude sw.js');
    assert.ok(
      proxy.includes('manifest\\\\.webmanifest'),
      'proxy.ts matcher must exclude manifest.webmanifest',
    );
    assert.ok(proxy.includes('icon\\\\.svg'), 'proxy.ts matcher must exclude icon.svg');
  });

  it('staged Dockerfile.web runner serves /icon.svg, /manifest.webmanifest, and /sw.js with strict headers, handles cache upgrade, and never caches private screens', async () => {
    const dockerfile = fs.readFileSync(DOCKERFILE_WEB, 'utf8');
    const stages = parseDockerfileStages(dockerfile);
    const builder = stages.find((s) => s.name === 'builder');
    const runner = stages.find((s) => s.name === 'runner');
    assert.ok(builder && runner);

    const freshBuild = process.env.J19_FRESH_BUILD === '1';
    let sourceRoot = REPO_ROOT;
    let builderTmp = null;
    let builderLinks = [];
    if (freshBuild) {
      builderTmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mf-j19-builder-'));
      builderLinks = stageCleanBuilderFromDockerfile(builder.copies, builderTmp);
      sourceRoot = builderTmp;
    }

    try {
      // First prove the old Dockerfile.web omission fails (no public/, no tools/postgres-readiness.mjs)
      const preFixTargets = runner.copies.filter(
        (c) =>
          c.src !== '/app/apps/web/public' && c.src !== '/app/tools/postgres-readiness.mjs',
      );
      await withStagedRunner({
        copyTargets: preFixTargets,
        sourceRoot,
        fn: async ({ tmp, baseUrl }) => {
          await assert.rejects(
            () => import(pathToFileURL(path.join(tmp, 'packages/platform/runtime-config.mjs')).href),
            (err) => err?.code === 'ERR_MODULE_NOT_FOUND',
          );
          for (const asset of ['/icon.svg', '/manifest.webmanifest', '/sw.js']) {
            const res = await fetch(`${baseUrl}${asset}`, { redirect: 'manual' });
            assert.equal(res.status, 404, `Expected ${asset} to 404 when public/ is omitted`);
          }
        },
      });

      // Now stage the exact fixed Dockerfile.web runner COPY targets in staging mode
      await withStagedRunner({
        copyTargets: runner.copies,
        sourceRoot,
        extraEnv: {
          MANFUND_MODE: 'staging',
          MANFUND_PUBLIC_ORIGIN: 'https://staging.example.invalid',
          PUBLIC_REALTIME_ORIGIN: 'wss://staging.example.invalid',
          API_INTERNAL_URL: 'http://api:3001',
          REALTIME_INTERNAL_URL: 'http://realtime:3002',
          OIDC_COOKIE_SECRET: 'disposable-j19-test-cookie-secret-0123456789abcdef',
          OIDC_ISSUER: 'https://idp.staging.example.invalid/realms/manfund',
          OIDC_BRIDGE_SECRET: 'disposable-j19-test-bridge-secret-0123456789abcdef',
        },
        fn: async ({ tmp, baseUrl }) => {
        // 1) runtime-config.mjs resolves and executes tools/postgres-readiness.mjs cleanly
        const runtimeCfg = await import(
          pathToFileURL(path.join(tmp, 'packages/platform/runtime-config.mjs')).href
        );
        assert.equal(typeof runtimeCfg.isSandboxEnabled, 'function');
        assert.equal(runtimeCfg.isSandboxEnabled({ MANFUND_MODE: 'staging' }), false);
        assert.equal(runtimeCfg.SCHEMA_COMPATIBILITY.expected, 73);
        const readyCheck = runtimeCfg.createSchemaCompatibleReadiness({
          async connect() {
            return {
              async query(sql) {
                if (/SELECT 1/i.test(sql)) return { rows: [{ ok: 1 }] };
                return { rows: [{ max_version: 73 }] };
              },
              release() {},
            };
          },
        });
        assert.equal(await readyCheck(new AbortController().signal), true);

        // 1b) HEALTHCHECK target /login returns 200 with manifest/icon links and CSP allowing SW
        const loginRes = await fetch(`${baseUrl}/login`, { redirect: 'manual' });
        assert.equal(loginRes.status, 200);
        const loginCsp = loginRes.headers.get('content-security-policy') || '';
        assert.ok(loginCsp.includes("worker-src 'self'"), 'CSP must allow worker-src self');
        assert.ok(loginCsp.includes("manifest-src 'self'"), 'CSP must allow manifest-src self');
        assert.ok(loginCsp.includes("img-src 'self'"), 'CSP must allow img-src self');
        assert.match(loginCsp, /'nonce-[^']+'/);
        const loginHtml = await loginRes.text();
        assert.ok(loginHtml.includes('/manifest.webmanifest'), '/login HTML must link manifest');
        assert.ok(loginHtml.includes('/icon.svg'), '/login HTML must link icon.svg');
        const staticAssetMatch = loginHtml.match(/\/_next\/static\/[^"'\s<>]+\.(?:js|css)/);
        assert.ok(staticAssetMatch, 'Expected at least one /_next/static asset on /login');
        const staticAssetPath = staticAssetMatch[0];
        const staticAssetRes = await fetch(`${baseUrl}${staticAssetPath}`, { redirect: 'manual' });
        assert.equal(staticAssetRes.status, 200);
        assert.match(staticAssetRes.headers.get('cache-control') || '', /immutable/);

        // 2) Verify /icon.svg, /manifest.webmanifest, /sw.js bytes and headers (GET, HEAD, query)
        const iconRes = await fetch(`${baseUrl}/icon.svg`, { redirect: 'manual' });
        assert.equal(iconRes.status, 200);
        assert.equal(iconRes.headers.get('content-type'), 'image/svg+xml');
        assert.equal(iconRes.headers.get('cache-control'), 'public, max-age=0');
        assert.equal(iconRes.headers.get('x-content-type-options'), 'nosniff');
        assert.equal(iconRes.headers.get('set-cookie'), null);
        const iconBody = await iconRes.text();
        assert.equal(iconBody, fs.readFileSync(path.join(PUBLIC_DIR, 'icon.svg'), 'utf8'));
        assert.match(iconBody, /^<svg\b/);
        assert.equal(/<script/i.test(iconBody), false);
        assert.equal(/on\w+=/i.test(iconBody), false);

        const manifestRes = await fetch(`${baseUrl}/manifest.webmanifest`, { redirect: 'manual' });
        assert.equal(manifestRes.status, 200);
        assert.equal(
          manifestRes.headers.get('content-type'),
          'application/manifest+json; charset=utf-8',
        );
        assert.equal(manifestRes.headers.get('cache-control'), 'public, max-age=0');
        assert.equal(manifestRes.headers.get('x-content-type-options'), 'nosniff');
        assert.equal(manifestRes.headers.get('set-cookie'), null);
        const manifestBody = await manifestRes.text();
        assert.equal(
          manifestBody,
          fs.readFileSync(path.join(PUBLIC_DIR, 'manifest.webmanifest'), 'utf8'),
        );
        const manifestJson = JSON.parse(manifestBody);
        assert.equal(manifestJson.start_url, '/');
        assert.equal(manifestJson.scope, '/');
        assert.equal(manifestJson.icons?.[0]?.src, '/icon.svg');
        assert.equal(manifestJson.icons?.[0]?.type, 'image/svg+xml');

        const swRes = await fetch(`${baseUrl}/sw.js`, { redirect: 'manual' });
        assert.equal(swRes.status, 200);
        assert.equal(swRes.headers.get('content-type'), 'application/javascript; charset=UTF-8');
        assert.equal(
          swRes.headers.get('cache-control'),
          'no-cache, no-store, must-revalidate',
        );
        assert.equal(swRes.headers.get('service-worker-allowed'), '/');
        assert.equal(swRes.headers.get('x-content-type-options'), 'nosniff');
        assert.equal(swRes.headers.get('set-cookie'), null);
        const swBody = await swRes.text();
        assert.equal(swBody, fs.readFileSync(path.join(PUBLIC_DIR, 'sw.js'), 'utf8'));

        for (const [assetPath, expectedCt, expectedCc] of [
          ['/icon.svg', 'image/svg+xml', 'public, max-age=0'],
          ['/manifest.webmanifest', 'application/manifest+json; charset=utf-8', 'public, max-age=0'],
          ['/sw.js', 'application/javascript; charset=UTF-8', 'no-cache, no-store, must-revalidate'],
        ]) {
          const headRes = await fetch(`${baseUrl}${assetPath}`, { method: 'HEAD', redirect: 'manual' });
          assert.equal(headRes.status, 200);
          assert.equal(headRes.headers.get('content-type'), expectedCt);
          assert.equal(headRes.headers.get('cache-control'), expectedCc);
          const qRes = await fetch(`${baseUrl}${assetPath}?v=2`, { redirect: 'manual' });
          assert.equal(qRes.status, 200);
          assert.equal(qRes.headers.get('content-type'), expectedCt);
          assert.equal(qRes.headers.get('cache-control'), expectedCc);
        }

        const favRes = await fetch(`${baseUrl}/favicon.ico`, { redirect: 'manual' });
        assert.equal(favRes.status, 404);

        // 3) Verify cache upgrade (v0 + v1 -> v2) using the ACTUAL served sw.js bytes against the staged server
        const upgradedSwBody = swBody.replace(
          "const CACHE_NAME = 'manfund-public-static-v1';",
          "const CACHE_NAME = 'manfund-public-static-v2';",
        );
        assert.notEqual(upgradedSwBody, swBody, 'Expected CACHE_NAME v1 marker in served sw.js');

        const cacheStorage = createMockCacheStorage({
          'manfund-public-static-v0': {
            [`${baseUrl}/icon.svg`]: new Response('stale-v0'),
          },
          'manfund-public-static-v1': {
            [`${baseUrl}/manifest.webmanifest`]: new Response('stale-v1'),
            [`${baseUrl}/vault`]: new Response('must-be-deleted'),
          },
        });

        const sw = loadServiceWorkerFromSource(upgradedSwBody, {
          origin: baseUrl,
          cacheStorage,
          fetchImpl: (input, init) =>
            fetch(typeof input === 'string' ? input : input.url, { ...init, redirect: 'manual' }),
        });

        await sw.dispatch('install');
        const v2Store = cacheStorage.stores.get('manfund-public-static-v2');
        assert.ok(v2Store, 'Expected manfund-public-static-v2 cache to be opened on install');
        assert.ok(v2Store.has(`${baseUrl}/icon.svg`), 'v2 must precache /icon.svg');
        assert.ok(
          v2Store.has(`${baseUrl}/manifest.webmanifest`),
          'v2 must precache /manifest.webmanifest',
        );
        assert.equal(v2Store.has(`${baseUrl}/favicon.ico`), false, 'v2 must not cache 404 favicon');
        assert.ok(
          sw.fetchCalls.every((call) => call.init?.cache === 'no-cache'),
          'install precache must bypass HTTP cache with cache: no-cache',
        );
        assert.ok(
          sw.fetchCalls.every((call) => call.init?.credentials === 'same-origin'),
          'install precache must use credentials: same-origin',
        );

        await sw.dispatch('activate');
        assert.deepEqual(
          [...cacheStorage.stores.keys()],
          ['manfund-public-static-v2'],
          'activate must remove stale v0 and v1 caches and retain only v2',
        );
        assert.equal(sw.getClientsClaimCalls(), 1);

        // Cache hit served from v2 without refetching
        const fetchesBeforeHit = sw.fetchCalls.length;
        const iconHit = await sw.dispatch('fetch', {
          request: { url: `${baseUrl}/icon.svg`, method: 'GET', headers: new Headers() },
        });
        assert.equal(iconHit.intercepted, true);
        assert.equal(iconHit.response.status, 200);
        assert.equal(sw.fetchCalls.length, fetchesBeforeHit);

        // Real /_next/static/* asset is cacheable; traversal to /vault is rejected
        const staticSwHit = await sw.dispatch('fetch', {
          request: { url: `${baseUrl}${staticAssetPath}`, method: 'GET', headers: new Headers() },
        });
        assert.equal(staticSwHit.intercepted, true);
        assert.equal(staticSwHit.response.status, 200);
        assert.ok(v2Store.has(`${baseUrl}${staticAssetPath}`));
        const traversalHit = await sw.dispatch('fetch', {
          request: { url: `${baseUrl}/_next/static/../vault`, method: 'GET', headers: new Headers() },
        });
        assert.equal(traversalHit.intercepted, false);

        // 4) Private / auth / dynamic routes must NEVER be intercepted or cached by served sw.js
        const protectedRedirectRoutes = [
          '/vault',
          '/engagements',
          '/admin/governance',
          '/admin/pilot',
          '/settings/security',
          '/prodops',
        ];
        for (const route of protectedRedirectRoutes) {
          const liveRes = await fetch(`${baseUrl}${route}`, { redirect: 'manual' });
          assert.equal(
            liveRes.status,
            307,
            `Expected unauthenticated ${route} to 307 to /login, got ${liveRes.status}`,
          );
          assert.ok(
            (liveRes.headers.get('location') || '').startsWith('/login?next='),
            `Expected ${route} redirect to /login?next=..., got ${liveRes.headers.get('location')}`,
          );
          const fetchResult = await sw.dispatch('fetch', {
            request: { url: `${baseUrl}${route}`, method: 'GET', headers: new Headers() },
          });
          assert.equal(fetchResult.intercepted, false, `Served sw.js must NOT cache ${route}`);
        }

        const otherNonCacheableRoutes = [
          ['/', 200],
          ['/login', 200],
          ['/transparency', 200],
          ['/studio', 200],
          ['/api/auth/oidc/me', 200],
          ['/api/proxy/sandbox/overview', 404],
          ['/sw.js', 200],
        ];
        for (const [route, expectedStatus] of otherNonCacheableRoutes) {
          const liveRes = await fetch(`${baseUrl}${route}`, { redirect: 'manual' });
          assert.equal(
            liveRes.status,
            expectedStatus,
            `Expected ${route} status ${expectedStatus}, got ${liveRes.status}`,
          );
          const fetchResult = await sw.dispatch('fetch', {
            request: { url: `${baseUrl}${route}`, method: 'GET', headers: new Headers() },
          });
          assert.equal(fetchResult.intercepted, false, `Served sw.js must NOT cache ${route}`);
        }

        // /api/proxy/auth/me without reachable api:3001: fresh build must return 503 API_UNAVAILABLE;
        // pre-J16 cached apps/web/.next returns 500 INVALID_API_PORT (cannot resolve single-label Compose DNS in staging).
        const proxyAuthRes = await fetch(`${baseUrl}/api/proxy/auth/me`, { redirect: 'manual' });
        const proxyAuthJson = await proxyAuthRes.json();
        if (freshBuild) {
          assert.equal(proxyAuthRes.status, 503);
          assert.equal(proxyAuthJson.error, 'API_UNAVAILABLE');
        } else {
          assert.ok(
            (proxyAuthRes.status === 503 && proxyAuthJson.error === 'API_UNAVAILABLE') ||
              (proxyAuthRes.status === 500 && proxyAuthJson.error === 'INVALID_API_PORT'),
            `Unexpected /api/proxy/auth/me response: ${proxyAuthRes.status} ${JSON.stringify(proxyAuthJson)}`,
          );
        }
        const proxySwResult = await sw.dispatch('fetch', {
          request: { url: `${baseUrl}/api/proxy/auth/me`, method: 'GET', headers: new Headers() },
        });
        assert.equal(proxySwResult.intercepted, false, 'Served sw.js must NOT cache /api/proxy/auth/me');

        assert.equal(
          v2Store.size,
          3,
          'v2 cache must contain only /icon.svg, /manifest.webmanifest, and the fetched /_next/static asset',
        );

        // 5) Cross-origin messages ignored; same-origin SKIP_WAITING & PURGE_CACHES work
        await sw.dispatch('message', {
          origin: 'https://evil.example',
          data: { type: 'PURGE_CACHES' },
        });
        assert.equal(cacheStorage.stores.size, 1);

        await sw.dispatch('message', {
          origin: baseUrl,
          data: { type: 'SKIP_WAITING' },
        });
        assert.equal(sw.getSkipWaitingCalls(), 1);

        const replies = [];
        await sw.dispatch('message', {
          origin: baseUrl,
          data: { type: 'PURGE_CACHES' },
          ports: [{ postMessage: (msg) => replies.push(msg) }],
        });
        assert.equal(cacheStorage.stores.size, 0);
        assert.equal(replies.length, 1);
        assert.equal(replies[0].ok, true);
      },
      });
    } finally {
      for (const link of builderLinks.reverse()) {
        try {
          fs.unlinkSync(link);
        } catch {
          // Ignore cleanup race
        }
      }
      if (builderTmp) {
        try {
          fs.rmSync(builderTmp, { recursive: true, force: true });
        } catch {
          // Ignore cleanup race
        }
      }
    }
  });
});
