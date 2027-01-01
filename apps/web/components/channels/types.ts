export interface WorkspaceChannel {
  id: string;
  slug: string;
  displayName: string;
  channelType: 'public' | 'private' | 'dm' | 'group_dm';
  purpose: string;
  discoverable: boolean;
  archivedAt: string | null;
  unreadCount: number;
  lastReadSeq: number;
  latestSeq: number;
  memberCount: number;
  isMember: boolean;
  myRole: string | null;
  peers?: Array<{ accountId: string; handle: string | null; stageName: string | null }>;
}

export interface SidebarCategory {
  id: string;
  displayName: string;
  sortOrder: number;
  channelIds: string[];
}

export interface ChannelMemberRow {
  accountId: string;
  handle: string | null;
  stageName: string | null;
  isBot?: boolean;
  role: 'owner' | 'admin' | 'member' | 'guest';
  presence?: { status: string; customText?: string };
}

export interface ChannelBookmarkRow {
  id: string;
  channelId: string;
  displayName: string;
  url: string;
  emoji: string;
  sortOrder: number;
}

export interface ChannelPostReactionSummary {
  emojiName: string;
  count: number;
  reactedByMe?: boolean;
  accountIds?: string[];
}

export interface ChannelPostRow {
  id: string;
  seq: number;
  channelId: string;
  authorId: string;
  authorHandle: string | null;
  authorStageName: string | null;
  authorIsBot?: boolean;
  rootPostId: string | null;
  replyToPostId: string | null;
  body: string | null;
  priority: 'standard' | 'important' | 'urgent';
  isPinned: boolean;
  isEphemeral: boolean;
  burnOnRead: boolean;
  burnTtlSeconds: number;
  burnedAt: string | null;
  revealedAt: string | null;
  burnExpiresAt: string | null;
  revision: number;
  replyCount: number;
  reactions: ChannelPostReactionSummary[];
  acknowledgementCount: number;
  acknowledgedByMe: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface CustomEmojiRow {
  id: string;
  name: string;
  glyph: string;
  imageDataUrl: string | null;
  creatorId: string;
}

export interface JoinRequestRow {
  id: string;
  channelId: string;
  requesterId: string;
  requesterHandle: string | null;
  requesterStageName: string | null;
  note: string;
  status: 'PENDING' | 'APPROVED' | 'DECLINED';
  createdAt: string;
}

export interface ServerDraftRow {
  id: string;
  scope: string;
  targetId: string | null;
  rootPostId: string | null;
  payload: { body?: string; priority?: string };
  version: number;
  updatedAt: string;
}

export interface ScheduledPostRow {
  id: string;
  channelId: string;
  payload: { body?: string; priority?: string };
  scheduledAt: string;
  recurrenceRule: string | null;
  status: 'SCHEDULED' | 'SENT' | 'CANCELLED' | 'FAILED';
}

export interface PostReminderRow {
  id: string;
  postId: string;
  remindAt: string;
  note: string;
  completedAt: string | null;
}

export interface PostRevisionRow {
  id: string;
  postId: string;
  revision: number;
  editorId: string;
  editorHandle?: string | null;
  body: string;
  editedAt: string;
}

export interface LookupAccount {
  accountId: string;
  handle: string | null;
  stageName: string | null;
}

export interface RevealedSecretState {
  body: string;
  burnExpiresAt: string;
  burnTtlSeconds: number;
}

export interface TypingUser {
  accountId: string;
  handle: string;
  rootPostId: string | null;
  expiresAtMs: number;
}

export interface SlashCommandOption {
  id: string;
  triggerWord: string;
  displayName: string;
  description: string;
  autoComplete: boolean;
  autoCompleteHint: string;
  enabled: boolean;
}

export interface SlashExecutionResult {
  id: string;
  commandText: string;
  responseType: string;
  responseText: string;
  blockedSsrf: boolean;
  httpStatus: number | null;
  createdAt: string;
}

export const QUICK_EMOJIS = [
  { name: 'thumbsup', glyph: '👍' },
  { name: 'clapper', glyph: '🎬' },
  { name: 'fire', glyph: '🔥' },
  { name: 'white_check_mark', glyph: '✅' },
];

export function asStr(val: unknown, fallback = ''): string {
  return typeof val === 'string' ? val : fallback;
}

export function asBool(val: unknown): boolean {
  return val === true;
}

export function asNum(val: unknown, fallback = 0): number {
  const n = Number(val);
  return Number.isFinite(n) ? n : fallback;
}

export function normalizeChannel(raw: Record<string, unknown>): WorkspaceChannel {
  const myRole = (raw.myRole ?? raw.my_role ?? raw.role ?? null) as string | null;
  const isMember = raw.isMember !== undefined ? Boolean(raw.isMember) : raw.is_member !== undefined ? Boolean(raw.is_member) : Boolean(myRole);
  return {
    id: asStr(raw.id),
    slug: asStr(raw.slug),
    displayName: asStr(raw.displayName ?? raw.display_name, 'Channel'),
    channelType: (raw.channelType ?? raw.channel_type ?? 'public') as WorkspaceChannel['channelType'],
    purpose: asStr(raw.purpose),
    discoverable: asBool(raw.discoverable),
    archivedAt: (raw.archivedAt ?? raw.archived_at ?? null) as string | null,
    unreadCount: asNum(raw.unreadCount ?? raw.unread_count, 0),
    lastReadSeq: asNum(raw.lastReadSeq ?? raw.last_read_seq, 0),
    latestSeq: asNum(raw.latestSeq ?? raw.latest_seq, 0),
    memberCount: asNum(raw.memberCount ?? raw.member_count, 0),
    isMember,
    myRole,
    peers: Array.isArray(raw.peers) ? (raw.peers as WorkspaceChannel['peers']) : undefined,
  };
}

export function normalizeCategory(raw: Record<string, unknown>): SidebarCategory {
  return {
    id: asStr(raw.id),
    displayName: asStr(raw.displayName ?? raw.display_name, 'Category'),
    sortOrder: asNum(raw.sortOrder ?? raw.sort_order, 0),
    channelIds: Array.isArray(raw.channelIds ?? raw.channel_ids)
      ? ((raw.channelIds ?? raw.channel_ids) as string[])
      : [],
  };
}

export function normalizeMember(raw: Record<string, unknown>): ChannelMemberRow {
  const p = (raw.presence && typeof raw.presence === 'object' ? raw.presence : null) as
    | { status?: string; customText?: string }
    | null;
  return {
    accountId: asStr(raw.accountId ?? raw.account_id),
    handle: (raw.handle ?? null) as string | null,
    stageName: (raw.stageName ?? raw.stage_name ?? null) as string | null,
    isBot: asBool(raw.isBot ?? raw.is_bot),
    role: (raw.role ?? 'member') as ChannelMemberRow['role'],
    presence: p
      ? { status: asStr(p.status, 'offline'), customText: asStr(p.customText) }
      : raw.presenceStatus
        ? { status: asStr(raw.presenceStatus, 'offline'), customText: asStr(raw.presenceText) }
        : undefined,
  };
}

export function normalizeBookmark(raw: Record<string, unknown>): ChannelBookmarkRow {
  return {
    id: asStr(raw.id),
    channelId: asStr(raw.channelId ?? raw.channel_id),
    displayName: asStr(raw.displayName ?? raw.display_name),
    url: asStr(raw.url),
    emoji: asStr(raw.emoji),
    sortOrder: asNum(raw.sortOrder ?? raw.sort_order, 0),
  };
}

export function normalizePost(raw: Record<string, unknown>, myAccountId?: string): ChannelPostRow {
  const ackList = Array.isArray(raw.acknowledgements) ? (raw.acknowledgements as Array<{ accountId?: string }>) : null;
  const ackCount = raw.acknowledgementCount !== undefined
    ? asNum(raw.acknowledgementCount)
    : raw.ackCount !== undefined
      ? asNum(raw.ackCount)
      : ackList
        ? ackList.length
        : 0;
  const ackByMe = raw.acknowledgedByMe !== undefined
    ? Boolean(raw.acknowledgedByMe)
    : ackList && myAccountId
      ? ackList.some((a) => a.accountId === myAccountId)
      : false;
  const rawReactions = Array.isArray(raw.reactions) ? (raw.reactions as Array<Record<string, unknown>>) : [];
  const reactions: ChannelPostReactionSummary[] = rawReactions.map((r) => {
    const accountIds = Array.isArray(r.accountIds) ? (r.accountIds as string[]) : undefined;
    return {
      emojiName: asStr(r.emojiName ?? r.emoji_name),
      count: asNum(r.count, accountIds ? accountIds.length : 1),
      reactedByMe: r.reactedByMe !== undefined
        ? Boolean(r.reactedByMe)
        : accountIds && myAccountId
          ? accountIds.includes(myAccountId)
          : false,
      accountIds,
    };
  });

  return {
    id: asStr(raw.id),
    seq: asNum(raw.seq, 0),
    channelId: asStr(raw.channelId ?? raw.channel_id),
    authorId: asStr(raw.authorId ?? raw.author_id),
    authorHandle: (raw.authorHandle ?? raw.author_handle ?? null) as string | null,
    authorStageName: (raw.authorStageName ?? raw.author_stage_name ?? null) as string | null,
    authorIsBot: asBool(raw.authorIsBot ?? raw.author_is_bot),
    rootPostId: (raw.rootPostId ?? raw.root_post_id ?? null) as string | null,
    replyToPostId: (raw.replyToPostId ?? raw.reply_to_post_id ?? null) as string | null,
    body: raw.body === null || raw.body === undefined ? null : String(raw.body),
    priority: (raw.priority ?? 'standard') as ChannelPostRow['priority'],
    isPinned: asBool(raw.isPinned ?? raw.is_pinned),
    isEphemeral: asBool(raw.isEphemeral ?? raw.is_ephemeral),
    burnOnRead: asBool(raw.burnOnRead ?? raw.burn_on_read),
    burnTtlSeconds: asNum(raw.burnTtlSeconds ?? raw.burn_ttl_seconds, 10),
    burnedAt: (raw.burnedAt ?? raw.burned_at ?? null) as string | null,
    revealedAt: (raw.revealedAt ?? raw.revealed_at ?? null) as string | null,
    burnExpiresAt: (raw.burnExpiresAt ?? raw.burn_expires_at ?? null) as string | null,
    revision: asNum(raw.revision, 1),
    replyCount: asNum(raw.replyCount ?? raw.reply_count, 0),
    reactions,
    acknowledgementCount: ackCount,
    acknowledgedByMe: ackByMe,
    createdAt: asStr(raw.createdAt ?? raw.created_at),
    updatedAt: asStr(raw.updatedAt ?? raw.updated_at),
  };
}

export function slugifyChannelName(name: string): string {
  return name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
}

export function clampDraftPriority(val: unknown): 'standard' | 'important' | 'urgent' {
  return val === 'important' || val === 'urgent' ? val : 'standard';
}

export function formatLocalDateTimeInput(date: Date): string {
  const local = new Date(date.getTime() - date.getTimezoneOffset() * 60_000);
  return local.toISOString().slice(0, 16);
}

export function formatChannelLabel(ch: WorkspaceChannel, myAccountId?: string): string {
  if (ch.channelType === 'dm' || ch.channelType === 'group_dm') {
    if (ch.peers && ch.peers.length > 0) {
      const others = ch.peers.filter((p) => p.accountId !== myAccountId);
      const list = others.length > 0 ? others : ch.peers;
      const names = list.map((p) => (p.handle ? `@${p.handle}` : p.stageName || 'Member'));
      if (names.length > 0) return names.join(', ');
    }
  }
  return ch.displayName;
}
