import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { assertOwnerDecision, projectApplicationForViewer } from './hiring.mjs';
import { postgresHiring } from './postgres-hiring.mjs';
import { postgresOpportunities } from '../opportunities/postgres-opportunities.mjs';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

function readRepoFile(relPath) {
  return readFileSync(resolve(REPO_ROOT, relPath), 'utf8');
}

function createMockHiringPool({
  actorId = '11111111-1111-4111-8111-111111111111',
  applicationRow = null,
  onQuery = null,
} = {}) {
  const queries = [];
  const client = {
    async query(sql, params = []) {
      const normalized = String(sql).replace(/\s+/g, ' ').trim();
      queries.push({ sql: normalized, params });
      if (onQuery) {
        const custom = await onQuery(normalized, params);
        if (custom) return custom;
      }
      if (normalized === 'BEGIN' || normalized === 'COMMIT' || normalized === 'ROLLBACK' || normalized.startsWith('SET LOCAL ')) {
        return { rows: [], rowCount: 0 };
      }
      if (normalized.includes("current_database()='manfund_synthetic'")) {
        return { rows: [{ ok: true }], rowCount: 1 };
      }
      if (normalized.startsWith("SELECT set_config('manfund.")) {
        return { rows: [], rowCount: 1 };
      }
      if (normalized.startsWith('SELECT account_id FROM mf_identity.session')) {
        return { rows: [{ account_id: actorId }], rowCount: 1 };
      }
      if (normalized.startsWith('SELECT * FROM mf_identity.account WHERE id=$1')) {
        return {
          rows: [{
            id: actorId,
            lifecycle_status: 'ACTIVE',
            revocation_epoch: 1,
            age_eligible: true,
            email_verified_at: new Date(),
            phone_verified_at: new Date(),
          }],
          rowCount: 1,
        };
      }
      if (normalized.startsWith('SELECT s.id FROM mf_identity.session s')) {
        return { rows: [{ id: 'sess-mock-1' }], rowCount: 1 };
      }
      if (normalized.includes('FROM mf_hiring.application WHERE id=$1')) {
        return { rows: applicationRow ? [applicationRow] : [], rowCount: applicationRow ? 1 : 0 };
      }
      return { rows: [], rowCount: 0 };
    },
    release() {},
  };
  return {
    queries,
    async connect() {
      return client;
    },
  };
}

function createMockOpportunitiesPool({ onQuery = null } = {}) {
  const queries = [];
  const client = {
    async query(sql, params = []) {
      const normalized = String(sql).replace(/\s+/g, ' ').trim();
      queries.push({ sql: normalized, params });
      if (onQuery) {
        const custom = await onQuery(normalized, params);
        if (custom) return custom;
      }
      if (normalized === 'BEGIN' || normalized === 'COMMIT' || normalized === 'ROLLBACK' || normalized.startsWith('SET LOCAL ')) {
        return { rows: [], rowCount: 0 };
      }
      if (normalized.includes("current_database()='manfund_synthetic'")) {
        return { rows: [{ ok: true }], rowCount: 1 };
      }
      if (normalized.includes('FROM mf_opportunities.public_search_opportunities') && normalized.includes('count(*)')) {
        return { rows: [{ total: 0 }], rowCount: 1 };
      }
      if (normalized.includes('FROM mf_opportunities.public_search_opportunities')) {
        return { rows: [], rowCount: 0 };
      }
      if (normalized.includes('FROM mf_profile.public_search_profiles')) {
        return { rows: [], rowCount: 0 };
      }
      if (normalized.includes('FROM mf_opportunities.published_role_calls')) {
        return { rows: [], rowCount: 0 };
      }
      return { rows: [], rowCount: 0 };
    },
    release() {},
  };
  return {
    queries,
    async connect() {
      return client;
    },
  };
}

