import assert from 'node:assert/strict';
import test from 'node:test';
import {
  classifyApplicationRealtimeEvent,
  compareKeysetCursors,
  decodeKeysetCursor,
  mergeHistoryCursor,
  mergeInquiryMessagePages,
} from './inquiry-history.ts';
import {
  createPendingInquiryMessage,
  enqueuePendingMessage,
  markPendingMessageFailed,
  pruneReconciledPending,
  reconcileInquiryMessages,
} from './inquiry-messages.ts';

const ACCT_A = '11111111-1111-4111-8111-111111111111';
const ACCT_B = '22222222-2222-4222-8222-222222222222';
const APP_1 = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const APP_2 = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

function msgId(n) {
  return `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
}

function encodeCursor(timestampMs, id) {
  return Buffer.from(`${Math.trunc(timestampMs)}:${id}`, 'utf8').toString('base64url');
}

function makeThread(count, { baseTs = 1_700_000_000_000, readUpTo = 0 } = {}) {
  return Array.from({ length: count }, (_, idx) => {
    const n = idx + 1;
    const createdAt = baseTs + n * 1000;
    return {
      id: msgId(n),
      applicationId: APP_1,
      senderId: n % 2 === 0 ? ACCT_A : ACCT_B,
      body: `Message #${n}`,
      mine: n % 2 === 0,
      createdAt,
      deliveredAt: createdAt + 100,
      readAt: n <= readUpTo ? createdAt + 500 : null,
    };
  });
}

function slicePage(thread, limit, cursor = null) {
  const desc = [...thread].reverse();
  const filtered = cursor
    ? (() => {
      const dec = decodeKeysetCursor(cursor);
      return desc.filter((m) =>
        m.createdAt < dec.timestampMs || (m.createdAt === dec.timestampMs && m.id < dec.id),
      );
    })()
    : desc;
  const hasMore = filtered.length > limit;
  const pageDesc = hasMore ? filtered.slice(0, limit) : filtered;
  const oldest = pageDesc[pageDesc.length - 1];
  const nextCursor = hasMore && oldest ? encodeCursor(oldest.createdAt, oldest.id) : null;
  return { messages: [...pageDesc].reverse(), nextCursor };
}

