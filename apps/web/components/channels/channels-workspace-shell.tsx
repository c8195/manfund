'use client';

import { SmilePlus } from 'lucide-react';
import dynamic from 'next/dynamic';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useToast } from '../toast-provider';
import { Alert, Badge, EmptyState, ErrorBoundary } from '../ui';
import { apiFetch, formatApiError } from '../../lib/api';
import { useAuth } from '../../lib/auth-context';
import { useI18n } from '../../lib/i18n';
import type { RealtimeEventEnvelope } from '../../lib/realtime-client';
import { useUnsavedChangesGuard } from '../../lib/use-unsaved-changes';
import { ChannelPostCard } from './channel-post-card';
import { ChannelSidebar } from './channel-sidebar';
import { ChannelTimelinePane } from './channel-timeline-pane';
import { CHANNELS_COPY } from './copy';
import {
  asNum,
  asStr,
  clampDraftPriority,
  formatChannelLabel,
  formatLocalDateTimeInput,
  normalizeBookmark,
  normalizeCategory,
  normalizeChannel,
  normalizeMember,
  normalizePost,
  slugifyChannelName,
  type ChannelBookmarkRow,
  type ChannelMemberRow,
  type ChannelPostRow,
  type CustomEmojiRow,
  type JoinRequestRow,
  type LookupAccount,
  type PostReminderRow,
  type PostRevisionRow,
  type RevealedSecretState,
  type ScheduledPostRow,
  type ServerDraftRow,
  type SidebarCategory,
  type SlashCommandOption,
  type SlashExecutionResult,
  type TypingUser,
  type WorkspaceChannel,
} from './types';

const DynamicInspectorPane = dynamic(
  () => import('./inspector-pane').then((m) => m.InspectorPane),
  { ssr: true },
);

const DynamicCreateChannelModal = dynamic(
  () => import('./create-channel-modal').then((m) => m.CreateChannelModal),
  { ssr: false },
);

const DynamicCreateDmModal = dynamic(
  () => import('./create-dm-modal').then((m) => m.CreateDmModal),
  { ssr: false },
);

const DynamicCustomEmojiModal = dynamic(
  () => import('./custom-emoji-modal').then((m) => m.CustomEmojiModal),
  { ssr: false },
);

