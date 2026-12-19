import { createHash, randomUUID } from 'node:crypto';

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
    const prevHash = this.#entries.length ? this.#entries[this.#entries.length - 1].entryHash : '0'.repeat(64);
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
    let expectedPrev = '0'.repeat(64);
    for (let i = 0; i < this.#entries.length; i++) {
      const { entryHash, ...core } = this.#entries[i];
      if (core.prevHash !== expectedPrev) return { ok: false, brokenAtSeq: i + 1 };
      if (this.#hash(core) !== entryHash) return { ok: false, brokenAtSeq: i + 1 };
      expectedPrev = entryHash;
    }
    return { ok: true, count: this.#entries.length, tipHash: expectedPrev };
  }
}
