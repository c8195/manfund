'use client';

import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Bookmark, BookmarkX, Radio, Trash2 } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useMemo, useState } from 'react';
import {
  FeedPostCard,
  normalizeFeedPost,
  type FeedBookmarkEntry,
  type FeedPoll,
  type FeedPost,
} from '../../components/feed-post-card';
import { Alert, Badge, EmptyState, ErrorBoundary, Skeleton } from '../../components/ui';
import { apiFetch, formatApiError } from '../../lib/api';
import { useAuth } from '../../lib/auth-context';
import { useI18n, type Locale } from '../../lib/i18n';
import type { RealtimeEventEnvelope } from '../../lib/realtime-client';

function normalizeBookmark(raw: Record<string, unknown>): FeedBookmarkEntry {
  const postId = String(raw.postId ?? raw.post_id ?? raw.id ?? '');
  const savedAt = String(raw.savedAt ?? raw.saved_at ?? raw.createdAt ?? raw.created_at ?? '');
  const deleted = Boolean(raw.deleted) || Boolean(raw.deletedAt ?? raw.deleted_at);
  const rawPost = (raw.post && typeof raw.post === 'object' ? raw.post : null) as Record<string, unknown> | null;
  const candidate = rawPost ?? (!deleted && typeof raw.body === 'string' ? raw : null);
  return {
    postId,
    savedAt,
    deleted: deleted || !candidate,
    post: !deleted && candidate ? normalizeFeedPost({ ...candidate, viewerBookmarked: true }) : null,
  };
}

const BOOKMARKS_COPY: Record<
  Locale,
  {
    eyebrow: string;
    heading: string;
    lead: string;
    backToFeed: string;
    emptyTitle: string;
    emptyBody: string;
    browseFeed: string;
  }
> = {
  en: {
    eyebrow: 'Saved Posts',
    heading: 'Bookmarks',
    lead: 'Private reading list of saved community posts, threads, polls, and deleted-post tombstones.',
    backToFeed: 'Back to feed',
    emptyTitle: 'No saved posts yet',
    emptyBody: 'Click Save on any post in the community feed to keep it here for reference.',
    browseFeed: 'Browse community feed',
  },
  hi: {
    eyebrow: 'सहेजी गई पोस्ट',
    heading: 'बुकमार्क्स',
    lead: 'सहेजी गई कम्युनिटी पोस्ट, थ्रेड्स और पोल की निजी पठन सूची।',
    backToFeed: 'फ़ीड पर लौटें',
    emptyTitle: 'अभी कोई सहेजी गई पोस्ट नहीं',
    emptyBody: 'संदर्भ के लिए कम्युनिटी फ़ीड में किसी भी पोस्ट पर Save क्लिक करें।',
    browseFeed: 'कम्युनिटी फ़ीड देखें',
  },
  te: {
    eyebrow: 'సేవ్ చేసిన పోస్ట్‌లు',
    heading: 'బుక్‌మార్క్‌లు',
    lead: 'సేవ్ చేసిన కమ్యూనిటీ పోస్ట్‌లు, థ్రెడ్‌లు మరియు పోల్‌ల ప్రైవేట్ పఠన జాబితా.',
    backToFeed: 'ఫీడ్‌కు తిరిగి వెళ్ళండి',
    emptyTitle: 'ఇంకా సేవ్ చేసిన పోస్ట్‌లు లేవు',
    emptyBody: 'రిఫరెన్స్ కోసం కమ్యూనిటీ ఫీడ్‌లో ఏదైనా పోస్ట్‌పై Save క్లిక్ చేయండి.',
    browseFeed: 'కమ్యూనిటీ ఫీడ్ చూడండి',
  },
  ta: {
    eyebrow: 'சேமித்த பதிவுகள்',
    heading: 'புத்தகக்குறிகள்',
    lead: 'சேமித்த சமூகப் பதிவுகள், உரையாடல்கள் மற்றும் வாக்கெடுப்புகளின் தனிப்பட்ட பட்டியல்.',
    backToFeed: 'ஊட்டத்திற்குத் திரும்பு',
    emptyTitle: 'இன்னும் சேமித்த பதிவுகள் இல்லை',
    emptyBody: 'குறிப்புக்காகச் சமூக ஊட்டத்தில் உள்ள எந்தவொரு பதிவிலும் Save என்பதைக் கிளிக் செய்யவும்.',
    browseFeed: 'சமூக ஊட்டத்தைப் பார்',
  },
};

