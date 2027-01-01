import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { appendFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import pg from 'pg';
import { localPostgres } from './local-postgres.mjs';
import {
  computeStableDeliveryRef,
  processNextEmailOutbox,
} from '../packages/hiring/email-outbox-worker.mjs';

test('Batch B drill: pg_dump/pg_restore into second PG19 cluster keeps deleted privacy records unavailable and replay never resends delivered/deleted events', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'manfund-j24-restore-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));

  const source = await localPostgres(t, { auth: true });
  const target = await localPostgres(t, { auth: true });
  t.after(() => source.pool.end());
  t.after(() => target.pool.end());

  const activeId = 'dddd1111-1111-4111-8111-111111111111';
  const deletedId = 'eeee2222-2222-4222-8222-222222222222';
  const activeDraftId = 'ffff3333-3333-4333-8333-333333333333';
  const deletedDraftId = 'ffff4444-4444-4444-8444-444444444444';

  // Seed source cluster: 1 active account, 1 privacy-deleted account (tombstone + TRUST_SUSPENDED),
  // 1 already-delivered outbox event, 1 pending event for deleted account, 1 pending event for active account.
  source.stop();
  source.sql(`
    INSERT INTO mf_identity.account(id, email_normalized, lifecycle_status) VALUES
      ('${activeId}', 'active.restore@example.invalid', 'ACTIVE'),
      ('${deletedId}', 'deleted.restore@example.invalid', 'TRUST_SUSPENDED');

    INSERT INTO mf_identity.draft(id, owner_id, step, title, payload, return_path) VALUES
      ('${activeDraftId}', '${activeId}', 'profile', 'Active Draft', '{"note":"keep"}'::jsonb, '/onboarding'),
      ('${deletedDraftId}', '${deletedId}', 'profile', 'Deleted Draft', '{"note":"erased-account"}'::jsonb, '/onboarding');

    INSERT INTO mf_governance.deletion_tombstone(subject_type, subject_id, reason)
    VALUES ('ACCOUNT', '${deletedId}', 'Privacy erasure before backup');

    INSERT INTO mf_platform.outbox_event(event_id, event_type, payload, status, delivery_ref) VALUES
      ('restore:already-sent', 'APPLICATION_STATUS', jsonb_build_object('recipientId', '${activeId}', 'subject', 'Old', 'summary', 'Sent'), 'SENT', '${computeStableDeliveryRef('restore:already-sent')}'),
      ('restore:deleted-pending', 'VAULT_SECURITY', jsonb_build_object('recipientId', '${deletedId}', 'subject', 'Del', 'summary', 'No send'), 'PENDING', '${computeStableDeliveryRef('restore:deleted-pending')}'),
      ('restore:active-pending', 'INTERVIEW_SCHEDULED', jsonb_build_object('recipientId', '${activeId}', 'subject', 'New', 'summary', 'Send once'), 'PENDING', '${computeStableDeliveryRef('restore:active-pending')}');

    INSERT INTO mf_platform.event_delivery(consumer, event_id, delivery_ref, smtp_message_id, claim_generation)
    VALUES ('mailpit-smtp', 'restore:already-sent', '${computeStableDeliveryRef('restore:already-sent')}', '<orig-pre-backup@local>', 1);
  `);
  const sourceDir = source.sql('SHOW data_directory;').match(/data_directory = "([^"]+)"/)[1];
  appendFileSync(join(sourceDir, 'pg_hba.conf'), 'host manfund_synthetic mf_bootstrap 127.0.0.1/32 trust\n');
  source.start();

  // Save worker role connection info BEFORE dropping/recreating target DB
  const targetWorkerOpts = { ...target.workerPool.options };
  const targetAuthOpts = { ...target.authPool.options };
  target.stop();
  const targetDir = target.sql('SHOW data_directory;').match(/data_directory = "([^"]+)"/)[1];
  appendFileSync(join(targetDir, 'pg_hba.conf'), 'host manfund_synthetic mf_bootstrap 127.0.0.1/32 trust\n');
  target.start();

  const executable = (name) => join(process.env.PG_BIN || '', name);
  const dump = join(root, 'batch-b.dump');
  const pgArgs = (cfg) => ['-h', '127.0.0.1', '-p', String(cfg.port), '-U', 'mf_bootstrap', '-d', 'manfund_synthetic'];

  const rtoStart = Date.now();
  execFileSync(executable('pg_dump'), [...pgArgs(source.authPool.options), '-Fc', '-f', dump], { timeout: 30_000 });

  // Restore into freshly recreated empty target DB
  target.stop();
  target.sql('DROP DATABASE IF EXISTS manfund_synthetic;', { db: 'postgres' });
  target.sql('CREATE DATABASE manfund_synthetic;', { db: 'postgres' });
  target.start();
  execFileSync(executable('pg_restore'), [...pgArgs(targetAuthOpts), '--exit-on-error', dump], { timeout: 30_000 });
  const rtoMs = Date.now() - rtoStart;

  // Verify schema includes v72, FORCE RLS, and deletion tombstone enforcement after restore
  target.stop();
  assert.match(target.sql('SELECT max(version) >= 72 AND EXISTS (SELECT 1 FROM mf_meta.schema_version WHERE version = 72) AS ok FROM mf_meta.schema_version;'), /ok = "t"/);
  assert.match(
    target.sql("SELECT relrowsecurity AND relforcerowsecurity AS ok FROM pg_class WHERE oid = 'mf_hiring.application'::regclass;"),
    /ok = "t"/,
  );
  // Simulate pre-erasure snapshot trying to resurrect deleted account -> apply_deletion_tombstones re-suspends it!
  target.sql(`UPDATE mf_identity.account SET lifecycle_status = 'ACTIVE' WHERE id = '${deletedId}';`);
  assert.match(target.sql('SELECT mf_governance.apply_deletion_tombstones() = 1 AS ok;'), /ok = "t"/);
  assert.match(
    target.sql(`SELECT lifecycle_status = 'TRUST_SUSPENDED' AS ok FROM mf_identity.account WHERE id = '${deletedId}';`),
    /ok = "t"/,
  );
  // Simulate replay forcing already-delivered event back to PENDING
  target.sql("UPDATE mf_platform.outbox_event SET status = 'PENDING', lease_until = NULL WHERE event_id = 'restore:already-sent';");
  target.start();

  // Verify deleted privacy account cannot be resolved via worker or accessed as mf_auth
  const restoredWorkerPool = new pg.Pool({ ...targetWorkerOpts, max: 2 });
  const restoredAuthPool = new pg.Pool({ ...targetAuthOpts, max: 2 });
  t.after(() => restoredWorkerPool.end());
  t.after(() => restoredAuthPool.end());

  // Deleted account's draft table MUST remain inaccessible to mf_auth (42501 least-privilege + FORCE RLS preserved)
  await assert.rejects(
    restoredAuthPool.query('SELECT id FROM mf_identity.draft WHERE id = $1::uuid', [deletedDraftId]),
    { code: '42501' },
  );

  // Drain all 3 events on the restored cluster and assert exact SMTP send behavior
  const sent = [];
  const sink = {
    async sendMail(msg) {
      sent.push(msg);
      return { messageId: `<restored-${sent.length}@local>` };
    },
  };

  const results = [];
  for (let i = 0; i < 4; i += 1) {
    results.push(await processNextEmailOutbox(restoredWorkerPool, sink, { retry: false }));
  }

  const byId = Object.fromEntries(results.filter((r) => r.processed).map((r) => [r.eventId, r]));
  assert.equal(byId['restore:already-sent'].status, 'SENT');
  assert.equal(byId['restore:already-sent'].deduplicated, true, 'Already-delivered event must not be resent on post-restore replay');
  assert.equal(byId['restore:deleted-pending'].status, 'SUPPRESSED');
  assert.equal(byId['restore:deleted-pending'].reason, 'ACCOUNT_DELETED_TOMBSTONE');
  assert.equal(byId['restore:active-pending'].status, 'SENT');
  assert.equal(byId['restore:active-pending'].deduplicated, false);
  assert.equal(sent.length, 1, 'Exactly ONE email (for active pending event) may be sent on post-restore replay');
  assert.equal(sent[0].headers['X-Manfund-Delivery-Ref'], computeStableDeliveryRef('restore:active-pending'));
  console.log(`PASS Batch B restore+privacy-deletion+replay drill RTO=${rtoMs}ms sent=${sent.length}`);
});
