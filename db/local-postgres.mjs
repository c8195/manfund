import { once } from 'node:events';
import { writeFileSync, readFileSync, existsSync, readdirSync, cpSync } from 'node:fs';
import { createHash, randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { createServer } from 'node:net';
import { Pool } from 'pg';
import { createCluster, fixtureDb, read } from './disposable.mjs';

/** Creates a synthetic database only. The supplied cleanup registrar owns its lifetime. */
export async function localPostgres(lifecycle, { auth = false, storageRoot, upgradeLocal = false, reviewerAssignment } = {}) {
  // Saved development data is opt-in here; tests remain disposable by default.
  // An exact setup fingerprint prevents implicit migrations or reseeding on reuse.
  const setupHash=createHash('sha256').update(readFileSync(new URL(import.meta.url)));
  for(const file of readdirSync(new URL('migrations/',import.meta.url)).filter(name=>name.endsWith('.sql')).sort()) setupHash.update(read('migrations/'+file));
  setupHash.update(read('seeds/synthetic.sql'));
  const fingerprint=setupHash.digest('hex');
  const manifest=storageRoot && join(storageRoot,'manfund-local.json');
  let upgrading=false;
  if(storageRoot && existsSync(storageRoot)) {
    let previous;
    try { previous=JSON.parse(readFileSync(manifest,'utf8')); } catch { throw new Error('Saved local database manifest missing; preserve this directory and inspect it before recovery.'); }
    if(previous.auth!==auth || previous.synthetic!==true || !existsSync(join(storageRoot,'data','PG_VERSION'))) throw new Error('Saved local database manifest is incompatible; preserve it.');
    upgrading=previous.fingerprint!==fingerprint;
    if(upgrading && !upgradeLocal) throw new Error('Saved local database is incompatible with this setup; stop the launcher and run the explicit local reviewer setup/upgrade with backup.');
  }
  const { data, run, sql, existing } = createCluster(lifecycle,{storageRoot});
  if(!existing) {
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
      '0016_b05_opportunities', '0017_b05_assessments', '0018_b05_search', '0019_b05_review_and_profile_search', '0020_audit_hardening', '0021_provider_mfa_reviewer',
      '0022_b06_applications', '0023_b06_vault', '0024_vault_readiness', '0025_application_evidence', '0026_interview_plans', '0027_b06_hardening', '0028_b06_delegation_outbox', '0029_draft_versions', '0030_phase123_completion', '0031_b07_offers_onboarding', '0032_b07_vault_docs_board', '0033_b08_privacy_safety_ratelimit', '0034_b08_incidents_budgets_release', '0035_b09_pilot_ops', '0036_b07_b09_hardening', '0037_l1_credits_orgs', '0038_l2_marketplace', '0039_l3_vault_ops', '0040_l4_community', '0041_l5_events_catalog']) {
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
      GRANT UPDATE(subject_expires_at) ON mf_identity.external_identity TO mf_auth;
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
      GRANT EXECUTE ON FUNCTION mf_assessments.submit_appeal(bytea, uuid, text) TO mf_auth;
      GRANT SELECT ON mf_profile.public_search_profiles TO mf_auth;
      GRANT SELECT ON mf_profile.admin_capability TO mf_auth;
      GRANT INSERT ON mf_identity.mfa_assertion TO mf_auth;
      GRANT EXECUTE ON FUNCTION mf_identity.apply_local_reviewer(bytea) TO mf_auth;
      GRANT USAGE ON SCHEMA mf_hiring, mf_vault TO mf_auth;
      GRANT SELECT,INSERT ON mf_hiring.opening_plan TO mf_auth;
      GRANT SELECT ON mf_hiring.application_plan,mf_hiring.qualification TO mf_auth;
      GRANT INSERT(id,account_id,kind,craft_id,title) ON mf_hiring.qualification TO mf_auth;
      GRANT EXECUTE ON FUNCTION mf_hiring.bind_application_plan(uuid,integer,integer,text),mf_hiring.review_qualification(uuid,text,text,text,timestamptz),mf_hiring.list_case_qualifications(text),mf_identity.revoke_all_sessions() TO mf_auth;
      GRANT SELECT, INSERT ON mf_hiring.interview_plan_revision TO mf_auth;
      GRANT EXECUTE ON FUNCTION mf_hiring.record_interview_plan_revision(uuid, uuid, integer, uuid, jsonb) TO mf_auth;
      GRANT SELECT, INSERT, UPDATE ON mf_hiring.interview_round, mf_hiring.notification_preference, mf_hiring.project_delegate TO mf_auth;
      GRANT SELECT(id,opportunity_id,project_id,owner_id,applicant_id,cover_note,qualifying_basis,evidence_id,opportunity_version,contact_consent_email,contact_consent_phone,consent_updated_at,status,respectful_message,human_actor_id,version,submitted_at,decided_at,created_at,updated_at), INSERT, UPDATE ON mf_hiring.application TO mf_auth;
      GRANT SELECT, UPDATE ON mf_hiring.notification_inbox TO mf_auth;
      GRANT SELECT, INSERT, UPDATE, DELETE ON mf_hiring.interviewer_availability TO mf_auth;
      GRANT SELECT, INSERT, UPDATE(read_at, delivered_at) ON mf_hiring.inquiry_message TO mf_auth;
      GRANT EXECUTE ON FUNCTION mf_hiring.is_active_delegate(uuid, uuid, text) TO mf_auth;
      GRANT EXECUTE ON FUNCTION mf_hiring.can_coordinate_application(uuid, uuid) TO mf_auth;
      GRANT EXECUTE ON FUNCTION mf_hiring.can_message_application(uuid, uuid) TO mf_auth;
      GRANT EXECUTE ON FUNCTION mf_hiring.is_project_owner(uuid, uuid) TO mf_auth;
      GRANT EXECUTE ON FUNCTION mf_hiring.list_availability_windows(uuid, uuid) TO mf_auth;
      GRANT EXECUTE ON FUNCTION mf_hiring.enqueue_email_outbox(text, uuid, text, text, text, text) TO mf_auth;
      GRANT EXECUTE ON FUNCTION mf_hiring.decide_application(uuid, text, integer, text, text, text) TO mf_auth;
      GRANT EXECUTE ON FUNCTION mf_opportunities.published_opportunity_owner(uuid) TO mf_auth;
      GRANT EXECUTE ON FUNCTION mf_hiring.list_my_applications(bytea) TO mf_auth;
      GRANT EXECUTE ON FUNCTION mf_hiring.enqueue_notification(uuid, text, text, text, text, text) TO mf_auth;
      GRANT SELECT ON mf_vault.studio_vault, mf_vault.vault_grant TO mf_auth;
      GRANT EXECUTE ON FUNCTION mf_vault.list_my_vaults(bytea) TO mf_auth;
      GRANT EXECUTE ON FUNCTION mf_vault.create_vault(bytea, uuid, boolean, boolean) TO mf_auth;
      GRANT EXECUTE ON FUNCTION mf_vault.grant_temp_access(bytea, uuid, uuid, text, integer) TO mf_auth;
      GRANT EXECUTE ON FUNCTION mf_vault.revoke_grant(bytea, uuid) TO mf_auth;
      GRANT USAGE ON SCHEMA mf_engagements TO mf_auth;
      GRANT SELECT ON mf_engagements.vacancy_capacity, mf_engagements.offer, mf_engagements.offer_version,
        mf_engagements.offer_acceptance, mf_engagements.engagement,
        mf_engagements.onboarding_step_receipt, mf_engagements.onboarding_step_event,
        mf_engagements.deadline_decision, mf_engagements.project_member_role,
        mf_engagements.vault_folder, mf_engagements.vault_document, mf_engagements.document_version,
        mf_engagements.project_task, mf_engagements.task_dependency TO mf_auth;
      GRANT EXECUTE ON FUNCTION
        mf_engagements.require_active_actor(bytea),
        mf_engagements.set_vacancy_headcount(bytea, uuid, integer),
        mf_engagements.upsert_offer_draft(bytea, uuid, uuid, integer, text, text, text, numeric, text, text, text, text, text, text, text, timestamptz),
        mf_engagements.issue_offer(bytea, uuid, integer, text, text, timestamptz),
        mf_engagements.accept_offer(bytea, uuid, integer, text, text, text, text),
        mf_engagements.advance_onboarding_step(bytea, uuid, integer, text, integer, jsonb, text),
        mf_engagements.decide_deadline(bytea, uuid, text, text, text, timestamptz, text, integer),
        mf_engagements.can_access_document_version(uuid, uuid, boolean),
        mf_engagements.authorize_member_role(bytea, uuid, text, text[]),
        mf_engagements.revoke_member_role(bytea, uuid, text),
        mf_engagements.create_folder(bytea, uuid, text, text, text, boolean, uuid),
        mf_engagements.create_document_with_version(bytea, uuid, text, text, text, text, jsonb),
        mf_engagements.move_document(bytea, uuid, uuid),
        mf_engagements.issue_preview_token(bytea, uuid, bytea, integer, boolean),
        mf_engagements.verify_preview_page(bytea, bytea, integer, boolean),
        mf_engagements.create_task(bytea, uuid, uuid, text, text, text, boolean, date),
        mf_engagements.add_task_dependency(bytea, uuid, uuid),
        mf_engagements.get_roster(bytea, uuid),
        mf_engagements.get_role_dashboard(bytea, uuid),
        mf_engagements.list_project_audit(bytea, uuid)
      TO mf_auth;
      GRANT USAGE ON SCHEMA mf_governance TO mf_auth;
      GRANT SELECT ON mf_governance.privacy_request, mf_governance.retention_policy,
        mf_governance.evidence_retention_case, mf_governance.moderation_appeal,
        mf_governance.transparency_policy, mf_governance.cohort_budget_state TO mf_auth;
      GRANT EXECUTE ON FUNCTION
        mf_governance.check_rate_limit(text, text, integer, integer),
        mf_governance.create_privacy_request(bytea, text, text),
        mf_governance.complete_privacy_export(bytea, uuid),
        mf_governance.manage_retention_case(bytea, uuid, text),
        mf_governance.file_whistleblower_report(text, uuid, uuid, uuid, text, text),
        mf_governance.lookup_whistleblower_receipt(text),
        mf_governance.list_whistleblower_queue(bytea),
        mf_governance.create_moderation_action(bytea, text, uuid, integer, text, text),
        mf_governance.file_moderation_appeal(bytea, uuid, text),
        mf_governance.decide_moderation_appeal(bytea, uuid, text, text),
        mf_governance.open_leak_incident(bytea, text, text, text, uuid, text),
        mf_governance.update_cohort_budget(bytea, integer, integer, bigint, integer, numeric),
        mf_governance.configure_release_gate(bytea, text, boolean, text, text),
        mf_governance.approve_release(bytea, text, text),
        mf_governance.revoke_release_approval(bytea, text, uuid),
        mf_governance.check_beta_gate(text),
        mf_governance.log_privileged_deny(text, text)
      TO mf_auth;
      GRANT USAGE ON SCHEMA mf_pilot TO mf_auth;
      GRANT SELECT ON mf_pilot.pilot_cohort, mf_pilot.pilot_score_snapshot,
        mf_pilot.pilot_cost_entry, mf_pilot.pilot_recovery_check TO mf_auth;
      GRANT EXECUTE ON FUNCTION
        mf_pilot.create_cohort(bytea, text, text, timestamptz, timestamptz),
        mf_pilot.enroll_production(bytea, uuid, uuid, boolean),
        mf_pilot.freeze_cohort(bytea, uuid),
        mf_pilot.record_adjudication_reversal(bytea, uuid, uuid, text),
        mf_pilot.compute_pilot_score(bytea, uuid),
        mf_pilot.record_recovery_check(bytea, integer, boolean, text),
        mf_pilot.record_cost_entry(bytea, text, text, numeric, text, date),
        mf_pilot.evaluate_pilot_kill_switch(text)
      TO mf_auth;
      GRANT EXECUTE ON FUNCTION
        mf_governance.my_capabilities(bytea),
        mf_governance.is_target_hidden(text, uuid),
        mf_governance.list_moderation_cases(bytea),
        mf_governance.list_incidents(bytea),
        mf_governance.resolve_incident(bytea, uuid, text, text),
        mf_engagements.add_document_version(bytea, uuid, text, text, jsonb),
        mf_engagements.list_document_versions(bytea, uuid),
        mf_engagements.update_task_status(bytea, uuid, text),
        mf_engagements.list_project_tasks_with_deps(bytea, uuid),
        mf_engagements.list_project_members(bytea, uuid),
        mf_engagements.get_vacancy_capacity(bytea, uuid)
      TO mf_auth;
      GRANT USAGE ON SCHEMA mf_orgs TO mf_auth;
      GRANT SELECT, INSERT, UPDATE ON
        mf_orgs.org_profile, mf_orgs.fan_critic_profile, mf_orgs.org_role_group,
        mf_orgs.org_member, mf_orgs.screen_credit, mf_orgs.credit_dispute,
        mf_orgs.owner_transfer_request, mf_orgs.passkey_credential_meta
      TO mf_auth;
      GRANT SELECT, INSERT ON mf_orgs.org_audit_event TO mf_auth;
      GRANT USAGE, SELECT ON SEQUENCE mf_orgs.org_audit_event_id_seq TO mf_auth;
      GRANT SELECT ON mf_orgs.public_project_crew_credits TO mf_auth;
      GRANT EXECUTE ON FUNCTION
        mf_orgs.is_org_owner(uuid, uuid),
        mf_orgs.corroborate_credit(bytea, uuid, text),
        mf_orgs.finalize_owner_transfer(bytea, uuid)
      TO mf_auth;
      GRANT USAGE ON SCHEMA mf_marketplace TO mf_auth;
      GRANT SELECT, INSERT, UPDATE ON
        mf_marketplace.resource_listing, mf_marketplace.resource_hold,
        mf_marketplace.resource_enquiry, mf_marketplace.resource_dispute
      TO mf_auth;
      GRANT SELECT ON mf_marketplace.public_listings TO mf_auth;
      GRANT USAGE ON SCHEMA mf_prodops TO mf_auth;
      GRANT SELECT, INSERT, UPDATE ON
        mf_prodops.production_baseline, mf_prodops.doc_change_approval, mf_prodops.draft_autosave,
        mf_prodops.budget_line, mf_prodops.expense_claim, mf_prodops.attendance_checkin, mf_prodops.lookbook_item
      TO mf_auth;
      GRANT SELECT, INSERT ON mf_prodops.activity_event TO mf_auth;
      GRANT USAGE, SELECT ON SEQUENCE mf_prodops.activity_event_id_seq TO mf_auth;
      GRANT EXECUTE ON FUNCTION mf_prodops.approve_expense_claim(bytea, uuid, integer) TO mf_auth;
      GRANT USAGE ON SCHEMA mf_community TO mf_auth;
      GRANT SELECT, INSERT, UPDATE, DELETE ON
        mf_community.follow_edge, mf_community.connection_request, mf_community.feed_post,
        mf_community.post_comment, mf_community.saved_item, mf_community.dm_thread,
        mf_community.dm_message, mf_community.creative_poll, mf_community.poll_vote, mf_community.newsletter_pref
      TO mf_auth;
      GRANT SELECT ON mf_community.public_feed TO mf_auth;
      GRANT USAGE ON SCHEMA mf_events TO mf_auth;
      GRANT SELECT, INSERT, UPDATE, DELETE ON
        mf_events.community_event, mf_events.event_rsvp, mf_events.saved_search_alert, mf_events.attribution_takedown
      TO mf_auth;
      GRANT SELECT ON mf_events.licensed_source_gate, mf_events.public_events TO mf_auth;
      GRANT EXECUTE ON FUNCTION mf_events.rsvp_event(bytea, uuid) TO mf_auth;
    `);
    sql(`CREATE ROLE mf_processor LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;
      GRANT USAGE ON SCHEMA mf_uploads,mf_profile TO mf_processor;
      GRANT SELECT ON mf_uploads.media_object TO mf_processor;
      GRANT UPDATE(scan_status,derivative_bytes,derivative_sha256,metadata_stripped) ON mf_uploads.media_object TO mf_processor;
      GRANT SELECT(id,rights_declared),UPDATE(scan_status,preview_allowed) ON mf_profile.portfolio_item TO mf_processor;
      GRANT USAGE ON SCHEMA mf_platform TO mf_processor;
      GRANT SELECT, UPDATE(status,attempts,lease_until,last_error) ON mf_platform.outbox_event TO mf_processor;
      GRANT SELECT, INSERT ON mf_platform.event_delivery TO mf_processor;
      GRANT EXECUTE ON FUNCTION mf_platform.resolve_outbox_recipient_email(text) TO mf_processor;`);
    roles.push('mf_auth','mf_processor');
  }
  writeFileSync(join(data, 'pg_hba.conf'), roles.map(role =>
    'host manfund_synthetic ' + role + ' 127.0.0.1/32 trust\n').join(''));
  if(manifest) writeFileSync(manifest,JSON.stringify({fingerprint,auth,synthetic:true})+'\n');
  }
  if(upgrading) {
    const backup=storageRoot+'.backup-'+randomUUID();
    cpSync(storageRoot,backup,{recursive:true,filter:path=>path!==join(storageRoot,'launcher.lock')});
    sql(read('migrations/0021_provider_mfa_reviewer.sql'));
    sql(read('migrations/0022_b06_applications.sql'));
    sql(read('migrations/0023_b06_vault.sql'));
    sql(read('migrations/0024_vault_readiness.sql'));
    sql(read('migrations/0025_application_evidence.sql'));
    sql(read('migrations/0026_interview_plans.sql'));
    sql(read('migrations/0027_b06_hardening.sql'));
    sql(read('migrations/0028_b06_delegation_outbox.sql'));
    sql(read('migrations/0029_draft_versions.sql'));
    sql(read('migrations/0030_phase123_completion.sql'));
    sql(read('migrations/0031_b07_offers_onboarding.sql'));
    sql(read('migrations/0032_b07_vault_docs_board.sql'));
    sql(read('migrations/0033_b08_privacy_safety_ratelimit.sql'));
    sql(read('migrations/0034_b08_incidents_budgets_release.sql'));
    sql(read('migrations/0035_b09_pilot_ops.sql'));
    sql(read('migrations/0036_b07_b09_hardening.sql'));
    sql(read('migrations/0037_l1_credits_orgs.sql'));
    sql(read('migrations/0038_l2_marketplace.sql'));
    sql(read('migrations/0039_l3_vault_ops.sql'));
    sql(read('migrations/0040_l4_community.sql'));
    sql(read('migrations/0041_l5_events_catalog.sql'));
    writeFileSync(manifest,JSON.stringify({fingerprint,auth,synthetic:true,backup})+'\n');
  }
  if(reviewerAssignment) {
    const {issuer,subject,accountId,expiresAt}=reviewerAssignment;
    if(!/^http:\/\/127\.0\.0\.1:\d+\/realms\/[a-zA-Z0-9_-]+$/.test(issuer) ||
      !/^[a-f0-9-]{36}$/i.test(subject) || !/^[a-f0-9-]{36}$/i.test(accountId) ||
      !Number.isSafeInteger(expiresAt) || expiresAt<=Date.now() || expiresAt>Date.now()+86400000) throw new Error('Invalid local reviewer assignment');
    sql(`BEGIN;
      DO $identity$ BEGIN IF EXISTS(SELECT FROM mf_identity.external_identity WHERE issuer='${issuer}' AND subject='${subject}' AND account_id<>'${accountId}'::uuid) THEN RAISE EXCEPTION 'Saved reviewer account mapping differs; preserve it and recover the local assignment'; END IF; END $identity$;
      INSERT INTO mf_identity.account(id,email_normalized,email_verified_at,phone_verified_at,age_eligible)
      VALUES('${accountId}','reviewer.local@example.invalid',now(),now(),true) ON CONFLICT(id) DO NOTHING;
      INSERT INTO mf_identity.external_identity(issuer,subject,account_id,audience,subject_expires_at)
      VALUES('${issuer}','${subject}','${accountId}','manfund-web',now()+interval '1 hour') ON CONFLICT(issuer,subject) DO NOTHING;
      INSERT INTO mf_profile.handle_reservation(account_id,handle_canonical) VALUES('${accountId}','local-reviewer') ON CONFLICT(account_id) DO NOTHING;
      INSERT INTO mf_profile.person_profile(account_id,stage_name,bio) VALUES('${accountId}','Local review tester','Fictional local reviewer test account') ON CONFLICT(account_id) DO NOTHING;
      INSERT INTO mf_identity.local_reviewer_assignment(issuer,subject,expires_at)
      VALUES('${issuer}','${subject}',to_timestamp(${expiresAt}/1000.0)) ON CONFLICT(issuer,subject) DO UPDATE SET expires_at=EXCLUDED.expires_at;
      COMMIT;`);
  }
  const reservation = createServer().listen(0, '127.0.0.1');
  await once(reservation, 'listening');
  const { port } = reservation.address();
  await new Promise(resolve => reservation.close(resolve));
  if (port === 5432) throw new Error('Disposable fixture must not use port 5432');
  const start = () => run('pg_ctl', ['start', '-D', data, '-w', '-t', '30', '-l', join(data, '..', 'postgres.log'),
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
