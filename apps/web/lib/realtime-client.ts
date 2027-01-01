export type RealtimeTransport = 'auto' | 'ws' | 'sse';

export type RealtimeStatus =
  | 'idle'
  | 'connecting'
  | 'connected'
  | 'reconnecting'
  | 'disabled'
  | 'revoked'
  | 'disconnected';

export type RealtimeReconnectReason =
  | 'old_conn_still_open'
  | 'missed_events_evicted'
  | 'conn_not_found';

export interface RealtimeDiagnosticPayload {
  reason?: RealtimeReconnectReason | string;
  resyncRequired?: boolean;
  latestSeq?: number;
  connectionId?: string;
  [key: string]: unknown;
}

export interface RealtimeEventEnvelope<T = Record<string, unknown>> {
  seq?: number;
  event: string;
  channelId?: string | null;
  connectionId?: string | null;
  payload?: T;
  emittedAt?: string;
}

export interface RealtimeQueryClientLike {
  invalidateQueries: (filters: { queryKey: readonly unknown[] }) => unknown;
}

export interface BackoffOptions {
  baseMs?: number;
  maxMs?: number;
  jitterRatio?: number;
  random?: () => number;
}

export interface TicketResponse {
  enabled?: boolean;
  ticket?: string;
  expiresAt?: string;
  ttlSeconds?: number;
  wsPath?: string;
  ssePath?: string;
  wsUrl?: string | null;
  sseUrl?: string | null;
}

export interface FetchResponseLike {
  ok: boolean;
  status: number;
  json: () => Promise<unknown>;
}

export type FetchLike = (
  input: string,
  init?: {
    method?: string;
    credentials?: RequestCredentials;
    headers?: Record<string, string>;
    body?: string;
  },
) => Promise<FetchResponseLike>;

export interface WebSocketLike {
  readyState?: number;
  onopen: ((ev: unknown) => void) | null;
  onmessage: ((ev: { data: unknown }) => void) | null;
  onerror: ((ev: unknown) => void) | null;
  onclose: ((ev: { code?: number; reason?: string }) => void) | null;
  close: (code?: number, reason?: string) => void;
  send?: (data: string) => void;
}

export type WebSocketConstructorLike = new (url: string) => WebSocketLike;

export interface EventSourceLike {
  onopen: ((ev: unknown) => void) | null;
  onmessage: ((ev: { data: unknown; lastEventId?: string }) => void) | null;
  onerror: ((ev: unknown) => void) | null;
  addEventListener: (type: string, listener: (ev: { data?: unknown; lastEventId?: string }) => void) => void;
  close: () => void;
}

export type EventSourceConstructorLike = new (url: string) => EventSourceLike;

export interface RealtimeClientOptions {
  queryClient?: RealtimeQueryClientLike;
  fetchImpl?: FetchLike;
  WebSocketImpl?: WebSocketConstructorLike;
  EventSourceImpl?: EventSourceConstructorLike;
  ticketEndpoint?: string;
  transport?: RealtimeTransport;
  backoff?: BackoffOptions;
  invalidationDebounceMs?: number;
  setTimeoutImpl?: (fn: () => void, ms: number) => ReturnType<typeof setTimeout>;
  clearTimeoutImpl?: (id: ReturnType<typeof setTimeout>) => void;
  onEvent?: (envelope: RealtimeEventEnvelope) => void;
  onStatusChange?: (status: RealtimeStatus) => void;
  onSessionRevoked?: () => void;
  onDiagnostic?: (diagnostic: RealtimeDiagnosticPayload) => void;
}

