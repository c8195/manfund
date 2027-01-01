import assert from 'node:assert/strict';
import test from 'node:test';
import {
  INQUIRY_DRAFT_TTL_MS,
  LEGACY_INQUIRY_DRAFT_PREFIX,
  MAX_INQUIRY_DRAFT_LENGTH,
  isLegacyInquiryDraftKey,
  makeInquiryDraftKey,
  parseInquiryDraftRecord,
  purgeDraftOnAuthFailure,
  readInquiryDraft,
  removeInquiryDraft,
  resolveDraftStorageEvent,
  saveInquiryDraft,
  shouldClearDraftRecordAfterSend,
} from './inquiry-drafts.ts';

const ACCT_A = '11111111-1111-4111-8111-111111111111';
const ACCT_B = '22222222-2222-4222-8222-222222222222';
const DELEGATE_D = '33333333-3333-4333-8333-333333333333';
const APP_X = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const APP_Y = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

function createMemoryStorage() {
  const data = new Map();
  return {
    data,
    getItem(k) { return data.has(k) ? data.get(k) : null; },
    setItem(k, v) { data.set(k, String(v)); },
    removeItem(k) { data.delete(k); },
  };
}

test('J02: applicant A draft is isolated from owner B on same app and recovered only after fresh auth', () => {
  const storage = createMemoryStorage();
  const now = 1_700_000_000_000;

  const savedA = saveInquiryDraft(storage, {
    accountId: ACCT_A,
    applicationId: APP_X,
    authorized: true,
    text: 'Private draft A',
    baseVersion: 0,
    now,
  });
  assert.equal(savedA.ok, true);
  assert.equal(savedA.record?.version, 1);
  assert.equal(savedA.record?.ownerId, ACCT_A);
  assert.equal(savedA.record?.applicationId, APP_X);
  assert.equal(savedA.record?.expiresAt, now + INQUIRY_DRAFT_TTL_MS);

  // Keys are strictly partitioned by (accountId, applicationId) and disjoint from legacy keys.
  const keyA = makeInquiryDraftKey(ACCT_A, APP_X);
  const keyB = makeInquiryDraftKey(ACCT_B, APP_X);
  assert.ok(keyA && keyB);
  assert.notEqual(keyA, keyB);
  assert.equal(isLegacyInquiryDraftKey(keyA), false);
  assert.equal(isLegacyInquiryDraftKey(keyB), false);

  // Owner B opens the same application in the same browser -> sees nothing.
  const readB = readInquiryDraft(storage, {
    accountId: ACCT_B,
    applicationId: APP_X,
    authorized: true,
    now: now + 1000,
  });
  assert.deepEqual(readB, { status: 'missing' });

  // Owner B saving their own draft never touches A's draft.
  const savedB = saveInquiryDraft(storage, {
    accountId: ACCT_B,
    applicationId: APP_X,
    authorized: true,
    text: 'Owner B draft',
    baseVersion: 0,
    now: now + 2000,
  });
  assert.equal(savedB.ok, true);
  assert.equal(savedB.record?.text, 'Owner B draft');

  // Unauthenticated / pre-auth A cannot recover before fresh authorization.
  assert.deepEqual(
    readInquiryDraft(storage, {
      accountId: ACCT_A,
      applicationId: APP_X,
      authorized: false,
      now: now + 3000,
    }),
    { status: 'unauthorized' },
  );

  // After fresh authorization (e.g. HTTP 200), A recovers their exact draft.
  const recoveredA = readInquiryDraft(storage, {
    accountId: ACCT_A,
    applicationId: APP_X,
    authorized: true,
    now: now + 4000,
  });
  assert.equal(recoveredA.status, 'ok');
  assert.equal(recoveredA.record.text, 'Private draft A');
  assert.equal(recoveredA.record.version, 1);

  // Different application for same account A is isolated.
  assert.deepEqual(
    readInquiryDraft(storage, {
      accountId: ACCT_A,
      applicationId: APP_Y,
      authorized: true,
      now: now + 4000,
    }),
    { status: 'missing' },
  );
});

