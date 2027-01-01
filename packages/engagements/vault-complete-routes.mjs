import { createHash } from 'node:crypto';
import { containsEicarSignature } from '../uploads/media-processor.mjs';
import { hasClamdEnvConfig, scanBufferWithClamd, scanWithConfiguredClamd } from '../uploads/clamd-client.mjs';
import { isReleaseServiceMode } from '../platform/service-discovery.mjs';
import { extractDocumentText } from '../uploads/doc-extractor.mjs';
import {
  buildWatermarkedPdf,
  decryptVaultBlob,
  encryptVaultBlob,
  renderWatermarkedImageBuffer,
  renderWatermarkedVideoPreview,
  resolveVaultBlobKey,
  stripImageMetadata,
} from './media-watermark.mjs';
import { analyzeBufferForNsfw } from './nsfw-gate.mjs';
import { detectLockdownDeviceSupport, evaluateTwoModeLockdown } from './seb-lockdown.mjs';
import { buildViewerWatermarkAlias, sha256Hex } from './vault-docs.mjs';
import { getWorkflowTemplate, listWorkflowTemplates } from './vault-templates.mjs';
import { buildDailyDigestPayload } from './daily-digest.mjs';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ALLOWED_ASSET_MIMES = new Set(['image/png', 'image/jpeg', 'image/webp', 'application/pdf', 'video/mp4']);
const MAX_UPLOAD_BYTES = 4 * 1024 * 1024; // 4 MiB decoded inside 6 MiB JSON cap

function sanitizeFilename(raw) {
  const base = String(raw || 'vault-asset.bin').replace(/[^A-Za-z0-9._-]/g, '_').slice(0, 140);
  return base || 'vault-asset.bin';
}

export function detectAllowedVaultMagic(contentType, bytes) {
  const mime = String(contentType || '').split(';')[0].trim().toLowerCase();
  if (!ALLOWED_ASSET_MIMES.has(mime) || !Buffer.isBuffer(bytes) || bytes.length === 0) return false;
  if (mime === 'image/png') {
    return bytes.length >= 8 && bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  }
  if (mime === 'image/jpeg') {
    return bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  }
  if (mime === 'image/webp') {
    return bytes.length >= 12 && bytes.subarray(0, 4).toString('ascii') === 'RIFF' && bytes.subarray(8, 12).toString('ascii') === 'WEBP';
  }
  if (mime === 'application/pdf') {
    return bytes.length >= 5 && bytes.subarray(0, 5).toString('ascii') === '%PDF-';
  }
  if (mime === 'video/mp4') {
    return bytes.length >= 12 && bytes.subarray(4, 8).toString('ascii') === 'ftyp';
  }
  return false;
}