const SSE_EVENT_TYPES = [
  'connected',
  'reconnect_diagnostic',
  'stream.truncated',
  'session.revoked',
  'post.created',
  'post.updated',
  'post.deleted',
  'post.burned',
  'post.acknowledged',
  'post.commented',
  'post.comment_updated',
  'post.comment_deleted',
  'post.liked',
  'post.reposted',
  'quote.created',
  'quote.updated',
  'quote.detached',
  'threadgate.updated',
  'poll.updated',
  'dm.message',
  'dm.thread_updated',
  'dm.inquiry',
  'channel.created',
  'channel.updated',
  'channel.post',
  'channel.member_added',
  'channel.member_removed',
  'typing.updated',
  'draft.updated',
  'draft.deleted',
  'reaction.added',
  'reaction.removed',
  'bookmark.updated',
  'join_request.updated',
  'notification.created',
  'notification.updated',
  'notification_request.updated',
  'warning.updated',
  'content_flag.updated',
  'compliance_job.updated',
  'presence.updated',
  'filters_changed',
  'starter_pack.created',
  'starter_pack.updated',
  'starter_pack.deleted',
  'collection.created',
  'collection.updated',
  'collection.deleted',
  'media.queued',
  'media.updated',
  'media.processed',
  'article.published',
  'article.updated',
  'article.deleted',
  'coauthor.invited',
  'coauthor.updated',
  'coauthor.removed',
  'context_note.submitted',
  'context_note.updated',
  'context_note.deleted',
  'subcommunity.updated',
  'subcommunity.deleted',
  'command.executed',
  'podcast.updated',
  'event_session.updated',
  'org_lead.created',
  'org_lead.updated',
];

const ALL_RESYNC_QUERY_KEYS: readonly (readonly unknown[])[] = [
  ['community-feed'],
  ['feed-post'],
  ['bookmarks'],
  ['poll'],
  ['channels'],
  ['channel-posts'],
  ['channel-bookmarks'],
  ['drafts'],
  ['join-requests'],
  ['dm-threads'],
  ['dm-messages'],
  ['hiring-messages'],
  ['notifications'],
  ['dashboard-progress'],
  ['presence'],
  ['filters'],
  ['moderation-filters'],
  ['labelers'],
  ['mod-lists'],
  ['thread-mutes'],
  ['notification-policy'],
  ['notification-requests'],
  ['moderation-warnings'],
  ['moderation-flags'],
  ['domain-blocks'],
  ['compliance-jobs'],
  ['retention-policies'],
  ['webhooks'],
  ['starter-packs'],
  ['starter-pack'],
  ['collections'],
  ['collection'],
  ['discover'],
  ['media-library'],
  ['media-detail'],
  ['articles'],
  ['article-detail'],
  ['community-spaces'],
  ['community-spaces-options'],
  ['space-detail'],
  ['space-feed'],
  ['space-articles'],
  ['community-commands'],
  ['podcasts-shows'],
  ['podcast-detail'],
  ['events-list'],
  ['event-detail'],
  ['org-showcases'],
  ['org-showcase-detail'],
  ['org-lead-inbox'],
];

/**
 * Deterministic bounded exponential backoff with additive bounded jitter.
 */
export function computeBackoffDelay(
  attempt: number,
  options: BackoffOptions = {},
): number {
  const baseMs = options.baseMs ?? 1000;
  const maxMs = options.maxMs ?? 30_000;
  const jitterRatio = options.jitterRatio ?? 0.25;
  const random = options.random ?? Math.random;

  const safeAttempt = Number.isFinite(attempt) ? Math.max(0, Math.floor(attempt)) : 0;
  const safeBase = Number.isFinite(baseMs) && baseMs > 0 ? baseMs : 1000;
  const safeMax = Number.isFinite(maxMs) && maxMs >= safeBase ? maxMs : safeBase;
  const safeJitter = Number.isFinite(jitterRatio) && jitterRatio >= 0 ? jitterRatio : 0;

  const exp = Math.min(safeMax, safeBase * Math.pow(2, safeAttempt));
  const rawRand = Number(random());
  const clampedRand = Number.isFinite(rawRand) ? Math.min(1, Math.max(0, rawRand)) : 0;
  return Math.round(exp + exp * safeJitter * clampedRand);
}

/**
 * Maps realtime event names and payloads to TanStack Query invalidation key prefixes.
 */