test('J03: 75 messages, load two pages, preserve history, oldest cursor, order, and pending failure across realtime refresh', () => {
  const thread = makeThread(75, { readUpTo: 45 });

  // Page 1 (newest 30: #46..#75).
  const page1 = slicePage(thread, 30);
  assert.equal(page1.messages.length, 30);
  assert.equal(page1.messages[0].body, 'Message #46');
  assert.equal(page1.messages[29].body, 'Message #75');

  let state = mergeInquiryMessagePages({
    existing: [],
    incoming: page1.messages,
    mode: 'initial',
    incomingCursor: page1.nextCursor,
  });
  let cursor = mergeHistoryCursor({
    mode: 'initial',
    current: { cursor: null, reachedStart: false },
    incomingCursor: page1.nextCursor,
  });
  const cursorAfterPage1 = cursor.cursor;
  assert.ok(cursorAfterPage1);

  // Page 2 (older 30: #16..#45).
  const page2 = slicePage(thread, 30, cursor.cursor);
  assert.equal(page2.messages.length, 30);
  assert.equal(page2.messages[0].body, 'Message #16');
  assert.equal(page2.messages[29].body, 'Message #45');

  state = mergeInquiryMessagePages({
    existing: state.messages,
    incoming: page2.messages,
    mode: 'older',
    incomingCursor: page2.nextCursor,
  });
  cursor = mergeHistoryCursor({
    mode: 'older',
    current: cursor,
    incomingCursor: page2.nextCursor,
  });
  const cursorAfterPage2 = cursor.cursor;
  assert.ok(cursorAfterPage2);
  assert.ok(compareKeysetCursors(cursorAfterPage2, cursorAfterPage1) < 0);
  assert.equal(state.messages.length, 60);
  assert.equal(state.messages[0].body, 'Message #16');
  assert.equal(state.messages[59].body, 'Message #75');

  // Enqueue a failed send while viewing history.
  const failedItem = createPendingInquiryMessage({
    accountId: ACCT_A,
    applicationId: APP_1,
    rawDraftValue: 'Unsent retry message',
    draftRevision: 1,
    createdAt: thread[74].createdAt + 2000,
  });
  let pending = enqueuePendingMessage({}, failedItem);
  pending = markPendingMessageFailed(pending, failedItem.key, 'Offline');

  // Unrelated notification must be filtered out completely.
  assert.equal(
    classifyApplicationRealtimeEvent(
      { event: 'notification.created', payload: { resourceRef: APP_2, eventType: 'INQUIRY_MESSAGE' } },
      APP_1,
    ),
    'ignore',
  );

  // Genuine new message #76 arrives, triggering a refresh of the newest 30 (#47..#76).
  const msg76 = {
    id: msgId(76),
    applicationId: APP_1,
    senderId: ACCT_B,
    body: 'Message #76',
    mine: false,
    createdAt: thread[74].createdAt + 5000,
    deliveredAt: thread[74].createdAt + 5050,
    readAt: null,
  };
  const updatedThread = [...thread, msg76];
  assert.equal(
    classifyApplicationRealtimeEvent(
      { event: 'dm.inquiry', payload: { threadId: APP_1, id: msg76.id, op: 'INSERT' } },
      APP_1,
    ),
    'refresh_messages',
  );

  const refresh = slicePage(updatedThread, 30);
  assert.equal(refresh.messages.length, 30);
  assert.equal(refresh.messages[0].body, 'Message #47');
  assert.equal(refresh.messages[29].body, 'Message #76');

  state = mergeInquiryMessagePages({
    existing: state.messages,
    incoming: refresh.messages,
    mode: 'refresh',
    incomingCursor: refresh.nextCursor,
  });
  cursor = mergeHistoryCursor({
    mode: 'refresh',
    current: cursor,
    incomingCursor: refresh.nextCursor,
  });
  pending = pruneReconciledPending(pending, ACCT_A, APP_1, state.messages);

  // All 61 server messages (#16..#76) remain in strict chronological order, oldest cursor unchanged, gap=false.
  assert.equal(state.messages.length, 61);
  assert.equal(state.gapDetected, false);
  assert.equal(state.messages[0].body, 'Message #16');
  assert.equal(state.messages[60].body, 'Message #76');
  for (let i = 1; i < state.messages.length; i += 1) {
    assert.ok(state.messages[i - 1].createdAt <= state.messages[i].createdAt);
  }
  assert.equal(cursor.cursor, cursorAfterPage2);
  assert.equal(cursor.reachedStart, false);

  // Failed send is preserved alongside the merged thread.
  const rendered = reconcileInquiryMessages({
    serverMessages: state.messages,
    pending,
    accountId: ACCT_A,
    applicationId: APP_1,
  });
  assert.equal(rendered.length, 62);
  assert.equal(rendered[61].id, failedItem.requestId);
  assert.equal(rendered[61].failed, true);
  assert.equal(rendered[61].body, 'Unsent retry message');

  // Load final page 3 (#1..#15, nextCursor: null) -> reachedStart=true.
  const page3 = slicePage(updatedThread, 30, cursor.cursor);
  assert.equal(page3.messages.length, 15);
  assert.equal(page3.nextCursor, null);
  state = mergeInquiryMessagePages({
    existing: state.messages,
    incoming: page3.messages,
    mode: 'older',
    incomingCursor: page3.nextCursor,
  });
  cursor = mergeHistoryCursor({
    mode: 'older',
    current: cursor,
    incomingCursor: page3.nextCursor,
  });
  assert.equal(state.messages.length, 76);
  assert.equal(state.messages[0].body, 'Message #1');
  assert.equal(cursor.cursor, null);
  assert.equal(cursor.reachedStart, true);

  // Subsequent refresh with a non-null page-1 cursor MUST NOT resurrect pagination.
  const refreshAgain = slicePage(updatedThread, 30);
  assert.ok(refreshAgain.nextCursor);
  cursor = mergeHistoryCursor({
    mode: 'refresh',
    current: cursor,
    incomingCursor: refreshAgain.nextCursor,
  });
  assert.equal(cursor.cursor, null);
  assert.equal(cursor.reachedStart, true);
});

