-- ============================================================================
-- MAN-FUND Staging Least-Privilege Roles & Grants (J20)
-- ============================================================================
-- Provision credentials via secret manager / ALTER ROLE ... PASSWORD out-of-band.
-- ZERO passwords, ZERO trust auth, ZERO manfund_synthetic literals.
-- ============================================================================

DO $guard$
BEGIN
  IF pg_catalog.lower(pg_catalog.current_database()) LIKE '%manfund_synthetic%' THEN
    RAISE EXCEPTION 'STAGING_ROLES_REFUSED_ON_SYNTHETIC_DB' USING ERRCODE = '42501';
  END IF;
END
$guard$;

-- Lock down database PUBLIC privileges dynamically
DO $db_priv$
BEGIN
  EXECUTE format('REVOKE CREATE, TEMP ON DATABASE %I FROM PUBLIC', pg_catalog.current_database());
END
$db_priv$;

-- Ensure least-privilege probe role
DO $role$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'mf_probe') THEN
    CREATE ROLE mf_probe LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;
  END IF;
END
$role$;

-- Ensure PUBLIC has zero privileges on mf_* schemas, tables, sequences, and non-default functions
DO $revoke_public$
DECLARE r record;
BEGIN
  FOR r IN SELECT nspname FROM pg_catalog.pg_namespace WHERE nspname LIKE 'mf_%' LOOP
    EXECUTE format('REVOKE ALL ON SCHEMA %I FROM PUBLIC', r.nspname);
  END LOOP;
  FOR r IN
    SELECT n.nspname, c.relname
    FROM pg_catalog.pg_class c
    JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname LIKE 'mf_%' AND c.relkind IN ('r','p','v','m')
  LOOP
    EXECUTE format('REVOKE ALL ON TABLE %I.%I FROM PUBLIC', r.nspname, r.relname);
  END LOOP;
  FOR r IN
    SELECT n.nspname, c.relname
    FROM pg_catalog.pg_class c
    JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname LIKE 'mf_%' AND c.relkind = 'S'
  LOOP
    EXECUTE format('REVOKE ALL ON SEQUENCE %I.%I FROM PUBLIC', r.nspname, r.relname);
  END LOOP;
  FOR r IN
    SELECT p.oid::pg_catalog.regprocedure AS sig
    FROM pg_catalog.pg_proc p
    JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname LIKE 'mf_%'
  LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', r.sig);
  END LOOP;
END
$revoke_public$;

DO $role$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'mf_auth') THEN
    CREATE ROLE mf_auth LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;
  END IF;