export default function BookmarksPage() {
  const { account, realtimeStatus, addRealtimeListener } = useAuth();
  const { locale, t } = useI18n();
  const c = BOOKMARKS_COPY[locale];
  const queryClient = useQueryClient();
  const [notice, setNotice] = useState<{ tone: 'info' | 'success' | 'danger'; text: string } | null>(null);

  const bookmarksKey = useMemo(() => ['bookmarks', account?.accountId ?? 'anon'] as const, [account?.accountId]);

  const bookmarksQuery = useQuery<FeedBookmarkEntry[]>({
    queryKey: bookmarksKey,
    enabled: Boolean(account?.accountId),
    queryFn: async () => {
      const res = await apiFetch<{ bookmarks?: Array<Record<string, unknown>> }>('community/feed/bookmarks?limit=50');
      if (!res.ok) {
        throw new Error(formatApiError(res.error, res.status));
      }
      return (res.data.bookmarks ?? []).map((b) => normalizeBookmark(b));
    },
  });

  useEffect(() => {
    return addRealtimeListener((env: RealtimeEventEnvelope) => {
      const payload = (env.payload ?? {}) as Record<string, unknown>;
      if (env.event === 'quote.detached') {
        const detachedQuoteId = typeof payload.id === 'string' ? payload.id : null;
        const detachedQuotedPostId = typeof payload.quotedPostId === 'string' ? payload.quotedPostId : null;
        const detachedQuotingPostId = typeof payload.quotingPostId === 'string' ? payload.quotingPostId : null;
        queryClient.setQueryData<FeedBookmarkEntry[]>(bookmarksKey, (prev) =>
          prev
            ? prev.map((entry) => {
                if (!entry.post?.quote) return entry;
                const matches =
                  (detachedQuoteId && entry.post.quote.id === detachedQuoteId) ||
                  (detachedQuotedPostId && entry.post.quote.quotedPostId === detachedQuotedPostId) ||
                  (detachedQuotingPostId && entry.post.id === detachedQuotingPostId);
                if (!matches) return entry;
                return {
                  ...entry,
                  post: {
                    ...entry.post,
                    quote: {
                      ...entry.post.quote,
                      consentStatus: 'DETACHED_BY_AUTHOR',
                      detachedAt: typeof payload.detachedAt === 'string' ? payload.detachedAt : new Date().toISOString(),
                      quotedPost: null,
                    },
                  },
                };
              })
            : prev,
        );
        void queryClient.invalidateQueries({ queryKey: ['bookmarks'] });
      } else if (env.event === 'post.deleted') {
        const deletedId = typeof payload.id === 'string' ? payload.id : typeof payload.postId === 'string' ? payload.postId : null;
        if (deletedId) {
          queryClient.setQueryData<FeedBookmarkEntry[]>(bookmarksKey, (prev) =>
            prev
              ? prev.map((entry) =>
                  entry.postId === deletedId ? { ...entry, deleted: true, post: null } : entry,
                )
              : prev,
          );
        }
        void queryClient.invalidateQueries({ queryKey: ['bookmarks'] });
      } else if (
        env.event === 'post.updated' ||
        env.event === 'post.liked' ||
        env.event === 'post.reposted' ||
        env.event === 'quote.created' ||
        env.event === 'quote.updated' ||
        env.event === 'poll.updated'
      ) {
        void queryClient.invalidateQueries({ queryKey: ['bookmarks'] });
      }
    });
  }, [addRealtimeListener, bookmarksKey, queryClient]);

  async function unbookmark(postId: string) {
    const res = await apiFetch<{ saved?: boolean }>('community/feed/bookmarks/toggle', {
      method: 'POST',
      body: { postId, saved: false },
    });
    if (!res.ok) {
      setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) });
      return;
    }
    queryClient.setQueryData<FeedBookmarkEntry[]>(bookmarksKey, (prev) =>
      prev ? prev.filter((item) => item.postId !== postId) : prev,
    );
    void queryClient.invalidateQueries({ queryKey: ['community-feed'] });
    setNotice({ tone: 'success', text: 'Removed from bookmarks.' });
  }

  async function handleLike(post: FeedPost) {
    const res = await apiFetch<{ liked?: boolean; likeCount?: number }>('community/feed/likes/toggle', {
      method: 'POST',
      body: { postId: post.id },
    });
    if (!res.ok) {
      setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) });
      return;
    }
    queryClient.setQueryData<FeedBookmarkEntry[]>(bookmarksKey, (prev) =>
      prev
        ? prev.map((entry) =>
            entry.post?.id === post.id
              ? {
                  ...entry,
                  post: {
                    ...entry.post,
                    viewerLiked: res.data.liked ?? !entry.post.viewerLiked,
                    likeCount: res.data.likeCount ?? entry.post.likeCount,
                  },
                }
              : entry,
          )
        : prev,
    );
  }

  async function handleRepost(post: FeedPost) {
    const res = await apiFetch<{ reposted?: boolean; repostCount?: number }>('community/feed/reposts/toggle', {
      method: 'POST',
      body: { postId: post.id },
    });
    if (!res.ok) {
      setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) });
      return;
    }
    queryClient.setQueryData<FeedBookmarkEntry[]>(bookmarksKey, (prev) =>
      prev
        ? prev.map((entry) =>
            entry.post?.id === post.id
              ? {
                  ...entry,
                  post: {
                    ...entry.post,
                    viewerReposted: res.data.reposted ?? !entry.post.viewerReposted,
                    repostCount: res.data.repostCount ?? entry.post.repostCount,
                  },
                }
              : entry,
          )
        : prev,
    );
  }

  const bookmarks = bookmarksQuery.data ?? [];

  return (
    <ErrorBoundary>
    <div className="mf-stack" style={{ maxWidth: 820, margin: '0 auto' }}>
      <div className="mf-page-head">
        <div>
          <p className="mf-eyebrow">{c.eyebrow}</p>
          <h1 className="mf-h1">{c.heading}</h1>
          <p className="mf-lead">{c.lead}</p>
        </div>
        <div className="mf-row" style={{ gap: '0.45rem' }}>
          {account && (
            <Badge tone={realtimeStatus === 'connected' ? 'success' : 'neutral'}>
              <Radio size={12} /> {locale === 'en' ? `Realtime: ${realtimeStatus}` : `${t('liveSyncLabel')}: ${realtimeStatus}`}
            </Badge>
          )}
          <Link href="/community" className="mf-btn mf-btn-secondary mf-btn-sm">
            <ArrowLeft size={14} />
            <span>{c.backToFeed}</span>
          </Link>
        </div>
      </div>

      {notice && <Alert tone={notice.tone}>{notice.text}</Alert>}
      {bookmarksQuery.error && <Alert tone="danger">{bookmarksQuery.error.message}</Alert>}

      {bookmarksQuery.isLoading ? (
        <div className="mf-card">
          <Skeleton count={4} label={t('loading')} />
        </div>
      ) : bookmarks.length === 0 ? (
        <EmptyState
          icon={<Bookmark size={22} />}
          title={c.emptyTitle}
          body={c.emptyBody}
          action={<Link href="/community" className="mf-btn mf-btn-primary mf-btn-sm">{c.browseFeed}</Link>}
        />
      ) : (
        <div className="mf-stack">
          {bookmarks.map((entry) =>
            entry.deleted || !entry.post ? (
              <div
                key={entry.postId}
                className="mf-card-subtle mf-row-between"
                data-testid={`bookmark-tombstone-${entry.postId}`}
              >
                <div className="mf-stack-sm" style={{ gap: '0.15rem' }}>
                  <div className="mf-row" style={{ gap: '0.4rem' }}>
                    <Badge tone="neutral">
                      <Trash2 size={11} /> Deleted or unavailable
                    </Badge>
                    {entry.savedAt && (
                      <span className="mf-hint">Saved {new Date(entry.savedAt).toLocaleString()}</span>
                    )}
                  </div>
                  <p className="mf-muted" style={{ margin: 0 }}>
                    This saved post was deleted by its author or is no longer accessible.
                  </p>
                </div>
                <button
                  type="button"
                  className="mf-btn mf-btn-secondary mf-btn-sm"
                  onClick={() => void unbookmark(entry.postId)}
                >
                  <BookmarkX size={14} />
                  <span>Remove bookmark</span>
                </button>
              </div>
            ) : (
              <FeedPostCard
                key={entry.postId}
                post={entry.post}
                viewerAccountId={account?.accountId ?? null}
                onLikeToggle={(p) => void handleLike(p)}
                onRepostToggle={(p) => void handleRepost(p)}
                onBookmarkToggle={(p) => void unbookmark(p.id)}
                onPollUpdated={(postId, updatedPoll: FeedPoll) => {
                  queryClient.setQueryData<FeedBookmarkEntry[]>(bookmarksKey, (prev) =>
                    prev
                      ? prev.map((b) =>
                          b.post?.id === postId && b.post ? { ...b, post: { ...b.post, poll: updatedPoll } } : b,
                        )
                      : prev,
                  );
                }}
                onError={(msg) => setNotice({ tone: 'danger', text: msg })}
              />
            ),
          )}
        </div>
      )}
    </div>
    </ErrorBoundary>
  );
}
