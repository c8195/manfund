import assert from 'node:assert/strict';
import test from 'node:test';
import { createCluster, fixtureDb, read } from './disposable.mjs';

test('0008_b04_profile_uploads replays idempotently and enforces taxonomy, safety blocks, upload integrity, and RLS', t => {
  const { sql } = createCluster(t);
  const verify = expr => assert.match(sql('SELECT (' + expr + ') AS ok;'), /ok = "t"/);

  sql('CREATE DATABASE manfund_synthetic;', { db: 'postgres' });
  sql(`DO $bootstrap$
    BEGIN
      FOR attempt IN 1..16384 LOOP
        CREATE TEMP SEQUENCE oid_probe;
        IF 'pg_temp.oid_probe'::regclass::oid >= 16384 THEN RETURN; END IF;
        DROP SEQUENCE pg_temp.oid_probe;
      END LOOP;
      RAISE EXCEPTION 'Unable to initialize ordinary object IDs';
    END $bootstrap$;`);
  for (const mig of [
    '0001_bootstrap',
    '0002_b02_platform',
    '0003_b03_identity',
    '0004_b03_auth_controls',
    '0005_b03_governance',
    '0006_b03_auth_api',
    '0007_b04_handles',
  ]) {
    sql(read(`migrations/${mig}.sql`));
  }

  const m8 = read('migrations/0008_b04_profile_uploads.sql');
  sql(m8);
  sql(m8);
  verify('(SELECT count(*) = 8 AND max(version) = 8 FROM mf_meta.schema_version)');

  sql(`
    INSERT INTO mf_identity.account(id, email_normalized) VALUES
      ('a0000000-0000-4000-8000-000000000001','u1@example.invalid'),
      ('a0000000-0000-4000-8000-000000000002','u2@example.invalid');
    CREATE ROLE mf_b04_app LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;
    GRANT USAGE ON SCHEMA mf_profile, mf_uploads TO mf_b04_app;
    GRANT SELECT, INSERT, UPDATE ON mf_profile.person_profile, mf_profile.portfolio_item, mf_profile.safety_block, mf_profile.taxonomy_node, mf_uploads.media_object TO mf_b04_app;
  `);

  // Self-block forbidden by CHECK
  sql("INSERT INTO mf_profile.safety_block(blocker_id, blocked_id) VALUES ('a0000000-0000-4000-8000-000000000001','a0000000-0000-4000-8000-000000000001');", { error: '23514' });
  // Taxonomy merge successor FK
  sql("INSERT INTO mf_profile.taxonomy_node(id, label, revision) VALUES ('sound_mixer','Production Sound Mixer',1);");
  sql("INSERT INTO mf_profile.taxonomy_node(id, label, revision, retired, successor_id) VALUES ('sound_boom','Boom Operator',2,true,'sound_mixer');");
  // Bad SHA-256 length rejected
  sql("INSERT INTO mf_uploads.media_object(id, owner_id, bucket, object_key, original_sha256, byte_size) VALUES ('b0000000-0000-4000-8000-000000000001','a0000000-0000-4000-8000-000000000001','QUARANTINE','k1','short',100);", { error: '23514' });
  sql("INSERT INTO mf_uploads.media_object(id, owner_id, bucket, object_key, original_sha256, byte_size) VALUES ('b0000000-0000-4000-8000-000000000001','a0000000-0000-4000-8000-000000000001','QUARANTINE','k1',repeat('a',64),100);");

  // RLS enforced under NOBYPASSRLS role
  assert.match(sql("SET ROLE mf_b04_app; SELECT row_security_active('mf_uploads.media_object'::regclass) AS ok;"), /ok = "t"/);
  assert.match(sql("SET ROLE mf_b04_app; SELECT count(*) FROM mf_uploads.media_object;"), /count = "0"/);
  assert.match(sql("SET ROLE mf_b04_app; SELECT set_config('manfund.account_id','a0000000-0000-4000-8000-000000000001',false); SELECT count(*) FROM mf_uploads.media_object;"), /count = "1"/);
  assert.match(sql("SET ROLE mf_b04_app; SELECT set_config('manfund.account_id','a0000000-0000-4000-8000-000000000002',false); SELECT count(*) FROM mf_uploads.media_object;"), /count = "0"/);
  assert.equal(fixtureDb, 'manfund_synthetic');
});
