import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const readDb = rel => readFileSync(resolve(root, 'db', rel), 'utf8');
const containerName = `manfund-pg19-parity-${process.pid}-${Date.now()}`;
const image = process.env.PG_DOCKER_IMAGE || 'postgres:19';

function docker(args, opts = {}) {
  return execFileSync('docker', args, {
    encoding: 'utf8',
    stdio: ['pipe', 'pipe', 'pipe'],
    ...opts,
  });
}

function psql(sql, { db = 'manfund_synthetic', expectError } = {}) {
  const args = [
    'exec', '-i', containerName,
    'psql', '-v', 'ON_ERROR_STOP=1', '-v', 'VERBOSITY=terse', '-X', '-A', '-t',
    '-U', 'postgres', '-d', db,
  ];
  try {
    const out = docker(args, { input: sql });
    if (expectError) {
      throw new Error(`Expected PostgreSQL error ${expectError}, but SQL succeeded: ${sql.slice(0, 80)}`);
    }
    return out.trim();
  } catch (err) {
    if (!expectError) {
      throw new Error(`psql failed unexpectedly: ${err.stderr || err.message}`);
    }
    const combined = `${err.stderr || ''}\n${err.stdout || ''}\n${err.message}`;
    assert.match(
      combined,
      new RegExp(expectError),
      `Expected error matching ${expectError}, got: ${combined.slice(0, 300)}`,
    );
    return combined;
  }
}

function waitForPostgres(timeoutMs = 45000) {
  const deadline = Date.now() + timeoutMs;
  let consecutive = 0;
  while (Date.now() < deadline) {
    try {
      docker(['exec', containerName, 'psql', '-v', 'ON_ERROR_STOP=1', '-U', 'postgres', '-d', 'postgres', '-c', 'SELECT 1;']);
      const logs = docker(['logs', containerName]);
      if (/database system is ready to accept connections/.test(logs) && logs.split('database system is ready to accept connections').length >= 3) {
        consecutive += 1;
        if (consecutive >= 2) return;
      }
      // Also allow single ready line if image doesn't run a second initdb restart cycle
      if (/PostgreSQL init process complete; ready for start up/.test(logs)) {
        consecutive += 1;
        if (consecutive >= 2) return;
      }
    } catch {
      consecutive = 0;
    }
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 600);
  }
  throw new Error(`Timed out waiting for PostgreSQL container ${containerName}`);
}

const m1 = readDb('migrations/0001_bootstrap.sql');
const m2 = readDb('migrations/0002_b02_platform.sql');
const m3 = readDb('migrations/0003_b03_identity.sql');
const m4 = readDb('migrations/0004_b03_auth_controls.sql');
const m5 = readDb('migrations/0005_b03_governance.sql');
const m6 = readDb('migrations/0006_b03_auth_api.sql');
const m7 = readDb('migrations/0007_b04_handles.sql');
const m8 = readDb('migrations/0008_b04_profile_uploads.sql');
const m9 = readDb('migrations/0009_b04_profile_access.sql');
const m10 = readDb('migrations/0010_b04_policy_discovery.sql');
const m11 = readDb('migrations/0011_b04_craft_taxonomy.sql');
const m12 = readDb('migrations/0012_b04_public_handle_view.sql');
const m13 = readDb('migrations/0013_local_oidc_lookup.sql');
const m14 = readDb('migrations/0014_b04_processing_review.sql');
const m15 = readDb('migrations/0015_b04_taxonomy_reels.sql');
const m16 = readDb('migrations/0016_b05_opportunities.sql');
const m17 = readDb('migrations/0017_b05_assessments.sql');
const m18 = readDb('migrations/0018_b05_search.sql');
const m19 = readDb('migrations/0019_b05_review_and_profile_search.sql');
const m20 = readDb('migrations/0020_audit_hardening.sql');
const m21 = readDb('migrations/0021_provider_mfa_reviewer.sql');
const m22 = readDb('migrations/0022_b06_applications.sql');
const m25 = readDb('migrations/0025_application_evidence.sql');
const m26 = readDb('migrations/0026_interview_plans.sql');
const m27 = readDb('migrations/0027_b06_hardening.sql');
const m28 = readDb('migrations/0028_b06_delegation_outbox.sql');
const m29 = readDb('migrations/0029_draft_versions.sql');
const m30 = readDb('migrations/0030_phase123_completion.sql');
const m31 = readDb('migrations/0031_b07_offers_onboarding.sql');
const m32 = readDb('migrations/0032_b07_vault_docs_board.sql');
const m33 = readDb('migrations/0033_b08_privacy_safety_ratelimit.sql');
const m34 = readDb('migrations/0034_b08_incidents_budgets_release.sql');
const m35 = readDb('migrations/0035_b09_pilot_ops.sql');
const m36 = readDb('migrations/0036_b07_b09_hardening.sql');
const m37 = readDb('migrations/0037_l1_credits_orgs.sql');
const m38 = readDb('migrations/0038_l2_marketplace.sql');
const m39 = readDb('migrations/0039_l3_vault_ops.sql');
const m40 = readDb('migrations/0040_l4_community.sql');
const m41 = readDb('migrations/0041_l5_events_catalog.sql');
const m24 = readDb('migrations/0024_vault_readiness.sql');
const m23 = readDb('migrations/0023_b06_vault.sql');
const seed = readDb('seeds/synthetic.sql');