export function getQueryKeysForRealtimeEvent(
  event: string,
  payload?: Record<string, unknown> | null,
): Array<readonly unknown[]> {
  if (event === 'typing.updated') {
    return [];
  }

  const keys: Array<readonly unknown[]> = [];
  const data = payload && typeof payload === 'object' ? payload : {};
  const channelId = typeof data.channelId === 'string' && data.channelId ? data.channelId : null;
  const threadId = typeof data.threadId === 'string' && data.threadId ? data.threadId : null;
  const applicationId = typeof data.applicationId === 'string' && data.applicationId ? data.applicationId : null;
  const targetId = typeof data.targetId === 'string' && data.targetId ? data.targetId : null;

  if (event === 'stream.truncated' || (event === 'reconnect_diagnostic' && data.resyncRequired === true)) {
    for (const k of ALL_RESYNC_QUERY_KEYS) keys.push([...k]);
  } else if (event === 'post.acknowledged' || event === 'reaction.added' || event === 'reaction.removed') {
    keys.push(channelId ? ['channel-posts', channelId] : ['channel-posts']);
  } else if (event === 'post.liked' || event === 'post.reposted') {
    keys.push(['community-feed']);
    keys.push(['feed-post']);
    keys.push(['bookmarks']);
  } else if (event === 'quote.detached' || event === 'quote.created' || event === 'quote.updated') {
    keys.push(['community-feed']);
    keys.push(['feed-post']);
    keys.push(['bookmarks']);
  } else if (event === 'threadgate.updated') {
    keys.push(['community-feed']);
    keys.push(['feed-post']);
  } else if (event === 'poll.updated') {
    keys.push(['community-feed']);
    keys.push(['feed-post']);
    keys.push(['poll']);
  } else if (event === 'bookmark.updated') {
    keys.push(channelId ? ['channel-bookmarks', channelId] : ['channel-bookmarks']);
  } else if (event === 'join_request.updated') {
    keys.push(['join-requests']);
    keys.push(['channels']);
    if (channelId) keys.push(['channel-join-requests', channelId]);
  } else if (event === 'draft.updated' || event === 'draft.deleted') {
    keys.push(['drafts']);
    if (targetId) keys.push(['drafts', targetId]);
  } else if (event.startsWith('post.')) {
    keys.push(['community-feed']);
    keys.push(['channels']);
    keys.push(channelId ? ['channel-posts', channelId] : ['channel-posts']);
    if (event === 'post.created' || event === 'post.updated' || event === 'post.deleted') {
      keys.push(['feed-post']);
      keys.push(['bookmarks']);
    }
  } else if (event === 'dm.inquiry') {
    keys.push(applicationId ? ['hiring-messages', applicationId] : ['hiring-messages']);
    keys.push(['notifications']);
  } else if (event.startsWith('dm.')) {
    keys.push(['dm-threads']);
    keys.push(threadId ? ['dm-messages', threadId] : ['dm-messages']);
  } else if (event.startsWith('channel.')) {
    keys.push(['channels']);
    if (channelId) keys.push(['channel-posts', channelId]);
  } else if (event.startsWith('notification.')) {
    keys.push(['notifications']);
    keys.push(['dashboard-progress']);
  } else if (event.startsWith('presence.')) {
    keys.push(['presence']);
  } else if (event === 'filters_changed') {
    keys.push(['filters']);
    keys.push(['moderation-filters']);
    keys.push(['community-feed']);
    keys.push(['feed-post']);
    keys.push(['discover']);
    keys.push(['channels']);
    keys.push(['notifications']);
  } else if (event === 'notification_request.updated') {
    keys.push(['notification-requests']);
    keys.push(['notifications']);
  } else if (event === 'warning.updated') {
    keys.push(['moderation-warnings']);
    keys.push(['notifications']);
  } else if (event === 'content_flag.updated') {
    keys.push(['moderation-flags']);
    keys.push(['notifications']);
  } else if (event === 'compliance_job.updated') {
    keys.push(['compliance-jobs']);
    keys.push(['notifications']);
  } else if (
    event === 'starter_pack.created' ||
    event === 'starter_pack.updated' ||
    event === 'starter_pack.deleted'
  ) {
    keys.push(['starter-packs']);
    keys.push(['starter-pack']);
    keys.push(['discover']);
  } else if (
    event === 'collection.created' ||
    event === 'collection.updated' ||
    event === 'collection.deleted'
  ) {
    keys.push(['collections']);
    keys.push(['collection']);
    keys.push(['discover']);
  } else if (
    event === 'media.queued' ||
    event === 'media.updated' ||
    event === 'media.processed'
  ) {
    keys.push(['media-library']);
    keys.push(['media-detail']);
    keys.push(['community-feed']);
    keys.push(['feed-post']);
    keys.push(['article-detail']);
  } else if (
    event === 'article.published' ||
    event === 'article.updated' ||
    event === 'article.deleted'
  ) {
    keys.push(['articles']);
    keys.push(['article-detail']);
    keys.push(['space-articles']);
    keys.push(['discover']);
  } else if (
    event === 'coauthor.invited' ||
    event === 'coauthor.updated' ||
    event === 'coauthor.removed' ||
    event === 'context_note.submitted' ||
    event === 'context_note.updated' ||
    event === 'context_note.deleted'
  ) {
    keys.push(['article-detail']);
    keys.push(['notifications']);
  } else if (event === 'subcommunity.updated' || event === 'subcommunity.deleted') {
    keys.push(['community-spaces']);
    keys.push(['community-spaces-options']);
    keys.push(['space-detail']);
    keys.push(['space-feed']);
    keys.push(['space-articles']);
  } else if (event === 'command.executed') {
    keys.push(['community-commands']);
  } else if (event === 'podcast.updated') {
    keys.push(['podcasts-shows']);
    keys.push(['podcast-detail']);
  } else if (event === 'event_session.updated') {
    keys.push(['events-list']);
    keys.push(['event-detail']);
  } else if (event === 'org_lead.created' || event === 'org_lead.updated') {
    keys.push(['org-lead-inbox']);
    keys.push(['org-showcases']);
    keys.push(['org-showcase-detail']);
  }

  const seen = new Set<string>();
  const deduped: Array<readonly unknown[]> = [];
  for (const key of keys) {
    const serialized = JSON.stringify(key);
    if (!seen.has(serialized)) {
      seen.add(serialized);
      deduped.push(key);
    }
  }
  return deduped;
}

