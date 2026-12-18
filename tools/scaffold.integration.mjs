import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:net';

function launch(t, app, args, env, pattern) {
  const child = spawn(process.execPath, args, {
    cwd: new URL('../apps/' + app + '/', import.meta.url),
    env: { ...process.env, NEXT_TELEMETRY_DISABLED: '1', ...env },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  t.after(() => { if (child.exitCode === null) child.kill(); });
  return new Promise((resolve, reject) => {
    let output = '';
    const timer = setTimeout(() => reject(new Error(app + ' startup timeout')), 20000);
    child.once('error', reject);
    child.once('exit', code => {
      clearTimeout(timer);
      reject(new Error(app + ' exited ' + code));
    });
    child.stdout.on('data', chunk => {
      output += chunk;
      const match = output.match(pattern);
      if (match) {
        clearTimeout(timer);
        resolve(match[0]);
      }
    });
  });
}

test('Nest worker boots, closes its application context and exits', () => {
  const out = execFileSync(process.execPath, ['apps/worker/dist/main.js'], { timeout: 10000 });
  assert.match(out.toString(), /Worker startup check passed/);
});

test('loopback API and web expose only public health information', async t => {
  const api = await launch(t, 'api', ['dist/main.js'], { PORT: '0' }, /http:\/\/127\.0\.0\.1:\d+/);
  for (const [path, code, status] of [['live', 200, 'live'], ['ready', 503, 'unavailable']]) {
    const response = await fetch(api + '/api/v1/health/' + path);
    assert.equal(response.status, code);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.deepEqual(await response.json(), { status });
  }
  const write = await fetch(api + '/api/v1/health/ready', { method: 'POST' });
  assert.equal(write.status, 405);
  assert.equal((await fetch(api + '/api/v1/health/debug')).status, 404);
  const socket = createServer().listen(0, '127.0.0.1');
  await once(socket, 'listening');
  const port = socket.address().port;
  await new Promise(resolve => socket.close(resolve));
  await launch(t, 'web', ['node_modules/next/dist/bin/next', 'start', '-H', '127.0.0.1', '-p', String(port)],
    { API_PORT: new URL(api).port }, /Ready in/);
  for (const [lang, label] of [['en', 'Unavailable'], ['te', 'అందుబాటులో లేదు'], ['hi', 'उपलब्ध नहीं']]) {
    const response = await fetch('http://127.0.0.1:' + port + '/?lang=' + lang);
    assert.equal(response.status, 200);
    const html = await response.text();
    assert.ok(html.includes(label));
    assert.doesNotMatch(html, /postgresql:\/\/|DATABASE_URL|Create Next App/);
  }
});
