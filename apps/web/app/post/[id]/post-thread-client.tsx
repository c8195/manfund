'use client';

import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowLeft,
  Check,
  Lock,
  MessageCircle,
  Quote,
  Radio,
  ShieldAlert,
  ShieldOff,
} from 'lucide-react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { FeedComposer } from '../../../components/feed-composer';
import {
  FeedPostCard,
  normalizeFeedPoll,
  normalizeFeedPost,
  type FeedPoll,
  type FeedPost,
  type FeedPostRevision,
  type FeedThreadgate,
} from '../../../components/feed-post-card';
import { TextDiffViewer } from '../../../components/text-diff-viewer';
import {
  Alert,
  Badge,
  Dialog,
  DialogContent,
  ErrorBoundary,
  Field,
  Skeleton,
  ToggleSwitch,
} from '../../../components/ui';
import { apiFetch, formatApiError } from '../../../lib/api';
import { useAuth } from '../../../lib/auth-context';
import { useI18n, type Locale } from '../../../lib/i18n';
import type { RealtimeEventEnvelope } from '../../../lib/realtime-client';

interface ThreadDetailData {
  anchor: FeedPost;
  parents: FeedPost[];
  replies: FeedPost[];
  revisionsCount: number;
  canReply: boolean;
}

interface IncomingQuoteRow {
  id: string;
  quotingPostId: string;
  quotedPostId: string;
  authorId: string | null;
  authorHandle: string | null;
  authorStageName: string | null;
  body: string;
  consentStatus: 'PENDING' | 'APPROVED' | 'DETACHED_BY_AUTHOR';
  detachedAt: string | null;
  createdAt: string;
}

function normalizeIncomingQuote(raw: Record<string, unknown>): IncomingQuoteRow {
  const qp = (raw.quotingPost && typeof raw.quotingPost === 'object' ? raw.quotingPost : null) as Record<string, unknown> | null;
  return {
    id: String(raw.id ?? ''),
    quotingPostId: String(raw.quotingPostId ?? raw.quoting_post_id ?? qp?.id ?? ''),
    quotedPostId: String(raw.quotedPostId ?? raw.quoted_post_id ?? ''),
    authorId: typeof (raw.authorId ?? raw.author_id ?? qp?.authorId) === 'string' ? String(raw.authorId ?? raw.author_id ?? qp?.authorId) : null,
    authorHandle: typeof (raw.authorHandle ?? raw.author_handle ?? qp?.authorHandle) === 'string' ? String(raw.authorHandle ?? raw.author_handle ?? qp?.authorHandle) : null,
    authorStageName: typeof (raw.authorStageName ?? raw.author_stage_name ?? qp?.authorStageName) === 'string' ? String(raw.authorStageName ?? raw.author_stage_name ?? qp?.authorStageName) : null,
    body: String(qp?.body ?? raw.body ?? ''),
    consentStatus: (raw.consentStatus ?? raw.consent_status ?? 'APPROVED') as IncomingQuoteRow['consentStatus'],
    detachedAt: typeof (raw.detachedAt ?? raw.detached_at) === 'string' ? String(raw.detachedAt ?? raw.detached_at) : null,
    createdAt: String(qp?.createdAt ?? raw.createdAt ?? raw.created_at ?? ''),
  };
}

const POST_COPY: Record<
  Locale,
  {
    eyebrow: string;
    heading: string;
    backToFeed: string;
    repliesHeading: string;
    noReplies: string;
    revisionPrefix: string;
    initialVersionLabel: string;
    currentVersionLabel: string;
  }