test('J03: classifyApplicationRealtimeEvent strictly filters unrelated events and routes interviews separately', () => {
  // Active dm.inquiry via applicationId or threadId (unhydrated fallback).
  assert.equal(
    classifyApplicationRealtimeEvent({ event: 'dm.inquiry', payload: { applicationId: APP_1 } }, APP_1),
    'refresh_messages',
  );
  assert.equal(
    classifyApplicationRealtimeEvent({ event: 'dm.inquiry', payload: { threadId: APP_1 } }, APP_1),
    'refresh_messages',
  );
  // Different app or missing target -> ignore.
  assert.equal(
    classifyApplicationRealtimeEvent({ event: 'dm.inquiry', payload: { applicationId: APP_2 } }, APP_1),
    'ignore',
  );
  // Uppercase UUIDs match active application ID case-insensitively.
  assert.equal(
    classifyApplicationRealtimeEvent({ event: 'dm.inquiry', payload: { applicationId: APP_1.toUpperCase() } }, APP_1),
    'refresh_messages',
  );
  assert.equal(
    classifyApplicationRealtimeEvent({ event: 'dm.inquiry', payload: { threadId: APP_1.toUpperCase() } }, APP_1),
    'refresh_messages',
  );
  assert.equal(
    classifyApplicationRealtimeEvent(
      { event: 'notification.created', payload: { resourceRef: APP_1.toUpperCase(), eventType: 'INQUIRY_MESSAGE' } },
      APP_1,
    ),
    'refresh_messages',
  );
  assert.equal(
    classifyApplicationRealtimeEvent({ event: 'dm.inquiry', payload: { threadId: APP_2 } }, APP_1),
    'ignore',
  );
  assert.equal(
    classifyApplicationRealtimeEvent({ event: 'dm.inquiry', payload: {} }, APP_1),
    'ignore',
  );

  // Notifications: only created + matching resourceRef + relevant eventType.
  assert.equal(
    classifyApplicationRealtimeEvent(
      { event: 'notification.created', payload: { resourceRef: APP_1, eventType: 'INQUIRY_MESSAGE' } },
      APP_1,
    ),
    'refresh_messages',
  );
  assert.equal(
    classifyApplicationRealtimeEvent(
      { event: 'notification.created', payload: { resourceRef: APP_1, eventType: 'INTERVIEW_SCHEDULED' } },
      APP_1,
    ),
    'refresh_interviews',
  );
  assert.equal(
    classifyApplicationRealtimeEvent(
      { event: 'notification.created', payload: { resourceRef: APP_1, eventType: 'INTERVIEW_RESCHEDULED' } },
      APP_1,
    ),
    'refresh_interviews',
  );
  assert.equal(
    classifyApplicationRealtimeEvent(
      { event: 'notification.created', payload: { resourceRef: APP_1, eventType: 'INTERVIEW_CANCELLED' } },
      APP_1,
    ),
    'refresh_interviews',
  );
  // Unrelated notification types, updates, other threads, and non-notification prefixes -> ignore.
  assert.equal(
    classifyApplicationRealtimeEvent(
      { event: 'notification.updated', payload: { resourceRef: APP_1, eventType: 'INQUIRY_MESSAGE' } },
      APP_1,
    ),
    'ignore',
  );
  assert.equal(
    classifyApplicationRealtimeEvent(
      { event: 'notification.created', payload: { resourceRef: APP_1, eventType: 'POST_LIKE' } },
      APP_1,
    ),
    'ignore',
  );
  assert.equal(
    classifyApplicationRealtimeEvent(
      { event: 'notification.created', payload: { resourceRef: APP_1 } },
      APP_1,
    ),
    'ignore',
  );
  assert.equal(
    classifyApplicationRealtimeEvent(
      { event: 'notification.created', payload: { eventType: 'INQUIRY_MESSAGE' } },
      APP_1,
    ),
    'ignore',
  );
  assert.equal(
    classifyApplicationRealtimeEvent(
      { event: 'notification_request.updated', payload: { resourceRef: APP_1, eventType: 'INQUIRY_MESSAGE' } },
      APP_1,
    ),
    'ignore',
  );
  assert.equal(classifyApplicationRealtimeEvent(null, APP_1), 'ignore');
  assert.equal(classifyApplicationRealtimeEvent({ event: 'dm.inquiry', payload: { applicationId: APP_1 } }, ''), 'ignore');
});

