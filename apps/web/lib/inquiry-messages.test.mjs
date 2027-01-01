import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import {
  acknowledgePendingMessage,
  createPendingInquiryMessage,
  editFailedMessageAsNewIntent,
  enqueuePendingMessage,
  makePendingMessageKey,
  markPendingMessageFailed,
  mergeAcknowledgedMessages,
  mergeServerMessage,
  preparePendingRetry,
  pruneReconciledPending,
  reconcileInquiryMessages,
  shouldClearPersistedDraft,
  validateMessageAck,
} from './inquiry-messages.ts';

const ACCT_A = '11111111-1111-4111-8111-111111111111';
const ACCT_B = '22222222-2222-4222-8222-222222222222';
const APP_1 = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const APP_2 = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

test('J01: hold A, submit B, resolve B then A, fail and retry A preserves distinct IDs and exact body', () => {
  let pending = {};
  let serverMessages = [];

  const itemA = createPendingInquiryMessage({
    accountId: ACCT_A,
    applicationId: APP_1,
    rawDraftValue: '  Message A  ',
    draftRevision: 1,
    createdAt: 1000,
  });
  pending = enqueuePendingMessage(pending, itemA);

  const itemB = createPendingInquiryMessage({
    accountId: ACCT_A,
    applicationId: APP_1,
    rawDraftValue: 'Message B',
    draftRevision: 2,
    createdAt: 1001,
  });
  pending = enqueuePendingMessage(pending, itemB);

  // A and B must have distinct UUIDv4 requestIds and distinct scoped keys.
  assert.notEqual(itemA.requestId, itemB.requestId);
  assert.notEqual(itemA.key, itemB.key);
  assert.equal(Object.isFrozen(itemA), true);
  assert.equal(Object.isFrozen(itemB), true);
  assert.equal(itemA.body, 'Message A');

  // Both appear optimistically in thread while in flight.
  let view = reconcileInquiryMessages({
    serverMessages,
    pending,
    accountId: ACCT_A,
    applicationId: APP_1,
  });
  assert.deepEqual(view.map((m) => [m.id, m.body, m.pending]), [
    [itemA.requestId, 'Message A', true],
    [itemB.requestId, 'Message B', true],
  ]);

  // B resolves first; A remains pending intact.
  const ackB = {
    id: itemB.requestId,
    applicationId: APP_1,
    senderId: ACCT_A,
    body: 'Message B',
    mine: true,
    createdAt: 1010,
    deliveredAt: 1010,
    readAt: null,
  };
  pending = acknowledgePendingMessage(pending, itemB.key, ackB);
  serverMessages = mergeServerMessage(serverMessages, ackB);

  view = reconcileInquiryMessages({ serverMessages, pending, accountId: ACCT_A, applicationId: APP_1 });
  assert.equal(view.length, 2);
  assert.equal(view.find((m) => m.id === itemB.requestId)?.pending, false);
  assert.equal(view.find((m) => m.id === itemA.requestId)?.pending, true);

  // A fails transiently; retry keeps A's exact requestId and exact trimmed body.
  pending = markPendingMessageFailed(pending, itemA.key, 'Temporary outage');
  assert.equal(pending[itemA.key].status, 'failed');
  assert.equal(pending[itemA.key].attempt, 1);

  const retry = preparePendingRetry(pending, itemA.key);
  assert.ok(retry);
  assert.equal(retry.item.requestId, itemA.requestId);
  assert.equal(retry.item.body, 'Message A');
  assert.equal(retry.item.attempt, 2);
  assert.equal(retry.item.status, 'pending');
  pending = retry.map;

  // Duplicate concurrent retry while A is in flight is blocked.
  assert.equal(preparePendingRetry(pending, itemA.key), null);

  // A retry succeeds and reconciles cleanly with server messages.
  const ackA = {
    id: itemA.requestId,
    applicationId: APP_1,
    senderId: ACCT_A,
    body: 'Message A',
    mine: true,
    createdAt: 1020,
    deliveredAt: 1020,
    readAt: null,
  };
  pending = acknowledgePendingMessage(pending, itemA.key, ackA);
  serverMessages = mergeServerMessage(serverMessages, ackA);

  assert.equal(Object.keys(pending).length, 0);
  view = reconcileInquiryMessages({ serverMessages, pending, accountId: ACCT_A, applicationId: APP_1 });
  assert.deepEqual(view.map((m) => [m.id, m.body, m.pending, m.failed]), [
    [itemB.requestId, 'Message B', false, false],
    [itemA.requestId, 'Message A', false, false],
  ]);
});