test('MF-086: opposing/stale decision returns 409, delegate returns 403, missing respectful message returns 400, and SQL serializes decisions', async () => {
  const ownerId = '11111111-1111-4111-8111-111111111111';
  const delegateId = '22222222-2222-4222-8222-222222222222';
  const applicantId = '33333333-3333-4333-8333-333333333333';
  const appId = '44444444-4444-4444-8444-444444444444';

  const baseRow = {
    id: appId,
    opportunity_id: '55555555-5555-4555-8555-555555555555',
    project_id: '66666666-6666-4666-8666-666666666666',
    owner_id: ownerId,
    applicant_id: applicantId,
    cover_note: 'Experienced boom operator',
    qualifying_basis: 'CLEARED_PORTFOLIO',
    contact_consent_email: false,
    contact_consent_phone: false,
    status: 'UNDER_REVIEW',
    respectful_message: '',
    version: 2,
    submitted_at: new Date(),
    decided_at: null,
    updated_at: new Date(),
  };

  // Stale / opposing revision conflict -> 409 VERSION_CONFLICT
  const stalePool = createMockHiringPool({ actorId: ownerId, applicationRow: baseRow });
  const [staleStatus, staleBody] = await postgresHiring(stalePool, {
    route: 'applications/decide',
    method: 'POST',
    token: 'tok-owner',
    body: {
      applicationId: appId,
      nextStatus: 'SHORTLISTED',
      expectedVersion: 1,
      respectfulMessage: 'Moving you forward',
    },
  });
  assert.equal(staleStatus, 409);
  assert.equal(staleBody.error, 'VERSION_CONFLICT');

  // Delegate (non-owner) attempting decision -> 403 FORBIDDEN
  const delegatePool = createMockHiringPool({ actorId: delegateId, applicationRow: baseRow });
  const [delStatus, delBody] = await postgresHiring(delegatePool, {
    route: 'applications/decide',
    method: 'POST',
    token: 'tok-delegate',
    body: {
      applicationId: appId,
      nextStatus: 'SHORTLISTED',
      expectedVersion: 2,
      respectfulMessage: 'Shortlisted by delegate',
    },
  });
  assert.equal(delStatus, 403);
  assert.equal(delBody.error, 'FORBIDDEN');

  // Missing/too-short respectfulMessage on REJECTED -> 400 RESPECTFUL_MESSAGE_REQUIRED
  const msgPool = createMockHiringPool({ actorId: ownerId, applicationRow: baseRow });
  const [msgStatus, msgBody] = await postgresHiring(msgPool, {
    route: 'applications/decide',
    method: 'POST',
    token: 'tok-owner',
    body: {
      applicationId: appId,
      nextStatus: 'REJECTED',
      expectedVersion: 2,
      respectfulMessage: 'No',
    },
  });
  assert.equal(msgStatus, 400);
  assert.equal(msgBody.error, 'RESPECTFUL_MESSAGE_REQUIRED');

  // Pure domain state machine check
  assert.equal(
    assertOwnerDecision({ currentStatus: 'UNDER_REVIEW', nextStatus: 'SHORTLISTED', humanActorId: ownerId }),
    true,
  );
  assert.throws(
    () => assertOwnerDecision({ currentStatus: 'UNDER_REVIEW', nextStatus: 'SHORTLISTED', humanActorId: null }),
    /HUMAN_ACTOR_REQUIRED/,
  );

  // Static SQL check: decide_application locks FOR UPDATE & checks expected version
  const sql28 = readRepoFile('db/migrations/0028_b06_delegation_outbox.sql');
  assert.match(sql28, /CREATE OR REPLACE FUNCTION mf_hiring\.decide_application/);
  assert.match(sql28, /SELECT \* INTO row_rec FROM mf_hiring\.application WHERE id = p_app_id FOR UPDATE/);
  assert.match(sql28, /IF row_rec\.version <> p_expected_version THEN[\s\S]*VERSION_CONFLICT/);
});

