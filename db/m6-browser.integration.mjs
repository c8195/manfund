import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { resolve } from 'node:path';
import test from 'node:test';
import { Pool } from 'pg';
import { startApi } from '../apps/api/dist/bootstrap.js';
import { startRealtimeGateway } from '../apps/realtime/src/main.mjs';
import { fixtureDb } from './disposable.mjs';
import { localPostgres } from './local-postgres.mjs';

const VALID_PNG_BYTES = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
  0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
  0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01,
  0x08, 0x06, 0x00, 0x00, 0x00, 0x1f, 0x15, 0xc4, 0x89,
]);
const VALID_PNG_SHA256 = createHash('sha256').update(VALID_PNG_BYTES).digest('hex');

async function freePort() {
  const srv = createServer().listen(0, '127.0.0.1');
  await once(srv, 'listening');
  const { port } = srv.address();
  await new Promise(r => srv.close(r));
  return port;
}

test('Milestone M6 two-browser Playwright E2E (/discover, /starter-packs/[slug], /collections/[id], /l/[slug], /embed/post/[id], /oembed, .well-known, OG PNG)', async t => {
  const python = process.env.STUDIO_PYTHON;
  if (!python) {
    t.skip('STUDIO_PYTHON not set');
    return;
  }

  const db = await localPostgres(t, { auth: true });

  const setupPool = new Pool({ ...db.authPool.options, max: 2 });
  setupPool.on('error', () => {});
  let api = await startApi({ port: 0, authPool: setupPool });
  let gateway = null;
  let web = null;
  const prevAllowedOrigins = process.env.REALTIME_ALLOWED_ORIGINS;
  const prevPublicWebOrigin = process.env.PUBLIC_WEB_ORIGIN;

  try {
    const setupAccount = async (subject, email, handle, stageName) => {
      const apiBase = await api.getUrl();
      const call = async (path, body, tok) => {
        const res = await fetch(`${apiBase}/api/v1/${path}`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', ...(tok ? { authorization: `Bearer ${tok}` } : {}) },
          body: JSON.stringify(body),
        });
        const json = await res.json();
        assert.ok(res.ok, `${path} failed (${res.status}): ${JSON.stringify(json)}`);
        return json;
      };

      const reg = await call('auth/register', {
        issuer: 'https://idp.synthetic.invalid/realms/manfund',
        audience: 'manfund-web-synthetic',
        subject,
        email,
      });
      const tok = reg.session.token;
      await call('auth/email/verify', { token: reg.challenge.token }, tok);
      const { code } = await call('auth/otp/issue', { phone: '+910000000091', purpose: 'REGISTRATION' }, tok);
      await call('auth/otp/verify', { code, purpose: 'REGISTRATION' }, tok);
      await call('auth/consent', {
        isAdultConfirmed: true,
        ageYears: 29,
        consents: [
          { purpose: 'terms_of_service', noticeVersion: '2026-12-v1', granted: true },
          { purpose: 'privacy_notice', noticeVersion: '2026-12-v1', granted: true },
        ],
      }, tok);
      await call('profile/handles/reserve', { handle }, tok);
      await call('profile/create', { stageName, bio: `Synthetic M6 browser account ${stageName}` }, tok);
      return { accountId: reg.account.accountId, token: tok, handle };
    };

    const userA = await setupAccount('m6-br-a', 'm6-br-a@example.invalid', 'm6creatora', 'M6 Creator A');
    const userB = await setupAccount('m6-br-b', 'm6-br-b@example.invalid', 'm6memberb', 'M6 Member B');
    const userC = await setupAccount('m6-br-c', 'm6-br-c@example.invalid', 'm6readerc', 'M6 Reader C');

    const clearedPortfolioId = randomUUID();
    const clearedMediaId = randomUUID();
    const janPostId = randomUUID();

    // Seed cleared media, backdated January post (for since:/until:), and WARN/BLOCK/SAFE short links
    await api.close();
    db.stop();
    db.sql(`
      INSERT INTO mf_profile.portfolio_item (id, account_id, title, rights_declared, scan_status, preview_allowed)
      VALUES ('${clearedPortfolioId}', '${userA.accountId}', 'M6 Browser Foley Frame', true, 'CLEAN', true);

      INSERT INTO mf_uploads.media_object (
        id, owner_id, bucket, object_key, original_sha256, derivative_sha256,
        scan_status, metadata_stripped, byte_size, portfolio_id, derivative_bytes
      ) VALUES (
        '${clearedMediaId}', '${userA.accountId}', 'CLEARED', 'm6/browser-foley.png',
        '${VALID_PNG_SHA256}', '${VALID_PNG_SHA256}', 'CLEARED', true, ${VALID_PNG_BYTES.length},
        '${clearedPortfolioId}', decode('${VALID_PNG_BYTES.toString('hex')}', 'hex')
      );

      INSERT INTO mf_community.feed_post (
        id, author_id, post_kind, title, body, visibility, language, tags, hashtags, moderation_state, created_at
      ) VALUES (
        '${janPostId}', '${userB.accountId}', 'UPDATE', 'January Archive Log',
        'January 2026 camera archive log #janarchive', 'PUBLIC', 'en',
        ARRAY['archive'], ARRAY['janarchive'], 'VISIBLE', '2026-01-10T12:00:00Z'
      );

      INSERT INTO mf_platform.short_link (slug, target_url, risk_level, created_by, target_type) VALUES
        ('m6warn', 'https://caution.example.invalid/review', 'WARN', '${userA.accountId}', 'external'),
        ('m6block', 'https://phishing.example.invalid/trap', 'WARN', '${userA.accountId}', 'external'),
        ('m6safe', 'https://manfund.example/docs/lens', 'SAFE', '${userA.accountId}', 'external');
    `);
    db.start();

    api = await startApi({ port: 0, pool: db.pool, authPool: db.authPool });
    const apiBase = await api.getUrl();

    const postAs = async (path, body, tok) => {
      const res = await fetch(`${apiBase}/api/v1/${path}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${tok}` },
        body: JSON.stringify(body),
      });
      const json = await res.json();
      assert.ok(res.ok, `${path} failed (${res.status}): ${JSON.stringify(json)}`);
      return json;
    };

    // User A creates a PUBLIC post with cleared IMAGE attachment, lang='te', tag & hashtag
    const postARes = await postAs('community/feed/posts/create', {
      title: 'Foley Sound Stage Recording',
      body: 'Foley stage optical and sound session #foley #m6trend',
      visibility: 'PUBLIC',
      language: 'te',
      tags: ['soundcraft'],
      attachments: [
        { attachmentKind: 'IMAGE', portfolioItemId: clearedPortfolioId, altText: 'Foley stage frame', sortOrder: 0 },
      ],
    }, userA.token);
    const postAId = postARes.posts[0].id;

    // User B and User C also post #m6trend so it ranks #1 with 3 distinct authors
    await postAs('community/feed/posts/create', {
      body: 'Grip truck boom mic notes #m6trend',
      visibility: 'PUBLIC',
      language: 'en',
    }, userB.token);
    await postAs('community/feed/posts/create', {
      body: 'Sound mixing desk calibration #m6trend',
      visibility: 'PUBLIC',
      language: 'en',
    }, userC.token);

    // User A publishes an article so Collection item picker can find & add an article
    const artRes = await postAs('articles/create', {
      title: 'M6 Browser Sound Essay',
      slug: 'm6-browser-sound-essay',
      summary: 'Detailed studio sound stage guide.',
      bodyMarkdown: '# Sound Essay\n\nStudio acoustics and foley notes.',
      tags: ['soundcraft'],
      status: 'PUBLISHED',
    }, userA.token);
    const articleSlug = artRes.article.slug;

    const apiPort = new URL(apiBase).port;
    const webPort = await freePort();
    const baseUrl = `http://127.0.0.1:${webPort}`;
    process.env.REALTIME_ALLOWED_ORIGINS = `${baseUrl},http://localhost:${webPort}`;
    process.env.PUBLIC_WEB_ORIGIN = baseUrl;

    gateway = await startRealtimeGateway({
      host: '127.0.0.1',
      port: 0,
      allowedOrigins: [baseUrl, `http://localhost:${webPort}`],
      authPool: db.authPool,
      workerPool: db.workerPool,
      pgConfig: {
        host: db.workerPool.options.host,
        port: db.workerPool.options.port,
        database: fixtureDb,
        user: 'mf_processor',
        ssl: false,
      },
      authCheckIntervalMs: 5000,
    });
    const rtPort = gateway.port;

    web = spawn(process.execPath, [
      resolve('apps/web/node_modules/next/dist/bin/next'),
      'start', '-H', '127.0.0.1', '-p', String(webPort),
    ], {
      cwd: resolve('apps/web'),
      env: {
        ...process.env,
        API_PORT: String(apiPort),
        REALTIME_PORT: String(rtPort),
        PUBLIC_WEB_ORIGIN: baseUrl,
        NODE_ENV: 'production',
      },
      stdio: 'pipe',
    });
    let webStderr = '';
    web.stderr.on('data', chunk => { webStderr += chunk.toString(); });

    let ready = false;
    for (let i = 0; i < 45; i += 1) {
      try {
        const r = await fetch(`${baseUrl}/login`);
        if (r.status === 200) {
          ready = true;
          break;
        }
      } catch {
        // retry
      }
      await new Promise(r => setTimeout(r, 300));
    }
    assert.ok(ready, `Next.js server failed to start:\n${webStderr}`);

    const browser = spawn(python, ['-B', resolve('tools/m6-discovery-browser.py')], {
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
      timeout: 240_000,
    });
    browser.stdin.end(JSON.stringify({
      base: baseUrl,
      rtHttp: `http://127.0.0.1:${rtPort}`,
      rtWs: `ws://127.0.0.1:${rtPort}`,
      tokenA: userA.token,
      handleA: userA.handle,
      tokenB: userB.token,
      handleB: userB.handle,
      handleC: userC.handle,
      postAId,
      articleSlug,
      warnSlug: 'm6warn',
      blockSlug: 'm6block',
      safeSlug: 'm6safe',
    }));

    let output = '';
    browser.stdout.on('data', chunk => { output += chunk; });
    browser.stderr.on('data', chunk => { output += chunk; });
    const [code] = await once(browser, 'exit');
    assert.equal(code, 0, `M6 browser E2E failed:\n${output}`);
    assert.match(output, /M6 browser E2E PASS 1280x800/);
    assert.match(output, /M6 browser E2E PASS 375x812/);
  } finally {
    if (prevAllowedOrigins === undefined) delete process.env.REALTIME_ALLOWED_ORIGINS;
    else process.env.REALTIME_ALLOWED_ORIGINS = prevAllowedOrigins;
    if (prevPublicWebOrigin === undefined) delete process.env.PUBLIC_WEB_ORIGIN;
    else process.env.PUBLIC_WEB_ORIGIN = prevPublicWebOrigin;
    if (web) {
      if (web.exitCode === null) {
        if (process.platform === 'win32' && web.pid) {
          spawnSync('taskkill', ['/T', '/F', '/PID', String(web.pid)], { stdio: 'ignore', windowsHide: true });
        } else {
          web.kill('SIGTERM');
        }
        if (web.exitCode === null) await Promise.race([once(web, 'exit'), new Promise(r => setTimeout(r, 3000))]);
      }
      web.stdout?.destroy();
      web.stderr?.destroy();
    }
    if (gateway) await gateway.close();
    await api.close();
  }
});