export function ChannelsWorkspace({ defaultScope }: { defaultScope: 'channels' | 'messages' }) {
  const { account, realtimeConnectionId, realtimeStatus, sendTyping, addRealtimeListener } = useAuth();
  const { locale, t } = useI18n();
  const c = CHANNELS_COPY[locale];
  const { showToast } = useToast();

  const [mobilePane, setMobilePane] = useState<'browse' | 'chat' | 'inspector'>('chat');
  const [inspectorTab, setInspectorTab] = useState<'thread' | 'members' | 'info'>('thread');
  const [notice, setNotice] = useState<{ tone: 'info' | 'success' | 'warning' | 'danger'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  // Left sidebar state
  const [channels, setChannels] = useState<WorkspaceChannel[]>([]);
  const [categories, setCategories] = useState<SidebarCategory[]>([]);
  const [collapsedCategories, setCollapsedCategories] = useState<Record<string, boolean>>({});
  const [searchFilter, setSearchFilter] = useState('');
  const [selectedChannelId, setSelectedChannelId] = useState<string | null>(null);
  const [myPresence, setMyPresence] = useState<'online' | 'away' | 'dnd' | 'offline'>('online');
  const [myPresenceText, setMyPresenceText] = useState('');

  // Create Channel modal state
  const [createChannelOpen, setCreateChannelOpen] = useState(false);
  const [newChName, setNewChName] = useState('');
  const [newChSlug, setNewChSlug] = useState('');
  const [newChType, setNewChType] = useState<'public' | 'private'>('public');
  const [newChPurpose, setNewChPurpose] = useState('');
  const [newChDiscoverable, setNewChDiscoverable] = useState(false);

  // Create DM / Group DM modal state (ZERO raw UUID inputs!)
  const [createDmOpen, setCreateDmOpen] = useState(false);
  const [dmLookupQuery, setDmLookupQuery] = useState('');
  const [dmLookupResults, setDmLookupResults] = useState<LookupAccount[]>([]);
  const [selectedDmPeers, setSelectedDmPeers] = useState<LookupAccount[]>([]);
  const [dmTitle, setDmTitle] = useState('');

  // Category creation state
  const [newCategoryName, setNewCategoryName] = useState('');
  const [showNewCategoryForm, setShowNewCategoryForm] = useState(false);

  // Active channel data
  const [posts, setPosts] = useState<ChannelPostRow[]>([]);
  const [members, setMembers] = useState<ChannelMemberRow[]>([]);
  const [bookmarks, setBookmarks] = useState<ChannelBookmarkRow[]>([]);
  const [emojis, setEmojis] = useState<CustomEmojiRow[]>([]);
  const [joinRequests, setJoinRequests] = useState<JoinRequestRow[]>([]);
  const [drafts, setDrafts] = useState<ServerDraftRow[]>([]);
  const [scheduledPosts, setScheduledPosts] = useState<ScheduledPostRow[]>([]);
  const [reminders, setReminders] = useState<PostReminderRow[]>([]);
  const [pinnedOnly, setPinnedOnly] = useState(false);

  // Burn-on-read volatile state (purged immediately on post.burned or expiry)
  const [revealedSecrets, setRevealedSecrets] = useState<Record<string, RevealedSecretState>>({});
  const [nowMs, setNowMs] = useState(() => Date.now());

  // Composer state
  const [composerBody, setComposerBody] = useState('');
  const [composerPriority, setComposerPriority] = useState<'standard' | 'important' | 'urgent'>('standard');
  const [composerBurnOnRead, setComposerBurnOnRead] = useState(false);
  const [composerBurnTtl, setComposerBurnTtl] = useState(10);
  const [composerScheduleMode, setComposerScheduleMode] = useState(false);
  const [composerScheduledAt, setComposerScheduledAt] = useState('');
  const [composerRecurrence, setComposerRecurrence] = useState<'' | 'daily' | 'weekly' | 'monthly'>('');
  const [draftStatusText, setDraftStatusText] = useState<string | null>(null);
  const draftVersionRef = useRef<number | undefined>(undefined);
  const lastSyncedMainDraftRef = useRef<string | null>(null);
  const lastTypingSentAtRef = useRef<number>(0);

  // Typing indicators per channel
  const [typingUsers, setTypingUsers] = useState<Record<string, TypingUser[]>>({});

  // Post interactions (edit, emoji picker, reminder, revisions)
  const [editingPostId, setEditingPostId] = useState<string | null>(null);
  const [editingBody, setEditingBody] = useState('');
  const [reactionPickerPostId, setReactionPickerPostId] = useState<string | null>(null);
  const [reminderPostId, setReminderPostId] = useState<string | null>(null);
  const [reminderAt, setReminderAt] = useState('');
  const [reminderNote, setReminderNote] = useState('');
  const [revisionPostId, setRevisionPostId] = useState<string | null>(null);
  const [revisions, setRevisions] = useState<PostRevisionRow[]>([]);

  // Custom Emoji modal
  const [emojiModalOpen, setEmojiModalOpen] = useState(false);
  const [emojiName, setEmojiName] = useState('');
  const [emojiGlyph, setEmojiGlyph] = useState('');
  const [emojiDataUrl, setEmojiDataUrl] = useState<string | null>(null);

  // Bookmark form
  const [bookmarkFormOpen, setBookmarkFormOpen] = useState(false);
  const [bmDisplayName, setBmDisplayName] = useState('');
  const [bmUrl, setBmUrl] = useState('https://');
  const [bmEmoji, setBmEmoji] = useState('🔗');

  // Thread inspector state
  const [activeThreadRootId, setActiveThreadRootId] = useState<string | null>(null);
  const [threadReplies, setThreadReplies] = useState<ChannelPostRow[]>([]);
  const [threadBody, setThreadBody] = useState('');
  const threadDraftVersionRef = useRef<number | undefined>(undefined);
  const lastSyncedThreadDraftRef = useRef<string | null>(null);

  const composerBodyRef = useRef(composerBody);
  composerBodyRef.current = composerBody;
  const composerPriorityRef = useRef(composerPriority);
  composerPriorityRef.current = composerPriority;
  const selectedChannelIdRef = useRef(selectedChannelId);
  selectedChannelIdRef.current = selectedChannelId;
  const activeThreadRootIdRef = useRef(activeThreadRootId);
  activeThreadRootIdRef.current = activeThreadRootId;

  // Members inspector lookup state (ZERO raw UUID inputs!)
  const [inviteLookupQuery, setInviteLookupQuery] = useState('');
  const [inviteLookupResults, setInviteLookupResults] = useState<LookupAccount[]>([]);

  // Channel edit state
  const [editChName, setEditChName] = useState('');
  const [editChPurpose, setEditChPurpose] = useState('');
  const [editChDiscoverable, setEditChDiscoverable] = useState(false);

  // Composer emoji insert popover & slash command state
  const [composerEmojiOpen, setComposerEmojiOpen] = useState(false);
  const [slashCommands, setSlashCommands] = useState<SlashCommandOption[]>([]);
  const [lastSlashResult, setLastSlashResult] = useState<SlashExecutionResult | null>(null);

  const activeChannel = useMemo(
    () => channels.find((ch) => ch.id === selectedChannelId) ?? null,
    [channels, selectedChannelId],
  );

  // Tick every 250ms only while at least one burn-on-read secret is locally revealed
  const hasActiveSecrets = Object.keys(revealedSecrets).length > 0;
  useEffect(() => {
    if (!hasActiveSecrets) return;
    const timer = window.setInterval(() => {
      const current = Date.now();
      setNowMs(current);
      setRevealedSecrets((prev) => {
        let changed = false;
        const next: Record<string, RevealedSecretState> = {};
        for (const [id, sec] of Object.entries(prev)) {
          const exp = new Date(sec.burnExpiresAt).getTime();
          if (Number.isFinite(exp) && exp > current) {
            next[id] = sec;
          } else {
            changed = true;
          }
        }
        return changed ? next : prev;
      });
    }, 250);
    return () => window.clearInterval(timer);
  }, [hasActiveSecrets]);

  // Prune expired typing indicators every second
  useEffect(() => {
    const timer = window.setInterval(() => {
      const now = Date.now();
      setTypingUsers((prev) => {
        let changed = false;
        const next: Record<string, TypingUser[]> = {};
        for (const [chId, list] of Object.entries(prev)) {
          const active = list.filter((u) => u.expiresAtMs > now);
          if (active.length !== list.length) changed = true;
          if (active.length > 0) next[chId] = active;
        }
        return changed ? next : prev;
      });
    }, 1000);
    return () => window.clearInterval(timer);
  }, []);

  const loadWorkspaceBase = useCallback(async () => {
    if (!account) return;
    const [chRes, catRes, emoRes, remRes, jrRes] = await Promise.all([
      apiFetch<{ channels?: Record<string, unknown>[] }>('community/channels'),
      apiFetch<{ categories?: Record<string, unknown>[] }>('community/categories'),
      apiFetch<{ emojis?: Record<string, unknown>[] }>('community/emojis'),
      apiFetch<{ reminders?: Record<string, unknown>[] }>('community/reminders'),
      apiFetch<{ joinRequests?: Record<string, unknown>[]; requests?: Record<string, unknown>[] }>('community/join-requests'),
    ]);

    if (chRes.ok) {
      const list = (chRes.data.channels ?? []).map(normalizeChannel);
      setChannels(list);
      setSelectedChannelId((prev) => {
        if (prev && list.some((ch) => ch.id === prev)) return prev;
        if (defaultScope === 'messages') {
          return list.find((ch) => ch.channelType === 'dm' || ch.channelType === 'group_dm')?.id ?? list[0]?.id ?? null;
        }
        return list.find((ch) => ch.channelType !== 'dm' && ch.channelType !== 'group_dm')?.id ?? list[0]?.id ?? null;
      });
    }
    if (catRes.ok) {
      setCategories((catRes.data.categories ?? []).map(normalizeCategory));
    }
    if (emoRes.ok) {
      setEmojis(
        (emoRes.data.emojis ?? []).map((e) => ({
          id: asStr(e.id),
          name: asStr(e.name),
          glyph: asStr(e.glyph),
          imageDataUrl: (e.imageDataUrl ?? e.image_data_url ?? null) as string | null,
          creatorId: asStr(e.creatorId ?? e.creator_id),
        })),
      );
    }
    if (remRes.ok) {
      setReminders(
        (remRes.data.reminders ?? []).map((r) => ({
          id: asStr(r.id),
          postId: asStr(r.postId ?? r.post_id),
          remindAt: asStr(r.remindAt ?? r.remind_at),
          note: asStr(r.note),
          completedAt: (r.completedAt ?? r.completed_at ?? null) as string | null,
        })),
      );
    }
    if (jrRes.ok) {
      const rows = jrRes.data.joinRequests ?? jrRes.data.requests ?? [];
      setJoinRequests(
        rows.map((r) => ({
          id: asStr(r.id),
          channelId: asStr(r.channelId ?? r.channel_id),
          requesterId: asStr(r.requesterId ?? r.requester_id),
          requesterHandle: (r.requesterHandle ?? r.requester_handle ?? null) as string | null,
          requesterStageName: (r.requesterStageName ?? r.requester_stage_name ?? null) as string | null,
          note: asStr(r.note),
          status: (r.status ?? 'PENDING') as JoinRequestRow['status'],
          createdAt: asStr(r.createdAt ?? r.created_at),
        })),
      );
    }
  }, [account, defaultScope]);

  const loadChannelDetails = useCallback(async (channelId: string, isMember: boolean) => {
    if (!account) return;
    if (!isMember) {
      setPosts([]);
      setMembers([]);
      setBookmarks([]);
      setDrafts([]);
      setScheduledPosts([]);
      setDraftStatusText(null);
      draftVersionRef.current = undefined;
      lastSyncedMainDraftRef.current = null;
      threadDraftVersionRef.current = undefined;
      lastSyncedThreadDraftRef.current = null;
      return;
    }

    const [pRes, mRes, bRes, dRes, sRes, jrRes, cmdRes] = await Promise.all([
      apiFetch<{ posts?: Record<string, unknown>[] }>(`community/channels/posts?channelId=${encodeURIComponent(channelId)}&limit=100`),
      apiFetch<{ members?: Record<string, unknown>[] }>(`community/channels/members?channelId=${encodeURIComponent(channelId)}`),
      apiFetch<{ bookmarks?: Record<string, unknown>[] }>(`community/bookmarks?channelId=${encodeURIComponent(channelId)}`),
      apiFetch<{ drafts?: Record<string, unknown>[] }>(`community/drafts?targetId=${encodeURIComponent(channelId)}`),
      apiFetch<{ scheduledPosts?: Record<string, unknown>[] }>(`community/scheduled-posts?channelId=${encodeURIComponent(channelId)}`),
      apiFetch<{ joinRequests?: Record<string, unknown>[]; requests?: Record<string, unknown>[] }>(`community/join-requests?channelId=${encodeURIComponent(channelId)}`),
      apiFetch<{ commands?: Record<string, unknown>[] }>(`community/commands?channelId=${encodeURIComponent(channelId)}`),
    ]);

    if (selectedChannelIdRef.current && selectedChannelIdRef.current !== channelId) {
      return;
    }

    if (cmdRes.ok) {
      setSlashCommands(
        (cmdRes.data.commands ?? []).map((cmd) => ({
          id: asStr(cmd.id),
          triggerWord: asStr(cmd.triggerWord ?? cmd.trigger_word),
          displayName: asStr(cmd.displayName ?? cmd.display_name),
          description: asStr(cmd.description),
          autoComplete: cmd.autoComplete !== undefined ? Boolean(cmd.autoComplete) : Boolean(cmd.auto_complete),
          autoCompleteHint: asStr(cmd.autoCompleteHint ?? cmd.auto_complete_hint),
          enabled: cmd.enabled !== undefined ? Boolean(cmd.enabled) : true,
        })),
      );
    }

    if (pRes.ok) {
      const normalized = (pRes.data.posts ?? []).map((p) => normalizePost(p, account.accountId));
      setPosts(normalized);
      setRevealedSecrets((prev) => {
        let changed = false;
        const next = { ...prev };
        for (const p of normalized) {
          if (p.burnedAt && next[p.id]) {
            delete next[p.id];
            changed = true;
          }
        }
        return changed ? next : prev;
      });
    }
    if (mRes.ok) {
      setMembers((mRes.data.members ?? []).map(normalizeMember));
    }
    if (bRes.ok) {
      setBookmarks((bRes.data.bookmarks ?? []).map(normalizeBookmark));
    }
    if (dRes.ok) {
      const list = (dRes.data.drafts ?? []).map((d) => ({
        id: asStr(d.id),
        scope: asStr(d.scope),
        targetId: (d.targetId ?? d.target_id ?? null) as string | null,
        rootPostId: (d.rootPostId ?? d.root_post_id ?? null) as string | null,
        payload: (d.payload && typeof d.payload === 'object' ? d.payload : {}) as { body?: string; priority?: string },
        version: asNum(d.version, 1),
        updatedAt: asStr(d.updatedAt ?? d.updated_at),
      }));
      setDrafts(list);
      const mainDraft = list.find((d) => d.targetId === channelId && !d.rootPostId);
      if (mainDraft) {
        draftVersionRef.current = mainDraft.version;
        const hydratedBody = mainDraft.payload.body ?? '';
        const hydratedPriority = clampDraftPriority(mainDraft.payload.priority);
        if (!composerBodyRef.current) {
          lastSyncedMainDraftRef.current = `${channelId}:${hydratedBody}:${hydratedPriority}`;
          composerBodyRef.current = hydratedBody;
          composerPriorityRef.current = hydratedPriority;
          setComposerBody(hydratedBody);
          setComposerPriority(hydratedPriority);
        } else if (
          composerBodyRef.current === hydratedBody &&
          composerPriorityRef.current === hydratedPriority
        ) {
          lastSyncedMainDraftRef.current = `${channelId}:${hydratedBody}:${hydratedPriority}`;
        }
      } else {
        draftVersionRef.current = undefined;
        lastSyncedMainDraftRef.current = null;
      }
    }
    if (sRes.ok) {
      setScheduledPosts(
        (sRes.data.scheduledPosts ?? []).map((sp) => ({
          id: asStr(sp.id),
          channelId: asStr(sp.channelId ?? sp.channel_id),
          payload: (sp.payload && typeof sp.payload === 'object' ? sp.payload : {}) as { body?: string; priority?: string },
          scheduledAt: asStr(sp.scheduledAt ?? sp.scheduled_at),
          recurrenceRule: (sp.recurrenceRule ?? sp.recurrence_rule ?? null) as string | null,
          status: (sp.status ?? 'SCHEDULED') as ScheduledPostRow['status'],
        })),
      );
    }
    if (jrRes.ok) {
      const rows = jrRes.data.joinRequests ?? jrRes.data.requests ?? [];
      const mapped: JoinRequestRow[] = rows.map((r) => ({
        id: asStr(r.id),
        channelId: asStr(r.channelId ?? r.channel_id),
        requesterId: asStr(r.requesterId ?? r.requester_id),
        requesterHandle: (r.requesterHandle ?? r.requester_handle ?? null) as string | null,
        requesterStageName: (r.requesterStageName ?? r.requester_stage_name ?? null) as string | null,
        note: asStr(r.note),
        status: (r.status ?? 'PENDING') as JoinRequestRow['status'],
        createdAt: asStr(r.createdAt ?? r.created_at),
      }));
      setJoinRequests((prev) => [...prev.filter((r) => r.channelId !== channelId), ...mapped]);
    }
  }, [account]);

  const loadThreadReplies = useCallback(async (channelId: string, rootPostId: string) => {
    if (!account) return;
    const res = await apiFetch<{ posts?: Record<string, unknown>[] }>(
      `community/channels/posts?channelId=${encodeURIComponent(channelId)}&rootPostId=${encodeURIComponent(rootPostId)}&limit=100`,
    );
    if (res.ok) {
      setThreadReplies((res.data.posts ?? []).map((p) => normalizePost(p, account.accountId)));
    }
  }, [account]);

  useEffect(() => {
    void loadWorkspaceBase();
  }, [loadWorkspaceBase]);

  useEffect(() => {
    if (!activeChannel) return;
    setEditChName(activeChannel.displayName);
    setEditChPurpose(activeChannel.purpose);
    setEditChDiscoverable(activeChannel.discoverable);
    setActiveThreadRootId(null);
    setThreadReplies([]);
    setThreadBody('');
    setComposerBody('');
    setComposerPriority('standard');
    setDraftStatusText(null);
    setLastSlashResult(null);
    setRevisionPostId(null);
    setRevisions([]);
    composerBodyRef.current = '';
    composerPriorityRef.current = 'standard';
    draftVersionRef.current = undefined;
    threadDraftVersionRef.current = undefined;
    lastSyncedMainDraftRef.current = null;
    lastSyncedThreadDraftRef.current = null;
    void loadChannelDetails(activeChannel.id, activeChannel.isMember);
  }, [activeChannel?.id, activeChannel?.isMember, loadChannelDetails]);

  useEffect(() => {
    if (activeChannel && activeThreadRootId) {
      void loadThreadReplies(activeChannel.id, activeThreadRootId);
      const existing = drafts.find((d) => d.targetId === activeChannel.id && d.rootPostId === activeThreadRootId);
      const nextThreadBody = existing?.payload.body ?? '';
      threadDraftVersionRef.current = existing?.version;
      lastSyncedThreadDraftRef.current = existing ? `${activeChannel.id}:${activeThreadRootId}:${nextThreadBody}` : null;
      setThreadBody(nextThreadBody);
    } else {
      threadDraftVersionRef.current = undefined;
      lastSyncedThreadDraftRef.current = null;
    }
  }, [activeChannel?.id, activeThreadRootId, loadThreadReplies]);

  // Live Realtime Listener
  useEffect(() => {
    return addRealtimeListener((env: RealtimeEventEnvelope) => {
      const p = (env.payload && typeof env.payload === 'object' ? env.payload : {}) as Record<string, unknown>;
      const eventChannelId = env.channelId ?? (typeof p.channelId === 'string' ? p.channelId : null);

      if (env.event === 'post.burned') {
        const burnedPostId = asStr(p.id ?? p.postId);
        if (burnedPostId) {
          setRevealedSecrets((prev) => {
            if (!prev[burnedPostId]) return prev;
            const next = { ...prev };
            delete next[burnedPostId];
            return next;
          });
          setPosts((prev) =>
            prev.map((post) =>
              post.id === burnedPostId
                ? { ...post, body: '[BURNED]', burnedAt: asStr(p.burnedAt, new Date().toISOString()) }
                : post,
            ),
          );
          setThreadReplies((prev) =>
            prev.map((post) =>
              post.id === burnedPostId
                ? { ...post, body: '[BURNED]', burnedAt: asStr(p.burnedAt, new Date().toISOString()) }
                : post,
            ),
          );
        }
        return;
      }

      if (env.event === 'typing.updated') {
        const chId = eventChannelId;
        const typerId = asStr(p.accountId);
        if (!chId || !typerId || typerId === account?.accountId) return;
        const isTyping = p.isTyping !== false;
        const rootId = typeof p.rootPostId === 'string' && p.rootPostId ? p.rootPostId : null;
        const knownMember = members.find((m) => m.accountId === typerId);
        const handleLabel = knownMember?.handle ? `@${knownMember.handle}` : (knownMember?.stageName || '@member');

        setTypingUsers((prev) => {
          const existing = prev[chId] ?? [];
          const filtered = existing.filter((u) => u.accountId !== typerId);
          if (!isTyping) {
            return { ...prev, [chId]: filtered };
          }
          return {
            ...prev,
            [chId]: [...filtered, { accountId: typerId, handle: handleLabel, rootPostId: rootId, expiresAtMs: Date.now() + 4000 }],
          };
        });
        return;
      }

      if (env.event === 'draft.updated' || env.event === 'draft.deleted') {
        const incomingConn = env.connectionId ?? (typeof p.connectionId === 'string' ? p.connectionId : null);
        if (incomingConn && realtimeConnectionId && incomingConn === realtimeConnectionId) {
          return;
        }
        const eventRootPostId = typeof p.rootPostId === 'string' && p.rootPostId ? p.rootPostId : null;
        if (activeChannel && (p.targetId === activeChannel.id || !p.targetId)) {
          const targetChannelId = activeChannel.id;
          void apiFetch<{ drafts?: Record<string, unknown>[] }>(`community/drafts?targetId=${encodeURIComponent(targetChannelId)}`).then((dRes) => {
            if (!dRes.ok || selectedChannelIdRef.current !== targetChannelId) return;
            const list = (dRes.data.drafts ?? []).map((d) => ({
              id: asStr(d.id),
              scope: asStr(d.scope),
              targetId: (d.targetId ?? d.target_id ?? null) as string | null,
              rootPostId: (d.rootPostId ?? d.root_post_id ?? null) as string | null,
              payload: (d.payload && typeof d.payload === 'object' ? d.payload : {}) as { body?: string; priority?: string },
              version: asNum(d.version, 1),
              updatedAt: asStr(d.updatedAt ?? d.updated_at),
            }));
            setDrafts(list);

            if (!eventRootPostId) {
              const mainDraft = list.find((d) => d.targetId === targetChannelId && !d.rootPostId);
              if (mainDraft) {
                const nextBody = mainDraft.payload.body ?? '';
                const nextPriority = clampDraftPriority(mainDraft.payload.priority);
                draftVersionRef.current = mainDraft.version;
                lastSyncedMainDraftRef.current = `${targetChannelId}:${nextBody}:${nextPriority}`;
                composerBodyRef.current = nextBody;
                composerPriorityRef.current = nextPriority;
                setComposerBody(nextBody);
                setComposerPriority(nextPriority);
                setDraftStatusText('Draft saved');
              } else {
                draftVersionRef.current = undefined;
                lastSyncedMainDraftRef.current = null;
                composerBodyRef.current = '';
                composerPriorityRef.current = 'standard';
                setComposerBody('');
                setComposerPriority('standard');
                setDraftStatusText(null);
              }
            } else if (activeThreadRootIdRef.current && eventRootPostId === activeThreadRootIdRef.current) {
              const currentThreadId = activeThreadRootIdRef.current;
              const tDraft = list.find((d) => d.targetId === targetChannelId && d.rootPostId === currentThreadId);
              if (tDraft) {
                const nextThreadBody = tDraft.payload.body ?? '';
                threadDraftVersionRef.current = tDraft.version;
                lastSyncedThreadDraftRef.current = `${targetChannelId}:${currentThreadId}:${nextThreadBody}`;
                setThreadBody(nextThreadBody);
              } else {
                threadDraftVersionRef.current = undefined;
                lastSyncedThreadDraftRef.current = null;
                setThreadBody('');
              }
            }
          });
        }
        return;
      }

      if (
        env.event.startsWith('post.') ||
        env.event.startsWith('reaction.') ||
        env.event === 'bookmark.updated' ||
        env.event === 'channel.post' ||
        env.event === 'channel.updated' ||
        env.event === 'channel.created' ||
        env.event === 'channel.member_added' ||
        env.event === 'channel.member_removed' ||
        env.event === 'join_request.updated' ||
        env.event === 'presence.updated'
      ) {
        void loadWorkspaceBase();
        if (activeChannel && (!eventChannelId || eventChannelId === activeChannel.id)) {
          void loadChannelDetails(activeChannel.id, activeChannel.isMember);
          if (activeThreadRootId) {
            void loadThreadReplies(activeChannel.id, activeThreadRootId);
          }
        }
      }
    });
  }, [
    addRealtimeListener,
    account?.accountId,
    activeChannel,
    activeThreadRootId,
    members,
    realtimeConnectionId,
    loadWorkspaceBase,
    loadChannelDetails,
    loadThreadReplies,
  ]);

  // Search accounts via superset/accounts/lookup (NEVER raw UUIDs!)
  useEffect(() => {
    if (!createDmOpen) return;
    const timer = window.setTimeout(async () => {
      const res = await apiFetch<{ accounts?: LookupAccount[] }>(`superset/accounts/lookup?q=${encodeURIComponent(dmLookupQuery.trim())}`);
      if (res.ok) {
        setDmLookupResults((res.data.accounts ?? []).filter((a) => a.accountId !== account?.accountId));
      }
    }, 150);
    return () => window.clearTimeout(timer);
  }, [createDmOpen, dmLookupQuery, account?.accountId]);

  useEffect(() => {
    if (inspectorTab !== 'members' && !inviteLookupQuery) return;
    const timer = window.setTimeout(async () => {
      const res = await apiFetch<{ accounts?: LookupAccount[] }>(`superset/accounts/lookup?q=${encodeURIComponent(inviteLookupQuery.trim())}`);
      if (res.ok) {
        setInviteLookupResults((res.data.accounts ?? []).filter((a) => a.accountId !== account?.accountId));
      }
    }, 150);
    return () => window.clearTimeout(timer);
  }, [inspectorTab, inviteLookupQuery, account?.accountId]);

  // Debounced auto-save for main composer server_draft
  useEffect(() => {
    if (!activeChannel || !activeChannel.isMember) return;
    const trimmed = composerBody.trim();
    if (!trimmed && draftVersionRef.current === undefined) return;
    const draftKey = `${activeChannel.id}:${composerBody}:${composerPriority}`;
    if (lastSyncedMainDraftRef.current === draftKey) return;

    const timer = window.setTimeout(async () => {
      const scope = activeChannel.channelType === 'dm' || activeChannel.channelType === 'group_dm' ? 'dm' : 'channel';
      const headers: Record<string, string> = {};
      if (realtimeConnectionId) headers['x-mf-connection-id'] = realtimeConnectionId;

      if (!trimmed) {
        const delRes = await apiFetch('community/drafts/delete', {
          method: 'POST',
          headers,
          body: { scope, targetId: activeChannel.id, connectionId: realtimeConnectionId },
        });
        if (delRes.ok) {
          draftVersionRef.current = undefined;
          lastSyncedMainDraftRef.current = null;
          setDraftStatusText(null);
        }
        return;
      }

      const res = await apiFetch<{ draft?: { version?: number } }>('community/drafts/upsert', {
        method: 'POST',
        headers,
        body: {
          scope,
          targetId: activeChannel.id,
          payload: { body: composerBody, priority: composerPriority },
          expectedVersion: draftVersionRef.current,
          connectionId: realtimeConnectionId,
        },
      });
      if (res.ok) {
        if (res.data.draft?.version) draftVersionRef.current = res.data.draft.version;
        lastSyncedMainDraftRef.current = draftKey;
        setDraftStatusText('Draft saved');
      } else if (res.status === 409) {
        setDraftStatusText('Draft updated in another tab');
      }
    }, 650);

    return () => window.clearTimeout(timer);
  }, [composerBody, composerPriority, activeChannel?.id, activeChannel?.isMember, activeChannel?.channelType, realtimeConnectionId]);

  // Debounced auto-save for thread-scoped server_draft
  useEffect(() => {
    if (!activeChannel || !activeChannel.isMember || !activeThreadRootId) return;
    const trimmed = threadBody.trim();
    if (!trimmed && threadDraftVersionRef.current === undefined) return;
    const threadDraftKey = `${activeChannel.id}:${activeThreadRootId}:${threadBody}`;
    if (lastSyncedThreadDraftRef.current === threadDraftKey) return;

    const timer = window.setTimeout(async () => {
      const scope = activeChannel.channelType === 'dm' || activeChannel.channelType === 'group_dm' ? 'dm' : 'channel';
      const headers: Record<string, string> = {};
      if (realtimeConnectionId) headers['x-mf-connection-id'] = realtimeConnectionId;

      if (!trimmed) {
        const delRes = await apiFetch('community/drafts/delete', {
          method: 'POST',
          headers,
          body: { scope, targetId: activeChannel.id, rootPostId: activeThreadRootId, connectionId: realtimeConnectionId },
        });
        if (delRes.ok) {
          threadDraftVersionRef.current = undefined;
          lastSyncedThreadDraftRef.current = null;
        }
        return;
      }

      const res = await apiFetch<{ draft?: { version?: number } }>('community/drafts/upsert', {
        method: 'POST',
        headers,
        body: {
          scope,
          targetId: activeChannel.id,
          rootPostId: activeThreadRootId,
          payload: { body: threadBody },
          expectedVersion: threadDraftVersionRef.current,
          connectionId: realtimeConnectionId,
        },
      });
      if (res.ok) {
        if (res.data.draft?.version) threadDraftVersionRef.current = res.data.draft.version;
        lastSyncedThreadDraftRef.current = threadDraftKey;
      }
    }, 650);

    return () => window.clearTimeout(timer);
  }, [threadBody, activeChannel?.id, activeChannel?.isMember, activeChannel?.channelType, activeThreadRootId, realtimeConnectionId]);

  async function handleCreateChannel(e: React.FormEvent) {
    e.preventDefault();
    const slug = newChSlug.trim() || slugifyChannelName(newChName);
    setBusy(true);
    setNotice(null);
    const res = await apiFetch<{ channel?: { id?: string } }>('community/channels/create', {
      method: 'POST',
      body: {
        displayName: newChName.trim(),
        slug,
        channelType: newChType,
        purpose: newChPurpose.trim(),
        discoverable: newChType === 'private' ? newChDiscoverable : false,
      },
    });
    setBusy(false);
    if (!res.ok) {
      setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) });
      return;
    }
    setCreateChannelOpen(false);
    setNewChName('');
    setNewChSlug('');
    setNewChPurpose('');
    setNewChDiscoverable(false);
    await loadWorkspaceBase();
    if (res.data.channel?.id) setSelectedChannelId(res.data.channel.id);
    setNotice({ tone: 'success', text: `Channel #${slug} created.` });
  }

  async function handleCreateDm(e: React.FormEvent) {
    e.preventDefault();
    if (selectedDmPeers.length === 0) return;
    setBusy(true);
    setNotice(null);
    const peerHandles = selectedDmPeers.map((p) => p.handle).filter((h): h is string => Boolean(h));
    const peerAccountIds = selectedDmPeers.map((p) => p.accountId);
    const res = await apiFetch<{ channel?: { id?: string } }>('community/channels/dm', {
      method: 'POST',
      body: {
        peerHandles: peerHandles.length === selectedDmPeers.length ? peerHandles : undefined,
        peerAccountIds,
        displayName: dmTitle.trim() || undefined,
      },
    });
    setBusy(false);
    if (!res.ok) {
      setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) });
      return;
    }
    setCreateDmOpen(false);
    setSelectedDmPeers([]);
    setDmLookupQuery('');
    setDmTitle('');
    await loadWorkspaceBase();
    if (res.data.channel?.id) {
      setSelectedChannelId(res.data.channel.id);
      setMobilePane('chat');
    }
  }

  async function handleComposerSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!activeChannel || !composerBody.trim()) return;
    setBusy(true);
    setNotice(null);
    void sendTyping(activeChannel.id, false);

    const trimmedInput = composerBody.trim();
    if (!composerScheduleMode && !composerBurnOnRead && trimmedInput.startsWith('/')) {
      const slashMatch = /^\/([a-z0-9_-]{2,32})(?:\s+([\s\S]*))?$/i.exec(trimmedInput);
      const matchedCmd = slashMatch
        ? slashCommands.find((cmd) => cmd.triggerWord.toLowerCase() === slashMatch[1].toLowerCase())
        : undefined;
      if (matchedCmd) {
        const execRes = await apiFetch<{
          ok?: boolean;
          error?: string;
          blockedSsrf?: boolean;
          execution?: SlashExecutionResult;
        }>('community/commands/execute', {
          method: 'POST',
          body: {
            commandId: matchedCmd.id,
            triggerWord: matchedCmd.triggerWord,
            channelId: activeChannel.id,
            commandText: trimmedInput,
          },
        });
        setBusy(false);
        if (execRes.data?.execution) {
          setLastSlashResult(execRes.data.execution);
        }
        if (!execRes.ok) {
          setNotice({
            tone: 'danger',
            text: execRes.data?.blockedSsrf
              ? 'Slash command blocked by SSRF protection.'
              : formatApiError(execRes.error, execRes.status),
          });
          return;
        }
        const scope = activeChannel.channelType === 'dm' || activeChannel.channelType === 'group_dm' ? 'dm' : 'channel';
        const headers: Record<string, string> = {};
        if (realtimeConnectionId) headers['x-mf-connection-id'] = realtimeConnectionId;
        await apiFetch('community/drafts/delete', {
          method: 'POST',
          headers,
          body: { scope, targetId: activeChannel.id, connectionId: realtimeConnectionId },
        });
        draftVersionRef.current = undefined;
        lastSyncedMainDraftRef.current = null;
        composerBodyRef.current = '';
        setDraftStatusText(null);
        setComposerBody('');
        setNotice({ tone: 'success', text: `Executed /${matchedCmd.triggerWord}` });
        await loadChannelDetails(activeChannel.id, true);
        return;
      }
    }

    if (composerScheduleMode) {
      if (!composerScheduledAt) {
        setBusy(false);
        setNotice({ tone: 'danger', text: 'Choose a future date and time for this scheduled post.' });
        return;
      }
      const res = await apiFetch('community/scheduled-posts/create', {
        method: 'POST',
        body: {
          channelId: activeChannel.id,
          body: composerBody.trim(),
          scheduledAt: new Date(composerScheduledAt).toISOString(),
          recurrenceRule: composerRecurrence || undefined,
          priority: composerPriority,
        },
      });
      setBusy(false);
      if (!res.ok) {
        setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) });
        return;
      }
      const scope = activeChannel.channelType === 'dm' || activeChannel.channelType === 'group_dm' ? 'dm' : 'channel';
      const headers: Record<string, string> = {};
      if (realtimeConnectionId) headers['x-mf-connection-id'] = realtimeConnectionId;
      if (draftVersionRef.current !== undefined) {
        await apiFetch('community/drafts/delete', {
          method: 'POST',
          headers,
          body: { scope, targetId: activeChannel.id, connectionId: realtimeConnectionId },
        });
      }
      draftVersionRef.current = undefined;
      lastSyncedMainDraftRef.current = null;
      composerBodyRef.current = '';
      composerPriorityRef.current = 'standard';
      setDraftStatusText(null);
      setComposerBody('');
      setComposerPriority('standard');
      setComposerScheduleMode(false);
      setComposerScheduledAt('');
      setComposerRecurrence('');
      await loadChannelDetails(activeChannel.id, true);
      setNotice({ tone: 'success', text: 'Scheduled post queued.' });
      return;
    }

    const res = await apiFetch<{ post?: Record<string, unknown> }>('community/channels/posts/create', {
      method: 'POST',
      body: {
        channelId: activeChannel.id,
        body: composerBody.trim(),
        priority: composerPriority,
        burnOnRead: composerBurnOnRead,
        burnTtlSeconds: composerBurnOnRead ? composerBurnTtl : undefined,
      },
    });
    setBusy(false);
    if (!res.ok) {
      setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) });
      return;
    }
    const scope = activeChannel.channelType === 'dm' || activeChannel.channelType === 'group_dm' ? 'dm' : 'channel';
    const headers: Record<string, string> = {};
    if (realtimeConnectionId) headers['x-mf-connection-id'] = realtimeConnectionId;
    await apiFetch('community/drafts/delete', {
      method: 'POST',
      headers,
      body: { scope, targetId: activeChannel.id, connectionId: realtimeConnectionId },
    });
    draftVersionRef.current = undefined;
    lastSyncedMainDraftRef.current = null;
    composerBodyRef.current = '';
    composerPriorityRef.current = 'standard';
    setDraftStatusText(null);
    setComposerBody('');
    setComposerPriority('standard');
    setComposerBurnOnRead(false);
    await loadChannelDetails(activeChannel.id, true);
  }

  async function handleThreadSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!activeChannel || !activeThreadRootId || !threadBody.trim()) return;
    setBusy(true);
    void sendTyping(activeChannel.id, false, activeThreadRootId);
    const res = await apiFetch('community/channels/posts/create', {
      method: 'POST',
      body: {
        channelId: activeChannel.id,
        rootPostId: activeThreadRootId,
        replyToPostId: activeThreadRootId,
        body: threadBody.trim(),
      },
    });
    setBusy(false);
    if (!res.ok) {
      setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) });
      return;
    }
    const scope = activeChannel.channelType === 'dm' || activeChannel.channelType === 'group_dm' ? 'dm' : 'channel';
    const headers: Record<string, string> = {};
    if (realtimeConnectionId) headers['x-mf-connection-id'] = realtimeConnectionId;
    await apiFetch('community/drafts/delete', {
      method: 'POST',
      headers,
      body: { scope, targetId: activeChannel.id, rootPostId: activeThreadRootId, connectionId: realtimeConnectionId },
    });
    threadDraftVersionRef.current = undefined;
    lastSyncedThreadDraftRef.current = null;
    setThreadBody('');
    await loadThreadReplies(activeChannel.id, activeThreadRootId);
    await loadChannelDetails(activeChannel.id, true);
  }

  async function handleRevealSecret(postId: string) {
    setBusy(true);
    setNotice(null);
    const res = await apiFetch<{
      burned?: boolean;
      body?: string;
      burnExpiresAt?: string;
      burnTtlSeconds?: number;
    }>('community/channels/posts/reveal', {
      method: 'POST',
      body: { postId },
    });
    setBusy(false);
    if (!res.ok) {
      setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) });
      return;
    }
    if (res.data.burned || !res.data.body || res.data.body === '[BURNED]') {
      setNotice({ tone: 'warning', text: 'This burn-on-read message has already been wiped.' });
      if (activeChannel) await loadChannelDetails(activeChannel.id, true);
      return;
    }
    setNowMs(Date.now());
    setRevealedSecrets((prev) => ({
      ...prev,
      [postId]: {
        body: res.data.body as string,
        burnExpiresAt: res.data.burnExpiresAt || new Date(Date.now() + 10_000).toISOString(),
        burnTtlSeconds: res.data.burnTtlSeconds ?? 10,
      },
    }));
  }

  async function handleBurnNow(postId: string) {
    setBusy(true);
    const res = await apiFetch('community/channels/posts/burn', {
      method: 'POST',
      body: { postId },
    });
    setBusy(false);
    setRevealedSecrets((prev) => {
      const next = { ...prev };
      delete next[postId];
      return next;
    });
    if (!res.ok) {
      setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) });
      return;
    }
    if (activeChannel) await loadChannelDetails(activeChannel.id, true);
  }

  async function handleSaveEdit(postId: string) {
    if (!editingBody.trim()) return;
    setBusy(true);
    const res = await apiFetch('community/channels/posts/edit', {
      method: 'POST',
      body: { postId, body: editingBody.trim() },
    });
    setBusy(false);
    if (!res.ok) {
      setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) });
      return;
    }
    setEditingPostId(null);
    setEditingBody('');
    if (activeChannel) await loadChannelDetails(activeChannel.id, true);
  }

  async function handleOpenRevisions(postId: string) {
    setRevisionPostId(postId);
    setInspectorTab('info');
    setMobilePane('inspector');
    const res = await apiFetch<{ revisions?: PostRevisionRow[] }>(
      `community/channels/posts/revisions?postId=${encodeURIComponent(postId)}`,
    );
    if (res.ok) {
      setRevisions(res.data.revisions ?? []);
    }
  }

  async function handleRestoreRevision(postId: string, revision: number) {
    setBusy(true);
    const res = await apiFetch('community/channels/posts/restore', {
      method: 'POST',
      body: { postId, revision },
    });
    setBusy(false);
    if (!res.ok) {
      setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) });
      return;
    }
    setNotice({ tone: 'success', text: `Restored revision #${revision}.` });
    if (activeChannel) await loadChannelDetails(activeChannel.id, true);
    await handleOpenRevisions(postId);
  }

  async function handleToggleReaction(postId: string, emojiName: string) {
    const res = await apiFetch('community/reactions/toggle', {
      method: 'POST',
      body: { postId, emojiName },
    });
    if (!res.ok) {
      setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) });
      return;
    }
    setReactionPickerPostId(null);
    if (activeChannel) {
      await loadChannelDetails(activeChannel.id, true);
      if (activeThreadRootId) await loadThreadReplies(activeChannel.id, activeThreadRootId);
    }
  }

  async function handleToggleAcknowledge(post: ChannelPostRow) {
    const res = await apiFetch('community/channels/posts/acknowledge', {
      method: 'POST',
      body: { postId: post.id, acknowledged: !post.acknowledgedByMe },
    });
    if (!res.ok) {
      setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) });
      return;
    }
    if (activeChannel) await loadChannelDetails(activeChannel.id, true);
  }

  async function handleTogglePin(post: ChannelPostRow) {
    const priorPinned = post.isPinned;
    const targetPinned = !priorPinned;
    const res = await apiFetch('community/channels/posts/pin', {
      method: 'POST',
      body: { postId: post.id, pinned: targetPinned },
    });
    if (!res.ok) {
      setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) });
      return;
    }
    if (activeChannel) await loadChannelDetails(activeChannel.id, true);
    showToast({
      title: targetPinned ? c.postPinnedToast : c.postUnpinnedToast,
      tone: 'success',
      action: {
        label: c.undoLabel,
        onClick: async () => {
          const undoRes = await apiFetch('community/channels/posts/pin', {
            method: 'POST',
            body: { postId: post.id, pinned: priorPinned },
          });
          if (!undoRes.ok) {
            setNotice({ tone: 'danger', text: formatApiError(undoRes.error, undoRes.status) });
            return;
          }
          setNotice({ tone: 'info', text: c.pinRestoredToast });
          if (activeChannel) await loadChannelDetails(activeChannel.id, true);
        },
      },
    });
  }

  async function handleCreateReminder(postId: string) {
    if (!reminderAt) return;
    setBusy(true);
    const res = await apiFetch('community/reminders/create', {
      method: 'POST',
      body: {
        postId,
        remindAt: new Date(reminderAt).toISOString(),
        note: reminderNote.trim(),
      },
    });
    setBusy(false);
    if (!res.ok) {
      setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) });
      return;
    }
    setReminderPostId(null);
    setReminderNote('');
    await loadWorkspaceBase();
    setNotice({ tone: 'success', text: 'Reminder scheduled.' });
  }

  async function handleCreateEmoji(e: React.FormEvent) {
    e.preventDefault();
    const cleanName = emojiName.trim().toLowerCase();
    setBusy(true);
    const res = await apiFetch('community/emojis/create', {
      method: 'POST',
      body: {
        name: cleanName,
        glyph: emojiGlyph.trim() || undefined,
        imageDataUrl: emojiDataUrl || undefined,
      },
    });
    setBusy(false);
    if (!res.ok) {
      setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) });
      return;
    }
    setEmojiModalOpen(false);
    setEmojiName('');
    setEmojiGlyph('');
    setEmojiDataUrl(null);
    await loadWorkspaceBase();
    setNotice({ tone: 'success', text: `Custom emoji :${cleanName}: added.` });
  }

  async function handleEmojiFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.type !== 'image/png' || file.size > 40 * 1024) {
      setNotice({ tone: 'danger', text: 'Custom emoji images must be PNG files under 40 KiB.' });
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') setEmojiDataUrl(reader.result);
    };
    reader.readAsDataURL(file);
  }

  async function handleCreateCategory(e: React.FormEvent) {
    e.preventDefault();
    if (!newCategoryName.trim()) return;
    setBusy(true);
    const res = await apiFetch('community/categories/upsert', {
      method: 'POST',
      body: {
        displayName: newCategoryName.trim(),
        sortOrder: categories.length,
        channelIds: activeChannel ? [activeChannel.id] : [],
      },
    });
    setBusy(false);
    if (!res.ok) {
      setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) });
      return;
    }
    setNewCategoryName('');
    setShowNewCategoryForm(false);
    await loadWorkspaceBase();
  }

  async function handleReorderCategory(categoryId: string, direction: -1 | 1) {
    const idx = categories.findIndex((cat) => cat.id === categoryId);
    const targetIdx = idx + direction;
    if (idx < 0 || targetIdx < 0 || targetIdx >= categories.length) return;
    const reordered = [...categories];
    const [moved] = reordered.splice(idx, 1);
    reordered.splice(targetIdx, 0, moved);
    setCategories(reordered);
    await apiFetch('community/categories/order', {
      method: 'POST',
      body: { categoryIds: reordered.map((cat) => cat.id) },
    });
  }

  async function handleAssignChannelToCategory(category: SidebarCategory, channelId: string) {
    const has = category.channelIds.includes(channelId);
    const nextIds = has
      ? category.channelIds.filter((id) => id !== channelId)
      : [...category.channelIds, channelId];
    const res = await apiFetch('community/categories/upsert', {
      method: 'POST',
      body: {
        id: category.id,
        displayName: category.displayName,
        sortOrder: category.sortOrder,
        channelIds: nextIds,
      },
    });
    if (res.ok) await loadWorkspaceBase();
  }

  async function handlePresenceChange(status: 'online' | 'away' | 'dnd' | 'offline') {
    setMyPresence(status);
    await apiFetch('superset/presence', {
      method: 'POST',
      body: { status, customText: myPresenceText.trim() },
    });
  }

  function handleTypingKeystroke(value: string, rootPostId: string | null = null) {
    if (!activeChannel) return;
    const now = Date.now();
    if (value.trim().length > 0 && now - lastTypingSentAtRef.current > 1500) {
      lastTypingSentAtRef.current = now;
      void sendTyping(activeChannel.id, true, rootPostId);
    } else if (value.trim().length === 0) {
      void sendTyping(activeChannel.id, false, rootPostId);
    }
  }

  const filteredChannels = useMemo(() => {
    const q = searchFilter.trim().toLowerCase();
    if (!q) return channels;
    return channels.filter((ch) => {
      const label = formatChannelLabel(ch, account?.accountId).toLowerCase();
      return label.includes(q) || ch.slug.toLowerCase().includes(q);
    });
  }, [channels, searchFilter, account?.accountId]);

  const categorizedIds = useMemo(() => {
    const set = new Set<string>();
    for (const cat of categories) {
      for (const id of cat.channelIds) set.add(id);
    }
    return set;
  }, [categories]);

  const roomChannels = filteredChannels.filter(
    (ch) => (ch.channelType === 'public' || (ch.channelType === 'private' && ch.isMember)) && !categorizedIds.has(ch.id),
  );
  const dmChannels = filteredChannels.filter(
    (ch) => (ch.channelType === 'dm' || ch.channelType === 'group_dm') && !categorizedIds.has(ch.id),
  );
  const discoverableChannels = filteredChannels.filter(
    (ch) => ch.channelType === 'private' && ch.discoverable && !ch.isMember,
  );

  const visiblePosts = useMemo(() => {
    const topLevel = posts.filter((p) => !p.rootPostId);
    return pinnedOnly ? topLevel.filter((p) => p.isPinned) : topLevel;
  }, [posts, pinnedOnly]);

  const threadRootPost = useMemo(
    () => posts.find((p) => p.id === activeThreadRootId) ?? null,
    [posts, activeThreadRootId],
  );

  const activeTypingHandles = useMemo(() => {
    if (!activeChannel) return [];
    const list = typingUsers[activeChannel.id] ?? [];
    return list.filter((u) => !u.rootPostId).map((u) => u.handle);
  }, [typingUsers, activeChannel]);

  const slashSuggestions = useMemo(() => {
    if (composerBurnOnRead || composerScheduleMode || !composerBody.startsWith('/')) return [];
    const afterSlash = composerBody.slice(1);
    if (/\s/.test(afterSlash)) return [];
    const q = afterSlash.toLowerCase();
    return slashCommands.filter((cmd) => cmd.enabled && cmd.autoComplete && cmd.triggerWord.toLowerCase().startsWith(q));
  }, [composerBody, composerBurnOnRead, composerScheduleMode, slashCommands]);

  const threadTypingHandles = useMemo(() => {
    if (!activeChannel || !activeThreadRootId) return [];
    const list = typingUsers[activeChannel.id] ?? [];
    return list.filter((u) => u.rootPostId === activeThreadRootId).map((u) => u.handle);
  }, [typingUsers, activeChannel, activeThreadRootId]);

  const isChannelAdmin = activeChannel?.myRole === 'owner' || activeChannel?.myRole === 'admin';

  const hasUnsavedChannelChanges = Boolean(
    editingPostId !== null ||
      (activeChannel?.isMember &&
        ((composerBody.trim().length > 0 &&
          lastSyncedMainDraftRef.current !== `${activeChannel.id}:${composerBody}:${composerPriority}`) ||
          (activeThreadRootId &&
            threadBody.trim().length > 0 &&
            lastSyncedThreadDraftRef.current !== `${activeChannel.id}:${activeThreadRootId}:${threadBody}`))),
  );

  useUnsavedChangesGuard(hasUnsavedChannelChanges);

  if (!account) {
    return (
      <EmptyState
        title={defaultScope === 'messages' ? t('messagesTitle') : t('channelsTitle')}
        body={c.signInMsg}
      />
    );
  }

  function renderPostCard(post: ChannelPostRow, inThread = false) {
    return (
      <ChannelPostCard
        key={post.id}
        post={post}
        inThread={inThread}
        accountId={account!.accountId}
        activeChannel={activeChannel}
        isChannelAdmin={isChannelAdmin}
        members={members}
        emojis={emojis}
        revealed={revealedSecrets[post.id]}
        nowMs={nowMs}
        busy={busy}
        copy={c}
        editLabel={t('edit')}
        saveLabel={t('save')}
        cancelLabel={t('cancel')}
        editingPostId={editingPostId}
        setEditingPostId={setEditingPostId}
        editingBody={editingBody}
        setEditingBody={setEditingBody}
        reactionPickerPostId={reactionPickerPostId}
        setReactionPickerPostId={setReactionPickerPostId}
        reminderPostId={reminderPostId}
        setReminderPostId={setReminderPostId}
        reminderAt={reminderAt}
        setReminderAt={setReminderAt}
        reminderNote={reminderNote}
        setReminderNote={setReminderNote}
        onBurnNow={(postId) => void handleBurnNow(postId)}
        onRevealSecret={(postId) => void handleRevealSecret(postId)}
        onSaveEdit={(postId) => void handleSaveEdit(postId)}
        onToggleReaction={(postId, emoji) => void handleToggleReaction(postId, emoji)}
        onToggleAcknowledge={(p) => void handleToggleAcknowledge(p)}
        onOpenThread={(postId) => {
          setActiveThreadRootId(postId);
          setInspectorTab('thread');
          setMobilePane('inspector');
        }}
        onOpenRevisions={(postId) => void handleOpenRevisions(postId)}
        onTogglePin={(p) => void handleTogglePin(p)}
        onUpdatePriority={(postId, priority) => {
          void apiFetch('community/channels/posts/priority', {
            method: 'POST',
            body: { postId, priority },
          }).then(async (res) => {
            if (!res.ok) setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) });
            else if (activeChannel) await loadChannelDetails(activeChannel.id, true);
          });
        }}
        onOpenEmojiModal={() => setEmojiModalOpen(true)}
        onCreateReminder={(postId) => void handleCreateReminder(postId)}
        formatLocalDateTimeInput={formatLocalDateTimeInput}
      />
    );
  }

  return (
    <ErrorBoundary>
    <div className="mf-chat-shell">
      <div className="mf-row-between">
        <div>
          <p className="mf-eyebrow">
            {defaultScope === 'messages' ? c.eyebrowMessages : c.eyebrowChannels}
          </p>
          <h1 className="mf-h1" style={{ fontSize: 'clamp(1.35rem, 2.5vw, 1.8rem)', marginBottom: 0 }}>
            {defaultScope === 'messages' ? c.headingMessages : c.headingChannels}
          </h1>
        </div>
        <div className="mf-row">
          <Badge tone={realtimeStatus === 'connected' ? 'success' : 'neutral'}>
            {locale === 'en' ? `Realtime: ${realtimeStatus}` : `${t('liveSyncLabel')}: ${realtimeStatus}`}
          </Badge>
          <button type="button" className="mf-btn mf-btn-secondary mf-btn-sm" onClick={() => setEmojiModalOpen(true)}>
            <SmilePlus size={14} /> {c.customEmoji}
          </button>
        </div>
      </div>

      {notice && <Alert tone={notice.tone}>{notice.text}</Alert>}

      {/* Mobile 375px Pane Switcher */}
      <div className="mf-chat-mobile-tabs" role="tablist" aria-label="Workspace panes">
        <button
          type="button"
          role="tab"
          aria-selected={mobilePane === 'browse'}
          className={`mf-btn mf-btn-sm ${mobilePane === 'browse' ? 'mf-btn-primary' : 'mf-btn-secondary'}`}
          onClick={() => setMobilePane('browse')}
        >
          {c.channelsTab} ({channels.length})
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={mobilePane === 'chat'}
          className={`mf-btn mf-btn-sm ${mobilePane === 'chat' ? 'mf-btn-primary' : 'mf-btn-secondary'}`}
          onClick={() => setMobilePane('chat')}
        >
          {c.chatTab}
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={mobilePane === 'inspector'}
          className={`mf-btn mf-btn-sm ${mobilePane === 'inspector' ? 'mf-btn-primary' : 'mf-btn-secondary'}`}
          onClick={() => setMobilePane('inspector')}
        >
          {c.inspectorTab}
        </button>
      </div>

      <div className="mf-chat-layout">
        <ChannelSidebar
          accountId={account.accountId}
          copy={c}
          mobileHidden={mobilePane !== 'browse'}
          searchFilter={searchFilter}
          setSearchFilter={setSearchFilter}
          onOpenCreateChannel={() => setCreateChannelOpen(true)}
          onOpenCreateDm={() => setCreateDmOpen(true)}
          showNewCategoryForm={showNewCategoryForm}
          setShowNewCategoryForm={setShowNewCategoryForm}
          newCategoryName={newCategoryName}
          setNewCategoryName={setNewCategoryName}
          onCreateCategory={(e) => void handleCreateCategory(e)}
          busy={busy}
          categories={categories}
          collapsedCategories={collapsedCategories}
          onToggleCollapseCategory={(catId) => setCollapsedCategories((p) => ({ ...p, [catId]: !p[catId] }))}
          filteredChannels={filteredChannels}
          activeChannel={activeChannel}
          selectedChannelId={selectedChannelId}
          onSelectChannel={(chId) => {
            setSelectedChannelId(chId);
            setMobilePane('chat');
          }}
          onAssignChannelToCategory={(cat, chId) => void handleAssignChannelToCategory(cat, chId)}
          onReorderCategory={(catId, dir) => void handleReorderCategory(catId, dir)}
          onDeleteCategory={(catId) => {
            void apiFetch('community/categories/delete', {
              method: 'POST',
              body: { categoryId: catId },
            }).then(() => loadWorkspaceBase());
          }}
          roomChannels={roomChannels}
          dmChannels={dmChannels}
          discoverableChannels={discoverableChannels}
          myPresence={myPresence}
          onPresenceChange={(status) => void handlePresenceChange(status)}
          myPresenceText={myPresenceText}
          setMyPresenceText={setMyPresenceText}
        />

        <ChannelTimelinePane
          accountId={account.accountId}
          accountHandle={account.handle}
          activeChannel={activeChannel}
          mobileHidden={mobilePane !== 'chat'}
          copy={c}
          saveLabel={t('save')}
          busy={busy}
          pinnedOnly={pinnedOnly}
          setPinnedOnly={setPinnedOnly}
          membersCount={members.length}
          bookmarks={bookmarks}
          bookmarkFormOpen={bookmarkFormOpen}
          setBookmarkFormOpen={setBookmarkFormOpen}
          bmEmoji={bmEmoji}
          setBmEmoji={setBmEmoji}
          bmDisplayName={bmDisplayName}
          setBmDisplayName={setBmDisplayName}
          bmUrl={bmUrl}
          setBmUrl={setBmUrl}
          onMarkChannelRead={() => {
            if (!activeChannel) return;
            void apiFetch('community/channels/read', {
              method: 'POST',
              body: { channelId: activeChannel.id },
            }).then(() => loadWorkspaceBase());
          }}
          onOpenMembersInspector={() => {
            setInspectorTab('members');
            setMobilePane('inspector');
          }}
          onReorderBookmark={(idx) => {
            if (!activeChannel) return;
            const reordered = [...bookmarks];
            const [moved] = reordered.splice(idx, 1);
            reordered.splice(idx - 1, 0, moved);
            void apiFetch('community/bookmarks/reorder', {
              method: 'POST',
              body: { channelId: activeChannel.id, bookmarkIds: reordered.map((b) => b.id) },
            }).then(() => loadChannelDetails(activeChannel.id, true));
          }}
          onDeleteBookmark={(bookmarkId) => {
            if (!activeChannel) return;
            void apiFetch('community/bookmarks/delete', {
              method: 'POST',
              body: { bookmarkId, channelId: activeChannel.id },
            }).then(() => loadChannelDetails(activeChannel.id, true));
          }}
          onSaveBookmark={() => {
            if (!activeChannel) return;
            void apiFetch('community/bookmarks/upsert', {
              method: 'POST',
              body: {
                channelId: activeChannel.id,
                displayName: bmDisplayName.trim(),
                url: bmUrl.trim(),
                emoji: bmEmoji.trim(),
              },
            }).then(async (res) => {
              if (!res.ok) {
                setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) });
                return;
              }
              setBmDisplayName('');
              setBmUrl('https://');
              setBookmarkFormOpen(false);
              await loadChannelDetails(activeChannel.id, true);
            });
          }}
          joinRequests={joinRequests}
          onWithdrawJoinRequest={(requestId) => {
            void apiFetch('community/join-requests/withdraw', {
              method: 'POST',
              body: { requestId },
            }).then(() => loadWorkspaceBase());
          }}
          onRequestJoinChannel={(channelId) => {
            void apiFetch('community/join-requests/create', {
              method: 'POST',
              body: { channelId, note: 'Requesting access' },
            }).then(async (res) => {
              if (!res.ok) {
                setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) });
                return;
              }
              setNotice({ tone: 'success', text: 'Join request sent to channel admins.' });
              await loadWorkspaceBase();
            });
          }}
          onJoinPublicChannel={(channelId, handle) => {
            void apiFetch('community/channels/members/invite', {
              method: 'POST',
              body: { channelId, handle },
            }).then(async (res) => {
              if (res.ok) await loadWorkspaceBase();
            });
          }}
          visiblePosts={visiblePosts}
          renderPostCard={renderPostCard}
          activeTypingHandles={activeTypingHandles}
          composerPriority={composerPriority}
          setComposerPriority={setComposerPriority}
          composerBurnOnRead={composerBurnOnRead}
          setComposerBurnOnRead={setComposerBurnOnRead}
          composerBurnTtl={composerBurnTtl}
          setComposerBurnTtl={setComposerBurnTtl}
          composerScheduleMode={composerScheduleMode}
          setComposerScheduleMode={setComposerScheduleMode}
          composerScheduledAt={composerScheduledAt}
          setComposerScheduledAt={setComposerScheduledAt}
          composerRecurrence={composerRecurrence}
          setComposerRecurrence={setComposerRecurrence}
          composerEmojiOpen={composerEmojiOpen}
          setComposerEmojiOpen={setComposerEmojiOpen}
          draftStatusText={draftStatusText}
          emojis={emojis}
          composerBody={composerBody}
          setComposerBody={setComposerBody}
          hasUnsavedChanges={hasUnsavedChannelChanges}
          slashSuggestions={slashSuggestions}
          lastSlashResult={lastSlashResult}
          setLastSlashResult={setLastSlashResult}
          onTypingKeystroke={(value) => handleTypingKeystroke(value, null)}
          onTypingBlur={() => {
            if (activeChannel) void sendTyping(activeChannel.id, false, null);
          }}
          onComposerSubmit={(e) => void handleComposerSubmit(e)}
          onOpenCreateChannel={() => setCreateChannelOpen(true)}
        />

        <DynamicInspectorPane
          accountId={account.accountId}
          activeChannel={activeChannel}
          isChannelAdmin={isChannelAdmin}
          mobileHidden={mobilePane !== 'inspector'}
          inspectorTab={inspectorTab}
          setInspectorTab={setInspectorTab}
          copy={c}
          cancelLabel={t('cancel')}
          closeLabel={t('close')}
          busy={busy}
          threadRootPost={threadRootPost}
          threadReplies={threadReplies}
          threadTypingHandles={threadTypingHandles}
          threadBody={threadBody}
          setThreadBody={setThreadBody}
          onTypingKeystroke={(value, rootId) => handleTypingKeystroke(value, rootId)}
          onThreadSubmit={(e) => void handleThreadSubmit(e)}
          renderPostCard={renderPostCard}
          members={members}
          inviteLookupQuery={inviteLookupQuery}
          setInviteLookupQuery={setInviteLookupQuery}
          inviteLookupResults={inviteLookupResults}
          onInviteMember={(u) => {
            if (!activeChannel) return;
            void apiFetch('community/channels/members/invite', {
              method: 'POST',
              body: {
                channelId: activeChannel.id,
                handle: u.handle ?? undefined,
                accountId: u.accountId,
              },
            }).then(async (res) => {
              if (!res.ok) {
                setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) });
                return;
              }
              setInviteLookupQuery('');
              await loadChannelDetails(activeChannel.id, true);
            });
          }}
          onChangeMemberRole={(targetAccountId, role) => {
            if (!activeChannel) return;
            void apiFetch('community/channels/members/role', {
              method: 'POST',
              body: { channelId: activeChannel.id, accountId: targetAccountId, role },
            }).then(async (res) => {
              if (!res.ok) setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) });
              await loadChannelDetails(activeChannel.id, true);
            });
          }}
          onKickMember={(targetAccountId) => {
            if (!activeChannel) return;
            void apiFetch('community/channels/members/kick', {
              method: 'POST',
              body: { channelId: activeChannel.id, accountId: targetAccountId },
            }).then(async (res) => {
              if (!res.ok) setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) });
              await loadChannelDetails(activeChannel.id, true);
            });
          }}
          onLeaveChannel={() => {
            if (!activeChannel) return;
            void apiFetch('community/channels/members/kick', {
              method: 'POST',
              body: { channelId: activeChannel.id, accountId: account.accountId },
            }).then(async (res) => {
              if (!res.ok) setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) });
              else await loadWorkspaceBase();
            });
          }}
          editChName={editChName}
          setEditChName={setEditChName}
          editChPurpose={editChPurpose}
          setEditChPurpose={setEditChPurpose}
          editChDiscoverable={editChDiscoverable}
          setEditChDiscoverable={setEditChDiscoverable}
          onSaveChannelInfo={() => {
            if (!activeChannel) return;
            void apiFetch('community/channels/update', {
              method: 'POST',
              body: {
                channelId: activeChannel.id,
                displayName: editChName.trim(),
                purpose: editChPurpose.trim(),
                discoverable: activeChannel.channelType === 'private' ? editChDiscoverable : undefined,
              },
            }).then(async (res) => {
              if (!res.ok) setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) });
              else setNotice({ tone: 'success', text: 'Channel updated.' });
              await loadWorkspaceBase();
            });
          }}
          joinRequests={joinRequests}
          onDecideJoinRequest={(requestId, decision) => {
            void apiFetch('community/join-requests/decide', {
              method: 'POST',
              body: { requestId, status: decision, decision },
            }).then(async () => {
              await loadWorkspaceBase();
              if (activeChannel) await loadChannelDetails(activeChannel.id, true);
            });
          }}
          scheduledPosts={scheduledPosts}
          onCancelScheduledPost={(scheduledPostId) => {
            void apiFetch('community/scheduled-posts/cancel', {
              method: 'POST',
              body: { scheduledPostId },
            }).then(async () => {
              if (activeChannel) await loadChannelDetails(activeChannel.id, true);
            });
          }}
          reminders={reminders}
          onCompleteReminder={(reminderId) => {
            void apiFetch('community/reminders/complete', {
              method: 'POST',
              body: { reminderId },
            }).then(() => loadWorkspaceBase());
          }}
          drafts={drafts}
          revisionPostId={revisionPostId}
          setRevisionPostId={setRevisionPostId}
          revisions={revisions}
          onRestoreRevision={(postId, revision) => void handleRestoreRevision(postId, revision)}
        />
      </div>

      <DynamicCreateChannelModal
        open={createChannelOpen}
        onOpenChange={setCreateChannelOpen}
        busy={busy}
        copy={c}
        cancelLabel={t('cancel')}
        newChName={newChName}
        setNewChName={setNewChName}
        newChSlug={newChSlug}
        setNewChSlug={setNewChSlug}
        newChType={newChType}
        setNewChType={setNewChType}
        newChDiscoverable={newChDiscoverable}
        setNewChDiscoverable={setNewChDiscoverable}
        newChPurpose={newChPurpose}
        setNewChPurpose={setNewChPurpose}
        onSubmit={(e) => void handleCreateChannel(e)}
      />

      <DynamicCreateDmModal
        open={createDmOpen}
        onOpenChange={setCreateDmOpen}
        busy={busy}
        copy={c}
        cancelLabel={t('cancel')}
        dmLookupQuery={dmLookupQuery}
        setDmLookupQuery={setDmLookupQuery}
        dmLookupResults={dmLookupResults}
        selectedDmPeers={selectedDmPeers}
        setSelectedDmPeers={setSelectedDmPeers}
        dmTitle={dmTitle}
        setDmTitle={setDmTitle}
        onSubmit={(e) => void handleCreateDm(e)}
      />

      <DynamicCustomEmojiModal
        open={emojiModalOpen}
        onOpenChange={setEmojiModalOpen}
        busy={busy}
        copy={c}
        cancelLabel={t('cancel')}
        emojiName={emojiName}
        setEmojiName={setEmojiName}
        emojiGlyph={emojiGlyph}
        setEmojiGlyph={setEmojiGlyph}
        onFileChange={(e) => void handleEmojiFileChange(e)}
        onSubmit={(e) => void handleCreateEmoji(e)}
      />
    </div>
    </ErrorBoundary>
  );
}
