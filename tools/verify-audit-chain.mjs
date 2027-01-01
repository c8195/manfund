import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { computeAuditAnchorDigest, verifyPgAuditChain } from '../packages/platform/audit.mjs';

const GENESIS_PREV_HASH = '0'.repeat(64);

export function parseVerifyAuditArgs(argv = []) {
  const args = {
    mode: null,
    filePath: null,
    initialPrevHash: null,
    hmacSecret: null,
    anchoredAt: null,
    afterSeq: null,
    limit: null,
    help: false,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--help' || arg === '-h') {
      args.help = true;
    } else if (arg === '--file') {
      const next = argv[++i];
      if (!next) throw new Error('MISSING_FILE_PATH');
      if (args.mode && args.mode !== 'file') throw new Error('CONFLICTING_MODES');
      args.mode = 'file';
      args.filePath = next;
    } else if (arg.startsWith('--file=')) {
      const val = arg.slice('--file='.length);
      if (!val) throw new Error('MISSING_FILE_PATH');
      if (args.mode && args.mode !== 'file') throw new Error('CONFLICTING_MODES');
      args.mode = 'file';
      args.filePath = val;
    } else if (arg === '--stdin') {
      if (args.mode && args.mode !== 'stdin') throw new Error('CONFLICTING_MODES');
      args.mode = 'stdin';
    } else if (arg === '--pg') {
      if (args.mode && args.mode !== 'pg') throw new Error('CONFLICTING_MODES');
      args.mode = 'pg';
    } else if (arg === '--initial-prev-hash') {
      args.initialPrevHash = argv[++i] ?? '';
    } else if (arg.startsWith('--initial-prev-hash=')) {
      args.initialPrevHash = arg.slice('--initial-prev-hash='.length);
    } else if (arg === '--hmac-secret') {
      args.hmacSecret = argv[++i] ?? '';
    } else if (arg.startsWith('--hmac-secret=')) {
      args.hmacSecret = arg.slice('--hmac-secret='.length);
    } else if (arg === '--anchored-at') {
      args.anchoredAt = argv[++i] ?? '';
    } else if (arg.startsWith('--anchored-at=')) {
      args.anchoredAt = arg.slice('--anchored-at='.length);
    } else if (arg === '--after-seq') {
      args.afterSeq = Number(argv[++i]);
    } else if (arg.startsWith('--after-seq=')) {
      args.afterSeq = Number(arg.slice('--after-seq='.length));
    } else if (arg === '--limit') {
      args.limit = Number(argv[++i]);
    } else if (arg.startsWith('--limit=')) {
      args.limit = Number(arg.slice('--limit='.length));
    } else {
      throw new Error(`UNKNOWN_ARGUMENT:${arg}`);
    }
  }

  return args;
}

export function parseAuditJsonPayload(rawText) {
  const parsed = JSON.parse(String(rawText ?? ''));
  if (Array.isArray(parsed)) {
    return { rows: parsed };
  }
  if (parsed && typeof parsed === 'object' && Array.isArray(parsed.rows)) {
    return {
      rows: parsed.rows,
      initialPrevHash: parsed.initialPrevHash ?? parsed.initial_prev_hash ?? undefined,
      anchoredAt: parsed.anchoredAt ?? parsed.anchored_at ?? undefined,
    };
  }
  throw new Error('INVALID_AUDIT_JSON_PAYLOAD');
}

export function verifyAuditRowsWithAnchor(
  rows,
  {
    initialPrevHash = GENESIS_PREV_HASH,
    anchoredAt = new Date().toISOString(),
    hmacSecret = null,
  } = {},
) {
  const check = verifyPgAuditChain(rows, { initialPrevHash });
  const anchorDigest = computeAuditAnchorDigest({
    firstSeq: check.firstSeq,
    lastSeq: check.lastSeq,
    count: check.count,
    tipHash: check.tipHash,
    anchoredAt,
    hmacSecret,
  });

  const out = {
    ok: check.ok,
    count: check.count,
    firstSeq: check.firstSeq,
    lastSeq: check.lastSeq,
    tipHash: check.tipHash,
    anchorDigest,
  };
  if (!check.ok) {
    out.brokenAtSeq = check.brokenAtSeq;
    out.reason = check.reason;
  }
  return out;
}