> = {
  en: {
    eyebrow: 'Post Thread',
    heading: 'Thread & replies',
    backToFeed: 'Back to feed',
    repliesHeading: 'Replies',
    noReplies: 'No replies yet.',
    revisionPrefix: 'Revision',
    initialVersionLabel: 'Empty',
    currentVersionLabel: 'Current',
  },
  hi: {
    eyebrow: 'पोस्ट थ्रेड',
    heading: 'थ्रेड व उत्तर',
    backToFeed: 'फ़ीड पर लौटें',
    repliesHeading: 'उत्तर',
    noReplies: 'अभी कोई उत्तर नहीं।',
    revisionPrefix: 'संशोधन',
    initialVersionLabel: 'रिक्त',
    currentVersionLabel: 'वर्तमान',
  },
  te: {
    eyebrow: 'పోస్ట్ థ్రెడ్',
    heading: 'థ్రెడ్ & ప్రత్యుత్తరాలు',
    backToFeed: 'ఫీడ్‌కు తిరిగి వెళ్ళండి',
    repliesHeading: 'ప్రత్యుత్తరాలు',
    noReplies: 'ఇంకా ప్రత్యుత్తరాలు లేవు.',
    revisionPrefix: 'సవరణ',
    initialVersionLabel: 'ఖాళీ',
    currentVersionLabel: 'ప్రస్తుతం',
  },
  ta: {
    eyebrow: 'பதிவு உரையாடல்',
    heading: 'உரையாடல் & பதில்கள்',
    backToFeed: 'ஊட்டத்திற்குத் திரும்பு',
    repliesHeading: 'பதில்கள்',
    noReplies: 'இன்னும் பதில்கள் இல்லை.',
    revisionPrefix: 'திருத்தம்',
    initialVersionLabel: 'காலி',
    currentVersionLabel: 'தற்போதையது',
  },
};

