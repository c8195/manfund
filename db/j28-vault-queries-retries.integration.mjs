import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import test from 'node:test';
import { Pool } from 'pg';
import { localPostgres } from './local-postgres.mjs';
import { postgresHiring } from '../packages/hiring/postgres-hiring.mjs';

const digest = (s) => createHash('sha256').update(s).digest();

function wrapPoolWithQueryTracker(realPool, { failProvisioningChecksWith = null } = {}) {
  const queries = [];
  let failOnce = failProvisioningChecksWith;
  const wrapped = {
    queries,
    getFailState: () => failOnce,
    setFailProvisioningChecks: (err) => { failOnce = err; },
    connect: async () => {
      const client = await realPool.connect();
      const origQuery = client.query.bind(client);
      const proxyClient = Object.create(client);
      proxyClient.query = async (sql, params) => {
        const s = String(sql);
        queries.push({ sql: s, params });
        if (failOnce && s.includes('FROM mf_vault.vault_provisioning_check')) {
          throw failOnce;
        }
        return origQuery(sql, params);
      };
      proxyClient.release = (err) => client.release(err);
      return proxyClient;
    },
  };
  return wrapped;
}

test('J28 PG19: batched vault check queries, unavailable vs never_checked, authz isolation, and 0066 replay parity', async (t) => {
  const db = await localPostgres(t, { auth: true });
  let authPool = db.authPool;
  const freshPool = () => {
    const p = new Pool({ ...db.authPool.options });
    p.on('error', () => {});
    t.after(() => p.end().catch(() => {}));
    return p;
  };
  const sql = (text) => {
    db.stop();
    try {
      return db.sql(text);
    } finally {
      db.start();
      authPool = freshPool();
    }
  };

  const owner = { id: randomUUID(), tok: `tok-owner-${randomUUID()}` };
  const other = { id: randomUUID(), tok: `tok-other-${randomUUID()}` };
  const grantee = { id: randomUUID(), tok: `tok-grantee-${randomUUID()}` };
  const proj1 = randomUUID();
  const proj2 = randomUUID();
  const proj3NeverChecked = randomUUID();
  const projOther = randomUUID();

  // Seed verified owner/other accounts, active sessions, MFA assertions, and approved projects
  const seedParts = ['BEGIN;'];
  for (const [acct, email, handle] of [
    [owner, 'j28.owner@example.invalid', 'j28-owner'],
    [other, 'j28.other@example.invalid', 'j28-other'],
    [grantee, 'j28.grantee@example.invalid', 'j28-grantee'],
  ]) {
    const sessId = randomUUID();
    seedParts.push(`
      INSERT INTO mf_identity.account(id,email_normalized,email_verified_at,phone_verified_at,age_eligible,lifecycle_status)
      VALUES ('${acct.id}','${email}',now(),now(),true,'ACTIVE');
      INSERT INTO mf_identity.external_identity(issuer,subject,account_id,audience,subject_expires_at)
      VALUES ('http://127.0.0.1:9/realms/test','sub-${acct.id}','${acct.id}','manfund-web',now()+interval '1 day');
      INSERT INTO mf_profile.handle_reservation(account_id,handle_canonical) VALUES ('${acct.id}','${handle}');
      INSERT INTO mf_profile.person_profile(account_id,stage_name,bio) VALUES ('${acct.id}','${handle}','Synthetic J28 user');
      INSERT INTO mf_identity.session(id,account_id,issuer,subject,audience,token_sha256,epoch,expires_at)
      SELECT '${sessId}','${acct.id}','http://127.0.0.1:9/realms/test','sub-${acct.id}','manfund-web',decode('${digest(acct.tok).toString('hex')}','hex'),a.revocation_epoch,now()+interval '2 hours'
      FROM mf_identity.account a WHERE a.id='${acct.id}';
      INSERT INTO mf_identity.mfa_assertion(id,account_id,session_id,issuer,subject,audience,amr,verified_at,expires_at)
      VALUES ('${randomUUID()}','${acct.id}','${sessId}','http://127.0.0.1:9/realms/test','sub-${acct.id}','manfund-web',ARRAY['totp'],now()-interval '5 seconds',now()+interval '30 minutes');
    `);
  }

  for (const [projId, ownerId, title] of [
    [proj1, owner.id, 'J28 Vault One'],
    [proj2, owner.id, 'J28 Vault Two'],
    [proj3NeverChecked, owner.id, 'J28 Never Checked'],
    [projOther, other.id, 'J28 Other Owner'],
  ]) {
    seedParts.push(`INSERT INTO mf_opportunities.project(id,owner_id,title,format,region,primary_language,publisher_verified,photo_id_live_match,evidence_status)
      VALUES ('${projId}','${ownerId}','${title}','film','IN','en',true,true,'APPROVED');`);
  }

  // Insert an owned vault directly with ZERO provisioning check rows to test never_checked vs unavailable
  const neverCheckedVaultId = randomUUID();
  seedParts.push(`INSERT INTO mf_vault.studio_vault(id,project_id,owner_id,status,storage_policy_ok,access_policy_ok)
    VALUES ('${neverCheckedVaultId}','${proj3NeverChecked}','${owner.id}','PROVISIONING',false,false);`);
  seedParts.push('COMMIT;');
  sql(seedParts.join('\n'));

  // ---- 0066 replay/dedup/conflict/timestamp behavior ----
  const attempt1 = randomUUID();
  const [st1, v1First] = await postgresHiring(authPool, {
    route: 'vault/create',
    method: 'POST',
    token: owner.tok,
    body: { projectId: proj1, storagePolicyOk: true, accessPolicyOk: false, attemptId: attempt1 },
  });
  assert.equal(st1, 201);
  assert.equal(v1First.status, 'PROVISIONING');
  assert.equal(v1First.attemptId, attempt1);
  assert.equal(v1First.replayed, false);

  // Immediate replay with same attemptId -> replayed: true, zero duplicate rows
  const [st1r, v1Replay] = await postgresHiring(authPool, {
    route: 'vault/create',
    method: 'POST',
    token: owner.tok,
    body: { projectId: proj1, storagePolicyOk: true, accessPolicyOk: true, attemptId: attempt1 },
  });
  assert.equal(st1r, 201);
  assert.equal(v1Replay.id, v1First.id);
  assert.equal(v1Replay.status, 'PROVISIONING');
  assert.equal(v1Replay.replayed, true);
  assert.equal(v1Replay.attemptId, attempt1);

  // Cross-project reuse of attempt1 -> 400 ATTEMPT_ID_CONFLICT
  const [stConf, confBody] = await postgresHiring(authPool, {
    route: 'vault/create',
    method: 'POST',
    token: owner.tok,
    body: { projectId: proj2, storagePolicyOk: true, accessPolicyOk: true, attemptId: attempt1 },
  });
  assert.equal(stConf, 400);
  assert.equal(confBody.error, 'ATTEMPT_ID_CONFLICT');

  // Concurrent duplicate attemptId -> exactly 1 pair of ledger rows (2 rows total for attempt2)
  const attempt2 = randomUUID();
  const [[cStA, cBodyA], [cStB, cBodyB]] = await Promise.all([
    postgresHiring(authPool, {
      route: 'vault/create',
      method: 'POST',
      token: owner.tok,
      body: { projectId: proj1, storagePolicyOk: true, accessPolicyOk: false, attemptId: attempt2 },
    }),
    postgresHiring(authPool, {
      route: 'vault/create',
      method: 'POST',
      token: owner.tok,
      body: { projectId: proj1, storagePolicyOk: true, accessPolicyOk: false, attemptId: attempt2 },
    }),
  ]);
  assert.equal(cStA, 201);
  assert.equal(cStB, 201);
  assert.equal(cBodyA.id, v1First.id);
  assert.equal(cBodyB.id, v1First.id);
  // Verify exactly 2 ledger rows (1 pair) for concurrent attempt2 via admin SQL
  const attempt2Sql = sql(`SELECT 'ATT2_CNT=' || count(*) AS out FROM mf_vault.vault_provisioning_check WHERE attempt_id='${attempt2}';`);
  assert.match(attempt2Sql, /ATT2_CNT=2/);

  // Promote proj1 to READY with attempt3, verify timestamp equality with ledger rows
  const attempt3 = randomUUID();
  const [st3, v1Ready] = await postgresHiring(authPool, {
    route: 'vault/create',
    method: 'POST',
    token: owner.tok,
    body: { projectId: proj1, storagePolicyOk: true, accessPolicyOk: true, attemptId: attempt3 },
  });
  assert.equal(st3, 201);
  assert.equal(v1Ready.status, 'READY');
  assert.equal(v1Ready.replayed, false);
  assert.equal(v1Ready.lastAttemptId, attempt3);
  assert.equal(v1Ready.lastStorageProbeAt, v1Ready.lastAccessProbeAt);

  // Replay already-READY vault with fresh attemptId and recheck=false -> read-only replay
  const attempt4ReadOnly = randomUUID();
  const [st4, v1Ro] = await postgresHiring(authPool, {
    route: 'vault/create',
    method: 'POST',
    token: owner.tok,
    body: { projectId: proj1, storagePolicyOk: false, accessPolicyOk: false, attemptId: attempt4ReadOnly, recheck: false },
  });
  assert.equal(st4, 201);
  assert.equal(v1Ro.status, 'READY');
  assert.equal(v1Ro.replayed, true);
  assert.equal(v1Ro.version, v1Ready.version);
  assert.equal(v1Ro.lastAttemptId, attempt3);

  // Deliberate recheck (recheck=true) with fresh attemptId -> writes new ledger pair & bumps version
  const attempt5Recheck = randomUUID();
  const [st5, v1Recheck] = await postgresHiring(authPool, {
    route: 'vault/create',
    method: 'POST',
    token: owner.tok,
    body: { projectId: proj1, storagePolicyOk: true, accessPolicyOk: true, attemptId: attempt5Recheck, recheck: true },
  });
  assert.equal(st5, 201);
  assert.equal(v1Recheck.status, 'READY');
  assert.equal(v1Recheck.replayed, false);
  assert.equal(v1Recheck.recheck, true);
  assert.equal(v1Recheck.lastAttemptId, attempt5Recheck);
  assert.equal(v1Recheck.version, v1Ready.version + 1);

  // Replay deliberate recheck attempt5Recheck -> replayed: true, still 2 rows for attempt5Recheck
  const [st5r, v1RecheckReplay] = await postgresHiring(authPool, {
    route: 'vault/create',
    method: 'POST',
    token: owner.tok,
    body: { projectId: proj1, storagePolicyOk: true, accessPolicyOk: true, attemptId: attempt5Recheck, recheck: true },
  });
  assert.equal(st5r, 201);
  assert.equal(v1RecheckReplay.replayed, true);
  assert.equal(v1RecheckReplay.version, v1Recheck.version);
  assert.match(sql(`SELECT 'ATT5_CNT=' || count(*) AS out FROM mf_vault.vault_provisioning_check WHERE attempt_id='${attempt5Recheck}';`), /ATT5_CNT=2/);

  // Create proj2 READY vault (owner) and projOther READY vault (other), grant projOther to grantee and owner
  const [stP2, v2Ready] = await postgresHiring(authPool, {
    route: 'vault/create',
    method: 'POST',
    token: owner.tok,
    body: { projectId: proj2, storagePolicyOk: true, accessPolicyOk: true, attemptId: randomUUID() },
  });
  assert.equal(stP2, 201);
  assert.equal(v2Ready.status, 'READY');

  const [stOther, vOther] = await postgresHiring(authPool, {
    route: 'vault/create',
    method: 'POST',
    token: other.tok,
    body: { projectId: projOther, storagePolicyOk: true, accessPolicyOk: true, attemptId: randomUUID() },
  });
  assert.equal(stOther, 201);

  // Grant owner READ_METADATA on other's vault, and grantee READ_METADATA on owner's proj1 vault
  const [stG1] = await postgresHiring(authPool, {
    route: 'vault/grant',
    method: 'POST',
    token: other.tok,
    body: { vaultId: vOther.id, granteeId: owner.id, scope: 'READ_METADATA', ttlMinutes: 30 },
  });
  assert.equal(stG1, 201);

  const [stG2] = await postgresHiring(authPool, {
    route: 'vault/grant',
    method: 'POST',
    token: owner.tok,
    body: { vaultId: v1Ready.id, granteeId: grantee.id, scope: 'READ_METADATA', ttlMinutes: 30 },
  });
  assert.equal(stG2, 201);

  // ---- Batched query count & ordering parity with get_vault_provisioning_checks ----
  const trackedPool = wrapPoolWithQueryTracker(authPool);
  const [listSt, listBody] = await postgresHiring(trackedPool, {
    route: 'vault',
    method: 'GET',
    token: owner.tok,
  });
  assert.equal(listSt, 200);
  assert.equal(listBody.provisioningChecksStatus, 'available');

  const batchQueries = trackedPool.queries.filter((q) => q.sql.includes('FROM mf_vault.vault_provisioning_check'));
  const legacyQueries = trackedPool.queries.filter((q) => q.sql.includes('get_vault_provisioning_checks('));
  assert.equal(batchQueries.length, 1, 'Expected exactly 1 batched provisioning check query for 3 owned vaults');
  assert.equal(legacyQueries.length, 0, 'Legacy N+1 get_vault_provisioning_checks loop must not run');
  assert.deepEqual(
    [...batchQueries[0].params[0]].sort(),
    [v1Ready.id, v2Ready.id, neverCheckedVaultId].sort(),
    'Granted non-owner vault must be excluded from batch IDs',
  );

  const byId = new Map(listBody.vaults.map((v) => [v.id, v]));
  assert.equal(byId.get(v1Ready.id).provisioningChecksStatus, 'available');
  assert.equal(byId.get(v2Ready.id).provisioningChecksStatus, 'available');
  assert.equal(byId.get(neverCheckedVaultId).provisioningChecksStatus, 'never_checked');
  assert.deepEqual(byId.get(neverCheckedVaultId).provisioningChecks, []);
  assert.equal('provisioningChecks' in byId.get(vOther.id), false, 'Granted vault must not disclose owner checks');

  // Verify exact parity with 0066 mf_vault.get_vault_provisioning_checks for v1Ready
  const directRes = await authPool.query(
    'SELECT mf_vault.get_vault_provisioning_checks($1, $2::uuid) AS checks',
    [digest(owner.tok), v1Ready.id],
  );
  assert.deepEqual(byId.get(v1Ready.id).provisioningChecks, directRes.rows[0].checks);

  // Verify non-owner grantee cannot read owner's checks via API or direct SQL under FORCE RLS
  const [gSt, gBody] = await postgresHiring(authPool, {
    route: 'vault',
    method: 'GET',
    token: grantee.tok,
  });
  assert.equal(gSt, 200);
  assert.equal(gBody.provisioningChecksStatus, 'none');
  assert.equal(gBody.vaults.length, 1);
  assert.equal(gBody.vaults[0].isOwner, false);
  assert.equal('provisioningChecks' in gBody.vaults[0], false);

  const rlsClient = await authPool.connect();
  try {
    await rlsClient.query('BEGIN');
    await rlsClient.query("SELECT set_config('manfund.account_id', $1, true)", [grantee.id]);
    const rlsAttempt = await rlsClient.query(
      'SELECT * FROM mf_vault.vault_provisioning_check WHERE vault_id = ANY($1::uuid[])',
      [[v1Ready.id, v2Ready.id, vOther.id]],
    );
    assert.equal(rlsAttempt.rows.length, 0, 'FORCE RLS must hide owner provisioning checks from non-owner grantee');
    await rlsClient.query('ROLLBACK');
  } finally {
    rlsClient.release();
  }

  // ---- Real PG19 query failure (statement error / permission revoked) -> unavailable, NOT never_checked ----
  sql('REVOKE SELECT ON mf_vault.vault_provisioning_check FROM mf_auth;');
  try {
    const [errSt, errBody] = await postgresHiring(authPool, {
      route: 'vault',
      method: 'GET',
      token: owner.tok,
    });
    assert.equal(errSt, 200);
    assert.equal(errBody.provisioningChecksStatus, 'unavailable');
    assert.equal(errBody.provisioningChecksError, 'PROVISIONING_CHECKS_UNAVAILABLE');
    const errById = new Map(errBody.vaults.map((v) => [v.id, v]));
    assert.equal(errById.get(v1Ready.id).provisioningChecks, null);
    assert.equal(errById.get(v1Ready.id).provisioningChecksStatus, 'unavailable');
    assert.equal(errById.get(neverCheckedVaultId).provisioningChecks, null);
    assert.equal(errById.get(neverCheckedVaultId).provisioningChecksStatus, 'unavailable');
    assert.equal('provisioningChecks' in errById.get(vOther.id), false);
  } finally {
    sql('GRANT SELECT ON mf_vault.vault_provisioning_check TO mf_auth;');
  }

  // Verify recovery immediately restores available vs never_checked after privilege restored
  const [recSt, recBody] = await postgresHiring(authPool, {
    route: 'vault',
    method: 'GET',
    token: owner.tok,
  });
  assert.equal(recSt, 200);
  assert.equal(recBody.provisioningChecksStatus, 'available');
  const recById = new Map(recBody.vaults.map((v) => [v.id, v]));
  assert.equal(recById.get(v1Ready.id).provisioningChecksStatus, 'available');
  assert.equal(recById.get(neverCheckedVaultId).provisioningChecksStatus, 'never_checked');
  assert.deepEqual(recById.get(neverCheckedVaultId).provisioningChecks, []);

  // ---- Real PG19 statement_timeout (57014) inside SAVEPOINT mf_vault_checks_batch ----
  // Inject a delay CTE ahead of the real batched query under a 50ms statement_timeout so PG19 raises genuine 57014.
  let observedTimeoutCode = null;
  const timeoutPool = {
    connect: async () => {
      const client = await authPool.connect();
      const origQuery = client.query.bind(client);
      const proxyClient = Object.create(client);
      proxyClient.query = async (q, params) => {
        const s = String(q);
        if (s.includes('FROM mf_vault.vault_provisioning_check')) {
          await origQuery("SET LOCAL statement_timeout = '50ms'");
          try {
            return await origQuery(
              s.replace('WHERE ranked.rn <= 20', 'WHERE ranked.rn <= 20 AND pg_catalog.pg_sleep(0.25) IS NOT NULL'),
              params,
            );
          } catch (err) {
            observedTimeoutCode = err?.code ?? null;
            throw err;
          }
        }
        return origQuery(q, params);
      };
      proxyClient.release = (err) => client.release(err);
      return proxyClient;
    },
  };
  const [toSt, toBody] = await postgresHiring(timeoutPool, {
    route: 'vault',
    method: 'GET',
    token: owner.tok,
  });
  assert.equal(observedTimeoutCode, '57014', 'Expected genuine PG19 statement_timeout (57014)');
  assert.equal(toSt, 200);
  assert.equal(toBody.provisioningChecksStatus, 'unavailable');
  assert.equal(toBody.provisioningChecksError, 'PROVISIONING_CHECKS_UNAVAILABLE');
  const toById = new Map(toBody.vaults.map((v) => [v.id, v]));
  assert.equal(toById.get(v1Ready.id).provisioningChecks, null);
  assert.equal(toById.get(v1Ready.id).provisioningChecksStatus, 'unavailable');
  assert.equal(toById.get(neverCheckedVaultId).provisioningChecksStatus, 'unavailable');
  assert.equal('provisioningChecks' in toById.get(vOther.id), false);

  // ---- >20 rows per-vault partitioning & exact parity with get_vault_provisioning_checks ----
  for (let i = 0; i < 8; i++) {
    const [stExtra] = await postgresHiring(authPool, {
      route: 'vault/create',
      method: 'POST',
      token: owner.tok,
      body: { projectId: proj1, storagePolicyOk: true, accessPolicyOk: true, attemptId: randomUUID(), recheck: true },
    });
    assert.equal(stExtra, 201);
  }
  // 0071 fail-closed deliberate recheck policy on an already-READY Vault:
  // 1. Seed a confidential Vault document, active preview token, protected_encrypted blob,
  //    and receipt_encrypted blob while READY; then verify failing deliberate recheck
  //    transitions READY -> SUSPENDED, records FAIL ledger rows, last_failure_reason, synced
  //    probe timestamps, last_attempt_id, revokes active grants AND preview tokens, and
  //    halts confidential document/blob access (while preserving receipt_encrypted for owner).
  const docFolderRes = await authPool.query(
    `SELECT mf_engagements.create_folder($1, $2::uuid, 'Confidential Scripts', 'DEPARTMENT_ONLY', 'Camera', false, NULL) AS folder`,
    [digest(owner.tok), v1Ready.id],
  );
  const docFolderId = docFolderRes.rows[0].folder.id;
  const docRes = await authPool.query(
    `SELECT mf_engagements.create_document_with_version($1, $2::uuid, 'Shooting Script', 'SCRIPT', 'rev-1', $3, $4::jsonb) AS created`,
    [digest(owner.tok), docFolderId, 'a'.repeat(64), JSON.stringify(['Scene 1 interior'])],
  );
  const docVersionId = docRes.rows[0].created.version.id;
  const preSuspTok = `pre-susp-preview-${randomUUID()}`;
  const preSuspTokHash = digest(preSuspTok);
  const issuePre = await authPool.query(
    'SELECT mf_engagements.issue_preview_token($1, $2::uuid, $3, 300, false) AS res',
    [digest(owner.tok), docVersionId, preSuspTokHash],
  );
  assert.equal(issuePre.rows[0].res.denied, undefined, 'Owner should receive preview token while READY');
  const protectedBlobId = randomUUID();
  const receiptBlobId = randomUUID();
  sql(`
    INSERT INTO mf_engagements.vault_encrypted_blob(
      id, project_id, bucket_kind, filename_safe, content_type, byte_length,
      original_sha256, ciphertext_sha256, encryption_key_id, iv_hex, auth_tag_hex,
      ciphertext, exif_stripped, scan_status, nsfw_status, created_by
    ) VALUES
      ('${protectedBlobId}', '${proj1}', 'protected_encrypted', 'script.pdf', 'application/pdf', 16,
       '${'b'.repeat(64)}', '${'c'.repeat(64)}', 'local-k1', '${'0'.repeat(24)}', '${'1'.repeat(32)}',
       decode('00112233', 'hex'), true, 'CLEAN', 'CLEAR', '${owner.id}'),
      ('${receiptBlobId}', '${proj1}', 'receipt_encrypted', 'receipt.pdf', 'application/pdf', 16,
       '${'d'.repeat(64)}', '${'e'.repeat(64)}', 'local-k1', '${'2'.repeat(24)}', '${'3'.repeat(32)}',
       decode('44556677', 'hex'), true, 'CLEAN', 'CLEAR', '${owner.id}');
  `);

  const [stPreSuspend] = await postgresHiring(authPool, {
    route: 'vault/grant',
    method: 'POST',
    token: owner.tok,
    body: { vaultId: v1Ready.id, granteeId: grantee.id, scope: 'REVIEW_ASSETS', ttlMinutes: 30 },
  });
  assert.equal(stPreSuspend, 201);
  assert.match(
    sql(`SELECT 'ACTIVE_GRANTS_PRE=' || count(*) AS out FROM mf_vault.vault_grant WHERE vault_id='${v1Ready.id}' AND revoked_at IS NULL;`),
    /ACTIVE_GRANTS_PRE=2/,
  );

  const failRecheckAttemptId = randomUUID();
  const [stFailRecheck, failRecheckBody] = await postgresHiring(authPool, {
    route: 'vault/create',
    method: 'POST',
    token: owner.tok,
    body: { projectId: proj1, storagePolicyOk: false, accessPolicyOk: true, attemptId: failRecheckAttemptId, recheck: true },
  });
  assert.equal(stFailRecheck, 201);
  assert.equal(failRecheckBody.status, 'SUSPENDED');
  assert.equal(failRecheckBody.storagePolicyOk, false);
  assert.equal(failRecheckBody.accessPolicyOk, true);
  assert.equal(failRecheckBody.lastFailureReason, 'STORAGE_PROBE_FAILED');
  assert.equal(failRecheckBody.lastAttemptId, failRecheckAttemptId);
  assert.equal(failRecheckBody.lastStorageProbeAt, failRecheckBody.lastAccessProbeAt);
  assert.equal(failRecheckBody.replayed, false);
  assert.equal(failRecheckBody.recheck, true);
  assert.match(
    sql(`SELECT 'FAIL_RECHECK_CNT=' || count(*) || ',FAIL_ROWS=' || count(*) FILTER (WHERE status='FAIL') AS out FROM mf_vault.vault_provisioning_check WHERE attempt_id='${failRecheckAttemptId}';`),
    /FAIL_RECHECK_CNT=2,FAIL_ROWS=1/,
  );
  // Active grants AND active preview tokens must be immediately revoked upon READY -> SUSPENDED
  assert.match(
    sql(`SELECT 'ACTIVE_GRANTS_POST=' || count(*) AS out FROM mf_vault.vault_grant WHERE vault_id='${v1Ready.id}' AND revoked_at IS NULL;`),
    /ACTIVE_GRANTS_POST=0/,
  );
  assert.match(
    sql(`SELECT 'ACTIVE_PREVIEWS_POST=' || count(*) AS out FROM mf_engagements.preview_token WHERE project_id='${proj1}' AND revoked_at IS NULL;`),
    /ACTIVE_PREVIEWS_POST=0/,
  );
  // Confidential document/preview/blob reads must halt while SUSPENDED (owner included)
  const issueWhileSusp = await authPool.query(
    'SELECT mf_engagements.issue_preview_token($1, $2::uuid, $3, 300, false) AS res',
    [digest(owner.tok), docVersionId, digest(`new-susp-${randomUUID()}`)],
  );
  assert.equal(issueWhileSusp.rows[0].res.denied, true);
  assert.equal(issueWhileSusp.rows[0].res.reason, 'VAULT_NOT_READY');
  const pageWhileSusp = await authPool.query(
    'SELECT mf_engagements.verify_preview_page($1, $2, 1, false) AS res',
    [digest(owner.tok), preSuspTokHash],
  );
  assert.equal(pageWhileSusp.rows[0].res.denied, true);
  await assert.rejects(
    () => authPool.query('SELECT mf_engagements.get_vault_encrypted_blob($1, $2::uuid)', [digest(owner.tok), protectedBlobId]),
    /PREVIEW_DENIED:VAULT_NOT_READY/,
  );
  // Expense receipt_encrypted remains readable by owner for prodops continuity
  const receiptWhileSusp = await authPool.query(
    'SELECT mf_engagements.get_vault_encrypted_blob($1, $2::uuid) AS blob',
    [digest(owner.tok), receiptBlobId],
  );
  assert.equal(receiptWhileSusp.rows[0].blob.bucketKind, 'receipt_encrypted');
  // New grants must be refused while SUSPENDED
  const [stGrantWhileSusp] = await postgresHiring(authPool, {
    route: 'vault/grant',
    method: 'POST',
    token: owner.tok,
    body: { vaultId: v1Ready.id, granteeId: grantee.id, scope: 'READ_METADATA', ttlMinutes: 30 },
  });
  assert.equal(stGrantWhileSusp, 403);

  // 2. Non-recheck replay (recheck=false) against SUSPENDED must remain SUSPENDED (read-only)
  const [stSuspRo, suspRoBody] = await postgresHiring(authPool, {
    route: 'vault/create',
    method: 'POST',
    token: owner.tok,
    body: { projectId: proj1, storagePolicyOk: true, accessPolicyOk: true, attemptId: randomUUID(), recheck: false },
  });
  assert.equal(stSuspRo, 201);
  assert.equal(suspRoBody.status, 'SUSPENDED');
  assert.equal(suspRoBody.replayed, true);
  assert.equal(suspRoBody.version, failRecheckBody.version);

  // 3. Another failing deliberate recheck keeps Vault SUSPENDED and updates probe timestamp & attemptId
  const failRecheckAttemptId2 = randomUUID();
  const [stFailRecheck2, failRecheckBody2] = await postgresHiring(authPool, {
    route: 'vault/create',
    method: 'POST',
    token: owner.tok,
    body: { projectId: proj1, storagePolicyOk: false, accessPolicyOk: false, attemptId: failRecheckAttemptId2, recheck: true },
  });
  assert.equal(stFailRecheck2, 201);
  assert.equal(failRecheckBody2.status, 'SUSPENDED');
  assert.equal(failRecheckBody2.lastFailureReason, 'STORAGE_AND_ACCESS_PROBES_FAILED');
  assert.equal(failRecheckBody2.lastAttemptId, failRecheckAttemptId2);
  assert.equal(failRecheckBody2.version, failRecheckBody.version + 1);

  // 4. Non-owner cannot restore SUSPENDED Vault via deliberate recheck
  const [stNonOwnerRestore] = await postgresHiring(authPool, {
    route: 'vault/create',
    method: 'POST',
    token: other.tok,
    body: { projectId: proj1, storagePolicyOk: true, accessPolicyOk: true, attemptId: randomUUID(), recheck: true },
  });
  assert.equal(stNonOwnerRestore, 403);

  // 5. Authorized owner passing deliberate recheck restores SUSPENDED -> READY,
  //    clears last_failure_reason, records 2 PASS rows, and keeps old grants revoked
  const restoreAttemptId = randomUUID();
  const [stRestore, restoreBody] = await postgresHiring(authPool, {
    route: 'vault/create',
    method: 'POST',
    token: owner.tok,
    body: { projectId: proj1, storagePolicyOk: true, accessPolicyOk: true, attemptId: restoreAttemptId, recheck: true },
  });
  assert.equal(stRestore, 201);
  assert.equal(restoreBody.status, 'READY');
  assert.equal(restoreBody.storagePolicyOk, true);
  assert.equal(restoreBody.accessPolicyOk, true);
  assert.equal(restoreBody.lastFailureReason, null);
  assert.equal(restoreBody.lastAttemptId, restoreAttemptId);
  assert.equal(restoreBody.lastStorageProbeAt, restoreBody.lastAccessProbeAt);
  assert.equal(restoreBody.replayed, false);
  assert.equal(restoreBody.version, failRecheckBody2.version + 1);
  assert.match(
    sql(`SELECT 'RESTORE_PASS_CNT=' || count(*) || ',PASS_ROWS=' || count(*) FILTER (WHERE status='PASS') AS out FROM mf_vault.vault_provisioning_check WHERE attempt_id='${restoreAttemptId}';`),
    /RESTORE_PASS_CNT=2,PASS_ROWS=2/,
  );
  // Previously revoked grants AND preview tokens must stay revoked after restore
  assert.match(
    sql(`SELECT 'ACTIVE_GRANTS_RESTORED=' || count(*) AS out FROM mf_vault.vault_grant WHERE vault_id='${v1Ready.id}' AND revoked_at IS NULL;`),
    /ACTIVE_GRANTS_RESTORED=0/,
  );
  const oldTokAfterRestore = await authPool.query(
    'SELECT mf_engagements.verify_preview_page($1, $2, 1, false) AS res',
    [digest(owner.tok), preSuspTokHash],
  );
  assert.equal(oldTokAfterRestore.rows[0].res.denied, true);
  assert.equal(oldTokAfterRestore.rows[0].res.reason, 'TOKEN_INVALID_OR_REVOKED');
  // Issuing a brand-new preview token succeeds again once READY
  const rlsPreTokHash = digest(`pre-rls-drop-${randomUUID()}`);
  const issueAfterRestore = await authPool.query(
    'SELECT mf_engagements.issue_preview_token($1, $2::uuid, $3, 300, false) AS res',
    [digest(owner.tok), docVersionId, rlsPreTokHash],
  );
  assert.equal(issueAfterRestore.rows[0].res.denied, undefined);

  // 5b. Real pg_catalog FORCE RLS drop on vault_document during deliberate recheck:
  //     READY -> SUSPENDED with RLS_POLICY_CHECK_FAILED & revokes active preview token,
  //     then restoring FORCE RLS + passing deliberate recheck restores SUSPENDED -> READY.
  sql('ALTER TABLE mf_engagements.vault_document NO FORCE ROW LEVEL SECURITY;');
  let rlsFailBody;
  try {
    const rlsFailAttemptId = randomUUID();
    const [stRlsFail, bodyRlsFail] = await postgresHiring(authPool, {
      route: 'vault/create',
      method: 'POST',
      token: owner.tok,
      body: { projectId: proj1, storagePolicyOk: true, accessPolicyOk: true, attemptId: rlsFailAttemptId, recheck: true },
    });
    rlsFailBody = bodyRlsFail;
    assert.equal(stRlsFail, 201);
    assert.equal(rlsFailBody.status, 'SUSPENDED');
    assert.equal(rlsFailBody.storagePolicyOk, true);
    assert.equal(rlsFailBody.accessPolicyOk, false);
    assert.equal(rlsFailBody.lastFailureReason, 'RLS_POLICY_CHECK_FAILED');
    assert.equal(rlsFailBody.lastAttemptId, rlsFailAttemptId);
    // Attempting to restore while FORCE RLS is still off must keep Vault SUSPENDED
    const [stRlsStillOff, bodyRlsStillOff] = await postgresHiring(authPool, {
      route: 'vault/create',
      method: 'POST',
      token: owner.tok,
      body: { projectId: proj1, storagePolicyOk: true, accessPolicyOk: true, attemptId: randomUUID(), recheck: true },
    });
    assert.equal(stRlsStillOff, 201);
    assert.equal(bodyRlsStillOff.status, 'SUSPENDED');
    assert.equal(bodyRlsStillOff.lastFailureReason, 'RLS_POLICY_CHECK_FAILED');
    // Preview token issued before RLS drop is now revoked
    const rlsTokRevoked = await authPool.query(
      'SELECT mf_engagements.verify_preview_page($1, $2, 1, false) AS res',
      [digest(owner.tok), rlsPreTokHash],
    );
    assert.equal(rlsTokRevoked.rows[0].res.denied, true);
    assert.equal(rlsTokRevoked.rows[0].res.reason, 'TOKEN_INVALID_OR_REVOKED');
  } finally {
    sql('ALTER TABLE mf_engagements.vault_document FORCE ROW LEVEL SECURITY;');
  }
  const [stRlsRestore, rlsRestoreBody] = await postgresHiring(authPool, {
    route: 'vault/create',
    method: 'POST',
    token: owner.tok,
    body: { projectId: proj1, storagePolicyOk: true, accessPolicyOk: true, attemptId: randomUUID(), recheck: true },
  });
  assert.equal(stRlsRestore, 201);
  assert.equal(rlsRestoreBody.status, 'READY');
  assert.equal(rlsRestoreBody.accessPolicyOk, true);
  assert.equal(rlsRestoreBody.lastFailureReason, null);

  // 6. Verify 0023 CHECK constraint itself remains intact directly on studio_vault
  assert.throws(
    () => sql(`UPDATE mf_vault.studio_vault SET storage_policy_ok = false WHERE id = '${v1Ready.id}' AND status = 'READY';`),
    /check constraint|23514|studio_vault/i,
    '0023 studio_vault CHECK constraint must still reject READY with false policy flag',
  );

  const trackedOver20 = wrapPoolWithQueryTracker(authPool);
  const [over20St, over20Body] = await postgresHiring(trackedOver20, {
    route: 'vault',
    method: 'GET',
    token: owner.tok,
  });
  assert.equal(over20St, 200);
  assert.equal(
    trackedOver20.queries.filter((q) => q.sql.includes('FROM mf_vault.vault_provisioning_check')).length,
    1,
    'Still exactly 1 batched query with >20 rows across owned vaults',
  );
  const over20ById = new Map(over20Body.vaults.map((v) => [v.id, v]));
  assert.equal(over20ById.get(v1Ready.id).provisioningChecks.length, 20, 'Per-vault limit must cap v1Ready at 20 rows');
  assert.equal(over20ById.get(v2Ready.id).provisioningChecks.length, 2, 'v2Ready rows must not be crowded out by v1Ready');
  assert.deepEqual(over20ById.get(neverCheckedVaultId).provisioningChecks, []);
  assert.equal(over20ById.get(neverCheckedVaultId).provisioningChecksStatus, 'never_checked');

  const directV1 = await authPool.query(
    'SELECT mf_vault.get_vault_provisioning_checks($1, $2::uuid) AS checks',
    [digest(owner.tok), v1Ready.id],
  );
  assert.deepEqual(over20ById.get(v1Ready.id).provisioningChecks, directV1.rows[0].checks);
  const directV2 = await authPool.query(
    'SELECT mf_vault.get_vault_provisioning_checks($1, $2::uuid) AS checks',
    [digest(owner.tok), v2Ready.id],
  );
  assert.deepEqual(over20ById.get(v2Ready.id).provisioningChecks, directV2.rows[0].checks);
});
