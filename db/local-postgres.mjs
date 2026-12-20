import { once } from 'node:events';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createServer } from 'node:net';
import { Pool } from 'pg';
import { createCluster, fixtureDb, read } from './disposable.mjs';

/** Creates a synthetic database only. The supplied cleanup registrar owns its lifetime. */
export async function localPostgres(lifecycle, { auth = false } = {}) {
  const { data, run, sql } = createCluster(lifecycle);
  sql('CREATE DATABASE manfund_synthetic;', { db: 'postgres' });
  sql(read('migrations/0001_bootstrap.sql'));
  sql("SET manfund.fixture_mode = 'on';\n" + read('seeds/synthetic.sql'));
  sql('CREATE ROLE mf_probe LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE; REVOKE CREATE, TEMP ON DATABASE manfund_synthetic FROM PUBLIC;');
  const roles = ['mf_probe'];
  if (auth) {
    // Single-user initdb can allocate reserved OIDs below 16384, which bypass
    // RLS. Advance only this disposable cluster using temporary objects.
    sql(`DO $bootstrap$
      BEGIN
        FOR attempt IN 1..16384 LOOP
          CREATE TEMP SEQUENCE oid_probe;
          IF 'pg_temp.oid_probe'::regclass::oid >= 16384 THEN RETURN; END IF;
          DROP SEQUENCE pg_temp.oid_probe;
        END LOOP;
        RAISE EXCEPTION 'Unable to initialize ordinary object IDs';
      END $bootstrap$;`);
    for (const migration of ['0002_b02_platform', '0003_b03_identity', '0004_b03_auth_controls',
      '0005_b03_governance', '0006_b03_auth_api', '0007_b04_handles', '0008_b04_profile_uploads',
      '0009_b04_profile_access', '0010_b04_policy_discovery', '0011_b04_craft_taxonomy',
      '0012_b04_public_handle_view', '0013_local_oidc_lookup', '0014_b04_processing_review', '0015_b04_taxonomy_reels',
      '0016_b05_opportunities', '0017_b05_assessments', '0018_b05_search', '0019_b05_review_and_profile_search']) {
      sql(read('migrations/' + migration + '.sql'));
    }
    sql(`
      CREATE ROLE mf_auth LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;
      GRANT USAGE ON SCHEMA mf_identity, mf_profile TO mf_auth;
      GRANT SELECT ON mf_identity.account, mf_identity.external_identity, mf_identity.session,
        mf_identity.email_challenge, mf_identity.phone_challenge, mf_identity.mfa_assertion,
        mf_identity.security_event, mf_identity.review_case, mf_identity.officer_grant TO mf_auth;
      GRANT INSERT ON mf_identity.account, mf_identity.external_identity, mf_identity.session,
        mf_identity.email_challenge, mf_identity.phone_challenge, mf_identity.security_event,
        mf_identity.consent_event TO mf_auth;
      GRANT UPDATE(email_normalized,email_verified_at,phone_verified_at,age_eligible) ON mf_identity.account TO mf_auth;
      GRANT UPDATE(revoked_at) ON mf_identity.session TO mf_auth;
      GRANT UPDATE(consumed_at,revoked_at) ON mf_identity.email_challenge TO mf_auth;
      GRANT UPDATE(consumed_at,revoked_at,attempts) ON mf_identity.phone_challenge TO mf_auth;
      GRANT UPDATE(assigned_officer_id,purpose,grant_expires_at) ON mf_identity.review_case TO mf_auth;
      GRANT USAGE ON SEQUENCE mf_identity.security_event_seq_seq TO mf_auth;
      GRANT SELECT, INSERT, UPDATE ON mf_profile.person_profile, mf_profile.onboarding_step TO mf_auth;
      GRANT DELETE ON mf_profile.onboarding_step TO mf_auth;
      GRANT SELECT, INSERT ON mf_profile.handle_reservation TO mf_auth;
      GRANT UPDATE(handle_canonical, last_renamed_at) ON mf_profile.handle_reservation TO mf_auth;
      GRANT SELECT, INSERT(handle_canonical, former_account_id) ON mf_profile.retired_handle TO mf_auth;
      GRANT SELECT ON mf_profile.public_card, mf_profile.public_card_by_handle, mf_profile.unavailable_handle, mf_profile.portfolio_item TO mf_auth;
      GRANT INSERT(id,account_id,title,rights_declared) ON mf_profile.portfolio_item TO mf_auth;
      GRANT INSERT ON mf_profile.support_request TO mf_auth;
      GRANT SELECT, INSERT, UPDATE, DELETE ON mf_profile.availability, mf_profile.safety_block,
        mf_profile.account_skill, mf_profile.credential,
        mf_profile.coordinator, mf_profile.profile_craft_detail TO mf_auth;
      GRANT EXECUTE ON FUNCTION mf_profile.b04_admin(bytea,text,jsonb) TO mf_auth;
      GRANT SELECT ON mf_profile.public_reel,mf_profile.taxonomy_history TO mf_auth;
      GRANT INSERT(reel_url) ON mf_profile.portfolio_item TO mf_auth;
      GRANT SELECT ON mf_profile.badge,mf_profile.public_profile_badge,mf_profile.public_portfolio_derivative TO mf_auth;
      GRANT EXECUTE ON FUNCTION mf_profile.review_badge(bytea,text,text,uuid,text,text,timestamptz,text) TO mf_auth;
      GRANT SELECT ON mf_profile.taxonomy_node, mf_profile.public_craft_details TO mf_auth;
      GRANT USAGE ON SCHEMA mf_uploads TO mf_auth;
      GRANT UPDATE(upload_bytes) ON mf_identity.account TO mf_auth;
      GRANT INSERT(id,owner_id,bucket,object_key,original_sha256,byte_size,private_bytes,portfolio_id)
        ON mf_uploads.media_object TO mf_auth;
      GRANT USAGE ON SCHEMA mf_opportunities, mf_assessments TO mf_auth;
      GRANT SELECT ON mf_opportunities.project, mf_opportunities.episode, mf_opportunities.opportunity,
        mf_opportunities.opportunity_version, mf_opportunities.application_draft,
        mf_opportunities.published_role_calls, mf_opportunities.public_search_opportunities TO mf_auth;
      GRANT INSERT(id,owner_id,title,format,region,primary_language,summary) ON mf_opportunities.project TO mf_auth;
      GRANT UPDATE(title,region,primary_language,summary,version,updated_at) ON mf_opportunities.project TO mf_auth;
      GRANT INSERT, UPDATE ON mf_opportunities.episode, mf_opportunities.opportunity, mf_opportunities.opportunity_version, mf_opportunities.application_draft TO mf_auth;
      GRANT SELECT, INSERT, UPDATE ON mf_assessments.assessment_task, mf_assessments.room_invite,
        mf_assessments.attempt, mf_assessments.evaluation_appeal, mf_assessments.watermarked_sample TO mf_auth;
      GRANT EXECUTE ON FUNCTION mf_opportunities.b05_admin(bytea, jsonb) TO mf_auth;
      GRANT SELECT ON mf_profile.public_search_profiles TO mf_auth;
    `);
    sql(`CREATE ROLE mf_processor LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;
      GRANT USAGE ON SCHEMA mf_uploads,mf_profile TO mf_processor;
      GRANT SELECT ON mf_uploads.media_object TO mf_processor;
      GRANT UPDATE(scan_status,derivative_bytes,derivative_sha256,metadata_stripped) ON mf_uploads.media_object TO mf_processor;
      GRANT SELECT(id,rights_declared),UPDATE(scan_status,preview_allowed) ON mf_profile.portfolio_item TO mf_processor;`);
    roles.push('mf_auth','mf_processor');
  }
  writeFileSync(join(data, 'pg_hba.conf'), roles.map(role =>
    'host manfund_synthetic ' + role + ' 127.0.0.1/32 trust\n').join(''));
  const reservation = createServer().listen(0, '127.0.0.1');
  await once(reservation, 'listening');
  const { port } = reservation.address();
  await new Promise(resolve => reservation.close(resolve));
  if (port === 5432) throw new Error('Disposable fixture must not use port 5432');
  const start = () => run('pg_ctl', ['start', '-D', data, '-w', '-t', '15', '-l', join(data, 'test.log'),
    '-o', '-h 127.0.0.1 -p ' + port]);
  const stop = () => run('pg_ctl', ['stop', '-D', data, '-m', 'fast', '-w', '-t', '15']);
  start();
  const options = {
    host: '127.0.0.1', port, database: fixtureDb, user: 'mf_probe', ssl: false,
    password: () => { throw new Error('Unexpected authentication challenge'); },
    max: 1, connectionTimeoutMillis: 500,
  };
  const pool = new Pool(options);
  if (!auth) return { pool, start, stop };
  const authPool = new Pool({ ...options, user: 'mf_auth', max: 2 });
  authPool.on('error', () => { /* Lost idle connections are discarded by pg. */ });
  lifecycle.after(() => authPool.end());
  const workerPool = new Pool({ ...options, user: 'mf_processor', max: 2 });
  workerPool.on('error', () => { /* Idle connections are discarded on fixture restart. */ });
  lifecycle.after(() => workerPool.end());
  return { pool, authPool, workerPool, start, stop, sql };
}
