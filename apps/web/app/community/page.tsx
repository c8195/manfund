'use client';

import { useInfiniteQuery, useMutation, useQuery, useQueryClient, type InfiniteData } from '@tanstack/react-query';
import {
  Bookmark,
  Hash,
  Mail,
  MessageSquare,
  Radio,
  Search,
  Send,
  UserCheck,
  UserPlus,
  X,
} from 'lucide-react';
import Link from 'next/link';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  buildCommunityFeedKey,
  capturePostLocation,
  createSocialRequestId,
  restoreRemovedPostInPages,
  rollbackPostFieldsInPages,
  rollbackSetMember,
  type CapturedPostLocation,
  type FeedInfiniteData,
  type TimelineResponse,
} from '../../lib/community-feed-state';
import { CommunityDialogs } from '../../components/community/community-dialogs';
import { FeedComposer } from '../../components/feed-composer';
import {
  FeedPostCard,
  normalizeFeedPost,
  type FeedPoll,
  type FeedPost,
  type FeedPostRevision,
  type FeedThreadgate,
} from '../../components/feed-post-card';
import { useToast } from '../../components/toast-provider';
import {
  Alert,
  Badge,
  EmptyState,
  ErrorBoundary,
  Field,
  Skeleton,
  ToggleSwitch,
} from '../../components/ui';
import { VirtualList } from '../../components/virtual-list';
import { apiFetch, formatApiError } from '../../lib/api';
import { useAuth } from '../../lib/auth-context';
import { useI18n, type Locale } from '../../lib/i18n';
import type { RealtimeEventEnvelope } from '../../lib/realtime-client';

interface LookupAccount {
  accountId: string;
  handle: string | null;
  stageName: string | null;
}

const COMMUNITY_COPY: Record<
  Locale,
  {
    eyebrow: string;
    heading: string;
    lead: string;
    chronoBadge: string;
    allTab: string;
    followingTab: string;
    tagTab: string;
    filterBtn: string;
    loadOlder: string;
    quickNavTitle: string;
    savedBookmarks: string;
    messagesDms: string;
    findFollowTitle: string;
    searchHandleLabel: string;
    digestTitle: string;
    digestSave: string;
    undoLabel: string;
    bookmarkedToast: string;
    bookmarkRemovedToast: string;
    threadMutedToast: string;
    threadUnmutedToast: string;
    postDeletedToast: string;
    postDeletedDesc: string;
    postRestoredToast: string;
    revisionPrefix: string;
    initialVersionLabel: string;
  }
> = {
  en: {
    eyebrow: 'Community Feed · Threads, Quotes, Polls & Galleries',
    heading: 'Creator feed & discussions',
    lead: 'Chronological filmmaker timeline with multi-post threads, gallery attachments, non-financial polls, author quote consent, and reply threadgates.',
    chronoBadge: 'Chronological',
    allTab: 'All',
    followingTab: 'Following',
    tagTab: '#Tag',
    filterBtn: 'Filter',
    loadOlder: 'Load older posts',
    quickNavTitle: 'Quick navigation',
    savedBookmarks: 'Saved bookmarks',
    messagesDms: 'Messages & DMs',
    findFollowTitle: 'Find & follow creators',
    searchHandleLabel: 'Search by @handle',
    digestTitle: 'Opt-in digest',
    digestSave: 'Save digest preference',
    undoLabel: 'Undo',
    bookmarkedToast: 'Saved to bookmarks',
    bookmarkRemovedToast: 'Removed from bookmarks',
    threadMutedToast: 'Conversation thread muted',
    threadUnmutedToast: 'Conversation thread unmuted',
    postDeletedToast: 'Post deleted',
    postDeletedDesc: 'You can undo before it is permanently removed.',
    postRestoredToast: 'Post deletion undone',
    revisionPrefix: 'Revision',
    initialVersionLabel: 'Empty',
  },
  hi: {
    eyebrow: 'कम्युनिटी फ़ीड · थ्रेड्स, कोट्स, पोल व गैलरी',
    heading: 'क्रिएटर फ़ीड व चर्चाएँ',
    lead: 'मल्टी-पोस्ट थ्रेड्स, गैलरी अटैचमेंट, गैर-वित्तीय पोल और लेखक थ्रेडगेट के साथ कालानुक्रमिक फ़िल्म निर्माता टाइमलाइन।',
    chronoBadge: 'कालानुक्रमिक',
    allTab: 'सभी',
    followingTab: 'फ़ॉलो किए गए',
    tagTab: '#टैग',
    filterBtn: 'फ़िल्टर',
    loadOlder: 'पुरानी पोस्ट लोड करें',
    quickNavTitle: 'त्वरित नेविगेशन',
    savedBookmarks: 'सहेजे गए बुकमार्क्स',
    messagesDms: 'संदेश व DM',
    findFollowTitle: 'क्रिएटर्स खोजें व फ़ॉलो करें',
    searchHandleLabel: '@हैंडल से खोजें',
    digestTitle: 'ऑप्ट-इन डाइजेस्ट',
    digestSave: 'डाइजेस्ट प्राथमिकता सहेजें',
    undoLabel: 'पूर्ववत करें',
    bookmarkedToast: 'बुकमार्क में सहेजा गया',
    bookmarkRemovedToast: 'बुकमार्क से हटाया गया',
    threadMutedToast: 'थ्रेड म्यूट किया गया',
    threadUnmutedToast: 'थ्रेड अनम्यूट किया गया',
    postDeletedToast: 'पोस्ट हटाई गई',
    postDeletedDesc: 'स्थायी रूप से हटने से पहले आप पूर्ववत कर सकते हैं।',
    postRestoredToast: 'पोस्ट हटाना पूर्ववत किया गया',
    revisionPrefix: 'संशोधन',
    initialVersionLabel: 'रिक्त',
  },
  te: {
    eyebrow: 'కమ్యూనిటీ ఫీడ్ · థ్రెడ్స్, కోట్స్, పోల్స్ & గ్యాలరీలు',
    heading: 'క్రియేటర్ ఫీడ్ & చర్చలు',
    lead: 'మల్టీ-పోస్ట్ థ్రెడ్స్, గ్యాలరీ అటాచ్‌మెంట్స్, పోల్స్ మరియు రచయిత థ్రెడ్‌గేట్‌లతో ఫిల్మ్‌మేకర్ టైమ్‌లైన్.',
    chronoBadge: 'కాలక్రమం',
    allTab: 'అన్నీ',
    followingTab: 'ఫాలో అవుతున్నవి',
    tagTab: '#ట్యాగ్',
    filterBtn: 'ఫిల్టర్',
    loadOlder: 'పాత పోస్ట్‌లు లోడ్ చేయండి',
    quickNavTitle: 'త్వరిత నావిగేషన్',
    savedBookmarks: 'సేవ్ చేసిన బుక్‌మార్క్‌లు',
    messagesDms: 'సందేశాలు & DMలు',
    findFollowTitle: 'క్రియేటర్లను వెతికి ఫాలో అవ్వండి',
    searchHandleLabel: '@హ్యాండిల్ ద్వారా వెతకండి',
    digestTitle: 'ఆప్ట్-ఇన్ డైజెస్ట్',
    digestSave: 'డైజెస్ట్ ప్రాధాన్యత సేవ్ చేయండి',
    undoLabel: 'రద్దు చేయి',
    bookmarkedToast: 'బుక్‌మార్క్‌లో సేవ్ చేయబడింది',
    bookmarkRemovedToast: 'బుక్‌మార్క్ నుండి తీసివేయబడింది',
    threadMutedToast: 'థ్రెడ్ మ్యూట్ చేయబడింది',
    threadUnmutedToast: 'థ్రెడ్ అన్‌మ్యూట్ చేయబడింది',
    postDeletedToast: 'పోస్ట్ తొలగించబడింది',
    postDeletedDesc: 'శాశ్వతంగా తొలగించే ముందు మీరు రద్దు చేయవచ్చు.',
    postRestoredToast: 'పోస్ట్ తొలగింపు రద్దు చేయబడింది',
    revisionPrefix: 'సవరణ',
    initialVersionLabel: 'ఖాళీ',
  },
  ta: {
    eyebrow: 'சமூக ஊட்டம் · உரையாடல்கள், மேற்கோள்கள் & வாக்கெடுப்புகள்',
    heading: 'படைப்பாளர் ஊட்டம் & விவாதங்கள்',
    lead: 'பல-பதிவு இழைகள், படத் தொகுப்புகள், நிதியல்லாத வாக்கெடுப்புகள் மற்றும் ஆசிரியர் கட்டுப்பாடுகளுடன் காலவரிசை ஊட்டம்.',
    chronoBadge: 'காலவரிசை',
    allTab: 'அனைத்தும்',
    followingTab: 'பின்தொடர்பவை',
    tagTab: '#குறிச்சொல்',
    filterBtn: 'வடிகட்டி',
    loadOlder: 'பழைய பதிவுகளை ஏற்று',
    quickNavTitle: 'விரைவு வழிசெலுத்தல்',
    savedBookmarks: 'சேமித்த புத்தகக்குறிகள்',
    messagesDms: 'செய்திகள் & DMகள்',
    findFollowTitle: 'படைப்பாளர்களைத் தேடிப் பின்தொடரவும்',
    searchHandleLabel: '@பெயரால் தேடு',
    digestTitle: 'விருப்பத் தொகுப்பு',
    digestSave: 'விருப்பத்தைச் சேமி',
    undoLabel: 'செயல்தவிர்',
    bookmarkedToast: 'புத்தகக்குறியில் சேமிக்கப்பட்டது',
    bookmarkRemovedToast: 'புத்தகக்குறியிலிருந்து நீக்கப்பட்டது',
    threadMutedToast: 'உரையாடல் முடக்கப்பட்டது',
    threadUnmutedToast: 'உரையாடல் முடக்கம் நீக்கப்பட்டது',
    postDeletedToast: 'பதிவு நீக்கப்பட்டது',
    postDeletedDesc: 'நிரந்தரமாக நீக்கப்படும் முன் செயல்தவிர்க்கலாம்.',
    postRestoredToast: 'பதிவு நீக்கம் செயல்தவிர்க்கப்பட்டது',
    revisionPrefix: 'திருத்தம்',
    initialVersionLabel: 'காலி',
  },
};