export async function handleVaultCompleteRoute({
  client,
  route,
  method,
  body,
  params,
  bearerHash,
  actorId,
  lockdownVerified,
  lockdownResult,
  rawUserAgent,
}) {
  const mode = process.env.MANFUND_ENV || process.env.MANFUND_MODE || 'local-synthetic';

  // 1. Pre-entry Policy & Consent Gate + Two-Mode Lockdown status (Choice 1: A+B)
  if (route === 'vault/policy' && method === 'GET') {
    const projectId = params.get('projectId') || '';
    if (!UUID_RE.test(projectId)) return [400, { error: 'INVALID_PROJECT_ID' }];
    const { rows } = await client.query(
      'SELECT mf_engagements.get_vault_policy_status($1, $2::uuid) AS data',
      [bearerHash, projectId],
    );
    await client.query('COMMIT');
    const data = rows[0].data;
    const twoMode = evaluateTwoModeLockdown({
      mode,
      sebVerified: lockdownVerified,
      strictLockdownRequired: Boolean(data?.policy?.strictLockdownRequired ?? true),
      userAgent: rawUserAgent,
    });
    return [200, { ...data, lockdown: twoMode }];
  }

  if (route === 'vault/policy/consent' && method === 'POST') {
    if (!UUID_RE.test(body.projectId || '')) return [400, { error: 'INVALID_PROJECT_ID' }];
    const { rows } = await client.query(
      'SELECT mf_engagements.record_vault_policy_consent($1, $2::uuid, $3, $4::bool, $5::bool, $6::bool) AS data',
      [
        bearerHash,
        body.projectId,
        String(body.policyVersion || '2026-12-sv1'),
        Boolean(body.dosAndDontsAccepted),
        Boolean(body.watermarkNoticeAccepted),
        Boolean(body.noCapturePledge),
      ],
    );
    await client.query('COMMIT');
    return [200, rows[0].data];
  }

  if (route === 'vault/policy' && method === 'POST') {
    if (!UUID_RE.test(body.projectId || '')) return [400, { error: 'INVALID_PROJECT_ID' }];
    const { rows } = await client.query(
      'SELECT mf_engagements.update_vault_dlp_policy($1, $2::uuid, $3::bool, $4::int, $5::bool, $6::bool, $7::bool) AS data',
      [
        bearerHash,
        body.projectId,
        body.strictLockdownRequired !== false,
        Number(body.maxSessionMinutes || 120),
        body.nsfwAutoFreeze !== false,
        body.watermarkIncludeHandle !== false,
        body.watermarkIncludeLogo !== false,
      ],
    );
    await client.query('COMMIT');
    return [200, rows[0].data];
  }

  // 2. Active Lockdown Session Management
  if (route === 'vault/sessions' && method === 'GET') {
    const projectId = params.get('projectId') || '';
    if (!UUID_RE.test(projectId)) return [400, { error: 'INVALID_PROJECT_ID' }];
    const { rows } = await client.query(
      'SELECT mf_engagements.list_vault_lockdown_sessions($1, $2::uuid) AS data',
      [bearerHash, projectId],
    );
    await client.query('COMMIT');
    return [200, { sessions: rows[0].data }];
  }

  if (route === 'vault/sessions/start' && method === 'POST') {
    if (!UUID_RE.test(body.projectId || '')) return [400, { error: 'INVALID_PROJECT_ID' }];
    const twoMode = evaluateTwoModeLockdown({
      mode,
      sebVerified: lockdownVerified,
      userAgent: rawUserAgent,
    });
    const device = detectLockdownDeviceSupport(rawUserAgent);
    const { rows } = await client.query(
      'SELECT mf_engagements.start_vault_lockdown_session($1, $2::uuid, $3, $4::bool, $5, $6) AS data',
      [
        bearerHash,
        body.projectId,
        twoMode.sessionMode,
        lockdownVerified,
        lockdownResult?.configKeyHash || null,
        device.platform,
      ],
    );
    await client.query('COMMIT');
    return [201, { ...rows[0].data, lockdown: twoMode }];
  }

  if (route === 'vault/sessions/heartbeat' && method === 'POST') {
    if (!UUID_RE.test(body.sessionId || '')) return [400, { error: 'INVALID_SESSION_ID' }];
    const { rows } = await client.query(
      'SELECT mf_engagements.heartbeat_vault_lockdown_session($1, $2::uuid) AS data',
      [bearerHash, body.sessionId],
    );
    await client.query('COMMIT');
    return [200, rows[0].data];
  }

  if (route === 'vault/sessions/revoke' && method === 'POST') {
    if (!UUID_RE.test(body.sessionId || '')) return [400, { error: 'INVALID_SESSION_ID' }];
    const { rows } = await client.query(
      'SELECT mf_engagements.revoke_vault_lockdown_session($1, $2::uuid, $3) AS data',
      [bearerHash, body.sessionId, String(body.reason || 'Revoked by owner')],
    );
    await client.query('COMMIT');
    return [200, rows[0].data];
  }

  // 3. Encrypted Vault Asset Upload with SHA-256, EXIF Strip, Malware Scan & NSFW Gate
  if (route === 'vault/assets' && method === 'GET') {
    const projectId = params.get('projectId') || '';
    if (!UUID_RE.test(projectId)) return [400, { error: 'INVALID_PROJECT_ID' }];
    const { rows } = await client.query(
      'SELECT mf_engagements.list_vault_assets($1, $2::uuid) AS data',
      [bearerHash, projectId],
    );
    await client.query('COMMIT');
    return [200, { assets: rows[0].data }];
  }

  if (route === 'vault/assets/upload' && method === 'POST') {
    if (!UUID_RE.test(body.projectId || '')) return [400, { error: 'INVALID_PROJECT_ID' }];
    const contentType = String(body.contentType || '').split(';')[0].trim().toLowerCase();
    const filenameSafe = sanitizeFilename(body.filename);
    const dataB64 = String(body.contentBase64 || '').replace(/^data:[^;]+;base64,/i, '');
    if (!dataB64) return [400, { error: 'FILE_BYTES_REQUIRED' }];
    const rawBytes = Buffer.from(dataB64, 'base64');
    if (rawBytes.length === 0 || rawBytes.length > MAX_UPLOAD_BYTES) {
      return [400, { error: 'INVALID_FILE_SIZE' }];
    }
    if (!detectAllowedVaultMagic(contentType, rawBytes)) {
      return [400, { error: 'INVALID_FILE_MAGIC_OR_TYPE' }];
    }

    // Check active upload freeze before accepting new uploads
    const freezeRes = await client.query(
      'SELECT mf_engagements.check_upload_freeze($1, $2::uuid) AS data',
      [bearerHash, body.projectId],
    );
    if (freezeRes.rows[0]?.data?.frozen) {
      await client.query('COMMIT');
      return [403, { error: 'UPLOAD_FROZEN_PENDING_REVIEW', freeze: freezeRes.rows[0].data }];
    }

    // Malware check: EICAR inline + fail-closed clamd scan (honors CLAMD_URL/CLAMD_HOST/CLAMD_PORT and legacy MANFUND_CLAMD_HOST)
    const releaseMode = isReleaseServiceMode(process.env);
    let scanStatus = 'CLEAN';
    if (containsEicarSignature(rawBytes)) {
      scanStatus = 'INFECTED';
    } else if (hasClamdEnvConfig(process.env)) {
      const scanRes = await scanWithConfiguredClamd(rawBytes, { env: process.env, timeoutMs: 3000 });
      if (scanRes.verdict === 'INFECTED') scanStatus = 'INFECTED';
      else if (scanRes.verdict !== 'CLEAN') scanStatus = 'QUARANTINED';
    } else if (process.env.MANFUND_CLAMD_HOST) {
      const scanRes = await scanBufferWithClamd(rawBytes, {
        host: process.env.MANFUND_CLAMD_HOST,
        port: Number(process.env.MANFUND_CLAMD_PORT || 3310),
        timeoutMs: 3000,
      });
      if (scanRes.verdict === 'INFECTED') scanStatus = 'INFECTED';
      else if (scanRes.verdict !== 'CLEAN') scanStatus = 'QUARANTINED';
    } else if (releaseMode) {
      // Never produce a CLEAN verdict in release profiles when no scanner is configured (R03).
      scanStatus = 'QUARANTINED';
    }

    // NSFW / Explicit Content Gate (Choice 4)
    const nsfwResult = await analyzeBufferForNsfw({
      bytes: rawBytes,
      contentType,
      filename: filenameSafe,
      captionText: String(body.caption || ''),
      syntheticNsfwLabel: body.syntheticNsfwLabel || null,
      mode,
    });

    // Strip EXIF/XMP/IPTC/orientation metadata BEFORE encrypting image originals (#3 caveat fix)
    let bytesToEncrypt = rawBytes;
    let exifStripped = false;
    if (['image/png', 'image/jpeg', 'image/webp'].includes(contentType)) {
      let stripped;
      try {
        stripped = await stripImageMetadata(rawBytes, contentType);
      } catch (err) {
        await client.query('ROLLBACK');
        const code = err?.message === 'PRIVATE_METADATA_REMAINING'
          ? 'PRIVATE_METADATA_STRIP_FAILED'
          : 'INVALID_IMAGE_BYTES';
        return [422, { error: code }];
      }
      bytesToEncrypt = stripped.bytes;
      exifStripped = stripped.stripped === true;
    }

    // Encrypt private (metadata-stripped for images) original blob with AES-256-GCM bound to projectId:filenameSafe AAD
    const { key, keyId } = resolveVaultBlobKey({ mode });
    const enc = encryptVaultBlob(bytesToEncrypt, {
      key,
      keyId,
      aad: `${body.projectId}:${filenameSafe}`,
    });
    const bucketKind = (nsfwResult.flagged || scanStatus !== 'CLEAN') ? 'quarantine' : 'protected_encrypted';
    const docId = UUID_RE.test(body.documentId || '') ? body.documentId : null;
    const docVersionId = UUID_RE.test(body.documentVersionId || '') ? body.documentVersionId : null;

    const { rows } = await client.query(
      `SELECT mf_engagements.store_vault_encrypted_blob(
         $1, $2::uuid, $3::uuid, $4::uuid, $5, $6, $7, $8::bigint, $9, $10, $11, $12, $13, $14, $15::bool, $16, $17::bool, $18, $19::numeric, $20::jsonb
       ) AS data`,
      [
        bearerHash,
        body.projectId,
        docId,
        docVersionId,
        bucketKind,
        filenameSafe,
        contentType,
        enc.byteLength,
        enc.originalSha256,
        enc.ciphertextSha256,
        enc.keyId,
        enc.ivHex,
        enc.authTagHex,
        enc.ciphertext,
        exifStripped,
        scanStatus,
        nsfwResult.flagged,
        nsfwResult.topClass,
        nsfwResult.score,
        JSON.stringify(nsfwResult.reasons),
      ],
    );
    await client.query('COMMIT');
    const status = (nsfwResult.flagged || scanStatus !== 'CLEAN') ? 202 : 201;
    return [status, {
      ...rows[0].data,
      originalSha256: enc.originalSha256,
      exifStripped,
      nsfwReasons: nsfwResult.reasons,
      nsfwScore: nsfwResult.score,
    }];
  }

  // Serve live-rechecked watermarked derivative for encrypted PNG/JPEG/WebP, PDF, or MP4
  if (route === 'vault/assets/preview' && method === 'POST') {
    if (!UUID_RE.test(body.blobId || '')) return [400, { error: 'INVALID_BLOB_ID' }];
    const blobRes = await client.query(
      'SELECT mf_engagements.get_vault_encrypted_blob($1, $2::uuid) AS data',
      [bearerHash, body.blobId],
    );
    const blob = blobRes.rows[0]?.data;
    if (!blob) {
      await client.query('ROLLBACK');
      return [404, { error: 'NOT_FOUND' }];
    }

    // Enforce pre-entry confidentiality consent gate for non-owners before previewing confidential blobs.
    if (!blob.isOwner && !blob.consented) {
      await client.query('COMMIT');
      return [403, { error: 'VAULT_CONSENT_REQUIRED' }];
    }

    const twoMode = evaluateTwoModeLockdown({
      mode,
      sebVerified: lockdownVerified,
      strictLockdownRequired: mode === 'live' || mode === 'staging'
        ? true
        : Boolean(blob.strictLockdownRequired ?? true),
      userAgent: rawUserAgent,
    });
    if (!twoMode.allowedConfidential) {
      await client.query('COMMIT');
      return [403, { error: 'LOCKDOWN_REQUIRED', lockdown: twoMode }];
    }

    const { key } = resolveVaultBlobKey({ mode });
    const plaintext = decryptVaultBlob({
      ciphertext: Buffer.from(blob.ciphertextB64, 'base64'),
      ivHex: blob.ivHex,
      authTagHex: blob.authTagHex,
      originalSha256: blob.originalSha256,
    }, { key, aad: `${blob.projectId}:${blob.filenameSafe}` });

    const alias = buildViewerWatermarkAlias(actorId, blob.blobId);
    const includeHandle = blob.watermarkIncludeHandle !== false;
    const includeLogo = blob.watermarkIncludeLogo !== false;
    const viewerHandle = includeHandle ? (blob.viewerHandle || '') : '';
    let derivativeBytes;
    let derivativeType = blob.contentType;
    let derivativeSha256;

    if (blob.contentType.startsWith('image/')) {
      const wm = await renderWatermarkedImageBuffer({
        inputBuffer: plaintext,
        viewerAlias: alias,
        viewerHandle,
        includeLogo,
        projectLabel: 'MAN-FUND VAULT',
      });
      derivativeBytes = wm.bytes;
      derivativeType = 'image/png';
      derivativeSha256 = wm.derivativeSha256;
    } else if (blob.contentType === 'application/pdf') {
      const extracted = extractDocumentText(plaintext, 'application/pdf', { maxExtractedChars: 4200 });
      const rawText = extracted?.status === 'EXTRACTED' ? extracted.text.trim() : '';
      const pages = rawText
        ? rawText.match(/[\s\S]{1,700}/g).slice(0, 6)
        : [
          `Encrypted original PDF verified (SHA-256 ${blob.originalSha256.slice(0, 16)}..., ${blob.byteLength} bytes).`,
          'Image-only or non-text PDF preview; unmarked original bytes remain encrypted in AES-256-GCM Vault storage.',
        ];
      const wmPdf = buildWatermarkedPdf({
        title: blob.filenameSafe,
        revisionLabel: 'ENC-BLOB',
        pages,
        viewerAlias: alias,
        viewerHandle,
        includeLogo,
        projectLabel: 'MAN-FUND VAULT',
      });
      derivativeBytes = wmPdf.bytes;
      derivativeType = 'application/pdf';
      derivativeSha256 = wmPdf.sha256;
    } else {
      const wmVid = await renderWatermarkedVideoPreview({
        inputBuffer: plaintext,
        viewerAlias: alias,
        viewerHandle,
        maxDurationSec: 10,
        projectLabel: 'MAN-FUND VAULT',
      });
      if (!wmVid.available) {
        await client.query('COMMIT');
        return [503, { error: 'FFMPEG_UNAVAILABLE', alias }];
      }
      derivativeBytes = wmVid.bytes;
      derivativeType = 'video/mp4';
      derivativeSha256 = wmVid.derivativeSha256;
    }

    if (blob.documentVersionId) {
      await client.query(
        'SELECT mf_engagements.record_watermark_trace($1, $2, $3::uuid, $4::uuid, $5, $6, $7, 1, $8::bool)',
        [bearerHash, alias, blob.projectId, blob.documentVersionId, derivativeType, derivativeSha256, blob.originalSha256, lockdownVerified],
      );
    }
    await client.query('COMMIT');
    return [200, {
      blobId: blob.blobId,
      viewerAlias: alias,
      viewerHandle,
      contentType: derivativeType,
      originalSha256: blob.originalSha256,
      derivativeSha256,
      exifStripped: blob.exifStripped,
      sessionMode: twoMode.sessionMode,
      lockdownVerified,
      dataUrl: `data:${derivativeType};base64,${derivativeBytes.toString('base64')}`,
    }];
  }

  // 4. NSFW Incidents Queue & Human Review (Choice 4; ADR-018)
  if (route === 'vault/nsfw-incidents' && method === 'GET') {
    const projectId = params.get('projectId') || '';
    if (!UUID_RE.test(projectId)) return [400, { error: 'INVALID_PROJECT_ID' }];
    const { rows } = await client.query(
      'SELECT mf_engagements.list_vault_nsfw_incidents($1, $2::uuid) AS data',
      [bearerHash, projectId],
    );
    await client.query('COMMIT');
    return [200, { incidents: rows[0].data }];
  }

  if (route === 'vault/nsfw-incidents/decide' && method === 'POST') {
    if (!UUID_RE.test(body.incidentId || '')) return [400, { error: 'INVALID_INCIDENT_ID' }];
    const { rows } = await client.query(
      'SELECT mf_engagements.decide_vault_nsfw_incident($1, $2::uuid, $3, $4, $5::bool) AS data',
      [
        bearerHash,
        body.incidentId,
        String(body.decision || '').toUpperCase(),
        String(body.note || ''),
        Boolean(body.liftFreeze),
      ],
    );
    await client.query('COMMIT');
    return [200, rows[0].data];
  }

  // 5. Visual Node Board (Choice 5: Entity Graph + Freeform Storyboard)
  if (route === 'vault/board' && method === 'GET') {
    const projectId = params.get('projectId') || '';
    const boardMode = String(params.get('mode') || 'ENTITY_GRAPH').toUpperCase();
    if (!UUID_RE.test(projectId)) return [400, { error: 'INVALID_PROJECT_ID' }];
    const { rows } = await client.query(
      'SELECT mf_engagements.get_vault_board($1, $2::uuid, $3) AS data',
      [bearerHash, projectId, boardMode],
    );
    await client.query('COMMIT');
    return [200, rows[0].data];
  }

  if (route === 'vault/board/nodes' && method === 'POST') {
    if (!UUID_RE.test(body.projectId || '')) return [400, { error: 'INVALID_PROJECT_ID' }];
    const nodeId = UUID_RE.test(body.id || '') ? body.id : null;
    const { rows } = await client.query(
      `SELECT mf_engagements.upsert_vault_board_node(
         $1, $2::uuid, $3::uuid, $4, $5, $6, $7, $8, $9, $10, $11::int, $12::int
       ) AS data`,
      [
        bearerHash,
        body.projectId,
        nodeId,
        String(body.boardMode || 'STORYBOARD').toUpperCase(),
        String(body.nodeType || 'STICKY').toUpperCase(),
        body.entityRefId || null,
        String(body.label || 'Untitled node'),
        String(body.summary || ''),
        String(body.statusBadge || ''),
        String(body.colorToken || 'neutral'),
        Math.round(Number(body.x ?? 120)),
        Math.round(Number(body.y ?? 120)),
      ],
    );
    await client.query('COMMIT');
    return [200, rows[0].data];
  }

  if (route === 'vault/board/nodes/delete' && method === 'POST') {
    if (!UUID_RE.test(body.nodeId || '')) return [400, { error: 'INVALID_NODE_ID' }];
    const { rows } = await client.query(
      'SELECT mf_engagements.delete_vault_board_node($1, $2::uuid) AS data',
      [bearerHash, body.nodeId],
    );
    await client.query('COMMIT');
    return [200, rows[0].data];
  }

  if (route === 'vault/board/edges' && method === 'POST') {
    if (!UUID_RE.test(body.projectId || '') || !UUID_RE.test(body.sourceNodeId || '') || !UUID_RE.test(body.targetNodeId || '')) {
      return [400, { error: 'INVALID_EDGE_INPUT' }];
    }
    const { rows } = await client.query(
      'SELECT mf_engagements.upsert_vault_board_edge($1, $2::uuid, $3, $4::uuid, $5::uuid, $6) AS data',
      [
        bearerHash,
        body.projectId,
        String(body.boardMode || 'STORYBOARD').toUpperCase(),
        body.sourceNodeId,
        body.targetNodeId,
        String(body.label || ''),
      ],
    );
    await client.query('COMMIT');
    return [200, rows[0].data];
  }

  // 6. Project-Type Workflow Templates with Loop-Back Checklists
  if (route === 'vault/workflow/templates' && method === 'GET') {
    await client.query('COMMIT');
    return [200, { templates: listWorkflowTemplates() }];
  }

  if (route === 'vault/workflow' && method === 'GET') {
    const projectId = params.get('projectId') || '';
    if (!UUID_RE.test(projectId)) return [400, { error: 'INVALID_PROJECT_ID' }];
    const { rows } = await client.query(
      'SELECT mf_engagements.get_vault_workflow($1, $2::uuid) AS data',
      [bearerHash, projectId],
    );
    await client.query('COMMIT');
    return [200, rows[0].data];
  }

  if (route === 'vault/workflow/init' && method === 'POST') {
    if (!UUID_RE.test(body.projectId || '')) return [400, { error: 'INVALID_PROJECT_ID' }];
    const tpl = getWorkflowTemplate(body.templateType);
    if (!tpl) return [400, { error: 'INVALID_TEMPLATE_TYPE' }];
    const { rows } = await client.query(
      'SELECT mf_engagements.init_vault_workflow($1, $2::uuid, $3, $4::jsonb) AS data',
      [bearerHash, body.projectId, tpl.templateType, JSON.stringify(tpl.steps)],
    );
    await client.query('COMMIT');
    return [201, rows[0].data];
  }

  if (route === 'vault/workflow/step' && method === 'POST') {
    if (!UUID_RE.test(body.projectId || '')) return [400, { error: 'INVALID_PROJECT_ID' }];
    const { rows } = await client.query(
      'SELECT mf_engagements.advance_vault_workflow_step($1, $2::uuid, $3, $4, $5) AS data',
      [bearerHash, body.projectId, String(body.stepKey || ''), String(body.status || '').toUpperCase(), String(body.note || '')],
    );
    await client.query('COMMIT');
    return [200, rows[0].data];
  }

  // 7. Universal Project-Scoped Search
  if (route === 'vault/search' && method === 'GET') {
    const projectId = params.get('projectId') || '';
    const q = String(params.get('q') || '').slice(0, 120);
    if (!UUID_RE.test(projectId)) return [400, { error: 'INVALID_PROJECT_ID' }];
    const { rows } = await client.query(
      'SELECT mf_engagements.vault_scoped_search($1, $2::uuid, $3) AS data',
      [bearerHash, projectId, q],
    );
    await client.query('COMMIT');
    return [200, rows[0].data];
  }

  // 8. Owner Dashboard Analytics
  if (route === 'vault/analytics' && method === 'GET') {
    const projectId = params.get('projectId') || '';
    if (!UUID_RE.test(projectId)) return [400, { error: 'INVALID_PROJECT_ID' }];
    const { rows } = await client.query(
      'SELECT mf_engagements.get_vault_owner_analytics($1, $2::uuid) AS data',
      [bearerHash, projectId],
    );
    await client.query('COMMIT');
    return [200, rows[0].data];
  }

  // 9. MF-098 Advisory Human-Reviewed Hiring / Assessment Summary Report
  if (route === 'vault/hiring-advisory' && method === 'GET') {
    const projectId = params.get('projectId') || '';
    if (!UUID_RE.test(projectId)) return [400, { error: 'INVALID_PROJECT_ID' }];
    const { rows } = await client.query(
      'SELECT mf_engagements.get_hiring_advisory_summary($1, $2::uuid) AS data',
      [bearerHash, projectId],
    );
    await client.query('COMMIT');
    return [200, rows[0].data];
  }

  // 10. Automated Daily Progress Email Digest (via outbox/Mailpit; excludes revoked & private notes)
  if (route === 'vault/daily-digest' && method === 'POST') {
    if (!UUID_RE.test(body.projectId || '')) return [400, { error: 'INVALID_PROJECT_ID' }];
    const reportDate = /^\d{4}-\d{2}-\d{2}$/.test(String(body.reportDate || ''))
      ? String(body.reportDate)
      : new Date().toISOString().slice(0, 10);
    const prepRes = await client.query(
      'SELECT mf_engagements.prepare_daily_digest($1, $2::uuid, $3::date) AS data',
      [bearerHash, body.projectId, reportDate],
    );
    const prep = prepRes.rows[0].data;
    const digestPayload = buildDailyDigestPayload({
      projectTitle: prep.projectTitle,
      reportDate: prep.reportDate,
      tasksDone: prep.tasksDone,
      tasksOpen: prep.tasksOpen,
      workflowCurrentStep: prep.workflowCurrentStep,
      privateNotesIncluded: false,
      revokedMembersExcluded: true,
    });
    let enqueued = 0;
    const recipients = Array.isArray(prep.recipients) ? prep.recipients : [];
    for (const r of recipients) {
      const okRes = await client.query(
        'SELECT mf_engagements.enqueue_daily_digest_record($1, $2::uuid, $3::uuid, $4::date, $5, $6::jsonb) AS ok',
        [bearerHash, body.projectId, r.accountId, reportDate, digestPayload.summarySha256, JSON.stringify(digestPayload)],
      );
      if (okRes.rows[0]?.ok) enqueued += 1;
    }
    await client.query('COMMIT');
    return [200, {
      projectId: body.projectId,
      reportDate,
      enqueuedCount: enqueued,
      subject: digestPayload.subject,
      summarySha256: digestPayload.summarySha256,
      privateNotesIncluded: false,
      revokedMembersExcluded: true,
    }];
  }

  return null;
}

export { sha256Hex, createHash };