test('J01: rejects reusing an existing requestId with a different body or mismatched ack ID', () => {
  const reqId = randomUUID();
  const itemA = createPendingInquiryMessage({
    accountId: ACCT_A,
    applicationId: APP_1,
    rawDraftValue: 'Original A',
    draftRevision: 1,
    requestId: reqId,
  });
  const pending = enqueuePendingMessage({}, itemA);

  const conflictingB = createPendingInquiryMessage({
    accountId: ACCT_A,
    applicationId: APP_1,
    rawDraftValue: 'Mutated B',
    draftRevision: 2,
    requestId: reqId,
  });
  assert.throws(() => enqueuePendingMessage(pending, conflictingB), /PENDING_REQUEST_BODY_CONFLICT/);

  // Re-enqueueing identical item is idempotent and returns same reference.
  assert.equal(enqueuePendingMessage(pending, itemA), pending);

  // Mismatched server ack ID must not silently drop pending item.
  assert.throws(
    () =>
      acknowledgePendingMessage(pending, itemA.key, {
        id: randomUUID(),
        applicationId: APP_1,
        senderId: ACCT_A,
        body: 'Original A',
        mine: true,
        createdAt: 2000,
      }),
    /MESSAGE_ACK_ID_MISMATCH/,
  );

  // Mismatched application ID must also reject.
  assert.throws(
    () =>
      acknowledgePendingMessage(pending, itemA.key, {
        id: reqId,
        applicationId: APP_2,
        senderId: ACCT_A,
        body: 'Original A',
        mine: true,
        createdAt: 2000,
      }),
    /MESSAGE_ACK_ID_MISMATCH/,
  );
});

test('J01: changing failed text is a new intent with a brand-new requestId', () => {
  const itemA = createPendingInquiryMessage({
    accountId: ACCT_A,
    applicationId: APP_1,
    rawDraftValue: 'Initial wording',
    draftRevision: 1,
  });
  let pending = enqueuePendingMessage({}, itemA);
  pending = markPendingMessageFailed(pending, itemA.key, 'Offline');

  const edit = editFailedMessageAsNewIntent(pending, itemA.key);
  assert.ok(edit);
  assert.equal(edit.body, 'Initial wording');
  assert.equal(Object.keys(edit.map).length, 0);

  const itemNew = createPendingInquiryMessage({
    accountId: ACCT_A,
    applicationId: APP_1,
    rawDraftValue: 'Revised wording',
    draftRevision: 2,
  });
  assert.notEqual(itemNew.requestId, itemA.requestId);
  assert.notEqual(itemNew.key, itemA.key);

  // Editing an in-flight (non-failed) item is rejected.
  const active = enqueuePendingMessage({}, itemNew);
  assert.equal(editFailedMessageAsNewIntent(active, itemNew.key), null);
});

test('J01: draft clearing requires matching revision AND stored value so replies never wipe newer drafts', () => {
  // Exact match: safe to clear.
  assert.equal(
    shouldClearPersistedDraft({
      currentRevision: 1,
      sentRevision: 1,
      currentStoredValue: '  Message A  ',
      sentRawValue: '  Message A  ',
    }),
    true,
  );
  // Newer draft typed while A was in flight.
  assert.equal(
    shouldClearPersistedDraft({
      currentRevision: 2,
      sentRevision: 1,
      currentStoredValue: 'Newer draft B',
      sentRawValue: 'Message A',
    }),
    false,
  );
  // User re-typed identical text A as a brand-new draft revision while original A was in flight.
  assert.equal(
    shouldClearPersistedDraft({
      currentRevision: 2,
      sentRevision: 1,
      currentStoredValue: 'Message A',
      sentRawValue: 'Message A',
    }),
    false,
  );
  // Another tab modified localStorage without bumping in-memory revision.
  assert.equal(
    shouldClearPersistedDraft({
      currentRevision: 1,
      sentRevision: 1,
      currentStoredValue: 'Other tab draft',
      sentRawValue: 'Message A',
    }),
    false,
  );
  // Storage unavailable or already removed.
  assert.equal(
    shouldClearPersistedDraft({
      currentRevision: 1,
      sentRevision: 1,
      currentStoredValue: null,
      sentRawValue: 'Message A',
    }),
    false,
  );
});

