import assert from 'node:assert/strict';
import test from 'node:test';
import { createCluster, fixtureDb, read } from './disposable.mjs';

test('0002_b02_platform migration replays idempotently and enforces append-only audit, concurrency, idempotency and outbox', t => {
  const m1 = read('migrations/0001_bootstrap.sql');
  const m2 = read('migrations/0002_b02_platform.sql');
  const { sql } = createCluster(t);
  const verify = expr => assert.match(sql('SELECT (' + expr + ') AS ok;'), /ok = "t"/);

  sql('CREATE DATABASE manfund_synthetic;', { db: 'postgres' });
  // Premature v2 fails closed without v1
  sql(m2, { error: '42P01' });

  sql(m1);
  // Idempotent replay of v2
  sql(m2);
  sql(m2);
  verify('(SELECT count(*) = 2 AND max(version) = 2 FROM mf_meta.schema_version)');

  // Create restricted runtime role (no UPDATE/DELETE/TRUNCATE on audit_event)
  sql('CREATE ROLE mf_app NOLOGIN;');
  sql('GRANT USAGE ON SCHEMA mf_platform TO mf_app;');
  sql('GRANT SELECT, INSERT ON mf_platform.audit_event TO mf_app;');
  sql('GRANT USAGE, SELECT ON SEQUENCE mf_platform.audit_event_seq_seq TO mf_app;');
  sql('GRANT SELECT, INSERT, UPDATE ON mf_platform.idempotency_key, mf_platform.versioned_record, mf_platform.outbox_event, mf_platform.event_delivery TO mf_app;');

  // MF-164: append allowed, update & delete denied even inside trigger/grants
  sql("SET ROLE mf_app; INSERT INTO mf_platform.audit_event (id, actor_id, scope, action, result, reason, prev_hash, entry_hash) VALUES ('00000000-0000-4000-8000-000000000001','staff_1','case:1','review.decision','HOLD','fixture','0000','1111');");
  sql("SET ROLE mf_app; UPDATE mf_platform.audit_event SET result = 'ALLOW';", { error: '42501' });
  sql("SET ROLE mf_app; DELETE FROM mf_platform.audit_event;", { error: '42501' });
  // Owner/superuser trigger also rejects UPDATE/DELETE
  sql("UPDATE mf_platform.audit_event SET result = 'ALLOW';", { error: '42501' });
  sql("DELETE FROM mf_platform.audit_event;", { error: '42501' });

  // MF-161: duplicate idempotency key rejected by PK
  sql("SET ROLE mf_app; INSERT INTO mf_platform.idempotency_key (actor_id, route, idempotency_key, request_digest, response_status, response_body) VALUES ('u1','POST /offers/accept','op_21','h1',201,'{}'::jsonb);");
  sql("SET ROLE mf_app; INSERT INTO mf_platform.idempotency_key (actor_id, route, idempotency_key, request_digest, response_status, response_body) VALUES ('u1','POST /offers/accept','op_21','h2',201,'{}'::jsonb);", { error: '23505' });

  // MF-162: optimistic concurrency v4 -> v5, second v4 updates 0 rows
  sql("SET ROLE mf_app; INSERT INTO mf_platform.versioned_record (id, version, payload) VALUES ('doc_1', 4, '{}'::jsonb);");
  sql("SET ROLE mf_app; UPDATE mf_platform.versioned_record SET version = version + 1 WHERE id = 'doc_1' AND version = 4;");
  verify("(SELECT version = 5 FROM mf_platform.versioned_record WHERE id = 'doc_1')");
  sql("SET ROLE mf_app; UPDATE mf_platform.versioned_record SET version = version + 1 WHERE id = 'doc_1' AND version = 4;");
  verify("(SELECT version = 5 FROM mf_platform.versioned_record WHERE id = 'doc_1')");

  // MF-167: outbox + unique consumer delivery + poison quarantine
  sql("SET ROLE mf_app; INSERT INTO mf_platform.outbox_event (event_id, event_type, payload) VALUES ('evt_1','offer.issued','{}'::jsonb), ('evt_p','bad','{}'::jsonb);");
  sql("SET ROLE mf_app; INSERT INTO mf_platform.event_delivery (consumer, event_id) VALUES ('workerA','evt_1');");
  sql("SET ROLE mf_app; INSERT INTO mf_platform.event_delivery (consumer, event_id) VALUES ('workerA','evt_1');", { error: '23505' });
  sql("SET ROLE mf_app; UPDATE mf_platform.outbox_event SET status = 'POISON', attempts = 3 WHERE event_id = 'evt_p';");
  sql("SET ROLE mf_app; UPDATE mf_platform.outbox_event SET status = 'INVALID' WHERE event_id = 'evt_p';", { error: '23514' });
  verify("(SELECT count(*) = 1 FROM mf_platform.outbox_event WHERE status = 'PENDING')");
  assert.equal(fixtureDb, 'manfund_synthetic');
});