test('J02: legacy ambiguous drafts are never read, migrated, or deleted by any user', () => {
  const storage = createMemoryStorage();
  const legacyKey = `${LEGACY_INQUIRY_DRAFT_PREFIX}${APP_X}`;
  storage.setItem(legacyKey, 'Ambiguous legacy draft from unknown user');
  assert.equal(isLegacyInquiryDraftKey(legacyKey), true);

  // Neither A nor B reads or migrates legacy draft.
  assert.deepEqual(
    readInquiryDraft(storage, { accountId: ACCT_A, applicationId: APP_X, authorized: true }),
    { status: 'missing' },
  );
  assert.deepEqual(
    readInquiryDraft(storage, { accountId: ACCT_B, applicationId: APP_X, authorized: true }),
    { status: 'missing' },
  );
  assert.equal(storage.getItem(legacyKey), 'Ambiguous legacy draft from unknown user');

  // Saving & removing A's v2 draft leaves legacy key untouched.
  saveInquiryDraft(storage, {
    accountId: ACCT_A,
    applicationId: APP_X,
    authorized: true,
    text: 'Fresh v2 draft',
    baseVersion: 0,
  });
  removeInquiryDraft(storage, { accountId: ACCT_A, applicationId: APP_X });
  assert.equal(storage.getItem(legacyKey), 'Ambiguous legacy draft from unknown user');

  // Storage event for legacy key is ignored completely.
  assert.deepEqual(
    resolveDraftStorageEvent(
      { key: legacyKey, newValue: 'Legacy edit', oldValue: null },
      { accountId: ACCT_A, applicationId: APP_X, authorized: true, currentText: 'My draft', currentVersion: 1 },
    ),
    { action: 'ignore' },
  );
});

test('J02: revoked delegate (403) purges draft; expired session (401) preserves for fresh re-auth', () => {
  const storage = createMemoryStorage();
  saveInquiryDraft(storage, {
    accountId: ACCT_A,
    applicationId: APP_X,
    authorized: true,
    text: 'Applicant A draft',
    baseVersion: 0,
  });
  saveInquiryDraft(storage, {
    accountId: DELEGATE_D,
    applicationId: APP_X,
    authorized: true,
    text: 'Delegate D draft',
    baseVersion: 0,
  });

  // 401 on A preserves A's draft (awaiting fresh auth).
  assert.equal(purgeDraftOnAuthFailure(storage, { accountId: ACCT_A, applicationId: APP_X, status: 401 }), false);
  assert.equal(
    readInquiryDraft(storage, { accountId: ACCT_A, applicationId: APP_X, authorized: true }).status,
    'ok',
  );

  // 403 on revoked delegate D purges D's draft without affecting A's draft.
  assert.equal(purgeDraftOnAuthFailure(storage, { accountId: DELEGATE_D, applicationId: APP_X, status: 403 }), true);
  assert.deepEqual(
    readInquiryDraft(storage, { accountId: DELEGATE_D, applicationId: APP_X, authorized: true }),
    { status: 'missing' },
  );
  assert.equal(
    readInquiryDraft(storage, { accountId: ACCT_A, applicationId: APP_X, authorized: true }).status,
    'ok',
  );

  // Unauthorized delegate cannot write new drafts.
  assert.deepEqual(
    saveInquiryDraft(storage, {
      accountId: DELEGATE_D,
      applicationId: APP_X,
      authorized: false,
      text: 'Should be blocked',
      baseVersion: 0,
    }),
    { ok: false, reason: 'unauthorized' },
  );
});

test('J02: storage disabled / SecurityError / QuotaExceededError degrade gracefully without throwing', () => {
  const throwingStorage = {
    getItem() { throw new DOMException('Blocked', 'SecurityError'); },
    setItem() { throw new DOMException('Quota exceeded', 'QuotaExceededError'); },
    removeItem() { throw new DOMException('Blocked', 'SecurityError'); },
  };
  assert.deepEqual(
    readInquiryDraft(null, { accountId: ACCT_A, applicationId: APP_X, authorized: true }),
    { status: 'unavailable' },
  );
  assert.deepEqual(
    readInquiryDraft(throwingStorage, { accountId: ACCT_A, applicationId: APP_X, authorized: true }),
    { status: 'unavailable' },
  );
  assert.deepEqual(
    saveInquiryDraft(null, { accountId: ACCT_A, applicationId: APP_X, authorized: true, text: 'Hi', baseVersion: 0 }),
    { ok: false, reason: 'storage_unavailable' },
  );
  assert.deepEqual(
    saveInquiryDraft(throwingStorage, { accountId: ACCT_A, applicationId: APP_X, authorized: true, text: 'Hi', baseVersion: 0 }),
    { ok: false, reason: 'storage_unavailable' },
  );
  assert.equal(removeInquiryDraft(throwingStorage, { accountId: ACCT_A, applicationId: APP_X }), false);
});

