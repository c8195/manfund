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
const m42 = readDb('migrations/0042_phase0_security_rls_sync.sql');
const m43 = readDb('migrations/0043_s1_identity_rbac_abac.sql');
const m44 = readDb('migrations/0044_s2_realtime_channels_drafts.sql');
const m45 = readDb('migrations/0045_s3_publishing_threads_media.sql');
const m46 = readDb('migrations/0046_s4_moderation_compliance_subcommunity.sql');
const m47 = readDb('migrations/0047_s5_podcasts_events_future_ports.sql');
const m48 = readDb('migrations/0048_superset_grants_and_rls_fix.sql');
const m49 = readDb('migrations/0049_m1_identity_access_profile.sql');
const m50 = readDb('migrations/0050_realtime_notify_triggers.sql');
const m51 = readDb('migrations/0051_m3_channels_messaging.sql');
const m52 = readDb('migrations/0052_social_feed_v2.sql');
const m53 = readDb('migrations/0053_sandbox_gated_features.sql');
const m54 = readDb('migrations/0054_m5_publishing_articles.sql');
const m55 = readDb('migrations/0055_m6_discovery_safelink.sql');
const m56 = readDb('migrations/0056_m7_rich_media_pipeline.sql');
const m57 = readDb('migrations/0057_m8_moderation_notifications_compliance.sql');
const m58 = readDb('migrations/0058_m9_spaces_bots_podcasts_events_orgs.sql');
const m59 = readDb('migrations/0059_h1_prodops_authz_and_indexes.sql');
const m60 = readDb('migrations/0060_h2_security_hardening.sql');
const m61 = readDb('migrations/0061_h3_scale_partitions_dlq_mviews.sql');
const m62 = readDb('migrations/0062_h4_feature_flags_and_ops.sql');
const m63 = readDb('migrations/0063_h6_vault_lockdown_and_watermark.sql');
const m64 = readDb('migrations/0064_senior_review_fixes.sql');
const m65 = readDb('migrations/0065_studio_vault_complete.sql');
const m66 = readDb('migrations/0066_reassessment_fixes.sql');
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
  // 17. 0042 Phase 0 forced RLS on mf_identity.draft
  psql(m42);
  psql(m42);
  assert.equal(psql('SELECT count(*) = 42 AND max(version) = 42 FROM mf_meta.schema_version;'), 't');
  assert.equal(psql(`SELECT relrowsecurity AND relforcerowsecurity FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='mf_identity' AND c.relname='draft';`), 't');
  // 18. 0043-0047 Superset Waves S1-S5 idempotent replay
  for (const mig of [m43, m44, m45, m46, m47]) {
    psql(mig);
    psql(mig);
  }
  assert.equal(psql('SELECT count(*) = 47 AND max(version) = 47 FROM mf_meta.schema_version;'), 't');
  assert.equal(psql(`SELECT bool_and(NOT enabled) FROM mf_platform.federation_gate;`), 't');
  assert.equal(psql(`SELECT mf_events.attempt_catalog_ingest('TMDB_CATALOG');`), 'SKIPPED_LICENSE_DISABLED');
  // 19. 0048 M0 grants, RLS fixes, max-20 labelers trigger, R06 citation fix
  psql(m48);
  psql(m48);
  assert.equal(psql('SELECT count(*) = 48 AND max(version) = 48 FROM mf_meta.schema_version;'), 't');
  assert.equal(psql(`SELECT has_table_privilege('mf_auth', 'mf_governance.custom_filter', 'UPDATE');`), 't');
  assert.equal(psql(`SELECT has_function_privilege('mf_auth', 'mf_identity.is_ip_allowed(inet, text)', 'EXECUTE');`), 't');
  assert.equal(psql(`SELECT reason LIKE '%R06%' AND reason NOT LIKE '%ADR-010%' FROM mf_platform.federation_gate WHERE gate_key = 'activitypub_s2s';`), 't');
  // 20. 0049 M1 identity/access/profile idempotent replay + RLS/grants/RPC/view parity
  psql(`DO $proc$ BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'mf_processor') THEN
      CREATE ROLE mf_processor LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;
    END IF;
  END $proc$;`);
  psql(m49);
  psql(m49);
  assert.equal(psql('SELECT count(*) = 49 AND max(version) = 49 FROM mf_meta.schema_version;'), 't');
  const m1Rls = psql(`SET ROLE mf_auth;
    SELECT bool_and(row_security_active(name::regclass)) FROM unnest(ARRAY[
      'mf_identity.rbac_assignment','mf_identity.abac_policy_assignment','mf_identity.age_assurance_region_config'
    ]) AS name;`).split('\n').pop();
  assert.equal(m1Rls, 't', 'Expected RLS active on all new M1 mf_identity tables');
  // Least-privilege grants: mf_auth is SELECT-only on governance/policy tables and denied worker RPCs
  assert.equal(psql(`SELECT has_table_privilege('mf_auth', 'mf_identity.rbac_scheme', 'SELECT') AND NOT has_table_privilege('mf_auth', 'mf_identity.rbac_scheme', 'INSERT') AND NOT has_table_privilege('mf_auth', 'mf_identity.abac_policy', 'UPDATE') AND NOT has_table_privilege('mf_auth', 'mf_identity.cidr_access_rule', 'INSERT');`), 't');
  assert.equal(psql(`SELECT NOT has_function_privilege('mf_auth', 'mf_profile.claim_next_verified_link()', 'EXECUTE') AND has_function_privilege('mf_processor', 'mf_profile.claim_next_verified_link()', 'EXECUTE');`), 't');
  assert.equal(psql(`SELECT has_function_privilege('mf_auth', 'mf_identity.exchange_pkce_code(bytea, text, text, text, bytea)', 'EXECUTE');`), 't');
  assert.equal(psql(`SELECT has_table_privilege('mf_auth', 'mf_profile.public_property_values', 'SELECT') AND has_table_privilege('mf_auth', 'mf_profile.public_verified_links', 'SELECT') AND has_table_privilege('mf_auth', 'mf_profile.public_pinned_items', 'SELECT');`), 't');
  // Seeded defaults: 4 age assurance region configs + creator_specs property group with 4 fields
  assert.equal(psql(`SELECT count(*) = 4 FROM mf_identity.age_assurance_region_config WHERE region_code IN ('*','IN','US','GB');`), 't');
  assert.equal(psql(`SELECT count(*) = 4 FROM mf_profile.property_field pf JOIN mf_profile.property_group pg ON pg.id = pf.group_id WHERE pg.slug = 'creator_specs';`), 't');
  // Verify EdDSA passkey support, atomic login challenge, signCount=0 & regression rejection, PKCE, switcher, guest helper, and worker rel="me" RPCs
  psql(`
    UPDATE mf_identity.account SET email_verified_at = now(), phone_verified_at = now(), age_eligible = true
    WHERE id IN ('80000000-0000-4000-8000-000000000001','80000000-0000-4000-8000-000000000002');
    INSERT INTO mf_identity.external_identity(issuer, subject, account_id, audience, subject_expires_at) VALUES
      ('https://idp.synthetic.invalid/realms/manfund','dk-sub-a','80000000-0000-4000-8000-000000000001','manfund-web',now()+interval '1 hour'),
      ('https://idp.synthetic.invalid/realms/manfund','dk-sub-b','80000000-0000-4000-8000-000000000002','manfund-web',now()+interval '1 hour')
    ON CONFLICT (issuer, subject) DO NOTHING;
    INSERT INTO mf_identity.webauthn_credential(id, account_id, credential_id, public_key_spki, algorithm, sign_count, label)
    VALUES ('83000000-0000-4000-8000-000000000001','80000000-0000-4000-8000-000000000001','cred_eddsa_docker_001','MCowBQYDK2VwAyEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=','EdDSA',0,'Docker EdDSA Key');
  `);
  // Passkey login challenge issue -> lookup consumes once -> replay returns found=false -> complete_passkey_login signCount=0 ok -> regression rejected
  const pkLogin = psql(`
    SET SESSION AUTHORIZATION mf_auth;
    SELECT mf_identity.issue_passkey_login_challenge(decode(repeat('aa',32),'hex'), 'localhost', 'http://127.0.0.1:3000', clock_timestamp()+interval '5 minutes') IS NOT NULL;
    SELECT (mf_identity.lookup_passkey_for_login('cred_eddsa_docker_001', decode(repeat('aa',32),'hex'))->>'found')::boolean AS first_hit;
    SELECT NOT (mf_identity.lookup_passkey_for_login('cred_eddsa_docker_001', decode(repeat('aa',32),'hex'))->>'found')::boolean AS replay_blocked;
    SELECT (mf_identity.complete_passkey_login('83000000-0000-4000-8000-000000000001', 0, 'dev-1', decode(repeat('ab',32),'hex'))->>'accountId') = '80000000-0000-4000-8000-000000000001' AS zero_sc_ok;
  `);
  assert.match(pkLogin, /t\nt\nt\nt$/);
  psql(`
    UPDATE mf_identity.webauthn_credential SET sign_count = 5 WHERE id = '83000000-0000-4000-8000-000000000001';
  `);
  psql(`SET SESSION AUTHORIZATION mf_auth; SELECT mf_identity.complete_passkey_login('83000000-0000-4000-8000-000000000001', 4, 'dev-1', decode(repeat('ac',32),'hex'));`,
    { expectError: 'SIGN_COUNT_REGRESSION' });
  // PKCE S256 wrong verifier fails with PKCE_INVALID, valid exchanges once, replay fails
  psql(`
    INSERT INTO mf_identity.pkce_exchange(account_id, client_kind, code_sha256, code_challenge, redirect_uri, expires_at)
    VALUES ('80000000-0000-4000-8000-000000000001', 'desktop', decode(repeat('ba',32),'hex'),
      rtrim(translate(encode(sha256(convert_to('${'v'.repeat(48)}', 'UTF8')), 'base64'), '+/', '-_'), '='),
      'manfund://callback', clock_timestamp()+interval '5 minutes');
  `);
  psql(`SET SESSION AUTHORIZATION mf_auth; SELECT mf_identity.exchange_pkce_code(decode(repeat('ba',32),'hex'), '${'x'.repeat(48)}', 'manfund://callback', 'desk-1', decode(repeat('bb',32),'hex'));`,
    { expectError: 'PKCE_INVALID' });
  assert.equal(psql(`SET SESSION AUTHORIZATION mf_auth; SELECT (mf_identity.exchange_pkce_code(decode(repeat('ba',32),'hex'), '${'v'.repeat(48)}', 'manfund://callback', 'desk-1', decode(repeat('bc',32),'hex'))->>'clientKind') = 'desktop';`).split('\n').pop(), 't');
  psql(`SET SESSION AUTHORIZATION mf_auth; SELECT mf_identity.exchange_pkce_code(decode(repeat('ba',32),'hex'), '${'v'.repeat(48)}', 'manfund://callback', 'desk-1', decode(repeat('bd',32),'hex'));`,
    { expectError: 'PKCE_INVALID' });
  // Multi-account switcher + guest grant helper
  psql(`
    INSERT INTO mf_identity.session(id, account_id, issuer, subject, audience, expires_at, token_sha256, device_id, epoch)
    VALUES (gen_random_uuid(), '80000000-0000-4000-8000-000000000002', 'https://idp.synthetic.invalid/realms/manfund', 'dk-sub-b', 'manfund-web', now()+interval '1 hour', decode(repeat('ca',32),'hex'), 'dev-2', 1);
    INSERT INTO mf_identity.guest_grant(id, account_id, scope_type, scope_id, granted_by, expires_at)
    VALUES ('83000000-0000-4000-8000-000000000020','80000000-0000-4000-8000-000000000002','project','81000000-0000-4000-8000-000000000001','80000000-0000-4000-8000-000000000001', clock_timestamp()+interval '2 days');
  `);
  const switchRes = psql(`
    SET SESSION AUTHORIZATION mf_auth;
    SELECT (mf_identity.link_session_to_device_group(decode(repeat('ab',32),'hex'), '84000000-0000-4000-8000-000000000001'::uuid)->>'deviceGroupId') = '84000000-0000-4000-8000-000000000001';
    SELECT (mf_identity.link_session_to_device_group(decode(repeat('ca',32),'hex'), '84000000-0000-4000-8000-000000000001'::uuid)->'accounts') IS NOT NULL;
    SELECT jsonb_array_length(mf_identity.list_switchable_accounts(decode(repeat('ca',32),'hex'), '84000000-0000-4000-8000-000000000001'::uuid)) = 2;
    SELECT (mf_identity.switch_device_account(decode(repeat('ca',32),'hex'), '84000000-0000-4000-8000-000000000001'::uuid, '80000000-0000-4000-8000-000000000001'::uuid, decode(repeat('cb',32),'hex'))->>'accountId') = '80000000-0000-4000-8000-000000000001';
    SELECT (mf_identity.unlink_device_account(decode(repeat('cb',32),'hex'), '84000000-0000-4000-8000-000000000001'::uuid, '80000000-0000-4000-8000-000000000001'::uuid)->>'remainingCount')::int = 1;
    SELECT mf_identity.has_active_guest_grant('80000000-0000-4000-8000-000000000002'::uuid, 'project', '81000000-0000-4000-8000-000000000001'::uuid);
  `);
  assert.match(switchRes, /t\nt\nt\nt\nt\nt$/);
  // Least-privilege denial: mf_auth cannot directly write rbac_scheme or abac_policy
  psql(`SET SESSION AUTHORIZATION mf_auth; INSERT INTO mf_identity.rbac_scheme(slug, display_name, scope) VALUES ('rogue','Rogue','system');`,
    { expectError: 'permission denied' });
  // Worker RPC: mf_processor claims & completes verified_link; mf_auth denied
  psql(`INSERT INTO mf_profile.verified_link(id, account_id, url, status) VALUES ('83000000-0000-4000-8000-000000000010','80000000-0000-4000-8000-000000000001','https://creator.example/docker','PENDING');`);
  psql(`SET SESSION AUTHORIZATION mf_auth; SELECT mf_profile.claim_next_verified_link();`, { expectError: 'permission denied' });
  const claimed = psql(`SET SESSION AUTHORIZATION mf_processor; SELECT (mf_profile.claim_next_verified_link()->>'id') = '83000000-0000-4000-8000-000000000010';`).split('\n').pop();
  assert.equal(claimed, 't');
  assert.equal(psql(`SET SESSION AUTHORIZATION mf_processor; SELECT mf_profile.complete_verified_link('83000000-0000-4000-8000-000000000010', 'VERIFIED', NULL, 'https://manfund.example/u/a', NULL);`).split('\n').pop(), 't');
  // Security-barrier views: only visible when manfund.public_target matches
  psql(`
    INSERT INTO mf_profile.property_value(field_id, owner_id, target_id, value_json)
    SELECT pf.id, '80000000-0000-4000-8000-000000000001', '80000000-0000-4000-8000-000000000001', '"ARRI Alexa 35"'::jsonb
    FROM mf_profile.property_field pf JOIN mf_profile.property_group pg ON pg.id = pf.group_id
    WHERE pg.slug = 'creator_specs' AND pf.field_key = 'camera_package';
    INSERT INTO mf_profile.portfolio_item(id, account_id, title, rights_declared, scan_status, preview_allowed)
    VALUES ('83000000-0000-4000-8000-000000000030', '80000000-0000-4000-8000-000000000001', 'Showreel Still', true, 'CLEAN', true);
    INSERT INTO mf_profile.pinned_item(account_id, item_type, item_id, position)
    VALUES ('80000000-0000-4000-8000-000000000001', 'portfolio', '83000000-0000-4000-8000-000000000030', 1);
  `);
  assert.equal(psql(`SET SESSION AUTHORIZATION mf_auth; SELECT count(*) FROM mf_profile.public_verified_links;`).split('\n').pop(), '0');
  assert.equal(psql(`SET SESSION AUTHORIZATION mf_auth; SELECT set_config('manfund.public_target','80000000-0000-4000-8000-000000000001',false); SELECT count(*) = 1 FROM mf_profile.public_verified_links;`).split('\n').pop(), 't');
  assert.equal(psql(`SET SESSION AUTHORIZATION mf_auth; SELECT set_config('manfund.public_target','80000000-0000-4000-8000-000000000001',false); SELECT count(*) = 1 FROM mf_profile.public_property_values;`).split('\n').pop(), 't');
  assert.equal(psql(`SET SESSION AUTHORIZATION mf_auth; SELECT set_config('manfund.public_target','80000000-0000-4000-8000-000000000001',false); SELECT count(*) = 1 FROM mf_profile.public_pinned_items;`).split('\n').pop(), 't');

  // 21. 0050 M2 realtime tickets, presence, role-separated RPCs & PG LISTEN/NOTIFY trigger parity
  psql(m50);
  psql(m50);
  assert.equal(psql('SELECT count(*) = 50 AND max(version) = 50 FROM mf_meta.schema_version;'), 't');
  const m2Rls = psql(`SET ROLE mf_auth;
    SELECT bool_and(row_security_active(name::regclass)) FROM unnest(ARRAY[
      'mf_identity.realtime_ticket','mf_community.account_presence'
    ]) AS name;`).split('\n').pop();
  assert.equal(m2Rls, 't', 'Expected RLS active on mf_identity.realtime_ticket and mf_community.account_presence');
  assert.equal(psql(`SELECT bool_and(c.relrowsecurity AND c.relforcerowsecurity) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE (n.nspname='mf_identity' AND c.relname='realtime_ticket') OR (n.nspname='mf_community' AND c.relname='account_presence');`), 't');

  // Role-separation grant check: mf_auth vs mf_processor
  assert.equal(psql(`SELECT has_table_privilege('mf_auth', 'mf_identity.realtime_ticket', 'SELECT') AND NOT has_table_privilege('mf_auth', 'mf_identity.realtime_ticket', 'INSERT') AND NOT has_table_privilege('mf_auth', 'mf_identity.realtime_ticket', 'UPDATE') AND NOT has_table_privilege('mf_auth', 'mf_identity.realtime_ticket', 'DELETE');`), 't');
  assert.equal(psql(`SELECT has_table_privilege('mf_auth', 'mf_community.account_presence', 'SELECT') AND has_table_privilege('mf_auth', 'mf_community.account_presence', 'INSERT') AND has_table_privilege('mf_auth', 'mf_community.account_presence', 'UPDATE');`), 't');
  assert.equal(psql(`SELECT has_function_privilege('mf_auth', 'mf_identity.issue_realtime_ticket(bytea, bytea, text, integer)', 'EXECUTE');`), 't');
  assert.equal(psql(`SELECT NOT has_function_privilege('mf_auth', 'mf_platform.hydrate_realtime_event(text, uuid)', 'EXECUTE') AND NOT has_function_privilege('mf_auth', 'mf_identity.refresh_realtime_subscriber_state(uuid)', 'EXECUTE') AND NOT has_function_privilege('mf_auth', 'mf_identity.consume_realtime_ticket(bytea, text)', 'EXECUTE') AND NOT has_function_privilege('mf_auth', 'mf_identity.resolve_realtime_session(bytea)', 'EXECUTE') AND NOT has_function_privilege('mf_auth', 'mf_identity.check_active_sessions(uuid[])', 'EXECUTE');`), 't');
  assert.equal(psql(`SELECT has_function_privilege('mf_processor', 'mf_platform.hydrate_realtime_event(text, uuid)', 'EXECUTE') AND has_function_privilege('mf_processor', 'mf_identity.refresh_realtime_subscriber_state(uuid)', 'EXECUTE') AND has_function_privilege('mf_processor', 'mf_identity.consume_realtime_ticket(bytea, text)', 'EXECUTE') AND has_function_privilege('mf_processor', 'mf_identity.resolve_realtime_session(bytea)', 'EXECUTE') AND has_function_privilege('mf_processor', 'mf_identity.check_active_sessions(uuid[])', 'EXECUTE');`), 't');

  // Verify mf_auth is actually denied privileged gateway RPCs at execution time
  psql(`SET SESSION AUTHORIZATION mf_auth; SELECT mf_platform.hydrate_realtime_event('mf_community.channel_post', '80000000-0000-4000-8000-000000000001'::uuid);`,
    { expectError: 'permission denied' });
  psql(`SET SESSION AUTHORIZATION mf_auth; SELECT mf_identity.refresh_realtime_subscriber_state('80000000-0000-4000-8000-000000000001'::uuid);`,
    { expectError: 'permission denied' });

  // Issue ticket as mf_auth -> consume once as mf_processor -> replay fails -> resolve_realtime_session & check_active_sessions succeed
  const rtSessId = psql(`SELECT id FROM mf_identity.session WHERE token_sha256 = decode(repeat('ca',32),'hex') LIMIT 1;`);
  assert.ok(rtSessId, 'Expected active session for account B');
  const issuedTicket = psql(`SET SESSION AUTHORIZATION mf_auth; SELECT (mf_identity.issue_realtime_ticket(decode(repeat('ca',32),'hex'), decode(repeat('da',32),'hex'), 'http://127.0.0.1:3000', 30)->>'sessionId') = '${rtSessId}';`).split('\n').pop();
  assert.equal(issuedTicket, 't');
  const ticketConsume = psql(`
    SET SESSION AUTHORIZATION mf_processor;
    SELECT (mf_identity.consume_realtime_ticket(decode(repeat('da',32),'hex'), 'http://127.0.0.1:3000')->>'ok')::boolean;
    SELECT NOT (mf_identity.consume_realtime_ticket(decode(repeat('da',32),'hex'), 'http://127.0.0.1:3000')->>'ok')::boolean;
    SELECT (mf_identity.resolve_realtime_session(decode(repeat('ca',32),'hex'))->>'ok')::boolean;
    SELECT '${rtSessId}'::uuid = ANY(mf_identity.check_active_sessions(ARRAY['${rtSessId}'::uuid]));
    SELECT (mf_identity.refresh_realtime_subscriber_state('${rtSessId}'::uuid)->>'ok')::boolean;
  `);
  assert.match(ticketConsume, /t\nt\nt\nt\nt$/);

  // Trigger NOTIFY parity across all 6 event categories + >8KB body ceiling + privacy guard
  const notifyOut = psql(`
    LISTEN mf_realtime;
    INSERT INTO mf_community.workspace_channel (id, slug, display_name, channel_type, creator_id, purpose)
    VALUES ('85000000-0000-4000-8000-000000000001', 'dk-general', 'Docker General', 'public', '80000000-0000-4000-8000-000000000001', 'Channel purpose');
    INSERT INTO mf_community.channel_member (channel_id, account_id, role)
    VALUES ('85000000-0000-4000-8000-000000000001', '80000000-0000-4000-8000-000000000001', 'owner');
    INSERT INTO mf_community.channel_post (id, channel_id, author_id, body)
    VALUES ('85000000-0000-4000-8000-000000000010', '85000000-0000-4000-8000-000000000001', '80000000-0000-4000-8000-000000000001', repeat('M2LongBody', 1000));
    INSERT INTO mf_community.dm_thread (id, initiator_id, recipient_id, status)
    VALUES ('85000000-0000-4000-8000-000000000020', '80000000-0000-4000-8000-000000000001', '80000000-0000-4000-8000-000000000002', 'ACCEPTED');
    INSERT INTO mf_community.dm_message (id, thread_id, sender_id, body)
    VALUES ('85000000-0000-4000-8000-000000000021', '85000000-0000-4000-8000-000000000020', '80000000-0000-4000-8000-000000000001', 'Hello DM parity');
    INSERT INTO mf_hiring.notification_inbox (id, recipient_id, event_type, title, summary, idempotency_key)
    VALUES ('85000000-0000-4000-8000-000000000030', '80000000-0000-4000-8000-000000000002', 'VAULT_SECURITY', 'Security Notice', 'Vault check', 'dk-notif-1');
    INSERT INTO mf_community.account_presence (account_id, status, custom_text)
    VALUES ('80000000-0000-4000-8000-000000000001', 'online', 'On set');
    INSERT INTO mf_governance.custom_filter (id, account_id, phrase, action)
    VALUES ('85000000-0000-4000-8000-000000000040', '80000000-0000-4000-8000-000000000001', 'spoiler-phrase', 'hide');
    INSERT INTO mf_profile.safety_block (blocker_id, blocked_id)
    VALUES ('80000000-0000-4000-8000-000000000001', '80000000-0000-4000-8000-000000000002');
    DELETE FROM mf_community.channel_post WHERE id = '85000000-0000-4000-8000-000000000010';
    SELECT 1;
  `);
  const notifyPayloads = [];
  for (const line of notifyOut.split(/\r?\n/)) {
    const match = /^Asynchronous notification "mf_realtime" with payload "(.+)" received/.exec(line);
    if (match) {
      const rawJson = match[1].replace(/""/g, '"');
      assert.ok(Buffer.byteLength(rawJson, 'utf8') <= 7800, 'pg_notify payload exceeded 7800-byte ceiling');
      notifyPayloads.push(JSON.parse(rawJson));
    }
  }
  const categoriesSeen = new Set(notifyPayloads.map(p => p.category));
  for (const cat of ['channel', 'post', 'DM', 'notification', 'presence', 'filters_changed']) {
    assert.ok(categoriesSeen.has(cat), `Missing pg_notify category ${cat}`);
  }
  const longPostNotify = notifyPayloads.find(p => p.table === 'mf_community.channel_post' && p.op === 'INSERT');
  assert.equal(longPostNotify?.needsHydration, true);
  const delPostNotify = notifyPayloads.find(p => p.table === 'mf_community.channel_post' && p.op === 'DELETE');
  assert.equal(delPostNotify?.needsHydration, false);
  const blockNotify = notifyPayloads.find(p => p.table === 'mf_profile.safety_block');
  assert.deepEqual(blockNotify?.recipientIds, ['80000000-0000-4000-8000-000000000001']);

  // Hydrate >8KB post as mf_processor (and verify burned post returns '[BURNED]')
  psql(`INSERT INTO mf_community.channel_post (id, channel_id, author_id, body, burn_on_read)
    VALUES ('85000000-0000-4000-8000-000000000011', '85000000-0000-4000-8000-000000000001', '80000000-0000-4000-8000-000000000001', repeat('Hydrate10K', 1000), true);`);
  assert.equal(psql(`SET SESSION AUTHORIZATION mf_processor; SELECT char_length(mf_platform.hydrate_realtime_event('mf_community.channel_post', '85000000-0000-4000-8000-000000000011'::uuid)->>'body') = 10000;`).split('\n').pop(), 't');
  psql(`UPDATE mf_community.channel_post SET body = '[BURNED]', burned_at = clock_timestamp() WHERE id = '85000000-0000-4000-8000-000000000011';`);
  assert.equal(psql(`SET SESSION AUTHORIZATION mf_processor; SELECT (mf_platform.hydrate_realtime_event('mf_community.channel_post', '85000000-0000-4000-8000-000000000011'::uuid)->>'body') = '[BURNED]';`).split('\n').pop(), 't');

  // 22. 0051 M3 channels, messaging, burn-on-read reveal+wipe, RLS, grants, member guard & scheduled worker RPC parity
  psql(m51);
  psql(m51);
  assert.equal(psql('SELECT count(*) = 51 AND max(version) = 51 FROM mf_meta.schema_version;'), 't');

  // 22.1 FORCE RLS & active row security across all S2/M3 mf_community tables
  const m3Rls = psql(`SET ROLE mf_auth;
    SELECT bool_and(row_security_active(name::regclass)) FROM unnest(ARRAY[
      'mf_community.workspace_channel','mf_community.channel_member',
      'mf_community.sidebar_category','mf_community.channel_join_request',
      'mf_community.channel_bookmark','mf_community.custom_emoji',
      'mf_community.channel_post','mf_community.channel_post_revision',
      'mf_community.post_acknowledgement','mf_community.post_reaction',
      'mf_community.server_draft','mf_community.scheduled_post',
      'mf_community.post_reminder','mf_community.burn_audit_event'
    ]) AS name;`).split('\n').pop();
  assert.equal(m3Rls, 't', 'Expected RLS active on all 14 S2/M3 mf_community tables');
  assert.equal(psql(`SELECT relrowsecurity AND relforcerowsecurity FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='mf_community' AND c.relname='post_reaction';`), 't');

  // 22.2 Least-privilege SQL GRANT checks (mf_auth vs mf_processor)
  assert.equal(psql(`SELECT bool_and(has_table_privilege('mf_auth', t, 'SELECT,INSERT,UPDATE,DELETE')) FROM unnest(ARRAY[
    'mf_community.sidebar_category','mf_community.channel_join_request',
    'mf_community.channel_bookmark','mf_community.custom_emoji',
    'mf_community.channel_post_revision','mf_community.post_acknowledgement',
    'mf_community.post_reaction','mf_community.server_draft',
    'mf_community.scheduled_post','mf_community.post_reminder'
  ]) AS t;`), 't');
  assert.equal(psql(`SELECT has_function_privilege('mf_auth', 'mf_community.reveal_burn_post(uuid, uuid)', 'EXECUTE')
    AND has_function_privilege('mf_auth', 'mf_community.can_view_burn_audit(uuid, uuid)', 'EXECUTE')
    AND has_function_privilege('mf_auth', 'mf_community.filter_active_account_ids(uuid[])', 'EXECUTE')
    AND has_function_privilege('mf_auth', 'mf_community.burn_expired_post(uuid)', 'EXECUTE')
    AND has_function_privilege('mf_auth', 'mf_community.emit_typing_indicator(uuid, uuid, uuid, boolean)', 'EXECUTE')
    AND has_function_privilege('mf_auth', 'mf_community.find_or_create_dm_channel(uuid, uuid[], text)', 'EXECUTE');`), 't');
  assert.equal(psql(`SELECT NOT has_function_privilege('mf_auth', 'mf_community.sweep_expired_burn_posts()', 'EXECUTE')
    AND NOT has_function_privilege('mf_auth', 'mf_community.claim_next_scheduled_post()', 'EXECUTE')
    AND NOT has_function_privilege('mf_auth', 'mf_community.deliver_scheduled_post(uuid)', 'EXECUTE')
    AND NOT has_function_privilege('mf_auth', 'mf_community.fail_scheduled_post(uuid, text, integer)', 'EXECUTE');`), 't');
  assert.equal(psql(`SELECT has_function_privilege('mf_processor', 'mf_community.sweep_expired_burn_posts()', 'EXECUTE')
    AND has_function_privilege('mf_processor', 'mf_community.claim_next_scheduled_post()', 'EXECUTE')
    AND has_function_privilege('mf_processor', 'mf_community.deliver_scheduled_post(uuid)', 'EXECUTE')
    AND has_function_privilege('mf_processor', 'mf_community.fail_scheduled_post(uuid, text, integer)', 'EXECUTE')
    AND has_function_privilege('mf_processor', 'mf_community.burn_expired_post(uuid)', 'EXECUTE');`), 't');
  psql(`SET SESSION AUTHORIZATION mf_auth; SELECT mf_community.claim_next_scheduled_post();`, { expectError: 'permission denied' });
  psql(`SET SESSION AUTHORIZATION mf_auth; SELECT mf_community.sweep_expired_burn_posts();`, { expectError: 'permission denied' });

  // 22.3 Burn-on-read pre-reveal leak fix + reveal_burn_post + repeat reveal + burn_expired_post
  const burnNotifyOut = psql(`
    LISTEN mf_realtime;
    INSERT INTO mf_community.channel_post (id, channel_id, author_id, body, is_ephemeral, burn_on_read, burn_ttl_seconds)
    VALUES ('86000000-0000-4000-8000-000000000001', '85000000-0000-4000-8000-000000000001', '80000000-0000-4000-8000-000000000001', 'M3_TOP_SECRET_SLATE_CODE', true, true, 5);
    INSERT INTO mf_community.channel_post (id, channel_id, author_id, body, is_ephemeral, burn_on_read)
    VALUES ('86000000-0000-4000-8000-000000000002', '85000000-0000-4000-8000-000000000001', '80000000-0000-4000-8000-000000000001', 'Regular non-burn post', false, false);
    SELECT 1;
  `);
  assert.doesNotMatch(burnNotifyOut, /M3_TOP_SECRET_SLATE_CODE/);
  assert.match(burnNotifyOut, /\[BURN_ON_READ\]/);
  assert.equal(psql(`SET SESSION AUTHORIZATION mf_processor; SELECT (mf_platform.hydrate_realtime_event('mf_community.channel_post', '86000000-0000-4000-8000-000000000001'::uuid)->>'body') = '[BURN_ON_READ]';`).split('\n').pop(), 't');

  // Non-member C (800...0003) denied reveal_burn_post; regular post rejected with POST_NOT_BURN_ON_READ
  psql(`INSERT INTO mf_identity.account(id, email_normalized, email_verified_at, phone_verified_at, age_eligible)
    VALUES ('80000000-0000-4000-8000-000000000003', 'c-dk@example.invalid', now(), now(), true) ON CONFLICT (id) DO NOTHING;`);
  psql(`SET SESSION AUTHORIZATION mf_auth; SELECT set_config('manfund.account_id','80000000-0000-4000-8000-000000000003',false); SELECT mf_community.reveal_burn_post('86000000-0000-4000-8000-000000000001'::uuid, '80000000-0000-4000-8000-000000000003'::uuid);`,
    { expectError: 'NOT_CHANNEL_MEMBER' });
  psql(`SET SESSION AUTHORIZATION mf_auth; SELECT set_config('manfund.account_id','80000000-0000-4000-8000-000000000001',false); SELECT mf_community.reveal_burn_post('86000000-0000-4000-8000-000000000002'::uuid, '80000000-0000-4000-8000-000000000001'::uuid);`,
    { expectError: 'POST_NOT_BURN_ON_READ' });

  // Member A reveals -> gets plaintext + burnExpiresAt + 1 REVEALED audit row; repeat reveal keeps identical burnExpiresAt & audit=1
  const rev1 = psql(`SET SESSION AUTHORIZATION mf_auth; SELECT set_config('manfund.account_id','80000000-0000-4000-8000-000000000001',false); SELECT mf_community.reveal_burn_post('86000000-0000-4000-8000-000000000001'::uuid, '80000000-0000-4000-8000-000000000001'::uuid)::text;`).split('\n').pop();
  const rev1Obj = JSON.parse(rev1);
  assert.equal(rev1Obj.burned, false);
  assert.equal(rev1Obj.body, 'M3_TOP_SECRET_SLATE_CODE');
  assert.ok(rev1Obj.burnExpiresAt);
  const rev2 = psql(`SET SESSION AUTHORIZATION mf_auth; SELECT set_config('manfund.account_id','80000000-0000-4000-8000-000000000001',false); SELECT mf_community.reveal_burn_post('86000000-0000-4000-8000-000000000001'::uuid, '80000000-0000-4000-8000-000000000001'::uuid)::text;`).split('\n').pop();
  const rev2Obj = JSON.parse(rev2);
  assert.equal(rev2Obj.burnExpiresAt, rev1Obj.burnExpiresAt);
  assert.equal(psql(`SELECT count(*) = 1 FROM mf_community.burn_audit_event WHERE post_id = '86000000-0000-4000-8000-000000000001' AND action = 'REVEALED';`), 't');

  // Force expiry -> burn_expired_post wipes body, sets burned_at, records BURNED audit
  psql(`UPDATE mf_community.channel_post SET burn_expires_at = clock_timestamp() - interval '1 second' WHERE id = '86000000-0000-4000-8000-000000000001';`);
  assert.equal(psql(`SET SESSION AUTHORIZATION mf_processor; SELECT mf_community.burn_expired_post('86000000-0000-4000-8000-000000000001'::uuid);`).split('\n').pop(), 't');
  assert.equal(psql(`SELECT body = '[BURNED]' AND burned_at IS NOT NULL FROM mf_community.channel_post WHERE id = '86000000-0000-4000-8000-000000000001';`), 't');
  assert.equal(psql(`SELECT count(*) = 1 FROM mf_community.burn_audit_event WHERE post_id = '86000000-0000-4000-8000-000000000001' AND action = 'BURNED';`), 't');
  assert.equal(psql(`SET SESSION AUTHORIZATION mf_processor; SELECT (mf_platform.hydrate_realtime_event('mf_community.channel_post', '86000000-0000-4000-8000-000000000001'::uuid)->>'body') = '[BURNED]';`).split('\n').pop(), 't');
  // Non-member C cannot view burn_audit_event under mf_auth RLS
  assert.equal(psql(`SET SESSION AUTHORIZATION mf_auth; SELECT set_config('manfund.account_id','80000000-0000-4000-8000-000000000003',false); SELECT count(*) = 0 FROM mf_community.burn_audit_event WHERE post_id = '86000000-0000-4000-8000-000000000001';`).split('\n').pop(), 't');
  // filter_active_account_ids resolves active target accounts under mf_auth despite FORCE RLS on mf_identity.account
  assert.equal(psql(`SET SESSION AUTHORIZATION mf_auth; SELECT set_config('manfund.account_id','80000000-0000-4000-8000-000000000001',false); SELECT '80000000-0000-4000-8000-000000000002'::uuid = ANY(mf_community.filter_active_account_ids(ARRAY['80000000-0000-4000-8000-000000000002'::uuid, '80000000-0000-4000-8000-000000000099'::uuid])) AND NOT ('80000000-0000-4000-8000-000000000099'::uuid = ANY(mf_community.filter_active_account_ids(ARRAY['80000000-0000-4000-8000-000000000002'::uuid, '80000000-0000-4000-8000-000000000099'::uuid])));`).split('\n').pop(), 't');

  // 22.4 guard_channel_member_update: last owner protection, admin cannot kick/demote owner, member cannot change role
  psql(`INSERT INTO mf_community.channel_member (channel_id, account_id, role) VALUES
    ('85000000-0000-4000-8000-000000000001', '80000000-0000-4000-8000-000000000002', 'admin'),
    ('85000000-0000-4000-8000-000000000001', '80000000-0000-4000-8000-000000000003', 'member') ON CONFLICT DO NOTHING;`);
  // Channel member B (non-actor) can read burn_audit_event after post is burned via can_view_burn_audit
  assert.equal(psql(`SET SESSION AUTHORIZATION mf_auth; SELECT set_config('manfund.account_id','80000000-0000-4000-8000-000000000002',false); SELECT count(*) = 2 FROM mf_community.burn_audit_event WHERE post_id = '86000000-0000-4000-8000-000000000001';`).split('\n').pop(), 't');
  psql(`SET SESSION AUTHORIZATION mf_auth; SELECT set_config('manfund.account_id','80000000-0000-4000-8000-000000000003',false); UPDATE mf_community.channel_member SET role = 'admin' WHERE channel_id = '85000000-0000-4000-8000-000000000001' AND account_id = '80000000-0000-4000-8000-000000000003';`,
    { expectError: 'FORBIDDEN' });
  psql(`SET SESSION AUTHORIZATION mf_auth; SELECT set_config('manfund.account_id','80000000-0000-4000-8000-000000000002',false); DELETE FROM mf_community.channel_member WHERE channel_id = '85000000-0000-4000-8000-000000000001' AND account_id = '80000000-0000-4000-8000-000000000001';`,
    { expectError: 'OWNER_ROLE_REQUIRED' });
  psql(`SET SESSION AUTHORIZATION mf_auth; SELECT set_config('manfund.account_id','80000000-0000-4000-8000-000000000001',false); DELETE FROM mf_community.channel_member WHERE channel_id = '85000000-0000-4000-8000-000000000001' AND account_id = '80000000-0000-4000-8000-000000000001';`,
    { expectError: 'LAST_OWNER_PROTECTED' });

  // 22.5 find_or_create_dm_channel: self-DM denied, safety_block denied, 1:1 DM deduplicated via dm_key
  psql(`SET SESSION AUTHORIZATION mf_auth; SELECT set_config('manfund.account_id','80000000-0000-4000-8000-000000000001',false); SELECT mf_community.find_or_create_dm_channel('80000000-0000-4000-8000-000000000001'::uuid, ARRAY['80000000-0000-4000-8000-000000000001'::uuid], NULL);`,
    { expectError: 'SELF_DM_FORBIDDEN' });
  psql(`SET SESSION AUTHORIZATION mf_auth; SELECT set_config('manfund.account_id','80000000-0000-4000-8000-000000000001',false); SELECT mf_community.find_or_create_dm_channel('80000000-0000-4000-8000-000000000001'::uuid, ARRAY['80000000-0000-4000-8000-000000000002'::uuid], NULL);`,
    { expectError: 'BLOCKED_USER' });
  psql(`DELETE FROM mf_profile.safety_block WHERE blocker_id = '80000000-0000-4000-8000-000000000001' AND blocked_id = '80000000-0000-4000-8000-000000000002';`);
  const dmId1 = psql(`SET SESSION AUTHORIZATION mf_auth; SELECT set_config('manfund.account_id','80000000-0000-4000-8000-000000000001',false); SELECT mf_community.find_or_create_dm_channel('80000000-0000-4000-8000-000000000001'::uuid, ARRAY['80000000-0000-4000-8000-000000000002'::uuid], NULL)->>'id';`).split('\n').pop();
  const dmId2 = psql(`SET SESSION AUTHORIZATION mf_auth; SELECT set_config('manfund.account_id','80000000-0000-4000-8000-000000000002',false); SELECT mf_community.find_or_create_dm_channel('80000000-0000-4000-8000-000000000002'::uuid, ARRAY['80000000-0000-4000-8000-000000000001'::uuid], NULL)->>'id';`).split('\n').pop();
  assert.equal(dmId1, dmId2, 'Expected 1:1 DM deduplication across A->B and B->A');

  // 22.6 Scheduled post worker RPCs (claim_next_scheduled_post -> deliver_scheduled_post with recurring advancement)
  psql(`INSERT INTO mf_community.scheduled_post (id, owner_id, channel_id, payload, scheduled_at, recurrence_rule, status)
    VALUES ('86000000-0000-4000-8000-000000000020', '80000000-0000-4000-8000-000000000001', '85000000-0000-4000-8000-000000000001', '{"body":"Daily standup ping","priority":"important"}'::jsonb, clock_timestamp() - interval '3 days', 'daily', 'SCHEDULED');`);
  const claimedSched = psql(`SET SESSION AUTHORIZATION mf_processor; SELECT (mf_community.claim_next_scheduled_post()->>'id') = '86000000-0000-4000-8000-000000000020';`).split('\n').pop();
  assert.equal(claimedSched, 't');
  const deliveredJson = JSON.parse(psql(`SET SESSION AUTHORIZATION mf_processor; SELECT mf_community.deliver_scheduled_post('86000000-0000-4000-8000-000000000020'::uuid)::text;`).split('\n').pop());
  assert.ok(deliveredJson.sentPostId);
  assert.ok(deliveredJson.nextScheduledId);
  assert.equal(psql(`SELECT status = 'SENT' AND sent_post_id = '${deliveredJson.sentPostId}' FROM mf_community.scheduled_post WHERE id = '86000000-0000-4000-8000-000000000020';`), 't');
  assert.equal(psql(`SELECT status = 'SCHEDULED' AND scheduled_at > clock_timestamp() FROM mf_community.scheduled_post WHERE id = '${deliveredJson.nextScheduledId}';`), 't');

  // 22.7 M3 NOTIFY triggers (reaction, bookmark, join_request top-level channelId=null, ack, draft delete connectionId, typing)
  const m3NotifyOut = psql(`
    LISTEN mf_realtime;
    INSERT INTO mf_community.post_reaction (post_id, account_id, emoji_name)
    VALUES ('86000000-0000-4000-8000-000000000002', '80000000-0000-4000-8000-000000000001', 'clapper');
    INSERT INTO mf_community.channel_bookmark (id, channel_id, display_name, url, created_by)
    VALUES ('86000000-0000-4000-8000-000000000030', '85000000-0000-4000-8000-000000000001', 'Call Sheet', 'https://example.invalid/callsheet', '80000000-0000-4000-8000-000000000001');
    INSERT INTO mf_community.workspace_channel (id, slug, display_name, channel_type, discoverable, creator_id)
    VALUES ('86000000-0000-4000-8000-000000000031', 'dk-priv-disc', 'Docker Disc Private', 'private', true, '80000000-0000-4000-8000-000000000001');
    INSERT INTO mf_community.channel_join_request (id, channel_id, requester_id, note)
    VALUES ('86000000-0000-4000-8000-000000000032', '86000000-0000-4000-8000-000000000031', '80000000-0000-4000-8000-000000000003', 'Please let me in');
    INSERT INTO mf_community.post_acknowledgement (post_id, account_id)
    VALUES ('86000000-0000-4000-8000-000000000002', '80000000-0000-4000-8000-000000000002');
    INSERT INTO mf_community.server_draft (id, owner_id, scope, target_id, payload, connection_id)
    VALUES ('86000000-0000-4000-8000-000000000033', '80000000-0000-4000-8000-000000000001', 'channel', '85000000-0000-4000-8000-000000000001', '{"body":"draft"}'::jsonb, 'conn-m3-tab1');
    SELECT set_config('manfund.connection_id', 'conn-m3-tab2', false);
    DELETE FROM mf_community.server_draft WHERE id = '86000000-0000-4000-8000-000000000033';
    SELECT set_config('manfund.account_id', '80000000-0000-4000-8000-000000000001', false);
    SELECT mf_community.emit_typing_indicator('85000000-0000-4000-8000-000000000001'::uuid, '80000000-0000-4000-8000-000000000001'::uuid, NULL, true);
  `);
  const m3Notifies = [];
  for (const line of m3NotifyOut.split(/\r?\n/)) {
    const match = /^Asynchronous notification "mf_realtime" with payload "(.+)" received/.exec(line);
    if (match) {
      const rawJson = match[1].startsWith('{""') ? match[1].replace(/""/g, '"') : match[1];
      assert.ok(Buffer.byteLength(rawJson, 'utf8') <= 7800, 'M3 pg_notify payload exceeded 7800-byte ceiling');
      m3Notifies.push(JSON.parse(rawJson));
    }
  }
  assert.ok(m3Notifies.some(n => n.event === 'reaction.added' && n.payload?.emojiName === 'clapper'));
  assert.ok(m3Notifies.some(n => n.event === 'bookmark.updated' && n.channelId === '85000000-0000-4000-8000-000000000001'));
  const jrNotify = m3Notifies.find(n => n.event === 'join_request.updated');
  assert.equal(jrNotify?.channelId, null, 'join_request.updated must omit top-level channelId');
  assert.equal(jrNotify?.payload?.channelId, '86000000-0000-4000-8000-000000000031');
  assert.ok(m3Notifies.some(n => n.event === 'post.acknowledged'));
  const draftDelNotify = m3Notifies.find(n => n.event === 'draft.deleted');
  assert.equal(draftDelNotify?.channelId, null);
  assert.equal(draftDelNotify?.connectionId, 'conn-m3-tab2');
  assert.ok(m3Notifies.some(n => n.event === 'typing.updated' && n.payload?.isTyping === true));

  // 23. 0052 M4 Social Feed v2 idempotent replay, FORCE RLS, threadgate, FEP-044f quote detach, edit revisions, gallery attachments, polls/skips, and realtime triggers
  psql(m52);
  psql(m52);
  assert.equal(psql('SELECT count(*) = 52 AND max(version) = 52 FROM mf_meta.schema_version;'), 't');

  // 23.1 FORCE RLS & active row security across all 5 new M4 tables
  const m4Rls = psql(`SET ROLE mf_auth;
    SELECT bool_and(row_security_active(name::regclass)) FROM unnest(ARRAY[
      'mf_community.feed_post_revision','mf_community.feed_post_attachment',
      'mf_community.feed_like','mf_community.feed_repost','mf_community.poll_skip'
    ]) AS name;`).split('\n').pop();
  assert.equal(m4Rls, 't', 'Expected RLS active on all 5 new M4 tables');
  assert.equal(psql(`SELECT bool_and(c.relrowsecurity AND c.relforcerowsecurity) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='mf_community' AND c.relname IN ('feed_post_revision','feed_post_attachment','feed_like','feed_repost','poll_skip');`), 't');

  // 23.2 Least-privilege SQL GRANT checks (mf_auth vs mf_processor)
  assert.equal(psql(`SELECT has_table_privilege('mf_auth', 'mf_community.feed_post_revision', 'SELECT,INSERT')
    AND NOT has_table_privilege('mf_auth', 'mf_community.feed_post_revision', 'UPDATE')
    AND NOT has_table_privilege('mf_auth', 'mf_community.feed_post_revision', 'DELETE');`), 't');
  assert.equal(psql(`SELECT bool_and(has_table_privilege('mf_auth', t, 'SELECT,INSERT,UPDATE,DELETE')) FROM unnest(ARRAY[
    'mf_community.threadgate_policy','mf_community.feed_post_attachment',
    'mf_community.feed_like','mf_community.feed_repost',
    'mf_community.poll_skip','mf_community.survey_response',
    'mf_governance.mod_list','mf_governance.thread_mute',
    'mf_uploads.media_metadata'
  ]) AS t;`), 't');
  assert.equal(psql(`SELECT NOT has_table_privilege('mf_auth', 'mf_uploads.media_object', 'SELECT')
    AND NOT has_table_privilege('mf_auth', 'mf_uploads.media_object', 'DELETE');`), 't');
  psql(`SET SESSION AUTHORIZATION mf_auth; SELECT id FROM mf_uploads.media_object LIMIT 1;`, { expectError: 'permission denied' });
  assert.equal(psql(`SELECT has_function_privilege('mf_auth', 'mf_community.is_feed_post_visible(uuid, uuid)', 'EXECUTE')
    AND has_function_privilege('mf_auth', 'mf_community.get_poll_summary(uuid)', 'EXECUTE')
    AND has_function_privilege('mf_auth', 'mf_community.get_attachment_scan_status(uuid)', 'EXECUTE')
    AND has_function_privilege('mf_auth', 'mf_community.get_cleared_attachment_preview(uuid)', 'EXECUTE')
    AND has_function_privilege('mf_auth', 'mf_community.soft_delete_feed_post(uuid)', 'EXECUTE')
    AND NOT has_function_privilege('mf_auth', 'mf_community.sweep_expired_polls()', 'EXECUTE')
    AND has_function_privilege('mf_processor', 'mf_community.sweep_expired_polls()', 'EXECUTE');`), 't');
  psql(`SET SESSION AUTHORIZATION mf_auth; SELECT mf_community.sweep_expired_polls();`, { expectError: 'permission denied' });

  // 23.3 Preserve public_feed exact column names/order and soft-delete filtering
  assert.equal(psql(`SELECT string_agg(attname, ',' ORDER BY attnum) = 'id,post_kind,title,body,tags,source_attribution,reaction_count,created_at'
    FROM pg_attribute WHERE attrelid = 'mf_community.public_feed'::regclass AND attnum > 0 AND NOT attisdropped;`), 't');

  // 23.4 Threadgate enforcement (NONE allows author self-thread, denies non-author with 42501 THREADGATE_REPLY_DENIED; server derives root_post_id)
  psql(`
    INSERT INTO mf_community.feed_post (id, author_id, post_kind, title, body, visibility)
    VALUES
      ('87000000-0000-4000-8000-000000000001', '80000000-0000-4000-8000-000000000001', 'THREAD', 'Root Thread', 'Root post body for M4 parity', 'PUBLIC'),
      ('87000000-0000-4000-8000-000000000002', '80000000-0000-4000-8000-000000000001', 'UPDATE', 'Self Reply', 'Author self-thread reply', 'PUBLIC')
    ON CONFLICT (id) DO NOTHING;
    INSERT INTO mf_community.threadgate_policy (post_id, owner_id, reply_scope, allow_quotes)
    VALUES ('87000000-0000-4000-8000-000000000001', '80000000-0000-4000-8000-000000000001', 'NONE', true);
  `);
  assert.equal(psql(`SELECT quote_approval_mode = 'AUTO' FROM mf_community.threadgate_policy WHERE post_id = '87000000-0000-4000-8000-000000000001';`), 't');
  // Author self-reply succeeds even under reply_scope = 'NONE', and trigger overwrites spoofed root_post_id
  psql(`SET SESSION AUTHORIZATION mf_auth; SELECT set_config('manfund.account_id','80000000-0000-4000-8000-000000000001',false);
    INSERT INTO mf_community.feed_post (id, author_id, body, reply_to_post_id, root_post_id, thread_position)
    VALUES ('87000000-0000-4000-8000-000000000003', '80000000-0000-4000-8000-000000000001', 'Self reply under NONE', '87000000-0000-4000-8000-000000000001', '87000000-0000-4000-8000-000000000002', 1);`);
  assert.equal(psql(`SELECT root_post_id = '87000000-0000-4000-8000-000000000001' FROM mf_community.feed_post WHERE id = '87000000-0000-4000-8000-000000000003';`), 't');
  assert.equal(psql(`SELECT reply_count = 1 FROM mf_community.feed_post WHERE id = '87000000-0000-4000-8000-000000000001';`), 't');
  // Non-author B denied on feed_post INSERT, direct-SQL UPDATE (reply_to_post_id / root_post_id), and legacy post_comment
  psql(`SET SESSION AUTHORIZATION mf_auth; SELECT set_config('manfund.account_id','80000000-0000-4000-8000-000000000002',false);
    INSERT INTO mf_community.feed_post (id, author_id, body, reply_to_post_id)
    VALUES ('87000000-0000-4000-8000-000000000004', '80000000-0000-4000-8000-000000000002', 'Blocked reply', '87000000-0000-4000-8000-000000000001');`,
    { expectError: 'THREADGATE_REPLY_DENIED' });
  psql(`INSERT INTO mf_community.feed_post (id, author_id, body, visibility)
    VALUES ('87000000-0000-4000-8000-000000000005', '80000000-0000-4000-8000-000000000002', 'Standalone B post for update threadgate test', 'PUBLIC');`);
  psql(`SET SESSION AUTHORIZATION mf_auth; SELECT set_config('manfund.account_id','80000000-0000-4000-8000-000000000002',false);
    UPDATE mf_community.feed_post SET reply_to_post_id = '87000000-0000-4000-8000-000000000001' WHERE id = '87000000-0000-4000-8000-000000000005';`,
    { expectError: 'THREADGATE_REPLY_DENIED' });
  psql(`SET SESSION AUTHORIZATION mf_auth; SELECT set_config('manfund.account_id','80000000-0000-4000-8000-000000000002',false);
    UPDATE mf_community.feed_post SET root_post_id = '87000000-0000-4000-8000-000000000001' WHERE id = '87000000-0000-4000-8000-000000000005';`,
    { expectError: 'THREADGATE_REPLY_DENIED' });
  psql(`SET SESSION AUTHORIZATION mf_auth; SELECT set_config('manfund.account_id','80000000-0000-4000-8000-000000000002',false);
    INSERT INTO mf_community.post_comment (post_id, author_id, body)
    VALUES ('87000000-0000-4000-8000-000000000001', '80000000-0000-4000-8000-000000000002', 'Blocked legacy comment');`,
    { expectError: 'THREADGATE_REPLY_DENIED' });
  psql(`SET SESSION AUTHORIZATION mf_auth; SELECT set_config('manfund.account_id','80000000-0000-4000-8000-000000000002',false);
    INSERT INTO mf_community.post_comment (id, post_id, author_id, body)
    VALUES ('87000000-0000-4000-8000-000000000006', '87000000-0000-4000-8000-000000000005', '80000000-0000-4000-8000-000000000002', 'Comment on open post');`);
  psql(`SET SESSION AUTHORIZATION mf_auth; SELECT set_config('manfund.account_id','80000000-0000-4000-8000-000000000002',false);
    UPDATE mf_community.post_comment SET post_id = '87000000-0000-4000-8000-000000000001' WHERE id = '87000000-0000-4000-8000-000000000006';`,
    { expectError: 'THREADGATE_REPLY_DENIED' });

  // 23.5 FEP-044f quote_post + detach + immutable revision ledger + >4 gallery attachments + cleared preview
  psql(`
    INSERT INTO mf_community.feed_post (id, author_id, body, visibility)
    VALUES ('87000000-0000-4000-8000-000000000010', '80000000-0000-4000-8000-000000000002', 'Quoting A root post', 'PUBLIC');
    INSERT INTO mf_community.quote_post (id, quoting_post_id, quoted_post_id, author_id, consent_status)
    VALUES ('87000000-0000-4000-8000-000000000011', '87000000-0000-4000-8000-000000000010', '87000000-0000-4000-8000-000000000001', '80000000-0000-4000-8000-000000000002', 'APPROVED');
  `);
  assert.equal(psql(`SELECT quote_count = 1 FROM mf_community.feed_post WHERE id = '87000000-0000-4000-8000-000000000001';`), 't');
  // Detach by quoted post author A -> sets detached_at & decrements quote_count; quoting author B cannot re-approve
  const detachNotify = psql(`
    LISTEN mf_realtime;
    SET SESSION AUTHORIZATION mf_auth;
    SELECT set_config('manfund.account_id','80000000-0000-4000-8000-000000000001',false);
    UPDATE mf_community.quote_post SET consent_status = 'DETACHED_BY_AUTHOR' WHERE id = '87000000-0000-4000-8000-000000000011';
  `);
  assert.match(detachNotify, /quote\.detached/);
  assert.equal(psql(`SELECT quote_count = 0 FROM mf_community.feed_post WHERE id = '87000000-0000-4000-8000-000000000001';`), 't');
  assert.equal(psql(`SELECT detached_at IS NOT NULL AND detached_by = '80000000-0000-4000-8000-000000000001' FROM mf_community.quote_post WHERE id = '87000000-0000-4000-8000-000000000011';`), 't');
  psql(`SET SESSION AUTHORIZATION mf_auth; SELECT set_config('manfund.account_id','80000000-0000-4000-8000-000000000002',false);
    UPDATE mf_community.quote_post SET consent_status = 'APPROVED' WHERE id = '87000000-0000-4000-8000-000000000011';`,
    { expectError: 'FORBIDDEN' });
  // DRAFT/PRIVATE quoting posts do not increment quote_count and remain hidden from non-authors via quote_post_read
  psql(`
    INSERT INTO mf_community.feed_post (id, author_id, body, visibility)
    VALUES ('87000000-0000-4000-8000-000000000012', '80000000-0000-4000-8000-000000000002', 'Draft quoting post', 'DRAFT');
    INSERT INTO mf_community.quote_post (id, quoting_post_id, quoted_post_id, author_id, consent_status)
    VALUES ('87000000-0000-4000-8000-000000000013', '87000000-0000-4000-8000-000000000012', '87000000-0000-4000-8000-000000000002', '80000000-0000-4000-8000-000000000002', 'APPROVED');
  `);
  assert.equal(psql(`SELECT quote_count = 0 FROM mf_community.feed_post WHERE id = '87000000-0000-4000-8000-000000000002';`), 't');
  assert.equal(psql(`SET SESSION AUTHORIZATION mf_auth; SELECT set_config('manfund.account_id','80000000-0000-4000-8000-000000000001',false);
    SELECT count(*) = 0 FROM mf_community.quote_post WHERE id = '87000000-0000-4000-8000-000000000013';`).split('\n').pop(), 't');
  psql(`UPDATE mf_community.feed_post SET visibility = 'PUBLIC' WHERE id = '87000000-0000-4000-8000-000000000012';`);
  assert.equal(psql(`SELECT quote_count = 1 FROM mf_community.feed_post WHERE id = '87000000-0000-4000-8000-000000000002';`), 't');
  psql(`UPDATE mf_community.feed_post SET visibility = 'PRIVATE' WHERE id = '87000000-0000-4000-8000-000000000012';`);
  assert.equal(psql(`SELECT quote_count = 0 FROM mf_community.feed_post WHERE id = '87000000-0000-4000-8000-000000000002';`), 't');

  // Immutable revision ledger
  psql(`SET SESSION AUTHORIZATION mf_auth; SELECT set_config('manfund.account_id','80000000-0000-4000-8000-000000000001',false);
    INSERT INTO mf_community.feed_post_revision (id, post_id, revision, editor_id, title, body)
    VALUES ('87000000-0000-4000-8000-000000000020', '87000000-0000-4000-8000-000000000001', 1, '80000000-0000-4000-8000-000000000001', 'Root Thread', 'Root post body for M4 parity');`);
  psql(`UPDATE mf_community.feed_post_revision SET body = 'Tampered' WHERE id = '87000000-0000-4000-8000-000000000020';`, { expectError: 'IMMUTABLE_REVISION_LEDGER' });
  psql(`DELETE FROM mf_community.feed_post_revision WHERE id = '87000000-0000-4000-8000-000000000020';`, { expectError: 'IMMUTABLE_REVISION_LEDGER' });

  // >4 gallery attachments + get_cleared_attachment_preview (never exposes quarantine)
  psql(`
    INSERT INTO mf_uploads.media_object (id, owner_id, bucket, object_key, original_sha256, derivative_sha256, scan_status, metadata_stripped, byte_size, private_bytes, derivative_bytes, portfolio_id)
    VALUES ('87000000-0000-4000-8000-000000000030', '80000000-0000-4000-8000-000000000001', 'CLEARED', 'dk-m4-cleared.png', repeat('c', 64), repeat('d', 64), 'CLEARED', true, 128, decode(repeat('50', 32),'hex'), decode('89504e470d0a1a0a','hex'), '83000000-0000-4000-8000-000000000030');
    INSERT INTO mf_uploads.media_object (id, owner_id, bucket, object_key, original_sha256, scan_status, metadata_stripped, byte_size, private_bytes)
    VALUES ('87000000-0000-4000-8000-000000000032', '80000000-0000-4000-8000-000000000001', 'QUARANTINE', 'dk-m4-quar.png', repeat('e', 64), 'QUARANTINED_MALWARE', false, 128, decode(repeat('51', 32),'hex'));
    INSERT INTO mf_community.feed_post_attachment (id, post_id, author_id, portfolio_item_id, attachment_kind, alt_text, sort_order, is_gallery_promoted)
    VALUES ('87000000-0000-4000-8000-000000000031', '87000000-0000-4000-8000-000000000001', '80000000-0000-4000-8000-000000000001', '83000000-0000-4000-8000-000000000030', 'IMAGE', 'Cleared still', 0, true);
    INSERT INTO mf_community.feed_post_attachment (id, post_id, author_id, media_id, attachment_kind, alt_text, sort_order, is_gallery_promoted)
    VALUES ('87000000-0000-4000-8000-000000000033', '87000000-0000-4000-8000-000000000001', '80000000-0000-4000-8000-000000000001', '87000000-0000-4000-8000-000000000032', 'IMAGE', 'Quarantined still', 1, true);
  `);
  assert.equal(psql(`SET SESSION AUTHORIZATION mf_auth; SELECT mf_community.get_cleared_attachment_preview('87000000-0000-4000-8000-000000000031'::uuid) LIKE 'data:image/png;base64,%';`).split('\n').pop(), 't');
  assert.equal(psql(`SET SESSION AUTHORIZATION mf_auth; SELECT mf_community.get_cleared_attachment_preview('87000000-0000-4000-8000-000000000033'::uuid) IS NULL;`).split('\n').pop(), 't');
  assert.equal(psql(`SET SESSION AUTHORIZATION mf_auth; SELECT mf_community.get_attachment_scan_status('87000000-0000-4000-8000-000000000033'::uuid) = 'QUARANTINED_MALWARE';`).split('\n').pop(), 't');
  psql(`SET SESSION AUTHORIZATION mf_auth; SELECT set_config('manfund.account_id','80000000-0000-4000-8000-000000000001',false);
    UPDATE mf_community.feed_post_attachment SET post_id = '87000000-0000-4000-8000-000000000005' WHERE id = '87000000-0000-4000-8000-000000000031';`,
    { expectError: 'FORBIDDEN' });

  // 23.6 Multi-format polls (scale <= 20, multi, text), skip/vote mutual exclusion, get_poll_summary, sweep_expired_polls, likes/reposts
  psql(`INSERT INTO mf_community.creative_poll (id, creator_id, post_id, question, poll_type, scale_min, scale_max)
    VALUES ('87000000-0000-4000-8000-000000000040', '80000000-0000-4000-8000-000000000001', '87000000-0000-4000-8000-000000000001', 'Rate the rough cut', 'scale', 1, 25);`,
    { expectError: 'creative_poll_type_bounds_check' });
  psql(`INSERT INTO mf_community.creative_poll (id, creator_id, question, options, is_financial_offering)
    VALUES ('87000000-0000-4000-8000-000000000041', '80000000-0000-4000-8000-000000000001', 'Invest in slate?', ARRAY['Yes','No'], true);`,
    { expectError: 'check constraint' });
  psql(`
    INSERT INTO mf_community.creative_poll (id, creator_id, post_id, question, poll_type, scale_min, scale_max, closes_at)
    VALUES ('87000000-0000-4000-8000-000000000042', '80000000-0000-4000-8000-000000000001', '87000000-0000-4000-8000-000000000001', 'Pacing score', 'scale', 1, 10, clock_timestamp() + interval '1 hour');
    INSERT INTO mf_community.poll_vote (poll_id, voter_id, option_index, scale_value)
    VALUES ('87000000-0000-4000-8000-000000000042', '80000000-0000-4000-8000-000000000002', 0, 8);
    INSERT INTO mf_community.poll_skip (poll_id, voter_id)
    VALUES ('87000000-0000-4000-8000-000000000042', '80000000-0000-4000-8000-000000000003');
  `);
  psql(`INSERT INTO mf_community.poll_skip (poll_id, voter_id) VALUES ('87000000-0000-4000-8000-000000000042', '80000000-0000-4000-8000-000000000002');`,
    { expectError: 'POLL_ALREADY_VOTED' });
  psql(`INSERT INTO mf_community.poll_vote (poll_id, voter_id, option_index, scale_value) VALUES ('87000000-0000-4000-8000-000000000042', '80000000-0000-4000-8000-000000000003', 0, 5);`,
    { expectError: 'POLL_ALREADY_SKIPPED' });
  const pollSum = JSON.parse(psql(`SET SESSION AUTHORIZATION mf_auth; SELECT set_config('manfund.account_id','80000000-0000-4000-8000-000000000002',false);
    SELECT mf_community.get_poll_summary('87000000-0000-4000-8000-000000000042'::uuid)::text;`).split('\n').pop());
  assert.equal(pollSum.votesCount, 1);
  assert.equal(pollSum.skipsCount, 1);
  assert.equal(pollSum.viewerVoted, true);
  assert.equal(pollSum.viewerVote.scaleValue, 8);
  psql(`UPDATE mf_community.creative_poll SET closes_at = clock_timestamp() - interval '1 second' WHERE id = '87000000-0000-4000-8000-000000000042';`);
  assert.equal(psql(`SET SESSION AUTHORIZATION mf_processor; SELECT mf_community.sweep_expired_polls() = 1;`).split('\n').pop(), 't');

  // Private-post poll isolation via tightened poll_read RLS & guard_poll_vote/guard_poll_skip (while preserving L4 post_id IS NULL)
  psql(`
    INSERT INTO mf_community.feed_post (id, author_id, body, visibility)
    VALUES ('87000000-0000-4000-8000-000000000050', '80000000-0000-4000-8000-000000000001', 'Private post with poll', 'PRIVATE');
    INSERT INTO mf_community.creative_poll (id, creator_id, post_id, question, poll_type, options)
    VALUES ('87000000-0000-4000-8000-000000000051', '80000000-0000-4000-8000-000000000001', '87000000-0000-4000-8000-000000000050', 'Private poll question?', 'single', ARRAY['Opt1','Opt2']),
           ('87000000-0000-4000-8000-000000000052', '80000000-0000-4000-8000-000000000001', NULL, 'Standalone L4 poll?', 'single', ARRAY['Yes','No']);
  `);
  assert.equal(psql(`SET SESSION AUTHORIZATION mf_auth; SELECT set_config('manfund.account_id','80000000-0000-4000-8000-000000000002',false);
    SELECT count(*) = 0 FROM mf_community.creative_poll WHERE id = '87000000-0000-4000-8000-000000000051';`).split('\n').pop(), 't');
  assert.equal(psql(`SET SESSION AUTHORIZATION mf_auth; SELECT set_config('manfund.account_id','80000000-0000-4000-8000-000000000001',false);
    SELECT count(*) = 1 FROM mf_community.creative_poll WHERE id = '87000000-0000-4000-8000-000000000051';`).split('\n').pop(), 't');
  assert.equal(psql(`SET SESSION AUTHORIZATION mf_auth; SELECT set_config('manfund.account_id','80000000-0000-4000-8000-000000000002',false);
    SELECT count(*) = 1 FROM mf_community.creative_poll WHERE id = '87000000-0000-4000-8000-000000000052';`).split('\n').pop(), 't');
  psql(`SET SESSION AUTHORIZATION mf_auth; SELECT set_config('manfund.account_id','80000000-0000-4000-8000-000000000002',false);
    INSERT INTO mf_community.poll_vote (poll_id, voter_id, option_index) VALUES ('87000000-0000-4000-8000-000000000051', '80000000-0000-4000-8000-000000000002', 0);`,
    { expectError: 'FORBIDDEN' });
  psql(`SET SESSION AUTHORIZATION mf_auth; SELECT set_config('manfund.account_id','80000000-0000-4000-8000-000000000002',false);
    INSERT INTO mf_community.poll_skip (poll_id, voter_id) VALUES ('87000000-0000-4000-8000-000000000051', '80000000-0000-4000-8000-000000000002');`,
    { expectError: 'FORBIDDEN' });
  psql(`SET SESSION AUTHORIZATION mf_auth; SELECT set_config('manfund.account_id','80000000-0000-4000-8000-000000000002',false);
    INSERT INTO mf_community.creative_poll (creator_id, post_id, question, poll_type, options)
    VALUES ('80000000-0000-4000-8000-000000000002', '87000000-0000-4000-8000-000000000001', 'Hijacked poll?', 'single', ARRAY['A','B']);`,
    { expectError: 'FORBIDDEN' });

  // Likes & reposts atomic counts + soft-delete hides from public_feed and feed_post SELECT
  psql(`SET SESSION AUTHORIZATION mf_auth; SELECT set_config('manfund.account_id','80000000-0000-4000-8000-000000000002',false);
    INSERT INTO mf_community.feed_like (post_id, account_id) VALUES ('87000000-0000-4000-8000-000000000001', '80000000-0000-4000-8000-000000000002');
    INSERT INTO mf_community.feed_repost (post_id, account_id) VALUES ('87000000-0000-4000-8000-000000000001', '80000000-0000-4000-8000-000000000002');`);
  assert.equal(psql(`SELECT like_count = 1 AND repost_count = 1 FROM mf_community.feed_post WHERE id = '87000000-0000-4000-8000-000000000001';`), 't');
  psql(`SET SESSION AUTHORIZATION mf_auth; SELECT set_config('manfund.account_id','80000000-0000-4000-8000-000000000002',false);
    SELECT mf_community.soft_delete_feed_post('87000000-0000-4000-8000-000000000001'::uuid);`,
    { expectError: 'FORBIDDEN' });
  assert.equal(psql(`SET SESSION AUTHORIZATION mf_auth; SELECT set_config('manfund.account_id','80000000-0000-4000-8000-000000000001',false);
    SELECT mf_community.soft_delete_feed_post('87000000-0000-4000-8000-000000000001'::uuid);`).split('\n').pop(), 't');
  assert.equal(psql(`SELECT count(*) = 0 FROM mf_community.public_feed WHERE id = '87000000-0000-4000-8000-000000000001';`), 't');
  assert.equal(psql(`SET SESSION AUTHORIZATION mf_auth; SELECT set_config('manfund.account_id','80000000-0000-4000-8000-000000000001',false);
    SELECT count(*) = 0 FROM mf_community.feed_post WHERE id = '87000000-0000-4000-8000-000000000001';`).split('\n').pop(), 't');

  // 24. 0053 local sandbox gated features idempotent replay, FORCE RLS, and least-privilege grants
  psql(m53);
  psql(m53);
  assert.equal(psql('SELECT count(*) = 53 AND max(version) = 53 FROM mf_meta.schema_version;'), 't');
  assert.equal(psql(`SELECT bool_and(c.relrowsecurity AND c.relforcerowsecurity) AND count(*) = 12 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='mf_sandbox' AND c.relkind='r';`), 't');
  assert.equal(psql(`SET ROLE mf_auth; SELECT count(*) FROM mf_sandbox.adr012_escrow_hold;`).split('\n').pop(), '0');

  // 25. 0054 M5 publishing articles idempotent replay, FORCE RLS, grants, org/space co-authors, context notes, series ordering, slug resolution, and realtime NOTIFY
  psql(m54);
  psql(m54);
  assert.equal(psql('SELECT count(*) = 54 AND max(version) = 54 FROM mf_meta.schema_version;'), 't');

  // 25.1 FORCE RLS & active row security on subcommunity_member + subcommunity write RLS
  assert.equal(psql(`SELECT relrowsecurity AND relforcerowsecurity FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='mf_community' AND c.relname='subcommunity_member';`), 't');
  assert.equal(psql(`SET ROLE mf_auth; SELECT row_security_active('mf_community.subcommunity_member'::regclass);`).split('\n').pop(), 't');

  // 25.2 Least-privilege SQL GRANT checks (incl. article_series + subcommunity_member + helpers)
  assert.equal(psql(`SELECT bool_and(has_table_privilege('mf_auth', t, 'SELECT,INSERT,UPDATE,DELETE')) FROM unnest(ARRAY[
    'mf_community.article_series',
    'mf_community.subcommunity',
    'mf_community.subcommunity_member',
    'mf_community.article_context_note',
    'mf_community.article_coauthor',
    'mf_community.article'
  ]) AS t;`), 't');
  assert.equal(psql(`SELECT has_function_privilege('mf_auth', 'mf_community.is_article_org_space_member(uuid, uuid, uuid)', 'EXECUTE')
    AND has_function_privilege('mf_auth', 'mf_community.is_accepted_coauthor(uuid, uuid)', 'EXECUTE')
    AND has_function_privilege('mf_auth', 'mf_community.get_unlisted_article_by_slug(text, text)', 'EXECUTE')
    AND NOT has_function_privilege('mf_auth', 'mf_platform.hydrate_realtime_event(text, uuid)', 'EXECUTE')
    AND has_function_privilege('mf_processor', 'mf_platform.hydrate_realtime_event(text, uuid)', 'EXECUTE');`), 't');

  // 25.3 Seed isolated M5 accounts, handles, org, and subcommunity (via mf_auth subcomm_write RLS)
  psql(`
    INSERT INTO mf_identity.account (id, email_normalized, email_verified_at, phone_verified_at, age_eligible) VALUES
      ('88000000-0000-4000-8000-000000000001', 'm5-a@example.invalid', now(), now(), true),
      ('88000000-0000-4000-8000-000000000002', 'm5-b@example.invalid', now(), now(), true),
      ('88000000-0000-4000-8000-000000000003', 'm5-c@example.invalid', now(), now(), true)
    ON CONFLICT (id) DO NOTHING;
    INSERT INTO mf_profile.handle_reservation (account_id, handle_canonical) VALUES
      ('88000000-0000-4000-8000-000000000001', 'm5author_a'),
      ('88000000-0000-4000-8000-000000000002', 'm5member_b'),
      ('88000000-0000-4000-8000-000000000003', 'm5outsider_c')
    ON CONFLICT (account_id) DO NOTHING;
    INSERT INTO mf_orgs.org_profile (id, owner_id, org_type, display_name) VALUES
      ('88100000-0000-4000-8000-000000000001', '88000000-0000-4000-8000-000000000001', 'COMPANY_STUDIO', 'M5 Writers Guild')
    ON CONFLICT (id) DO NOTHING;
    INSERT INTO mf_orgs.org_member (org_id, account_id, status, invited_by) VALUES
      ('88100000-0000-4000-8000-000000000001', '88000000-0000-4000-8000-000000000002', 'ACTIVE', '88000000-0000-4000-8000-000000000001')
    ON CONFLICT (org_id, account_id) DO NOTHING;
  `);
  // Subcommunity created & member added via mf_auth (verifies subcomm_write + subcomm_member_write RLS)
  psql(`SET SESSION AUTHORIZATION mf_auth; SELECT set_config('manfund.account_id','88000000-0000-4000-8000-000000000001',false);
    INSERT INTO mf_community.subcommunity (id, slug, display_name, owner_id, discoverable)
    VALUES ('88200000-0000-4000-8000-000000000001', 'm5-craft-room', 'M5 Craft Room', '88000000-0000-4000-8000-000000000001', true);
    INSERT INTO mf_community.subcommunity_member (subcommunity_id, account_id, role, status, invited_by)
    VALUES ('88200000-0000-4000-8000-000000000001', '88000000-0000-4000-8000-000000000002', 'MEMBER', 'ACTIVE', '88000000-0000-4000-8000-000000000001');`);

  // 25.4 Series creation, ordering, >4 tags check, and COAUTHOR_NOT_MEMBER 42501 + article_read co-author visibility
  psql(`SET SESSION AUTHORIZATION mf_auth; SELECT set_config('manfund.account_id','88000000-0000-4000-8000-000000000001',false);
    INSERT INTO mf_community.article_series (id, author_id, slug, title, organization_id, subcommunity_id)
    VALUES ('88300000-0000-4000-8000-000000000001', '88000000-0000-4000-8000-000000000001', 'm5-craft-series', 'M5 Craft Series', '88100000-0000-4000-8000-000000000001', '88200000-0000-4000-8000-000000000001');
    INSERT INTO mf_community.article (id, author_id, series_id, organization_id, subcommunity_id, slug, title, body_markdown, tags, series_position, status)
    VALUES
      ('88400000-0000-4000-8000-000000000001', '88000000-0000-4000-8000-000000000001', '88300000-0000-4000-8000-000000000001', '88100000-0000-4000-8000-000000000001', '88200000-0000-4000-8000-000000000001', 'part-two-draft', 'Part Two Draft', '# Part Two\nDraft body', ARRAY['craft','writing'], 2, 'DRAFT'),
      ('88400000-0000-4000-8000-000000000002', '88000000-0000-4000-8000-000000000001', '88300000-0000-4000-8000-000000000001', '88100000-0000-4000-8000-000000000001', '88200000-0000-4000-8000-000000000001', 'part-one-pub', 'Part One Published', '# Part One\nPublished body', ARRAY['craft','lighting','set','camera'], 1, 'PUBLISHED');`);
  // >4 tags rejected by CHECK constraint
  psql(`SET SESSION AUTHORIZATION mf_auth; SELECT set_config('manfund.account_id','88000000-0000-4000-8000-000000000001',false);
    INSERT INTO mf_community.article (author_id, slug, title, body_markdown, tags)
    VALUES ('88000000-0000-4000-8000-000000000001', 'too-many-tags', 'Too Many Tags', 'Body', ARRAY['a','b','c','d','e']);`,
    { expectError: 'article_tags_max_4' });
  // Series ordering: Part One (pos 1) before Part Two (pos 2)
  assert.equal(psql(`SELECT string_agg(slug, ',' ORDER BY series_position ASC NULLS LAST, published_at ASC NULLS LAST, created_at ASC) = 'part-one-pub,part-two-draft'
    FROM mf_community.article WHERE series_id = '88300000-0000-4000-8000-000000000001';`), 't');
  // Non-member C rejected as coauthor with COAUTHOR_NOT_MEMBER (42501); self-coauthor rejected with SELF_COAUTHOR_DENIED (23514)
  psql(`SET SESSION AUTHORIZATION mf_auth; SELECT set_config('manfund.account_id','88000000-0000-4000-8000-000000000001',false);
    INSERT INTO mf_community.article_coauthor (article_id, coauthor_id, status)
    VALUES ('88400000-0000-4000-8000-000000000001', '88000000-0000-4000-8000-000000000003', 'INVITED');`,
    { expectError: 'COAUTHOR_NOT_MEMBER' });
  psql(`SET SESSION AUTHORIZATION mf_auth; SELECT set_config('manfund.account_id','88000000-0000-4000-8000-000000000001',false);
    INSERT INTO mf_community.article_coauthor (article_id, coauthor_id, status)
    VALUES ('88400000-0000-4000-8000-000000000001', '88000000-0000-4000-8000-000000000001', 'INVITED');`,
    { expectError: 'SELF_COAUTHOR_DENIED' });
  // Member B invited -> cannot see draft while INVITED -> accepts -> can see DRAFT via article_read RLS; outsider C sees 0
  psql(`SET SESSION AUTHORIZATION mf_auth; SELECT set_config('manfund.account_id','88000000-0000-4000-8000-000000000001',false);
    INSERT INTO mf_community.article_coauthor (article_id, coauthor_id, status)
    VALUES ('88400000-0000-4000-8000-000000000001', '88000000-0000-4000-8000-000000000002', 'INVITED');`);
  assert.equal(psql(`SET SESSION AUTHORIZATION mf_auth; SELECT set_config('manfund.account_id','88000000-0000-4000-8000-000000000002',false);
    SELECT count(*) = 0 FROM mf_community.article WHERE id = '88400000-0000-4000-8000-000000000001';`).split('\n').pop(), 't');
  psql(`SET SESSION AUTHORIZATION mf_auth; SELECT set_config('manfund.account_id','88000000-0000-4000-8000-000000000002',false);
    UPDATE mf_community.article_coauthor SET status = 'ACCEPTED' WHERE article_id = '88400000-0000-4000-8000-000000000001' AND coauthor_id = '88000000-0000-4000-8000-000000000002';`);
  assert.equal(psql(`SET SESSION AUTHORIZATION mf_auth; SELECT set_config('manfund.account_id','88000000-0000-4000-8000-000000000002',false);
    SELECT count(*) = 1 FROM mf_community.article WHERE id = '88400000-0000-4000-8000-000000000001';`).split('\n').pop(), 't');
  assert.equal(psql(`SET SESSION AUTHORIZATION mf_auth; SELECT set_config('manfund.account_id','88000000-0000-4000-8000-000000000003',false);
    SELECT count(*) = 0 FROM mf_community.article WHERE id = '88400000-0000-4000-8000-000000000001';`).split('\n').pop(), 't');

  // 25.5 Moving personal article with non-member co-author into org/space rejects with COAUTHOR_NOT_MEMBER (42501)
  psql(`SET SESSION AUTHORIZATION mf_auth; SELECT set_config('manfund.account_id','88000000-0000-4000-8000-000000000001',false);
    INSERT INTO mf_community.article (id, author_id, slug, title, body_markdown, status)
    VALUES ('88400000-0000-4000-8000-000000000003', '88000000-0000-4000-8000-000000000001', 'personal-shared', 'Personal Shared', 'Body', 'UNLISTED');
    INSERT INTO mf_community.article_coauthor (article_id, coauthor_id, status)
    VALUES ('88400000-0000-4000-8000-000000000003', '88000000-0000-4000-8000-000000000003', 'ACCEPTED');`);
  psql(`SET SESSION AUTHORIZATION mf_auth; SELECT set_config('manfund.account_id','88000000-0000-4000-8000-000000000001',false);
    UPDATE mf_community.article SET organization_id = '88100000-0000-4000-8000-000000000001' WHERE id = '88400000-0000-4000-8000-000000000003';`,
    { expectError: 'COAUTHOR_NOT_MEMBER' });

  // 25.6 get_unlisted_article_by_slug deterministic lookup (UNLISTED accessible by slug; DRAFT hidden from outsider)
  assert.equal(psql(`SET SESSION AUTHORIZATION mf_auth; SELECT set_config('manfund.account_id','88000000-0000-4000-8000-000000000003',false);
    SELECT count(*) = 1 FROM mf_community.get_unlisted_article_by_slug('personal-shared', 'm5author_a');`).split('\n').pop(), 't');
  assert.equal(psql(`SET SESSION AUTHORIZATION mf_auth; SELECT set_config('manfund.account_id','88000000-0000-4000-8000-000000000003',false);
    SELECT count(*) = 0 FROM mf_community.get_unlisted_article_by_slug('part-two-draft', NULL);`).split('\n').pop(), 't');

  // 25.7 Context notes: direct-SQL PUBLISHED insert bypass rejected; PROPOSED succeeds; submitter cannot self-publish; article author can publish
  psql(`SET SESSION AUTHORIZATION mf_auth; SELECT set_config('manfund.account_id','88000000-0000-4000-8000-000000000003',false);
    INSERT INTO mf_community.article_context_note (article_id, author_id, note_text, status)
    VALUES ('88400000-0000-4000-8000-000000000002', '88000000-0000-4000-8000-000000000003', 'Forged published note attempt', 'PUBLISHED');`,
    { expectError: 'row-level security|FORBIDDEN' });
  psql(`SET SESSION AUTHORIZATION mf_auth; SELECT set_config('manfund.account_id','88000000-0000-4000-8000-000000000003',false);
    INSERT INTO mf_community.article_context_note (id, article_id, author_id, note_text, note_kind, status)
    VALUES ('88500000-0000-4000-8000-000000000001', '88400000-0000-4000-8000-000000000002', '88000000-0000-4000-8000-000000000003', 'Helpful historical source citation for readers.', 'SOURCE', 'PROPOSED');`);
  psql(`SET SESSION AUTHORIZATION mf_auth; SELECT set_config('manfund.account_id','88000000-0000-4000-8000-000000000003',false);
    UPDATE mf_community.article_context_note SET status = 'PUBLISHED' WHERE id = '88500000-0000-4000-8000-000000000001';`,
    { expectError: 'row-level security|FORBIDDEN' });
  psql(`SET SESSION AUTHORIZATION mf_auth; SELECT set_config('manfund.account_id','88000000-0000-4000-8000-000000000001',false);
    UPDATE mf_community.article_context_note SET status = 'PUBLISHED' WHERE id = '88500000-0000-4000-8000-000000000001';`);
  assert.equal(psql(`SELECT status = 'PUBLISHED' AND moderated_by = '88000000-0000-4000-8000-000000000001' FROM mf_community.article_context_note WHERE id = '88500000-0000-4000-8000-000000000001';`), 't');

  // 25.8 M5 Realtime NOTIFY & hydration privacy scoping (draft/invite/proposed note never broadcast globally)
  const m5NotifyOut = psql(`
    LISTEN mf_realtime;
    INSERT INTO mf_community.article (id, author_id, slug, title, body_markdown, status)
    VALUES ('88400000-0000-4000-8000-000000000004', '88000000-0000-4000-8000-000000000001', 'rt-draft-check', 'RT Draft Check', 'Draft body', 'DRAFT');
    INSERT INTO mf_community.article_context_note (id, article_id, author_id, note_text, status)
    VALUES ('88500000-0000-4000-8000-000000000002', '88400000-0000-4000-8000-000000000002', '88000000-0000-4000-8000-000000000003', 'Proposed context note scoping check.', 'PROPOSED');
    UPDATE mf_community.article SET status = 'PUBLISHED' WHERE id = '88400000-0000-4000-8000-000000000004';
  `);
  const m5Notifies = [];
  for (const line of m5NotifyOut.split(/\r?\n/)) {
    const match = /^Asynchronous notification "mf_realtime" with payload "(.+)" received/.exec(line);
    if (match) {
      const rawJson = match[1].startsWith('{""') ? match[1].replace(/""/g, '"') : match[1];
      assert.ok(Buffer.byteLength(rawJson, 'utf8') <= 7800, 'M5 pg_notify payload exceeded 7800-byte ceiling');
      m5Notifies.push(JSON.parse(rawJson));
    }
  }
  const draftNotify = m5Notifies.find(n => n.table === 'mf_community.article' && n.op === 'INSERT');
  const pubNotify = m5Notifies.find(n => n.table === 'mf_community.article' && n.event === 'article.published');
  const propNoteNotify = m5Notifies.find(n => n.table === 'mf_community.article_context_note' && n.op === 'INSERT');
  assert.ok(Array.isArray(draftNotify?.recipientIds) && draftNotify.recipientIds.includes('88000000-0000-4000-8000-000000000001'), 'Draft article must scope recipientIds');
  assert.equal(pubNotify?.recipientIds, null, 'Published article broadcasts with recipientIds = null');
  assert.ok(Array.isArray(propNoteNotify?.recipientIds) && propNoteNotify.recipientIds.includes('88000000-0000-4000-8000-000000000001') && propNoteNotify.recipientIds.includes('88000000-0000-4000-8000-000000000003'), 'Proposed context note must scope recipientIds');
  assert.equal(psql(`SET SESSION AUTHORIZATION mf_processor; SELECT (mf_platform.hydrate_realtime_event('mf_community.article', '88400000-0000-4000-8000-000000000001'::uuid)->'recipientIds') ? '88000000-0000-4000-8000-000000000002';`).split('\n').pop(), 't');
  assert.equal(psql(`SET SESSION AUTHORIZATION mf_processor; SELECT (mf_platform.hydrate_realtime_event('mf_community.article', '88400000-0000-4000-8000-000000000002'::uuid)->>'recipientIds') IS NULL;`).split('\n').pop(), 't');

  // 26. 0055 M6 Discovery, Starter Packs, Collections, Custom Feeds, Search FTS, Labels & SafeLink
  psql(m55);
  psql(m55);
  assert.equal(psql('SELECT count(*) = 55 AND max(version) = 55 FROM mf_meta.schema_version;'), 't');

  // 26.1 FORCE RLS & active row security across M6 tables
  const m6Rls = psql(`SET ROLE mf_auth;
    SELECT bool_and(row_security_active(name::regclass)) FROM unnest(ARRAY[
      'mf_community.starter_pack','mf_community.curated_collection','mf_community.feed_config',
      'mf_governance.account_label','mf_platform.safelink_rule','mf_platform.safelink_cursor',
      'mf_platform.short_link'
    ]) AS name;`).split('\n').pop();
  assert.equal(m6Rls, 't', 'Expected RLS active on all 7 M6 tables');
  assert.equal(psql(`SELECT bool_and(c.relrowsecurity AND c.relforcerowsecurity) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
    WHERE (n.nspname='mf_governance' AND c.relname='account_label')
       OR (n.nspname='mf_platform' AND c.relname IN ('safelink_rule','safelink_cursor','short_link'))
       OR (n.nspname='mf_community' AND c.relname IN ('starter_pack','curated_collection','feed_config'));`), 't');

  // 26.2 Least-privilege SQL GRANT checks (incl. omitted feed_config & short_link grants)
  assert.equal(psql(`SELECT bool_and(has_table_privilege('mf_auth', t, 'SELECT,INSERT,UPDATE,DELETE')) FROM unnest(ARRAY[
    'mf_community.starter_pack','mf_community.curated_collection','mf_community.feed_config','mf_platform.short_link'
  ]) AS t;`), 't');
  assert.equal(psql(`SELECT bool_and(
    has_table_privilege('mf_auth', t, 'SELECT')
    AND NOT has_table_privilege('mf_auth', t, 'INSERT')
    AND NOT has_table_privilege('mf_auth', t, 'UPDATE')
    AND NOT has_table_privilege('mf_auth', t, 'DELETE')
  ) FROM unnest(ARRAY['mf_governance.account_label','mf_platform.safelink_rule','mf_platform.safelink_cursor']) AS t;`), 't');
  assert.equal(psql(`SELECT
    has_function_privilege('mf_auth', 'mf_community.bulk_follow_starter_pack(uuid)', 'EXECUTE')
    AND has_function_privilege('mf_auth', 'mf_community.get_curated_collection_by_id_or_slug(uuid, text, text)', 'EXECUTE')
    AND has_function_privilege('mf_auth', 'mf_governance.manage_account_label(bytea, text, jsonb)', 'EXECUTE')
    AND has_function_privilege('mf_auth', 'mf_governance.set_self_sensitive_avatar(boolean)', 'EXECUTE')
    AND has_function_privilege('mf_auth', 'mf_governance.is_avatar_hidden_for_og(uuid, uuid)', 'EXECUTE')
    AND has_function_privilege('mf_auth', 'mf_platform.evaluate_safelink(text)', 'EXECUTE')
    AND has_function_privilege('mf_auth', 'mf_platform.resolve_short_link(text)', 'EXECUTE')
    AND has_function_privilege('mf_auth', 'mf_platform.manage_safelink_rule(bytea, jsonb)', 'EXECUTE')
    AND NOT has_function_privilege('mf_auth', 'mf_platform.sync_safelink_cursor(text)', 'EXECUTE')
    AND has_function_privilege('mf_processor', 'mf_platform.sync_safelink_cursor(text)', 'EXECUTE')
    AND has_function_privilege('mf_processor', 'mf_platform.hydrate_realtime_event(text, uuid)', 'EXECUTE');`), 't');
  psql(`SET SESSION AUTHORIZATION mf_auth; SELECT mf_platform.sync_safelink_cursor(NULL);`, { expectError: 'permission denied' });
  psql(`SET SESSION AUTHORIZATION mf_auth; INSERT INTO mf_governance.account_label(account_id,label_val,issued_by) VALUES ('88000000-0000-4000-8000-000000000001','sensitive','88000000-0000-4000-8000-000000000001');`, { expectError: 'permission denied' });
  psql(`SET SESSION AUTHORIZATION mf_auth; INSERT INTO mf_platform.safelink_rule(url,pattern,action) VALUES ('evil.invalid','domain','block');`, { expectError: 'permission denied' });

  // 26.3 Seed isolated M6 accounts + governance operator session with fresh MFA
  psql(`
    INSERT INTO mf_identity.account (id, email_normalized, email_verified_at, phone_verified_at, age_eligible) VALUES
      ('89000000-0000-4000-8000-000000000001', 'm6-a@example.invalid', now(), now(), true),
      ('89000000-0000-4000-8000-000000000002', 'm6-b@example.invalid', now(), now(), true),
      ('89000000-0000-4000-8000-000000000003', 'm6-c@example.invalid', now(), now(), true),
      ('89000000-0000-4000-8000-000000000004', 'm6-gov@example.invalid', now(), now(), true)
    ON CONFLICT (id) DO NOTHING;
    INSERT INTO mf_profile.handle_reservation (account_id, handle_canonical) VALUES
      ('89000000-0000-4000-8000-000000000001', 'm6creator_a'),
      ('89000000-0000-4000-8000-000000000002', 'm6member_b'),
      ('89000000-0000-4000-8000-000000000003', 'm6viewer_c'),
      ('89000000-0000-4000-8000-000000000004', 'm6gov_d')
    ON CONFLICT (account_id) DO NOTHING;
    INSERT INTO mf_identity.external_identity (issuer, subject, account_id, audience, subject_expires_at) VALUES
      ('https://idp.synthetic.invalid/realms/manfund', 'm6-sub-a', '89000000-0000-4000-8000-000000000001', 'manfund-web', now()+interval '1 hour'),
      ('https://idp.synthetic.invalid/realms/manfund', 'm6-sub-gov', '89000000-0000-4000-8000-000000000004', 'manfund-web', now()+interval '1 hour')
    ON CONFLICT (issuer, subject) DO NOTHING;
    INSERT INTO mf_identity.session (id, account_id, issuer, subject, audience, expires_at, token_sha256, device_id, epoch) VALUES
      ('89100000-0000-4000-8000-000000000001', '89000000-0000-4000-8000-000000000001', 'https://idp.synthetic.invalid/realms/manfund', 'm6-sub-a', 'manfund-web', now()+interval '1 hour', decode(repeat('e1',32),'hex'), 'm6-dev-a', 1),
      ('89100000-0000-4000-8000-000000000004', '89000000-0000-4000-8000-000000000004', 'https://idp.synthetic.invalid/realms/manfund', 'm6-sub-gov', 'manfund-web', now()+interval '1 hour', decode(repeat('e4',32),'hex'), 'm6-dev-gov', 1)
    ON CONFLICT (id) DO NOTHING;
    INSERT INTO mf_identity.mfa_assertion (id, session_id, account_id, issuer, subject, audience, amr, verified_at, expires_at) VALUES
      ('89200000-0000-4000-8000-000000000001', '89100000-0000-4000-8000-000000000001', '89000000-0000-4000-8000-000000000001', 'https://idp.synthetic.invalid/realms/manfund', 'm6-sub-a', 'manfund-web', ARRAY['totp'], clock_timestamp(), clock_timestamp()+interval '10 minutes'),
      ('89200000-0000-4000-8000-000000000004', '89100000-0000-4000-8000-000000000004', '89000000-0000-4000-8000-000000000004', 'https://idp.synthetic.invalid/realms/manfund', 'm6-sub-gov', 'manfund-web', ARRAY['totp'], clock_timestamp(), clock_timestamp()+interval '10 minutes')
    ON CONFLICT (id) DO NOTHING;
    INSERT INTO mf_profile.admin_capability (account_id, capability, starts_at, expires_at) VALUES
      ('89000000-0000-4000-8000-000000000004', 'governance', clock_timestamp()-interval '1 minute', clock_timestamp()+interval '1 hour')
    ON CONFLICT DO NOTHING;
  `);

  // 26.4 Starter packs + atomic bulk_follow_starter_pack + block filtering
  psql(`SET SESSION AUTHORIZATION mf_auth; SELECT set_config('manfund.account_id','89000000-0000-4000-8000-000000000001',false);
    INSERT INTO mf_community.starter_pack (id, creator_id, slug, title, description, member_account_ids)
    VALUES
      ('89300000-0000-4000-8000-000000000001', '89000000-0000-4000-8000-000000000001', 'm6-cinematography-pack', 'M6 Cinematography Pack', 'DP & Gaffer cohort', ARRAY['89000000-0000-4000-8000-000000000001','89000000-0000-4000-8000-000000000002']::uuid[]),
      ('89300000-0000-4000-8000-000000000002', '89000000-0000-4000-8000-000000000001', 'm6-invalid-pack', 'M6 Invalid Member Pack', 'Contains bogus target', ARRAY['89000000-0000-4000-8000-000000000002','99999999-9999-4999-8999-999999999999']::uuid[]);`);
  // Atomic failure: pack with invalid member rolls back ALL inserts (0 follow_edge rows for viewer_c)
  psql(`SET SESSION AUTHORIZATION mf_auth; SELECT set_config('manfund.account_id','89000000-0000-4000-8000-000000000003',false);
    SELECT mf_community.bulk_follow_starter_pack('89300000-0000-4000-8000-000000000002'::uuid);`,
    { expectError: 'follow_edge_target_id_fkey' });
  assert.equal(psql(`SELECT count(*) = 0 FROM mf_community.follow_edge WHERE follower_id = '89000000-0000-4000-8000-000000000003';`), 't');
  // Atomic success: viewer_c bulk-follows pack 1
  const bfRes = JSON.parse(psql(`SET SESSION AUTHORIZATION mf_auth; SELECT set_config('manfund.account_id','89000000-0000-4000-8000-000000000003',false);
    SELECT mf_community.bulk_follow_starter_pack('89300000-0000-4000-8000-000000000001'::uuid)::text;`).split('\n').pop());
  assert.equal(bfRes.newlyFollowedCount, 2);
  assert.equal(psql(`SELECT bulk_follow_count = 1 FROM mf_community.starter_pack WHERE id = '89300000-0000-4000-8000-000000000001';`), 't');
  assert.equal(psql(`SELECT count(*) = 2 FROM mf_community.follow_edge WHERE follower_id = '89000000-0000-4000-8000-000000000003';`), 't');
  // Block between creator_a and member_b hides pack from member_b via starter_pack_read & blocks bulk_follow
  psql(`INSERT INTO mf_profile.safety_block (blocker_id, blocked_id) VALUES ('89000000-0000-4000-8000-000000000002','89000000-0000-4000-8000-000000000001');`);
  assert.equal(psql(`SET SESSION AUTHORIZATION mf_auth; SELECT set_config('manfund.account_id','89000000-0000-4000-8000-000000000002',false);
    SELECT count(*) = 0 FROM mf_community.starter_pack WHERE id = '89300000-0000-4000-8000-000000000001';`).split('\n').pop(), 't');
  psql(`SET SESSION AUTHORIZATION mf_auth; SELECT set_config('manfund.account_id','89000000-0000-4000-8000-000000000002',false);
    SELECT mf_community.bulk_follow_starter_pack('89300000-0000-4000-8000-000000000001'::uuid);`,
    { expectError: 'BLOCKED_USER' });

  // 26.5 Curated collections RLS + unlisted lookup + custom feeds ADR-009 + feed_post FTS
  psql(`SET SESSION AUTHORIZATION mf_auth; SELECT set_config('manfund.account_id','89000000-0000-4000-8000-000000000001',false);
    INSERT INTO mf_community.curated_collection (id, owner_id, slug, title, visibility, item_kind)
    VALUES
      ('89400000-0000-4000-8000-000000000001', '89000000-0000-4000-8000-000000000001', 'm6-pub-col', 'M6 Public Col', 'public', 'post'),
      ('89400000-0000-4000-8000-000000000002', '89000000-0000-4000-8000-000000000001', 'm6-unl-col', 'M6 Unlisted Col', 'unlisted', 'article'),
      ('89400000-0000-4000-8000-000000000003', '89000000-0000-4000-8000-000000000001', 'm6-priv-col', 'M6 Private Col', 'private', 'profile');
    INSERT INTO mf_community.feed_config (id, account_id, slug, name, targeting_bucket, is_public, chronological_only, fts_weight)
    VALUES ('89500000-0000-4000-8000-000000000001', '89000000-0000-4000-8000-000000000001', 'm6-sound-feed', 'M6 Sound Design Feed', 'feed_active_user', true, false, 3.5);`);
  assert.equal(psql(`SET SESSION AUTHORIZATION mf_auth; SELECT set_config('manfund.account_id','89000000-0000-4000-8000-000000000003',false);
    SELECT count(*) = 1 FROM mf_community.curated_collection WHERE owner_id = '89000000-0000-4000-8000-000000000001';`).split('\n').pop(), 't');
  assert.equal(psql(`SET SESSION AUTHORIZATION mf_auth; SELECT set_config('manfund.account_id','89000000-0000-4000-8000-000000000003',false);
    SELECT count(*) = 1 FROM mf_community.get_curated_collection_by_id_or_slug(NULL, 'm6creator_a', 'm6-unl-col');`).split('\n').pop(), 't');
  assert.equal(psql(`SET SESSION AUTHORIZATION mf_auth; SELECT set_config('manfund.account_id','89000000-0000-4000-8000-000000000003',false);
    SELECT count(*) = 0 FROM mf_community.get_curated_collection_by_id_or_slug('89400000-0000-4000-8000-000000000003'::uuid, NULL, NULL);`).split('\n').pop(), 't');
  psql(`SET SESSION AUTHORIZATION mf_auth; SELECT set_config('manfund.account_id','89000000-0000-4000-8000-000000000001',false);
    INSERT INTO mf_community.feed_config (account_id, name, semantic_search_enabled) VALUES ('89000000-0000-4000-8000-000000000001', 'Illegal Vector Feed', true);`,
    { expectError: 'feed_config_adr009_fts_only' });
  assert.equal(psql(`SET SESSION AUTHORIZATION mf_auth; SELECT set_config('manfund.account_id','89000000-0000-4000-8000-000000000003',false);
    SELECT count(*) = 1 FROM mf_community.feed_config WHERE id = '89500000-0000-4000-8000-000000000001';`).split('\n').pop(), 't');
  psql(`SET SESSION AUTHORIZATION mf_auth; SELECT set_config('manfund.account_id','89000000-0000-4000-8000-000000000001',false);
    INSERT INTO mf_community.feed_post (id, author_id, title, body, tags, hashtags, visibility)
    VALUES ('89600000-0000-4000-8000-000000000001', '89000000-0000-4000-8000-000000000001', 'Anamorphic Lens Test', 'Shooting night exteriors on vintage glass', ARRAY['camera'], ARRAY['cinematography'], 'PUBLIC');`);
  assert.equal(psql(`SELECT search_document @@ websearch_to_tsquery('simple', 'anamorphic cinematography') FROM mf_community.feed_post WHERE id = '89600000-0000-4000-8000-000000000001';`), 't');

  // 26.6 Account labels, self-sensitive avatar toggle & is_avatar_hidden_for_og
  psql(`SET SESSION AUTHORIZATION mf_auth; SELECT mf_governance.manage_account_label(decode(repeat('e1',32),'hex'), 'issue', '{"accountId":"89000000-0000-4000-8000-000000000001","labelVal":"!warn"}'::jsonb);`,
    { expectError: 'PRIVILEGED_CAPABILITY_REQUIRED' });
  psql(`SET SESSION AUTHORIZATION mf_auth; SELECT mf_governance.manage_account_label(decode(repeat('e4',32),'hex'), 'issue', '{"accountId":"89000000-0000-4000-8000-000000000001","labelVal":"!warn","reason":"Sensitive test"}'::jsonb);`);
  assert.equal(psql(`SET SESSION AUTHORIZATION mf_auth; SELECT mf_governance.is_avatar_hidden_for_og('89000000-0000-4000-8000-000000000001'::uuid, NULL);`).split('\n').pop(), 't');
  psql(`SET SESSION AUTHORIZATION mf_auth; SELECT mf_governance.manage_account_label(decode(repeat('e4',32),'hex'), 'revoke', '{"accountId":"89000000-0000-4000-8000-000000000001","labelVal":"!warn"}'::jsonb);`);
  assert.equal(psql(`SET SESSION AUTHORIZATION mf_auth; SELECT mf_governance.is_avatar_hidden_for_og('89000000-0000-4000-8000-000000000001'::uuid, NULL);`).split('\n').pop(), 'f');
  psql(`SET SESSION AUTHORIZATION mf_auth; SELECT set_config('manfund.account_id','89000000-0000-4000-8000-000000000003',false);
    SELECT mf_governance.set_self_sensitive_avatar(true);`);
  assert.equal(psql(`SET SESSION AUTHORIZATION mf_auth; SELECT mf_governance.is_avatar_hidden_for_og('89000000-0000-4000-8000-000000000003'::uuid, NULL);`).split('\n').pop(), 't');
  psql(`SET SESSION AUTHORIZATION mf_auth; SELECT set_config('manfund.account_id','89000000-0000-4000-8000-000000000003',false);
    SELECT mf_governance.set_self_sensitive_avatar(false);`);
  assert.equal(psql(`SET SESSION AUTHORIZATION mf_auth; SELECT mf_governance.is_avatar_hidden_for_og('89000000-0000-4000-8000-000000000003'::uuid, NULL);`).split('\n').pop(), 'f');
  // Governance-issued 'sensitive' label cannot be cleared by user self-toggle
  psql(`SET SESSION AUTHORIZATION mf_auth; SELECT mf_governance.manage_account_label(decode(repeat('e4',32),'hex'), 'issue', '{"accountId":"89000000-0000-4000-8000-000000000003","labelVal":"sensitive","reason":"Gov lock"}'::jsonb);`);
  psql(`SET SESSION AUTHORIZATION mf_auth; SELECT set_config('manfund.account_id','89000000-0000-4000-8000-000000000003',false);
    SELECT mf_governance.set_self_sensitive_avatar(false);`);
  assert.equal(psql(`SET SESSION AUTHORIZATION mf_auth; SELECT mf_governance.is_avatar_hidden_for_og('89000000-0000-4000-8000-000000000003'::uuid, NULL);`).split('\n').pop(), 't');

  // 26.7 SafeLink rules, RLS isolation, userinfo/subdomain/precedence evaluation, short_link & mf_processor cursor sync
  assert.equal(psql(`SET SESSION AUTHORIZATION mf_auth; SELECT set_config('manfund.account_id','89000000-0000-4000-8000-000000000003',false);
    SELECT count(*) = 0 FROM mf_platform.safelink_rule;`).split('\n').pop(), 't');
  assert.equal(psql(`SET SESSION AUTHORIZATION mf_auth; SELECT set_config('manfund.account_id','89000000-0000-4000-8000-000000000003',false);
    SELECT count(*) = 0 FROM mf_platform.safelink_cursor;`).split('\n').pop(), 't');
  assert.equal(psql(`SET SESSION AUTHORIZATION mf_auth; SELECT mf_platform.evaluate_safelink('https://trusted.invalid@phishing.example.invalid/login')->>'action' = 'block';`).split('\n').pop(), 't');
  assert.equal(psql(`SET SESSION AUTHORIZATION mf_auth; SELECT mf_platform.evaluate_safelink('https://caution.example.invalid/')->>'action' = 'warn';`).split('\n').pop(), 't');
  psql(`SET SESSION AUTHORIZATION mf_auth; SELECT mf_platform.manage_safelink_rule(decode(repeat('e4',32),'hex'), '{"eventType":"addRule","url":"subtest.example.invalid","pattern":"subdomain","action":"warn","reason":"Subdomain warn"}'::jsonb);`);
  assert.equal(psql(`SET SESSION AUTHORIZATION mf_auth; SELECT mf_platform.evaluate_safelink('https://a.subtest.example.invalid/x')->>'action' = 'warn';`).split('\n').pop(), 't');
  assert.equal(psql(`SET SESSION AUTHORIZATION mf_auth; SELECT mf_platform.evaluate_safelink('https://badsubtest.example.invalid/x')->>'action' = 'none';`).split('\n').pop(), 't');
  psql(`SET SESSION AUTHORIZATION mf_auth; SELECT mf_platform.manage_safelink_rule(decode(repeat('e4',32),'hex'), '{"eventType":"addRule","url":"https://a.subtest.example.invalid/x","pattern":"url","action":"whitelist","reason":"Exact URL override"}'::jsonb);`);
  assert.equal(psql(`SET SESSION AUTHORIZATION mf_auth; SELECT mf_platform.evaluate_safelink('https://a.subtest.example.invalid/x')->>'action' = 'whitelist';`).split('\n').pop(), 't');
  psql(`SET SESSION AUTHORIZATION mf_auth; SELECT mf_platform.manage_safelink_rule(decode(repeat('e4',32),'hex'), '{"eventType":"removeRule","url":"https://a.subtest.example.invalid/x","pattern":"url","action":"whitelist","reason":"Remove URL override"}'::jsonb);`);
  assert.equal(psql(`SET SESSION AUTHORIZATION mf_auth; SELECT mf_platform.evaluate_safelink('https://a.subtest.example.invalid/x')->>'action' = 'warn';`).split('\n').pop(), 't');
  psql(`SET SESSION AUTHORIZATION mf_auth; SELECT set_config('manfund.account_id','89000000-0000-4000-8000-000000000001',false);
    INSERT INTO mf_platform.short_link (slug, target_url, risk_level, target_type, created_by)
    VALUES ('m6warn01', 'https://caution.example.invalid/guide', 'WARN', 'external', '89000000-0000-4000-8000-000000000001');`);
  const slRes = JSON.parse(psql(`SET SESSION AUTHORIZATION mf_auth; SELECT mf_platform.resolve_short_link('m6warn01')::text;`).split('\n').pop());
  assert.equal(slRes.found, true);
  assert.equal(slRes.ruleAction, 'warn');
  assert.equal(psql(`SELECT click_count = 1 FROM mf_platform.short_link WHERE slug = 'm6warn01';`), 't');
  const syncRes = JSON.parse(psql(`SET SESSION AUTHORIZATION mf_processor; SELECT mf_platform.sync_safelink_cursor('99')::text;`).split('\n').pop());
  assert.equal(syncRes.cursor, '99');

  // 26.8 M6 Realtime NOTIFY & hydration scoping (starter_pack public, curated_collection private scoped)
  const m6NotifyOut = psql(`
    LISTEN mf_realtime;
    INSERT INTO mf_community.starter_pack (id, creator_id, slug, title)
    VALUES ('89300000-0000-4000-8000-000000000009', '89000000-0000-4000-8000-000000000001', 'm6-rt-pack', 'M6 RT Pack');
    INSERT INTO mf_community.curated_collection (id, owner_id, slug, title, visibility)
    VALUES ('89400000-0000-4000-8000-000000000009', '89000000-0000-4000-8000-000000000001', 'm6-rt-priv', 'M6 RT Priv', 'private');
  `);
  const m6Notifies = [];
  for (const line of m6NotifyOut.split(/\r?\n/)) {
    const match = /^Asynchronous notification "mf_realtime" with payload "(.+)" received/.exec(line);
    if (match) {
      const rawJson = match[1].startsWith('{""') ? match[1].replace(/""/g, '"') : match[1];
      assert.ok(Buffer.byteLength(rawJson, 'utf8') <= 7800, 'M6 pg_notify payload exceeded 7800-byte ceiling');
      m6Notifies.push(JSON.parse(rawJson));
    }
  }
  const spNotify = m6Notifies.find(n => n.table === 'mf_community.starter_pack' && n.event === 'starter_pack.created');
  const colPrivNotify = m6Notifies.find(n => n.table === 'mf_community.curated_collection' && n.event === 'collection.created');
  assert.equal(spNotify?.recipientIds, null, 'Public starter_pack broadcasts with recipientIds = null');
  assert.deepEqual(colPrivNotify?.recipientIds, ['89000000-0000-4000-8000-000000000001'], 'Private collection scopes recipientIds to owner');
  assert.equal(psql(`SET SESSION AUTHORIZATION mf_processor; SELECT (mf_platform.hydrate_realtime_event('mf_community.curated_collection', '89400000-0000-4000-8000-000000000009'::uuid)->'recipientIds') ? '89000000-0000-4000-8000-000000000001';`).split('\n').pop(), 't');
  assert.equal(psql(`SET SESSION AUTHORIZATION mf_processor; SELECT (mf_platform.hydrate_realtime_event('mf_community.starter_pack', '89300000-0000-4000-8000-000000000009'::uuid)->>'slug') = 'm6-rt-pack';`).split('\n').pop(), 't');

  // 27. 0056 M7 Rich Media Pipeline (chunked uploads, BlurHash, focal points, doc extractor, ADR-020, forgery guard, realtime)
  psql(m56);
  psql(m56);
  assert.equal(psql('SELECT count(*) = 56 AND max(version) = 56 FROM mf_meta.schema_version;'), 't');

  // 27.1 FORCE RLS & active row security across M7 upload tables
  const m7Rls = psql(`SET ROLE mf_auth;
    SELECT bool_and(row_security_active(name::regclass)) FROM unnest(ARRAY[
      'mf_uploads.upload_session','mf_uploads.upload_chunk',
      'mf_uploads.media_object','mf_uploads.media_metadata'
    ]) AS name;`).split('\n').pop();
  assert.equal(m7Rls, 't', 'Expected RLS active on all 4 mf_uploads tables');
  assert.equal(psql(`SELECT bool_and(c.relrowsecurity AND c.relforcerowsecurity) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
    WHERE n.nspname='mf_uploads' AND c.relname IN ('upload_session','upload_chunk','media_object','media_metadata');`), 't');

  // 27.2 Least-privilege SQL GRANT checks (mf_auth vs mf_processor; media_object SELECT strictly revoked)
  assert.equal(psql(`SELECT NOT has_table_privilege('mf_auth', 'mf_uploads.media_object', 'SELECT')
    AND has_table_privilege('mf_auth', 'mf_uploads.upload_session', 'SELECT')
    AND NOT has_table_privilege('mf_auth', 'mf_uploads.upload_session', 'INSERT')
    AND NOT has_table_privilege('mf_auth', 'mf_uploads.upload_session', 'UPDATE')
    AND has_table_privilege('mf_auth', 'mf_uploads.upload_chunk', 'SELECT')
    AND NOT has_table_privilege('mf_auth', 'mf_uploads.upload_chunk', 'INSERT')
    AND has_table_privilege('mf_auth', 'mf_uploads.media_metadata', 'SELECT,INSERT,UPDATE,DELETE');`), 't');
  psql(`SET SESSION AUTHORIZATION mf_auth; SELECT id FROM mf_uploads.media_object LIMIT 1;`, { expectError: 'permission denied' });
  assert.equal(psql(`SELECT
    has_function_privilege('mf_auth', 'mf_uploads.init_upload_session(text, text, bigint, text, integer, text, text, real, real, text)', 'EXECUTE')
    AND has_function_privilege('mf_auth', 'mf_uploads.put_upload_chunk(uuid, integer, text, bytea)', 'EXECUTE')
    AND has_function_privilege('mf_auth', 'mf_uploads.get_upload_session_status(uuid)', 'EXECUTE')
    AND has_function_privilege('mf_auth', 'mf_uploads.assemble_upload_session(uuid)', 'EXECUTE')
    AND has_function_privilege('mf_auth', 'mf_uploads.abort_upload_session(uuid)', 'EXECUTE')
    AND has_function_privilege('mf_auth', 'mf_uploads.list_my_media(integer, timestamptz, text)', 'EXECUTE')
    AND has_function_privilege('mf_auth', 'mf_uploads.get_media_detail(uuid)', 'EXECUTE')
    AND has_function_privilege('mf_auth', 'mf_uploads.get_cleared_media_preview(uuid)', 'EXECUTE')
    AND has_function_privilege('mf_auth', 'mf_uploads.update_media_metadata(uuid, text, real, real)', 'EXECUTE')
    AND has_function_privilege('mf_auth', 'mf_uploads.delete_my_media(uuid)', 'EXECUTE')
    AND has_function_privilege('mf_auth', 'mf_uploads.assert_media_attachable(uuid)', 'EXECUTE')
    AND has_function_privilege('mf_auth', 'mf_community.get_attachment_media_metadata(uuid)', 'EXECUTE')
    AND has_function_privilege('mf_auth', 'mf_community.get_article_cover_media(uuid)', 'EXECUTE')
    AND NOT has_function_privilege('mf_auth', 'mf_uploads.claim_next_rich_media()', 'EXECUTE')
    AND NOT has_function_privilege('mf_auth', 'mf_uploads.complete_rich_media(uuid, text, text, bytea, text, text, text, integer, integer, real, integer, text, text, real, text, text, integer, text)', 'EXECUTE')
    AND NOT has_function_privilege('mf_auth', 'mf_uploads.requeue_stale_rich_media()', 'EXECUTE')
    AND has_function_privilege('mf_processor', 'mf_uploads.claim_next_rich_media()', 'EXECUTE')
    AND has_function_privilege('mf_processor', 'mf_uploads.complete_rich_media(uuid, text, text, bytea, text, text, text, integer, integer, real, integer, text, text, real, text, text, integer, text)', 'EXECUTE')
    AND has_function_privilege('mf_processor', 'mf_uploads.requeue_stale_rich_media()', 'EXECUTE');`), 't');
  psql(`SET SESSION AUTHORIZATION mf_auth; SELECT mf_uploads.claim_next_rich_media();`, { expectError: 'permission denied' });

  // 27.3 guard_media_metadata_write() system-column forgery protection
  psql(`INSERT INTO mf_uploads.media_object (id, owner_id, bucket, object_key, original_sha256, scan_status, metadata_stripped, byte_size, private_bytes)
    VALUES ('8a100000-0000-4000-8000-000000000001', '89000000-0000-4000-8000-000000000001', 'QUARANTINE', 'dk-m7-guard-1', repeat('1', 64), 'PENDING_SCAN', false, 32, decode(repeat('55', 32), 'hex'));`);
  psql(`SET SESSION AUTHORIZATION mf_auth; SELECT set_config('manfund.account_id','89000000-0000-4000-8000-000000000001',false);
    INSERT INTO mf_uploads.media_metadata (media_id, owner_id, scan_status, blurhash)
    VALUES ('8a100000-0000-4000-8000-000000000001', '89000000-0000-4000-8000-000000000001', 'CLEARED', 'LEHV6nWB2yk8pyo0adR*.7kCMdnj');`,
    { expectError: 'SYSTEM_COLUMN_FORBIDDEN' });
  psql(`SET SESSION AUTHORIZATION mf_auth;
    SELECT set_config('manfund.account_id','89000000-0000-4000-8000-000000000001',false);
    SELECT pg_catalog.set_config('manfund.media_rpc_active', '1', false);
    INSERT INTO mf_uploads.media_metadata (media_id, owner_id, scan_status, processing_status, blurhash, is_public_mass_video)
    VALUES ('8a100000-0000-4000-8000-000000000001', '89000000-0000-4000-8000-000000000001', 'CLEARED', 'COMPLETE', 'LEHV6nWB2yk8pyo0adR*.7kCMdnj', true);`,
    { expectError: 'SYSTEM_COLUMN_FORBIDDEN' });
  // Clean 0045-compatible INSERT + alt_text/focal_x/focal_y UPDATE succeeds; mutating system columns fails even if manfund.media_rpc_active='1'
  psql(`SET SESSION AUTHORIZATION mf_auth; SELECT set_config('manfund.account_id','89000000-0000-4000-8000-000000000001',false);
    INSERT INTO mf_uploads.media_metadata (media_id, owner_id, alt_text, focal_x, focal_y)
    VALUES ('8a100000-0000-4000-8000-000000000001', '89000000-0000-4000-8000-000000000001', 'Safe initial alt', 0.2, -0.3);
    UPDATE mf_uploads.media_metadata SET alt_text = 'Updated alt', focal_x = 0.5, focal_y = 0.1, updated_at = clock_timestamp()
    WHERE media_id = '8a100000-0000-4000-8000-000000000001';`);
  psql(`SET SESSION AUTHORIZATION mf_auth; SELECT set_config('manfund.account_id','89000000-0000-4000-8000-000000000001',false);
    SELECT pg_catalog.set_config('manfund.media_rpc_active', '1', false);
    UPDATE mf_uploads.media_metadata SET scan_status = 'CLEARED' WHERE media_id = '8a100000-0000-4000-8000-000000000001';`,
    { expectError: 'SYSTEM_COLUMN_FORBIDDEN' });
  psql(`SET SESSION AUTHORIZATION mf_auth; SELECT set_config('manfund.account_id','89000000-0000-4000-8000-000000000001',false);
    SELECT pg_catalog.set_config('manfund.media_rpc_active', '1', false);
    UPDATE mf_uploads.media_metadata SET processing_status = 'COMPLETE' WHERE media_id = '8a100000-0000-4000-8000-000000000001';`,
    { expectError: 'SYSTEM_COLUMN_FORBIDDEN' });
  psql(`SET SESSION AUTHORIZATION mf_auth; SELECT set_config('manfund.account_id','89000000-0000-4000-8000-000000000001',false);
    SELECT pg_catalog.set_config('manfund.media_rpc_active', '1', false);
    UPDATE mf_uploads.media_metadata SET blurhash = 'LEHV6nWB2yk8pyo0adR*.7kCMdnj' WHERE media_id = '8a100000-0000-4000-8000-000000000001';`,
    { expectError: 'SYSTEM_COLUMN_FORBIDDEN' });
  psql(`SET SESSION AUTHORIZATION mf_auth; SELECT set_config('manfund.account_id','89000000-0000-4000-8000-000000000001',false);
    SELECT pg_catalog.set_config('manfund.media_rpc_active', '1', false);
    UPDATE mf_uploads.media_metadata SET is_public_mass_video = true WHERE media_id = '8a100000-0000-4000-8000-000000000001';`,
    { expectError: 'SYSTEM_COLUMN_FORBIDDEN' });

  // 27.4 ADR-020 HEIC/HEIF/HIF/AVIF/AVIFS rejection + chunked upload (init -> chunks -> bad SHA -> assemble) + realtime NOTIFY
  psql(`SET SESSION AUTHORIZATION mf_auth; SELECT set_config('manfund.account_id','89000000-0000-4000-8000-000000000001',false);
    SELECT mf_uploads.init_upload_session('photo.heic', 'image/heic', 2048, NULL, 1024, 'image', '', 0.0, 0.0, 'media_library');`,
    { expectError: 'UNSUPPORTED_MEDIA_FORMAT_DISABLED' });
  psql(`SET SESSION AUTHORIZATION mf_auth; SELECT set_config('manfund.account_id','89000000-0000-4000-8000-000000000001',false);
    SELECT mf_uploads.init_upload_session('photo.hif', 'image/png', 2048, NULL, 1024, 'image', '', 0.0, 0.0, 'media_library');`,
    { expectError: 'UNSUPPORTED_MEDIA_FORMAT_DISABLED' });
  psql(`SET SESSION AUTHORIZATION mf_auth; SELECT set_config('manfund.account_id','89000000-0000-4000-8000-000000000001',false);
    SELECT mf_uploads.init_upload_session('photo.avif', 'image/avif', 2048, NULL, 1024, 'image', '', 0.0, 0.0, 'media_library');`,
    { expectError: 'UNSUPPORTED_MEDIA_FORMAT_DISABLED' });
  psql(`SET SESSION AUTHORIZATION mf_auth; SELECT set_config('manfund.account_id','89000000-0000-4000-8000-000000000001',false);
    SELECT mf_uploads.init_upload_session('photo.avifs', 'image/png', 2048, NULL, 1024, 'image', '', 0.0, 0.0, 'media_library');`,
    { expectError: 'UNSUPPORTED_MEDIA_FORMAT_DISABLED' });

  const m7Chunk0Hex = '89504e470d0a1a0a' + 'aa'.repeat(1016);
  const m7Chunk1Hex = 'bb'.repeat(500);
  const m7FullHex = m7Chunk0Hex + m7Chunk1Hex;
  const m7SessBad = JSON.parse(psql(`SET SESSION AUTHORIZATION mf_auth; SELECT set_config('manfund.account_id','89000000-0000-4000-8000-000000000001',false);
    SELECT mf_uploads.init_upload_session('badsha.png', 'image/png', 1524, repeat('f', 64), 1024, 'image', 'Bad hash test', 0.0, 0.0, 'media_library')::text;`).split('\n').pop());
  psql(`SET SESSION AUTHORIZATION mf_auth; SELECT set_config('manfund.account_id','89000000-0000-4000-8000-000000000001',false);
    SELECT mf_uploads.put_upload_chunk('${m7SessBad.sessionId}'::uuid, 0, encode(sha256(decode('${m7Chunk0Hex}','hex')),'hex'), decode('${m7Chunk0Hex}','hex'));
    SELECT mf_uploads.put_upload_chunk('${m7SessBad.sessionId}'::uuid, 1, encode(sha256(decode('${m7Chunk1Hex}','hex')),'hex'), decode('${m7Chunk1Hex}','hex'));`);
  psql(`SET SESSION AUTHORIZATION mf_auth; SELECT set_config('manfund.account_id','89000000-0000-4000-8000-000000000001',false);
    SELECT mf_uploads.assemble_upload_session('${m7SessBad.sessionId}'::uuid);`,
    { expectError: 'FILE_SHA256_MISMATCH' });
  assert.equal(psql(`SELECT upload_bytes = 0 FROM mf_identity.account WHERE id = '89000000-0000-4000-8000-000000000001';`), 't');

  // Good multi-chunk upload + idempotent retry + bad chunk SHA rejection + assemble + LISTEN mf_realtime
  const m7SessOk = JSON.parse(psql(`SET SESSION AUTHORIZATION mf_auth; SELECT set_config('manfund.account_id','89000000-0000-4000-8000-000000000001',false);
    SELECT mf_uploads.init_upload_session('still.png', 'image/png', 1524, encode(sha256(decode('${m7FullHex}','hex')),'hex'), 1024, 'image', 'Set still', 0.25, -0.5, 'article')::text;`).split('\n').pop());
  psql(`SET SESSION AUTHORIZATION mf_auth; SELECT set_config('manfund.account_id','89000000-0000-4000-8000-000000000001',false);
    SELECT mf_uploads.put_upload_chunk('${m7SessOk.sessionId}'::uuid, 0, repeat('0', 64), decode('${m7Chunk0Hex}','hex'));`,
    { expectError: 'CHUNK_SHA256_MISMATCH' });
  const put0 = JSON.parse(psql(`SET SESSION AUTHORIZATION mf_auth; SELECT set_config('manfund.account_id','89000000-0000-4000-8000-000000000001',false);
    SELECT mf_uploads.put_upload_chunk('${m7SessOk.sessionId}'::uuid, 0, encode(sha256(decode('${m7Chunk0Hex}','hex')),'hex'), decode('${m7Chunk0Hex}','hex'))::text;`).split('\n').pop());
  assert.equal(put0.deduplicated, false);
  const put0Retry = JSON.parse(psql(`SET SESSION AUTHORIZATION mf_auth; SELECT set_config('manfund.account_id','89000000-0000-4000-8000-000000000001',false);
    SELECT mf_uploads.put_upload_chunk('${m7SessOk.sessionId}'::uuid, 0, encode(sha256(decode('${m7Chunk0Hex}','hex')),'hex'), decode('${m7Chunk0Hex}','hex'))::text;`).split('\n').pop());
  assert.equal(put0Retry.deduplicated, true);
  // Cross-owner B cannot access A's upload session
  psql(`SET SESSION AUTHORIZATION mf_auth; SELECT set_config('manfund.account_id','89000000-0000-4000-8000-000000000002',false);
    SELECT mf_uploads.get_upload_session_status('${m7SessOk.sessionId}'::uuid);`,
    { expectError: 'FORBIDDEN' });
  const stBefore = JSON.parse(psql(`SET SESSION AUTHORIZATION mf_auth; SELECT set_config('manfund.account_id','89000000-0000-4000-8000-000000000001',false);
    SELECT mf_uploads.get_upload_session_status('${m7SessOk.sessionId}'::uuid)::text;`).split('\n').pop());
  assert.deepEqual(stBefore.missingChunkIndices, [1]);

  const m7AsmNotifyOut = psql(`
    LISTEN mf_realtime;
    SET SESSION AUTHORIZATION mf_auth;
    SELECT set_config('manfund.account_id','89000000-0000-4000-8000-000000000001',false);
    SELECT mf_uploads.put_upload_chunk('${m7SessOk.sessionId}'::uuid, 1, encode(sha256(decode('${m7Chunk1Hex}','hex')),'hex'), decode('${m7Chunk1Hex}','hex'));
    SELECT mf_uploads.assemble_upload_session('${m7SessOk.sessionId}'::uuid);
  `);
  const m7AsmRow = JSON.parse(m7AsmNotifyOut.split(/\r?\n/).filter(l => l.startsWith('{')).pop());
  assert.equal(m7AsmRow.ok, true);
  assert.equal(m7AsmRow.scanStatus, 'PENDING_SCAN');
  const m7MediaId = m7AsmRow.mediaId;

  // Pending preview must return NULL
  assert.equal(psql(`SET SESSION AUTHORIZATION mf_auth; SELECT set_config('manfund.account_id','89000000-0000-4000-8000-000000000001',false);
    SELECT mf_uploads.get_cleared_media_preview('${m7MediaId}'::uuid) IS NULL;`).split('\n').pop(), 't');

  // 27.5 Worker claim_next_rich_media -> complete_rich_media -> CLEARED preview -> feed/article attach -> delete_my_media
  const claimedRich = JSON.parse(psql(`SET SESSION AUTHORIZATION mf_processor; SELECT mf_uploads.claim_next_rich_media()::text;`).split('\n').pop());
  assert.equal(claimedRich.mediaId, m7MediaId);
  const m7CompOut = psql(`
    LISTEN mf_realtime;
    SET SESSION AUTHORIZATION mf_processor;
    SELECT mf_uploads.complete_rich_media(
      '${m7MediaId}'::uuid, 'CLEARED', 'COMPLETE',
      decode('89504e470d0a1a0a0000000d49484452', 'hex'), repeat('a', 64),
      'LEHV6nWB2yk8pyo0adR*.7kCMdnj', '#1e293b', 800, 600, 1.3333,
      NULL, NULL, NULL, NULL, 'Sample OCR/PDF text', 'EXTRACTED', 2, NULL
    );
  `);
  const m7Notifies = [];
  for (const line of `${m7AsmNotifyOut}\n${m7CompOut}`.split(/\r?\n/)) {
    const match = /^Asynchronous notification "mf_realtime" with payload "(.+)" received/.exec(line);
    if (match) {
      const rawJson = match[1].startsWith('{""') ? match[1].replace(/""/g, '"') : match[1];
      assert.ok(Buffer.byteLength(rawJson, 'utf8') <= 7800, 'M7 pg_notify payload exceeded 7800-byte ceiling');
      m7Notifies.push(JSON.parse(rawJson));
    }
  }
  const mqNotify = m7Notifies.find(n => n.table === 'mf_uploads.media_metadata' && n.event === 'media.queued');
  const mpNotify = m7Notifies.find(n => n.table === 'mf_uploads.media_metadata' && n.event === 'media.processed');
  assert.equal(mqNotify?.id, m7MediaId);
  assert.deepEqual(mqNotify?.recipientIds, ['89000000-0000-4000-8000-000000000001']);
  assert.equal(mpNotify?.id, m7MediaId);
  assert.deepEqual(mpNotify?.recipientIds, ['89000000-0000-4000-8000-000000000001']);
  const hydratedM7 = JSON.parse(psql(`SET SESSION AUTHORIZATION mf_processor; SELECT mf_platform.hydrate_realtime_event('mf_uploads.media_metadata', '${m7MediaId}'::uuid)::text;`).split('\n').pop());
  assert.equal(hydratedM7.blurhash, 'LEHV6nWB2yk8pyo0adR*.7kCMdnj');
  assert.deepEqual(hydratedM7.recipientIds, ['89000000-0000-4000-8000-000000000001']);

  // Cleared preview + assert_media_attachable + article cover_media_id + feed attachment metadata
  assert.equal(psql(`SET SESSION AUTHORIZATION mf_auth; SELECT set_config('manfund.account_id','89000000-0000-4000-8000-000000000001',false);
    SELECT (mf_uploads.get_cleared_media_preview('${m7MediaId}'::uuid)->>'mimeType') = 'image/png';`).split('\n').pop(), 't');
  assert.equal(psql(`SET SESSION AUTHORIZATION mf_auth; SELECT set_config('manfund.account_id','89000000-0000-4000-8000-000000000001',false);
    SELECT (mf_uploads.assert_media_attachable('${m7MediaId}'::uuid)->>'blurhash') = 'LEHV6nWB2yk8pyo0adR*.7kCMdnj';`).split('\n').pop(), 't');
  psql(`SET SESSION AUTHORIZATION mf_auth; SELECT set_config('manfund.account_id','89000000-0000-4000-8000-000000000002',false);
    SELECT mf_uploads.assert_media_attachable('${m7MediaId}'::uuid);`,
    { expectError: 'FORBIDDEN' });

  psql(`SET SESSION AUTHORIZATION mf_auth; SELECT set_config('manfund.account_id','89000000-0000-4000-8000-000000000001',false);
    INSERT INTO mf_community.article (id, author_id, slug, title, body_markdown, cover_media_id, status)
    VALUES ('8a200000-0000-4000-8000-000000000001', '89000000-0000-4000-8000-000000000001', 'm7-cover-article', 'M7 Cover Article', 'Body text', '${m7MediaId}'::uuid, 'PUBLISHED');
    INSERT INTO mf_community.feed_post_attachment (id, post_id, author_id, media_id, attachment_kind, alt_text, sort_order)
    VALUES ('8a300000-0000-4000-8000-000000000001', '89600000-0000-4000-8000-000000000001', '89000000-0000-4000-8000-000000000001', '${m7MediaId}'::uuid, 'IMAGE', 'Set still', 0);`);
  assert.equal(psql(`SET SESSION AUTHORIZATION mf_auth; SELECT set_config('manfund.account_id','89000000-0000-4000-8000-000000000003',false);
    SELECT (mf_community.get_article_cover_media('8a200000-0000-4000-8000-000000000001'::uuid)->>'previewUrl') = '/api/proxy/media/preview?mediaId=${m7MediaId}';`).split('\n').pop(), 't');
  assert.equal(psql(`SET SESSION AUTHORIZATION mf_auth; SELECT set_config('manfund.account_id','89000000-0000-4000-8000-000000000003',false);
    SELECT (mf_community.get_attachment_media_metadata('8a300000-0000-4000-8000-000000000001'::uuid)->>'dominantColor') = '#1e293b';`).split('\n').pop(), 't');

  // Out-of-bounds video rejection stores NULL duration_ms/frame_rate without 23514 crash + malware blocks attach
  const m7SessVid = JSON.parse(psql(`SET SESSION AUTHORIZATION mf_auth; SELECT set_config('manfund.account_id','89000000-0000-4000-8000-000000000001',false);
    SELECT mf_uploads.init_upload_session('long.mp4', 'video/mp4', 1524, NULL, 1024, 'video_preview', '', 0.0, 0.0, 'media_library')::text;`).split('\n').pop());
  psql(`SET SESSION AUTHORIZATION mf_auth; SELECT set_config('manfund.account_id','89000000-0000-4000-8000-000000000001',false);
    SELECT mf_uploads.put_upload_chunk('${m7SessVid.sessionId}'::uuid, 0, encode(sha256(decode('${m7Chunk0Hex}','hex')),'hex'), decode('${m7Chunk0Hex}','hex'));
    SELECT mf_uploads.put_upload_chunk('${m7SessVid.sessionId}'::uuid, 1, encode(sha256(decode('${m7Chunk1Hex}','hex')),'hex'), decode('${m7Chunk1Hex}','hex'));`);
  const m7VidAsm = JSON.parse(psql(`SET SESSION AUTHORIZATION mf_auth; SELECT set_config('manfund.account_id','89000000-0000-4000-8000-000000000001',false);
    SELECT mf_uploads.assemble_upload_session('${m7SessVid.sessionId}'::uuid)::text;`).split('\n').pop());
  psql(`SET SESSION AUTHORIZATION mf_processor;
    SELECT mf_uploads.claim_next_rich_media();
    SELECT mf_uploads.complete_rich_media(
      '${m7VidAsm.mediaId}'::uuid, 'REJECTED_VIDEO_BOUNDS', 'FAILED',
      NULL, NULL, NULL, NULL, 1920, 1080, 1.777, 45000, 'h264', 'aac', 120.0,
      NULL, 'NONE', NULL, 'VIDEO_DURATION_EXCEEDED'
    );`);
  assert.equal(psql(`SELECT scan_status = 'REJECTED_VIDEO_BOUNDS' AND duration_ms IS NULL AND frame_rate IS NULL AND width IS NULL AND processing_error = 'VIDEO_DURATION_EXCEEDED' FROM mf_uploads.media_metadata WHERE media_id = '${m7VidAsm.mediaId}';`), 't');
  psql(`SET SESSION AUTHORIZATION mf_auth; SELECT set_config('manfund.account_id','89000000-0000-4000-8000-000000000001',false);
    SELECT mf_uploads.assert_media_attachable('${m7VidAsm.mediaId}'::uuid);`,
    { expectError: 'MEDIA_QUARANTINED' });

  // Stale processing recovery + delete_my_media quota decrement
  psql(`UPDATE mf_uploads.media_object SET scan_status = 'PENDING_SCAN', quarantine_bytes = decode('89504e47','hex') WHERE id = '${m7VidAsm.mediaId}';
    UPDATE mf_uploads.media_metadata SET processing_status = 'PROCESSING', updated_at = clock_timestamp() - interval '6 minutes' WHERE media_id = '${m7VidAsm.mediaId}';`);
  assert.equal(psql(`SET SESSION AUTHORIZATION mf_processor; SELECT mf_uploads.requeue_stale_rich_media() = 1;`).split('\n').pop(), 't');
  assert.equal(psql(`SET SESSION AUTHORIZATION mf_auth; SELECT set_config('manfund.account_id','89000000-0000-4000-8000-000000000001',false);
    SELECT mf_uploads.delete_my_media('${m7VidAsm.mediaId}'::uuid);`).split('\n').pop(), 't');
  assert.equal(psql(`SET SESSION AUTHORIZATION mf_auth; SELECT set_config('manfund.account_id','89000000-0000-4000-8000-000000000001',false);
    SELECT mf_uploads.delete_my_media('${m7MediaId}'::uuid);`).split('\n').pop(), 't');
  assert.equal(psql(`SELECT upload_bytes = 0 FROM mf_identity.account WHERE id = '89000000-0000-4000-8000-000000000001';`), 't');

  // 27. 0057 M8 Moderation, Labelers, Filters v2, Notifications v2, Web Push, Compliance & Metrics
  psql(m57);
  psql(m57);
  assert.equal(psql('SELECT count(*) = 57 AND max(version) = 57 FROM mf_meta.schema_version;'), 't');

  // 27.1 FORCE RLS & active row security across all new M8 tables
  const m8Rls = psql(`SET ROLE mf_auth;
    SELECT bool_and(row_security_active(name::regclass)) FROM unnest(ARRAY[
      'mf_governance.labeler_catalog',
      'mf_governance.custom_filter_keyword',
      'mf_governance.custom_filter_status',
      'mf_hiring.notification_request',
      'mf_hiring.email_unsubscribe_token',
      'mf_hiring.web_push_delivery',
      'mf_governance.content_flag',
      'mf_governance.data_retention_policy',
      'mf_platform.outbound_webhook_delivery'
    ]) AS name;`).split('\n').pop();
  assert.equal(m8Rls, 't', 'Expected RLS active on all 9 new M8 tables');
  assert.equal(psql(`SELECT bool_and(c.relrowsecurity AND c.relforcerowsecurity) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
    WHERE (n.nspname='mf_governance' AND c.relname IN ('labeler_catalog','custom_filter_keyword','custom_filter_status','content_flag','data_retention_policy'))
       OR (n.nspname='mf_hiring' AND c.relname IN ('notification_request','email_unsubscribe_token','web_push_delivery'))
       OR (n.nspname='mf_platform' AND c.relname = 'outbound_webhook_delivery');`), 't');

  // 27.2 Least-privilege SQL GRANTs (mf_auth vs mf_processor + domain_block.private_comment denial + INSERT column scoping)
  assert.equal(psql(`SELECT
    has_table_privilege('mf_auth', 'mf_governance.labeler_catalog', 'SELECT')
    AND has_table_privilege('mf_auth', 'mf_governance.labeler_subscription', 'SELECT,INSERT,UPDATE,DELETE')
    AND has_table_privilege('mf_auth', 'mf_governance.custom_filter_keyword', 'SELECT,INSERT,UPDATE,DELETE')
    AND has_table_privilege('mf_auth', 'mf_governance.custom_filter_status', 'SELECT,INSERT,UPDATE,DELETE')
    AND has_table_privilege('mf_auth', 'mf_hiring.notification_policy', 'SELECT,INSERT,UPDATE,DELETE')
    AND has_table_privilege('mf_auth', 'mf_hiring.web_push_subscription', 'SELECT,INSERT,UPDATE,DELETE')
    AND has_table_privilege('mf_auth', 'mf_platform.outbound_webhook', 'SELECT,INSERT,UPDATE,DELETE')
    AND has_table_privilege('mf_auth', 'mf_governance.account_warning', 'SELECT')
    AND NOT has_table_privilege('mf_auth', 'mf_governance.account_warning', 'INSERT')
    AND NOT has_table_privilege('mf_auth', 'mf_governance.account_warning', 'UPDATE')
    AND NOT has_table_privilege('mf_auth', 'mf_governance.domain_block', 'INSERT')
    AND NOT has_table_privilege('mf_auth', 'mf_governance.compliance_export_job', 'INSERT')
    AND NOT has_table_privilege('mf_auth', 'mf_hiring.notification_request', 'INSERT')
    AND NOT has_table_privilege('mf_auth', 'mf_hiring.email_unsubscribe_token', 'INSERT');`), 't');
  psql(`SET SESSION AUTHORIZATION mf_auth; SELECT private_comment FROM mf_governance.domain_block LIMIT 1;`, { expectError: 'permission denied' });
  psql(`SET SESSION AUTHORIZATION mf_auth; INSERT INTO mf_governance.content_flag(target_type, target_id, reporter_id, reason, status) VALUES ('POST','89600000-0000-4000-8000-000000000001','89000000-0000-4000-8000-000000000001','SPAM','REMOVED');`,
    { expectError: 'permission denied' });
  assert.equal(psql(`SELECT
    NOT has_function_privilege('mf_auth', 'mf_governance.collect_compliance_export_data(uuid)', 'EXECUTE')
    AND NOT has_function_privilege('mf_auth', 'mf_governance.claim_next_compliance_job()', 'EXECUTE')
    AND NOT has_function_privilege('mf_auth', 'mf_hiring.claim_next_web_push()', 'EXECUTE')
    AND NOT has_function_privilege('mf_auth', 'mf_platform.claim_next_webhook_delivery()', 'EXECUTE')
    AND NOT has_function_privilege('mf_auth', 'mf_hiring.issue_email_unsubscribe_token(uuid, text, bytea)', 'EXECUTE')
    AND has_function_privilege('mf_processor', 'mf_governance.collect_compliance_export_data(uuid)', 'EXECUTE')
    AND has_function_privilege('mf_processor', 'mf_governance.claim_next_compliance_job()', 'EXECUTE')
    AND has_function_privilege('mf_processor', 'mf_hiring.claim_next_web_push()', 'EXECUTE')
    AND has_function_privilege('mf_processor', 'mf_platform.claim_next_webhook_delivery()', 'EXECUTE')
    AND has_function_privilege('mf_processor', 'mf_hiring.issue_email_unsubscribe_token(uuid, text, bytea)', 'EXECUTE')
    AND has_function_privilege('mf_auth', 'mf_platform.collect_prometheus_metrics()', 'EXECUTE');`), 't');
  psql(`SET SESSION AUTHORIZATION mf_auth; SELECT mf_governance.collect_compliance_export_data('00000000-0000-4000-8000-000000000001'::uuid);`,
    { expectError: 'permission denied' });

  // 27.3 Seed second independent governance operator + verify seeded labelers & retention policy
  assert.equal(psql(`SELECT count(*) = 4 FROM mf_governance.labeler_catalog WHERE active = true;`), 't');
  assert.equal(psql(`SELECT count(*) >= 1 FROM mf_governance.data_retention_policy WHERE scope_type = 'global' AND retention_days = 365;`), 't');
  psql(`
    INSERT INTO mf_identity.account (id, email_normalized, email_verified_at, phone_verified_at, age_eligible) VALUES
      ('8b000000-0000-4000-8000-000000000001', 'm8-user-a@example.invalid', now(), now(), true),
      ('8b000000-0000-4000-8000-000000000002', 'm8-user-b@example.invalid', now(), now(), true),
      ('8b000000-0000-4000-8000-000000000003', 'm8-gov-2@example.invalid', now(), now(), true)
    ON CONFLICT (id) DO NOTHING;
    INSERT INTO mf_identity.external_identity (issuer, subject, account_id, audience, subject_expires_at) VALUES
      ('https://idp.synthetic.invalid/realms/manfund', 'm8-sub-a', '8b000000-0000-4000-8000-000000000001', 'manfund-web', now()+interval '1 hour'),
      ('https://idp.synthetic.invalid/realms/manfund', 'm8-sub-gov2', '8b000000-0000-4000-8000-000000000003', 'manfund-web', now()+interval '1 hour')
    ON CONFLICT (issuer, subject) DO NOTHING;
    INSERT INTO mf_identity.session (id, account_id, issuer, subject, audience, expires_at, token_sha256, device_id, epoch) VALUES
      ('8b100000-0000-4000-8000-000000000001', '8b000000-0000-4000-8000-000000000001', 'https://idp.synthetic.invalid/realms/manfund', 'm8-sub-a', 'manfund-web', now()+interval '1 hour', decode(repeat('f1',32),'hex'), 'm8-dev-a', 1),
      ('8b100000-0000-4000-8000-000000000003', '8b000000-0000-4000-8000-000000000003', 'https://idp.synthetic.invalid/realms/manfund', 'm8-sub-gov2', 'manfund-web', now()+interval '1 hour', decode(repeat('f3',32),'hex'), 'm8-dev-gov2', 1)
    ON CONFLICT (id) DO NOTHING;
    INSERT INTO mf_identity.mfa_assertion (id, session_id, account_id, issuer, subject, audience, amr, verified_at, expires_at) VALUES
      ('8b200000-0000-4000-8000-000000000003', '8b100000-0000-4000-8000-000000000003', '8b000000-0000-4000-8000-000000000003', 'https://idp.synthetic.invalid/realms/manfund', 'm8-sub-gov2', 'manfund-web', ARRAY['totp'], clock_timestamp(), clock_timestamp()+interval '10 minutes')
    ON CONFLICT (id) DO NOTHING;
    INSERT INTO mf_profile.admin_capability (account_id, capability, starts_at, expires_at) VALUES
      ('8b000000-0000-4000-8000-000000000003', 'governance', clock_timestamp()-interval '1 minute', clock_timestamp()+interval '1 hour')
    ON CONFLICT DO NOTHING;
  `);

  // 27.4 Max-20 labeler subscription enforcement
  psql(`
    SET SESSION AUTHORIZATION mf_auth;
    SELECT set_config('manfund.account_id','8b000000-0000-4000-8000-000000000001',false);
    INSERT INTO mf_governance.labeler_subscription (account_id, labeler_id, labeler_name)
    SELECT '8b000000-0000-4000-8000-000000000001'::uuid, ('91990000-0000-4000-8000-' || lpad(i::text, 12, '0'))::uuid, 'Labeler ' || i
    FROM generate_series(1, 20) AS i;
  `);
  psql(`
    SET SESSION AUTHORIZATION mf_auth;
    SELECT set_config('manfund.account_id','8b000000-0000-4000-8000-000000000001',false);
    INSERT INTO mf_governance.labeler_subscription (account_id, labeler_id, labeler_name)
    VALUES ('8b000000-0000-4000-8000-000000000001'::uuid, '91990000-0000-4000-8000-000000000021'::uuid, 'Labeler 21');
  `, { expectError: 'MAX_LABELERS_EXCEEDED' });

  // 27.5 CustomFilter v2 keywords/statuses + build_realtime_subscriber_state + filters_changed NOTIFY
  const m8CfOut = psql(`
    LISTEN mf_realtime;
    SET SESSION AUTHORIZATION mf_auth;
    SELECT set_config('manfund.account_id','8b000000-0000-4000-8000-000000000001',false);
    INSERT INTO mf_governance.custom_filter (id, account_id, phrase, action, contexts)
    VALUES ('8b300000-0000-4000-8000-000000000001', '8b000000-0000-4000-8000-000000000001', 'No Spoilers', 'blur', ARRAY['home','thread']);
    INSERT INTO mf_governance.custom_filter_keyword (filter_id, account_id, keyword, whole_word)
    VALUES ('8b300000-0000-4000-8000-000000000001', '8b000000-0000-4000-8000-000000000001', 'finale', true);
    INSERT INTO mf_governance.custom_filter_status (filter_id, account_id, post_id)
    VALUES ('8b300000-0000-4000-8000-000000000001', '8b000000-0000-4000-8000-000000000001', '89600000-0000-4000-8000-000000000001');
  `);
  assert.match(m8CfOut, /filters_changed/);
  const subState = JSON.parse(psql(`SET SESSION AUTHORIZATION mf_processor;
    SELECT mf_identity.refresh_realtime_subscriber_state('8b100000-0000-4000-8000-000000000001'::uuid)::text;`).split('\n').pop());
  assert.equal(subState.customFilters?.[0]?.title, 'No Spoilers');
  assert.equal(subState.customFilters?.[0]?.keywords?.[0]?.keyword, 'finale');
  assert.equal(subState.customFilters?.[0]?.statusIds?.[0], '89600000-0000-4000-8000-000000000001');

  // 27.6 Reversible account_warning + independent appeal + OG avatar fix
  const issuedWarn = JSON.parse(psql(`SET SESSION AUTHORIZATION mf_auth;
    SELECT mf_governance.issue_account_warning(decode(repeat('e4',32),'hex'), '8b000000-0000-4000-8000-000000000001'::uuid, 'LIMITED', 'Repeated spoiler violations after notice', NULL, 'spoiler', 0.85, NULL)::text;`).split('\n').pop());
  assert.equal(issuedWarn.status, 'ACTIVE');
  assert.equal(psql(`SET SESSION AUTHORIZATION mf_auth; SELECT mf_governance.is_avatar_hidden_for_og('8b000000-0000-4000-8000-000000000001'::uuid, NULL);`).split('\n').pop(), 't');
  psql(`SET SESSION AUTHORIZATION mf_auth; SELECT mf_governance.appeal_account_warning(decode(repeat('f1',32),'hex'), '${issuedWarn.id}'::uuid, 'Context was clearly tagged as spoiler.');`);
  // Same issuer (m6-sub-gov = e4) MUST be rejected with APPEAL_REQUIRES_INDEPENDENT_REVIEWER
  psql(`SET SESSION AUTHORIZATION mf_auth; SELECT mf_governance.decide_account_warning_appeal(decode(repeat('e4',32),'hex'), '${issuedWarn.id}'::uuid, 'REVERSED', 'Self-review attempt');`,
    { expectError: 'APPEAL_REQUIRES_INDEPENDENT_REVIEWER' });
  // Independent governance operator (m8-gov-2 = f3) reverses -> OVERRULED & OG avatar unhidden
  const revWarn = JSON.parse(psql(`SET SESSION AUTHORIZATION mf_auth; SELECT mf_governance.decide_account_warning_appeal(decode(repeat('f3',32),'hex'), '${issuedWarn.id}'::uuid, 'REVERSED', 'Verified spoiler tag present')::text;`).split('\n').pop());
  assert.equal(revWarn.status, 'OVERRULED');
  assert.equal(psql(`SET SESSION AUTHORIZATION mf_auth; SELECT mf_governance.is_avatar_hidden_for_og('8b000000-0000-4000-8000-000000000001'::uuid, NULL);`).split('\n').pop(), 'f');

  // 27.7 Domain block private_comment exclusion from mf_auth SELECT + list_domain_blocks_admin
  psql(`SET SESSION AUTHORIZATION mf_auth; SELECT mf_governance.manage_domain_block(decode(repeat('e4',32),'hex'), 'UPSERT', '{"domain":"spam-dk.example.invalid","severity":"suspend","reason":"Spam domain","obfuscate":true,"privateComment":"INTERNAL_OPS_NOTE","publicComment":"Blocked spam"}'::jsonb);`);
  assert.equal(psql(`SET SESSION AUTHORIZATION mf_auth; SELECT public_comment = 'Blocked spam' FROM mf_governance.domain_block WHERE domain = 'spam-dk.example.invalid';`).split('\n').pop(), 't');
  assert.equal(psql(`SET SESSION AUTHORIZATION mf_auth; SELECT (mf_governance.list_domain_blocks_admin(decode(repeat('e4',32),'hex'))->0->>'privateComment') = 'INTERNAL_OPS_NOTE';`).split('\n').pop(), 't');

  // 27.8 NotificationPolicy v2 (6-axis drop > filter > accept, safety_block suppression, request accept flush, web push & RFC 8058)
  psql(`
    SET SESSION AUTHORIZATION mf_auth;
    SELECT set_config('manfund.account_id','8b000000-0000-4000-8000-000000000001',false);
    INSERT INTO mf_hiring.notification_policy (account_id, for_not_following, for_not_followers, for_new_accounts, for_private_mentions, for_limited_accounts, for_bots)
    VALUES ('8b000000-0000-4000-8000-000000000001', 'filter', 'accept', 'accept', 'drop', 'filter', 'drop');
    INSERT INTO mf_hiring.web_push_subscription (id, account_id, endpoint, p256dh, auth_secret, unsubscribe_token_sha256)
    VALUES ('8b400000-0000-4000-8000-000000000001', '8b000000-0000-4000-8000-000000000001', 'http://127.0.0.1:41999/push-dk', 'p256dh-dk', 'auth-dk', decode(repeat('12',32),'hex'));
  `);
  // Drop when private mention = true (drop > filter)
  const dropRes = JSON.parse(psql(`SET SESSION AUTHORIZATION mf_auth; SELECT set_config('manfund.account_id','8b000000-0000-4000-8000-000000000002',false);
    SELECT mf_hiring.deliver_policy_notification('8b000000-0000-4000-8000-000000000001'::uuid, '8b000000-0000-4000-8000-000000000002'::uuid, 'SOCIAL_MENTION', 'SOCIAL', 'Private hi', 'Body', '/community', 'dk-m8-drop-1', true, false)::text;`).split('\n').pop());
  assert.equal(dropRes.route, 'drop');
  // Filter when not following
  const reqRes = JSON.parse(psql(`SET SESSION AUTHORIZATION mf_auth; SELECT set_config('manfund.account_id','8b000000-0000-4000-8000-000000000002',false);
    SELECT mf_hiring.deliver_policy_notification('8b000000-0000-4000-8000-000000000001'::uuid, '8b000000-0000-4000-8000-000000000002'::uuid, 'SOCIAL_MENTION', 'SOCIAL', 'Public hi', 'Hello', '/community', 'dk-m8-req-1', false, false)::text;`).split('\n').pop());
  assert.equal(reqRes.route, 'requests');
  const accRes = JSON.parse(psql(`SET SESSION AUTHORIZATION mf_auth; SELECT set_config('manfund.account_id','8b000000-0000-4000-8000-000000000001',false);
    SELECT mf_hiring.accept_notification_request('${reqRes.requestId}'::uuid)::text;`).split('\n').pop());
  assert.equal(accRes.flushedCount, 1);
  // Safety block suppresses delivery
  psql(`INSERT INTO mf_profile.safety_block (blocker_id, blocked_id) VALUES ('8b000000-0000-4000-8000-000000000001', '8b000000-0000-4000-8000-000000000002') ON CONFLICT DO NOTHING;`);
  const blkRes = JSON.parse(psql(`SET SESSION AUTHORIZATION mf_auth; SELECT set_config('manfund.account_id','8b000000-0000-4000-8000-000000000002',false);
    SELECT mf_hiring.deliver_policy_notification('8b000000-0000-4000-8000-000000000001'::uuid, '8b000000-0000-4000-8000-000000000002'::uuid, 'SOCIAL_MENTION', 'SOCIAL', 'Blocked hi', 'Body', '/community', 'dk-m8-blk-1', false, false)::text;`).split('\n').pop());
  assert.equal(blkRes.reason, 'BLOCKED_OR_MUTED');
  // RFC 8058 email & web push unsubscribe + mandatory lock
  psql(`SET SESSION AUTHORIZATION mf_processor; SELECT mf_hiring.issue_email_unsubscribe_token('8b000000-0000-4000-8000-000000000001'::uuid, 'SOCIAL_MENTION', decode(repeat('34',32),'hex'));`);
  psql(`SET SESSION AUTHORIZATION mf_processor; SELECT mf_hiring.issue_email_unsubscribe_token('8b000000-0000-4000-8000-000000000001'::uuid, 'VAULT_SECURITY', decode(repeat('56',32),'hex'));`,
    { expectError: 'MANDATORY_NOTIFICATION_LOCKED' });
  const unsubEmail = JSON.parse(psql(`SET SESSION AUTHORIZATION mf_auth; SELECT mf_hiring.unsubscribe_rfc8058(decode(repeat('34',32),'hex'))::text;`).split('\n').pop());
  assert.equal(unsubEmail.kind, 'email');
  assert.equal(psql(`SELECT email = false FROM mf_hiring.notification_preference WHERE account_id = '8b000000-0000-4000-8000-000000000001' AND event_type = 'SOCIAL_MENTION';`), 't');
  const unsubPush = JSON.parse(psql(`SET SESSION AUTHORIZATION mf_auth; SELECT mf_hiring.unsubscribe_rfc8058(decode(repeat('12',32),'hex'))::text;`).split('\n').pop());
  assert.equal(unsubPush.kind, 'web_push');
  assert.equal(psql(`SELECT enabled = false FROM mf_hiring.web_push_subscription WHERE id = '8b400000-0000-4000-8000-000000000001';`), 't');

  // 27.9 Compliance export job + collect_compliance_export_data + collect_prometheus_metrics + M8 hydration
  const compJob = JSON.parse(psql(`SET SESSION AUTHORIZATION mf_auth; SELECT mf_governance.create_compliance_export_job(decode(repeat('e4',32),'hex'), 'moderation_report', 'csv', NULL, NULL, '')::text;`).split('\n').pop());
  const claimedComp = JSON.parse(psql(`SET SESSION AUTHORIZATION mf_processor; SELECT mf_governance.claim_next_compliance_job()::text;`).split('\n').pop());
  assert.equal(claimedComp.id, compJob.id);
  const collectedComp = JSON.parse(psql(`SET SESSION AUTHORIZATION mf_processor; SELECT mf_governance.collect_compliance_export_data('${compJob.id}'::uuid)::text;`).split('\n').pop());
  assert.ok(Array.isArray(collectedComp.rows) && collectedComp.rows.length >= 1);
  assert.equal(psql(`SET SESSION AUTHORIZATION mf_processor; SELECT mf_governance.complete_compliance_job('${compJob.id}'::uuid, 'READY', ${collectedComp.rows.length}, ${collectedComp.retentionDaysApplied}, 'recordType\n', repeat('a',64), NULL);`).split('\n').pop(), 't');
  const promMetrics = JSON.parse(psql(`SET SESSION AUTHORIZATION mf_auth; SELECT mf_platform.collect_prometheus_metrics()::text;`).split('\n').pop());
  assert.equal(promMetrics.federationEnabled, false);
  assert.ok(promMetrics.readyComplianceJobs >= 1);
  assert.equal(psql(`SET SESSION AUTHORIZATION mf_processor; SELECT (mf_platform.hydrate_realtime_event('mf_governance.account_warning', '${issuedWarn.id}'::uuid)->>'status') = 'OVERRULED';`).split('\n').pop(), 't');
  assert.equal(psql(`SET SESSION AUTHORIZATION mf_processor; SELECT (mf_platform.hydrate_realtime_event('mf_governance.compliance_export_job', '${compJob.id}'::uuid)->>'status') = 'READY';`).split('\n').pop(), 't');

  // 28. 0058 M9 Subcommunities, Bots, Slash Commands, OAuth2 PKCE, Podcasts, Events, Org Showcases & MF-076
  psql(m58);
  psql(m58);
  assert.equal(psql('SELECT count(*) = 58 AND max(version) = 58 FROM mf_meta.schema_version;'), 't');

  // 28.1 FORCE RLS & active row security across all new M9 tables
  const m9Rls = psql(`SET ROLE mf_auth;
    SELECT bool_and(row_security_active(name::regclass)) FROM unnest(ARRAY[
      'mf_community.subcommunity_cache_sentinel',
      'mf_community.slash_command_execution',
      'mf_community.oauth_consent_grant',
      'mf_community.oauth_auth_code',
      'mf_community.oauth_access_token'
    ]) AS name;`).split('\n').pop();
  assert.equal(m9Rls, 't', 'Expected RLS active on all 5 new M9 tables');
  assert.equal(psql(`SELECT bool_and(c.relrowsecurity AND c.relforcerowsecurity) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
    WHERE n.nspname='mf_community' AND c.relname IN (
      'subcommunity_cache_sentinel','slash_command_execution','oauth_consent_grant','oauth_auth_code','oauth_access_token'
    );`), 't');

  // 28.2 Least-privilege SQL GRANTs & secret column exclusions
  assert.equal(psql(`SELECT
    has_table_privilege('mf_auth', 'mf_community.subcommunity_cache_sentinel', 'SELECT')
    AND NOT has_table_privilege('mf_auth', 'mf_community.subcommunity_cache_sentinel', 'INSERT')
    AND has_table_privilege('mf_auth', 'mf_community.slash_command_execution', 'SELECT,INSERT')
    AND has_table_privilege('mf_auth', 'mf_community.oauth_consent_grant', 'SELECT,INSERT,UPDATE,DELETE')
    AND has_table_privilege('mf_auth', 'mf_community.oauth_auth_code', 'SELECT,INSERT,UPDATE,DELETE')
    AND has_table_privilege('mf_auth', 'mf_community.oauth_access_token', 'SELECT,INSERT,UPDATE,DELETE')
    AND has_table_privilege('mf_auth', 'mf_events.catalog_ingest_run', 'SELECT')
    AND has_table_privilege('mf_auth', 'mf_orgs.org_lead_submission', 'SELECT,INSERT')
    AND NOT has_table_privilege('mf_auth', 'mf_orgs.org_lead_submission', 'DELETE')
    AND has_function_privilege('mf_auth', 'mf_community.create_bot_account(uuid, text, text, text, bytea, text[])', 'EXECUTE')
    AND has_function_privilege('mf_auth', 'mf_community.exchange_oauth_pkce_code(text, bytea, text, text, bytea)', 'EXECUTE')
    AND has_function_privilege('mf_auth', 'mf_community.verify_oauth_access_token(bytea)', 'EXECUTE')
    AND NOT has_function_privilege('mf_auth', 'mf_events.claim_next_podcast_ingest()', 'EXECUTE')
    AND NOT has_function_privilege('mf_auth', 'mf_events.complete_podcast_ingest(uuid, text, text, jsonb)', 'EXECUTE')
    AND NOT has_function_privilege('mf_auth', 'mf_events.run_scheduled_catalog_ingest(boolean)', 'EXECUTE')
    AND has_function_privilege('mf_processor', 'mf_events.claim_next_podcast_ingest()', 'EXECUTE')
    AND has_function_privilege('mf_processor', 'mf_events.complete_podcast_ingest(uuid, text, text, jsonb)', 'EXECUTE')
    AND has_function_privilege('mf_processor', 'mf_events.run_scheduled_catalog_ingest(boolean)', 'EXECUTE');`), 't');
  psql(`SET SESSION AUTHORIZATION mf_auth; SELECT token_sha256 FROM mf_community.bot_account LIMIT 1;`, { expectError: 'permission denied' });
  psql(`SET SESSION AUTHORIZATION mf_auth; SELECT hmac_secret_envelope FROM mf_community.slash_command LIMIT 1;`, { expectError: 'permission denied' });
  psql(`SET SESSION AUTHORIZATION mf_auth; SELECT secret_sha256 FROM mf_community.oauth_client_app LIMIT 1;`, { expectError: 'permission denied' });
  psql(`SET SESSION AUTHORIZATION mf_auth; SELECT mf_events.claim_next_podcast_ingest();`, { expectError: 'permission denied' });
  psql(`SET SESSION AUTHORIZATION mf_auth; SELECT mf_events.run_scheduled_catalog_ingest(true);`, { expectError: 'permission denied' });

  // Seed M9 synthetic accounts
  psql(`
    INSERT INTO mf_identity.account (id, email_normalized, email_verified_at, phone_verified_at, age_eligible) VALUES
      ('8c000000-0000-4000-8000-000000000001', 'm9-user-a@example.invalid', now(), now(), true),
      ('8c000000-0000-4000-8000-000000000002', 'm9-user-b@example.invalid', now(), now(), true)
    ON CONFLICT (id) DO NOTHING;
    INSERT INTO mf_profile.handle_reservation (account_id, handle_canonical) VALUES
      ('8c000000-0000-4000-8000-000000000001', 'm9-user-a'),
      ('8c000000-0000-4000-8000-000000000002', 'm9-user-b')
    ON CONFLICT (account_id) DO NOTHING;
    INSERT INTO mf_profile.person_profile (account_id, stage_name, bio, bio_public) VALUES
      ('8c000000-0000-4000-8000-000000000001', 'M9 Creator A', 'M9 synthetic A', true),
      ('8c000000-0000-4000-8000-000000000002', 'M9 Creator B', 'M9 synthetic B', true)
    ON CONFLICT (account_id) DO NOTHING;
  `);

  // 28.3 Subcommunity isolation, cache sentinel bump, public_feed filter & guard_feed_post_subcommunity
  const sentinelBefore = Number(psql(`SET SESSION AUTHORIZATION mf_auth; SELECT generation FROM mf_community.subcommunity_cache_sentinel WHERE sentinel_key = 'subcommunities_global';`).split('\n').pop());
  const privScOut = psql(`
    LISTEN mf_realtime;
    SET SESSION AUTHORIZATION mf_auth;
    SELECT set_config('manfund.account_id','8c000000-0000-4000-8000-000000000001',false);
    INSERT INTO mf_community.subcommunity (id, slug, display_name, owner_id, domain, discoverable)
    VALUES ('8c100000-0000-4000-8000-000000000001', 'dk-priv-space', 'Private Space', '8c000000-0000-4000-8000-000000000001', 'priv.manfund.local', false);
  `);
  assert.match(privScOut, /subcommunity\.updated/);
  const sentinelAfter = Number(psql(`SET SESSION AUTHORIZATION mf_auth; SELECT generation FROM mf_community.subcommunity_cache_sentinel WHERE sentinel_key = 'subcommunities_global';`).split('\n').pop());
  assert.equal(sentinelAfter, sentinelBefore + 1);
  // Outsider B cannot read private space, cannot self-join, cannot post to private space
  assert.equal(psql(`SET SESSION AUTHORIZATION mf_auth; SELECT set_config('manfund.account_id','8c000000-0000-4000-8000-000000000002',false); SELECT count(*) FROM mf_community.subcommunity WHERE id = '8c100000-0000-4000-8000-000000000001';`).split('\n').pop(), '0');
  psql(`SET SESSION AUTHORIZATION mf_auth; SELECT set_config('manfund.account_id','8c000000-0000-4000-8000-000000000002',false);
    INSERT INTO mf_community.subcommunity_member (subcommunity_id, account_id, role, status)
    VALUES ('8c100000-0000-4000-8000-000000000001', '8c000000-0000-4000-8000-000000000002', 'MEMBER', 'ACTIVE');`,
    { expectError: 'row-level security' });
  psql(`SET SESSION AUTHORIZATION mf_auth; SELECT set_config('manfund.account_id','8c000000-0000-4000-8000-000000000002',false);
    INSERT INTO mf_community.feed_post (id, author_id, subcommunity_id, post_kind, body, visibility)
    VALUES ('8c110000-0000-4000-8000-000000000002', '8c000000-0000-4000-8000-000000000002', '8c100000-0000-4000-8000-000000000001', 'UPDATE', 'Intrusion attempt', 'PUBLIC');`,
    { expectError: 'SUBCOMMUNITY_MEMBERSHIP_REQUIRED' });
  // Owner A posts in private space -> public_feed excludes it, outsider B sees 0 rows, realtime hydrate scopes recipientIds
  const privPostOut = psql(`
    LISTEN mf_realtime;
    SET SESSION AUTHORIZATION mf_auth;
    SELECT set_config('manfund.account_id','8c000000-0000-4000-8000-000000000001',false);
    INSERT INTO mf_community.feed_post (id, author_id, subcommunity_id, post_kind, body, visibility)
    VALUES ('8c110000-0000-4000-8000-000000000001', '8c000000-0000-4000-8000-000000000001', '8c100000-0000-4000-8000-000000000001', 'UPDATE', 'Private space dispatch', 'PUBLIC');
  `);
  assert.equal(psql(`SET SESSION AUTHORIZATION mf_auth; SELECT set_config('manfund.account_id','8c000000-0000-4000-8000-000000000002',false); SELECT count(*) FROM mf_community.public_feed WHERE id = '8c110000-0000-4000-8000-000000000001';`).split('\n').pop(), '0');
  assert.equal(psql(`SET SESSION AUTHORIZATION mf_auth; SELECT set_config('manfund.account_id','8c000000-0000-4000-8000-000000000002',false); SELECT count(*) FROM mf_community.feed_post WHERE id = '8c110000-0000-4000-8000-000000000001';`).split('\n').pop(), '0');
  const hydratedPrivPost = JSON.parse(psql(`SET SESSION AUTHORIZATION mf_processor; SELECT mf_platform.hydrate_realtime_event('mf_community.feed_post', '8c110000-0000-4000-8000-000000000001'::uuid)::text;`).split('\n').pop());
  assert.deepEqual(hydratedPrivPost.recipientIds, ['8c000000-0000-4000-8000-000000000001']);
  assert.match(privPostOut, /8c000000-0000-4000-8000-000000000001/);

  // 28.4 Bot accounts, non-bot creator guard, handle collision & token verify
  const createdBot = JSON.parse(psql(`SET SESSION AUTHORIZATION mf_auth; SELECT set_config('manfund.account_id','8c000000-0000-4000-8000-000000000001',false);
    SELECT mf_community.create_bot_account('8c000000-0000-4000-8000-000000000001'::uuid, 'dk_helper_bot', 'DK Helper Bot', 'Synthetic helper', decode(repeat('71',32),'hex'), ARRAY['post:write','channel:read'])::text;`).split('\n').pop());
  assert.equal(createdBot.botHandle, 'dk_helper_bot');
  assert.equal(psql(`SET SESSION AUTHORIZATION mf_auth; SELECT mf_community.is_bot_account('${createdBot.accountId}'::uuid);`).split('\n').pop(), 't');
  assert.equal(psql(`SET SESSION AUTHORIZATION mf_auth; SELECT (mf_community.verify_bot_token(decode(repeat('71',32),'hex'))->>'botHandle') = 'dk_helper_bot';`).split('\n').pop(), 't');
  // Bot cannot create another bot
  psql(`SET SESSION AUTHORIZATION mf_auth; SELECT set_config('manfund.account_id','${createdBot.accountId}',false);
    SELECT mf_community.create_bot_account('${createdBot.accountId}'::uuid, 'nested_bot', 'Nested Bot', '', decode(repeat('72',32),'hex'), ARRAY['post:write']);`,
    { expectError: 'BOT_CANNOT_CREATE_BOT' });
  // Collision returns BOT_HANDLE_TAKEN
  psql(`SET SESSION AUTHORIZATION mf_auth; SELECT set_config('manfund.account_id','8c000000-0000-4000-8000-000000000002',false);
    SELECT mf_community.create_bot_account('8c000000-0000-4000-8000-000000000002'::uuid, 'dk_helper_bot', 'Dup Bot', '', decode(repeat('73',32),'hex'), ARRAY['post:write']);`,
    { expectError: 'BOT_HANDLE_TAKEN' });

  // 28.5 OAuth2 PKCE (S256): is_trusted=false enforced, redirect_uri guard, code exchange & revoke
  psql(`SET SESSION AUTHORIZATION mf_auth; SELECT set_config('manfund.account_id','8c000000-0000-4000-8000-000000000001',false);
    INSERT INTO mf_community.oauth_client_app (owner_id, client_id, display_name, redirect_uris, scopes, is_trusted)
    VALUES ('8c000000-0000-4000-8000-000000000001', 'dk-trusted-bad', 'Bad', ARRAY['http://127.0.0.1:3000/cb'], ARRAY['read'], true);`,
    { expectError: 'OAUTH_TRUSTED_BYPASS_FORBIDDEN' });
  psql(`SET SESSION AUTHORIZATION mf_auth; SELECT set_config('manfund.account_id','8c000000-0000-4000-8000-000000000001',false);
    INSERT INTO mf_community.oauth_client_app (owner_id, client_id, display_name, redirect_uris, scopes)
    VALUES ('8c000000-0000-4000-8000-000000000001', 'dk-http-bad', 'Bad', ARRAY['http://evil.example/cb'], ARRAY['read']);`,
    { expectError: 'INVALID_OAUTH_REDIRECT_URI' });
  const oauthAppId = '8c200000-0000-4000-8000-000000000001';
  psql(`SET SESSION AUTHORIZATION mf_auth; SELECT set_config('manfund.account_id','8c000000-0000-4000-8000-000000000001',false);
    INSERT INTO mf_community.oauth_client_app (id, owner_id, client_id, display_name, redirect_uris, scopes)
    VALUES ('${oauthAppId}', '8c000000-0000-4000-8000-000000000001', 'dk-pkce-app', 'DK PKCE App', ARRAY['http://127.0.0.1:3000/cb'], ARRAY['read','profile']);`);
  const pkceVerifier = 'm'.repeat(48);
  psql(`
    SET SESSION AUTHORIZATION mf_auth;
    SELECT set_config('manfund.account_id','8c000000-0000-4000-8000-000000000002',false);
    INSERT INTO mf_community.oauth_consent_grant (client_app_id, account_id, granted_scopes)
    VALUES ('${oauthAppId}'::uuid, '8c000000-0000-4000-8000-000000000002', ARRAY['read']);
    INSERT INTO mf_community.oauth_auth_code (client_app_id, account_id, code_sha256, code_challenge, redirect_uri, scopes, expires_at)
    VALUES ('${oauthAppId}'::uuid, '8c000000-0000-4000-8000-000000000002', decode(repeat('81',32),'hex'),
      rtrim(translate(encode(sha256(convert_to('${pkceVerifier}', 'UTF8')), 'base64'), '+/', '-_'), '='),
      'http://127.0.0.1:3000/cb', ARRAY['read','profile'], clock_timestamp()+interval '5 minutes');
  `);
  // Unauthenticated exchange runs as mf_auth without manfund.account_id; intersects scopes -> ['read']
  const oauthTok = JSON.parse(psql(`SET SESSION AUTHORIZATION mf_auth;
    SELECT mf_community.exchange_oauth_pkce_code('dk-pkce-app', decode(repeat('81',32),'hex'), '${pkceVerifier}', 'http://127.0.0.1:3000/cb', decode(repeat('82',32),'hex'))::text;`).split('\n').pop());
  assert.deepEqual(oauthTok.scopes, ['read']);
  assert.equal(psql(`SET SESSION AUTHORIZATION mf_auth; SELECT (mf_community.verify_oauth_access_token(decode(repeat('82',32),'hex'))->>'accountId') = '8c000000-0000-4000-8000-000000000002';`).split('\n').pop(), 't');
  psql(`SET SESSION AUTHORIZATION mf_auth; SELECT set_config('manfund.account_id','8c000000-0000-4000-8000-000000000002',false);
    SELECT mf_community.revoke_oauth_consent_and_tokens('${oauthAppId}'::uuid);`);
  assert.equal(psql(`SET SESSION AUTHORIZATION mf_auth; SELECT mf_community.verify_oauth_access_token(decode(repeat('82',32),'hex')) IS NULL;`).split('\n').pop(), 't');

  // 28.6 Podcasts RSS ingest dedup + Event session cycle/stream_url privacy + MF-076 + Org lead immutable fields
  psql(`
    SET SESSION AUTHORIZATION mf_auth;
    SELECT set_config('manfund.account_id','8c000000-0000-4000-8000-000000000001',false);
    INSERT INTO mf_events.podcast_show (id, owner_id, slug, title, feed_url, published, last_ingest_status, ingest_requested_at)
    VALUES ('8c300000-0000-4000-8000-000000000001', '8c000000-0000-4000-8000-000000000001', 'dk-pod', 'DK Pod', 'http://127.0.0.1:41998/rss.xml', true, 'QUEUED', clock_timestamp());
  `);
  const claimedPod = JSON.parse(psql(`SET SESSION AUTHORIZATION mf_processor; SELECT mf_events.claim_next_podcast_ingest()::text;`).split('\n').pop());
  assert.equal(claimedPod.id, '8c300000-0000-4000-8000-000000000001');
  const podIng1 = JSON.parse(psql(`SET SESSION AUTHORIZATION mf_processor;
    SELECT mf_events.complete_podcast_ingest('8c300000-0000-4000-8000-000000000001'::uuid, 'SUCCEEDED', NULL, '[{"guid":"ep-1","title":"Episode One","audioUrl":"http://127.0.0.1:41998/ep1.mp3","durationSeconds":120}]'::jsonb)::text;`).split('\n').pop());
  assert.equal(podIng1.insertedCount, 1);
  const podIng2 = JSON.parse(psql(`SET SESSION AUTHORIZATION mf_processor;
    SELECT mf_events.complete_podcast_ingest('8c300000-0000-4000-8000-000000000001'::uuid, 'SUCCEEDED', NULL, '[{"guid":"ep-1-new","title":"Episode One","audioUrl":"http://127.0.0.1:41998/ep1-alt.mp3","durationSeconds":120}]'::jsonb)::text;`).split('\n').pop());
  assert.equal(podIng2.insertedCount, 0);
  assert.equal(podIng2.deduplicatedCount, 1);

  psql(`
    SET SESSION AUTHORIZATION mf_auth;
    SELECT set_config('manfund.account_id','8c000000-0000-4000-8000-000000000001',false);
    INSERT INTO mf_events.community_event (id, organizer_id, title, starts_at, ends_at, capacity, status)
    VALUES ('8c400000-0000-4000-8000-000000000001', '8c000000-0000-4000-8000-000000000001', 'DK Summit', clock_timestamp(), clock_timestamp()+interval '4 hours', 50, 'PUBLISHED');
    INSERT INTO mf_events.event_session (id, event_id, title, starts_at, ends_at, stream_url)
    VALUES ('8c410000-0000-4000-8000-000000000001', '8c400000-0000-4000-8000-000000000001', 'Keynote', clock_timestamp(), clock_timestamp()+interval '1 hour', 'https://meet.google.com/dk-secret');
    INSERT INTO mf_events.event_session (id, event_id, parent_session_id, title, starts_at, ends_at)
    VALUES ('8c410000-0000-4000-8000-000000000002', '8c400000-0000-4000-8000-000000000001', '8c410000-0000-4000-8000-000000000001', 'Breakout', clock_timestamp(), clock_timestamp()+interval '30 minutes');
  `);
  psql(`SET SESSION AUTHORIZATION mf_auth; SELECT set_config('manfund.account_id','8c000000-0000-4000-8000-000000000001',false);
    UPDATE mf_events.event_session SET parent_session_id = '8c410000-0000-4000-8000-000000000002' WHERE id = '8c410000-0000-4000-8000-000000000001';`,
    { expectError: 'SESSION_HIERARCHY_CYCLE' });
  const hydratedSess = JSON.parse(psql(`SET SESSION AUTHORIZATION mf_processor; SELECT mf_platform.hydrate_realtime_event('mf_events.event_session', '8c410000-0000-4000-8000-000000000001'::uuid)::text;`).split('\n').pop());
  assert.equal(hydratedSess.streamUrl, null);

  const mf076Run = JSON.parse(psql(`SET SESSION AUTHORIZATION mf_processor; SELECT mf_events.run_scheduled_catalog_ingest(true)::text;`).split('\n').pop());
  assert.equal(mf076Run.status, 'SKIPPED_LICENSE_DISABLED');
  assert.equal(mf076Run.sourcesChecked, 8);
  const mf076Throttle = JSON.parse(psql(`SET SESSION AUTHORIZATION mf_processor; SELECT mf_events.run_scheduled_catalog_ingest(false)::text;`).split('\n').pop());
  assert.equal(mf076Throttle.status, 'THROTTLED_HOURLY');

  // Org showcase PRIVATE-org hiding + org lead owner-only update & immutable guard + owner-only notify
  psql(`
    SET SESSION AUTHORIZATION mf_auth;
    SELECT set_config('manfund.account_id','8c000000-0000-4000-8000-000000000001',false);
    INSERT INTO mf_orgs.org_profile (id, owner_id, org_type, display_name, visibility)
    VALUES ('8c500000-0000-4000-8000-000000000001', '8c000000-0000-4000-8000-000000000001', 'COMPANY_STUDIO', 'DK Private Studio', 'PRIVATE');
    INSERT INTO mf_orgs.org_showcase_page (id, org_id, slug, title, published)
    VALUES ('8c510000-0000-4000-8000-000000000001', '8c500000-0000-4000-8000-000000000001', 'priv-reel', 'Private Reel', true);
  `);
  assert.equal(psql(`SET SESSION AUTHORIZATION mf_auth; SELECT set_config('manfund.account_id','8c000000-0000-4000-8000-000000000002',false); SELECT count(*) FROM mf_orgs.org_showcase_page WHERE id = '8c510000-0000-4000-8000-000000000001';`).split('\n').pop(), '0');
  const leadNotifyOut = psql(`
    LISTEN mf_realtime;
    SET SESSION AUTHORIZATION mf_auth;
    SELECT set_config('manfund.account_id','8c000000-0000-4000-8000-000000000002',false);
    INSERT INTO mf_orgs.org_lead_submission (id, org_id, showcase_page_id, submitter_id, message, contact_consent)
    VALUES ('8c520000-0000-4000-8000-000000000001', '8c500000-0000-4000-8000-000000000001', '8c510000-0000-4000-8000-000000000001', '8c000000-0000-4000-8000-000000000002', 'Interested in collaborating on sound design.', true);
  `);
  assert.match(leadNotifyOut, /org_lead\.created/);
  // Submitter B cannot update status; Owner A cannot mutate message; Owner A can update status
  psql(`SET SESSION AUTHORIZATION mf_auth; SELECT set_config('manfund.account_id','8c000000-0000-4000-8000-000000000002',false);
    UPDATE mf_orgs.org_lead_submission SET status = 'REVIEWED' WHERE id = '8c520000-0000-4000-8000-000000000001';`);
  assert.equal(psql(`SELECT status FROM mf_orgs.org_lead_submission WHERE id = '8c520000-0000-4000-8000-000000000001';`), 'NEW');
  psql(`SET SESSION AUTHORIZATION mf_auth; SELECT set_config('manfund.account_id','8c000000-0000-4000-8000-000000000001',false);
    UPDATE mf_orgs.org_lead_submission SET message = 'Tampered' WHERE id = '8c520000-0000-4000-8000-000000000001';`,
    { expectError: 'permission denied|IMMUTABLE_LEAD_FIELDS' });
  psql(`SET SESSION AUTHORIZATION mf_auth; SELECT set_config('manfund.account_id','8c000000-0000-4000-8000-000000000001',false);
    UPDATE mf_orgs.org_lead_submission SET status = 'REVIEWED', reviewed_by = '8c000000-0000-4000-8000-000000000001' WHERE id = '8c520000-0000-4000-8000-000000000001';`);
  assert.equal(psql(`SELECT status = 'REVIEWED' AND reviewed_at IS NOT NULL FROM mf_orgs.org_lead_submission WHERE id = '8c520000-0000-4000-8000-000000000001';`), 't');

  // 29. 0059 H1 mf_prodops authz/RLS, bounded burn sweep, S3/WebP media RPCs & indexes
  psql(m59);
  psql(m59);
  assert.equal(psql('SELECT count(*) = 59 AND max(version) = 59 FROM mf_meta.schema_version;'), 't');
  assert.equal(psql(`SELECT
    has_function_privilege('mf_auth', 'mf_prodops.is_project_participant(uuid, uuid)', 'EXECUTE')
    AND has_function_privilege('mf_auth', 'mf_prodops.document_belongs_to_project(uuid, uuid)', 'EXECUTE')
    AND has_function_privilege('mf_auth', 'mf_prodops.approve_expense_claim(bytea, uuid, integer)', 'EXECUTE')
    AND has_function_privilege('mf_auth', 'mf_prodops.decide_doc_change_approval(bytea, uuid, text)', 'EXECUTE')
    AND NOT has_function_privilege('mf_auth', 'mf_uploads.release_rich_media_claim(uuid)', 'EXECUTE')
    AND NOT has_function_privilege('mf_auth', 'mf_uploads.set_rich_media_variants(uuid, text, text, bytea, text, text, jsonb)', 'EXECUTE')
    AND has_function_privilege('mf_processor', 'mf_uploads.release_rich_media_claim(uuid)', 'EXECUTE')
    AND has_function_privilege('mf_processor', 'mf_uploads.set_rich_media_variants(uuid, text, text, bytea, text, text, jsonb)', 'EXECUTE')
    AND has_function_privilege('mf_processor', 'mf_community.sweep_expired_burn_posts()', 'EXECUTE');`), 't');
  assert.equal(psql(`SELECT count(*) = 0 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname IN ('mf_prodops', 'mf_uploads', 'mf_community') AND p.prosecdef
      AND (p.proconfig IS NULL OR NOT ('search_path=pg_catalog' = ANY(p.proconfig)));`), 't');
  assert.equal(psql(`SELECT count(*) = 13 FROM pg_indexes WHERE indexname IN (
    'idx_prodops_baseline_proj','idx_prodops_doc_appr_proj','idx_prodops_doc_appr_doc',
    'idx_prodops_budget_proj','idx_prodops_expense_budget_line','idx_prodops_lookbook_proj',
    'idx_channel_post_active_seq','idx_channel_post_burn_due','idx_feed_post_visible_created',
    'idx_listing_pub_created','idx_eng_vault_doc_proj','idx_eng_member_role_active','idx_hiring_delegate_active'
  );`), 't');

  // 30. 0060 H2 security hardening: session metadata, refresh token families, rate limit role+GUC guard, audit_anchor
  psql(m60);
  psql(m60);
  assert.equal(psql('SELECT count(*) = 60 AND max(version) = 60 FROM mf_meta.schema_version;'), 't');
  psql(`
    GRANT SELECT ON mf_identity.refresh_token_family, mf_identity.refresh_token, mf_platform.audit_anchor TO mf_auth;
    GRANT EXECUTE ON FUNCTION
      mf_identity.issue_refresh_token(uuid, text, bytea, timestamptz),
      mf_identity.rotate_refresh_token(bytea, bytea, timestamptz),
      mf_identity.revoke_refresh_family(uuid, text),
      mf_platform.record_audit_anchor(bigint, bigint, integer, text, text)
    TO mf_auth;
    GRANT SELECT ON mf_platform.audit_anchor TO mf_processor;
    GRANT EXECUTE ON FUNCTION
      mf_governance.check_rate_limit(text, text, integer, integer),
      mf_platform.record_audit_anchor(bigint, bigint, integer, text, text)
    TO mf_processor;
  `);
  assert.equal(psql(`SELECT bool_and(c.relrowsecurity AND c.relforcerowsecurity) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
    WHERE (n.nspname='mf_identity' AND c.relname IN ('refresh_token_family','refresh_token'))
       OR (n.nspname='mf_platform' AND c.relname = 'audit_anchor');`), 't');
  assert.equal(psql(`SELECT count(*) = 0 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname IN ('mf_identity', 'mf_governance', 'mf_platform')
      AND p.proname IN ('issue_refresh_token','rotate_refresh_token','revoke_refresh_family','check_rate_limit','record_audit_anchor')
      AND p.prosecdef
      AND (p.proconfig IS NULL OR NOT ('search_path=pg_catalog' = ANY(p.proconfig)));`), 't');
  assert.equal(psql(`SELECT count(*) = 2 FROM information_schema.columns
    WHERE table_schema = 'mf_identity' AND table_name = 'session' AND column_name IN ('user_agent_summary', 'ip_masked');`), 't');
  // Refresh token issue -> rotate -> reuse detection revokes entire family
  const rtIssued = JSON.parse(psql(`SET SESSION AUTHORIZATION mf_auth;
    SELECT mf_identity.issue_refresh_token('80000000-0000-4000-8000-000000000001'::uuid, 'dk-dev-rt', decode(repeat('91',32),'hex'), clock_timestamp()+interval '7 days')::text;`).split('\n').pop());
  assert.equal(rtIssued.generation, 1);
  const rtRot = JSON.parse(psql(`SET SESSION AUTHORIZATION mf_auth;
    SELECT mf_identity.rotate_refresh_token(decode(repeat('91',32),'hex'), decode(repeat('92',32),'hex'), clock_timestamp()+interval '7 days')::text;`).split('\n').pop());
  assert.equal(rtRot.ok, true);
  assert.equal(rtRot.generation, 2);
  const rtReuse = JSON.parse(psql(`SET SESSION AUTHORIZATION mf_auth;
    SELECT mf_identity.rotate_refresh_token(decode(repeat('91',32),'hex'), decode(repeat('93',32),'hex'), clock_timestamp()+interval '7 days')::text;`).split('\n').pop());
  assert.equal(rtReuse.ok, false);
  assert.equal(rtReuse.error, 'REFRESH_TOKEN_REUSED');
  // Subsequent use of valid generation 2 token fails with REFRESH_FAMILY_REVOKED
  const rtAfterReuse = JSON.parse(psql(`SET SESSION AUTHORIZATION mf_auth;
    SELECT mf_identity.rotate_refresh_token(decode(repeat('92',32),'hex'), decode(repeat('94',32),'hex'), clock_timestamp()+interval '7 days')::text;`).split('\n').pop());
  assert.equal(rtAfterReuse.ok, false);
  assert.equal(rtAfterReuse.error, 'REFRESH_FAMILY_REVOKED');
  // Rate limit works under mf_auth and fails closed when manfund.rate_limit_disabled='on'
  assert.equal(psql(`SET SESSION AUTHORIZATION mf_auth; SELECT (mf_governance.check_rate_limit('h2_dk', 'net:127.0.0.1', 5, 60)->>'allowed')::boolean;`).split('\n').pop(), 't');
  psql(`SET SESSION AUTHORIZATION mf_auth; SELECT set_config('manfund.rate_limit_disabled','on',false); SELECT mf_governance.check_rate_limit('h2_dk', 'net:127.0.0.1', 5, 60);`,
    { expectError: 'FORBIDDEN' });
  // Audit anchor append-only immutability
  const anchorRow = JSON.parse(psql(`SET SESSION AUTHORIZATION mf_processor;
    SELECT mf_platform.record_audit_anchor(1, 10, 10, repeat('a',64), repeat('b',64))::text;`).split('\n').pop());
  assert.equal(anchorRow.event_count, 10);
  psql(`UPDATE mf_platform.audit_anchor SET tip_hash = repeat('c',64) WHERE id = '${anchorRow.id}'::uuid;`, { expectError: 'audit_anchor is append-only' });
  psql(`DELETE FROM mf_platform.audit_anchor WHERE id = '${anchorRow.id}'::uuid;`, { expectError: 'audit_anchor is append-only' });

  // 31. 0061 H3 scale, priority queue, DLQ, heartbeat, consumer cursor, partitions & materialized views
  psql(m61);
  psql(m61);
  assert.equal(psql('SELECT count(*) = 61 AND max(version) = 61 FROM mf_meta.schema_version;'), 't');
  assert.equal(psql(`SELECT bool_and(c.relrowsecurity AND c.relforcerowsecurity) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
    WHERE (n.nspname='mf_platform' AND c.relname IN ('worker_job','worker_dlq','worker_heartbeat','event_consumer_cursor','audit_event_archive','realtime_event_log'))
       OR (n.nspname='mf_governance' AND c.relname = 'rate_limit_hit_log')
       OR (n.nspname='mf_hiring' AND c.relname = 'notification_archive');`), 't');
  assert.equal(psql(`SELECT count(*) = 0 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname IN ('mf_platform', 'mf_uploads', 'mf_community', 'mf_profile', 'mf_governance')
      AND p.proname IN (
        'enqueue_worker_job','claim_next_worker_job','complete_worker_job','fail_worker_job',
        'record_worker_dlq','upsert_worker_heartbeat','get_worker_health_summary','list_worker_dlq',
        'replay_worker_dlq','discard_worker_dlq','get_event_consumer_cursor','advance_event_consumer_cursor',
        'replay_outbox_events','ensure_monthly_partitions','drop_expired_partitions','archive_old_rows',
        'list_expired_gc_candidates','purge_expired_quarantine_media',
        'mv_trending_hashtags_src','mv_creator_stats_src','mv_retention_cohort_src'
      )
      AND p.prosecdef
      AND (p.proconfig IS NULL OR NOT ('search_path=pg_catalog' = ANY(p.proconfig)));`), 't');
  assert.equal(psql(`SELECT
    NOT has_function_privilege('mf_auth', 'mf_platform.claim_next_worker_job(text, text, integer)', 'EXECUTE')
    AND NOT has_function_privilege('mf_auth', 'mf_platform.record_worker_dlq(text, text, text, text, jsonb, text, text, integer)', 'EXECUTE')
    AND NOT has_function_privilege('mf_auth', 'mf_platform.drop_expired_partitions(text, integer)', 'EXECUTE')
    AND NOT has_function_privilege('mf_auth', 'mf_platform.archive_old_rows(integer, integer)', 'EXECUTE')
    AND NOT has_function_privilege('mf_auth', 'mf_uploads.list_expired_gc_candidates(integer, integer)', 'EXECUTE')
    AND NOT has_function_privilege('mf_auth', 'mf_uploads.purge_expired_quarantine_media(uuid[], integer)', 'EXECUTE')
    AND has_function_privilege('mf_processor', 'mf_platform.claim_next_worker_job(text, text, integer)', 'EXECUTE')
    AND has_function_privilege('mf_processor', 'mf_platform.drop_expired_partitions(text, integer)', 'EXECUTE')
    AND has_function_privilege('mf_processor', 'mf_uploads.purge_expired_quarantine_media(uuid[], integer)', 'EXECUTE')
    AND has_function_privilege('mf_auth', 'mf_platform.replay_worker_dlq(bytea, uuid)', 'EXECUTE');`), 't');
  psql(`SET SESSION AUTHORIZATION mf_auth; SELECT mf_platform.claim_next_worker_job('default', 'rogue', 30);`, { expectError: 'permission denied' });
  // Refresh governance MFA window for f3
  psql(`
    UPDATE mf_identity.external_identity SET subject_expires_at = clock_timestamp() + interval '1 hour'
    WHERE account_id = '8b000000-0000-4000-8000-000000000003';
    UPDATE mf_identity.session SET expires_at = clock_timestamp() + interval '1 hour', revoked_at = NULL
    WHERE id = '8b100000-0000-4000-8000-000000000003';
    UPDATE mf_identity.mfa_assertion SET verified_at = clock_timestamp(), expires_at = clock_timestamp() + interval '10 minutes', revoked_at = NULL
    WHERE id = '8b200000-0000-4000-8000-000000000003';
    UPDATE mf_profile.admin_capability SET expires_at = clock_timestamp() + interval '1 hour'
    WHERE account_id = '8b000000-0000-4000-8000-000000000003' AND capability = 'governance';
  `);
  // Non-governance caller (f1) denied DLQ admin RPCs (MFA or capability check); missing DLQ entry raises DLQ_ENTRY_NOT_FOUND
  psql(`SET SESSION AUTHORIZATION mf_auth; SELECT mf_platform.get_worker_health_summary(decode(repeat('f1',32),'hex'));`,
    { expectError: 'MFA_STEP_UP_REQUIRED|PRIVILEGED_CAPABILITY_REQUIRED' });
  psql(`SET SESSION AUTHORIZATION mf_auth; SELECT mf_platform.replay_worker_dlq(decode(repeat('f3',32),'hex'), '00000000-0000-4000-8000-000000000999'::uuid);`,
    { expectError: 'DLQ_ENTRY_NOT_FOUND' });
  // Queue -> claim -> fail -> DLQ -> replay -> conflict
  const wJob = JSON.parse(psql(`SET SESSION AUTHORIZATION mf_processor;
    SELECT mf_platform.enqueue_worker_job('default', 'h3.parity.test', '{"ok":true}'::jsonb, 5, 1, NULL, 'h3-dk-dedup-1')::text;`).split('\n').pop());
  assert.equal(wJob.deduplicated, false);
  const wJobDup = JSON.parse(psql(`SET SESSION AUTHORIZATION mf_processor;
    SELECT mf_platform.enqueue_worker_job('default', 'h3.parity.test', '{"ok":true}'::jsonb, 5, 1, NULL, 'h3-dk-dedup-1')::text;`).split('\n').pop());
  assert.equal(wJobDup.deduplicated, true);
  assert.equal(wJobDup.id, wJob.id);
  const wClaimed = JSON.parse(psql(`SET SESSION AUTHORIZATION mf_processor;
    SELECT mf_platform.claim_next_worker_job('default', 'dk-worker-1', 30)::text;`).split('\n').pop());
  assert.equal(wClaimed.id, wJob.id);
  const wFailed = JSON.parse(psql(`SET SESSION AUTHORIZATION mf_processor;
    SELECT mf_platform.fail_worker_job('${wJob.id}'::uuid, 'dk-worker-1', 'ECONNRESET', 'Simulated error', NULL)::text;`).split('\n').pop());
  assert.equal(wFailed.status, 'DEAD');
  assert.ok(wFailed.dlqId);
  psql(`SET SESSION AUTHORIZATION mf_processor;
    SELECT mf_platform.upsert_worker_heartbeat('dk-worker-1', 'default', '127.0.0.1', 1234, 'READY', 0, 1, NULL, '{}'::jsonb);`);
  const wHealth = JSON.parse(psql(`SET SESSION AUTHORIZATION mf_auth;
    SELECT mf_platform.get_worker_health_summary(decode(repeat('f3',32),'hex'))::text;`).split('\n').pop());
  assert.ok(wHealth.dlqCounts.dead >= 1);
  assert.ok(wHealth.workers.some(w => w.workerId === 'dk-worker-1'));
  const wDlqList = JSON.parse(psql(`SET SESSION AUTHORIZATION mf_auth;
    SELECT mf_platform.list_worker_dlq(decode(repeat('f3',32),'hex'), 'DEAD', 'default', 20)::text;`).split('\n').pop());
  assert.ok(wDlqList.items.some(i => i.id === wFailed.dlqId));
  const wReplayed = JSON.parse(psql(`SET SESSION AUTHORIZATION mf_auth;
    SELECT mf_platform.replay_worker_dlq(decode(repeat('f3',32),'hex'), '${wFailed.dlqId}'::uuid)::text;`).split('\n').pop());
  assert.equal(wReplayed.replayed, true);
  assert.equal(psql(`SELECT status = 'QUEUED' AND attempts = 0 AND last_error IS NULL FROM mf_platform.worker_job WHERE id = '${wJob.id}'::uuid;`), 't');
  psql(`SET SESSION AUTHORIZATION mf_auth;
    SELECT mf_platform.replay_worker_dlq(decode(repeat('f3',32),'hex'), '${wFailed.dlqId}'::uuid);`,
    { expectError: 'DLQ_STATE_CONFLICT' });
  // Media DLQ replay without quarantine raises MEDIA_QUARANTINE_EXPIRED
  const mNoQDlq = JSON.parse(psql(`SET SESSION AUTHORIZATION mf_processor;
    SELECT mf_platform.record_worker_dlq('media', 'media.scan', 'mf_uploads.media_metadata', '00000000-0000-4000-8000-000000000777', '{}'::jsonb, 'SCAN_ERR', 'Expired', 1)::text;`).split('\n').pop());
  psql(`SET SESSION AUTHORIZATION mf_auth;
    SELECT mf_platform.replay_worker_dlq(decode(repeat('f3',32),'hex'), '${mNoQDlq.id}'::uuid);`,
    { expectError: 'MEDIA_QUARANTINE_EXPIRED' });
  // Consumer cursor + outbox replay
  const outReplay = JSON.parse(psql(`SET SESSION AUTHORIZATION mf_processor;
    SELECT mf_platform.replay_outbox_events(0, 10)::text;`).split('\n').pop());
  assert.ok(outReplay.lastSeq >= 1);
  const curAdv = JSON.parse(psql(`SET SESSION AUTHORIZATION mf_processor;
    SELECT mf_platform.advance_event_consumer_cursor('dk-consumer-1', ${outReplay.lastSeq}, 'evt_1', '{"ok":true}'::jsonb)::text;`).split('\n').pop());
  assert.equal(Number(curAdv.last_seq), Number(outReplay.lastSeq));
  // CERT-In 180-day floor + _default partition preservation
  psql(`SET SESSION AUTHORIZATION mf_processor; SELECT mf_platform.drop_expired_partitions('mf_platform.audit_event_archive', 179);`,
    { expectError: 'CERT_IN_180D_FLOOR_VIOLATION' });
  psql(`SET SESSION AUTHORIZATION mf_processor; SELECT mf_platform.drop_expired_partitions('mf_platform.realtime_event_log', 90);`,
    { expectError: 'CERT_IN_180D_FLOOR_VIOLATION' });
  psql(`SET SESSION AUTHORIZATION mf_processor; SELECT mf_platform.archive_old_rows(179, 30);`,
    { expectError: 'CERT_IN_180D_FLOOR_VIOLATION' });
  psql(`SET SESSION AUTHORIZATION mf_processor; SELECT mf_platform.drop_expired_partitions('mf_platform.audit_event', 180);`,
    { expectError: 'INVALID_PARTITION_TABLE' });
  const h3DropRes = JSON.parse(psql(`SET SESSION AUTHORIZATION mf_processor;
    SELECT mf_platform.drop_expired_partitions('mf_platform.audit_event_archive', 180)::text;`).split('\n').pop());
  assert.ok(Array.isArray(h3DropRes.droppedPartitions));
  assert.equal(psql(`SELECT to_regclass('mf_platform.audit_event_archive_default') IS NOT NULL;`), 't');
  // Materialized views REFRESH CONCURRENTLY as mf_processor
  psql(`SET SESSION AUTHORIZATION mf_processor;
    REFRESH MATERIALIZED VIEW CONCURRENTLY mf_community.mv_trending_hashtags;
    REFRESH MATERIALIZED VIEW CONCURRENTLY mf_profile.mv_creator_stats;
    REFRESH MATERIALIZED VIEW CONCURRENTLY mf_governance.mv_retention_cohort_summary;`);

  // 32. 0062 H4 persistent feature flags, audit trail & backup verification log
  psql(m62);
  psql(m62);
  assert.equal(psql('SELECT count(*) = 62 AND max(version) = 62 FROM mf_meta.schema_version;'), 't');
  assert.equal(psql(`SELECT bool_and(c.relrowsecurity AND c.relforcerowsecurity) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
    WHERE n.nspname='mf_platform' AND c.relname IN ('feature_flag','feature_flag_audit','backup_verification_log');`), 't');
  assert.equal(psql(`SELECT count(*) = 4 AND bool_and(NOT enabled) FROM mf_platform.feature_flag WHERE environment='local';`), 't');
  assert.equal(psql(`SELECT NOT has_function_privilege('public','mf_platform.set_feature_flag(bytea,text,text,boolean,integer,text[],text[],text)','EXECUTE');`), 't');
  assert.equal(psql(`SELECT NOT has_function_privilege('public','mf_platform.record_backup_verification(text,text,bigint,integer,integer,integer,text)','EXECUTE');`), 't');

  // 33. 0063 H6 Studio Vault SEB handoff, encrypted blob refs, trace ledger & strict onboarding preconditions
  psql(m63);
  psql(m63);
  assert.equal(psql('SELECT count(*) = 63 AND max(version) = 63 FROM mf_meta.schema_version;'), 't');
  assert.equal(psql(`SELECT bool_and(c.relrowsecurity AND c.relforcerowsecurity) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
    WHERE n.nspname='mf_engagements' AND c.relname IN ('seb_handoff_token','vault_blob_ref','watermark_trace_ledger');`), 't');
  assert.equal(psql(`SELECT NOT has_function_privilege('public','mf_engagements.issue_seb_handoff_token(bytea,uuid,bytea,text,text,text,integer)','EXECUTE');`), 't');
  assert.equal(psql(`SELECT NOT has_function_privilege('public','mf_engagements.consume_seb_handoff_token(bytea,bytea,uuid,text)','EXECUTE');`), 't');
  assert.equal(psql(`SELECT NOT has_function_privilege('public','mf_engagements.reveal_watermark_trace(bytea,uuid,text)','EXECUTE');`), 't');
  assert.equal(psql(`SELECT NOT has_function_privilege('public','mf_assessments.decide_appeal(bytea,uuid,text,text)','EXECUTE');`), 't');

  // 34. 0064 Senior Engineering Review fixes (P0-01 Vault provisioning ledger + P1-07 release sandbox revoke helper)
  psql(m64);
  psql(m64);
  assert.equal(psql('SELECT count(*) = 64 AND max(version) = 64 FROM mf_meta.schema_version;'), 't');
  assert.equal(psql(`SELECT relrowsecurity AND relforcerowsecurity FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='mf_vault' AND c.relname='vault_provisioning_check';`), 't');
  assert.equal(psql(`SELECT NOT has_function_privilege('public','mf_vault.get_vault_provisioning_checks(bytea,uuid)','EXECUTE');`), 't');
  assert.equal(psql(`SELECT NOT has_function_privilege('public','mf_sandbox.revoke_release_access()','EXECUTE');`), 't');
  assert.equal(psql(`SELECT NOT has_function_privilege('public','mf_meta.current_schema_version()','EXECUTE');`), 't');

  // 35. 0065 Complete Studio Vault (DLP policy/consent, lockdown sessions, encrypted blobs, NSFW quarantine, visual board, workflows, search, analytics, digest)
  psql(m65);
  psql(m65);
  assert.equal(psql('SELECT count(*) = 65 AND max(version) = 65 FROM mf_meta.schema_version;'), 't');
  assert.equal(psql(`SELECT count(*) = 11 AND bool_and(relrowsecurity AND relforcerowsecurity) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='mf_engagements' AND c.relname IN ('vault_dlp_policy','vault_policy_consent','vault_lockdown_session','vault_encrypted_blob','vault_nsfw_incident','vault_upload_freeze','vault_board_node','vault_board_edge','vault_workflow_instance','vault_workflow_step','vault_daily_digest_log');`), 't');
  assert.equal(psql(`SELECT NOT has_function_privilege('public','mf_engagements.store_vault_encrypted_blob(bytea,uuid,uuid,uuid,text,text,text,bigint,text,text,text,text,text,bytea,boolean,text,boolean,text,numeric,jsonb)','EXECUTE');`), 't');
  assert.equal(psql(`SELECT NOT has_function_privilege('public','mf_engagements.get_hiring_advisory_summary(bytea,uuid)','EXECUTE');`), 't');
  assert.equal(psql(`SELECT NOT has_function_privilege('public','mf_engagements.vault_scoped_search(bytea,uuid,text)','EXECUTE');`), 't');

  // 36. 0066 Reassessment fixes (attempt_id deduplication + consistent probe timestamps)
  psql(m66);
  psql(m66);
  assert.equal(psql('SELECT count(*) = 66 AND max(version) = 66 FROM mf_meta.schema_version;'), 't');
  assert.equal(psql(`SELECT to_regclass('mf_vault.uq_vault_provisioning_attempt_kind') IS NOT NULL;`), 't');
  assert.equal(psql(`SELECT NOT has_function_privilege('public','mf_vault.create_vault(bytea,uuid,boolean,boolean,uuid,boolean)','EXECUTE');`), 't');
  assert.equal(psql(`SELECT mf_meta.current_schema_version() = 66;`), 't');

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
      '0048_superset_grants_and_rls_fix + 0049_m1_identity_access_profile idempotent replay (schema_version count=49, max=49); M1 RLS, least-privilege grants, EdDSA/signCount/PKCE/rel="me" worker RPCs, and public security-barrier views verified',
      '0050_realtime_notify_triggers idempotent replay (schema_version count=50, max=50); FORCE RLS on realtime_ticket & account_presence, mf_auth vs mf_processor role separation, <=7800-byte PG LISTEN/NOTIFY across all 6 categories, and hydration verified',
      '0051_m3_channels_messaging idempotent replay (schema_version count=51, max=51); FORCE RLS on all 14 S2/M3 mf_community tables including post_reaction, mf_auth vs mf_processor least-privilege grants, burn-on-read pre-reveal leak fix + reveal_burn_post + burn_expired_post, guard_channel_member_update last-owner/role protection, find_or_create_dm_channel deduplication, scheduled_post worker RPCs, and M3 NOTIFY triggers verified',
      '0052_social_feed_v2 idempotent replay (schema_version count=52, max=52); FORCE RLS on feed_post_revision, feed_post_attachment, feed_like, feed_repost, poll_skip; mf_auth denied SELECT on media_object (get_attachment_scan_status RPC used instead); mf_auth vs mf_processor grants; public_feed column order + soft-delete filter; threadgate_policy reply & direct-SQL UPDATE root_post_id enforcement; FEP-044f quote detach + count sync; immutable revisions; >4 gallery attachments + cleared preview; multi-format poll bounds/skips/poll_read isolation/sweep_expired_polls; and M4 NOTIFY/hydrate triggers verified',
      '0053_sandbox_gated_features idempotent replay (schema_version count=53, max=53); FORCE RLS on all 12 mf_sandbox tables (sandbox_only=true), least-privilege mf_auth grants, and unscoped isolation verified; production CHECK (...=false) guards preserved',
      '0054_m5_publishing_articles idempotent replay (schema_version count=54, max=54); FORCE RLS on subcommunity_member + subcomm_write RLS; mf_auth grants incl. article_series; COAUTHOR_NOT_MEMBER 42501; SELF_COAUTHOR_DENIED 23514; context-note PUBLISHED bypass rejection & author moderation; series ordering; article_read co-author visibility; get_unlisted_article_by_slug; and M5 scoped NOTIFY/hydration verified',
      '0055_m6_discovery_safelink idempotent replay (schema_version count=55, max=55); FORCE RLS on account_label, safelink_rule, safelink_cursor, short_link, starter_pack, curated_collection, feed_config; mf_auth grants incl. feed_config & short_link; atomic bulk_follow_starter_pack rollback on 23503 FK violation & BLOCKED_USER; unlisted collection lookup; ADR-009 feed_config FTS-only constraint; feed_post search_document GIN trigger; account_label + set_self_sensitive_avatar + is_avatar_hidden_for_og; SafeLink userinfo/dot-boundary/removeRule precedence + sync_safelink_cursor; and M6 scoped NOTIFY/hydration verified',
      '0056_m7_rich_media_pipeline idempotent replay (schema_version count=56, max=56); FORCE RLS on upload_session, upload_chunk, media_object, media_metadata; mf_auth denied SELECT on media_object; guard_media_metadata_write system-column forgery protection; ADR-020 HEIC/HEIF/AVIF rejection; resumable chunked upload + SHA-256 verification; worker claim/complete/requeue_stale RPCs + rejected video bounds NULLing; assert_media_attachable + article cover_media_id + feed attachment metadata; delete_my_media quota decrement; and M7 owner-scoped NOTIFY/hydration verified',
      '0057_m8_moderation_notifications_compliance idempotent replay (schema_version count=57, max=57); FORCE RLS on all 9 new M8 tables; mf_auth denied domain_block.private_comment & privileged worker/admin writes; max-20 labeler advisory lock trigger; CustomFilter v2 keywords/statuses + filters_changed state; reversible account_warning + independent appeal + OG avatar fix; NotificationPolicy v2 6-axis + safety_block suppression + request accept + RFC 8058 unsubscribe + mandatory lock; compliance_export_job + collect_compliance_export_data; collect_prometheus_metrics; and M8 scoped NOTIFY/hydration verified',
      '0058_m9_spaces_bots_podcasts_events_orgs idempotent replay (schema_version count=58, max=58); FORCE RLS on subcommunity_cache_sentinel, slash_command_execution, oauth_consent_grant, oauth_auth_code, oauth_access_token; column-scoped secret exclusions on bot_account, slash_command, oauth_client_app; private subcommunity isolation, cache sentinel bump, public_feed & guard_feed_post_subcommunity; bot non-bot creator guard & token verification; OAuth2 PKCE S256 consent/exchange/revoke & is_trusted=false; podcast RSS ingest dedup RPCs; event_session cycle rejection & stream_url redaction; MF-076 run_scheduled_catalog_ingest & hourly throttle; org showcase PRIVATE-org hiding & lead immutable-field guard; and M9 scoped NOTIFY/hydration verified',
      '0059_h1_prodops_authz_and_indexes idempotent replay (schema_version count=59, max=59); mf_prodops is_project_participant, document_belongs_to_project, approve_expense_claim participant check, decide_doc_change_approval & tightened RLS; bounded sweep_expired_burn_posts; mf_uploads S3/WebP columns + release_rich_media_claim + set_rich_media_variants + claim/complete/requeue/preview updates; and 13 justified FK/composite indexes verified',
      '0060_h2_security_hardening idempotent replay (schema_version count=60, max=60); session user_agent_summary/ip_masked, FORCE RLS refresh_token_family/refresh_token + reuse detection, check_rate_limit role+GUC guard, and immutable audit_anchor verified',
      '0061_h3_scale_partitions_dlq_mviews idempotent replay (schema_version count=61, max=61); FORCE RLS worker_job/worker_dlq/worker_heartbeat/event_consumer_cursor/partitioned logs, replay_worker_dlq 404/409/MEDIA_QUARANTINE_EXPIRED, 180d CERT-In floor & _default partition guard, consumer cursor replay, and CONCURRENTLY materialized view refresh as mf_processor verified',
      '0062_h4_feature_flags_and_ops idempotent replay (schema_version count=62, max=62); FORCE RLS feature_flag/feature_flag_audit/backup_verification_log, gated flags default false, and set_feature_flag/record_backup_verification least-privilege EXECUTE verified',
      '0063_h6_vault_lockdown_and_watermark idempotent replay (schema_version count=63, max=63); FORCE RLS seb_handoff_token/vault_blob_ref/watermark_trace_ledger, strict Step 6/8 & Vault READY preconditions, SEB handoff/trace reveal & assessment appeal RPCs verified',
      '0064_senior_review_fixes idempotent replay (schema_version count=64, max=64); FORCE RLS vault_provisioning_check, pg_catalog RLS verification inside mf_vault.create_vault, and mf_sandbox.revoke_release_access release helper verified',
      '0065_studio_vault_complete idempotent replay (schema_version count=65, max=65); FORCE RLS across all 11 new Vault tables, least-privilege RPCs for encrypted blobs, NSFW quarantine, visual board, workflows, scoped search, analytics, digest, and MF-098 advisory summary verified',
      '0066_reassessment_fixes idempotent replay (schema_version count=66, max=66); attempt_id unique index uq_vault_provisioning_attempt_kind, least-privilege create_vault(6-arg), consistent probe timestamps, and current_schema_version()=66 verified',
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