test('J01: pending items are isolated by account and application and reconcile safely with realtime events', () => {
  const itemAcctAApp1 = createPendingInquiryMessage({
    accountId: ACCT_A,
    applicationId: APP_1,
    rawDraftValue: 'A on App 1',
    draftRevision: 1,
    createdAt: 100,
  });
  const itemAcctAApp2 = createPendingInquiryMessage({
    accountId: ACCT_A,
    applicationId: APP_2,
    rawDraftValue: 'A on App 2',
    draftRevision: 1,
    createdAt: 101,
  });
  const itemAcctBApp1 = createPendingInquiryMessage({
    accountId: ACCT_B,
    applicationId: APP_1,
    rawDraftValue: 'B on App 1',
    draftRevision: 1,
    createdAt: 102,
  });

  let pending = {};
  pending = enqueuePendingMessage(pending, itemAcctAApp1);
  pending = enqueuePendingMessage(pending, itemAcctAApp2);
  pending = enqueuePendingMessage(pending, itemAcctBApp1);

  assert.equal(makePendingMessageKey(ACCT_A, APP_1, itemAcctAApp1.requestId), itemAcctAApp1.key);

  // Unrelated server message on App 1 leaves A's pending item intact.
  const otherServerMsg = {
    id: randomUUID(),
    applicationId: APP_1,
    senderId: ACCT_B,
    body: 'Hi there',
    mine: false,
    createdAt: 50,
  };
  pending = pruneReconciledPending(pending, ACCT_A, APP_1, [otherServerMsg]);
  let view = reconcileInquiryMessages({
    serverMessages: [otherServerMsg],
    pending,
    accountId: ACCT_A,
    applicationId: APP_1,
  });
  assert.deepEqual(view.map((m) => m.body), ['Hi there', 'A on App 1']);

  // Realtime delivers A's message before HTTP ack arrives: zero duplicate rows, server copy wins.
  const realtimeA = {
    id: itemAcctAApp1.requestId,
    applicationId: APP_1,
    senderId: ACCT_A,
    body: 'A on App 1',
    mine: true,
    createdAt: 120,
    deliveredAt: 120,
    readAt: null,
  };
  pending = pruneReconciledPending(pending, ACCT_A, APP_1, [otherServerMsg, realtimeA]);
  assert.equal(itemAcctAApp1.key in pending, false);
  assert.equal(itemAcctAApp2.key in pending, true);
  assert.equal(itemAcctBApp1.key in pending, true);

  // Subsequent HTTP ack is idempotent and leaves zero duplicates.
  pending = acknowledgePendingMessage(pending, itemAcctAApp1.key, realtimeA);
  const merged = mergeServerMessage([otherServerMsg, realtimeA], realtimeA);
  view = reconcileInquiryMessages({ serverMessages: merged, pending, accountId: ACCT_A, applicationId: APP_1 });
  assert.equal(view.filter((m) => m.id === itemAcctAApp1.requestId).length, 1);
  assert.equal(view.find((m) => m.id === itemAcctAApp1.requestId)?.pending, false);

  // Switching to ACCT_B never shows ACCT_A's App 1/2 items.
  const viewB = reconcileInquiryMessages({ serverMessages: [], pending, accountId: ACCT_B, applicationId: APP_1 });
  assert.deepEqual(viewB.map((m) => m.body), ['B on App 1']);
});

test('J01: rejects empty/oversized bodies, missing scope, and non-v4 request IDs', () => {
  assert.throws(
    () => createPendingInquiryMessage({ accountId: '', applicationId: APP_1, rawDraftValue: 'Hi', draftRevision: 0 }),
    /ACCOUNT_ID_REQUIRED/,
  );
  assert.throws(
    () => createPendingInquiryMessage({ accountId: ACCT_A, applicationId: '', rawDraftValue: 'Hi', draftRevision: 0 }),
    /APPLICATION_ID_REQUIRED/,
  );
  assert.throws(
    () => createPendingInquiryMessage({ accountId: ACCT_A, applicationId: APP_1, rawDraftValue: '   ', draftRevision: 0 }),
    /INVALID_MESSAGE/,
  );
  assert.throws(
    () => createPendingInquiryMessage({ accountId: ACCT_A, applicationId: APP_1, rawDraftValue: 'x'.repeat(2001), draftRevision: 0 }),
    /INVALID_MESSAGE/,
  );
  assert.throws(
    () =>
      createPendingInquiryMessage({
        accountId: ACCT_A,
        applicationId: APP_1,
        rawDraftValue: 'Hi',
        draftRevision: 0,
        requestId: 'not-a-uuid',
      }),
    /INVALID_REQUEST_ID/,
  );
});