function appendRealtimeParams(
  baseUrl: string,
  params: { ticket: string; connectionId: string | null; seq: number },
): string {
  const sep = baseUrl.includes('?') ? '&' : '?';
  const qs = new URLSearchParams();
  qs.set('ticket', params.ticket);
  if (params.connectionId) qs.set('connectionId', params.connectionId);
  if (params.seq > 0) qs.set('seq', String(params.seq));
  return `${baseUrl}${sep}${qs.toString()}`;
}

export class RealtimeClient {
  private readonly queryClient: RealtimeQueryClientLike | undefined;
  private readonly fetchImpl: FetchLike | undefined;
  private readonly WebSocketImpl: WebSocketConstructorLike | undefined;
  private readonly EventSourceImpl: EventSourceConstructorLike | undefined;
  private readonly ticketEndpoint: string;
  private readonly transport: RealtimeTransport;
  private readonly backoff: BackoffOptions;
  private readonly invalidationDebounceMs: number;
  private readonly setTimeoutImpl: (fn: () => void, ms: number) => ReturnType<typeof setTimeout>;
  private readonly clearTimeoutImpl: (id: ReturnType<typeof setTimeout>) => void;
  private readonly onEvent: ((envelope: RealtimeEventEnvelope) => void) | undefined;
  private readonly onStatusChange: ((status: RealtimeStatus) => void) | undefined;
  private readonly onSessionRevoked: (() => void) | undefined;
  private readonly onDiagnostic: ((diagnostic: RealtimeDiagnosticPayload) => void) | undefined;

  private status: RealtimeStatus = 'idle';
  private connectionId: string | null = null;
  private lastSeq = 0;
  private attempt = 0;
  private activeTransport: 'ws' | 'sse' | null = null;
  private ws: WebSocketLike | null = null;
  private es: EventSourceLike | null = null;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly invalidationTimers = new Map<string, ReturnType<typeof setTimeout>>();
  private disposed = false;
  private connecting = false;
  private generation = 0;