END $role$;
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
      -- mf_identity.apply_local_reviewer(bytea) is strictly forbidden on staging/pilot/production.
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
      GRANT USAGE ON SCHEMA mf_meta TO mf_auth, mf_probe;
      GRANT EXECUTE ON FUNCTION mf_meta.current_schema_version() TO mf_auth, mf_probe;
      GRANT SELECT ON mf_vault.studio_vault, mf_vault.vault_grant, mf_vault.vault_provisioning_check TO mf_auth;
      GRANT EXECUTE ON FUNCTION mf_vault.list_my_vaults(bytea) TO mf_auth;
      GRANT EXECUTE ON FUNCTION mf_vault.create_vault(bytea, uuid, boolean, boolean) TO mf_auth;
      GRANT EXECUTE ON FUNCTION mf_vault.create_vault(bytea, uuid, boolean, boolean, uuid, boolean) TO mf_auth;
      GRANT EXECUTE ON FUNCTION mf_vault.get_vault_provisioning_checks(bytea, uuid) TO mf_auth;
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
      GRANT EXECUTE ON FUNCTION
        mf_prodops.is_project_participant(uuid, uuid),
        mf_prodops.document_belongs_to_project(uuid, uuid),
        mf_prodops.approve_expense_claim(bytea, uuid, integer),
        mf_prodops.decide_doc_change_approval(bytea, uuid, text)
      TO mf_auth;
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
      -- Waves S1-S5 least-privilege mf_auth grants (all tables enforce FORCE RLS)
      GRANT SELECT, INSERT, UPDATE ON
        mf_identity.webauthn_credential, mf_identity.passkey_challenge,
        mf_identity.age_assurance_state
      TO mf_auth;
      GRANT SELECT ON mf_identity.abac_policy TO mf_auth;
      GRANT EXECUTE ON FUNCTION mf_identity.is_ip_allowed(inet, text) TO mf_auth;
      GRANT EXECUTE ON FUNCTION mf_identity.verify_pkce_s256(text, text) TO mf_auth;
      GRANT SELECT, INSERT, UPDATE ON mf_profile.verified_link TO mf_auth;
      GRANT SELECT, INSERT, UPDATE, DELETE ON
        mf_community.workspace_channel, mf_community.channel_member,
        mf_community.channel_post, mf_community.article,
        mf_community.article_coauthor, mf_community.article_context_note,
        mf_community.quote_post, mf_community.survey_template,
        mf_community.starter_pack, mf_community.curated_collection
      TO mf_auth;
      GRANT USAGE, SELECT ON SEQUENCE mf_community.channel_post_seq_seq TO mf_auth;
      GRANT SELECT, INSERT ON mf_community.burn_audit_event TO mf_auth;
      GRANT USAGE, SELECT ON SEQUENCE mf_community.burn_audit_event_id_seq TO mf_auth;
      GRANT EXECUTE ON FUNCTION mf_community.is_channel_member(uuid, uuid) TO mf_auth;
      GRANT EXECUTE ON FUNCTION mf_community.is_channel_admin(uuid, uuid) TO mf_auth;
      GRANT EXECUTE ON FUNCTION mf_community.burn_ephemeral_post(uuid, uuid) TO mf_auth;
      GRANT SELECT, INSERT, UPDATE, DELETE ON mf_governance.custom_filter TO mf_auth;
      GRANT SELECT, INSERT, DELETE ON mf_governance.labeler_subscription TO mf_auth;
      GRANT USAGE ON SCHEMA mf_platform TO mf_auth;
      GRANT SELECT ON mf_platform.federation_gate TO mf_auth;
      GRANT SELECT, INSERT, UPDATE, DELETE ON mf_events.podcast_show, mf_events.podcast_episode, mf_events.event_session TO mf_auth;
      GRANT SELECT, INSERT, UPDATE, DELETE ON mf_orgs.org_showcase_page TO mf_auth;
      GRANT EXECUTE ON FUNCTION mf_events.attempt_catalog_ingest(text) TO mf_auth;
      -- M1 least-privilege mf_auth grants (0049_m1_identity_access_profile.sql)
      GRANT SELECT ON
        mf_identity.rbac_scheme, mf_identity.rbac_assignment,
        mf_identity.abac_policy, mf_identity.abac_policy_assignment,
        mf_identity.cidr_access_rule, mf_identity.age_assurance_region_config
      TO mf_auth;
      GRANT SELECT, INSERT, UPDATE, DELETE ON
        mf_identity.user_group, mf_identity.user_group_member, mf_identity.guest_grant,
        mf_profile.property_group, mf_profile.property_field,
        mf_profile.property_value, mf_profile.pinned_item
      TO mf_auth;
      GRANT SELECT, INSERT, UPDATE ON
        mf_identity.pkce_exchange, mf_identity.session_switch_link
      TO mf_auth;
      GRANT SELECT ON
        mf_profile.public_property_values, mf_profile.public_verified_links, mf_profile.public_pinned_items
      TO mf_auth;
      GRANT EXECUTE ON FUNCTION
        mf_identity.is_governance_operator(uuid),
        mf_identity.issue_passkey_login_challenge(bytea, text, text, timestamptz),
        mf_identity.lookup_passkey_for_login(text, bytea),
        mf_identity.complete_passkey_login(uuid, bigint, text, bytea),
        mf_identity.exchange_pkce_code(bytea, text, text, text, bytea),
        mf_identity.link_session_to_device_group(bytea, uuid),
        mf_identity.list_switchable_accounts(bytea, uuid),
        mf_identity.switch_device_account(bytea, uuid, uuid, bytea),
        mf_identity.unlink_device_account(bytea, uuid, uuid),
        mf_identity.has_active_guest_grant(uuid, text, uuid),
        mf_identity.manage_rbac_scheme(bytea, text, jsonb),
        mf_identity.manage_rbac_assignment(bytea, text, jsonb),
        mf_identity.manage_abac_policy(bytea, text, jsonb),
        mf_identity.manage_cidr_rule(bytea, text, jsonb),
        mf_identity.manage_age_assurance(bytea, text, jsonb)
      TO mf_auth;
      -- M2 least-privilege mf_auth grants (0050_realtime_notify_triggers.sql)
      GRANT SELECT ON mf_identity.realtime_ticket TO mf_auth;
      GRANT SELECT, INSERT, UPDATE ON mf_community.account_presence TO mf_auth;
      GRANT EXECUTE ON FUNCTION mf_identity.issue_realtime_ticket(bytea, bytea, text, integer) TO mf_auth;
      -- M3 least-privilege mf_auth grants (0051_m3_channels_messaging.sql)
      GRANT SELECT, INSERT, UPDATE, DELETE ON
        mf_community.sidebar_category, mf_community.channel_join_request,
        mf_community.channel_bookmark, mf_community.custom_emoji,
        mf_community.channel_post_revision, mf_community.post_acknowledgement,
        mf_community.post_reaction, mf_community.server_draft,
        mf_community.scheduled_post, mf_community.post_reminder
      TO mf_auth;
      GRANT EXECUTE ON FUNCTION
        mf_community.can_view_burn_audit(uuid, uuid),
        mf_community.filter_active_account_ids(uuid[]),
        mf_community.reveal_burn_post(uuid, uuid),
        mf_community.burn_expired_post(uuid),
        mf_community.emit_typing_indicator(uuid, uuid, uuid, boolean),
        mf_community.find_or_create_dm_channel(uuid, uuid[], text)
      TO mf_auth;
      -- M4 least-privilege mf_auth grants (0052_social_feed_v2.sql)
      GRANT SELECT, INSERT ON mf_community.feed_post_revision TO mf_auth;
      GRANT SELECT, INSERT, UPDATE, DELETE ON
        mf_community.threadgate_policy, mf_community.feed_post_attachment,
        mf_community.feed_like, mf_community.feed_repost,
        mf_community.poll_skip, mf_community.survey_response,
        mf_governance.mod_list, mf_governance.thread_mute,
        mf_uploads.media_metadata
      TO mf_auth;
      GRANT EXECUTE ON FUNCTION
        mf_community.is_author_blocked_for_viewer(uuid, uuid),
        mf_community.is_feed_post_visible(uuid, uuid),
        mf_community.get_poll_summary(uuid),
        mf_community.get_attachment_scan_status(uuid),
        mf_community.get_cleared_attachment_preview(uuid),
        mf_community.soft_delete_feed_post(uuid)
      TO mf_auth;
      -- mf_sandbox is strictly forbidden in staging/pilot/production (revoked below).
      -- M5 least-privilege mf_auth grants (0054_m5_publishing_articles.sql)
      GRANT SELECT, INSERT, UPDATE, DELETE ON
        mf_community.article_series,
        mf_community.subcommunity,
        mf_community.subcommunity_member,
        mf_community.article_context_note,
        mf_community.article_coauthor,
        mf_community.article
      TO mf_auth;
      GRANT EXECUTE ON FUNCTION
        mf_community.is_article_org_space_member(uuid, uuid, uuid),
        mf_community.is_accepted_coauthor(uuid, uuid),
        mf_community.get_unlisted_article_by_slug(text, text)
      TO mf_auth;
      -- M6 least-privilege mf_auth grants (0055_m6_discovery_safelink.sql + omitted 0045 grants)
      GRANT SELECT, INSERT, UPDATE, DELETE ON
        mf_community.feed_config,
        mf_platform.short_link
      TO mf_auth;
      GRANT SELECT ON
        mf_governance.account_label,
        mf_platform.safelink_rule,
        mf_platform.safelink_cursor
      TO mf_auth;
      GRANT EXECUTE ON FUNCTION
        mf_community.bulk_follow_starter_pack(uuid),
        mf_community.get_curated_collection_by_id_or_slug(uuid, text, text),
        mf_governance.manage_account_label(bytea, text, jsonb),
        mf_governance.set_self_sensitive_avatar(boolean),
        mf_governance.is_avatar_hidden_for_og(uuid, uuid),
        mf_platform.evaluate_safelink(text),
        mf_platform.resolve_short_link(text),
        mf_platform.manage_safelink_rule(bytea, jsonb)
      TO mf_auth;
      -- M7 least-privilege mf_auth grants (0056_m7_rich_media_pipeline.sql)
      GRANT SELECT ON mf_uploads.upload_session, mf_uploads.upload_chunk TO mf_auth;
      GRANT SELECT, INSERT, UPDATE, DELETE ON mf_uploads.media_metadata TO mf_auth;
      GRANT EXECUTE ON FUNCTION
        mf_uploads.init_upload_session(text, text, bigint, text, integer, text, text, real, real, text),
        mf_uploads.put_upload_chunk(uuid, integer, text, bytea),
        mf_uploads.get_upload_session_status(uuid),
        mf_uploads.assemble_upload_session(uuid),
        mf_uploads.abort_upload_session(uuid),
        mf_uploads.list_my_media(integer, timestamptz, text),
        mf_uploads.get_media_detail(uuid),
        mf_uploads.get_cleared_media_preview(uuid),
        mf_uploads.update_media_metadata(uuid, text, real, real),
        mf_uploads.delete_my_media(uuid),
        mf_uploads.assert_media_attachable(uuid),
        mf_community.get_attachment_media_metadata(uuid),
        mf_community.get_article_cover_media(uuid)
      TO mf_auth;
      -- M8 least-privilege mf_auth grants (0057_m8_moderation_notifications_compliance.sql)
      GRANT USAGE ON SCHEMA mf_governance, mf_hiring, mf_platform TO mf_auth;
      GRANT SELECT ON mf_governance.labeler_catalog TO mf_auth;
      GRANT SELECT, INSERT, UPDATE, DELETE ON
        mf_governance.labeler_subscription,
        mf_governance.custom_filter_keyword,
        mf_governance.custom_filter_status
      TO mf_auth;
      GRANT SELECT, INSERT, UPDATE, DELETE ON
        mf_hiring.notification_policy,
        mf_hiring.web_push_subscription
      TO mf_auth;
      GRANT SELECT ON
        mf_hiring.notification_request,
        mf_hiring.email_unsubscribe_token,
        mf_hiring.web_push_delivery
      TO mf_auth;
      GRANT INSERT (subscription_id, account_id, title, body, target_path)
        ON mf_hiring.web_push_delivery TO mf_auth;
      GRANT SELECT ON mf_governance.content_flag TO mf_auth;
      GRANT INSERT (target_type, target_id, reporter_id, reason, comment, classifier_label, classifier_score)
        ON mf_governance.content_flag TO mf_auth;
      REVOKE INSERT, UPDATE, DELETE ON TABLE mf_governance.account_warning FROM mf_auth;
      GRANT SELECT ON mf_governance.account_warning TO mf_auth;
      REVOKE ALL ON TABLE mf_governance.domain_block FROM mf_auth;
      GRANT SELECT (
        domain, severity, reason, reject_media, reject_reports, obfuscate,
        public_comment, created_by, created_at, updated_at
      ) ON TABLE mf_governance.domain_block TO mf_auth;
      GRANT SELECT ON
        mf_governance.data_retention_policy,
        mf_governance.compliance_export_job
      TO mf_auth;
      GRANT SELECT, INSERT, UPDATE, DELETE ON mf_platform.outbound_webhook TO mf_auth;
      GRANT SELECT ON mf_platform.outbound_webhook_delivery TO mf_auth;
      GRANT INSERT (webhook_id, owner_id, event_type, payload_json)
        ON mf_platform.outbound_webhook_delivery TO mf_auth;
      GRANT EXECUTE ON FUNCTION
        mf_hiring.deliver_policy_notification(uuid, uuid, text, text, text, text, text, text, boolean, boolean),
        mf_hiring.accept_notification_request(uuid),
        mf_hiring.dismiss_notification_request(uuid),
        mf_hiring.unsubscribe_rfc8058(bytea),
        mf_governance.decide_content_flag(bytea, uuid, text, text),
        mf_governance.issue_account_warning(bytea, uuid, text, text, uuid, text, numeric, timestamptz),
        mf_governance.appeal_account_warning(bytea, uuid, text),
        mf_governance.decide_account_warning_appeal(bytea, uuid, text, text),
        mf_governance.is_avatar_hidden_for_og(uuid, uuid),
        mf_governance.manage_domain_block(bytea, text, jsonb),
        mf_governance.list_domain_blocks_admin(bytea),
        mf_governance.create_compliance_export_job(bytea, text, text, timestamptz, timestamptz, text),
        mf_governance.upsert_data_retention_policy(bytea, jsonb),
        mf_platform.collect_prometheus_metrics()
      TO mf_auth;
      -- M9 least-privilege mf_auth grants (0058_m9_spaces_bots_podcasts_events_orgs.sql)
      GRANT USAGE ON SCHEMA mf_community, mf_events, mf_orgs TO mf_auth;
      GRANT SELECT ON mf_community.subcommunity_cache_sentinel TO mf_auth;
      REVOKE ALL ON TABLE mf_community.bot_account FROM mf_auth;
      REVOKE INSERT ON TABLE mf_community.bot_account FROM mf_auth;
      GRANT SELECT (
        id, account_id, owner_id, bot_handle, display_name,
        description, scopes, disabled_at, created_at, updated_at
      ) ON TABLE mf_community.bot_account TO mf_auth;
      GRANT UPDATE, DELETE ON TABLE mf_community.bot_account TO mf_auth;
      REVOKE ALL ON TABLE mf_community.slash_command FROM mf_auth;
      GRANT SELECT (
        id, owner_id, channel_id, subcommunity_id, trigger_word,
        display_name, description, auto_complete, auto_complete_hint,
        target_url, enabled, created_at, updated_at
      ) ON TABLE mf_community.slash_command TO mf_auth;
      GRANT INSERT, UPDATE, DELETE ON TABLE mf_community.slash_command TO mf_auth;
      GRANT SELECT, INSERT ON TABLE mf_community.slash_command_execution TO mf_auth;
      REVOKE ALL ON TABLE mf_community.oauth_client_app FROM mf_auth;
      GRANT SELECT (
        id, owner_id, client_id, display_name, description, homepage_url,
        redirect_uris, scopes, is_trusted, is_public, require_pkce,
        enabled, created_at, updated_at
      ) ON TABLE mf_community.oauth_client_app TO mf_auth;
      GRANT INSERT, UPDATE, DELETE ON TABLE mf_community.oauth_client_app TO mf_auth;
      GRANT SELECT, INSERT, UPDATE, DELETE ON
        mf_community.oauth_consent_grant,
        mf_community.oauth_auth_code,
        mf_community.oauth_access_token
      TO mf_auth;
      GRANT SELECT ON TABLE mf_events.catalog_ingest_run TO mf_auth;
      REVOKE ALL ON TABLE mf_orgs.org_lead_submission FROM mf_auth;
      GRANT SELECT, INSERT ON TABLE mf_orgs.org_lead_submission TO mf_auth;
      GRANT UPDATE (status, reviewed_by, reviewed_at, updated_at)
        ON TABLE mf_orgs.org_lead_submission TO mf_auth;
      GRANT EXECUTE ON FUNCTION
        mf_community.is_subcommunity_member(uuid, uuid),
        mf_community.can_view_subcommunity_content(uuid, uuid),
        mf_community.create_bot_account(uuid, text, text, text, bytea, text[]),
        mf_community.get_bot_badges(uuid[]),
        mf_community.is_bot_account(uuid),
        mf_community.verify_bot_token(bytea),
        mf_community.get_slash_command_signing_material(uuid),
        mf_community.get_oauth_client_for_consent(text),
        mf_community.exchange_oauth_pkce_code(text, bytea, text, text, bytea),
        mf_community.verify_oauth_access_token(bytea),
        mf_community.revoke_oauth_consent_and_tokens(uuid)
      TO mf_auth;
      -- H2 least-privilege mf_auth grants (0060_h2_security_hardening.sql)
      GRANT SELECT ON mf_identity.refresh_token_family, mf_identity.refresh_token, mf_platform.audit_anchor TO mf_auth;
      GRANT EXECUTE ON FUNCTION
        mf_identity.issue_refresh_token(uuid, text, bytea, timestamptz),
        mf_identity.rotate_refresh_token(bytea, bytea, timestamptz),
        mf_identity.revoke_refresh_family(uuid, text),
        mf_platform.record_audit_anchor(bigint, bigint, integer, text, text)
      TO mf_auth;
      -- H3 least-privilege mf_auth grants (0061_h3_scale_partitions_dlq_mviews.sql)
      GRANT USAGE ON SCHEMA mf_platform, mf_governance, mf_hiring, mf_community, mf_profile TO mf_auth;
      GRANT SELECT ON
        mf_platform.worker_job,
        mf_platform.worker_dlq,
        mf_platform.worker_heartbeat,
        mf_platform.event_consumer_cursor,
        mf_platform.audit_event_archive,
        mf_platform.realtime_event_log,
        mf_governance.rate_limit_hit_log,
        mf_hiring.notification_archive,
        mf_community.mv_trending_hashtags,
        mf_profile.mv_creator_stats,
        mf_governance.mv_retention_cohort_summary
      TO mf_auth;
      GRANT EXECUTE ON FUNCTION
        mf_platform.enqueue_worker_job(text, text, jsonb, integer, integer, timestamptz, text),
        mf_platform.get_worker_health_summary(bytea),
        mf_platform.list_worker_dlq(bytea, text, text, integer),
        mf_platform.replay_worker_dlq(bytea, uuid),
        mf_platform.discard_worker_dlq(bytea, uuid, text)
      TO mf_auth;

