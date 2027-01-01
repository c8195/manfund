import { createHash } from 'node:crypto';
import { databaseIdentityGuardSql } from '../platform/runtime-config.mjs';
import { serializeCsv } from './csv-codec.mjs';

async function assertProcessorSession(client) {
  const guard = await client.query(
    `SELECT ${databaseIdentityGuardSql(process.env, { spaced: true })} AND session_user = 'mf_processor' AS ok`,
  );
  if (!guard.rows[0]?.ok) {
    throw new Error('UNSAFE_WORKER_POOL');
  }
}

export function formatComplianceExportArtifact(collected = {}, format = 'csv') {
  const rows = Array.isArray(collected?.rows) ? collected.rows : [];
  const retentionDays = Number(collected?.retentionDaysApplied ?? collected?.retentionDays ?? collected?.retention_days ?? 365);
  const scope = String(collected?.scope ?? 'audit_csv');
  const cleanFormat = String(format || 'csv').toLowerCase() === 'json' ? 'json' : 'csv';

  let artifactText;
  if (cleanFormat === 'json') {
    artifactText = JSON.stringify({
      scope,
      retentionDaysApplied: retentionDays,
      rowCount: rows.length,
      generatedAt: new Date().toISOString(),
      rows,
    }, null, 2);
  } else {
    const headerSet = new Set();
    for (const r of rows) {
      if (r && typeof r === 'object') {
        for (const k of Object.keys(r)) {
          headerSet.add(k);
        }
      }
    }
    const headers = headerSet.size > 0
      ? [...headerSet]
      : ['recordType', 'id', 'createdAt', 'summary'];
    artifactText = serializeCsv(headers, rows);
  }

  const artifactSha256 = createHash('sha256').update(artifactText, 'utf8').digest('hex');
  return {
    format: cleanFormat,
    rowCount: rows.length,
    retentionDays,
    artifactText,
    artifactSha256,
  };
}

/**
 * Claims one queued compliance export job via mf_governance.claim_next_compliance_job(),
 * collects tombstone- & retention-filtered rows via mf_governance.collect_compliance_export_data(),
 * formats RFC 4180 formula-safe CSV or JSON, and completes via mf_governance.complete_compliance_job().
 */
export async function processNextComplianceJob(poolOrClient) {
  if (!poolOrClient) throw new Error('WORKER_POOL_REQUIRED');
  const isPool = typeof poolOrClient.connect === 'function';

  let client;
  let discard = false;
  let claimed = null;
  try {
    client = isPool ? await poolOrClient.connect() : poolOrClient;
    await client.query('BEGIN');
    await assertProcessorSession(client);
    const { rows } = await client.query('SELECT mf_governance.claim_next_compliance_job() AS claimed');
    claimed = rows[0]?.claimed ?? null;
    await client.query('COMMIT');
  } catch (err) {
    discard = true;
    if (client) {
      try { await client.query('ROLLBACK'); } catch { /* discard */ }
    }
    throw err;
  } finally {
    if (isPool && client) client.release(discard);
  }

  const jobId = claimed?.jobId ?? claimed?.id ?? null;
  if (!jobId) {
    return { processed: false, status: 'IDLE' };
  }

  let finishClient;
  let discardFinish = false;
  try {
    finishClient = isPool ? await poolOrClient.connect() : poolOrClient;
    await finishClient.query('BEGIN');
    await assertProcessorSession(finishClient);

    const { rows: [collectRow] } = await finishClient.query(
      'SELECT mf_governance.collect_compliance_export_data($1::uuid) AS data',
      [jobId],
    );
    const collected = collectRow?.data ?? { rows: [], retentionDays: 365, scope: claimed.scope };
    const formatted = formatComplianceExportArtifact(
      { ...collected, scope: claimed.scope ?? collected.scope },
      claimed.format ?? 'csv',
    );

    await finishClient.query(
      `SELECT mf_governance.complete_compliance_job(
         $1::uuid,
         $2::text,
         $3::integer,
         $4::integer,
         $5::text,
         $6::text,
         $7::text
       ) AS ok`,
      [
        jobId,
        'READY',
        formatted.rowCount,
        formatted.retentionDays,
        formatted.artifactText,
        formatted.artifactSha256,
        null,
      ],
    );
    await finishClient.query('COMMIT');
    return {
      processed: true,
      jobId,
      status: 'READY',
      format: formatted.format,
      rowCount: formatted.rowCount,
      retentionDaysApplied: formatted.retentionDays,
      artifactSha256: formatted.artifactSha256,
    };
  } catch (err) {
    if (finishClient) {
      try {
        await finishClient.query('ROLLBACK');
        await finishClient.query('BEGIN');
        await finishClient.query(
          'SELECT mf_governance.complete_compliance_job($1::uuid, $2::text, $3::integer, $4::integer, $5::text, $6::text, $7::text) AS ok',
          [jobId, 'FAILED', 0, null, null, null, String(err?.message || 'COMPLIANCE_EXPORT_FAILED').slice(0, 200)],
        );
        await finishClient.query('COMMIT');
      } catch {
        discardFinish = true;
      }
    }
    return {
      processed: true,
      jobId,
      status: 'FAILED',
      error: String(err?.message || 'COMPLIANCE_EXPORT_FAILED').slice(0, 200),
    };
  } finally {
    if (isPool && finishClient) finishClient.release(discardFinish);
  }
}