  constructor(options: RealtimeClientOptions = {}) {
    this.queryClient = options.queryClient;
    this.fetchImpl = options.fetchImpl ?? (typeof globalThis.fetch === 'function' ? globalThis.fetch.bind(globalThis) : undefined);
    this.WebSocketImpl = options.WebSocketImpl ?? (typeof globalThis.WebSocket === 'function' ? (globalThis.WebSocket as unknown as WebSocketConstructorLike) : undefined);
    this.EventSourceImpl = options.EventSourceImpl ?? (typeof globalThis.EventSource === 'function' ? (globalThis.EventSource as unknown as EventSourceConstructorLike) : undefined);
    this.ticketEndpoint = options.ticketEndpoint ?? '/api/proxy/superset/realtime/ticket';
    this.transport = options.transport ?? 'auto';
    this.backoff = options.backoff ?? {};
    const rawDebounce = options.invalidationDebounceMs;
    this.invalidationDebounceMs =
      typeof rawDebounce === 'number' && Number.isFinite(rawDebounce) && rawDebounce > 0
        ? Math.floor(rawDebounce)
        : 0;
    this.setTimeoutImpl = options.setTimeoutImpl ?? ((fn, ms) => globalThis.setTimeout(fn, ms));
    this.clearTimeoutImpl = options.clearTimeoutImpl ?? ((id) => globalThis.clearTimeout(id));
    this.onEvent = options.onEvent;
    this.onStatusChange = options.onStatusChange;
    this.onSessionRevoked = options.onSessionRevoked;
    this.onDiagnostic = options.onDiagnostic;
  }

  getStatus(): RealtimeStatus {
    return this.status;
  }

  getConnectionId(): string | null {
    return this.connectionId;
  }

  getLastSeq(): number {
    return this.lastSeq;
  }

  getAttempt(): number {
    return this.attempt;
  }

  getActiveTransport(): 'ws' | 'sse' | null {
    return this.activeTransport;
  }

  send(payload: Record<string, unknown>): boolean {
    if (this.disposed || !this.ws || this.ws.readyState !== 1 || typeof this.ws.send !== 'function') {
      return false;
    }
    try {
      this.ws.send(JSON.stringify(payload));
      return true;
    } catch {
      return false;
    }
  }

  async sendTyping(channelId: string, isTyping: boolean, rootPostId?: string | null): Promise<void> {
    if (!channelId || this.disposed) return;
    const body = {
      channelId,
      rootPostId: rootPostId ?? null,
      isTyping: Boolean(isTyping),
    };
    const sentOverWs = this.send({ type: 'typing', ...body });
    if (sentOverWs || !this.fetchImpl) return;
    try {
      await this.fetchImpl('/api/proxy/community/channels/typing', {
        method: 'POST',
        credentials: 'same-origin',
        headers: {
          'content-type': 'application/json',
          'x-mf-csrf': '1',
        },
        body: JSON.stringify(body),
      });
    } catch {
      // Typing fallback is best-effort
    }
  }

  async connect(): Promise<void> {
    if (this.connecting || this.status === 'connected' || this.status === 'revoked') {
      return;
    }
    this.disposed = false;
    this.clearReconnectTimer();
    this.connecting = true;
    const gen = ++this.generation;
    this.setStatus(this.attempt > 0 ? 'reconnecting' : 'connecting');

    try {
      await this.establishConnection(gen, this.transport === 'sse' ? 'sse' : 'primary');
    } catch {
      const current = this.getStatus();
      if (!this.disposed && gen === this.generation && current !== 'revoked' && current !== 'disabled') {
        this.scheduleReconnect(gen);
      }
    } finally {
      if (gen === this.generation) {
        this.connecting = false;
      }
    }
  }

  disconnect(): void {
    this.disposed = true;
    this.generation += 1;
    this.connecting = false;
    this.clearReconnectTimer();
    this.clearInvalidationTimers();
    this.closeTransports();
    this.connectionId = null;
    this.lastSeq = 0;
    this.attempt = 0;
    this.activeTransport = null;
    this.setStatus('disconnected');
  }

  private setStatus(next: RealtimeStatus): void {
    if (this.status === next) return;
    this.status = next;
    try {
      this.onStatusChange?.(next);
    } catch {
      // Never let listener throw break client lifecycle
    }
  }

  private clearReconnectTimer(): void {
    if (this.reconnectTimer !== null) {
      try {
        this.clearTimeoutImpl(this.reconnectTimer);
      } catch {
        // Ignore timer cleanup errors
      }
      this.reconnectTimer = null;
    }
  }