test('J01: validateMessageAck rejects malformed, null, or body-mismatched ack payloads', () => {
  const item = createPendingInquiryMessage({
    accountId: ACCT_A,
    applicationId: APP_1,
    rawDraftValue: 'Exact body',
    draftRevision: 1,
  });

  assert.throws(() => validateMessageAck(item, null), /MESSAGE_ACK_ID_MISMATCH/);
  assert.throws(() => validateMessageAck(item, {}), /MESSAGE_ACK_ID_MISMATCH/);
  assert.throws(
    () => validateMessageAck(item, { id: item.requestId, applicationId: APP_1, body: 'Exact body' }),
    /MESSAGE_ACK_ID_MISMATCH/,
  );
  assert.throws(
    () => validateMessageAck(item, { id: item.requestId, applicationId: APP_1, body: 'Tampered', createdAt: 1000 }),
    /MESSAGE_ACK_BODY_MISMATCH/,
  );
  assert.doesNotThrow(() =>
    validateMessageAck(item, { id: item.requestId, applicationId: APP_1, body: 'Exact body', createdAt: 1000 }),
  );
});

test('J01: mergeServerMessage never regresses deliveredAt/readAt receipts back to null', () => {
  const id = randomUUID();
  const readCopy = {
    id,
    applicationId: APP_1,
    senderId: ACCT_A,
    body: 'Hello',
    mine: true,
    createdAt: 1000,
    deliveredAt: 1010,
    readAt: 1050,
  };
  const delayedAck = {
    id,
    applicationId: APP_1,
    senderId: ACCT_A,
    body: 'Hello',
    mine: true,
    createdAt: 1000,
    deliveredAt: 1020,
    readAt: null,
  };
  const merged = mergeServerMessage([readCopy], delayedAck);
  assert.equal(merged.length, 1);
  assert.equal(merged[0].deliveredAt, 1010);
  assert.equal(merged[0].readAt, 1050);
  assert.equal(merged[0].pending, false);
  assert.equal(merged[0].failed, false);
});

test('J01: pruneReconciledPending ignores mismatched sender/application/body and mergeAcknowledgedMessages prevents stale-read loss', () => {
  const itemA = createPendingInquiryMessage({
    accountId: ACCT_A,
    applicationId: APP_1,
    rawDraftValue: 'Message A',
    draftRevision: 1,
    createdAt: 1000,
  });
  let pending = enqueuePendingMessage({}, itemA);

  // Same requestId but wrong sender or body must NOT prune itemA.
  pending = pruneReconciledPending(pending, ACCT_A, APP_1, [
    { id: itemA.requestId, applicationId: APP_1, senderId: ACCT_B, body: 'Message A', mine: false, createdAt: 1005 },
  ]);
  assert.equal(itemA.key in pending, true);

  pending = pruneReconciledPending(pending, ACCT_A, APP_1, [
    { id: itemA.requestId, applicationId: APP_1, senderId: ACCT_A, body: 'Different', mine: true, createdAt: 1005 },
  ]);
  assert.equal(itemA.key in pending, true);

  // Stale fetch snapshot lacking just-acknowledged B still preserves B.
  const ackB = {
    id: randomUUID(),
    applicationId: APP_1,
    senderId: ACCT_A,
    body: 'Just acked B',
    mine: true,
    createdAt: 1020,
    deliveredAt: 1020,
    readAt: null,
  };
  const earlierMsg = {
    id: randomUUID(),
    applicationId: APP_1,
    senderId: ACCT_B,
    body: 'Earlier',
    mine: false,
    createdAt: 900,
  };
  const merged = mergeAcknowledgedMessages([earlierMsg], [ackB]);
  assert.deepEqual(merged.map((m) => m.body), ['Earlier', 'Just acked B']);
});
