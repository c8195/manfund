import { pathToFileURL } from 'node:url';

const ZERO_UUID = '00000000-0000-4000-8000-000000000001';
const ZERO_UUID_2 = '00000000-0000-4000-8000-000000000002';

/**
 * Top 15 hot queries across community, discovery, opportunities, marketplace,
 * prodops, vault/engagements, rich media worker, and hiring notifications.
 */
export const HOT_QUERIES = [
  {
    name: 'feed_timeline',
    sql: `SELECT fp.id, fp.author_id, fp.post_kind, fp.created_at
          FROM mf_community.feed_post fp
          WHERE fp.deleted_at IS NULL
            AND fp.moderation_state = 'VISIBLE'
            AND fp.visibility = 'PUBLIC'
          ORDER BY fp.created_at DESC, fp.id DESC
          LIMIT 20`,
    params: [],
  },
  {
    name: 'discovery_search_posts',
    sql: `SELECT fp.id, fp.author_id, fp.created_at,
                 pg_catalog.ts_rank(fp.search_document, pg_catalog.websearch_to_tsquery('simple'::regconfig, $1)) AS rank
          FROM mf_community.feed_post fp
          WHERE fp.deleted_at IS NULL
            AND fp.moderation_state = 'VISIBLE'
            AND fp.visibility = 'PUBLIC'
            AND fp.search_document @@ pg_catalog.websearch_to_tsquery('simple'::regconfig, $1)
          ORDER BY rank DESC, fp.created_at DESC, fp.id DESC
          LIMIT 20`,
    params: ['cinema'],
  },
  {
    name: 'channel_posts',
    sql: `SELECT cp.id, cp.seq, cp.author_id, cp.created_at
          FROM mf_community.channel_post cp
          WHERE cp.channel_id = $1::uuid
            AND cp.burned_at IS NULL
            AND (cp.burn_expires_at IS NULL OR cp.burn_expires_at > pg_catalog.clock_timestamp())
          ORDER BY cp.seq DESC
          LIMIT 50`,
    params: [ZERO_UUID],
  },
  {
    name: 'burn_sweep',
    sql: `SELECT cp.id
          FROM mf_community.channel_post cp
          WHERE (cp.burn_on_read = true OR cp.is_ephemeral = true)
            AND cp.burned_at IS NULL
            AND cp.burn_expires_at IS NOT NULL
            AND cp.burn_expires_at <= pg_catalog.clock_timestamp()
          ORDER BY cp.burn_expires_at ASC
          LIMIT 200
          FOR UPDATE SKIP LOCKED`,
    params: [],
  },
  {
    name: 'articles_list',
    sql: `SELECT a.id, a.author_id, a.slug, a.published_at, a.created_at
          FROM mf_community.article a
          WHERE a.status = 'PUBLISHED'
          ORDER BY coalesce(a.published_at, a.created_at) DESC, a.id DESC
          LIMIT 20`,
    params: [],
  },
  {
    name: 'opportunities_search',
    sql: `SELECT id, project_id, title, pay_status, published_at
          FROM mf_opportunities.public_search_opportunities
          WHERE pay_status = $1
          ORDER BY published_at DESC NULLS LAST, id DESC
          LIMIT 20`,
    params: ['PAID'],
  },
  {
    name: 'marketplace_search',
    sql: `SELECT id, resource_type, title, region, created_at
          FROM mf_marketplace.public_listings
          WHERE resource_type = $1
          ORDER BY created_at DESC, id DESC
          LIMIT 30`,
    params: ['EQUIPMENT'],
  },
  {
    name: 'prodops_baseline',
    sql: `SELECT id, project_id, phase, baseline_label, created_at
          FROM mf_prodops.production_baseline
          WHERE project_id = $1::uuid
          ORDER BY created_at DESC
          LIMIT 50`,
    params: [ZERO_UUID],
  },
  {
    name: 'prodops_expenses',
    sql: `SELECT id, project_id, budget_line_id, status, amount, created_at
          FROM mf_prodops.expense_claim
          WHERE project_id = $1::uuid
          ORDER BY created_at DESC
          LIMIT 50`,
    params: [ZERO_UUID],
  },
  {
    name: 'prodops_graph',
    sql: `SELECT id, project_id, actor_id, event_type, created_at
          FROM mf_prodops.activity_event
          WHERE project_id = $1::uuid
          ORDER BY created_at DESC
          LIMIT 50`,
    params: [ZERO_UUID],
  },
  {
    name: 'vault_docs',
    sql: `SELECT id, project_id, title, doc_kind, updated_at
          FROM mf_engagements.vault_document
          WHERE project_id = $1::uuid
          ORDER BY updated_at DESC
          LIMIT 50`,
    params: [ZERO_UUID],
  },
  {
    name: 'preview_verify',
    sql: `SELECT token_sha256, document_version_id, project_id, viewer_id, expires_at
          FROM mf_engagements.preview_token
          WHERE token_sha256 = $1::bytea
            AND revoked_at IS NULL
            AND expires_at > pg_catalog.clock_timestamp()`,
    params: [Buffer.alloc(32, 1)],
  },
  {
    name: 'project_member_authz',
    sql: `SELECT id, role_title, access_tier
          FROM mf_engagements.project_member_role
          WHERE project_id = $1::uuid
            AND member_id = $2::uuid
            AND status = 'ACTIVE'
            AND revoked_at IS NULL
          LIMIT 1`,
    params: [ZERO_UUID, ZERO_UUID_2],
  },
  {
    name: 'media_queue_claim',
    sql: `SELECT mo.id
          FROM mf_uploads.media_object mo
          JOIN mf_uploads.media_metadata mm ON mm.media_id = mo.id
          WHERE mo.scan_status = 'PENDING_SCAN'
            AND mo.upload_session_id IS NOT NULL
            AND mm.processing_status = 'QUEUED'
          ORDER BY mo.created_at ASC, mo.id ASC
          FOR UPDATE OF mo, mm SKIP LOCKED
          LIMIT 1`,
    params: [],
  },
  {
    name: 'notifications_inbox',
    sql: `SELECT id, event_type, title, created_at
          FROM mf_hiring.notification_inbox
          WHERE recipient_id = $1::uuid
          ORDER BY created_at DESC, id DESC
          LIMIT 50`,
    params: [ZERO_UUID],
  },
];