test('J02: cross-tab conflict detection uses live text (no stale closure) and handles removal/clear events', () => {
  const storage = createMemoryStorage();
  const keyA = makeInquiryDraftKey(ACCT_A, APP_X);
  const now = 1_700_000_000_000;
  const v2 = JSON.stringify({
    schemaVersion: 2,
    ownerId: ACCT_A,
    applicationId: APP_X,
    text: 'Same text',
    version: 2,
    updatedAt: now,
    expiresAt: now + 60_000,
  });

  // Identical live text -> sync version, NO false-positive conflict.
  assert.deepEqual(
    resolveDraftStorageEvent(
      { key: keyA, newValue: v2, oldValue: null },
      { accountId: ACCT_A, applicationId: APP_X, authorized: true, currentText: 'Same text', currentVersion: 1, now },
    ),
    { action: 'sync_version', nextVersion: 2 },
  );

  // Different live text -> modified conflict with remote details.
  assert.deepEqual(
    resolveDraftStorageEvent(
      { key: keyA, newValue: v2, oldValue: null },
      { accountId: ACCT_A, applicationId: APP_X, authorized: true, currentText: 'Local edit', currentVersion: 1, now },
    ),
    {
      action: 'conflict',
      conflict: { kind: 'modified', remoteText: 'Same text', remoteVersion: 2, remoteUpdatedAt: now },
    },
  );

  // Removal event while local text is non-empty -> explicit removed conflict (not ignored!).
  assert.deepEqual(
    resolveDraftStorageEvent(
      { key: keyA, newValue: null, oldValue: v2 },
      { accountId: ACCT_A, applicationId: APP_X, authorized: true, currentText: 'Unsent local text', currentVersion: 1, now },
    ),
    {
      action: 'conflict',
      conflict: { kind: 'removed', remoteText: null, remoteVersion: null, remoteUpdatedAt: null },
    },
  );

  // Removal event when composer is empty -> clear cleanly and reset version to 0.
  assert.deepEqual(
    resolveDraftStorageEvent(
      { key: keyA, newValue: null, oldValue: v2 },
      { accountId: ACCT_A, applicationId: APP_X, authorized: true, currentText: '', currentVersion: 2, now },
    ),
    { action: 'clear', nextVersion: 0 },
  );

  // storage.clear() fires key === null, newValue === null.
  assert.deepEqual(
    resolveDraftStorageEvent(
      { key: null, newValue: null, oldValue: null },
      { accountId: ACCT_A, applicationId: APP_X, authorized: true, currentText: 'Draft in progress', currentVersion: 1, now },
    ),
    {
      action: 'conflict',
      conflict: { kind: 'removed', remoteText: null, remoteVersion: null, remoteUpdatedAt: null },
    },
  );

  // Events for another user's key or unauthorized tab are ignored.
  assert.deepEqual(
    resolveDraftStorageEvent(
      { key: makeInquiryDraftKey(ACCT_B, APP_X), newValue: null, oldValue: null },
      { accountId: ACCT_A, applicationId: APP_X, authorized: true, currentText: 'A draft', currentVersion: 1, now },
    ),
    { action: 'ignore' },
  );
  assert.deepEqual(
    resolveDraftStorageEvent(
      { key: keyA, newValue: v2, oldValue: null },
      { accountId: ACCT_A, applicationId: APP_X, authorized: false, currentText: 'A draft', currentVersion: 1, now },
    ),
    { action: 'ignore' },
  );

  // Empty storage write check via saveInquiryDraft prevents silently overwriting newer remote version.
  storage.setItem(keyA, v2);
  const staleWrite = saveInquiryDraft(storage, {
    accountId: ACCT_A,
    applicationId: APP_X,
    authorized: true,
    text: 'Stale tab 1 edit',
    baseVersion: 1,
    now,
  });
  assert.equal(staleWrite.ok, false);
  assert.equal(staleWrite.reason, 'conflict');
  assert.equal(staleWrite.conflict?.kind, 'modified');
  assert.equal(staleWrite.conflict?.remoteVersion, 2);
  assert.equal(staleWrite.conflict?.remoteText, 'Same text');

  // Explicit force overwrite adopts remote version and increments to v3.
  const forced = saveInquiryDraft(storage, {
    accountId: ACCT_A,
    applicationId: APP_X,
    authorized: true,
    text: 'Resolved keep mine',
    baseVersion: 2,
    force: true,
    now: now + 100,
  });
  assert.equal(forced.ok, true);
  assert.equal(forced.record?.version, 3);
  assert.equal(forced.record?.text, 'Resolved keep mine');

  // Stale write after another tab deleted the record raises 'removed' conflict.
  removeInquiryDraft(storage, { accountId: ACCT_A, applicationId: APP_X });
  const writeAfterDelete = saveInquiryDraft(storage, {
    accountId: ACCT_A,
    applicationId: APP_X,
    authorized: true,
    text: 'Typing on deleted draft',
    baseVersion: 3,
    now: now + 200,
  });
  assert.equal(writeAfterDelete.ok, false);
  assert.equal(writeAfterDelete.reason, 'conflict');
  assert.equal(writeAfterDelete.conflict?.kind, 'removed');
});