export function PostThreadClient() {
  const params = useParams<{ id: string }>();
  const postId = typeof params?.id === 'string' ? params.id : '';
  const router = useRouter();
  const { account, realtimeStatus, addRealtimeListener } = useAuth();
  const { locale, t } = useI18n();
  const c = POST_COPY[locale];
  const queryClient = useQueryClient();

  const [notice, setNotice] = useState<{ tone: 'info' | 'success' | 'warning' | 'danger'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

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

  const threadKey = useMemo(
    () => ['feed-post', postId, account?.accountId ?? 'anon'] as const,
    [postId, account?.accountId],
  );

  const threadQuery = useQuery<ThreadDetailData>({
    queryKey: threadKey,
    enabled: Boolean(postId),
    queryFn: async () => {
      const res = await apiFetch<{
        anchor?: Record<string, unknown>;
        parents?: Array<Record<string, unknown>>;
        replies?: Array<Record<string, unknown>>;
        threadgate?: Record<string, unknown> | null;
        poll?: Record<string, unknown> | null;
        revisionsCount?: number;
        canReply?: boolean;
      }>(`community/feed/post?postId=${encodeURIComponent(postId)}&includeParents=1`);
      if (!res.ok || !res.data.anchor) {
        throw new Error(formatApiError(res.error, res.status));
      }
      const anchor = normalizeFeedPost(res.data.anchor);
      if (!anchor.poll && res.data.poll) {
        anchor.poll = normalizeFeedPoll(res.data.poll);
      }
      if (!anchor.threadgate && res.data.threadgate) {
        const g = res.data.threadgate;
        anchor.threadgate = {
          replyScope: (g.replyScope ?? g.reply_scope ?? 'EVERYONE') as FeedThreadgate['replyScope'],
          allowQuotes: g.allowQuotes !== undefined ? Boolean(g.allowQuotes) : g.allow_quotes !== undefined ? Boolean(g.allow_quotes) : true,
          quoteApprovalMode: (g.quoteApprovalMode ?? g.quote_approval_mode ?? 'AUTO') as FeedThreadgate['quoteApprovalMode'],
          hiddenReplyIds: Array.isArray(g.hiddenReplyIds ?? g.hidden_reply_ids) ? ((g.hiddenReplyIds ?? g.hidden_reply_ids) as string[]) : [],
        };
      }
      return {
        anchor,
        parents: (res.data.parents ?? []).map((p) => normalizeFeedPost(p)),
        replies: (res.data.replies ?? []).map((r) => normalizeFeedPost(r)),
        revisionsCount: Number(res.data.revisionsCount ?? anchor.revision ?? 1),
        canReply: res.data.canReply !== false,
      };
    },
  });

  const anchor = threadQuery.data?.anchor ?? null;
  const isAnchorAuthor = Boolean(account?.accountId && anchor && account.accountId === anchor.authorId);

  const quotesQuery = useQuery<IncomingQuoteRow[]>({
    queryKey: ['feed-quotes', postId, account?.accountId ?? 'anon'],
    enabled: Boolean(postId),
    queryFn: async () => {
      const res = await apiFetch<{ quotes?: Array<Record<string, unknown>> }>(
        `community/feed/quotes?postId=${encodeURIComponent(postId)}`,
      );
      if (!res.ok) return [];
      return (res.data.quotes ?? []).map((q) => normalizeIncomingQuote(q));
    },
  });

  const patchThreadPosts = useCallback(
    (updater: (post: FeedPost) => FeedPost) => {
      queryClient.setQueryData<ThreadDetailData>(threadKey, (prev) => {
        if (!prev) return prev;
        return {
          ...prev,
          anchor: updater(prev.anchor),
          parents: prev.parents.map(updater),
          replies: prev.replies.map(updater),
        };
      });
    },
    [queryClient, threadKey],
  );

  useEffect(() => {
    return addRealtimeListener((env: RealtimeEventEnvelope) => {
      const payload = (env.payload ?? {}) as Record<string, unknown>;
      if (env.event === 'quote.detached') {
        const detachedQuoteId = typeof payload.id === 'string' ? payload.id : null;
        const detachedQuotedPostId = typeof payload.quotedPostId === 'string' ? payload.quotedPostId : null;
        const detachedQuotingPostId = typeof payload.quotingPostId === 'string' ? payload.quotingPostId : null;
        patchThreadPosts((p) => {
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
        });
        void queryClient.invalidateQueries({ queryKey: ['feed-post', postId] });
        void queryClient.invalidateQueries({ queryKey: ['feed-quotes', postId] });
      } else if (
        env.event === 'post.created' ||
        env.event === 'post.updated' ||
        env.event === 'post.deleted' ||
        env.event === 'post.liked' ||
        env.event === 'post.reposted' ||
        env.event === 'quote.created' ||
        env.event === 'quote.updated' ||
        env.event === 'threadgate.updated' ||
        env.event === 'poll.updated'
      ) {
        void queryClient.invalidateQueries({ queryKey: ['feed-post', postId] });
        void queryClient.invalidateQueries({ queryKey: ['feed-quotes', postId] });
      }
    });
  }, [addRealtimeListener, patchThreadPosts, postId, queryClient]);

  async function handleLikeToggle(post: FeedPost) {
    const prevLiked = post.viewerLiked;
    const prevCount = post.likeCount;
    const nextLiked = !prevLiked;
    const nextCount = Math.max(0, prevCount + (nextLiked ? 1 : -1));
    patchThreadPosts((p) =>
      p.id === post.id ? { ...p, viewerLiked: nextLiked, likeCount: nextCount } : p,
    );
    const res = await apiFetch<{ liked?: boolean; likeCount?: number }>('community/feed/likes/toggle', {
      method: 'POST',
      body: { postId: post.id },
    });
    if (!res.ok) {
      patchThreadPosts((p) =>
        p.id === post.id ? { ...p, viewerLiked: prevLiked, likeCount: prevCount } : p,
      );
      setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) });
      return;
    }
    patchThreadPosts((p) =>
      p.id === post.id
        ? {
            ...p,
            viewerLiked: res.data.liked ?? nextLiked,
            likeCount: res.data.likeCount ?? nextCount,
          }
        : p,
    );
  }

  async function handleRepostToggle(post: FeedPost) {
    const prevReposted = post.viewerReposted;
    const prevCount = post.repostCount;
    const nextReposted = !prevReposted;
    const nextCount = Math.max(0, prevCount + (nextReposted ? 1 : -1));
    patchThreadPosts((p) =>
      p.id === post.id ? { ...p, viewerReposted: nextReposted, repostCount: nextCount } : p,
    );
    const res = await apiFetch<{ reposted?: boolean; repostCount?: number }>('community/feed/reposts/toggle', {
      method: 'POST',
      body: { postId: post.id },
    });
    if (!res.ok) {
      patchThreadPosts((p) =>
        p.id === post.id ? { ...p, viewerReposted: prevReposted, repostCount: prevCount } : p,
      );
      setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) });
      return;
    }
    patchThreadPosts((p) =>
      p.id === post.id
        ? {
            ...p,
            viewerReposted: res.data.reposted ?? nextReposted,
            repostCount: res.data.repostCount ?? nextCount,
          }
        : p,
    );
  }

  async function handleBookmarkToggle(post: FeedPost) {
    const prevSaved = post.viewerBookmarked;
    const nextSaved = !prevSaved;
    patchThreadPosts((p) =>
      p.id === post.id ? { ...p, viewerBookmarked: nextSaved } : p,
    );
    const res = await apiFetch<{ saved?: boolean }>('community/feed/bookmarks/toggle', {
      method: 'POST',
      body: { postId: post.id },
    });
    if (!res.ok) {
      patchThreadPosts((p) =>
        p.id === post.id ? { ...p, viewerBookmarked: prevSaved } : p,
      );
      setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) });
      return;
    }
    patchThreadPosts((p) =>
      p.id === post.id
        ? { ...p, viewerBookmarked: res.data.saved ?? nextSaved }
        : p,
    );
    void queryClient.invalidateQueries({ queryKey: ['bookmarks'] });
  }

  async function handleDeletePost(post: FeedPost) {
    const res = await apiFetch('community/feed/posts/delete', {
      method: 'POST',
      body: { postId: post.id },
    });
    if (!res.ok) {
      setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) });
      return;
    }
    if (post.id === postId) {
      router.push('/community');
      return;
    }
    await queryClient.invalidateQueries({ queryKey: ['feed-post', postId] });
    setNotice({ tone: 'success', text: 'Reply deleted.' });
  }

  async function openHistory(post: FeedPost) {
    setHistoryTarget(post);
    setRevisions([]);
    const res = await apiFetch<{ revisions?: Array<Record<string, unknown>> }>(
      `community/feed/posts/revisions?postId=${encodeURIComponent(post.id)}`,
    );
    if (res.ok) {
      setRevisions(
        (res.data.revisions ?? []).map((rev) => ({
          id: String(rev.id ?? ''),
          postId: String(rev.postId ?? rev.post_id ?? post.id),
          revision: Number(rev.revision ?? 1),
          editorId: String(rev.editorId ?? rev.editor_id ?? ''),
          title: String(rev.title ?? ''),
          body: String(rev.body ?? ''),
          contentWarning: String(rev.contentWarning ?? rev.content_warning ?? ''),
          language: String(rev.language ?? 'en'),
          altTextsJson: Array.isArray(rev.altTexts ?? rev.altTextsJson ?? rev.alt_texts_json)
            ? ((rev.altTexts ?? rev.altTextsJson ?? rev.alt_texts_json) as string[])
            : [],
          editedAt: String(rev.editedAt ?? rev.edited_at ?? ''),
        })),
      );
    }
  }

  async function handleDetachQuote(quoteId: string) {
    setBusy(true);
    const res = await apiFetch('community/feed/quotes/detach', {
      method: 'POST',
      body: { quoteId },
    });
    setBusy(false);
    if (!res.ok) {
      setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) });
      return;
    }
    patchThreadPosts((p) =>
      p.quote?.id === quoteId
        ? { ...p, quote: { ...p.quote, consentStatus: 'DETACHED_BY_AUTHOR', quotedPost: null } }
        : p,
    );
    await queryClient.invalidateQueries({ queryKey: ['feed-post', postId] });
    await queryClient.invalidateQueries({ queryKey: ['feed-quotes', postId] });
    setNotice({ tone: 'success', text: 'Quote detached. The quoted embed is now hidden.' });
  }

  async function handleApproveQuote(quoteId: string) {
    setBusy(true);
    const res = await apiFetch('community/feed/quotes/approve', {
      method: 'POST',
      body: { quoteId },
    });
    setBusy(false);
    if (!res.ok) {
      setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) });
      return;
    }
    await queryClient.invalidateQueries({ queryKey: ['feed-post', postId] });
    await queryClient.invalidateQueries({ queryKey: ['feed-quotes', postId] });
    setNotice({ tone: 'success', text: 'Quote approved.' });
  }

  async function saveEdit(e: FormEvent) {
    e.preventDefault();
    if (!editTarget) return;
    setBusy(true);
    const res = await apiFetch('community/feed/posts/edit', {
      method: 'POST',
      body: { postId: editTarget.id, body: editBody.trim(), contentWarning: editCw.trim() },
    });
    setBusy(false);
    if (!res.ok) {
      setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) });
      return;
    }
    setEditTarget(null);
    await queryClient.invalidateQueries({ queryKey: ['feed-post', postId] });
    setNotice({ tone: 'success', text: 'Post updated and revision saved.' });
  }

  async function saveThreadgate(e: FormEvent) {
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
    await queryClient.invalidateQueries({ queryKey: ['feed-post', postId] });
    setNotice({ tone: 'success', text: 'Threadgate updated.' });
  }

  const incomingQuotes = quotesQuery.data ?? [];

  return (
    <ErrorBoundary>
      <div className="mf-stack" style={{ maxWidth: 840, margin: '0 auto' }}>
        <div className="mf-page-head">
          <div>
            <p className="mf-eyebrow">{c.eyebrow}</p>
            <h1 className="mf-h1">{c.heading}</h1>
          </div>
          <div className="mf-row" style={{ gap: '0.45rem' }}>
            {account && (
              <Badge tone={realtimeStatus === 'connected' ? 'success' : 'neutral'}>
                <Radio size={12} />{' '}
                {locale === 'en' ? `Realtime: ${realtimeStatus}` : `${t('liveSyncLabel')}: ${realtimeStatus}`}
              </Badge>
            )}
            <Link href="/community" className="mf-btn mf-btn-secondary mf-btn-sm">
              <ArrowLeft size={14} />
              <span>{c.backToFeed}</span>
            </Link>
          </div>
        </div>

        {notice && <Alert tone={notice.tone}>{notice.text}</Alert>}

        {threadQuery.isLoading ? (
          <div className="mf-card">
            <Skeleton count={4} label={t('loading')} />
          </div>
        ) : threadQuery.error || !anchor ? (
          <div className="mf-card mf-stack-sm">
            <Alert tone="danger">
              {threadQuery.error?.message ?? 'This post could not be found or is no longer accessible.'}
            </Alert>
            <div>
              <Link href="/community" className="mf-btn mf-btn-secondary mf-btn-sm">
                Return to community feed
              </Link>
            </div>
          </div>
        ) : (
          <div className="mf-stack">
            {threadQuery.data!.parents.map((parent) => (
              <FeedPostCard
                key={parent.id}
                post={parent}
                inThreadChain
                viewerAccountId={account?.accountId ?? null}
                onLikeToggle={(p) => void handleLikeToggle(p)}
                onRepostToggle={(p) => void handleRepostToggle(p)}
                onBookmarkToggle={(p) => void handleBookmarkToggle(p)}
                onHistoryClick={(p) => void openHistory(p)}
                onPollUpdated={(pid, poll: FeedPoll) => {
                  patchThreadPosts((item) => (item.id === pid ? { ...item, poll } : item));
                }}
                onError={(msg) => setNotice({ tone: 'danger', text: msg })}
              />
            ))}

            <FeedPostCard
              post={anchor}
              isAnchor
              viewerAccountId={account?.accountId ?? null}
              onLikeToggle={(p) => void handleLikeToggle(p)}
              onRepostToggle={(p) => void handleRepostToggle(p)}
              onBookmarkToggle={(p) => void handleBookmarkToggle(p)}
              onQuoteClick={(p) => setQuoteTarget(p)}
              onEditClick={(p) => {
                setEditTarget(p);
                setEditBody(p.body);
                setEditCw(p.contentWarning);
              }}
              onDeleteClick={(p) => void handleDeletePost(p)}
              onHistoryClick={(p) => void openHistory(p)}
              onThreadgateClick={(p) => {
                setThreadgateTarget(p);
                setGateScope(p.threadgate?.replyScope ?? 'EVERYONE');
                setGateAllowQuotes(p.threadgate?.allowQuotes ?? true);
                setGateQuoteMode(p.threadgate?.quoteApprovalMode ?? 'AUTO');
              }}
              onDetachQuote={
                account?.accountId &&
                account.accountId === anchor.quote?.quotedAuthorId &&
                anchor.quote?.consentStatus === 'APPROVED'
                  ? (qid) => void handleDetachQuote(qid)
                  : undefined
              }
              onApproveQuote={
                account?.accountId &&
                account.accountId === anchor.quote?.quotedAuthorId &&
                anchor.quote?.consentStatus === 'PENDING'
                  ? (qid) => void handleApproveQuote(qid)
                  : undefined
              }
              onPollUpdated={(pid, poll: FeedPoll) => {
                patchThreadPosts((item) => (item.id === pid ? { ...item, poll } : item));
              }}
              onError={(msg) => setNotice({ tone: 'danger', text: msg })}
              footerSlot={
                <div className="mf-row-between" style={{ fontSize: '0.8rem' }}>
                  <span className="mf-muted">
                    Revisions: {threadQuery.data!.revisionsCount}
                    {anchor.threadgate ? ` · Reply scope: ${anchor.threadgate.replyScope}` : ''}
                  </span>
                  {isAnchorAuthor && (
                    <button
                      type="button"
                      className="mf-btn mf-btn-ghost mf-btn-sm"
                      onClick={() => {
                        setThreadgateTarget(anchor);
                        setGateScope(anchor.threadgate?.replyScope ?? 'EVERYONE');
                        setGateAllowQuotes(anchor.threadgate?.allowQuotes ?? true);
                        setGateQuoteMode(anchor.threadgate?.quoteApprovalMode ?? 'AUTO');
                      }}
                    >
                      <Lock size={13} />
                      <span>Edit threadgate</span>
                    </button>
                  )}
                </div>
              }
            />

            {incomingQuotes.length > 0 && (
              <section className="mf-card mf-stack-sm" aria-label="Quotes referencing this post">
                <div className="mf-row-between">
                  <h2 className="mf-h3" style={{ margin: 0 }}>
                    <Quote size={15} style={{ verticalAlign: '-2px', marginRight: 5 }} />
                    Quotes referencing this post ({incomingQuotes.length})
                  </h2>
                  <Badge tone="info">FEP-044f Quote Consent</Badge>
                </div>
                {incomingQuotes.map((q) => (
                  <div key={q.id} className="mf-card-subtle mf-row-between" style={{ alignItems: 'flex-start' }}>
                    <div className="mf-stack-sm" style={{ gap: '0.25rem', flex: 1, minWidth: 0 }}>
                      <div className="mf-row" style={{ gap: '0.4rem', fontSize: '0.83rem' }}>
                        <strong>{q.authorStageName || (q.authorHandle ? `@${q.authorHandle}` : 'Creator')}</strong>
                        {q.authorHandle && <span className="mf-muted">@{q.authorHandle}</span>}
                        <Badge tone={q.consentStatus === 'APPROVED' ? 'success' : q.consentStatus === 'PENDING' ? 'warning' : 'neutral'}>
                          {q.consentStatus}
                        </Badge>
                      </div>
                      {q.body && <p style={{ margin: 0, fontSize: '0.88rem' }}>{q.body}</p>}
                      {q.quotingPostId && (
                        <Link href={`/post/${encodeURIComponent(q.quotingPostId)}`} className="mf-hint">
                          Open quoting post
                        </Link>
                      )}
                    </div>
                    {isAnchorAuthor && (
                      <div className="mf-row" style={{ gap: '0.35rem' }}>
                        {q.consentStatus === 'PENDING' && (
                          <button type="button" className="mf-btn mf-btn-secondary mf-btn-sm" disabled={busy} onClick={() => void handleApproveQuote(q.id)}>
                            <Check size={13} />
                            <span>Approve quote</span>
                          </button>
                        )}
                        {q.consentStatus !== 'DETACHED_BY_AUTHOR' && (
                          <button type="button" className="mf-btn mf-btn-danger mf-btn-sm" disabled={busy} onClick={() => void handleDetachQuote(q.id)}>
                            <ShieldOff size={13} />
                            <span>Detach quote</span>
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                ))}
              </section>
            )}

            {account && (
              <div className="mf-stack-sm">
                {!threadQuery.data!.canReply && (
                  <Alert tone="warning">
                    <ShieldAlert size={16} style={{ display: 'inline', verticalAlign: '-3px', marginRight: 6 }} />
                    <strong>Threadgate active:</strong> Replies to this post are restricted ({anchor.threadgate?.replyScope ?? 'RESTRICTED'}). Submitting a disallowed reply will be rejected (403).
                  </Alert>
                )}
                <FeedComposer
                  replyToPostId={anchor.id}
                  compact
                  submitLabel="Post reply"
                  onCreated={() => {
                    setNotice({ tone: 'success', text: 'Reply posted.' });
                    void queryClient.invalidateQueries({ queryKey: ['feed-post', postId] });
                  }}
                />
              </div>
            )}

            <section className="mf-stack-sm" aria-label="Replies">
              <h2 className="mf-h2" style={{ margin: 0 }}>
                <MessageCircle size={17} style={{ verticalAlign: '-2px', marginRight: 6 }} />
                {c.repliesHeading} ({threadQuery.data!.replies.length})
              </h2>
              {threadQuery.data!.replies.length === 0 ? (
                <div className="mf-card">
                  <p className="mf-muted" style={{ margin: 0 }}>{c.noReplies}</p>
                </div>
              ) : (
                threadQuery.data!.replies.map((reply) => (
                  <FeedPostCard
                    key={reply.id}
                    post={reply}
                    viewerAccountId={account?.accountId ?? null}
                    onLikeToggle={(p) => void handleLikeToggle(p)}
                    onRepostToggle={(p) => void handleRepostToggle(p)}
                    onBookmarkToggle={(p) => void handleBookmarkToggle(p)}
                    onQuoteClick={(p) => setQuoteTarget(p)}
                    onEditClick={(p) => {
                      setEditTarget(p);
                      setEditBody(p.body);
                      setEditCw(p.contentWarning);
                    }}
                    onDeleteClick={(p) => void handleDeletePost(p)}
                    onHistoryClick={(p) => void openHistory(p)}
                    onPollUpdated={(pid, poll: FeedPoll) => {
                      patchThreadPosts((item) => (item.id === pid ? { ...item, poll } : item));
                    }}
                    onError={(msg) => setNotice({ tone: 'danger', text: msg })}
                  />
                ))
              )}
            </section>
          </div>
        )}

        <Dialog open={Boolean(quoteTarget)} onOpenChange={(open) => { if (!open) setQuoteTarget(null); }}>
          <DialogContent title="Quote post" description="Share your perspective referencing this post.">
            {quoteTarget && (
              <FeedComposer
                quotedPost={quoteTarget}
                compact
                submitLabel="Publish quote"
                onCancel={() => setQuoteTarget(null)}
                onCreated={() => {
                  setQuoteTarget(null);
                  setNotice({ tone: 'success', text: 'Quote published.' });
                  void queryClient.invalidateQueries({ queryKey: ['feed-post', postId] });
                  void queryClient.invalidateQueries({ queryKey: ['feed-quotes', postId] });
                }}
              />
            )}
          </DialogContent>
        </Dialog>

        <Dialog open={Boolean(editTarget)} onOpenChange={(open) => { if (!open) setEditTarget(null); }}>
          <DialogContent title="Edit post" description="Previous revisions remain visible in edit history.">
            <form className="mf-stack" onSubmit={(e) => void saveEdit(e)}>
              <Field htmlFor="thread-edit-body" label="Post text">
                <textarea
                  id="thread-edit-body"
                  className="mf-textarea"
                  maxLength={4000}
                  value={editBody}
                  onChange={(e) => setEditBody(e.target.value)}
                  required
                />
              </Field>
              <Field htmlFor="thread-edit-cw" label="Content warning">
                <input
                  id="thread-edit-cw"
                  className="mf-input"
                  maxLength={240}
                  value={editCw}
                  onChange={(e) => setEditCw(e.target.value)}
                />
              </Field>
              <div className="mf-row-between">
                <button type="button" className="mf-btn mf-btn-ghost" onClick={() => setEditTarget(null)}>Cancel</button>
                <button type="submit" className="mf-btn mf-btn-primary" disabled={busy}>Save edit</button>
              </div>
            </form>
          </DialogContent>
        </Dialog>

        <Dialog open={Boolean(historyTarget)} onOpenChange={(open) => { if (!open) setHistoryTarget(null); }}>
          <DialogContent title="Edit history" description="Chronological immutable revision ledger.">
            <div className="mf-stack-sm">
              {revisions.length === 0 ? (
                <p className="mf-muted" style={{ margin: 0 }}>No edit revisions recorded yet.</p>
              ) : (
                [...revisions]
                  .sort((a, b) => a.revision - b.revision)
                  .map((rev, idx, sorted) => {
                    const prevRev = idx > 0 ? sorted[idx - 1] : null;
                    return (
                      <div key={rev.id || rev.revision} className="mf-card-subtle mf-stack-sm">
                        <div className="mf-row-between">
                          <Badge tone="neutral">{c.revisionPrefix} {rev.revision}</Badge>
                          <span className="mf-hint">{rev.editedAt ? new Date(rev.editedAt).toLocaleString() : ''}</span>
                        </div>
                        {rev.contentWarning && <Badge tone="warning">Notice: {rev.contentWarning}</Badge>}
                        <TextDiffViewer
                          before={prevRev ? prevRev.body : ''}
                          after={rev.body}
                          beforeLabel={prevRev ? `${c.revisionPrefix} ${prevRev.revision}` : c.initialVersionLabel}
                          afterLabel={`${c.revisionPrefix} ${rev.revision}`}
                          compact
                        />
                      </div>
                    );
                  })
              )}
              {historyTarget && revisions.length > 0 && (() => {
                const sorted = [...revisions].sort((a, b) => a.revision - b.revision);
                const latest = sorted[sorted.length - 1];
                if (!latest || latest.body === historyTarget.body) return null;
                return (
                  <div className="mf-card-subtle mf-stack-sm">
                    <div className="mf-row-between">
                      <Badge tone="info">{c.currentVersionLabel}</Badge>
                    </div>
                    <TextDiffViewer
                      before={latest.body}
                      after={historyTarget.body}
                      beforeLabel={`${c.revisionPrefix} ${latest.revision}`}
                      afterLabel={c.currentVersionLabel}
                      compact
                    />
                  </div>
                );
              })()}
            </div>
          </DialogContent>
        </Dialog>

        <Dialog open={Boolean(threadgateTarget)} onOpenChange={(open) => { if (!open) setThreadgateTarget(null); }}>
          <DialogContent title="Threadgate & quote controls" description="Set who can reply or quote this thread.">
            <form className="mf-stack" onSubmit={(e) => void saveThreadgate(e)}>
              <Field htmlFor="thread-gate-scope" label="Who can reply">
                <select
                  id="thread-gate-scope"
                  className="mf-select"
                  value={gateScope}
                  onChange={(e) => setGateScope(e.target.value as FeedThreadgate['replyScope'])}
                >
                  <option value="EVERYONE">Everyone</option>
                  <option value="FOLLOWERS">Followers only</option>
                  <option value="MENTIONED">Mentioned accounts only</option>
                  <option value="NONE">Nobody (author self-thread only)</option>
                </select>
              </Field>
              <ToggleSwitch
                id="thread-gate-allow-quotes"
                checked={gateAllowQuotes}
                onCheckedChange={(v) => {
                  setGateAllowQuotes(v);
                  if (!v) setGateQuoteMode('NONE');
                  else if (gateQuoteMode === 'NONE') setGateQuoteMode('AUTO');
                }}
                label="Allow quoting"
              />
              <Field htmlFor="thread-gate-quote-mode" label="Quote approval">
                <select
                  id="thread-gate-quote-mode"
                  className="mf-select"
                  disabled={!gateAllowQuotes}
                  value={gateAllowQuotes ? gateQuoteMode : 'NONE'}
                  onChange={(e) => setGateQuoteMode(e.target.value as FeedThreadgate['quoteApprovalMode'])}
                >
                  <option value="AUTO">Automatic (detach anytime)</option>
                  <option value="MANUAL">Manual approval required</option>
                  <option value="NONE">Disabled</option>
                </select>
              </Field>
              <div className="mf-row-between">
                <button type="button" className="mf-btn mf-btn-ghost" onClick={() => setThreadgateTarget(null)}>{t('cancel')}</button>
                <button type="submit" className="mf-btn mf-btn-primary" disabled={busy}>Save threadgate</button>
              </div>
            </form>
          </DialogContent>
        </Dialog>
      </div>
    </ErrorBoundary>
  );
}
