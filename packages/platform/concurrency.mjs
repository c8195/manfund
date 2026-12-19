/**
 * Optimistic concurrency (expectedVersion / If-Match) and soft-delete separated from purge (MF-162).
 */
export class VersionedBlobStore {
  constructor() {
    this.rows = new Map();
    this.blobs = new Map();
  }
  create(id, data, blobBytes) {
    this.rows.set(id, { id, version: 1, data, deletedAt: null, purgedAt: null });
    this.blobs.set(id, Buffer.from(blobBytes));
    return { ...this.rows.get(id) };
  }
  update(id, expectedVersion, newData) {
    const row = this.rows.get(id);
    if (!row || row.deletedAt) return { ok: false, status: 404, code: 'RESOURCE_NOT_FOUND' };
    if (expectedVersion !== row.version) {
      return { ok: false, status: 412, code: 'VERSION_CONFLICT', currentVersion: row.version };
    }
    row.version += 1;
    row.data = newData;
    return { ok: true, status: 200, record: { ...row } };
  }
  softDelete(id, expectedVersion, now = new Date().toISOString()) {
    const row = this.rows.get(id);
    if (!row) return { ok: false, status: 404, code: 'RESOURCE_NOT_FOUND' };
    if (expectedVersion !== row.version) return { ok: false, status: 412, code: 'VERSION_CONFLICT' };
    row.version += 1;
    row.deletedAt = now;
    return { ok: true, status: 200, record: { ...row } };
  }
  purgeBlob(id, now = new Date().toISOString()) {
    const row = this.rows.get(id);
    if (!row || !row.deletedAt) return { ok: false, status: 409, code: 'SOFT_DELETE_REQUIRED' };
    this.blobs.delete(id);
    row.purgedAt = now;
    return { ok: true, status: 200, tombstone: { ...row } };
  }
}
