import { createHash } from 'node:crypto';
import { containsEicarSignature } from '../uploads/media-processor.mjs';
import { hasClamdEnvConfig, scanBufferWithClamd, scanWithConfiguredClamd } from '../uploads/clamd-client.mjs';
import { isReleaseServiceMode } from '../platform/service-discovery.mjs';
import { extractDocumentText } from '../uploads/doc-extractor.mjs';
import { verifyPasskeyAssertion } from '../identity/webauthn.mjs';
import {
  buildWatermarkedPdf,
  decryptVaultBlob,
  encryptVaultBlob,
  renderWatermarkedImageBuffer,
  resolveVaultBlobKey,
} from '../engagements/media-watermark.mjs';
import { detectAllowedVaultMagic } from '../engagements/vault-complete-routes.mjs';
import {
  assertConsentNoBiometric,
  buildEpkExport,
  classifyExpenseAnomaly,
  validateDocApprovalDecision,
  validateDocChangeApprovalInput,
} from './prodops.mjs';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const digest = value => createHash('sha256').update(value).digest();

function mapPgError(err) {
  const msg = String(err?.message || '');
  const code = err?.code || '';
  if (msg.includes('UNAUTHORIZED')) return [401, { error: 'UNAUTHORIZED' }];
  if (msg.includes('SELF_APPROVAL_DENIED') || msg.includes('DISTINCT_SECOND_APPROVER') || msg.includes('FORBIDDEN') || code === '42501') {
    return [403, { error: msg.split('\n')[0].trim() }];
  }
  if (msg.includes('NOT_FOUND')) return [404, { error: 'NOT_FOUND' }];
  if (code === '23505') return [409, { error: 'CONFLICT' }];
  if (code === '23P01' || msg.includes('APPROVAL_STATE_CONFLICT')) {
    return [409, { error: msg.split('\n')[0].trim() }];
  }
  if (code === '22023' || msg.includes('INVALID_') || msg.includes('BIOMETRICS_') || msg.includes('CONSENT_')) {
    return [400, { error: msg.split('\n')[0].trim() }];
  }
  return [500, { error: 'PRODOPS_ERROR' }];
}

async function isProjectParticipant(client, projectId, actorId) {
  const { rows } = await client.query(
    'SELECT mf_prodops.is_project_participant($1::uuid, $2::uuid) AS allowed',
    [projectId, actorId],
  );
  return Boolean(rows[0]?.allowed);
}