  private clearInvalidationTimers(): void {
    for (const timer of this.invalidationTimers.values()) {
      try {
        globalThis.clearTimeout(timer);
      } catch {
        // Ignore timer cleanup errors
      }
    }
    this.invalidationTimers.clear();
  }

  private invalidateQueryKey(queryKey: readonly unknown[]): void {
    if (!this.queryClient) return;
    try {
      void Promise.resolve(this.queryClient.invalidateQueries({ queryKey })).catch(() => {});
    } catch {
      // Ignore queryClient invalidation errors
    }
  }

  private scheduleInvalidations(keys: Array<readonly unknown[]>): void {
    if (!this.queryClient || keys.length === 0) return;
    if (this.invalidationDebounceMs <= 0) {
      for (const queryKey of keys) {
        this.invalidateQueryKey(queryKey);
      }
      return;
    }
    for (const queryKey of keys) {
      const serialized = JSON.stringify(queryKey);
      const existing = this.invalidationTimers.get(serialized);
      if (existing !== undefined) {
        try {
          globalThis.clearTimeout(existing);
        } catch {
          // Ignore timer cleanup errors
        }
      }
      const timer = globalThis.setTimeout(() => {
        this.invalidationTimers.delete(serialized);
        if (this.disposed) return;
        this.invalidateQueryKey(queryKey);
      }, this.invalidationDebounceMs);
      this.invalidationTimers.set(serialized, timer);
    }
  }

  private closeTransports(): void {
    if (this.ws) {
      const sock = this.ws;
      this.ws = null;
      try {
        sock.onopen = null;
        sock.onmessage = null;
        sock.onerror = null;
        sock.onclose = null;
        sock.close(1000, 'client_disconnect');
      } catch {
        // Ignore socket close errors
      }
    }
    if (this.es) {
      const src = this.es;
      this.es = null;
      try {
        src.onopen = null;
        src.onmessage = null;
        src.onerror = null;
        src.close();
      } catch {
        // Ignore EventSource close errors
      }
    }
  }

  private async requestTicket(): Promise<{ kind: 'ok'; data: TicketResponse } | { kind: 'disabled' } | { kind: 'revoked' } | { kind: 'retry' }> {
    if (!this.fetchImpl) return { kind: 'disabled' };
    let res: FetchResponseLike;
    try {
      res = await this.fetchImpl(this.ticketEndpoint, {
        method: 'POST',
        credentials: 'same-origin',
        headers: {
          'content-type': 'application/json',
          'x-mf-csrf': '1',
        },
        body: '{}',
      });
    } catch {
      return { kind: 'retry' };
    }

    if (res.status === 401) {
      return { kind: 'revoked' };
    }
    if (res.status === 403 || res.status === 404) {
      return { kind: 'disabled' };
    }
    if (!res.ok) {
      return { kind: 'retry' };
    }

    let parsed: TicketResponse;
    try {
      parsed = (await res.json()) as TicketResponse;
    } catch {
      return { kind: 'retry' };
    }

    if (parsed?.enabled === false || (!parsed?.wsUrl && !parsed?.sseUrl)) {
      return { kind: 'disabled' };
    }
    if (typeof parsed?.ticket !== 'string' || !parsed.ticket) {
      return { kind: 'retry' };
    }
    return { kind: 'ok', data: parsed };
  }

  private async establishConnection(gen: number, mode: 'primary' | 'sse'): Promise<void> {
    if (this.disposed || gen !== this.generation || this.getStatus() === 'revoked') return;

    const ticketResult = await this.requestTicket();
    if (this.disposed || gen !== this.generation || this.getStatus() === 'revoked') return;

    if (ticketResult.kind === 'revoked') {
      this.handleSessionRevoked();
      return;
    }
    if (ticketResult.kind === 'disabled') {
      this.closeTransports();
      this.activeTransport = null;
      this.setStatus('disabled');
      return;
    }
    if (ticketResult.kind === 'retry') {
      this.scheduleReconnect(gen);
      return;
    }

    const { ticket, wsUrl, sseUrl } = ticketResult.data;
    const ticketStr = ticket as string;

    if (mode === 'primary' && this.transport !== 'sse' && wsUrl && this.WebSocketImpl) {
      this.openWebSocket(gen, wsUrl, sseUrl ?? null, ticketStr);
      return;
    }

    if (this.transport !== 'ws' && sseUrl && this.EventSourceImpl) {
      this.openEventSource(gen, sseUrl, ticketStr);
      return;
    }

    if (this.transport === 'auto' && !this.WebSocketImpl && !this.EventSourceImpl) {
      this.setStatus('disabled');
      return;
    }

    this.scheduleReconnect(gen);
  }

