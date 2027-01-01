import { createHash, createHmac, randomUUID } from 'node:crypto';

const GENESIS_PREV_HASH = '0'.repeat(64);

/**
 * Append-only hash-chained audit log (MF-164).
 * Entries are frozen and linked via prevHash -> entryHash.
 * Corrections append a new entry referencing correctsEventId.
 * Viewer reads are themselves audited.
 */
export class AppendOnlyAuditLog {
  #entries = [];

  #hash(entry) {
    return createHash('sha256').update(JSON.stringify(entry)).digest('hex');
  }

  append({ actorId, scope, action, result, reason, correctsEventId = null, at = new Date().toISOString() }) {
    const prevHash = this.#entries.length ? this.#entries[this.#entries.length - 1].entryHash : GENESIS_PREV_HASH;
    const id = randomUUID();
    const core = { id, seq: this.#entries.length + 1, actorId, scope, action, result, reason, correctsEventId, at, prevHash };
    const entryHash = this.#hash(core);
    const frozen = Object.freeze({ ...core, entryHash });
    this.#entries.push(frozen);
    return frozen;
  }

  edit() {
    throw new Error('AUDIT_LOG_APPEND_ONLY');
  }

  delete() {
    throw new Error('AUDIT_LOG_APPEND_ONLY');
  }

  readAll({ viewerId, scope = 'audit-viewer' }) {
    this.append({ actorId: viewerId, scope, action: 'audit.viewer.read', result: 'ALLOW', reason: 'authorized inspection' });
    return this.#entries.map(e => ({ ...e }));
  }

  verifyIntegrity() {
    let expectedPrev = GENESIS_PREV_HASH;
    for (let i = 0; i < this.#entries.length; i++) {
      const { entryHash, ...core } = this.#entries[i];
      if (core.prevHash !== expectedPrev) return { ok: false, brokenAtSeq: i + 1 };
      if (this.#hash(core) !== entryHash) return { ok: false, brokenAtSeq: i + 1 };
      expectedPrev = entryHash;
    }
    return { ok: true, count: this.#entries.length, tipHash: expectedPrev };
  }
}

/**
 * Computes the SHA-256 entry hash matching `mf_engagements.append_audit`
 * (`db/migrations/0031_b07_offers_onboarding.sql:317`).
 */
export function computePgAuditEntryHash(row) {
  if (!row || typeof row !== 'object') {
    throw new Error('INVALID_AUDIT_ROW');
  }
  const id = String(row.id ?? '');
  const rawActor = row.actor_id ?? row.actorId;
  const actor = rawActor === null || rawActor === undefined ? 'unknown' : String(rawActor);
  const scope = String(row.scope ?? '');
  const action = String(row.action ?? '');
  const rawResult = row.result;
  const result = rawResult === null || rawResult === undefined ? 'DENY' : String(rawResult);
  const reason = String(row.reason ?? '').slice(0, 400);
  const rawPrev = row.prev_hash ?? row.prevHash;
  const prevHash = rawPrev === null || rawPrev === undefined ? GENESIS_PREV_HASH : String(rawPrev);

  const preimage = `${id}|${actor}|${scope}|${action}|${result}|${reason}|${prevHash}`;
  return createHash('sha256').update(preimage, 'utf8').digest('hex');
}

/**
 * Verifies an ordered array of `mf_platform.audit_event` rows against
 * `mf_engagements.append_audit` SHA-256 chaining rules.
 */
export function verifyPgAuditChain(rows, { initialPrevHash = GENESIS_PREV_HASH } = {}) {
  if (!Array.isArray(rows)) {
    throw new Error('INVALID_AUDIT_ROWS');
  }
  const startPrev = String(initialPrevHash ?? GENESIS_PREV_HASH);
  if (rows.length === 0) {
    return {
      ok: true,
      count: 0,
      firstSeq: null,
      lastSeq: null,
      tipHash: startPrev,
    };
  }

  let expectedPrev = startPrev;
  let firstSeq = null;
  let lastSeq = null;
  let prevSeq = null;

  for (let i = 0; i < rows.length; i += 1) {
    const row = rows[i];
    if (!row || typeof row !== 'object') {
      return {
        ok: false,
        count: i,
        firstSeq,
        lastSeq,
        tipHash: expectedPrev,
        brokenAtSeq: i + 1,
        index: i,
        reason: 'INVALID_AUDIT_ROW',
      };
    }

    const hasSeq = row.seq !== undefined && row.seq !== null && String(row.seq).trim() !== '';
    const seq = hasSeq ? Number(row.seq) : i + 1;
    if (!Number.isFinite(seq)) {
      return {
        ok: false,
        count: i,
        firstSeq,
        lastSeq,
        tipHash: expectedPrev,
        brokenAtSeq: i + 1,
        index: i,
        reason: 'INVALID_SEQ',
      };
    }
    if (i === 0) {
      firstSeq = seq;
    } else if (hasSeq && prevSeq !== null && seq <= prevSeq) {
      return {
        ok: false,
        count: i,
        firstSeq,
        lastSeq,
        tipHash: expectedPrev,
        brokenAtSeq: seq,
        index: i,
        reason: 'SEQ_OUT_OF_ORDER',
      };
    }

    const rowPrevHash = String(row.prev_hash ?? row.prevHash ?? '');
    const rowEntryHash = String(row.entry_hash ?? row.entryHash ?? '');

    if (rowPrevHash !== expectedPrev) {
      return {
        ok: false,
        count: i,
        firstSeq,
        lastSeq,
        tipHash: expectedPrev,
        brokenAtSeq: seq,
        index: i,
        reason: 'PREV_HASH_MISMATCH',
      };
    }

    const computed = computePgAuditEntryHash({ ...row, prev_hash: rowPrevHash });
    if (computed !== rowEntryHash) {
      return {
        ok: false,
        count: i,
        firstSeq,
        lastSeq,
        tipHash: expectedPrev,
        brokenAtSeq: seq,
        index: i,
        reason: 'ENTRY_HASH_MISMATCH',
      };
    }

    expectedPrev = rowEntryHash;
    lastSeq = seq;
    prevSeq = seq;
  }

  return {
    ok: true,
    count: rows.length,
    firstSeq,
    lastSeq,
    tipHash: expectedPrev,
  };
}

/**
 * Computes a deterministic anchor digest (HMAC-SHA256 when `hmacSecret` is provided,
 * otherwise SHA-256) over an audit chain checkpoint summary (#89).
 */
export function computeAuditAnchorDigest({
  firstSeq = null,
  lastSeq = null,
  count = 0,
  tipHash = GENESIS_PREV_HASH,
  anchoredAt = new Date().toISOString(),
  hmacSecret = null,
} = {}) {
  const normFirst = firstSeq === null || firstSeq === undefined ? '' : String(firstSeq);
  const normLast = lastSeq === null || lastSeq === undefined ? '' : String(lastSeq);
  const normCount = Number.isFinite(Number(count)) ? Math.trunc(Number(count)) : 0;
  const normTip = String(tipHash ?? GENESIS_PREV_HASH);
  const normAt = anchoredAt instanceof Date ? anchoredAt.toISOString() : String(anchoredAt ?? '');
  const payload = `v1|${normFirst}|${normLast}|${normCount}|${normTip}|${normAt}`;

  const hasSecret =
    (Buffer.isBuffer(hmacSecret) && hmacSecret.length > 0) ||
    (typeof hmacSecret === 'string' && hmacSecret.length > 0);

  if (hasSecret) {
    return createHmac('sha256', hmacSecret).update(payload, 'utf8').digest('hex');
  }
  return createHash('sha256').update(payload, 'utf8').digest('hex');
}