DO $role$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'mf_processor') THEN
    CREATE ROLE mf_processor LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;
  END IF;
END $role$;
      GRANT USAGE ON SCHEMA mf_uploads,mf_profile TO mf_processor;
      GRANT SELECT ON mf_uploads.media_object TO mf_processor;
      GRANT UPDATE(scan_status,derivative_bytes,derivative_sha256,metadata_stripped) ON mf_uploads.media_object TO mf_processor;
      GRANT SELECT(id,rights_declared),UPDATE(scan_status,preview_allowed) ON mf_profile.portfolio_item TO mf_processor;
      GRANT SELECT ON mf_uploads.upload_session TO mf_processor;
      GRANT SELECT, UPDATE ON mf_uploads.media_metadata TO mf_processor;
      GRANT USAGE ON SCHEMA mf_identity, mf_platform, mf_community, mf_hiring, mf_governance TO mf_processor;
      GRANT SELECT, UPDATE(status,attempts,lease_until,last_error) ON mf_platform.outbox_event TO mf_processor;
      GRANT SELECT, INSERT ON mf_platform.event_delivery TO mf_processor;
      GRANT EXECUTE ON FUNCTION mf_platform.resolve_outbox_recipient_email(text) TO mf_processor;
      GRANT EXECUTE ON FUNCTION
        mf_profile.claim_next_verified_link(),
        mf_profile.complete_verified_link(uuid, text, text, text, integer),
        mf_identity.consume_realtime_ticket(bytea, text),
        mf_identity.resolve_realtime_session(bytea),
        mf_identity.check_active_sessions(uuid[]),
        mf_identity.refresh_realtime_subscriber_state(uuid),
        mf_platform.hydrate_realtime_event(text, uuid),
        mf_platform.sync_safelink_cursor(text),
        mf_community.burn_expired_post(uuid),
        mf_community.sweep_expired_burn_posts(),
        mf_community.claim_next_scheduled_post(),
        mf_community.deliver_scheduled_post(uuid),
        mf_community.fail_scheduled_post(uuid, text, integer),
        mf_community.sweep_expired_polls(),
        mf_uploads.claim_next_rich_media(),
        mf_uploads.complete_rich_media(uuid, text, text, bytea, text, text, text, integer, integer, real, integer, text, text, real, text, text, integer, text),
        mf_uploads.requeue_stale_rich_media(),
        mf_uploads.release_rich_media_claim(uuid),
        mf_uploads.set_rich_media_variants(uuid, text, text, bytea, text, text, jsonb),
        mf_hiring.issue_email_unsubscribe_token(uuid, text, bytea),
        mf_hiring.claim_next_web_push(),
        mf_hiring.complete_web_push(uuid, text, integer, text, integer),
        mf_governance.claim_next_compliance_job(),
        mf_governance.collect_compliance_export_data(uuid),
        mf_governance.complete_compliance_job(uuid, text, integer, integer, text, text, text),
        mf_platform.claim_next_webhook_delivery(),
        mf_platform.complete_webhook_delivery(uuid, text, integer, text, integer),
        mf_platform.collect_prometheus_metrics(),
        mf_events.claim_next_podcast_ingest(),
        mf_events.complete_podcast_ingest(uuid, text, text, jsonb),
        mf_events.run_scheduled_catalog_ingest(boolean),
        mf_events.attempt_catalog_ingest(text),
        mf_governance.check_rate_limit(text, text, integer, integer),
        mf_platform.record_audit_anchor(bigint, bigint, integer, text, text)
      TO mf_processor;
      GRANT SELECT ON mf_platform.audit_anchor TO mf_processor;
      GRANT USAGE ON SCHEMA mf_events, mf_orgs TO mf_processor;
      -- H3 least-privilege mf_processor grants & MV ownership (0061_h3_scale_partitions_dlq_mviews.sql)
      GRANT SELECT, INSERT, UPDATE ON
        mf_platform.worker_job,
        mf_platform.worker_dlq,
        mf_platform.worker_heartbeat,
        mf_platform.event_consumer_cursor
      TO mf_processor;
      GRANT SELECT, INSERT ON
        mf_platform.audit_event_archive,
        mf_governance.rate_limit_hit_log,
        mf_hiring.notification_archive,
        mf_platform.realtime_event_log
      TO mf_processor;
      GRANT SELECT ON
        mf_community.mv_trending_hashtags,
        mf_profile.mv_creator_stats,
        mf_governance.mv_retention_cohort_summary
      TO mf_processor;
      ALTER MATERIALIZED VIEW mf_community.mv_trending_hashtags OWNER TO mf_processor;
      ALTER MATERIALIZED VIEW mf_profile.mv_creator_stats OWNER TO mf_processor;
      ALTER MATERIALIZED VIEW mf_governance.mv_retention_cohort_summary OWNER TO mf_processor;
      GRANT EXECUTE ON FUNCTION
        mf_platform.enqueue_worker_job(text, text, jsonb, integer, integer, timestamptz, text),
        mf_platform.claim_next_worker_job(text, text, integer),
        mf_platform.complete_worker_job(uuid, text),
        mf_platform.fail_worker_job(uuid, text, text, text, integer),
        mf_platform.record_worker_dlq(text, text, text, text, jsonb, text, text, integer),
        mf_platform.upsert_worker_heartbeat(text, text, text, integer, text, integer, integer, text, jsonb),
        mf_platform.get_event_consumer_cursor(text),
        mf_platform.advance_event_consumer_cursor(text, bigint, text, jsonb),
        mf_platform.replay_outbox_events(bigint, integer),
        mf_platform.ensure_monthly_partitions(integer),
        mf_platform.drop_expired_partitions(text, integer),
        mf_platform.archive_old_rows(integer, integer),
        mf_uploads.list_expired_gc_candidates(integer, integer),
        mf_uploads.purge_expired_quarantine_media(uuid[], integer),
        mf_community.mv_trending_hashtags_src(),
        mf_profile.mv_creator_stats_src(),
        mf_governance.mv_retention_cohort_src()
      TO mf_processor;
      -- H4 (0062_h4_feature_flags_and_ops.sql)
      GRANT SELECT ON mf_platform.feature_flag, mf_platform.feature_flag_audit, mf_platform.backup_verification_log TO mf_auth;
      GRANT EXECUTE ON FUNCTION mf_platform.set_feature_flag(bytea, text, text, boolean, integer, text[], text[], text) TO mf_auth;
      GRANT SELECT ON mf_platform.feature_flag TO mf_processor;
      GRANT SELECT, INSERT ON mf_platform.backup_verification_log TO mf_processor;
      GRANT EXECUTE ON FUNCTION mf_platform.record_backup_verification(text, text, bigint, integer, integer, integer, text) TO mf_processor;
      -- H6 (0063_h6_vault_lockdown_and_watermark.sql)
      GRANT SELECT ON mf_engagements.seb_handoff_token, mf_engagements.vault_blob_ref, mf_engagements.watermark_trace_ledger TO mf_auth;
      GRANT EXECUTE ON FUNCTION
        mf_engagements.issue_seb_handoff_token(bytea, uuid, bytea, text, text, text, integer),
        mf_engagements.consume_seb_handoff_token(bytea, bytea, uuid, text),
        mf_engagements.record_watermark_trace(bytea, text, uuid, uuid, text, text, text, integer, boolean),
        mf_engagements.reveal_watermark_trace(bytea, uuid, text),
        mf_assessments.decide_appeal(bytea, uuid, text, text)
      TO mf_auth;
      -- Senior Review Fixes (0064_senior_review_fixes.sql)
      GRANT USAGE ON SCHEMA mf_meta TO mf_processor;
      GRANT EXECUTE ON FUNCTION mf_meta.current_schema_version() TO mf_processor;
      -- Complete Studio Vault (0065_studio_vault_complete.sql)
      GRANT SELECT ON
        mf_engagements.vault_dlp_policy,
        mf_engagements.vault_policy_consent,
        mf_engagements.vault_lockdown_session,
        mf_engagements.vault_encrypted_blob,
        mf_engagements.vault_nsfw_incident,
        mf_engagements.vault_upload_freeze,
        mf_engagements.vault_board_node,
        mf_engagements.vault_board_edge,
        mf_engagements.vault_workflow_instance,
        mf_engagements.vault_workflow_step,
        mf_engagements.vault_daily_digest_log
      TO mf_auth;
      GRANT EXECUTE ON FUNCTION
        mf_engagements.get_safe_viewer_handle(uuid),
        mf_engagements.get_vault_policy_status(bytea, uuid),
        mf_engagements.record_vault_policy_consent(bytea, uuid, text, boolean, boolean, boolean),
        mf_engagements.update_vault_dlp_policy(bytea, uuid, boolean, integer, boolean, boolean, boolean),
        mf_engagements.start_vault_lockdown_session(bytea, uuid, text, boolean, text, text),
        mf_engagements.heartbeat_vault_lockdown_session(bytea, uuid),
        mf_engagements.revoke_vault_lockdown_session(bytea, uuid, text),
        mf_engagements.list_vault_lockdown_sessions(bytea, uuid),
        mf_engagements.check_upload_freeze(bytea, uuid),
        mf_engagements.store_vault_encrypted_blob(bytea, uuid, uuid, uuid, text, text, text, bigint, text, text, text, text, text, bytea, boolean, text, boolean, text, numeric, jsonb),
        mf_engagements.get_vault_encrypted_blob(bytea, uuid),
        mf_engagements.list_vault_assets(bytea, uuid),
        mf_engagements.list_vault_nsfw_incidents(bytea, uuid),
        mf_engagements.decide_vault_nsfw_incident(bytea, uuid, text, text, boolean),
        mf_engagements.get_vault_board(bytea, uuid, text),
        mf_engagements.upsert_vault_board_node(bytea, uuid, uuid, text, text, text, text, text, text, text, integer, integer),
        mf_engagements.delete_vault_board_node(bytea, uuid),
        mf_engagements.upsert_vault_board_edge(bytea, uuid, text, uuid, uuid, text),
        mf_engagements.init_vault_workflow(bytea, uuid, text, jsonb),
        mf_engagements.get_vault_workflow(bytea, uuid),
        mf_engagements.advance_vault_workflow_step(bytea, uuid, text, text, text),
        mf_engagements.vault_scoped_search(bytea, uuid, text),
        mf_engagements.get_vault_owner_analytics(bytea, uuid),
        mf_engagements.get_hiring_advisory_summary(bytea, uuid),
        mf_engagements.prepare_daily_digest(bytea, uuid, date),
        mf_engagements.enqueue_daily_digest_record(bytea, uuid, uuid, date, text, jsonb)
      TO mf_auth;

-- Staging/non-synthetic runtime guard predicate execute grants (read-only marker)
GRANT EXECUTE ON FUNCTION mf_meta.is_release_database() TO mf_probe, mf_auth, mf_processor;

-- Local-only reviewer bootstrap and mf_sandbox MUST remain inaccessible on staging/pilot/production
REVOKE EXECUTE ON FUNCTION mf_identity.apply_local_reviewer(bytea) FROM mf_auth;
REVOKE ALL PRIVILEGES ON ALL TABLES IN SCHEMA mf_sandbox FROM mf_auth;
REVOKE ALL PRIVILEGES ON ALL FUNCTIONS IN SCHEMA mf_sandbox FROM mf_auth;
REVOKE USAGE ON SCHEMA mf_sandbox FROM mf_auth;
