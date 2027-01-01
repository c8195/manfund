export interface InquiryMessage {
  id: string;
  applicationId: string;
  senderId: string;
  body: string;
  mine: boolean;
  createdAt: number;
  deliveredAt?: number | null;
  readAt?: number | null;
  pending?: boolean;
  failed?: boolean;
  requestId?: string;
  pendingKey?: string;
  attempt?: number;
  errorText?: string | null;
}

export type PendingMessageStatus = 'pending' | 'failed';

export interface PendingInquiryMessage {
  readonly key: string;
  readonly accountId: string;
  readonly applicationId: string;
  readonly requestId: string;
  readonly body: string;
  readonly createdAt: number;
  readonly draftRevision: number;
  readonly rawDraftValue: string;
  readonly status: PendingMessageStatus;
  readonly attempt: number;
  readonly errorText: string | null;
}

export type PendingInquiryMap = Readonly<Record<string, PendingInquiryMessage>>;

export const UUID_V4_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

/**
 * Builds an account-, application-, and request-scoped key for an immutable pending send.
 */
export function makePendingMessageKey(
  accountId: string,
  applicationId: string,
  requestId: string,
): string {
  const acct = accountId.trim();
  const app = applicationId.trim();
  const req = requestId.trim();
  if (!acct) throw new Error('ACCOUNT_ID_REQUIRED');
  if (!app) throw new Error('APPLICATION_ID_REQUIRED');
  if (!UUID_V4_RE.test(req)) throw new Error('INVALID_REQUEST_ID');
  return `${acct}::${app}::${req}`;
}

export interface CreatePendingInput {
  accountId: string;
  applicationId: string;
  rawDraftValue: string;
  draftRevision: number;
  requestId?: string;
  createdAt?: number;
}

/**
 * Creates a fresh immutable pending message intent with a unique UUIDv4 requestId.
 */
export function createPendingInquiryMessage(
  input: CreatePendingInput,
): PendingInquiryMessage {
  const accountId = input.accountId.trim();
  const applicationId = input.applicationId.trim();
  const body = input.rawDraftValue.trim();
  if (!accountId) throw new Error('ACCOUNT_ID_REQUIRED');
  if (!applicationId) throw new Error('APPLICATION_ID_REQUIRED');
  if (!body || body.length > 2000) throw new Error('INVALID_MESSAGE');
  if (!Number.isInteger(input.draftRevision) || input.draftRevision < 0) {
    throw new Error('INVALID_DRAFT_REVISION');
  }
  const requestId = (input.requestId ?? crypto.randomUUID()).trim();
  const key = makePendingMessageKey(accountId, applicationId, requestId);
  return Object.freeze({
    key,
    accountId,
    applicationId,
    requestId,
    body,
    createdAt: input.createdAt ?? Date.now(),
    draftRevision: input.draftRevision,
    rawDraftValue: input.rawDraftValue,
    status: 'pending' as const,
    attempt: 1,
    errorText: null,
  });
}

/**
 * Adds a new pending item to the immutable map.
 * Rejects reusing an existing requestId with a different body or scope.
 */
export function enqueuePendingMessage(
  map: PendingInquiryMap,
  item: PendingInquiryMessage,
): PendingInquiryMap {
  const existing = map[item.key];
  if (existing) {
    if (
      existing.accountId !== item.accountId ||
      existing.applicationId !== item.applicationId ||
      existing.body !== item.body
    ) {
      throw new Error('PENDING_REQUEST_BODY_CONFLICT');
    }
    return map;
  }
  return Object.freeze({ ...map, [item.key]: item });
}

/**
 * Transitions a pending item to failed without mutating the original object or changing its requestId/body.
 */
export function markPendingMessageFailed(
  map: PendingInquiryMap,
  key: string,
  errorText: string,
): PendingInquiryMap {
  const existing = map[key];
  if (!existing || existing.status === 'failed') return map;
  const updated: PendingInquiryMessage = Object.freeze({
    ...existing,
    status: 'failed',
    errorText,
  });
  return Object.freeze({ ...map, [key]: updated });
}

/**
 * Transitions a failed item back to pending for retry, preserving its exact requestId and body.
 * Returns null if the item is missing or already in flight (prevents duplicate concurrent retries).
 */
export function preparePendingRetry(
  map: PendingInquiryMap,
  key: string,
): { map: PendingInquiryMap; item: PendingInquiryMessage } | null {
  const existing = map[key];
  if (!existing || existing.status !== 'failed') return null;
  const retried: PendingInquiryMessage = Object.freeze({
    ...existing,
    status: 'pending',
    attempt: existing.attempt + 1,
    errorText: null,
  });
  return {
    map: Object.freeze({ ...map, [key]: retried }),
    item: retried,
  };
}

/**
 * Removes a pending item (e.g. when a user discards a failed send to edit it as a new intent).
 */
export function removePendingMessage(
  map: PendingInquiryMap,
  key: string,
): PendingInquiryMap {
  if (!(key in map)) return map;
  const next: Record<string, PendingInquiryMessage> = { ...map };
  delete next[key];
  return Object.freeze(next);
}

/**
 * Discards a failed send and returns its body so editing creates a brand-new intent with a new requestId.
 */
export function editFailedMessageAsNewIntent(
  map: PendingInquiryMap,
  key: string,
): { map: PendingInquiryMap; body: string } | null {
  const existing = map[key];
  if (!existing || existing.status !== 'failed') return null;
  return {
    map: removePendingMessage(map, key),
    body: existing.body,
  };
}

/**
 * Validates that a server ack payload matches the pending message intent.
 * Throws if the payload is malformed or belongs to a different message/application/body.
 */