test('J02: expiry, tampered owner/resource, extra sensitive fields, and overlong text are rejected and purged', () => {
  const storage = createMemoryStorage();
  const now = 1_700_000_000_000;
  const keyA = makeInquiryDraftKey(ACCT_A, APP_X);

  // Expired record is rejected and removed.
  storage.setItem(keyA, JSON.stringify({
    schemaVersion: 2,
    ownerId: ACCT_A,
    applicationId: APP_X,
    text: 'Old expired draft',
    version: 1,
    updatedAt: now - 10_000,
    expiresAt: now - 1,
  }));
  assert.deepEqual(
    readInquiryDraft(storage, { accountId: ACCT_A, applicationId: APP_X, authorized: true, now }),
    { status: 'expired' },
  );
  assert.equal(storage.getItem(keyA), null);

  // Owner mismatch inside A's key is rejected and removed.
  storage.setItem(keyA, JSON.stringify({
    schemaVersion: 2,
    ownerId: ACCT_B,
    applicationId: APP_X,
    text: 'Spoofed owner B draft',
    version: 1,
    updatedAt: now,
    expiresAt: now + 60_000,
  }));
  assert.deepEqual(
    readInquiryDraft(storage, { accountId: ACCT_A, applicationId: APP_X, authorized: true, now }),
    { status: 'owner_mismatch' },
  );
  assert.equal(storage.getItem(keyA), null);

  // Resource mismatch inside app X key is rejected and removed.
  storage.setItem(keyA, JSON.stringify({
    schemaVersion: 2,
    ownerId: ACCT_A,
    applicationId: APP_Y,
    text: 'Wrong app draft',
    version: 1,
    updatedAt: now,
    expiresAt: now + 60_000,
  }));
  assert.deepEqual(
    readInquiryDraft(storage, { accountId: ACCT_A, applicationId: APP_X, authorized: true, now }),
    { status: 'resource_mismatch' },
  );
  assert.equal(storage.getItem(keyA), null);

  // Extra unexpected fields (e.g. injected evidence / email / notes) are rejected.
  const withExtra = JSON.stringify({
    schemaVersion: 2,
    ownerId: ACCT_A,
    applicationId: APP_X,
    text: 'Draft',
    version: 1,
    updatedAt: now,
    expiresAt: now + 60_000,
    coverNote: 'Sensitive evidence must not live here',
  });
  assert.deepEqual(parseInquiryDraftRecord(withExtra, { accountId: ACCT_A, applicationId: APP_X, now }), {
    status: 'invalid',
  });

  // Overlong text is rejected on save.
  assert.deepEqual(
    saveInquiryDraft(storage, {
      accountId: ACCT_A,
      applicationId: APP_X,
      authorized: true,
      text: 'x'.repeat(MAX_INQUIRY_DRAFT_LENGTH + 1),
      baseVersion: 0,
      now,
    }),
    { ok: false, reason: 'invalid_text' },
  );
});

test('J02+J01: send-ack draft clearing checks version, revision, and stored text', () => {
  const now = 1_700_000_000_000;
  const storage = createMemoryStorage();
  const saved = saveInquiryDraft(storage, {
    accountId: ACCT_A,
    applicationId: APP_X,
    authorized: true,
    text: '  Message A  ',
    baseVersion: 0,
    now,
  });
  assert.equal(saved.ok, true);

  const storedV1 = readInquiryDraft(storage, { accountId: ACCT_A, applicationId: APP_X, authorized: true, now });
  assert.equal(
    shouldClearDraftRecordAfterSend({
      currentRevision: 1,
      sentRevision: 1,
      sentDraftVersion: saved.record.version,
      storedResult: storedV1,
      sentRawValue: '  Message A  ',
    }),
    true,
  );

  // Another tab replaced the draft and later re-saved identical text at v3 -> do NOT wipe v3!
  saveInquiryDraft(storage, { accountId: ACCT_A, applicationId: APP_X, authorized: true, text: 'Temp', baseVersion: 1, force: true, now: now + 100 });
  const savedV3 = saveInquiryDraft(storage, { accountId: ACCT_A, applicationId: APP_X, authorized: true, text: '  Message A  ', baseVersion: 2, force: true, now: now + 200 });
  assert.equal(savedV3.ok, true);
  assert.equal(savedV3.record?.version, 3);
  const storedV3 = readInquiryDraft(storage, { accountId: ACCT_A, applicationId: APP_X, authorized: true, now: now + 200 });
  assert.equal(
    shouldClearDraftRecordAfterSend({
      currentRevision: 1,
      sentRevision: 1,
      sentDraftVersion: 1,
      storedResult: storedV3,
      sentRawValue: '  Message A  ',
    }),
    false,
  );

  // Send with no owned persisted draft version (sentDraftVersion: null) must NOT wipe another tab's draft.
  assert.equal(
    shouldClearDraftRecordAfterSend({
      currentRevision: 1,
      sentRevision: 1,
      sentDraftVersion: null,
      storedResult: storedV3,
      sentRawValue: '  Message A  ',
    }),
    false,
  );
});