export async function postgresProdops(pool, { route, method, body = {}, token, params = new URLSearchParams() }) {
  if (!pool) return [503, { error: 'PRODOPS_UNAVAILABLE' }];
  let client;
  let discard = false;
  try {
    client = await pool.connect();
    await client.query('BEGIN');
    await client.query('SET LOCAL search_path = pg_catalog, mf_prodops, mf_orgs, mf_engagements, mf_opportunities, mf_identity');
    await client.query("SET LOCAL statement_timeout = '3s'");

    if (!token || !/^[A-Za-z0-9_-]+$/.test(token)) { await client.query('ROLLBACK'); return [401, { error: 'UNAUTHORIZED' }]; }
    const bearerHash = digest(token);
    await client.query("SELECT set_config('manfund.bearer_hash', $1, true)", [bearerHash.toString('hex')]);
    const actorId = (await client.query('SELECT mf_engagements.require_active_actor($1) AS account_id', [bearerHash])).rows[0].account_id;
    await client.query("SELECT set_config('manfund.account_id', $1, true)", [actorId]);

    if (route === 'baseline' && method === 'GET') {
      const projectId = String(params.get('projectId') ?? '');
      if (!UUID_RE.test(projectId)) { await client.query('ROLLBACK'); return [400, { error: 'INVALID_ID' }]; }
      if (!(await isProjectParticipant(client, projectId, actorId))) {
        await client.query('ROLLBACK');
        return [403, { error: 'FORBIDDEN' }];
      }
      const { rows } = await client.query(
        'SELECT * FROM mf_prodops.production_baseline WHERE project_id=$1 ORDER BY created_at DESC, version DESC LIMIT 100',
        [projectId],
      );
      await client.query('COMMIT');
      return [200, { baselines: rows }];
    }

    if (route === 'baseline' && method === 'POST') {
      const projectId = String(body.projectId ?? '');
      if (!UUID_RE.test(projectId)) { await client.query('ROLLBACK'); return [400, { error: 'INVALID_ID' }]; }
      const phase = String(body.phase ?? 'PRODUCTION_LOCKED').toUpperCase();
      const { rows } = await client.query(
        `INSERT INTO mf_prodops.production_baseline(project_id, owner_id, phase, baseline_label, locked_at, snapshot)
         VALUES ($1,$2,$3,$4,CASE WHEN $3='PRODUCTION_LOCKED' THEN clock_timestamp() ELSE NULL END,$5::jsonb) RETURNING *`,
        [projectId, actorId, phase, String(body.label ?? 'Lock v1').trim(), JSON.stringify(body.snapshot ?? {})],
      );
      await client.query('INSERT INTO mf_prodops.activity_event(project_id, actor_id, event_type, summary) VALUES ($1,$2,$3,$4)',
        [projectId, actorId, 'BASELINE_SAVED', `Baseline ${rows[0].baseline_label} (${phase})`]);
      await client.query('COMMIT');
      return [201, rows[0]];
    }

    if (route === 'autosave' && method === 'GET') {
      const key = String(params.get('resourceKey') ?? '').trim();
      if (key.length < 2) { await client.query('ROLLBACK'); return [400, { error: 'INVALID_KEY' }]; }
      const { rows } = await client.query(
        'SELECT resource_key, content, version, updated_at FROM mf_prodops.draft_autosave WHERE account_id=$1 AND resource_key=$2',
        [actorId, key],
      );
      await client.query('COMMIT');
      return [200, { draft: rows[0] ?? null }];
    }

    if (route === 'autosave' && method === 'POST') {
      const key = String(body.resourceKey ?? '').trim();
      if (key.length < 2) { await client.query('ROLLBACK'); return [400, { error: 'INVALID_KEY' }]; }
      const contentJson = JSON.stringify(body.content ?? {});
      const forceOverwrite = body.forceOverwrite === true;
      const createOnly = body.createOnly === true;
      const hasExpectedVersion = body.expectedVersion !== undefined && body.expectedVersion !== null;

      const conflictPayload = async (errorCode) => {
        const latest = (await client.query(
          'SELECT version, content, updated_at FROM mf_prodops.draft_autosave WHERE account_id=$1 AND resource_key=$2',
          [actorId, key],
        )).rows[0];
        await client.query('ROLLBACK');
        return [409, {
          error: errorCode,
          currentVersion: latest?.version ?? null,
          currentContent: latest?.content ?? null,
          updatedAt: latest?.updated_at ?? null,
        }];
      };

      if (forceOverwrite) {
        const { rows } = await client.query(
          `INSERT INTO mf_prodops.draft_autosave(account_id, resource_key, content, version) VALUES ($1,$2,$3::jsonb,1)
           ON CONFLICT (account_id, resource_key) DO UPDATE SET content=EXCLUDED.content, version=draft_autosave.version+1, updated_at=clock_timestamp()
           RETURNING *`,
          [actorId, key, contentJson],
        );
        await client.query('COMMIT');
        return [200, rows[0]];
      }

      if (hasExpectedVersion && !createOnly) {
        const expectedVersion = Number(body.expectedVersion);
        if (!Number.isInteger(expectedVersion) || expectedVersion < 1) {
          await client.query('ROLLBACK');
          return [400, { error: 'INVALID_EXPECTED_VERSION' }];
        }
        const { rows } = await client.query(
          `UPDATE mf_prodops.draft_autosave
              SET content=$3::jsonb, version=version+1, updated_at=clock_timestamp()
            WHERE account_id=$1 AND resource_key=$2 AND version=$4
           RETURNING *`,
          [actorId, key, contentJson, expectedVersion],
        );
        if (!rows[0]) {
          return await conflictPayload('DRAFT_VERSION_CONFLICT');
        }
        await client.query('COMMIT');
        return [200, rows[0]];
      }

      // First-create or version omitted: atomic insert-only so concurrent first-creates
      // and blind overwrites NEVER silently clobber an existing draft.
      const { rows } = await client.query(
        `INSERT INTO mf_prodops.draft_autosave(account_id, resource_key, content, version)
         VALUES ($1,$2,$3::jsonb,1)
         ON CONFLICT (account_id, resource_key) DO NOTHING
         RETURNING *`,
        [actorId, key, contentJson],
      );
      if (!rows[0]) {
        return await conflictPayload(createOnly ? 'DRAFT_VERSION_CONFLICT' : 'DRAFT_VERSION_REQUIRED');
      }
      await client.query('COMMIT');
      return [200, rows[0]];
    }

    if (route === 'budgets' && method === 'GET') {
      const projectId = String(params.get('projectId') ?? '');
      if (!UUID_RE.test(projectId)) { await client.query('ROLLBACK'); return [400, { error: 'INVALID_ID' }]; }
      if (!(await isProjectParticipant(client, projectId, actorId))) {
        await client.query('ROLLBACK');
        return [403, { error: 'FORBIDDEN' }];
      }
      const { rows } = await client.query(
        'SELECT * FROM mf_prodops.budget_line WHERE project_id=$1 ORDER BY department ASC, category ASC, created_at DESC LIMIT 200',
        [projectId],
      );
      await client.query('COMMIT');
      return [200, { budgetLines: rows }];
    }

    if (route === 'budgets' && method === 'POST') {
      const projectId = String(body.projectId ?? '');
      if (!UUID_RE.test(projectId)) { await client.query('ROLLBACK'); return [400, { error: 'INVALID_ID' }]; }
      const { rows } = await client.query(
        `INSERT INTO mf_prodops.budget_line(project_id, owner_id, department, category, planned_amount, currency)
         VALUES ($1,$2,$3,$4,$5,$6) RETURNING *`,
        [projectId, actorId, String(body.department ?? 'GENERAL'), String(body.category ?? 'MISC'), Number(body.plannedAmount ?? 0), String(body.currency ?? 'INR')],
      );
      await client.query('COMMIT');
      return [201, rows[0]];
    }

    if (route === 'expenses' && method === 'GET') {
      const projectId = String(params.get('projectId') ?? '');
      if (!UUID_RE.test(projectId)) { await client.query('ROLLBACK'); return [400, { error: 'INVALID_ID' }]; }
      if (!(await isProjectParticipant(client, projectId, actorId))) {
        await client.query('ROLLBACK');
        return [403, { error: 'FORBIDDEN' }];
      }
      const { rows } = await client.query(
        'SELECT * FROM mf_prodops.expense_claim WHERE project_id=$1 ORDER BY created_at DESC LIMIT 200',
        [projectId],
      );
      await client.query('COMMIT');
      return [200, { claims: rows.map(r => ({ ...r, payment_execution_enabled: false, paymentExecuted: false })) }];
    }

    if (route === 'expenses' && method === 'POST') {
      const projectId = String(body.projectId ?? '');
      if (!UUID_RE.test(projectId)) { await client.query('ROLLBACK'); return [400, { error: 'INVALID_ID' }]; }
      const description = String(body.description ?? '').trim();
      if (description.length < 5) { await client.query('ROLLBACK'); return [400, { error: 'INVALID_DESCRIPTION' }]; }
      const budgetLineId = body.budgetLineId && UUID_RE.test(String(body.budgetLineId)) ? String(body.budgetLineId) : null;
      let planned = null;
      if (budgetLineId) {
        const bl = (await client.query('SELECT planned_amount, project_id FROM mf_prodops.budget_line WHERE id=$1', [budgetLineId])).rows[0];
        if (!bl || bl.project_id !== projectId) {
          await client.query('ROLLBACK');
          return [403, { error: 'FORBIDDEN' }];
        }
        planned = bl.planned_amount ?? null;
      }
      const anomaly = classifyExpenseAnomaly(body.amount, planned);
      const receiptHash = createHash('sha256').update(String(body.receiptRef ?? 'synthetic-receipt')).digest('hex');
      const { rows } = await client.query(
        `INSERT INTO mf_prodops.expense_claim(project_id, budget_line_id, claimant_id, description, amount, currency, receipt_sha256, anomaly_review_flag)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,
        [projectId, budgetLineId, actorId, description, Number(body.amount), String(body.currency ?? 'INR'), receiptHash, anomaly],
      );
      await client.query('COMMIT');
      return [201, { ...rows[0], payment_execution_enabled: false, paymentExecuted: false }];
    }

    if (route === 'expenses/receipt' && method === 'POST') {
      const claimId = String(body.claimId ?? '');
      if (!UUID_RE.test(claimId)) { await client.query('ROLLBACK'); return [400, { error: 'INVALID_ID' }]; }
      const contentType = String(body.contentType ?? '').split(';')[0].trim().toLowerCase();
      if (!['image/png', 'image/jpeg', 'image/webp', 'application/pdf'].includes(contentType)) {
        await client.query('ROLLBACK');
        return [400, { error: 'INVALID_RECEIPT_TYPE' }];
      }
      const dataB64 = String(body.contentBase64 ?? '').replace(/^data:[^;]+;base64,/i, '');
      const rawBytes = Buffer.from(dataB64, 'base64');
      if (!rawBytes.length || rawBytes.length > 4 * 1024 * 1024 || !detectAllowedVaultMagic(contentType, rawBytes)) {
        await client.query('ROLLBACK');
        return [400, { error: 'INVALID_RECEIPT_BYTES' }];
      }
      const claimRow = (await client.query('SELECT * FROM mf_prodops.expense_claim WHERE id=$1::uuid FOR UPDATE', [claimId])).rows[0];
      if (!claimRow) { await client.query('ROLLBACK'); return [404, { error: 'NOT_FOUND' }]; }
      const projOwnerRes = await client.query('SELECT owner_id FROM mf_opportunities.project WHERE id=$1::uuid', [claimRow.project_id]);
      const isOwner = projOwnerRes.rows[0]?.owner_id === actorId;
      if (claimRow.claimant_id !== actorId && !isOwner) {
        await client.query('ROLLBACK');
        return [403, { error: 'FORBIDDEN' }];
      }
      if (claimRow.status !== 'SUBMITTED') {
        await client.query('ROLLBACK');
        return [409, { error: 'RECEIPT_LOCKED_AFTER_APPROVAL' }];
      }
      const releaseMode = isReleaseServiceMode(process.env);
      let scanStatus = 'CLEAN';
      let scanReason = null;
      if (containsEicarSignature(rawBytes)) {
        scanStatus = 'INFECTED';
      } else if (hasClamdEnvConfig(process.env)) {
        const scanRes = await scanWithConfiguredClamd(rawBytes, { env: process.env, timeoutMs: 3000 });
        if (scanRes.verdict === 'INFECTED') scanStatus = 'INFECTED';
        else if (scanRes.verdict !== 'CLEAN') {
          scanStatus = 'PENDING_SCAN';
          scanReason = scanRes.reason || 'CLAMD_UNAVAILABLE';
        }
      } else if (process.env.MANFUND_CLAMD_HOST) {
        const scanRes = await scanBufferWithClamd(rawBytes, {
          host: process.env.MANFUND_CLAMD_HOST,
          port: Number(process.env.MANFUND_CLAMD_PORT || 3310),
          timeoutMs: 3000,
        });
        if (scanRes.verdict === 'INFECTED') scanStatus = 'INFECTED';
        else if (scanRes.verdict !== 'CLEAN') {
          scanStatus = 'PENDING_SCAN';
          scanReason = scanRes.reason || 'CLAMD_UNAVAILABLE';
        }
      } else if (releaseMode) {
        // Never store a CLEAN receipt in release profiles without a configured scanner (R03).
        scanStatus = 'PENDING_SCAN';
        scanReason = 'SCANNER_NOT_CONFIGURED';
      }
      if (scanStatus === 'PENDING_SCAN') {
        await client.query('ROLLBACK');
        return [503, { error: 'SCANNER_UNAVAILABLE', reason: scanReason || 'CLAMD_UNAVAILABLE' }];
      }
      if (scanStatus !== 'CLEAN') {
        await client.query('ROLLBACK');
        return [400, { error: 'INFECTED_RECEIPT_REJECTED', scanStatus }];
      }
      const handleRes = await client.query('SELECT mf_engagements.get_safe_viewer_handle($1::uuid) AS handle', [claimRow.claimant_id]);
      const claimantHandle = String(handleRes.rows[0]?.handle || 'crew');
      const { key, keyId } = resolveVaultBlobKey();
      const filenameSafe = `receipt-${claimId.slice(0, 8)}.${contentType === 'application/pdf' ? 'pdf' : 'png'}`;
      const enc = encryptVaultBlob(rawBytes, { key, keyId, aad: `${claimRow.project_id}:${filenameSafe}` });
      const blobRes = await client.query(
        `SELECT mf_engagements.store_vault_encrypted_blob(
           $1, $2::uuid, NULL, NULL, 'receipt_encrypted', $3, $4, $5::bigint, $6, $7, $8, $9, $10, $11, $12::bool, 'CLEAN', false, 'Neutral', 0, '[]'::jsonb
         ) AS data`,
        [
          bearerHash,
          claimRow.project_id,
          filenameSafe,
          contentType,
          enc.byteLength,
          enc.originalSha256,
          enc.ciphertextSha256,
          enc.keyId,
          enc.ivHex,
          enc.authTagHex,
          enc.ciphertext,
          contentType.startsWith('image/'),
        ],
      );
      const blobId = blobRes.rows[0].data.blobId;
      const wmSha = createHash('sha256').update(`${enc.originalSha256}:${claimantHandle}:RECEIPT`).digest('hex');
      const { rows } = await client.query(
        `UPDATE mf_prodops.expense_claim
            SET receipt_sha256=$2, receipt_blob_id=$3::uuid, receipt_content_type=$4,
                receipt_watermarked_sha256=$5, receipt_uploaded_at=clock_timestamp(),
                claimant_handle=$6, updated_at=clock_timestamp()
          WHERE id=$1::uuid RETURNING *`,
        [claimId, enc.originalSha256, blobId, contentType, wmSha, claimantHandle],
      );
      await client.query('COMMIT');
      return [200, { ...rows[0], payment_execution_enabled: false, paymentExecuted: false }];
    }

    if (route === 'expenses/receipt/view' && method === 'POST') {
      const claimId = String(body.claimId ?? '');
      if (!UUID_RE.test(claimId)) { await client.query('ROLLBACK'); return [400, { error: 'INVALID_ID' }]; }
      const claimRow = (await client.query('SELECT * FROM mf_prodops.expense_claim WHERE id=$1::uuid', [claimId])).rows[0];
      if (!claimRow || !claimRow.receipt_blob_id) {
        await client.query('ROLLBACK');
        return [404, { error: 'RECEIPT_NOT_FOUND' }];
      }
      // Admin/owner-only receipt viewing (enforced in DB get_vault_encrypted_blob too).
      const blobRes = await client.query('SELECT mf_engagements.get_vault_encrypted_blob($1, $2::uuid) AS data', [bearerHash, claimRow.receipt_blob_id]);
      const blob = blobRes.rows[0].data;
      const { key } = resolveVaultBlobKey();
      const plain = decryptVaultBlob({
        ciphertext: Buffer.from(blob.ciphertextB64, 'base64'),
        ivHex: blob.ivHex,
        authTagHex: blob.authTagHex,
        originalSha256: blob.originalSha256,
      }, { key, aad: `${blob.projectId}:${blob.filenameSafe}` });
      const ts = new Date(claimRow.receipt_uploaded_at || Date.now()).toISOString().slice(0, 16).replace('T', ' ') + 'Z';
      const claimantTag = claimRow.claimant_handle || blob.viewerHandle || 'crew';
      let dataUrl;
      let derivativeType;
      let derivativeSha256;
      if (blob.contentType.startsWith('image/')) {
        const wm = await renderWatermarkedImageBuffer({
          inputBuffer: plain,
          viewerAlias: `RECEIPT ${claimId.slice(0, 8).toUpperCase()}`,
          viewerHandle: claimantTag,
          projectLabel: 'RECEIPT - NO PAYOUT',
          timestampUtc: ts,
        });
        dataUrl = `data:image/png;base64,${wm.bytes.toString('base64')}`;
        derivativeType = 'image/png';
        derivativeSha256 = wm.derivativeSha256;
      } else {
        const extracted = extractDocumentText(plain, 'application/pdf', { maxExtractedChars: 2400 });
        const rawText = extracted?.status === 'EXTRACTED' ? extracted.text.trim() : '';
        const textPages = rawText ? rawText.match(/[\s\S]{1,700}/g).slice(0, 3) : [];
        const wmPdf = buildWatermarkedPdf({
          title: `Expense Receipt ${claimId.slice(0, 8).toUpperCase()}`,
          revisionLabel: 'NO-PAYOUT',
          pages: [
            `Claimant: ${claimantTag} | Amount: ${claimRow.currency} ${claimRow.amount} | Status: ${claimRow.status}`,
            `Original Receipt SHA-256: ${blob.originalSha256}`,
            'ADR-012: Zero payment execution enabled. Evidence record only.',
            ...textPages,
          ],
          viewerAlias: `RECEIPT ${claimId.slice(0, 8).toUpperCase()}`,
          viewerHandle: claimantTag,
          projectLabel: 'RECEIPT - NO PAYOUT',
          timestampUtc: ts,
        });
        dataUrl = `data:application/pdf;base64,${wmPdf.bytes.toString('base64')}`;
        derivativeType = 'application/pdf';
        derivativeSha256 = wmPdf.sha256;
      }
      await client.query('COMMIT');
      return [200, {
        claimId,
        claimantHandle: claimantTag,
        originalSha256: blob.originalSha256,
        derivativeSha256,
        contentType: derivativeType,
        paymentExecuted: false,
        dataUrl,
      }];
    }

    if (route === 'expenses/approve' && method === 'POST') {
      const claimId = String(body.claimId ?? '');
      const stage = Number(body.stage);
      if (!UUID_RE.test(claimId) || ![1, 2].includes(stage)) { await client.query('ROLLBACK'); return [400, { error: 'INVALID_APPROVAL' }]; }
      const { rows } = await client.query('SELECT mf_prodops.approve_expense_claim($1,$2,$3) AS data', [bearerHash, claimId, stage]);
      await client.query('COMMIT');
      return [200, { ...rows[0].data, paymentExecuted: false }];
    }

    if (route === 'attendance' && method === 'GET') {
      const projectId = String(params.get('projectId') ?? '');
      if (!UUID_RE.test(projectId)) { await client.query('ROLLBACK'); return [400, { error: 'INVALID_ID' }]; }
      if (!(await isProjectParticipant(client, projectId, actorId))) {
        await client.query('ROLLBACK');
        return [403, { error: 'FORBIDDEN' }];
      }
      const { rows } = await client.query(
        'SELECT * FROM mf_prodops.attendance_checkin WHERE project_id=$1 ORDER BY shoot_date DESC, created_at DESC LIMIT 200',
        [projectId],
      );
      await client.query('COMMIT');
      return [200, { checkins: rows.map(r => ({ ...r, biometric_collected: false, biometricCollected: false })) }];
    }

    if (route === 'attendance' && method === 'POST') {
      assertConsentNoBiometric({ consentOptIn: body.consentOptIn, biometricRequested: body.biometricRequested });
      if (body.rawFingerprint || body.fingerprintBytes || body.biometricTemplate) {
        await client.query('ROLLBACK');
        return [403, { error: 'BIOMETRICS_FORBIDDEN_ADR019' }];
      }
      const projectId = String(body.projectId ?? '');
      if (!UUID_RE.test(projectId)) { await client.query('ROLLBACK'); return [400, { error: 'INVALID_ID' }]; }
      if (!(await isProjectParticipant(client, projectId, actorId))) {
        await client.query('ROLLBACK');
        return [403, { error: 'FORBIDDEN' }];
      }
      const shiftLabel = String(body.shiftLabel ?? 'GENERAL').trim().slice(0, 40) || 'GENERAL';
      const locationNote = String(body.locationNote ?? '').trim().slice(0, 120);

      // Never trust client-supplied `webauthnVerified: true` — require real server-verified assertion!
      let webauthnVerified = false;
      let webauthnCredId = null;
      const assertion = body.webauthnAssertion && typeof body.webauthnAssertion === 'object'
        ? body.webauthnAssertion
        : null;
      if (body.webauthnVerified === true && !assertion) {
        await client.query('ROLLBACK');
        return [403, { error: 'WEBAUTHN_ASSERTION_REQUIRED' }];
      }
      if (assertion) {
        const chalRaw = String(assertion.challenge ?? '').trim();
        const credIdRaw = String(assertion.credentialId ?? body.webauthnCredentialId ?? '').trim();
        if (!chalRaw || !credIdRaw) {
          await client.query('ROLLBACK');
          return [400, { error: 'WEBAUTHN_ASSERTION_INVALID' }];
        }
        const chalHash = createHash('sha256').update(chalRaw, 'utf8').digest();
        const chalRow = (await client.query(
          `SELECT id, rp_id, origin, challenge_sha256
             FROM mf_identity.passkey_challenge
            WHERE challenge_sha256 = $1
              AND purpose = 'assert'
              AND (account_id IS NULL OR account_id = $2::uuid)
              AND consumed_at IS NULL
              AND expires_at > pg_catalog.clock_timestamp()
            FOR UPDATE`,
          [chalHash, actorId],
        )).rows[0];
        if (!chalRow) {
          await client.query('ROLLBACK');
          return [403, { error: 'WEBAUTHN_CHALLENGE_INVALID_OR_EXPIRED' }];
        }
        const credRow = (await client.query(
          `SELECT id, credential_id, public_key_spki, algorithm, sign_count
             FROM mf_identity.webauthn_credential
            WHERE account_id = $1::uuid AND credential_id = $2 AND revoked_at IS NULL
            FOR UPDATE`,
          [actorId, credIdRaw],
        )).rows[0];
        if (!credRow) {
          await client.query('ROLLBACK');
          return [403, { error: 'WEBAUTHN_CREDENTIAL_NOT_FOUND' }];
        }
        const check = verifyPasskeyAssertion({
          expectedChallengeSha256: chalRow.challenge_sha256,
          expectedOrigin: chalRow.origin,
          expectedRpId: chalRow.rp_id,
          clientDataJson: Buffer.from(String(assertion.clientDataJSON ?? ''), 'base64url'),
          authenticatorData: String(assertion.authenticatorData ?? ''),
          signatureBase64Url: String(assertion.signature ?? ''),
          publicKeySpkiPem: credRow.public_key_spki,
          algorithm: credRow.algorithm,
          previousSignCount: Number(credRow.sign_count || 0),
          requireUserVerification: false,
        });
        if (!check.ok) {
          await client.query('ROLLBACK');
          return [403, { error: `WEBAUTHN_${check.reason}` }];
        }
        await client.query(
          'UPDATE mf_identity.passkey_challenge SET consumed_at = pg_catalog.clock_timestamp() WHERE id = $1::uuid',
          [chalRow.id],
        );
        await client.query(
          'UPDATE mf_identity.webauthn_credential SET sign_count = $2, last_used_at = pg_catalog.clock_timestamp() WHERE id = $1::uuid',
          [credRow.id, check.nextSignCount],
        );
        webauthnVerified = true;
        webauthnCredId = credRow.credential_id.slice(0, 160);
      }

      let selfieOptIn = false;
      let selfieSha256 = null;
      if (body.selfieOptIn && body.selfieBase64) {
        const selfieType = String(body.selfieContentType ?? 'image/jpeg').split(';')[0].trim().toLowerCase();
        if (!['image/png', 'image/jpeg', 'image/webp'].includes(selfieType)) {
          await client.query('ROLLBACK');
          return [400, { error: 'INVALID_SELFIE_TYPE' }];
        }
        const selfieBytes = Buffer.from(String(body.selfieBase64).replace(/^data:[^;]+;base64,/i, ''), 'base64');
        if (!selfieBytes.length || selfieBytes.length > 2 * 1024 * 1024 || !detectAllowedVaultMagic(selfieType, selfieBytes)) {
          await client.query('ROLLBACK');
          return [400, { error: 'INVALID_SELFIE_BYTES' }];
        }
        // Only SHA-256 receipt is stored — zero raw selfie or biometric bytes persisted (ADR-019).
        selfieOptIn = true;
        selfieSha256 = createHash('sha256').update(selfieBytes).digest('hex');
      }
      const verificationMode = webauthnVerified
        ? 'WEBAUTHN'
        : (selfieOptIn ? 'OPT_IN_SELFIE_RECEIPT' : 'MANUAL');
      const { rows } = await client.query(
        `INSERT INTO mf_prodops.attendance_checkin(
           project_id, account_id, shoot_date, consent_opt_in, check_in_note,
           shift_label, location_note, webauthn_verified, webauthn_credential_id,
           selfie_opt_in, selfie_sha256, verification_mode
         )
         VALUES ($1,$2,$3::date,true,$4,$5,$6,$7,$8,$9,$10,$11)
         ON CONFLICT (project_id, account_id, shoot_date) DO UPDATE SET
           check_in_note=EXCLUDED.check_in_note, shift_label=EXCLUDED.shift_label,
           location_note=EXCLUDED.location_note, webauthn_verified=EXCLUDED.webauthn_verified,
           webauthn_credential_id=EXCLUDED.webauthn_credential_id, selfie_opt_in=EXCLUDED.selfie_opt_in,
           selfie_sha256=EXCLUDED.selfie_sha256, verification_mode=EXCLUDED.verification_mode
         RETURNING *`,
        [
          projectId, actorId, String(body.shootDate ?? new Date().toISOString().slice(0, 10)),
          String(body.note ?? '').trim(), shiftLabel, locationNote, webauthnVerified,
          webauthnCredId, selfieOptIn, selfieSha256, verificationMode,
        ],
      );
      await client.query('COMMIT');
      return [201, { ...rows[0], biometric_collected: false, biometricCollected: false }];
    }

    if (route === 'lookbook' && method === 'GET') {
      const projectId = String(params.get('projectId') ?? '');
      if (!UUID_RE.test(projectId)) { await client.query('ROLLBACK'); return [400, { error: 'INVALID_ID' }]; }
      if (!(await isProjectParticipant(client, projectId, actorId))) {
        await client.query('ROLLBACK');
        return [403, { error: 'FORBIDDEN' }];
      }
      const { rows } = await client.query(
        'SELECT * FROM mf_prodops.lookbook_item WHERE project_id=$1 ORDER BY created_at DESC LIMIT 200',
        [projectId],
      );
      await client.query('COMMIT');
      return [200, { items: rows }];
    }

    if (route === 'lookbook' && method === 'POST') {
      const projectId = String(body.projectId ?? '');
      if (!UUID_RE.test(projectId)) { await client.query('ROLLBACK'); return [400, { error: 'INVALID_ID' }]; }
      const { rows } = await client.query(
        'INSERT INTO mf_prodops.lookbook_item(project_id, owner_id, title, embed_url, rights_note) VALUES ($1,$2,$3,$4,$5) RETURNING *',
        [projectId, actorId, String(body.title ?? '').trim(), String(body.embedUrl ?? '').trim(), String(body.rightsNote ?? 'Reference embed only').trim()],
      );
      await client.query('COMMIT');
      return [201, rows[0]];
    }

    if (route === 'doc-approvals' && method === 'GET') {
      const projectId = String(params.get('projectId') ?? '');
      if (!UUID_RE.test(projectId)) { await client.query('ROLLBACK'); return [400, { error: 'INVALID_ID' }]; }
      if (!(await isProjectParticipant(client, projectId, actorId))) {
        await client.query('ROLLBACK');
        return [403, { error: 'FORBIDDEN' }];
      }
      const { rows } = await client.query(
        'SELECT * FROM mf_prodops.doc_change_approval WHERE project_id=$1 ORDER BY created_at DESC LIMIT 200',
        [projectId],
      );
      await client.query('COMMIT');
      return [200, { approvals: rows }];
    }

    if (route === 'doc-approvals' && method === 'POST') {
      const { projectId, documentId, changeSummary } = validateDocChangeApprovalInput(body);
      if (!(await isProjectParticipant(client, projectId, actorId))) {
        await client.query('ROLLBACK');
        return [403, { error: 'FORBIDDEN' }];
      }
      const docCheck = await client.query(
        'SELECT mf_prodops.document_belongs_to_project($1::uuid, $2::uuid) AS ok',
        [documentId, projectId],
      );
      if (!docCheck.rows[0]?.ok) {
        await client.query('ROLLBACK');
        return [403, { error: 'FORBIDDEN' }];
      }
      const { rows } = await client.query(
        `INSERT INTO mf_prodops.doc_change_approval(project_id, document_id, requested_by, change_summary)
         VALUES ($1,$2,$3,$4) RETURNING *`,
        [projectId, documentId, actorId, changeSummary],
      );
      await client.query(
        'INSERT INTO mf_prodops.activity_event(project_id, actor_id, event_type, summary) VALUES ($1,$2,$3,$4)',
        [projectId, actorId, 'DOC_CHANGE_REQUESTED', `Doc change requested: ${changeSummary.slice(0, 120)}`],
      );
      await client.query('COMMIT');
      return [201, { approval: rows[0] }];
    }

    if (route === 'doc-approvals/decide' && method === 'POST') {
      const { approvalId, decision } = validateDocApprovalDecision(body);
      const { rows } = await client.query(
        'SELECT mf_prodops.decide_doc_change_approval($1,$2::uuid,$3) AS data',
        [bearerHash, approvalId, decision],
      );
      await client.query('COMMIT');
      return [200, { approval: rows[0].data }];
    }

    if (route === 'epk' && method === 'GET') {
      const projectId = String(params.get('projectId') ?? '');
      if (!UUID_RE.test(projectId)) { await client.query('ROLLBACK'); return [400, { error: 'INVALID_ID' }]; }
      const proj = (await client.query('SELECT title FROM mf_opportunities.project WHERE id=$1 AND owner_id=$2', [projectId, actorId])).rows[0];
      if (!proj) { await client.query('ROLLBACK'); return [404, { error: 'NOT_FOUND' }]; }
      const baselines = (await client.query('SELECT * FROM mf_prodops.production_baseline WHERE project_id=$1', [projectId])).rows;
      const lookbook = (await client.query('SELECT * FROM mf_prodops.lookbook_item WHERE project_id=$1', [projectId])).rows;
      const verifiedCredits = (await client.query('SELECT * FROM mf_orgs.public_project_crew_credits WHERE project_id=$1', [projectId])).rows;
      await client.query('COMMIT');
      return [200, buildEpkExport({ projectTitle: proj.title, baselines, lookbook, verifiedCredits })];
    }

    if (route === 'graph' && method === 'GET') {
      const projectId = String(params.get('projectId') ?? '');
      if (!UUID_RE.test(projectId)) { await client.query('ROLLBACK'); return [400, { error: 'INVALID_ID' }]; }
      if (!(await isProjectParticipant(client, projectId, actorId))) {
        await client.query('ROLLBACK');
        return [403, { error: 'FORBIDDEN' }];
      }
      const timeline = (await client.query('SELECT * FROM mf_prodops.activity_event WHERE project_id=$1 ORDER BY created_at DESC LIMIT 50', [projectId])).rows;
      await client.query('COMMIT');
      return [200, { nodes: [{ id: projectId, type: 'PROJECT' }], timeline }];
    }

    await client.query('ROLLBACK');
    return [404, { error: 'NOT_FOUND' }];
  } catch (err) {
    if (client) {
      try { await client.query('ROLLBACK'); } catch { discard = true; }
    }
    return mapPgError(err);
  } finally {
    client?.release(discard);
  }
}