  private openWebSocket(gen: number, wsUrl: string, sseUrl: string | null, ticket: string): void {
    if (!this.WebSocketImpl || this.disposed || gen !== this.generation) return;
    this.closeTransports();

    const targetUrl = appendRealtimeParams(wsUrl, {
      ticket,
      connectionId: this.connectionId,
      seq: this.lastSeq,
    });

    let sock: WebSocketLike;
    try {
      sock = new this.WebSocketImpl(targetUrl);
    } catch {
      if (this.transport === 'auto' && sseUrl && this.EventSourceImpl) {
        void this.establishConnection(gen, 'sse');
        return;
      }
      this.scheduleReconnect(gen);
      return;
    }

    this.ws = sock;
    this.activeTransport = 'ws';
    let receivedConnected = false;
    let settledFailure = false;

    const handleFailure = (closeCode?: number) => {
      if (settledFailure) return;
      settledFailure = true;
      if (this.ws === sock) {
        this.ws = null;
      }
      try {
        sock.onopen = null;
        sock.onmessage = null;
        sock.onerror = null;
        sock.onclose = null;
      } catch {
        // Ignore cleanup errors
      }

      if (this.disposed || gen !== this.generation || this.status === 'revoked' || this.status === 'disabled') return;
      if (closeCode === 4001) {
        this.handleSessionRevoked();
        return;
      }

      this.activeTransport = null;
      if (!receivedConnected && this.transport === 'auto' && sseUrl && this.EventSourceImpl) {
        this.setStatus('reconnecting');
        void this.establishConnection(gen, 'sse');
        return;
      }

      this.scheduleReconnect(gen);
    };

    sock.onmessage = (ev) => {
      if (this.disposed || gen !== this.generation || this.ws !== sock) return;
      const env = this.parseRawEnvelope(ev?.data);
      if (!env) return;
      if (env.event === 'connected') {
        receivedConnected = true;
      }
      this.handleEnvelope(env);
    };

    sock.onerror = () => {
      if (this.disposed || gen !== this.generation || this.ws !== sock) return;
      try {
        sock.close();
      } catch {
        // Ignore close errors after error
      }
      handleFailure();
    };

    sock.onclose = (ev) => {
      handleFailure(ev?.code);
    };
  }

  private openEventSource(gen: number, sseUrl: string, ticket: string): void {
    if (!this.EventSourceImpl || this.disposed || gen !== this.generation) return;
    this.closeTransports();

    const targetUrl = appendRealtimeParams(sseUrl, {
      ticket,
      connectionId: this.connectionId,
      seq: this.lastSeq,
    });

    let src: EventSourceLike;
    try {
      src = new this.EventSourceImpl(targetUrl);
    } catch {
      this.scheduleReconnect(gen);
      return;
    }

    this.es = src;
    this.activeTransport = 'sse';

    const onNamedOrMessage = (eventName: string, ev: { data?: unknown; lastEventId?: string }) => {
      if (this.disposed || gen !== this.generation || this.es !== src) return;
      const parsed = this.parseRawEnvelope(ev?.data, eventName);
      if (!parsed) return;
      if (parsed.seq === undefined && ev?.lastEventId) {
        const parsedSeq = Number.parseInt(ev.lastEventId, 10);
        if (Number.isFinite(parsedSeq) && parsedSeq > 0) parsed.seq = parsedSeq;
      }
      this.handleEnvelope(parsed);
    };

    for (const eventType of SSE_EVENT_TYPES) {
      src.addEventListener(eventType, (ev) => onNamedOrMessage(eventType, ev));
    }
    src.onmessage = (ev) => onNamedOrMessage('message', ev);

    src.onerror = () => {
      if (this.es === src) {
        this.es = null;
      }
      try {
        src.onopen = null;
        src.onmessage = null;
        src.onerror = null;
        // Close immediately so native EventSource does not auto-retry with a consumed single-use ticket.
        src.close();
      } catch {
        // Ignore close errors
      }
      if (this.disposed || gen !== this.generation || this.status === 'revoked' || this.status === 'disabled') return;
      this.activeTransport = null;
      this.scheduleReconnect(gen);
    };
  }