test('J02 review regressions: strict parse bounds, monotonic non-rewind after expiry, and OCC keep-edit', () => {
  const storage = createMemoryStorage();
  const now = 1_700_000_000_000;
  const keyA = makeInquiryDraftKey(ACCT_A, APP_X);

  // Empty text, zero-TTL, and unsafe integer version are rejected.
  assert.deepEqual(
    parseInquiryDraftRecord(JSON.stringify({
      schemaVersion: 2,
      ownerId: ACCT_A,
      applicationId: APP_X,
      text: '',
      version: 1,
      updatedAt: now,
      expiresAt: now + 60_000,
    }), { accountId: ACCT_A, applicationId: APP_X, now }),
    { status: 'invalid' },
  );
  assert.deepEqual(
    parseInquiryDraftRecord(JSON.stringify({
      schemaVersion: 2,
      ownerId: ACCT_A,
      applicationId: APP_X,
      text: 'Zero TTL',
      version: 1,
      updatedAt: now,
      expiresAt: now,
    }), { accountId: ACCT_A, applicationId: APP_X, now }),
    { status: 'invalid' },
  );
  assert.deepEqual(
    parseInquiryDraftRecord(JSON.stringify({
      schemaVersion: 2,
      ownerId: ACCT_A,
      applicationId: APP_X,
      text: 'Unsafe version',
      version: Number.MAX_SAFE_INTEGER + 1,
      updatedAt: now,
      expiresAt: now + 60_000,
    }), { accountId: ACCT_A, applicationId: APP_X, now }),
    { status: 'invalid' },
  );

  // Expired record overwritten from baseVersion 2 does NOT rewind to v1 (writes v3).
  storage.setItem(keyA, JSON.stringify({
    schemaVersion: 2,
    ownerId: ACCT_A,
    applicationId: APP_X,
    text: 'Expired v2',
    version: 2,
    updatedAt: now - 10_000,
    expiresAt: now - 1,
  }));
  const afterExpiry = saveInquiryDraft(storage, {
    accountId: ACCT_A,
    applicationId: APP_X,
    authorized: true,
    text: 'Fresh after expiry',
    baseVersion: 2,
    ttlMs: -5,
    now,
  });
  assert.equal(afterExpiry.ok, true);
  assert.equal(afterExpiry.record?.version, 3);
  assert.equal(afterExpiry.record?.expiresAt, now + INQUIRY_DRAFT_TTL_MS);

  // OCC keep-edit acknowledging v2 must conflict if another tab moved storage to v3.
  storage.setItem(keyA, JSON.stringify({
    schemaVersion: 2,
    ownerId: ACCT_A,
    applicationId: APP_X,
    text: 'Tab 2 moved to v3',
    version: 3,
    updatedAt: now + 100,
    expiresAt: now + 60_000,
  }));
  const keepEditStale = saveInquiryDraft(storage, {
    accountId: ACCT_A,
    applicationId: APP_X,
    authorized: true,
    text: 'Tab 1 edit against v2',
    baseVersion: 2,
    now: now + 200,
  });
  assert.equal(keepEditStale.ok, false);
  assert.equal(keepEditStale.reason, 'conflict');
  assert.equal(keepEditStale.conflict?.remoteVersion, 3);
  assert.equal(keepEditStale.conflict?.remoteText, 'Tab 2 moved to v3');

  // Re-submitting against the newly seen v3 succeeds as v4.
  const keepEditFresh = saveInquiryDraft(storage, {
    accountId: ACCT_A,
    applicationId: APP_X,
    authorized: true,
    text: 'Tab 1 edit against v3',
    baseVersion: 3,
    now: now + 300,
  });
  assert.equal(keepEditFresh.ok, true);
  assert.equal(keepEditFresh.record?.version, 4);
});