export default function CommunityPage() {
  const { account, realtimeStatus, addRealtimeListener } = useAuth();
  const { locale, t } = useI18n();
  const c = COMMUNITY_COPY[locale];
  const queryClient = useQueryClient();
  const { showToast } = useToast();

  const [tab, setTab] = useState<'all' | 'following' | 'tag'>('all');
  const [activeTag, setActiveTag] = useState('');
  const [tagDraft, setTagDraft] = useState('');
  const [authorFilterHandle, setAuthorFilterHandle] = useState('');

  // Creator @handle lookup & follow
  const [creatorQuery, setCreatorQuery] = useState('');
  const [creatorResults, setCreatorResults] = useState<LookupAccount[]>([]);
  const [followedIds, setFollowedIds] = useState<Record<string, boolean>>({});

  // Newsletter digest (L4 MF-059)
  const [nlOptIn, setNlOptIn] = useState(false);
  const [nlFreq, setNlFreq] = useState<'WEEKLY' | 'MONTHLY'>('WEEKLY');

  // Interactive modals
  const [quoteTarget, setQuoteTarget] = useState<FeedPost | null>(null);
  const [editTarget, setEditTarget] = useState<FeedPost | null>(null);
  const [editBody, setEditBody] = useState('');
  const [editCw, setEditCw] = useState('');
  const [historyTarget, setHistoryTarget] = useState<FeedPost | null>(null);
  const [revisions, setRevisions] = useState<FeedPostRevision[]>([]);
  const [threadgateTarget, setThreadgateTarget] = useState<FeedPost | null>(null);
  const [gateScope, setGateScope] = useState<FeedThreadgate['replyScope']>('EVERYONE');
  const [gateAllowQuotes, setGateAllowQuotes] = useState(true);
  const [gateQuoteMode, setGateQuoteMode] = useState<FeedThreadgate['quoteApprovalMode']>('AUTO');
  const [flagTarget, setFlagTarget] = useState<FeedPost | null>(null);
  const [flagReason, setFlagReason] = useState('SPAM');
  const [flagComment, setFlagComment] = useState('');

  const [notice, setNotice] = useState<{ tone: 'info' | 'success' | 'danger'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const pendingDeletesRef = useRef<
    Map<
      string,
      {
        timerId: number;
        location: CapturedPostLocation | null;
        queryKey: readonly unknown[];
      }
    >
  >(new Map());

  const mutationSeqRef = useRef<Map<string, number>>(new Map());

  const nextMutationSeq = useCallback((kind: 'like' | 'repost' | 'bookmark' | 'mute', targetId: string) => {
    const mapKey = `${kind}:${targetId}`;
    const next = (mutationSeqRef.current.get(mapKey) ?? 0) + 1;
    mutationSeqRef.current.set(mapKey, next);
    return next;
  }, []);

  const isLatestMutationSeq = useCallback(
    (kind: 'like' | 'repost' | 'bookmark' | 'mute', targetId: string, seq: number) => {
      return mutationSeqRef.current.get(`${kind}:${targetId}`) === seq;
    },
    [],
  );

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    const qpTag = params.get('tag')?.trim().toLowerCase();
    const qpHandle = params.get('authorHandle')?.trim().toLowerCase();
    if (qpTag) {
      setActiveTag(qpTag);
      setTagDraft(qpTag);
      setTab('tag');
    }
    if (qpHandle) {
      setAuthorFilterHandle(qpHandle);
    }
    if (params.get('compose') === '1') {
      requestAnimationFrame(() => {
        const composer = document.querySelector<HTMLElement>('[data-testid="feed-composer"]');
        if (composer) {
          composer.scrollIntoView({ behavior: 'smooth', block: 'center' });
          composer.querySelector<HTMLTextAreaElement>('textarea')?.focus();
        }
      });
    }
  }, []);

  const feedQueryKey = useMemo(
    () => buildCommunityFeedKey(account?.accountId, tab, activeTag, authorFilterHandle),
    [account?.accountId, tab, activeTag, authorFilterHandle],
  );

  const threadMutesQueryKey = useMemo(
    () => ['thread-mutes', account?.accountId ?? 'anon'] as const,
    [account?.accountId],
  );

  const threadMutesQuery = useQuery<Set<string>>({
    queryKey: threadMutesQueryKey,
    enabled: Boolean(account?.accountId),
    queryFn: async () => {
      const res = await apiFetch<{ mutes?: Array<{ rootPostId?: string }> }>('moderation/thread-mutes');
      if (!res.ok) return new Set();
      return new Set((res.data.mutes ?? []).map((m) => String(m.rootPostId ?? '')).filter(Boolean));
    },
  });

  const mutedRootSet = threadMutesQuery.data ?? new Set<string>();

  const feedQuery = useInfiniteQuery<
    TimelineResponse,
    Error,
    InfiniteData<TimelineResponse, string | null>,
    typeof feedQueryKey,
    string | null
  >({
    queryKey: feedQueryKey,
    initialPageParam: null as string | null,
    getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined,
    queryFn: async ({ pageParam }) => {
      const qs = new URLSearchParams();
      qs.set('tab', tab);
      if (tab === 'tag' && activeTag) qs.set('tag', activeTag);
      if (authorFilterHandle) qs.set('authorHandle', authorFilterHandle);
      if (pageParam) qs.set('cursor', pageParam);
      qs.set('limit', '25');
      const res = await apiFetch<{ posts?: Array<Record<string, unknown>>; nextCursor?: string | null }>(
        `community/feed/timeline?${qs.toString()}`,
      );
      if (!res.ok) {
        throw new Error(formatApiError(res.error, res.status));
      }
      const normalized = (res.data.posts ?? []).map((p) => normalizeFeedPost(p));
      return {
        posts: normalized,
        nextCursor: res.data.nextCursor ?? null,
      };
    },
  });

  const posts = useMemo(() => {
    const pages = feedQuery.data?.pages ?? [];
    const seen = new Set<string>();
    const deduped: FeedPost[] = [];
    for (const page of pages) {
      for (const post of page.posts) {
        if (!seen.has(post.id)) {
          seen.add(post.id);
          deduped.push(post);
        }
      }
    }
    return deduped;
  }, [feedQuery.data?.pages]);

  const patchFeedPostsForKey = useCallback(
    (queryKey: readonly unknown[], updater: (list: FeedPost[]) => FeedPost[]) => {
      queryClient.setQueryData<InfiniteData<TimelineResponse, string | null>>(queryKey, (prev) => {
        if (!prev) return prev;
        return {
          ...prev,
          pages: prev.pages.map((page) => ({
            ...page,
            posts: updater(page.posts),
          })),
        };
      });
    },
    [queryClient],
  );

  const patchFeedPosts = useCallback(
    (updater: (list: FeedPost[]) => FeedPost[]) => {
      patchFeedPostsForKey(feedQueryKey, updater);
    },
    [patchFeedPostsForKey, feedQueryKey],
  );

  // Live WS/SSE updates (including instant live hide on quote.detached without reload)
  useEffect(() => {
    return addRealtimeListener((env: RealtimeEventEnvelope) => {
      const payload = (env.payload ?? {}) as Record<string, unknown>;
      if (env.event === 'quote.detached') {
        const detachedQuoteId = typeof payload.id === 'string' ? payload.id : null;
        const detachedQuotedPostId = typeof payload.quotedPostId === 'string' ? payload.quotedPostId : null;
        const detachedQuotingPostId = typeof payload.quotingPostId === 'string' ? payload.quotingPostId : null;
        patchFeedPosts((list) =>
          list.map((p) => {
            if (!p.quote) return p;
            const matches =
              (detachedQuoteId && p.quote.id === detachedQuoteId) ||
              (detachedQuotedPostId && p.quote.quotedPostId === detachedQuotedPostId) ||
              (detachedQuotingPostId && p.id === detachedQuotingPostId);
            if (!matches) return p;
            return {
              ...p,
              quote: {
                ...p.quote,
                consentStatus: 'DETACHED_BY_AUTHOR',
                detachedAt: typeof payload.detachedAt === 'string' ? payload.detachedAt : new Date().toISOString(),
                quotedPost: null,
              },
            };
          }),
        );
        void queryClient.invalidateQueries({ queryKey: ['community-feed'] });
      } else if (env.event === 'post.deleted') {
        const deletedId = typeof payload.id === 'string' ? payload.id : typeof payload.postId === 'string' ? payload.postId : null;
        if (deletedId) {
          patchFeedPosts((list) => list.filter((p) => p.id !== deletedId));
        }
        void queryClient.invalidateQueries({ queryKey: ['community-feed'] });
      } else if (env.event === 'filters_changed') {
        void queryClient.invalidateQueries({ queryKey: ['community-feed'] });
        void queryClient.invalidateQueries({ queryKey: ['thread-mutes'] });
      } else if (env.event === 'post.liked') {
        const postId = typeof payload.postId === 'string' ? payload.postId : typeof payload.id === 'string' ? payload.id : null;
        const likeCount = typeof payload.likeCount === 'number' && Number.isFinite(payload.likeCount) ? payload.likeCount : null;
        if (postId && likeCount !== null) {
          patchFeedPosts((list) => list.map((p) => (p.id === postId ? { ...p, likeCount } : p)));
        } else {
          void queryClient.invalidateQueries({ queryKey: ['community-feed'] });
        }
      } else if (env.event === 'post.reposted') {
        const postId = typeof payload.postId === 'string' ? payload.postId : typeof payload.id === 'string' ? payload.id : null;
        const repostCount = typeof payload.repostCount === 'number' && Number.isFinite(payload.repostCount) ? payload.repostCount : null;
        if (postId && repostCount !== null) {
          patchFeedPosts((list) => list.map((p) => (p.id === postId ? { ...p, repostCount } : p)));
        } else {
          void queryClient.invalidateQueries({ queryKey: ['community-feed'] });
        }
      } else if (env.event === 'poll.updated') {
        const pollId = typeof payload.pollId === 'string' ? payload.pollId : typeof payload.id === 'string' ? payload.id : null;
        const postId = typeof payload.postId === 'string' ? payload.postId : null;
        const hasVotes = typeof payload.votesCount === 'number' && Number.isFinite(payload.votesCount);
        const hasSkips = typeof payload.skipsCount === 'number' && Number.isFinite(payload.skipsCount);
        if (
          (pollId || postId) &&
          (hasVotes || hasSkips || payload.counts !== undefined || payload.optionCounts !== undefined || payload.isClosed !== undefined)
        ) {
          let matched = false;
          patchFeedPosts((list) =>
            list.map((p) => {
              if (!p.poll) return p;
              const isMatch = (pollId && p.poll.id === pollId) || (postId && p.id === postId);
              if (!isMatch) return p;
              matched = true;
              return {
                ...p,
                poll: {
                  ...p.poll,
                  votesCount: hasVotes ? (payload.votesCount as number) : p.poll.votesCount,
                  skipsCount: hasSkips ? (payload.skipsCount as number) : p.poll.skipsCount,
                  ...(payload.counts !== undefined ? { counts: payload.counts as FeedPoll['counts'] } : {}),
                  ...(Array.isArray(payload.optionCounts)
                    ? { optionCounts: payload.optionCounts.map((n) => Number(n) || 0) }
                    : {}),
                  ...(payload.scaleCounts && typeof payload.scaleCounts === 'object'
                    ? { scaleCounts: payload.scaleCounts as Record<string, number> }
                    : {}),
                  ...(typeof payload.isClosed === 'boolean' ? { isClosed: payload.isClosed } : {}),
                  ...(typeof payload.closedAt === 'string' ? { closedAt: payload.closedAt } : {}),
                },
              };
            }),
          );
          if (!matched) {
            void queryClient.invalidateQueries({ queryKey: ['community-feed'] });
          }
        } else {
          void queryClient.invalidateQueries({ queryKey: ['community-feed'] });
        }
      } else if (
        env.event === 'post.created' ||
        env.event === 'post.updated' ||
        env.event === 'quote.created' ||
        env.event === 'quote.updated' ||
        env.event === 'threadgate.updated'
      ) {
        void queryClient.invalidateQueries({ queryKey: ['community-feed'] });
      }
    });
  }, [addRealtimeListener, patchFeedPosts, queryClient]);

  // Creator @handle lookup (zero raw UUID inputs)
  useEffect(() => {
    const q = creatorQuery.trim().replace(/^@/, '');
    if (!q) {
      setCreatorResults([]);
      return;
    }
    const timer = window.setTimeout(async () => {
      const res = await apiFetch<{ accounts?: LookupAccount[] }>(`superset/accounts/lookup?q=${encodeURIComponent(q)}`);
      if (res.ok) {
        setCreatorResults((res.data.accounts ?? []).filter((a) => a.accountId !== account?.accountId));
      }
    }, 160);
    return () => window.clearTimeout(timer);
  }, [creatorQuery, account?.accountId]);

  const discoveredTags = useMemo(() => {
    const counts = new Map<string, number>();
    for (const p of posts) {
      for (const t of [...p.hashtags, ...p.tags]) {
        const norm = t.toLowerCase();
        counts.set(norm, (counts.get(norm) ?? 0) + 1);
      }
    }
    return [...counts.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 8)
      .map(([tag]) => tag);
  }, [posts]);

  const likeMutation = useMutation({
    mutationFn: async (vars: { post: FeedPost; desiredLiked: boolean; requestId: string }) => {
      const res = await apiFetch<{ liked?: boolean; likeCount?: number; requestId?: string }>('community/feed/likes/toggle', {
        method: 'POST',
        body: { postId: vars.post.id, liked: vars.desiredLiked, requestId: vars.requestId },
      });
      if (!res.ok) throw new Error(formatApiError(res.error, res.status));
      return res.data;
    },
    onMutate: async ({ post, desiredLiked }) => {
      const targetQueryKey = feedQueryKey;
      const seq = nextMutationSeq('like', post.id);
      await queryClient.cancelQueries({ queryKey: targetQueryKey });
      const prevLiked = post.viewerLiked;
      const prevCount = post.likeCount;
      const currentData = queryClient.getQueryData<FeedInfiniteData>(targetQueryKey);
      const currentPost = currentData?.pages.flatMap((p) => p.posts).find((p) => p.id === post.id);
      const baseLiked = currentPost ? currentPost.viewerLiked : prevLiked;
      const baseCount = currentPost ? currentPost.likeCount : prevCount;
      const nextCount = Math.max(0, baseCount + (desiredLiked === baseLiked ? 0 : desiredLiked ? 1 : -1));
      const optimisticPatch = { viewerLiked: desiredLiked, likeCount: nextCount };
      patchFeedPostsForKey(targetQueryKey, (list) =>
        list.map((p) => (p.id === post.id ? { ...p, ...optimisticPatch } : p)),
      );
      return {
        queryKey: targetQueryKey,
        seq,
        previousFields: { viewerLiked: baseLiked, likeCount: baseCount },
        optimisticFields: optimisticPatch,
      };
    },
    onError: (err, { post }, ctx) => {
      if (ctx) {
        if (isLatestMutationSeq('like', post.id, ctx.seq)) {
          let isAmbiguous = false;
          queryClient.setQueryData<FeedInfiniteData>(ctx.queryKey, (current) => {
            const res = rollbackPostFieldsInPages(current, post.id, ctx.previousFields, ctx.optimisticFields);
            isAmbiguous = res.ambiguous;
            return res.data;
          });
          if (isAmbiguous) {
            void queryClient.invalidateQueries({ queryKey: ctx.queryKey });
          }
        } else {
          void queryClient.invalidateQueries({ queryKey: ctx.queryKey });
        }
      }
      setNotice({ tone: 'danger', text: err instanceof Error ? err.message : 'Failed to update like.' });
    },
    onSuccess: (data, { post, desiredLiked }, ctx) => {
      if (!ctx) return;
      if (!isLatestMutationSeq('like', post.id, ctx.seq)) return;
      patchFeedPostsForKey(ctx.queryKey, (list) =>
        list.map((p) =>
          p.id === post.id
            ? {
                ...p,
                viewerLiked: data.liked ?? desiredLiked,
                likeCount: data.likeCount ?? p.likeCount,
              }
            : p,
        ),
      );
    },
  });

  const repostMutation = useMutation({
    mutationFn: async (vars: { post: FeedPost; desiredReposted: boolean; requestId: string }) => {
      const res = await apiFetch<{ reposted?: boolean; repostCount?: number; requestId?: string }>('community/feed/reposts/toggle', {
        method: 'POST',
        body: { postId: vars.post.id, reposted: vars.desiredReposted, requestId: vars.requestId },
      });
      if (!res.ok) throw new Error(formatApiError(res.error, res.status));
      return res.data;
    },
    onMutate: async ({ post, desiredReposted }) => {
      const targetQueryKey = feedQueryKey;
      const seq = nextMutationSeq('repost', post.id);
      await queryClient.cancelQueries({ queryKey: targetQueryKey });
      const currentData = queryClient.getQueryData<FeedInfiniteData>(targetQueryKey);
      const currentPost = currentData?.pages.flatMap((p) => p.posts).find((p) => p.id === post.id);
      const baseReposted = currentPost ? currentPost.viewerReposted : post.viewerReposted;
      const baseCount = currentPost ? currentPost.repostCount : post.repostCount;
      const nextCount = Math.max(0, baseCount + (desiredReposted === baseReposted ? 0 : desiredReposted ? 1 : -1));
      const optimisticPatch = { viewerReposted: desiredReposted, repostCount: nextCount };
      patchFeedPostsForKey(targetQueryKey, (list) =>
        list.map((p) => (p.id === post.id ? { ...p, ...optimisticPatch } : p)),
      );
      return {
        queryKey: targetQueryKey,
        seq,
        previousFields: { viewerReposted: baseReposted, repostCount: baseCount },
        optimisticFields: optimisticPatch,
      };
    },
    onError: (err, { post }, ctx) => {
      if (ctx) {
        if (isLatestMutationSeq('repost', post.id, ctx.seq)) {
          let isAmbiguous = false;
          queryClient.setQueryData<FeedInfiniteData>(ctx.queryKey, (current) => {
            const res = rollbackPostFieldsInPages(current, post.id, ctx.previousFields, ctx.optimisticFields);
            isAmbiguous = res.ambiguous;
            return res.data;
          });
          if (isAmbiguous) {
            void queryClient.invalidateQueries({ queryKey: ctx.queryKey });
          }
        } else {
          void queryClient.invalidateQueries({ queryKey: ctx.queryKey });
        }
      }
      setNotice({ tone: 'danger', text: err instanceof Error ? err.message : 'Failed to update repost.' });
    },
    onSuccess: (data, { post, desiredReposted }, ctx) => {
      if (!ctx) return;
      if (!isLatestMutationSeq('repost', post.id, ctx.seq)) return;
      patchFeedPostsForKey(ctx.queryKey, (list) =>
        list.map((p) =>
          p.id === post.id
            ? {
                ...p,
                viewerReposted: data.reposted ?? desiredReposted,
                repostCount: data.repostCount ?? p.repostCount,
              }
            : p,
        ),
      );
    },
  });

  const bookmarkMutation = useMutation({
    mutationFn: async (vars: { post: FeedPost; desiredSaved: boolean; requestId: string; emitUndo?: boolean }) => {
      const res = await apiFetch<{ saved?: boolean; requestId?: string }>('community/feed/bookmarks/toggle', {
        method: 'POST',
        body: { postId: vars.post.id, saved: vars.desiredSaved, requestId: vars.requestId },
      });
      if (!res.ok) throw new Error(formatApiError(res.error, res.status));
      return res.data;
    },
    onMutate: async ({ post, desiredSaved }) => {
      const targetQueryKey = feedQueryKey;
      const seq = nextMutationSeq('bookmark', post.id);
      await queryClient.cancelQueries({ queryKey: targetQueryKey });
      const currentData = queryClient.getQueryData<FeedInfiniteData>(targetQueryKey);
      const currentPost = currentData?.pages.flatMap((p) => p.posts).find((p) => p.id === post.id);
      const baseSaved = currentPost ? currentPost.viewerBookmarked : post.viewerBookmarked;
      patchFeedPostsForKey(targetQueryKey, (list) =>
        list.map((p) => (p.id === post.id ? { ...p, viewerBookmarked: desiredSaved } : p)),
      );
      return {
        queryKey: targetQueryKey,
        seq,
        previousFields: { viewerBookmarked: baseSaved },
        optimisticFields: { viewerBookmarked: desiredSaved },
      };
    },
    onError: (err, { post }, ctx) => {
      if (ctx) {
        if (isLatestMutationSeq('bookmark', post.id, ctx.seq)) {
          let isAmbiguous = false;
          queryClient.setQueryData<FeedInfiniteData>(ctx.queryKey, (current) => {
            const res = rollbackPostFieldsInPages(current, post.id, ctx.previousFields, ctx.optimisticFields);
            isAmbiguous = res.ambiguous;
            return res.data;
          });
          if (isAmbiguous) {
            void queryClient.invalidateQueries({ queryKey: ctx.queryKey });
          }
        } else {
          void queryClient.invalidateQueries({ queryKey: ctx.queryKey });
        }
      }
      setNotice({ tone: 'danger', text: err instanceof Error ? err.message : 'Failed to update bookmark.' });
    },
    onSuccess: (data, { post, desiredSaved, emitUndo = true }, ctx) => {
      if (!ctx) return;
      if (!isLatestMutationSeq('bookmark', post.id, ctx.seq)) return;
      const saved = data.saved ?? desiredSaved;
      patchFeedPostsForKey(ctx.queryKey, (list) =>
        list.map((p) => (p.id === post.id ? { ...p, viewerBookmarked: saved } : p)),
      );
      void queryClient.invalidateQueries({ queryKey: ['bookmarks'] });
      if (emitUndo) {
        showToast({
          title: saved ? c.bookmarkedToast : c.bookmarkRemovedToast,
          tone: 'success',
          action: {
            label: c.undoLabel,
            onClick: () => {
              bookmarkMutation.mutate({
                post: { ...post, viewerBookmarked: saved },
                desiredSaved: !saved,
                requestId: createSocialRequestId('bm'),
                emitUndo: false,
              });
            },
          },
        });
      }
    },
  });

  const muteThreadMutation = useMutation({
    mutationFn: async (vars: { post: FeedPost; targetMuted: boolean; requestId: string; emitUndo?: boolean }) => {
      const res = await apiFetch<{ rootPostId?: string; muted?: boolean; requestId?: string }>('moderation/thread-mutes/toggle', {
        method: 'POST',
        body: { postId: vars.post.id, muted: vars.targetMuted, requestId: vars.requestId },
      });
      if (!res.ok) throw new Error(formatApiError(res.error, res.status));
      return res.data;
    },
    onMutate: async ({ post, targetMuted }) => {
      const targetQueryKey = threadMutesQueryKey;
      const rootId = post.rootPostId ?? post.id;
      const seq = nextMutationSeq('mute', rootId);
      await queryClient.cancelQueries({ queryKey: targetQueryKey });
      const previous = queryClient.getQueryData<Set<string>>(targetQueryKey);
      const previousPresent = Boolean(previous?.has(rootId));
      const next = new Set(previous ?? []);
      if (targetMuted) next.add(rootId);
      else next.delete(rootId);
      queryClient.setQueryData(targetQueryKey, next);
      return { queryKey: targetQueryKey, seq, rootId, previousPresent, optimisticPresent: targetMuted };
    },
    onError: (err, _vars, ctx) => {
      if (ctx) {
        if (isLatestMutationSeq('mute', ctx.rootId, ctx.seq)) {
          let isAmbiguous = false;
          queryClient.setQueryData<Set<string>>(ctx.queryKey, (current) => {
            const res = rollbackSetMember(current, ctx.rootId, ctx.previousPresent, ctx.optimisticPresent);
            isAmbiguous = res.ambiguous;
            return res.data;
          });
          if (isAmbiguous) {
            void queryClient.invalidateQueries({ queryKey: ctx.queryKey });
          }
        } else {
          void queryClient.invalidateQueries({ queryKey: ctx.queryKey });
        }
      }
      setNotice({ tone: 'danger', text: err instanceof Error ? err.message : 'Failed to update thread mute.' });
    },
    onSuccess: (data, { post, targetMuted, emitUndo = true }, ctx) => {
      if (!ctx) return;
      if (!isLatestMutationSeq('mute', ctx.rootId, ctx.seq)) return;
      const finalMuted = data.muted ?? targetMuted;
      setNotice({
        tone: 'success',
        text: finalMuted ? c.threadMutedToast : c.threadUnmutedToast,
      });
      void queryClient.invalidateQueries({ queryKey: ctx.queryKey });
      void queryClient.invalidateQueries({ queryKey: ['community-feed'] });
      if (emitUndo) {
        showToast({
          title: finalMuted ? c.threadMutedToast : c.threadUnmutedToast,
          tone: 'success',
          action: {
            label: c.undoLabel,
            onClick: () => {
              muteThreadMutation.mutate({
                post,
                targetMuted: !finalMuted,
                requestId: createSocialRequestId('mute'),
                emitUndo: false,
              });
            },
          },
        });
      }
    },
  });

  const commitDeletePost = useCallback(
    async (postId: string, useKeepalive = false) => {
      const entry = pendingDeletesRef.current.get(postId);
      if (entry) {
        window.clearTimeout(entry.timerId);
        pendingDeletesRef.current.delete(postId);
      }
      if (useKeepalive) {
        try {
          await fetch('/api/proxy/community/feed/posts/delete', {
            method: 'POST',
            credentials: 'same-origin',
            headers: { 'content-type': 'application/json', 'x-mf-csrf': '1' },
            body: JSON.stringify({ postId }),
            keepalive: true,
          });
        } catch {
          // Ignore unload fetch errors
        }
        return;
      }
      const res = await apiFetch('community/feed/posts/delete', {
        method: 'POST',
        body: { postId },
      });
      if (!res.ok) {
        if (entry?.location) {
          queryClient.setQueryData<FeedInfiniteData>(entry.queryKey, (current) =>
            restoreRemovedPostInPages(current, entry.location!),
          );
        } else if (entry) {
          void queryClient.invalidateQueries({ queryKey: entry.queryKey });
        }
        setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) });
        return;
      }
      setNotice({ tone: 'success', text: c.postDeletedToast });
      void queryClient.invalidateQueries({ queryKey: ['community-feed'] });
    },
    [c.postDeletedToast, queryClient],
  );

  const flushPendingDeletes = useCallback(
    (useKeepalive: boolean) => {
      const pendingIds = [...pendingDeletesRef.current.keys()];
      for (const id of pendingIds) {
        void commitDeletePost(id, useKeepalive);
      }
    },
    [commitDeletePost],
  );

  useEffect(() => {
    const handleUnload = () => flushPendingDeletes(true);
    window.addEventListener('beforeunload', handleUnload);
    window.addEventListener('pagehide', handleUnload);
    return () => {
      window.removeEventListener('beforeunload', handleUnload);
      window.removeEventListener('pagehide', handleUnload);
      flushPendingDeletes(true);
    };
  }, [flushPendingDeletes]);

  function handleLikeToggle(post: FeedPost) {
    likeMutation.mutate({
      post,
      desiredLiked: !post.viewerLiked,
      requestId: createSocialRequestId('like'),
    });
  }

  function handleRepostToggle(post: FeedPost) {
    repostMutation.mutate({
      post,
      desiredReposted: !post.viewerReposted,
      requestId: createSocialRequestId('rp'),
    });
  }

  function handleBookmarkToggle(post: FeedPost) {
    bookmarkMutation.mutate({
      post,
      desiredSaved: !post.viewerBookmarked,
      requestId: createSocialRequestId('bm'),
      emitUndo: true,
    });
  }

  function handleDeletePost(post: FeedPost) {
    const existing = pendingDeletesRef.current.get(post.id);
    if (existing) {
      window.clearTimeout(existing.timerId);
      pendingDeletesRef.current.delete(post.id);
    }
    const currentData = queryClient.getQueryData<FeedInfiniteData>(feedQueryKey);
    const location = capturePostLocation(currentData, post.id);
    patchFeedPosts((list) => list.filter((p) => p.id !== post.id));

    const timerId = window.setTimeout(() => {
      void commitDeletePost(post.id, false);
    }, 7000);

    pendingDeletesRef.current.set(post.id, {
      timerId,
      location,
      queryKey: feedQueryKey,
    });

    const toastId = showToast({
      title: c.postDeletedToast,
      description: c.postDeletedDesc,
      tone: 'info',
      durationMs: 7000,
      action: {
        label: c.undoLabel,
        onClick: () => {
          const entry = pendingDeletesRef.current.get(post.id);
          if (!entry) return;
          window.clearTimeout(entry.timerId);
          pendingDeletesRef.current.delete(post.id);
          if (entry.location) {
            queryClient.setQueryData<FeedInfiniteData>(entry.queryKey, (current) =>
              restoreRemovedPostInPages(current, entry.location!),
            );
          } else {
            void queryClient.invalidateQueries({ queryKey: ['community-feed'] });
          }
          setNotice({ tone: 'info', text: c.postRestoredToast });
        },
      },
    });

    if (!toastId) {
      void commitDeletePost(post.id, false);
    }
  }

  async function openHistory(post: FeedPost) {
    setHistoryTarget(post);
    setRevisions([]);
    const res = await apiFetch<{ revisions?: Array<Record<string, unknown>> }>(
      `community/feed/posts/revisions?postId=${encodeURIComponent(post.id)}`,
    );
    if (res.ok) {
      setRevisions(
        (res.data.revisions ?? []).map((r) => ({
          id: String(r.id ?? ''),
          postId: String(r.postId ?? r.post_id ?? post.id),
          revision: Number(r.revision ?? 1),
          editorId: String(r.editorId ?? r.editor_id ?? ''),
          title: String(r.title ?? ''),
          body: String(r.body ?? ''),
          contentWarning: String(r.contentWarning ?? r.content_warning ?? ''),
          language: String(r.language ?? 'en'),
          altTextsJson: Array.isArray(r.altTexts ?? r.altTextsJson ?? r.alt_texts_json)
            ? ((r.altTexts ?? r.altTextsJson ?? r.alt_texts_json) as unknown[])
            : [],
          editedAt: String(r.editedAt ?? r.edited_at ?? ''),
        })),
      );
    }
  }

  async function saveEdit(e: React.FormEvent) {
    e.preventDefault();
    if (!editTarget) return;
    setBusy(true);
    const res = await apiFetch<{ post?: Record<string, unknown> }>('community/feed/posts/edit', {
      method: 'POST',
      body: {
        postId: editTarget.id,
        body: editBody.trim(),
        contentWarning: editCw.trim(),
      },
    });
    setBusy(false);
    if (!res.ok) {
      setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) });
      return;
    }
    setEditTarget(null);
    await queryClient.invalidateQueries({ queryKey: ['community-feed'] });
    setNotice({ tone: 'success', text: 'Post updated and edit history recorded.' });
  }

  async function saveThreadgate(e: React.FormEvent) {
    e.preventDefault();
    if (!threadgateTarget) return;
    setBusy(true);
    const res = await apiFetch('community/feed/threadgate', {
      method: 'POST',
      body: {
        postId: threadgateTarget.id,
        replyScope: gateScope,
        allowQuotes: gateAllowQuotes,
        quoteApprovalMode: gateAllowQuotes ? gateQuoteMode : 'NONE',
        hiddenReplyIds: threadgateTarget.threadgate?.hiddenReplyIds ?? [],
      },
    });
    setBusy(false);
    if (!res.ok) {
      setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) });
      return;
    }
    setThreadgateTarget(null);
    await queryClient.invalidateQueries({ queryKey: ['community-feed'] });
    setNotice({ tone: 'success', text: 'Threadgate settings updated.' });
  }

  async function handleFollowToggle(targetAccount: LookupAccount, unfollow: boolean) {
    setBusy(true);
    const res = await apiFetch('community/follow', {
      method: 'POST',
      body: {
        targetId: targetAccount.accountId,
        following: !unfollow,
        requestId: createSocialRequestId('follow'),
      },
    });
    setBusy(false);
    if (!res.ok) {
      setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) });
      return;
    }
    setFollowedIds((prev) => ({ ...prev, [targetAccount.accountId]: !unfollow }));
    setNotice({
      tone: 'success',
      text: unfollow
        ? `Unfollowed @${targetAccount.handle ?? 'creator'}.`
        : `Following @${targetAccount.handle ?? 'creator'}.`,
    });
    if (tab === 'following') {
      await queryClient.invalidateQueries({ queryKey: ['community-feed'] });
    }
  }

  function handleMuteThread(post: FeedPost) {
    const rootId = post.rootPostId ?? post.id;
    const currentlyMuted = mutedRootSet.has(rootId);
    muteThreadMutation.mutate({
      post,
      targetMuted: !currentlyMuted,
      requestId: createSocialRequestId('mute'),
      emitUndo: true,
    });
  }

  async function submitFlag(e: React.FormEvent) {
    e.preventDefault();
    if (!flagTarget) return;
    setBusy(true);
    const res = await apiFetch<{ classification?: { label?: string } }>('moderation/flags/create', {
      method: 'POST',
      body: {
        targetType: 'POST',
        targetId: flagTarget.id,
        targetTitle: flagTarget.title,
        targetBody: flagTarget.body,
        targetHandle: flagTarget.authorHandle ?? undefined,
        reason: flagReason,
        comment: flagComment.trim(),
      },
    });
    setBusy(false);
    if (!res.ok) {
      setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) });
      return;
    }
    const label = res.data.classification?.label;
    setFlagTarget(null);
    setFlagComment('');
    setNotice({
      tone: 'success',
      text: `Flag submitted for governance review${label ? ` (local heuristic: ${label})` : ''}.`,
    });
    await queryClient.invalidateQueries({ queryKey: ['moderation-flags'] });
  }

  async function saveDigest(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    const res = await apiFetch('community/newsletter', {
      method: 'POST',
      body: { optedIn: nlOptIn, frequency: nlFreq },
    });
    setBusy(false);
    if (!res.ok) {
      setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) });
      return;
    }
    setNotice({ tone: 'success', text: 'Digest preference saved.' });
  }

  return (
    <ErrorBoundary>
    <div className="mf-stack">
      <div className="mf-page-head">
        <div>
          <p className="mf-eyebrow">{c.eyebrow}</p>
          <h1 className="mf-h1">{c.heading}</h1>
          <p className="mf-lead">{c.lead}</p>
        </div>
        <div className="mf-row" style={{ gap: '0.45rem' }}>
          <Badge tone="info">
            <MessageSquare size={12} /> {c.chronoBadge}
          </Badge>
          {account && (
            <Badge tone={realtimeStatus === 'connected' ? 'success' : 'neutral'}>
              <Radio size={12} /> {locale === 'en' ? `Realtime: ${realtimeStatus}` : `${t('liveSyncLabel')}: ${realtimeStatus}`}
            </Badge>
          )}
        </div>
      </div>

      {notice && <Alert tone={notice.tone}>{notice.text}</Alert>}
      {feedQuery.error && <Alert tone="danger">{feedQuery.error.message}</Alert>}

      <div className="mf-feed-layout">
        <div className="mf-feed-main">
          {account && (
            <FeedComposer
              onCreated={() => {
                setNotice({ tone: 'success', text: 'Published to community feed.' });
                void queryClient.invalidateQueries({ queryKey: ['community-feed'] });
              }}
            />
          )}

          {/* Feed Tabs & Active Filters */}
          <div className="mf-card mf-stack-sm" style={{ padding: '1rem 1.2rem' }}>
            <div className="mf-row-between" style={{ gap: '0.6rem' }}>
              <div className="mf-tabs-list" role="group" aria-label="Feed timeline views" style={{ marginBottom: 0 }}>
                <button
                  type="button"
                  className="mf-tab-trigger"
                  data-state={tab === 'all' ? 'active' : 'inactive'}
                  aria-pressed={tab === 'all'}
                  onClick={() => setTab('all')}
                >
                  {c.allTab}
                </button>
                {account && (
                  <button
                    type="button"
                    className="mf-tab-trigger"
                    data-state={tab === 'following' ? 'active' : 'inactive'}
                    aria-pressed={tab === 'following'}
                    onClick={() => setTab('following')}
                  >
                    {c.followingTab}
                  </button>
                )}
                <button
                  type="button"
                  className="mf-tab-trigger"
                  data-state={tab === 'tag' ? 'active' : 'inactive'}
                  aria-pressed={tab === 'tag'}
                  onClick={() => {
                    setTab('tag');
                    if (!activeTag && discoveredTags[0]) {
                      setActiveTag(discoveredTags[0]);
                    }
                  }}
                >
                  {c.tagTab}
                </button>
              </div>

              <form
                className="mf-row"
                style={{ gap: '0.35rem' }}
                onSubmit={(e) => {
                  e.preventDefault();
                  const clean = tagDraft.trim().replace(/^#/, '').toLowerCase();
                  if (!clean) return;
                  setActiveTag(clean);
                  setTab('tag');
                }}
              >
                <label htmlFor="tag-filter-input" className="mf-hint" style={{ position: 'absolute', left: -9999 }}>
                  Filter by hashtag
                </label>
                <input
                  id="tag-filter-input"
                  className="mf-input"
                  style={{ width: 150, minHeight: 34, padding: '0.3rem 0.65rem', fontSize: '0.84rem' }}
                  placeholder="Filter #tag"
                  value={tagDraft}
                  onChange={(e) => setTagDraft(e.target.value)}
                />
                <button type="submit" className="mf-btn mf-btn-secondary mf-btn-sm">
                  <Search size={13} />
                  <span>{c.filterBtn}</span>
                </button>
              </form>
            </div>

            {discoveredTags.length > 0 && (
              <div className="mf-row" style={{ gap: '0.35rem' }}>
                {discoveredTags.map((tag) => (
                  <button
                    key={tag}
                    type="button"
                    className="mf-tag-pill"
                    data-active={tab === 'tag' && activeTag === tag ? 'true' : 'false'}
                    onClick={() => {
                      setActiveTag(tag);
                      setTagDraft(tag);
                      setTab('tag');
                    }}
                  >
                    <Hash size={11} />
                    <span>{tag}</span>
                  </button>
                ))}
              </div>
            )}

            {(authorFilterHandle || (tab === 'tag' && activeTag)) && (
              <div className="mf-row" style={{ gap: '0.4rem' }}>
                {tab === 'tag' && activeTag && (
                  <button
                    type="button"
                    className="mf-chip-btn"
                    onClick={() => {
                      setActiveTag('');
                      setTagDraft('');
                      setTab('all');
                    }}
                  >
                    <span>#{activeTag}</span>
                    <X size={12} />
                  </button>
                )}
                {authorFilterHandle && (
                  <button
                    type="button"
                    className="mf-chip-btn"
                    onClick={() => setAuthorFilterHandle('')}
                  >
                    <span>@{authorFilterHandle}</span>
                    <X size={12} />
                  </button>
                )}
              </div>
            )}
          </div>

          {feedQuery.isLoading ? (
            <div className="mf-card">
              <Skeleton count={4} label={t('loading')} />
            </div>
          ) : posts.length === 0 ? (
            <EmptyState
              title={t('emptyTitle')}
              body={
                tab === 'following'
                  ? 'No posts from followed creators yet. Use the creator lookup panel to follow @handles.'
                  : tab === 'tag' && activeTag
                    ? `No visible posts matching #${activeTag}.`
                    : 'No visible community posts yet.'
              }
            />
          ) : (
            <VirtualList
              items={posts}
              estimateSize={290}
              getItemKey={(post) => post.id}
              scrollKey={`community:${tab}:${activeTag}:${authorFilterHandle}`}
              accountId={account?.accountId ?? 'anon'}
              ariaLabel="Community feed posts"
              renderItem={(post) => (
                <FeedPostCard
                  post={post}
                  viewerAccountId={account?.accountId ?? null}
                  onLikeToggle={(p) => handleLikeToggle(p)}
                  onRepostToggle={(p) => handleRepostToggle(p)}
                  onBookmarkToggle={(p) => handleBookmarkToggle(p)}
                  onQuoteClick={(p) => setQuoteTarget(p)}
                  onEditClick={(p) => {
                    setEditTarget(p);
                    setEditBody(p.body);
                    setEditCw(p.contentWarning);
                  }}
                  onDeleteClick={(p) => handleDeletePost(p)}
                  onHistoryClick={(p) => void openHistory(p)}
                  onThreadgateClick={(p) => {
                    setThreadgateTarget(p);
                    setGateScope(p.threadgate?.replyScope ?? 'EVERYONE');
                    setGateAllowQuotes(p.threadgate?.allowQuotes ?? true);
                    setGateQuoteMode(p.threadgate?.quoteApprovalMode ?? 'AUTO');
                  }}
                  onPollUpdated={(postId, updatedPoll: FeedPoll) => {
                    patchFeedPosts((list) =>
                      list.map((item) => (item.id === postId ? { ...item, poll: updatedPoll } : item)),
                    );
                  }}
                  onTagClick={(tag) => {
                    setActiveTag(tag.toLowerCase());
                    setTagDraft(tag.toLowerCase());
                    setTab('tag');
                  }}
                  isThreadMuted={mutedRootSet.has(post.rootPostId ?? post.id)}
                  onMuteThreadClick={(p) => handleMuteThread(p)}
                  onFlagClick={(p) => {
                    setFlagTarget(p);
                    setFlagReason('SPAM');
                    setFlagComment('');
                  }}
                  onError={(msg) => setNotice({ tone: 'danger', text: msg })}
                />
              )}
            />
          )}

          {feedQuery.hasNextPage && (
            <div style={{ display: 'flex', justifyContent: 'center' }}>
              <button
                type="button"
                className="mf-btn mf-btn-secondary"
                disabled={feedQuery.isFetchingNextPage}
                onClick={() => void feedQuery.fetchNextPage()}
              >
                {feedQuery.isFetchingNextPage ? 'Loading…' : c.loadOlder}
              </button>
            </div>
          )}
        </div>

        {/* Sidebar */}
        <aside className="mf-feed-sidebar" aria-label="Community tools and discovery" style={{ position: 'sticky', top: 82 }}>
          {account && (
            <div className="mf-card mf-stack-sm">
              <div className="mf-row-between">
                <h2 className="mf-h3" style={{ margin: 0 }}>{c.quickNavTitle}</h2>
              </div>
              <div className="mf-row" style={{ gap: '0.5rem' }}>
                <Link href="/bookmarks" className="mf-btn mf-btn-secondary mf-btn-sm">
                  <Bookmark size={14} />
                  <span>{c.savedBookmarks}</span>
                </Link>
                <Link href="/messages" className="mf-btn mf-btn-secondary mf-btn-sm">
                  <Send size={14} />
                  <span>{c.messagesDms}</span>
                </Link>
              </div>
            </div>
          )}

          {/* Creator @handle Lookup & Follow (Zero raw-UUID forms) */}
          <div className="mf-card mf-stack-sm">
            <h2 className="mf-h3" style={{ margin: 0 }}>
              <UserPlus size={15} style={{ verticalAlign: '-2px', marginRight: 5 }} />
              {c.findFollowTitle}
            </h2>
            <Field htmlFor="creator-lookup" label={c.searchHandleLabel}>
              <input
                id="creator-lookup"
                className="mf-input"
                placeholder="Type @handle or stage name…"
                value={creatorQuery}
                onChange={(e) => setCreatorQuery(e.target.value)}
              />
            </Field>
            {creatorResults.length > 0 && (
              <div className="mf-stack-sm">
                {creatorResults.slice(0, 6).map((acc) => {
                  const isFollowed = Boolean(followedIds[acc.accountId]);
                  return (
                    <div key={acc.accountId} className="mf-card-subtle mf-row-between" style={{ padding: '0.6rem 0.75rem' }}>
                      <div style={{ minWidth: 0 }}>
                        <div style={{ fontWeight: 600, fontSize: '0.86rem' }}>
                          {acc.stageName || (acc.handle ? `@${acc.handle}` : 'Creator')}
                        </div>
                        {acc.handle && <div className="mf-muted" style={{ fontSize: '0.78rem' }}>@{acc.handle}</div>}
                      </div>
                      <div className="mf-row" style={{ gap: '0.3rem' }}>
                        {acc.handle && (
                          <button
                            type="button"
                            className="mf-btn mf-btn-ghost mf-btn-sm"
                            onClick={() => setAuthorFilterHandle(acc.handle!)}
                          >
                            Posts
                          </button>
                        )}
                        {account && (
                          <button
                            type="button"
                            className="mf-btn mf-btn-secondary mf-btn-sm"
                            disabled={busy}
                            onClick={() => void handleFollowToggle(acc, isFollowed)}
                          >
                            {isFollowed ? <UserCheck size={13} /> : <UserPlus size={13} />}
                            <span>{isFollowed ? 'Unfollow' : 'Follow'}</span>
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {account && (
            <form className="mf-card mf-stack-sm" onSubmit={(e) => void saveDigest(e)}>
              <h2 className="mf-h3" style={{ margin: 0 }}>
                <Mail size={15} style={{ verticalAlign: '-2px', marginRight: 5 }} />
                Opt-in digest
              </h2>
              <ToggleSwitch
                id="nl-opt"
                checked={nlOptIn}
                onCheckedChange={setNlOptIn}
                label="Receive community digest"
              />
              <Field htmlFor="nl-freq" label="Digest cadence">
                <select
                  id="nl-freq"
                  className="mf-select"
                  value={nlFreq}
                  onChange={(e) => setNlFreq(e.target.value as 'WEEKLY' | 'MONTHLY')}
                >
                  <option value="WEEKLY">Weekly</option>
                  <option value="MONTHLY">Monthly</option>
                </select>
              </Field>
              <button type="submit" className="mf-btn mf-btn-secondary mf-btn-sm" disabled={busy}>
                Save digest preference
              </button>
            </form>
          )}
        </aside>
      </div>

      <CommunityDialogs
        quoteTarget={quoteTarget}
        onCloseQuote={() => setQuoteTarget(null)}
        onQuoteCreated={() => {
          setQuoteTarget(null);
          setNotice({ tone: 'success', text: 'Quote post published.' });
          void queryClient.invalidateQueries({ queryKey: ['community-feed'] });
        }}
        editTarget={editTarget}
        editBody={editBody}
        editCw={editCw}
        onEditBodyChange={setEditBody}
        onEditCwChange={setEditCw}
        onCloseEdit={() => setEditTarget(null)}
        onSaveEdit={(e) => void saveEdit(e)}
        historyTarget={historyTarget}
        revisions={revisions}
        revisionPrefix={c.revisionPrefix}
        initialVersionLabel={c.initialVersionLabel}
        onCloseHistory={() => setHistoryTarget(null)}
        threadgateTarget={threadgateTarget}
        gateScope={gateScope}
        gateAllowQuotes={gateAllowQuotes}
        gateQuoteMode={gateQuoteMode}
        onGateScopeChange={setGateScope}
        onGateAllowQuotesChange={(v) => {
          setGateAllowQuotes(v);
          if (!v) setGateQuoteMode('NONE');
          else if (gateQuoteMode === 'NONE') setGateQuoteMode('AUTO');
        }}
        onGateQuoteModeChange={setGateQuoteMode}
        onCloseThreadgate={() => setThreadgateTarget(null)}
        onSaveThreadgate={(e) => void saveThreadgate(e)}
        flagTarget={flagTarget}
        flagReason={flagReason}
        flagComment={flagComment}
        onFlagReasonChange={setFlagReason}
        onFlagCommentChange={setFlagComment}
        onCloseFlag={() => setFlagTarget(null)}
        onSubmitFlag={(e) => void submitFlag(e)}
        cancelLabel={t('cancel')}
        busy={busy}
      />
    </div>
    </ErrorBoundary>
  );
}