  private parseRawEnvelope(rawData: unknown, fallbackEvent?: string): RealtimeEventEnvelope | null {
    if (typeof rawData !== 'string' || !rawData) return null;
    try {
      const obj = JSON.parse(rawData) as Record<string, unknown>;
      if (!obj || typeof obj !== 'object') return null;
      const event = typeof obj.event === 'string' && obj.event
        ? obj.event
        : (fallbackEvent || 'message');
      const seq = typeof obj.seq === 'number' && Number.isFinite(obj.seq) ? obj.seq : undefined;
      const channelId = typeof obj.channelId === 'string' ? obj.channelId : null;
      const connectionId = typeof obj.connectionId === 'string' ? obj.connectionId : null;
      const payload = (obj.payload && typeof obj.payload === 'object' ? obj.payload : obj) as Record<string, unknown>;
      const emittedAt = typeof obj.emittedAt === 'string' ? obj.emittedAt : undefined;
      return { seq, event, channelId, connectionId, payload, emittedAt };
    } catch {
      return null;
    }
  }

  private handleEnvelope(env: RealtimeEventEnvelope): void {
    if (typeof env.seq === 'number' && Number.isFinite(env.seq) && env.seq > this.lastSeq) {
      this.lastSeq = env.seq;
    }

    if (env.event === 'session.revoked') {
      this.handleSessionRevoked();
      return;
    }

    if (env.event === 'connected') {
      const payloadConnId = env.payload && typeof env.payload.connectionId === 'string'
        ? env.payload.connectionId
        : null;
      const nextConnId = env.connectionId ?? payloadConnId;
      if (nextConnId) {
        this.connectionId = nextConnId;
      }
      this.attempt = 0;
      this.setStatus('connected');
    }

    if (env.event === 'reconnect_diagnostic') {
      const diagnostic = (env.payload ?? {}) as RealtimeDiagnosticPayload;
      try {
        this.onDiagnostic?.(diagnostic);
      } catch {
        // Ignore diagnostic listener error
      }
    }

    const mergedPayload = env.channelId && (!env.payload || env.payload.channelId === undefined)
      ? { ...(env.payload ?? {}), channelId: env.channelId }
      : (env.payload ?? null);
    const keys = getQueryKeysForRealtimeEvent(env.event, mergedPayload);
    if (this.queryClient && keys.length > 0) {
      this.scheduleInvalidations(keys);
    }

    try {
      this.onEvent?.(env);
    } catch {
      // Ignore user callback errors
    }
  }

  private handleSessionRevoked(): void {
    this.generation += 1;
    this.connecting = false;
    this.clearReconnectTimer();
    this.clearInvalidationTimers();
    this.closeTransports();
    this.activeTransport = null;
    this.connectionId = null;
    this.attempt = 0;
    this.setStatus('revoked');
    try {
      this.onSessionRevoked?.();
    } catch {
      // Ignore listener error
    }
  }

  private scheduleReconnect(gen: number): void {
    if (this.disposed || gen !== this.generation || this.status === 'revoked' || this.status === 'disabled') {
      return;
    }
    this.clearReconnectTimer();
    const delay = computeBackoffDelay(this.attempt, this.backoff);
    this.attempt += 1;
    this.setStatus('reconnecting');
    this.reconnectTimer = this.setTimeoutImpl(() => {
      this.reconnectTimer = null;
      if (this.disposed || gen !== this.generation || this.status === 'revoked' || this.status === 'disabled') return;
      this.connecting = true;
      void this.establishConnection(gen, this.transport === 'sse' ? 'sse' : 'primary')
        .catch(() => {
          if (!this.disposed && gen === this.generation && this.status !== 'revoked' && this.status !== 'disabled') {
            this.scheduleReconnect(gen);
          }
        })
        .finally(() => {
          if (gen === this.generation) {
            this.connecting = false;
          }
        });
    }, delay);
  }
}