test('J03: monotonic deliveredAt/readAt receipts merge accurately without regressing or creating unnecessary churn', () => {
  const base = makeThread(3, { readUpTo: 1 });
  // Advance message #2 to read and message #3 to delivered.
  const updated = [
    { ...base[0], deliveredAt: null, readAt: null }, // stale server snapshot for #1
    { ...base[1], readAt: base[1].createdAt + 800 }, // newer read receipt for #2
    { ...base[2], deliveredAt: base[2].createdAt + 120 }, // slightly later deliveredAt than existing (+100)
  ];

  const merged = mergeInquiryMessagePages({
    existing: base,
    incoming: updated,
    mode: 'refresh',
    incomingCursor: null,
  });
  assert.equal(merged.changed, true);
  assert.equal(merged.messages.length, 3);
  // #1 keeps non-null deliveredAt & readAt.
  assert.equal(merged.messages[0].deliveredAt, base[0].deliveredAt);
  assert.equal(merged.messages[0].readAt, base[0].readAt);
  // #2 upgrades from null -> readAt.
  assert.equal(merged.messages[1].readAt, base[1].createdAt + 800);
  // #3 keeps earliest confirmed deliveredAt (+100).
  assert.equal(merged.messages[2].deliveredAt, base[2].deliveredAt);
  assert.equal(merged.messages[2].readAt, null);

  // Identical re-delivery reports changed=false (prevents churn on duplicate dm.inquiry + notification.created).
  const dup = mergeInquiryMessagePages({
    existing: merged.messages,
    incoming: updated,
    mode: 'refresh',
    incomingCursor: null,
  });
  assert.equal(dup.changed, false);
});

test('J03: detects gap when >30 new messages arrive without overlap while still keeping older pages intact', () => {
  const thread = makeThread(75);
  const loadedOld = thread.slice(0, 10); // #1..#10
  const burstPage = slicePage(thread, 30); // #46..#75 (gap at #11..#45)
  const merged = mergeInquiryMessagePages({
    existing: loadedOld,
    incoming: burstPage.messages,
    mode: 'refresh',
    incomingCursor: burstPage.nextCursor,
  });
  assert.equal(merged.gapDetected, true);
  assert.equal(merged.messages.length, 40);
  assert.equal(merged.messages[0].body, 'Message #1');
  assert.equal(merged.messages[39].body, 'Message #75');
});

test('J03: racing older-page fetches always retain the oldest cursor and valid keyset comparisons', () => {
  const cOld = encodeCursor(1_700_000_010_000, msgId(10));
  const cMid = encodeCursor(1_700_000_040_000, msgId(40));
  const cNew = encodeCursor(1_700_000_070_000, msgId(70));

  assert.equal(compareKeysetCursors(cOld, cMid) < 0, true);
  assert.equal(compareKeysetCursors(cNew, cMid) > 0, true);
  assert.equal(compareKeysetCursors(cMid, cMid), 0);
  assert.equal(compareKeysetCursors('opaque-cursor', cMid), null);
  assert.equal(decodeKeysetCursor('not-valid!!!'), null);
  assert.equal(decodeKeysetCursor(''), null);

  // Older cursor already active; late response with cMid does not regress.
  const state = mergeHistoryCursor({
    mode: 'older',
    current: { cursor: cOld, reachedStart: false },
    incomingCursor: cMid,
  });
  assert.equal(state.cursor, cOld);

  // Same timestamp, smaller UUID is older.
  const cTieA = encodeCursor(1_700_000_010_000, msgId(1));
  const cTieB = encodeCursor(1_700_000_010_000, msgId(2));
  assert.equal(compareKeysetCursors(cTieA, cTieB) < 0, true);

  // Refresh reconciles pending item matching server requestId while preserving failed unrelated send.
  const itemSent = createPendingInquiryMessage({
    accountId: ACCT_A,
    applicationId: APP_1,
    rawDraftValue: 'Confirmed send',
    draftRevision: 1,
    requestId: msgId(50),
    createdAt: 1_700_000_050_000,
  });
  const itemFailed = createPendingInquiryMessage({
    accountId: ACCT_A,
    applicationId: APP_1,
    rawDraftValue: 'Still failed',
    draftRevision: 2,
    createdAt: 1_700_000_051_000,
  });
  let pending = enqueuePendingMessage({}, itemSent);
  pending = enqueuePendingMessage(pending, itemFailed);
  pending = markPendingMessageFailed(pending, itemFailed.key, 'Network timeout');

  const serverCopy = {
    id: itemSent.requestId,
    applicationId: APP_1,
    senderId: ACCT_A,
    body: 'Confirmed send',
    mine: true,
    createdAt: 1_700_000_050_000,
    deliveredAt: 1_700_000_050_100,
    readAt: null,
  };
  pending = pruneReconciledPending(pending, ACCT_A, APP_1, [serverCopy]);
  assert.equal(itemSent.key in pending, false);
  assert.equal(itemFailed.key in pending, true);
});
