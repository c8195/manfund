import test from 'node:test';
import assert from 'node:assert/strict';
import { VersionedBlobStore } from './concurrency.mjs';

test('AT-MF-162 only one concurrent edit reaches v5; purge deletes blob while tombstone remains', () => {
  const store = new VersionedBlobStore();
  store.create('doc_1', 'd1', 'synthetic-bytes');
  assert.equal(store.update('doc_1', 1, 'd2').record.version, 2);
  assert.equal(store.update('doc_1', 2, 'd3').record.version, 3);
  assert.equal(store.update('doc_1', 3, 'd4').record.version, 4);

  const editA = store.update('doc_1', 4, 'd5-a');
  const editB = store.update('doc_1', 4, 'd5-b');
  assert.equal(editA.ok, true);
  assert.equal(editA.record.version, 5);
  assert.equal(editB.ok, false);
  assert.equal(editB.status, 412);
  assert.equal(store.rows.get('doc_1').data, 'd5-a');

  // Cannot purge before soft-delete
  assert.equal(store.purgeBlob('doc_1').status, 409);

  const del = store.softDelete('doc_1', 5);
  assert.equal(del.ok, true);
  assert.ok(store.blobs.has('doc_1'));

  const purge = store.purgeBlob('doc_1');
  assert.equal(purge.ok, true);
  assert.equal(store.blobs.has('doc_1'), false);
  assert.ok(store.rows.get('doc_1').deletedAt);
  assert.ok(store.rows.get('doc_1').purgedAt);
});