test('MF-096: contact consent updates and projectApplicationForViewer isolate email by owner/consent and never expose ID scans', async () => {
  const ownerId = '11111111-1111-4111-8111-111111111111';
  const otherOwnerId = '99999999-9999-4999-8999-999999999999';
  const applicantId = '33333333-3333-4333-8333-333333333333';
  const appId = '44444444-4444-4444-8444-444444444444';

  const row = {
    id: appId,
    opportunity_id: '55555555-5555-4555-8555-555555555555',
    project_id: '66666666-6666-4666-8666-666666666666',
    owner_id: ownerId,
    applicant_id: applicantId,
    applicant_email: 'candidate@example.invalid',
    cover_note: 'Available for schedule',
    qualifying_basis: 'CLEARED_PORTFOLIO',
    contact_consent_email: true,
    contact_consent_phone: false,
    status: 'SUBMITTED',
    respectful_message: '',
    internal_notes: 'Private producer notes',
    advisory_suggestion: 'Advisory match',
    version: 1,
    id_scan_url: 's3://forbidden/id.png',
    gov_id_number: 'ABCDE1234F',
  };

  // Consented owner sees applicantEmail, never ID scan fields
  const ownerView = projectApplicationForViewer(row, ownerId);
  assert.equal(ownerView.applicantEmail, 'candidate@example.invalid');
  assert.equal('idScanUrl' in ownerView || 'id_scan_url' in ownerView || 'gov_id_number' in ownerView, false);

  // Different owner/delegate NEVER sees applicantEmail or internalNotes even when consented
  const otherOwnerView = projectApplicationForViewer(row, otherOwnerId);
  assert.equal('applicantEmail' in otherOwnerView, false);
  assert.equal('internalNotes' in otherOwnerView, false);
  assert.equal('advisorySuggestion' in otherOwnerView, false);

  // Unconsented email is hidden even from project owner
  const unconsentedOwnerView = projectApplicationForViewer({ ...row, contact_consent_email: false }, ownerId);
  assert.equal('applicantEmail' in unconsentedOwnerView, false);

  // Mock PG consent update via postgresHiring applications/consent
  const consentPool = createMockHiringPool({
    actorId: applicantId,
    applicationRow: row,
    onQuery(sql, params) {
      if (sql.includes('UPDATE mf_hiring.application SET contact_consent_email=$2')) {
        return {
          rows: [{
            ...row,
            contact_consent_email: params[1],
            contact_consent_phone: params[2],
            version: 2,
          }],
          rowCount: 1,
        };
      }
      return null;
    },
  });
  const [cStatus, cBody] = await postgresHiring(consentPool, {
    route: 'applications/consent',
    method: 'POST',
    token: 'tok-applicant',
    body: { applicationId: appId, contactConsentEmail: false, contactConsentPhone: false },
  });
  assert.equal(cStatus, 200);
  assert.equal(cBody.contactConsentEmail, false);
  assert.equal('applicantEmail' in cBody, false);

  // Static SQL check: list_my_applications only exposes applicant_email when owner_id = actor AND contact_consent_email
  const sql28 = readRepoFile('db/migrations/0028_b06_delegation_outbox.sql');
  assert.match(sql28, /CASE WHEN app\.owner_id = actor AND app\.contact_consent_email THEN acc\.email_normalized ELSE NULL END/);
});

test('MF-098: automatedOnly decision returns 403 and SQL enforces human_actor_id + mf_processor exclusion', async () => {
  const ownerId = '11111111-1111-4111-8111-111111111111';
  const applicantId = '33333333-3333-4333-8333-333333333333';
  const appId = '44444444-4444-4444-8444-444444444444';

  const pool = createMockHiringPool({
    actorId: ownerId,
    applicationRow: {
      id: appId,
      opportunity_id: '55555555-5555-4555-8555-555555555555',
      project_id: '66666666-6666-4666-8666-666666666666',
      owner_id: ownerId,
      applicant_id: applicantId,
      status: 'UNDER_REVIEW',
      version: 1,
    },
  });

  const [status, body] = await postgresHiring(pool, {
    route: 'applications/decide',
    method: 'POST',
    token: 'tok-owner',
    body: {
      applicationId: appId,
      nextStatus: 'REJECTED',
      expectedVersion: 1,
      automatedOnly: true,
      respectfulMessage: 'Automated rejection attempt',
    },
  });
  assert.equal(status, 403);
  assert.equal(body.error, 'AUTOMATED_DECISION_FORBIDDEN');

  assert.throws(
    () => assertOwnerDecision({ currentStatus: 'UNDER_REVIEW', nextStatus: 'REJECTED', humanActorId: ownerId, automatedOnly: true }),
    /AUTOMATED_DECISION_FORBIDDEN/,
  );

  // Static SQL checks across 0022 and 0028
  const sql22 = readRepoFile('db/migrations/0022_b06_applications.sql');
  assert.match(sql22, /CHECK \(status NOT IN \('SHORTLISTED', 'INTERVIEWING', 'REJECTED'\) OR human_actor_id IS NOT NULL\)/);

  const sql28 = readRepoFile('db/migrations/0028_b06_delegation_outbox.sql');
  assert.match(sql28, /REVOKE ALL ON FUNCTION mf_hiring\.decide_application\(uuid, text, integer, text, text, text\) FROM PUBLIC/);
  assert.match(sql28, /IF current_database\(\) <> 'manfund_synthetic' OR session_user <> 'mf_auth' OR actor IS NULL THEN/);
  assert.match(sql28, /GRANT EXECUTE ON FUNCTION mf_hiring\.decide_application\(uuid, text, integer, text, text, text\) TO mf_auth/);
  assert.doesNotMatch(sql28, /GRANT EXECUTE ON FUNCTION mf_hiring\.decide_application[^;]*TO mf_processor/);
});

