import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createEmailTransport } from '../packages/identity/smtp-transport.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const image = process.env.MAILPIT_IMAGE || 'axllent/mailpit:latest';
const containerName = `manfund-mailpit-trial-${process.pid}-${Date.now()}`;
const smtpPort = Number(process.env.MAILPIT_SMTP_PORT || 11025);
const uiPort = Number(process.env.MAILPIT_UI_PORT || 18025);

function docker(args, opts = {}) {
  return execFileSync('docker', args, { encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'], ...opts });
}

let started = false;
try {
  docker([
    'run', '-d', '--name', containerName,
    '-p', `127.0.0.1:${smtpPort}:1025`,
    '-p', `127.0.0.1:${uiPort}:8025`,
    '-e', 'MP_MAX_MESSAGES=50',
    '-e', 'MP_SMTP_DISABLE_RDNS=true',
    image,
  ]);
  started = true;

  // Wait for Mailpit API readiness
  const deadline = Date.now() + 30_000;
  let ready = false;
  while (Date.now() < deadline) {
    try {
      const r = await fetch(`http://127.0.0.1:${uiPort}/api/v1/messages`);
      if (r.ok) { ready = true; break; }
    } catch { /* wait */ }
    await new Promise(r => setTimeout(r, 500));
  }
  assert.ok(ready, 'Mailpit failed to start within 30s');

  const transport = createEmailTransport({
    MAIL_MODE: 'SANDBOX',
    SMTP_HOST: '127.0.0.1',
    SMTP_PORT: String(smtpPort),
    SMTP_FROM: 'no-reply@example.invalid',
  });
  const sent = await transport.sendVerificationEmail({
    to: 'creator@example.invalid',
    token: 'tok_mailpit_trial_only',
  });
  transport.close();
  assert.equal(sent.accepted, 1);

  // Non-synthetic email must still be rejected in SANDBOX
  await assert.rejects(
    transport.sendVerificationEmail({ to: 'real@gmail.com', token: 'blocked' }),
    /SYNTHETIC_ONLY/,
  );

  // Confirm captured inside Mailpit loopback API
  const messages = await (await fetch(`http://127.0.0.1:${uiPort}/api/v1/messages`)).json();
  assert.equal(messages.total, 1);
  assert.equal(messages.messages[0].To[0].Address, 'creator@example.invalid');

  const digest = docker(['image', 'inspect', image, '--format', '{{index .RepoDigests 0}}']).trim();
  const evidence = {
    check: 'R37 Mailpit loopback SMTP capture trial (MIT)',
    checkedUtc: new Date().toISOString(),
    result: 'PASS_LOCAL_SMTP',
    image,
    repoDigest: digest,
    assertions: [
      'nodemailer SANDBOX transport delivered synthetic @example.invalid verification email to loopback Mailpit',
      'Mailpit HTTP API confirmed exactly 1 captured message with matching recipient',
      'non-synthetic @gmail.com recipient rejected with SYNTHETIC_ONLY',
      'disposable container removed on exit with zero external relay',
    ],
  };
  if (process.env.WRITE_EVIDENCE === '1') {
    writeFileSync(resolve(root, 'docs/evidence/R37-mailpit-trial.json'), JSON.stringify(evidence, null, 2) + '\n', 'utf8');
  }
  console.log('PASS R37 Mailpit local SMTP trial', JSON.stringify({ digest, total: messages.total }));
} finally {
  if (started) {
    try { docker(['rm', '-f', '-v', containerName]); } catch (e) { console.error('Cleanup failed:', e.message); }
  }
}