function collectIndexNames(planNode, acc = new Set()) {
  if (!planNode || typeof planNode !== 'object') return acc;
  if (typeof planNode['Index Name'] === 'string' && planNode['Index Name']) {
    acc.add(planNode['Index Name']);
  }
  if (Array.isArray(planNode.Plans)) {
    for (const child of planNode.Plans) {
      collectIndexNames(child, acc);
    }
  }
  return acc;
}

/**
 * Runs `EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON)` for all `HOT_QUERIES`
 * inside a rolled-back transaction so no state is mutated.
 */
export async function runExplainHotQueries(pool, queries = HOT_QUERIES) {
  if (!pool) throw new Error('PG_POOL_REQUIRED');
  const results = [];
  const client = await pool.connect();
  let discard = false;
  try {
    for (const entry of queries) {
      await client.query('BEGIN');
      try {
        await client.query('SET LOCAL statement_timeout = \'5s\'');
        const res = await client.query(
          `EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) ${entry.sql}`,
          entry.params ?? [],
        );
        const jsonRoot = Array.isArray(res?.rows?.[0]?.['QUERY PLAN'])
          ? res.rows[0]['QUERY PLAN'][0]
          : null;
        const plan = jsonRoot?.Plan ?? null;
        results.push({
          name: entry.name,
          planningTimeMs: Number(jsonRoot?.['Planning Time'] ?? 0),
          executionTimeMs: Number(jsonRoot?.['Execution Time'] ?? 0),
          planNodeType: plan?.['Node Type'] ?? null,
          indexNames: [...collectIndexNames(plan)],
          sharedHitBlocks: Number(plan?.['Shared Hit Blocks'] ?? 0),
          sharedReadBlocks: Number(plan?.['Shared Read Blocks'] ?? 0),
          rawPlan: jsonRoot,
        });
      } finally {
        await client.query('ROLLBACK');
      }
    }
    return results;
  } catch (err) {
    discard = true;
    throw err;
  } finally {
    client.release(discard);
  }
}

async function main() {
  const { localPostgres } = await import('../db/local-postgres.mjs');
  const cleanups = [];
  const lifecycle = {
    after(fn) {
      cleanups.push(fn);
    },
  };
  try {
    const pg = await localPostgres(lifecycle, { auth: true });
    const pool = pg.authPool ?? pg.pool;
    const report = await runExplainHotQueries(pool);
    for (const row of report) {
      console.log(
        `${row.name}: ${row.executionTimeMs.toFixed(2)}ms (${row.planNodeType ?? 'unknown'}, indexes=[${row.indexNames.join(',')}])`,
      );
    }
  } finally {
    for (let i = cleanups.length - 1; i >= 0; i -= 1) {
      await cleanups[i]();
    }
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main();
}