test('MF-119: vault/create validates input and SQL enforces MFA step-up, owner-only, idempotency, and recruitment independence', async () => {
  const ownerId = '11111111-1111-4111-8111-111111111111';
  const pool = createMockHiringPool({ actorId: ownerId });

  const [badStatus, badBody] = await postgresHiring(pool, {
    route: 'vault/create',
    method: 'POST',
    token: 'tok-owner',
    body: { storagePolicyOk: true, accessPolicyOk: true },
  });
  assert.equal(badStatus, 400);
  assert.equal(badBody.error, 'PROJECT_REQUIRED');

  // Static SQL verification on 0023_b06_vault.sql & 0026_interview_plans.sql
  const sql23 = readRepoFile('db/migrations/0023_b06_vault.sql');
  assert.match(sql23, /project_id uuid NOT NULL UNIQUE REFERENCES mf_opportunities\.project\(id\)/);
  assert.match(sql23, /CHECK \(status <> 'READY' OR \(storage_policy_ok AND access_policy_ok\)\)/);
  assert.match(sql23, /actor := mf_vault\.require_mfa_actor\(bearer\)/);
  assert.match(sql23, /IF proj\.id IS NULL OR proj\.owner_id <> actor THEN/);
  assert.match(sql23, /ON CONFLICT \(project_id\) DO NOTHING/);
  assert.match(sql23, /REVOKE ALL ON FUNCTION mf_vault\.create_vault\(bytea, uuid, boolean, boolean\) FROM PUBLIC/);

  const sql26 = readRepoFile('db/migrations/0026_interview_plans.sql');
  assert.match(sql26, /uq_interview_coordinator_slot/);

  // Public recruitment (postgresOpportunities detail/search) never requires a Vault
  const oppSrc = readRepoFile('packages/opportunities/postgres-opportunities.mjs');
  assert.match(oppSrc, /requiresVault:\s*false/);
});

test('MF-124: search excludes DRAFT opportunities and queries security-barrier published/approved views only', async () => {
  const oppPool = createMockOpportunitiesPool();
  const [status, body] = await postgresOpportunities(oppPool, {
    route: 'search',
    method: 'GET',
    params: new URLSearchParams({ q: 'Secret Draft Project Title' }),
  });
  assert.equal(status, 200);
  assert.equal(body.total, 0);
  assert.deepEqual(body.items, []);

  // Verify executed search SQL strictly hits public_search_opportunities (never raw mf_opportunities.opportunity)
  const searchQueries = oppPool.queries.filter(q => q.sql.includes('FROM mf_opportunities.'));
  assert.ok(searchQueries.length >= 2);
  for (const q of searchQueries) {
    assert.match(q.sql, /FROM mf_opportunities\.public_search_opportunities/);
    assert.doesNotMatch(q.sql, /FROM mf_opportunities\.opportunity\b/);
  }

  // Unauthenticated detail query strictly hits published_role_calls (never raw opportunity)
  const detailPool = createMockOpportunitiesPool();
  const [dStatus, dBody] = await postgresOpportunities(detailPool, {
    route: 'detail',
    method: 'GET',
    params: new URLSearchParams({ id: '77777777-7777-4777-8777-777777777777' }),
  });
  assert.equal(dStatus, 404);
  assert.equal(dBody.error, 'OPPORTUNITY_NOT_FOUND');
  const detailQueries = detailPool.queries.filter(q => q.sql.includes('FROM mf_opportunities.'));
  assert.equal(detailQueries.length, 1);
  assert.match(detailQueries[0].sql, /FROM mf_opportunities\.published_role_calls/);

  // Static SQL verification of published_role_calls (0016), public_search_opportunities (0018/0036), and hiring submit (postgres-hiring)
  const sql16 = readRepoFile('db/migrations/0016_b05_opportunities.sql');
  assert.match(sql16, /CREATE OR REPLACE VIEW mf_opportunities\.published_role_calls WITH \(security_barrier = true\)/);
  assert.match(sql16, /WHERE o\.status = 'PUBLISHED'[\s\S]*p\.publisher_verified[\s\S]*p\.photo_id_live_match[\s\S]*p\.evidence_status = 'APPROVED'/);

  const sql36 = readRepoFile('db/migrations/0036_b07_b09_hardening.sql');
  assert.match(sql36, /CREATE OR REPLACE VIEW mf_opportunities\.public_search_opportunities WITH \(security_barrier = true\)/);
  assert.match(sql36, /WHERE o\.status = 'PUBLISHED'[\s\S]*p\.publisher_verified[\s\S]*p\.photo_id_live_match[\s\S]*p\.evidence_status = 'APPROVED'/);
  assert.match(sql36, /NOT mf_governance\.is_target_hidden\('OPPORTUNITY', o\.id\)/);

  const hiringSrc = readRepoFile('packages/hiring/postgres-hiring.mjs');
  assert.match(hiringSrc, /FROM mf_opportunities\.published_role_calls WHERE id=\$1/);
});
