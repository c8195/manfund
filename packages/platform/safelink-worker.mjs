import { databaseIdentityGuardSql } from './runtime-config.mjs';

async function assertProcessorSession(client) {
  const guard = await client.query(
    `SELECT ${databaseIdentityGuardSql(process.env, { spaced: true })} AND session_user = 'mf_processor' AS ok`,
  );
  if (!guard.rows[0]?.ok) {
    throw new Error('UNSAFE_WORKER_POOL');
  }
}

/**
 * Advances `mf_platform.safelink_cursor` idempotently as `mf_processor`
 * during worker poll ticks.
 */
export async function syncSafeLinkCursor(poolOrClient, opts = {}) {
  if (!poolOrClient) throw new Error('WORKER_POOL_REQUIRED');
  const isPool = typeof poolOrClient.connect === 'function';
  const cursor = opts?.cursor !== undefined && opts?.cursor !== null ? String(opts.cursor) : null;

  let client;
  let discard = false;
  try {
    client = isPool ? await poolOrClient.connect() : poolOrClient;
    await client.query('BEGIN');
    await assertProcessorSession(client);
    const { rows } = await client.query(
      'SELECT mf_platform.sync_safelink_cursor($1::text) AS res',
      [cursor],
    );
    await client.query('COMMIT');
    const res = rows[0]?.res ?? {};
    return {
      cursor: String(res.cursor ?? '0'),
      previousCursor: String(res.previousCursor ?? '0'),
    };
  } catch (err) {
    discard = true;
    if (client) {
      try {
        await client.query('ROLLBACK');
      } catch {
        // Discard broken client on rollback failure.
      }
    }
    throw err;
  } finally {
    if (isPool && client) {
      client.release(discard);
    }
  }
}
