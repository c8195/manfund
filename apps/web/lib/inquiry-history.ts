import type { InquiryMessage } from './inquiry-messages';

export type ApplicationRealtimeAction =
  | 'ignore'
  | 'refresh_messages'
  | 'refresh_interviews';

export type HistoryFetchMode = 'initial' | 'refresh' | 'older';

export interface CursorState {
  readonly cursor: string | null;
  readonly reachedStart: boolean;
}

export interface DecodedKeysetCursor {
  readonly timestampMs: number;
  readonly id: string;
}

export interface RealtimeEnvelopeLike {
  readonly event?: unknown;
  readonly payload?: unknown;
}

export interface MergeMessagePageResult {
  readonly messages: InquiryMessage[];
  readonly changed: boolean;
  readonly gapDetected: boolean;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CURSOR_PAYLOAD_RE = /^(\d{10,16}):([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i;

const INTERVIEW_NOTIFICATION_EVENTS = new Set([
  'INTERVIEW_SCHEDULED',
  'INTERVIEW_RESCHEDULED',
  'INTERVIEW_CANCELLED',
]);

function compareMessagesChronologically(a: InquiryMessage, b: InquiryMessage): number {
  if (a.createdAt !== b.createdAt) return a.createdAt - b.createdAt;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

function mergeReceiptTimestamp(a?: number | null, b?: number | null): number | null {
  const validA = typeof a === 'number' && Number.isFinite(a) ? a : null;
  const validB = typeof b === 'number' && Number.isFinite(b) ? b : null;
  if (validA !== null && validB !== null) return Math.min(validA, validB);
  if (validA !== null) return validA;
  if (validB !== null) return validB;
  return null;
}

function decodeBase64Url(raw: string): string | null {
  if (!raw || !/^[A-Za-z0-9_-]+$/.test(raw)) return null;
  const normalized = raw.replace(/-/g, '+').replace(/_/g, '/');
  const padded = normalized + '='.repeat((4 - (normalized.length % 4)) % 4);
  try {
    if (typeof atob === 'function') {
      return atob(padded);
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Decodes a hiring keyset pagination cursor (`base64url("<epochMs>:<uuid>")`).
 * Returns null for opaque or malformed cursors without throwing.
 */
export function decodeKeysetCursor(raw: string | null | undefined): DecodedKeysetCursor | null {
  if (!raw || typeof raw !== 'string') return null;
  const decoded = decodeBase64Url(raw.trim());
  if (!decoded) return null;
  const match = CURSOR_PAYLOAD_RE.exec(decoded);
  if (!match) return null;
  const timestampMs = Number(match[1]);
  if (!Number.isSafeInteger(timestampMs) || timestampMs <= 0) return null;
  const id = match[2].toLowerCase();
  if (!UUID_RE.test(id)) return null;
  return { timestampMs, id };
}

/**
 * Compares two keyset cursors chronologically.
 * Returns `< 0` if `a` is strictly older than `b`, `> 0` if newer, `0` if equal,
 * or `null` if either cursor cannot be decoded.
 */
export function compareKeysetCursors(
  a: string | null | undefined,
  b: string | null | undefined,
): number | null {
  const decodedA = decodeKeysetCursor(a);
  const decodedB = decodeKeysetCursor(b);
  if (!decodedA || !decodedB) return null;
  if (decodedA.timestampMs !== decodedB.timestampMs) {
    return decodedA.timestampMs - decodedB.timestampMs;
  }
  if (decodedA.id === decodedB.id) return 0;
  return decodedA.id < decodedB.id ? -1 : 1;
}

/**
 * Classifies a realtime event envelope for the active application thread.
 * Fails closed (`'ignore'`) on unrelated threads, unrelated notification types,
 * inbox read-only updates (`notification.updated`), and malformed payloads.
 */
export function classifyApplicationRealtimeEvent(
  env: RealtimeEnvelopeLike | null | undefined,
  activeApplicationId: string,
): ApplicationRealtimeAction {
  const activeId = typeof activeApplicationId === 'string' ? activeApplicationId.trim().toLowerCase() : '';
  if (!activeId || !env || typeof env !== 'object') return 'ignore';

  const eventName = typeof env.event === 'string' ? env.event : '';
  const payload =
    env.payload && typeof env.payload === 'object'
      ? (env.payload as Record<string, unknown>)
      : {};

  if (eventName === 'dm.inquiry') {
    const appId = typeof payload.applicationId === 'string' ? payload.applicationId.trim().toLowerCase() : '';
    const threadId = typeof payload.threadId === 'string' ? payload.threadId.trim().toLowerCase() : '';
    const targetId = appId || threadId;
    if (!targetId || targetId !== activeId) return 'ignore';
    return 'refresh_messages';
  }

  if (eventName === 'notification.created') {
    const resourceRef = typeof payload.resourceRef === 'string' ? payload.resourceRef.trim().toLowerCase() : '';
    if (!resourceRef || resourceRef !== activeId) return 'ignore';
    const eventType = typeof payload.eventType === 'string' ? payload.eventType.trim() : '';
    if (eventType === 'INQUIRY_MESSAGE') return 'refresh_messages';
    if (INTERVIEW_NOTIFICATION_EVENTS.has(eventType)) return 'refresh_interviews';
    return 'ignore';
  }

  return 'ignore';
}

/**
 * Updates the oldest-known pagination cursor without ever regressing to a newer page cursor
 * or re-enabling pagination after history start has already been reached.
 */
export function mergeHistoryCursor(opts: {
  mode: HistoryFetchMode;
  current: CursorState;
  incomingCursor: string | null | undefined;
}): CursorState {
  const incoming = typeof opts.incomingCursor === 'string' && opts.incomingCursor.length > 0
    ? opts.incomingCursor
    : null;
  const { mode, current } = opts;

  if (mode === 'initial') {
    return Object.freeze({
      cursor: incoming,
      reachedStart: incoming === null,
    });
  }

  if (mode === 'older') {
    if (incoming === null) {
      return Object.freeze({ cursor: null, reachedStart: true });
    }
    if (current.reachedStart) {
      return Object.freeze({ cursor: null, reachedStart: true });
    }
    if (current.cursor === null) {
      return Object.freeze({ cursor: incoming, reachedStart: false });
    }
    const cmp = compareKeysetCursors(incoming, current.cursor);
    if (cmp !== null) {
      return cmp < 0
        ? Object.freeze({ cursor: incoming, reachedStart: false })
        : current;
    }
    // Opaque server cursor returned from an older-page query advances backwards.
    return Object.freeze({ cursor: incoming, reachedStart: false });
  }

  // mode === 'refresh'
  if (current.reachedStart) {
    return Object.freeze({ cursor: null, reachedStart: true });
  }
  if (current.cursor !== null) {
    if (incoming !== null) {
      const cmp = compareKeysetCursors(incoming, current.cursor);
      if (cmp !== null && cmp < 0) {
        return Object.freeze({ cursor: incoming, reachedStart: false });
      }
    }
    return current;
  }
  return Object.freeze({
    cursor: incoming,
    reachedStart: incoming === null,
  });
}

function messagesEqual(a: InquiryMessage, b: InquiryMessage): boolean {
  return (
    a.id === b.id &&
    a.applicationId === b.applicationId &&
    a.senderId === b.senderId &&
    a.body === b.body &&
    a.mine === b.mine &&
    a.createdAt === b.createdAt &&
    (a.deliveredAt ?? null) === (b.deliveredAt ?? null) &&
    (a.readAt ?? null) === (b.readAt ?? null) &&
    Boolean(a.pending) === Boolean(b.pending) &&
    Boolean(a.failed) === Boolean(b.failed)
  );
}

/**
 * Merges a fetched server page (`initial`, `refresh`, or `older`) into existing server messages
 * by server ID, preserving chronological order and monotonic deliveredAt/readAt receipts.
 * Never drops existing older pages, and reports when a refresh page is strictly newer with no overlap.
 */
export function mergeInquiryMessagePages(opts: {
  existing: readonly InquiryMessage[];
  incoming: readonly InquiryMessage[];
  mode: HistoryFetchMode;
  incomingCursor?: string | null;
}): MergeMessagePageResult {
  const { existing, incoming, mode } = opts;
  const incomingCursor = typeof opts.incomingCursor === 'string' && opts.incomingCursor.length > 0
    ? opts.incomingCursor
    : null;

  if (mode === 'initial') {
    const deduped = new Map<string, InquiryMessage>();
    for (const msg of incoming) {
      const prev = deduped.get(msg.id);
      deduped.set(
        msg.id,
        prev
          ? {
            ...msg,
            deliveredAt: mergeReceiptTimestamp(prev.deliveredAt, msg.deliveredAt),
            readAt: mergeReceiptTimestamp(prev.readAt, msg.readAt),
            pending: false,
            failed: false,
          }
          : { ...msg, pending: false, failed: false },
      );
    }
    const messages = Array.from(deduped.values()).sort(compareMessagesChronologically);
    return { messages, changed: true, gapDetected: false };
  }

  let hasOverlap = false;
  const byId = new Map<string, InquiryMessage>();
  for (const msg of existing) {
    byId.set(msg.id, { ...msg, pending: false, failed: false });
  }

  let newestExisting: InquiryMessage | null = null;
  for (const msg of existing) {
    if (!newestExisting || compareMessagesChronologically(msg, newestExisting) > 0) {
      newestExisting = msg;
    }
  }

  let oldestIncoming: InquiryMessage | null = null;
  let mutated = false;

  for (const msg of incoming) {
    if (!oldestIncoming || compareMessagesChronologically(msg, oldestIncoming) < 0) {
      oldestIncoming = msg;
    }
    const prev = byId.get(msg.id);
    if (prev) {
      hasOverlap = true;
      const merged: InquiryMessage = {
        ...msg,
        deliveredAt: mergeReceiptTimestamp(prev.deliveredAt, msg.deliveredAt),
        readAt: mergeReceiptTimestamp(prev.readAt, msg.readAt),
        pending: false,
        failed: false,
      };
      if (!messagesEqual(prev, merged)) {
        mutated = true;
      }
      byId.set(msg.id, merged);
    } else {
      mutated = true;
      byId.set(msg.id, { ...msg, pending: false, failed: false });
    }
  }

  const gapDetected =
    mode === 'refresh' &&
    existing.length > 0 &&
    incoming.length > 0 &&
    incomingCursor !== null &&
    !hasOverlap &&
    newestExisting !== null &&
    oldestIncoming !== null &&
    compareMessagesChronologically(oldestIncoming, newestExisting) > 0;

  if (!mutated) {
    return { messages: [...existing], changed: false, gapDetected };
  }

  const messages = Array.from(byId.values()).sort(compareMessagesChronologically);
  return { messages, changed: true, gapDetected };
}