async function fetchPgAuditRows({ afterSeq = null, limit = null, initialPrevHash = null, env = process.env } = {}) {
  const { default: pg } = await import('pg');
  const poolConfig = env.DATABASE_URL
    ? { connectionString: env.DATABASE_URL }
    : {
        host: env.PGHOST ?? '127.0.0.1',
        port: Number(env.PGPORT ?? 5432),
        database: env.PGDATABASE ?? 'manfund_synthetic',
        user: env.PGUSER ?? 'mf_auth',
        password: env.PGPASSWORD,
      };
  const pool = new pg.Pool({ ...poolConfig, max: 1 });
  try {
    let resolvedInitialPrev = initialPrevHash;
    const params = [];
    const clauses = [];
    if (afterSeq !== null && Number.isFinite(afterSeq) && afterSeq > 0) {
      params.push(Math.trunc(afterSeq));
      clauses.push(`seq > $${params.length}`);
      if (!resolvedInitialPrev) {
        const prevRes = await pool.query(
          'SELECT entry_hash FROM mf_platform.audit_event WHERE seq <= $1 ORDER BY seq DESC LIMIT 1',
          [Math.trunc(afterSeq)],
        );
        if (prevRes.rowCount > 0) {
          resolvedInitialPrev = prevRes.rows[0].entry_hash;
        }
      }
    }
    let sql = `
      SELECT seq, id, actor_id, scope, action, result, reason, prev_hash, entry_hash, created_at
      FROM mf_platform.audit_event
      ${clauses.length ? `WHERE ${clauses.join(' AND ')}` : ''}
      ORDER BY seq ASC
    `;
    if (limit !== null && Number.isFinite(limit) && limit > 0) {
      params.push(Math.trunc(limit));
      sql += ` LIMIT $${params.length}`;
    }
    const res = await pool.query(sql, params);
    return {
      rows: res.rows,
      initialPrevHash: resolvedInitialPrev ?? GENESIS_PREV_HASH,
    };
  } finally {
    await pool.end();
  }
}

export async function runVerifyAuditChainCli(
  argv = process.argv.slice(2),
  {
    stdinText = null,
    readFileImpl = p => readFileSync(p, 'utf8'),
    pgLoader = fetchPgAuditRows,
    env = process.env,
    stdout = s => process.stdout.write(`${s}\n`),
    stderr = s => process.stderr.write(`${s}\n`),
  } = {},
) {
  const args = parseVerifyAuditArgs(argv);
  if (args.help) {
    stdout('Usage: node tools/verify-audit-chain.mjs (--file <json> | --stdin | --pg) [--initial-prev-hash <hex>] [--hmac-secret <secret>] [--anchored-at <iso>] [--after-seq <n>] [--limit <n>]');
    return { exitCode: 0, output: null };
  }
  if (!args.mode) {
    stderr(JSON.stringify({ ok: false, error: 'MODE_REQUIRED' }));
    return { exitCode: 2, output: { ok: false, error: 'MODE_REQUIRED' } };
  }

  let loaded;
  if (args.mode === 'file') {
    const raw = readFileImpl(args.filePath);
    loaded = parseAuditJsonPayload(raw);
  } else if (args.mode === 'stdin') {
    const raw = stdinText !== null ? stdinText : readFileSync(0, 'utf8');
    loaded = parseAuditJsonPayload(raw);
  } else {
    loaded = await pgLoader({
      afterSeq: args.afterSeq,
      limit: args.limit,
      initialPrevHash: args.initialPrevHash,
      env,
    });
  }

  const output = verifyAuditRowsWithAnchor(loaded.rows, {
    initialPrevHash: args.initialPrevHash ?? loaded.initialPrevHash ?? GENESIS_PREV_HASH,
    anchoredAt: args.anchoredAt ?? loaded.anchoredAt ?? new Date().toISOString(),
    hmacSecret: args.hmacSecret ?? env.AUDIT_ANCHOR_HMAC_SECRET ?? null,
  });

  stdout(JSON.stringify(output));
  return { exitCode: output.ok ? 0 : 1, output };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const { exitCode } = await runVerifyAuditChainCli(process.argv.slice(2));
    process.exitCode = exitCode;
  } catch (err) {
    process.stderr.write(`${JSON.stringify({ ok: false, error: err instanceof Error ? err.message : String(err) })}\n`);
    process.exitCode = 1;
  }
}