export function validateMessageAck(
  item: Pick<PendingInquiryMessage, 'applicationId' | 'requestId' | 'body'>,
  serverMessage: unknown,
): asserts serverMessage is InquiryMessage {
  if (!serverMessage || typeof serverMessage !== 'object') {
    throw new Error('MESSAGE_ACK_ID_MISMATCH');
  }
  const candidate = serverMessage as Record<string, unknown>;
  if (
    candidate.applicationId !== item.applicationId ||
    candidate.id !== item.requestId ||
    typeof candidate.createdAt !== 'number' ||
    !Number.isFinite(candidate.createdAt)
  ) {
    throw new Error('MESSAGE_ACK_ID_MISMATCH');
  }
  if (typeof candidate.body !== 'string' || candidate.body !== item.body) {
    throw new Error('MESSAGE_ACK_BODY_MISMATCH');
  }
}

/**
 * Removes a pending item once acknowledged by the server with a matching message ID, application, and body.
 */
export function acknowledgePendingMessage(
  map: PendingInquiryMap,
  key: string,
  serverMessage: InquiryMessage,
): PendingInquiryMap {
  const existing = map[key];
  if (!existing) return map;
  validateMessageAck(existing, serverMessage);
  return removePendingMessage(map, key);
}

/**
 * Removes any pending items for (accountId, applicationId) whose requestId already arrived from the server
 * with matching application, sender (when provided), and body.
 * Unrelated pending or failed items are preserved intact.
 */
export function pruneReconciledPending(
  map: PendingInquiryMap,
  accountId: string,
  applicationId: string,
  serverMessages: readonly InquiryMessage[],
): PendingInquiryMap {
  if (!accountId || !applicationId || serverMessages.length === 0) return map;
  const serverById = new Map(serverMessages.map((m) => [m.id, m]));
  let changed = false;
  const next: Record<string, PendingInquiryMessage> = {};
  for (const [key, item] of Object.entries(map)) {
    const matched = serverById.get(item.requestId);
    if (
      matched &&
      item.accountId === accountId &&
      item.applicationId === applicationId &&
      matched.applicationId === item.applicationId &&
      (!matched.senderId || matched.senderId === item.accountId) &&
      matched.body === item.body
    ) {
      changed = true;
      continue;
    }
    next[key] = item;
  }
  return changed ? Object.freeze(next) : map;
}

function compareMessagesChronologically(a: InquiryMessage, b: InquiryMessage): number {
  if (a.createdAt !== b.createdAt) return a.createdAt - b.createdAt;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

function mergeReceiptTimestamp(a?: number | null, b?: number | null): number | null {
  if (typeof a === 'number' && typeof b === 'number') return Math.min(a, b);
  if (typeof a === 'number') return a;
  if (typeof b === 'number') return b;
  return null;
}

/**
 * Inserts or replaces a server message (HTTP ack or realtime) without creating duplicates
 * or regressing deliveredAt/readAt receipts back to null.
 */
export function mergeServerMessage(
  existing: readonly InquiryMessage[],
  incoming: InquiryMessage,
): InquiryMessage[] {
  const idx = existing.findIndex((m) => m.id === incoming.id);
  const next = idx >= 0
    ? existing.map((m, i) => {
      if (i !== idx) return m;
      return {
        ...incoming,
        deliveredAt: mergeReceiptTimestamp(m.deliveredAt, incoming.deliveredAt),
        readAt: mergeReceiptTimestamp(m.readAt, incoming.readAt),
        pending: false,
        failed: false,
      };
    })
    : [...existing, { ...incoming, pending: false, failed: false }];
  return next.sort(compareMessagesChronologically);
}

/**
 * Merges a freshly fetched server page with any messages acknowledged after that fetch started,
 * preventing stale reads from erasing just-acknowledged messages.
 */
export function mergeAcknowledgedMessages(
  fetched: readonly InquiryMessage[],
  acknowledged: readonly InquiryMessage[],
): InquiryMessage[] {
  let merged = [...fetched];
  for (const msg of acknowledged) {
    merged = mergeServerMessage(merged, msg);
  }
  return merged;
}

/**
 * Combines authoritative server messages with scoped pending/failed items.
 * Server entries always win when IDs match, eliminating duplicates on realtime-before-HTTP races.
 */
export function reconcileInquiryMessages(opts: {
  serverMessages: readonly InquiryMessage[];
  pending: PendingInquiryMap;
  accountId: string;
  applicationId: string;
}): InquiryMessage[] {
  const { serverMessages, pending, accountId, applicationId } = opts;
  const serverIds = new Set(serverMessages.map((m) => m.id));
  const pendingViews: InquiryMessage[] = [];
  if (accountId && applicationId) {
    for (const item of Object.values(pending)) {
      if (item.accountId !== accountId || item.applicationId !== applicationId) continue;
      if (serverIds.has(item.requestId)) continue;
      pendingViews.push({
        id: item.requestId,
        requestId: item.requestId,
        pendingKey: item.key,
        applicationId: item.applicationId,
        senderId: item.accountId,
        body: item.body,
        mine: true,
        createdAt: item.createdAt,
        pending: item.status === 'pending',
        failed: item.status === 'failed',
        attempt: item.attempt,
        errorText: item.errorText,
      });
    }
    pendingViews.sort(compareMessagesChronologically);
  }
  return [...serverMessages, ...pendingViews];
}

/**
 * Only clear the persisted draft if the composer revision and stored content still match the sent item.
 */
export function shouldClearPersistedDraft(opts: {
  currentRevision: number;
  sentRevision: number;
  currentStoredValue: string | null;
  sentRawValue: string;
}): boolean {
  if (opts.currentRevision !== opts.sentRevision) return false;
  if (opts.currentStoredValue === null) return false;
  return opts.currentStoredValue === opts.sentRawValue;
}