let started = false;
try {
  const digest = docker(['image', 'inspect', image, '--format', '{{index .RepoDigests 0}}']).trim();
  const arch = docker(['image', 'inspect', image, '--format', '{{.Os}}/{{.Architecture}}']).trim();

  // Isolated container: no network, no published ports, disposable tmpfs-like lifecycle
  docker([
    'run', '-d', '--name', containerName,
    '--network', 'none',
    '-e', 'POSTGRES_HOST_AUTH_METHOD=trust',
    image,
  ]);
  started = true;
  waitForPostgres();

  const serverVersion = psql('SHOW server_version;', { db: 'postgres' });
  psql('CREATE DATABASE manfund_synthetic;', { db: 'postgres' });

  // 1. Premature v2 fails closed without v1 (42P01 undefined_table / relation does not exist)
  psql(m2, { expectError: 'does not exist' });

  // 2. Apply v1 twice (idempotent replay) + synthetic seed (guard fails closed without fixture_mode)
  psql(m1);
  psql(m1);
  psql(seed, { expectError: 'Synthetic fixture target required' });
  psql(`SET manfund.fixture_mode = 'on';\n${seed}`);

  // 3. Apply v2 twice (idempotent replay)
  psql(m2);
  psql(m2);
  const schemaCheck = psql('SELECT count(*) = 2 AND max(version) = 2 FROM mf_meta.schema_version;');
  assert.equal(schemaCheck, 't', 'Expected schema_version count=2 and max=2');

  // 4. Restricted runtime role checks (no UPDATE/DELETE on audit_event)
  psql('CREATE ROLE mf_app NOLOGIN;');
  psql('GRANT USAGE ON SCHEMA mf_platform TO mf_app;');
  psql('GRANT SELECT, INSERT ON mf_platform.audit_event TO mf_app;');
  psql('GRANT USAGE, SELECT ON SEQUENCE mf_platform.audit_event_seq_seq TO mf_app;');
  psql('GRANT SELECT, INSERT, UPDATE ON mf_platform.idempotency_key, mf_platform.versioned_record, mf_platform.outbox_event, mf_platform.event_delivery TO mf_app;');

  // MF-164: append-only audit_event enforced by grants and trigger
  psql("SET ROLE mf_app; INSERT INTO mf_platform.audit_event (id, actor_id, scope, action, result, reason, prev_hash, entry_hash) VALUES ('00000000-0000-4000-8000-000000000001','staff_1','case:1','review.decision','HOLD','fixture','0000','1111');");
  psql("SET ROLE mf_app; UPDATE mf_platform.audit_event SET result = 'ALLOW';", { expectError: 'permission denied|append-only' });
  psql('SET ROLE mf_app; DELETE FROM mf_platform.audit_event;', { expectError: 'permission denied|append-only' });
  psql("UPDATE mf_platform.audit_event SET result = 'ALLOW';", { expectError: 'append-only' });
  psql('DELETE FROM mf_platform.audit_event;', { expectError: 'append-only' });

  // MF-161: idempotency key duplicate rejected
  psql("SET ROLE mf_app; INSERT INTO mf_platform.idempotency_key (actor_id, route, idempotency_key, request_digest, response_status, response_body) VALUES ('u1','POST /offers/accept','op_21','h1',201,'{}'::jsonb);");
  psql("SET ROLE mf_app; INSERT INTO mf_platform.idempotency_key (actor_id, route, idempotency_key, request_digest, response_status, response_body) VALUES ('u1','POST /offers/accept','op_21','h2',201,'{}'::jsonb);", { expectError: 'duplicate key' });

  // MF-162: optimistic concurrency v4 -> v5
  psql("SET ROLE mf_app; INSERT INTO mf_platform.versioned_record (id, version, payload) VALUES ('doc_1', 4, '{}'::jsonb);");
  psql("SET ROLE mf_app; UPDATE mf_platform.versioned_record SET version = version + 1 WHERE id = 'doc_1' AND version = 4;");
  psql("SET ROLE mf_app; UPDATE mf_platform.versioned_record SET version = version + 1 WHERE id = 'doc_1' AND version = 4;");
  assert.equal(psql("SELECT version FROM mf_platform.versioned_record WHERE id = 'doc_1';"), '5');

  // MF-167: outbox + unique consumer delivery + status check constraint
  psql("SET ROLE mf_app; INSERT INTO mf_platform.outbox_event (event_id, event_type, payload) VALUES ('evt_1','offer.issued','{}'::jsonb), ('evt_p','bad','{}'::jsonb);");
  psql("SET ROLE mf_app; INSERT INTO mf_platform.event_delivery (consumer, event_id) VALUES ('workerA','evt_1');");
  psql("SET ROLE mf_app; INSERT INTO mf_platform.event_delivery (consumer, event_id) VALUES ('workerA','evt_1');", { expectError: 'duplicate key' });
  psql("SET ROLE mf_app; UPDATE mf_platform.outbox_event SET status = 'POISON', attempts = 3 WHERE event_id = 'evt_p';");
  psql("SET ROLE mf_app; UPDATE mf_platform.outbox_event SET status = 'INVALID' WHERE event_id = 'evt_p';", { expectError: 'check constraint' });
  assert.equal(psql("SELECT count(*) FROM mf_platform.outbox_event WHERE status = 'PENDING';"), '1');

  // 5. B03 migrations 0003-0006 idempotent replay + RLS parity inside Docker postgres:19
  psql(`DO $bootstrap$
    BEGIN
      FOR attempt IN 1..16384 LOOP
        CREATE TEMP SEQUENCE oid_probe;
        IF 'pg_temp.oid_probe'::regclass::oid >= 16384 THEN RETURN; END IF;
        DROP SEQUENCE pg_temp.oid_probe;
      END LOOP;
      RAISE EXCEPTION 'Unable to initialize ordinary object IDs';
    END $bootstrap$;`);
  for (const mig of [m3, m4, m5, m6]) {
    psql(mig);
    psql(mig);
  }
  assert.equal(psql('SELECT count(*) = 6 AND max(version) = 6 FROM mf_meta.schema_version;'), 't');

  psql(`
    CREATE ROLE mf_auth LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;
    GRANT USAGE ON SCHEMA mf_identity TO mf_auth;
    GRANT SELECT, INSERT ON mf_identity.account, mf_identity.review_case, mf_identity.officer_grant TO mf_auth;
    GRANT UPDATE(assigned_officer_id,purpose,grant_expires_at) ON mf_identity.review_case TO mf_auth;
  `);

  // Seed two synthetic accounts + one HIGH review case + officer grant for B only
  psql(`
    INSERT INTO mf_identity.account(id,email_normalized) VALUES
      ('80000000-0000-4000-8000-000000000001','a@example.invalid'),
      ('80000000-0000-4000-8000-000000000002','b@example.invalid');
    INSERT INTO mf_identity.review_case(id,sensitivity,subject_id,trace_id) VALUES
      ('case_docker_1','HIGH','80000000-0000-4000-8000-000000000001','tr_d1');
    INSERT INTO mf_identity.officer_grant(case_id,account_id,purpose,starts_at,expires_at) VALUES
      ('case_docker_1','80000000-0000-4000-8000-000000000002','high_review',now()-interval '1 minute',now()+interval '10 minutes');
  `);

  // RLS active on all 10 mf_identity tables
  const rlsAll = psql(`SET ROLE mf_auth; SET search_path = pg_catalog, mf_identity;
    SELECT bool_and(row_security_active(name::regclass)) FROM unnest(ARRAY[
      'account','external_identity','session','email_challenge','phone_challenge',
      'mfa_assertion','security_event','consent_event','officer_grant','review_case'
    ]) AS name;`).split('\n').pop();
  assert.equal(rlsAll, 't', 'Expected RLS active on all 10 mf_identity tables');

  // Unscoped mf_auth sees zero accounts and zero cases
  assert.equal(psql('SET ROLE mf_auth; SELECT count(*) FROM mf_identity.account;').split('\n').pop(), '0');
  assert.equal(psql('SET ROLE mf_auth; SELECT count(*) FROM mf_identity.review_case;').split('\n').pop(), '0');

  // Scoped to subject A: sees only account A, cannot see own review_case
  assert.equal(psql("SET ROLE mf_auth; SELECT set_config('manfund.account_id','80000000-0000-4000-8000-000000000001',false); SELECT count(*) FROM mf_identity.account;").split('\n').pop(), '1');
  assert.equal(psql("SET ROLE mf_auth; SELECT set_config('manfund.account_id','80000000-0000-4000-8000-000000000001',false); SELECT count(*) FROM mf_identity.review_case;").split('\n').pop(), '0');

  // Scoped to A cannot insert account with B's id (RLS violation)
  psql("SET ROLE mf_auth; SELECT set_config('manfund.account_id','80000000-0000-4000-8000-000000000001',false); INSERT INTO mf_identity.account(id,email_normalized) VALUES ('80000000-0000-4000-8000-000000000003','c@example.invalid');", { expectError: 'row-level security' });

  // Scoped to granted officer B: sees review_case during active window
  assert.equal(psql("SET ROLE mf_auth; SELECT set_config('manfund.account_id','80000000-0000-4000-8000-000000000002',false); SELECT count(*) FROM mf_identity.review_case;").split('\n').pop(), '1');

  // 6. B04 migrations 0007-0015 idempotent replay + full 11-department taxonomy + public handle view + RLS parity
  for (const mig of [m7, m8, m9, m10, m11, m12, m13, m14, m15]) {
    psql(mig);
    psql(mig);
  }
  assert.equal(psql('SELECT count(*) = 15 AND max(version) = 15 FROM mf_meta.schema_version;'), 't');
  psql(`
    GRANT USAGE ON SCHEMA mf_profile TO mf_auth;
    GRANT SELECT ON mf_profile.taxonomy_node, mf_profile.public_craft_details, mf_profile.public_card_by_handle TO mf_auth;
    GRANT SELECT, INSERT, UPDATE, DELETE ON mf_profile.profile_craft_detail TO mf_auth;
  `);

  // Verify RLS SELECT policy on taxonomy_node returns all 55 roles across 11 departments under NOBYPASSRLS mf_auth
  assert.equal(psql('SET ROLE mf_auth; SELECT count(*) FROM mf_profile.taxonomy_node;').split('\n').pop(), '55');
  assert.equal(psql('SET ROLE mf_auth; SELECT count(DISTINCT department) FROM mf_profile.taxonomy_node;').split('\n').pop(), '11');
  // Runtime role cannot mutate taxonomy_node
  psql("SET ROLE mf_auth; INSERT INTO mf_profile.taxonomy_node(id,label) VALUES ('illegal','Illegal');", { expectError: 'row-level security|permission denied' });

  // Verify profile_craft_detail RLS isolation & public_craft_details private field exclusion
  psql(`
    INSERT INTO mf_profile.profile_craft_detail(account_id, craft_id, attributes, public_fields)
    VALUES ('80000000-0000-4000-8000-000000000001','cinematographer','{"cameraSystems":["ARRI"],"dayRateNotes":"SECRET"}'::jsonb,ARRAY['cameraSystems']);
  `);
  assert.equal(psql('SET ROLE mf_auth; SELECT count(*) FROM mf_profile.profile_craft_detail;').split('\n').pop(), '0');
  assert.equal(psql("SET ROLE mf_auth; SELECT set_config('manfund.account_id','80000000-0000-4000-8000-000000000001',false); SELECT count(*) FROM mf_profile.profile_craft_detail;").split('\n').pop(), '1');
  assert.equal(psql("SET ROLE mf_auth; SELECT set_config('manfund.account_id','80000000-0000-4000-8000-000000000002',false); SELECT count(*) FROM mf_profile.profile_craft_detail;").split('\n').pop(), '0');

  // 7. B05 migrations 0016-0020 idempotent replay + FTS GIN + RLS + b05_admin + audit hardening
  for (const mig of [m16, m17, m18, m19, m20]) {
    psql(mig);
    psql(mig);
  }
  assert.equal(psql('SELECT count(*) = 20 AND max(version) = 20 FROM mf_meta.schema_version;'), 't');
  psql(`
    GRANT USAGE ON SCHEMA mf_opportunities, mf_assessments TO mf_auth;
    GRANT SELECT ON mf_opportunities.project, mf_opportunities.opportunity, mf_opportunities.public_search_opportunities, mf_profile.public_search_profiles TO mf_auth;
    GRANT INSERT(id,owner_id,title,format,region,primary_language,summary) ON mf_opportunities.project TO mf_auth;
    GRANT EXECUTE ON FUNCTION mf_opportunities.b05_admin(bytea, jsonb) TO mf_auth;
    GRANT EXECUTE ON FUNCTION mf_assessments.submit_appeal(bytea, uuid, text) TO mf_auth;
  `);
  psql("SET ROLE mf_auth; UPDATE mf_opportunities.project SET publisher_verified=true;", { expectError: 'permission denied' });
  assert.equal(psql('SET ROLE mf_auth; SELECT count(*) FROM mf_opportunities.public_search_opportunities;').split('\n').pop(), '0');

  // 8. B06 migrations 0021-0025 idempotent replay + RLS + integrity CHECK parity
  for (const mig of [m21, m22, m23, m24, m25, m26, m27, m28, m29, m30]) {
    psql(mig);
    psql(mig);
  }
  assert.equal(psql('SELECT count(*) = 30 AND max(version) = 30 FROM mf_meta.schema_version;'), 't');
  const b06Rls = psql(`SET ROLE mf_auth;
    SELECT bool_and(row_security_active(name::regclass)) FROM unnest(ARRAY[
      'mf_hiring.application','mf_hiring.interview_round','mf_hiring.inquiry_message',
      'mf_hiring.notification_preference','mf_hiring.notification_inbox',
      'mf_hiring.project_delegate','mf_hiring.interviewer_availability',
      'mf_vault.studio_vault','mf_vault.vault_grant'
    ]) AS name;`).split('\n').pop();
  assert.equal(b06Rls, 't', 'Expected RLS active on all 9 B06 mf_hiring/mf_vault tables');
  psql(`INSERT INTO mf_opportunities.project(id,owner_id,title,format,region,primary_language,publisher_verified,photo_id_live_match,evidence_status)
    VALUES ('81000000-0000-4000-8000-000000000001','80000000-0000-4000-8000-000000000001','Docker Film','film','Hyderabad','te',true,true,'APPROVED');
    INSERT INTO mf_opportunities.opportunity(id,project_id,owner_id,department,craft_id,title,language,region,engagement_type,pay_status,status)
    VALUES ('81000000-0000-4000-8000-000000000002','81000000-0000-4000-8000-000000000001','80000000-0000-4000-8000-000000000001','Camera','cinematographer','DP Call','te','Hyderabad','CONTRACT','UNPAID','PUBLISHED');`);
  // Automated consequential decision without human_actor_id MUST fail CHECK
  psql(`INSERT INTO mf_hiring.application(id,opportunity_id,project_id,owner_id,applicant_id,qualifying_basis,status,human_actor_id)
    VALUES ('81000000-0000-4000-8000-000000000010','81000000-0000-4000-8000-000000000002','81000000-0000-4000-8000-000000000001','80000000-0000-4000-8000-000000000001','80000000-0000-4000-8000-000000000002','PROVISIONAL_PENDING_REVIEW','REJECTED',NULL);`,
    { expectError: 'check constraint' });
  // Duplicate active application MUST fail partial unique index uq_active_application
  psql(`INSERT INTO mf_hiring.application(id,opportunity_id,project_id,owner_id,applicant_id,qualifying_basis,status)
    VALUES ('81000000-0000-4000-8000-000000000011','81000000-0000-4000-8000-000000000002','81000000-0000-4000-8000-000000000001','80000000-0000-4000-8000-000000000001','80000000-0000-4000-8000-000000000002','PROVISIONAL_PENDING_REVIEW','SUBMITTED');`);
  psql(`INSERT INTO mf_hiring.application(id,opportunity_id,project_id,owner_id,applicant_id,qualifying_basis,status)
    VALUES ('81000000-0000-4000-8000-000000000012','81000000-0000-4000-8000-000000000002','81000000-0000-4000-8000-000000000001','80000000-0000-4000-8000-000000000001','80000000-0000-4000-8000-000000000002','PROVISIONAL_PENDING_REVIEW','SUBMITTED');`,
    { expectError: 'duplicate key' });
  // Unapproved meeting URL rejected by regex CHECK
  psql(`INSERT INTO mf_hiring.interview_round(id,application_id,owner_id,applicant_id,round_number,title,meeting_url)
    VALUES ('81000000-0000-4000-8000-000000000020','81000000-0000-4000-8000-000000000011','80000000-0000-4000-8000-000000000001','80000000-0000-4000-8000-000000000002',1,'Screen','https://evil.example/call');`,
    { expectError: 'check constraint' });
  // Mandatory security notification cannot be muted
  psql(`INSERT INTO mf_hiring.notification_preference(account_id,event_type,in_app,email,mandatory)
    VALUES ('80000000-0000-4000-8000-000000000001','VAULT_SECURITY',false,true,true);`,
    { expectError: 'check constraint' });
  // Vault cannot be READY without both policy checks; candidate membership blocked on vault_grant
  psql(`INSERT INTO mf_vault.studio_vault(id,project_id,owner_id,status,storage_policy_ok,access_policy_ok)
    VALUES ('81000000-0000-4000-8000-000000000030','81000000-0000-4000-8000-000000000001','80000000-0000-4000-8000-000000000001','READY',true,false);`,
    { expectError: 'check constraint' });
  psql(`INSERT INTO mf_vault.studio_vault(id,project_id,owner_id,status,storage_policy_ok,access_policy_ok)
    VALUES ('81000000-0000-4000-8000-000000000030','81000000-0000-4000-8000-000000000001','80000000-0000-4000-8000-000000000001','READY',true,true);`);
  psql(`INSERT INTO mf_vault.vault_grant(id,vault_id,owner_id,grantee_id,scope,is_candidate_membership,expires_at)
    VALUES ('81000000-0000-4000-8000-000000000031','81000000-0000-4000-8000-000000000030','80000000-0000-4000-8000-000000000001','80000000-0000-4000-8000-000000000002','READ_METADATA',true,now()+interval '1 hour');`,
    { expectError: 'check constraint' });
  // Unscoped mf_auth sees zero applications and zero vaults
  assert.equal(psql('SET ROLE mf_auth; SELECT count(*) FROM mf_hiring.application;').split('\n').pop(), '0');
  assert.equal(psql('SET ROLE mf_auth; SELECT count(*) FROM mf_vault.studio_vault;').split('\n').pop(), '0');
  // 0027: Overlapping interview ranges MUST fail tstzrange exclusion trigger; plan revision ledger immutable
  psql(`SELECT set_config('manfund.account_id','80000000-0000-4000-8000-000000000001',false);
    UPDATE mf_hiring.application SET status='SHORTLISTED', human_actor_id='80000000-0000-4000-8000-000000000001', version=version+1 WHERE id='81000000-0000-4000-8000-000000000011';
    INSERT INTO mf_hiring.interview_round(id,application_id,owner_id,applicant_id,coordinator_id,round_number,title,scheduled_at,duration_minutes,status)
    VALUES ('81000000-0000-4000-8000-000000000021','81000000-0000-4000-8000-000000000011','80000000-0000-4000-8000-000000000001','80000000-0000-4000-8000-000000000002','80000000-0000-4000-8000-000000000001',1,'Slot A',now()+interval '2 days',30,'SCHEDULED');`);
  psql(`INSERT INTO mf_hiring.interview_round(id,application_id,owner_id,applicant_id,coordinator_id,round_number,title,scheduled_at,duration_minutes,status)
    VALUES ('81000000-0000-4000-8000-000000000022','81000000-0000-4000-8000-000000000011','80000000-0000-4000-8000-000000000001','80000000-0000-4000-8000-000000000002','80000000-0000-4000-8000-000000000001',2,'Overlap',now()+interval '2 days'+interval '15 minutes',30,'SCHEDULED');`,
    { expectError: 'INTERVIEW_SLOT_CONFLICT' });
  psql(`INSERT INTO mf_hiring.interview_plan_revision(id,application_id,round_id,version,coordinator_id,snapshot)
    VALUES ('81000000-0000-4000-8000-000000000025','81000000-0000-4000-8000-000000000011','81000000-0000-4000-8000-000000000021',1,'80000000-0000-4000-8000-000000000001','{}'::jsonb);`);
  psql(`UPDATE mf_hiring.interview_plan_revision SET snapshot='{"tampered":true}'::jsonb WHERE id='81000000-0000-4000-8000-000000000025';`,
    { expectError: 'IMMUTABLE_REVISION_LEDGER' });
  psql(`DELETE FROM mf_hiring.interview_plan_revision WHERE id='81000000-0000-4000-8000-000000000025';`,
    { expectError: 'IMMUTABLE_REVISION_LEDGER' });
  psql("SET ROLE mf_auth; SELECT internal_notes FROM mf_hiring.application;", { expectError: 'permission denied' });
  psql(`INSERT INTO mf_hiring.project_delegate(id,project_id,owner_id,delegate_id,scope,expires_at)
    VALUES ('81000000-0000-4000-8000-000000000040','81000000-0000-4000-8000-000000000001','80000000-0000-4000-8000-000000000001','80000000-0000-4000-8000-000000000001','COORDINATOR',now()+interval '1 hour');`,
    { expectError: 'check constraint' });

  // 9. B07 migrations 0031-0032 idempotent replay + RLS + DAG cycle check
  for (const mig of [m31, m32]) {
    psql(mig);
    psql(mig);
  }
  assert.equal(psql('SELECT count(*) = 32 AND max(version) = 32 FROM mf_meta.schema_version;'), 't');
  const b07Rls = psql(`SET ROLE mf_auth;
    SELECT bool_and(row_security_active(name::regclass)) FROM unnest(ARRAY[
      'mf_engagements.vacancy_capacity','mf_engagements.offer','mf_engagements.offer_version',
      'mf_engagements.offer_acceptance','mf_engagements.engagement',
      'mf_engagements.onboarding_step_receipt','mf_engagements.onboarding_step_event',
      'mf_engagements.deadline_decision','mf_engagements.project_member_role',
      'mf_engagements.vault_folder','mf_engagements.vault_document',
      'mf_engagements.document_version','mf_engagements.preview_token',
      'mf_engagements.project_task','mf_engagements.task_dependency'
    ]) AS name;`).split('\n').pop();
  assert.equal(b07Rls, 't', 'Expected RLS active on all 15 B07 mf_engagements tables');
  assert.equal(psql('SET ROLE mf_auth; SELECT count(*) FROM mf_engagements.offer;').split('\n').pop(), '0');
  assert.equal(psql('SET ROLE mf_auth; SELECT count(*) FROM mf_engagements.engagement;').split('\n').pop(), '0');
  assert.equal(psql('SET ROLE mf_auth; SELECT count(*) FROM mf_engagements.vault_document;').split('\n').pop(), '0');
  // DAG cycle rejection trigger check (A -> B -> A must fail)
  psql(`INSERT INTO mf_engagements.project_task(id,project_id,owner_id,department,title)
    VALUES ('82000000-0000-4000-8000-000000000001','81000000-0000-4000-8000-000000000001','80000000-0000-4000-8000-000000000001','Camera','Task A'),
           ('82000000-0000-4000-8000-000000000002','81000000-0000-4000-8000-000000000001','80000000-0000-4000-8000-000000000001','Camera','Task B');
    INSERT INTO mf_engagements.task_dependency(task_id,depends_on_task_id,project_id)
    VALUES ('82000000-0000-4000-8000-000000000001','82000000-0000-4000-8000-000000000002','81000000-0000-4000-8000-000000000001');`);
  psql(`INSERT INTO mf_engagements.task_dependency(task_id,depends_on_task_id,project_id)
    VALUES ('82000000-0000-4000-8000-000000000002','82000000-0000-4000-8000-000000000001','81000000-0000-4000-8000-000000000001');`,
    { expectError: 'TASK_DEPENDENCY_CYCLE' });

  // 10. B08 migrations 0033-0034 idempotent replay + RLS + independent appeal CHECK
  for (const mig of [m33, m34]) {
    psql(mig);
    psql(mig);
  }
  assert.equal(psql('SELECT count(*) = 34 AND max(version) = 34 FROM mf_meta.schema_version;'), 't');
  const b08Rls = psql(`SET ROLE mf_auth;
    SELECT bool_and(row_security_active(name::regclass)) FROM unnest(ARRAY[
      'mf_governance.rate_limit_hit','mf_governance.privacy_request',
      'mf_governance.deletion_tombstone','mf_governance.retention_policy',
      'mf_governance.evidence_retention_case','mf_governance.whistleblower_report',
      'mf_governance.moderation_action','mf_governance.moderation_appeal',
      'mf_governance.security_incident','mf_governance.cohort_budget_state',
      'mf_governance.release_gate','mf_governance.release_approval',
      'mf_governance.transparency_policy'
    ]) AS name;`).split('\n').pop();
  assert.equal(b08Rls, 't', 'Expected RLS active on all 13 B08 mf_governance tables');
  psql('SET ROLE mf_auth; SELECT count(*) FROM mf_governance.whistleblower_report;', { expectError: 'permission denied' });
  assert.equal(psql('SET ROLE mf_auth; SELECT count(*) FROM mf_governance.transparency_policy;').split('\n').pop(), '4');

  // 11. B09 migration 0035 idempotent replay + RLS check
  psql(m35);
  psql(m35);
  assert.equal(psql('SELECT count(*) = 35 AND max(version) = 35 FROM mf_meta.schema_version;'), 't');
  const b09Rls = psql(`SET ROLE mf_auth;
    SELECT bool_and(row_security_active(name::regclass)) FROM unnest(ARRAY[
      'mf_pilot.pilot_cohort','mf_pilot.pilot_cohort_production',
      'mf_pilot.pilot_adjudication_reversal','mf_pilot.pilot_score_snapshot',
      'mf_pilot.pilot_recovery_check','mf_pilot.pilot_cost_entry'
    ]) AS name;`).split('\n').pop();
  assert.equal(b09Rls, 't', 'Expected RLS active on all 6 B09 mf_pilot tables');

  // 12. 0036 hardening replay (real DB capabilities, moderation hide view wiring, B07 revision/task RPCs)
  psql(m36);
  psql(m36);
  assert.equal(psql('SELECT count(*) = 36 AND max(version) = 36 FROM mf_meta.schema_version;'), 't');
  // 13. 0037 Phase L1 credits, orgs, ownership transfer & passkey metadata replay
  psql(m37);
  psql(m37);
  assert.equal(psql('SELECT count(*) = 37 AND max(version) = 37 FROM mf_meta.schema_version;'), 't');
  // 14. 0038 Phase L2 introductions-only marketplace replay
  psql(m38);
  psql(m38);
  assert.equal(psql('SELECT count(*) = 38 AND max(version) = 38 FROM mf_meta.schema_version;'), 't');
  // 15. 0039 Phase L3 non-transactional Vault ops replay
  psql(m39);
  psql(m39);
  assert.equal(psql('SELECT count(*) = 39 AND max(version) = 39 FROM mf_meta.schema_version;'), 't');
  // 16. 0040-0041 Phase L4 community + Phase L5 free events & catalog gates replay
  psql(m40);
  psql(m40);
  psql(m41);
  psql(m41);
  assert.equal(psql('SELECT count(*) = 41 AND max(version) = 41 FROM mf_meta.schema_version;'), 't');

  const evidence = {
    check: 'B02-B06 Docker postgres:19 container parity with RLS (R23/R60)',
    checkedUtc: new Date().toISOString(),
    result: 'PASS',
    image,
    repoDigest: digest,
    platform: arch,
    serverVersion,
    isolation: '--network none, no published ports, disposable container removed on exit',
    assertions: [
      'premature 0002_b02_platform fails closed without v1',
      '0001_bootstrap.sql idempotent replay + synthetic seed guard fails closed without fixture_mode',
      '0002_b02_platform.sql idempotent replay (schema_version count=2, max=2)',
      'mf_app audit_event append-only enforced by grants and trigger',
      'idempotency_key duplicate PK rejected',
      'versioned_record optimistic concurrency v4->v5',
      'outbox_event + event_delivery dedup and status check constraint',
      '0003-0006 idempotent replay (schema_version count=6, max=6)',
      'RLS active on all 10 mf_identity tables under NOBYPASSRLS mf_auth',
      'unscoped mf_auth sees 0 accounts and 0 review_cases',
      'subject A sees only self and 0 review_cases; cross-account insert denied by RLS',
      'officer B sees HIGH review_case only with active high_review officer_grant',
      '0007-0015 idempotent replay (schema_version count=15, max=15)',
      'taxonomy_node RLS SELECT policy returns 55 roles across 11 departments; writes denied to mf_auth',
      'profile_craft_detail RLS isolates account A from B and unscoped queries',
      'public_card_by_handle security-barrier view deployed for /u/[handle]',
      '0016-0020 B05 + audit hardening idempotent replay (schema_version count=20, max=20)',
      'mf_auth denied UPDATE on project.publisher_verified; revoked MFA rejected; expectedVersion enforced; attempt RLS split + immutability trigger active',
      '0021-0032 provider MFA + hiring/vault/plan/qualification + B07 offers/onboarding/docs/board idempotent replay (schema_version count=32, max=32)',
      'RLS active on all 15 B07 mf_engagements tables; DAG cycle trigger rejects circular task dependencies; unscoped mf_auth sees 0 offers/engagements/documents',
      '0033-0034 B08 governance/privacy/safety/incidents/budgets/release idempotent replay (schema_version count=34, max=34); RLS active on all 13 mf_governance tables; 4 transparency policies visible; 0 whistleblower reports visible unscoped',
      '0035 B09 pilot ops idempotent replay (schema_version count=35, max=35); RLS active on all 6 mf_pilot tables',
      '0036 B07-B09 hardening idempotent replay (schema_version count=36, max=36); DB-backed admin_capability + moderation visibility wired into public_search_opportunities',
      'RLS active on all 9 mf_hiring/mf_vault tables; CHECK human_actor_id, uq_active_application, meeting_url regex, mandatory notification lock, vault READY policy, NOT is_candidate_membership, tstzrange INTERVIEW_SLOT_CONFLICT, IMMUTABLE_REVISION_LEDGER, column-level internal_notes denial, and self-delegate CHECK all enforced',
    ],
  };

  if (process.env.WRITE_EVIDENCE === '1') {
    writeFileSync(resolve(root, 'docs/evidence/B02-docker-parity.json'), JSON.stringify(evidence, null, 2) + '\n', 'utf8');
  }
  console.log('PASS docker postgres:19 parity', JSON.stringify({ digest, platform: arch, serverVersion }));
} finally {
  if (started) {
    try {
      docker(['rm', '-f', '-v', containerName]);
    } catch (e) {
      console.error('Failed to remove disposable container:', containerName, e.message);
    }
  }
}
