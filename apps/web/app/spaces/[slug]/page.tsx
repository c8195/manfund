'use client';

import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowLeft,
  BookOpen,
  Bot,
  Globe,
  Lock,
  MessageSquare,
  RefreshCw,
  Send,
  ShieldCheck,
  UserMinus,
  UserPlus,
  Users,
} from 'lucide-react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import { FeedPostCard, normalizeFeedPost, type FeedPost } from '../../../components/feed-post-card';
import { Alert, Badge, ErrorBoundary, Field, Skeleton } from '../../../components/ui';
import { apiFetch, formatApiError } from '../../../lib/api';
import { useAuth } from '../../../lib/auth-context';
import { useI18n, type Locale } from '../../../lib/i18n';
import type { RealtimeEventEnvelope } from '../../../lib/realtime-client';
import type { CacheSentinel, SubcommunitySummary } from '../page';

interface SpaceMember {
  accountId: string;
  handle: string | null;
  stageName: string | null;
  isBot?: boolean;
  role: 'OWNER' | 'MODERATOR' | 'MEMBER';
  status: 'PENDING' | 'ACTIVE' | 'REVOKED';
  joinedAt: string;
}

interface LookupAccount {
  accountId: string;
  handle: string | null;
  stageName: string | null;
}

interface SpaceDetailResponse {
  space: SubcommunitySummary;
  members: SpaceMember[];
  sentinel: CacheSentinel;
}

interface SpaceArticleRow {
  id: string;
  slug: string;
  title: string;
  summary: string;
  authorHandle: string | null;
  authorStageName: string | null;
  readingTimeMinutes: number;
  publishedAt: string | null;
}

const SPACE_DETAIL_COPY: Record<
  Locale,
  {
    allSpaces: string;
    joinSpace: string;
    leaveSpace: string;
    communityFeed: string;
    spaceFeed: string;
    spaceArticles: string;
    membersHeading: string;
  }
> = {
  en: {
    allSpaces: 'All spaces',
    joinSpace: 'Join space',
    leaveSpace: 'Leave space',
    communityFeed: 'Community feed',
    spaceFeed: 'Space feed',
    spaceArticles: 'Space articles',
    membersHeading: 'Members',
  },
  hi: {
    allSpaces: 'सभी स्पेसेस',
    joinSpace: 'स्पेस से जुड़ें',
    leaveSpace: 'स्पेस छोड़ें',
    communityFeed: 'कम्युनिटी फ़ीड',
    spaceFeed: 'स्पेस फ़ीड',
    spaceArticles: 'स्पेस लेख',
    membersHeading: 'सदस्य',
  },
  te: {
    allSpaces: 'అన్ని స్పేసెస్',
    joinSpace: 'స్పేస్‌లో చేరండి',
    leaveSpace: 'స్పేస్ వదిలివేయండి',
    communityFeed: 'కమ్యూనిటీ ఫీడ్',
    spaceFeed: 'స్పేస్ ఫీడ్',
    spaceArticles: 'స్పేస్ వ్యాసాలు',
    membersHeading: 'సభ్యులు',
  },
  ta: {
    allSpaces: 'அனைத்து இடங்களும்',
    joinSpace: 'இடத்தில் சேர்',
    leaveSpace: 'இடத்தை விட்டு வெளியேறு',
    communityFeed: 'சமூக ஊட்டம்',
    spaceFeed: 'இட ஊட்டம்',
    spaceArticles: 'இடக் கட்டுரைகள்',
    membersHeading: 'உறுப்பினர்கள்',
  },
};

export default function SpaceDetailPage() {
  const params = useParams<{ slug: string }>();
  const slug = decodeURIComponent(String(params?.slug ?? '')).toLowerCase();
  const { account, stage, addRealtimeListener } = useAuth();
  const { locale, t } = useI18n();
  const c = SPACE_DETAIL_COPY[locale];
  const queryClient = useQueryClient();
  const isReady = Boolean(account && stage === 'READY');

  const [notice, setNotice] = useState<{ tone: 'info' | 'success' | 'danger'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  // Space post composer state
  const [postBody, setPostBody] = useState('');

  // Owner Member Manager state (zero raw UUID inputs — @handle lookup & entry)
  const [memberHandleInput, setMemberHandleInput] = useState('');
  const [memberRoleInput, setMemberRoleInput] = useState<'MEMBER' | 'MODERATOR'>('MEMBER');
  const [lookupResults, setLookupResults] = useState<LookupAccount[]>([]);

  const detailQuery = useQuery<SpaceDetailResponse>({
    queryKey: ['space-detail', slug, account?.accountId ?? 'anon'],
    enabled: Boolean(slug),
    queryFn: async () => {
      const res = await apiFetch<SpaceDetailResponse>(`community/spaces/detail?slug=${encodeURIComponent(slug)}`);
      if (!res.ok) {
        throw new Error(formatApiError(res.error, res.status));
      }
      return res.data;
    },
  });

  const space = detailQuery.data?.space ?? null;
  const members = detailQuery.data?.members ?? [];
  const sentinel = detailQuery.data?.sentinel;

  const isOwner = Boolean(space && account?.accountId && space.ownerId === account.accountId);
  const isMember = Boolean(space && (space.isMember || isOwner));

  const feedQuery = useQuery<FeedPost[]>({
    queryKey: ['space-feed', slug, account?.accountId ?? 'anon'],
    enabled: Boolean(space),
    queryFn: async () => {
      const res = await apiFetch<{ posts?: Array<Record<string, unknown>> }>(
        `community/feed/timeline?subcommunitySlug=${encodeURIComponent(slug)}&limit=25`,
      );
      if (!res.ok) return [];
      return (res.data.posts ?? []).map((p) => normalizeFeedPost(p));
    },
  });

  const articlesQuery = useQuery<SpaceArticleRow[]>({
    queryKey: ['space-articles', space?.id ?? 'none', account?.accountId ?? 'anon'],
    enabled: Boolean(space?.id),
    queryFn: async () => {
      const res = await apiFetch<{ articles?: Array<Record<string, unknown>> }>(
        `articles/list?subcommunityId=${encodeURIComponent(space!.id)}&limit=10`,
      );
      if (!res.ok) return [];
      return (res.data.articles ?? []).map((a) => ({
        id: String(a.id ?? ''),
        slug: String(a.slug ?? ''),
        title: String(a.title ?? 'Article'),
        summary: String(a.summary ?? ''),
        authorHandle: typeof a.authorHandle === 'string' ? a.authorHandle : null,
        authorStageName: typeof a.authorStageName === 'string' ? a.authorStageName : null,
        readingTimeMinutes: Number(a.readingTimeMinutes ?? 1),
        publishedAt: typeof a.publishedAt === 'string' ? a.publishedAt : null,
      }));
    },
  });

  useEffect(() => {
    return addRealtimeListener((env: RealtimeEventEnvelope) => {
      if (env.event === 'subcommunity.updated' || env.event === 'subcommunity.deleted') {
        void queryClient.invalidateQueries({ queryKey: ['space-detail', slug] });
        void queryClient.invalidateQueries({ queryKey: ['space-feed', slug] });
      } else if (env.event === 'post.created' || env.event === 'post.updated' || env.event === 'post.deleted') {
        void queryClient.invalidateQueries({ queryKey: ['space-feed', slug] });
      }
    });
  }, [addRealtimeListener, queryClient, slug]);

  // @handle autocomplete for Owner Member Manager
  useEffect(() => {
    const q = memberHandleInput.trim().replace(/^@+/, '');
    if (!q || !isOwner) {
      setLookupResults([]);
      return;
    }
    const timer = window.setTimeout(async () => {
      const res = await apiFetch<{ accounts?: LookupAccount[] }>(`superset/accounts/lookup?q=${encodeURIComponent(q)}`);
      if (res.ok) {
        setLookupResults((res.data.accounts ?? []).filter((a) => a.accountId !== account?.accountId));
      }
    }, 150);
    return () => window.clearTimeout(timer);
  }, [memberHandleInput, isOwner, account?.accountId]);

  async function handleJoin() {
    if (!space) return;
    setBusy(true);
    setNotice(null);
    const res = await apiFetch('community/spaces/join', {
      method: 'POST',
      body: { slug: space.slug },
    });
    setBusy(false);
    if (!res.ok) {
      setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) });
      return;
    }
    setNotice({ tone: 'success', text: `Joined ${space.displayName}.` });
    await queryClient.invalidateQueries({ queryKey: ['space-detail', slug] });
    await queryClient.invalidateQueries({ queryKey: ['community-spaces'] });
  }

  async function handleLeave() {
    if (!space) return;
    setBusy(true);
    setNotice(null);
    const res = await apiFetch('community/spaces/leave', {
      method: 'POST',
      body: { slug: space.slug },
    });
    setBusy(false);
    if (!res.ok) {
      setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) });
      return;
    }
    setNotice({ tone: 'info', text: `Left ${space.displayName}.` });
    await queryClient.invalidateQueries({ queryKey: ['space-detail', slug] });
    await queryClient.invalidateQueries({ queryKey: ['community-spaces'] });
  }

  async function handleManageMember(payload: {
    handle: string;
    action: 'invite' | 'update' | 'revoke' | 'remove';
    role?: 'MEMBER' | 'MODERATOR';
  }) {
    if (!space) return;
    setBusy(true);
    setNotice(null);
    const res = await apiFetch('community/spaces/members/manage', {
      method: 'POST',
      body: {
        slug: space.slug,
        handle: payload.handle.replace(/^@+/, '').trim(),
        action: payload.action,
        role: payload.role ?? 'MEMBER',
      },
    });
    setBusy(false);
    if (!res.ok) {
      setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) });
      return;
    }
    setMemberHandleInput('');
    setLookupResults([]);
    setNotice({ tone: 'success', text: `Updated membership for @${payload.handle.replace(/^@+/, '')}.` });
    await queryClient.invalidateQueries({ queryKey: ['space-detail', slug] });
  }

  async function handleSpacePostSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!space || !postBody.trim()) return;
    setBusy(true);
    setNotice(null);
    const res = await apiFetch('community/feed/posts/create', {
      method: 'POST',
      body: {
        postKind: 'UPDATE',
        body: postBody.trim(),
        visibility: space.discoverable ? 'PUBLIC' : 'PRIVATE',
        subcommunitySlug: space.slug,
      },
    });
    setBusy(false);
    if (!res.ok) {
      setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) });
      return;
    }
    setPostBody('');
    setNotice({ tone: 'success', text: 'Posted to space feed.' });
    await queryClient.invalidateQueries({ queryKey: ['space-feed', slug] });
  }

  if (detailQuery.isLoading) {
    return (
      <div className="mf-card">
        <Skeleton count={4} label={t('loading')} />
      </div>
    );
  }

  if (detailQuery.error || !space) {
    return (
      <div className="mf-card mf-stack" style={{ maxWidth: 640, margin: '2rem auto' }}>
        <Alert tone="danger">
          {detailQuery.error?.message || 'This subcommunity space does not exist or is private.'}
        </Alert>
        <div>
          <Link href="/spaces" className="mf-btn mf-btn-secondary mf-btn-sm">
            <ArrowLeft size={14} aria-hidden="true" />
            <span>Back to spaces</span>
          </Link>
        </div>
      </div>
    );
  }

  const spacePosts = feedQuery.data ?? [];
  const spaceArticles = articlesQuery.data ?? [];

  return (
    <ErrorBoundary>
    <div className="mf-stack">
      <div className="mf-row-between">
        <Link href="/spaces" className="mf-btn mf-btn-ghost mf-btn-sm">
          <ArrowLeft size={14} aria-hidden="true" />
          <span>{c.allSpaces}</span>
        </Link>
        <div className="mf-row" style={{ gap: '0.4rem' }}>
          <Badge tone="neutral" data-testid="space-cache-version">
            cache v{space.cacheVersion}
          </Badge>
          <Badge tone="info" data-testid="space-sentinel-gen">
            <RefreshCw size={11} aria-hidden="true" />
            Sentinel gen {sentinel?.generation ?? 1}
          </Badge>
        </div>
      </div>

      {notice && <Alert tone={notice.tone}>{notice.text}</Alert>}

      {/* Space Header Card */}
      <section className="mf-card mf-stack">
        <div className="mf-row-between" style={{ alignItems: 'flex-start' }}>
          <div className="mf-stack-sm" style={{ gap: '0.35rem' }}>
            <div className="mf-row" style={{ gap: '0.45rem' }}>
              {space.discoverable ? (
                <Badge tone="info"><Globe size={12} aria-hidden="true" /> Discoverable</Badge>
              ) : (
                <Badge tone="warning"><Lock size={12} aria-hidden="true" /> Private</Badge>
              )}
              {space.myRole && <Badge tone="success">{space.myRole}</Badge>}
            </div>
            <h1 className="mf-h1" style={{ marginBottom: 0 }}>{space.displayName}</h1>
            <div className="mf-row mf-muted" style={{ gap: '0.6rem' }}>
              <span className="mf-mono">/{space.slug}</span>
              {space.domain && <span className="mf-mono">· {space.domain}</span>}
              <span>· {space.memberCount ?? members.length} members</span>
              {space.ownerHandle && <span>· Owner @{space.ownerHandle}</span>}
            </div>
          </div>

          <div className="mf-row" style={{ gap: '0.5rem' }}>
            {isReady && !isOwner && (
              isMember ? (
                <button
                  type="button"
                  className="mf-btn mf-btn-secondary mf-btn-sm"
                  data-testid="space-leave-btn"
                  disabled={busy}
                  onClick={() => void handleLeave()}
                >
                  <UserMinus size={14} aria-hidden="true" />
                  <span>{c.leaveSpace}</span>
                </button>
              ) : space.discoverable ? (
                <button
                  type="button"
                  className="mf-btn mf-btn-primary mf-btn-sm"
                  data-testid="space-join-btn"
                  disabled={busy}
                  onClick={() => void handleJoin()}
                >
                  <UserPlus size={14} aria-hidden="true" />
                  <span>{c.joinSpace}</span>
                </button>
              ) : null
            )}
            <Link href="/community" className="mf-btn mf-btn-secondary mf-btn-sm">
              <MessageSquare size={14} aria-hidden="true" />
              <span>{c.communityFeed}</span>
            </Link>
          </div>
        </div>

        {space.description && (
          <p style={{ margin: 0, color: 'var(--mf-ink-soft)' }}>{space.description}</p>
        )}

        {space.rulesMarkdown && (
          <div className="mf-card-subtle mf-stack-sm">
            <strong style={{ fontSize: '0.86rem' }}>Space rules</strong>
            <p style={{ margin: 0, whiteSpace: 'pre-wrap', fontSize: '0.88rem' }}>{space.rulesMarkdown}</p>
          </div>
        )}
      </section>

      <div className="mf-grid-2" style={{ alignItems: 'start' }}>
        {/* Left column: Space-scoped Feed + Composer */}
        <div className="mf-stack">
          {isReady && isMember && (
            <section className="mf-card mf-stack-sm" aria-label="Post in this space">
              <h2 className="mf-h2">Post to {space.displayName}</h2>
              <form className="mf-stack-sm" data-testid="space-post-form" onSubmit={(e) => void handleSpacePostSubmit(e)}>
                <Field htmlFor="space-post-body" label="Update">
                  <textarea
                    id="space-post-body"
                    className="mf-textarea"
                    style={{ minHeight: 84 }}
                    placeholder={`Share an update inside ${space.displayName}…`}
                    value={postBody}
                    onChange={(e) => setPostBody(e.target.value)}
                    minLength={3}
                    maxLength={4000}
                    required
                  />
                </Field>
                <div className="mf-row-between">
                  <span className="mf-hint">
                    {space.discoverable ? 'Visible in this space and public feeds.' : 'Isolated to active space members only.'}
                  </span>
                  <button
                    type="submit"
                    className="mf-btn mf-btn-primary mf-btn-sm"
                    data-testid="space-post-submit"
                    disabled={busy || postBody.trim().length < 3}
                  >
                    <Send size={14} aria-hidden="true" />
                    <span>Post update</span>
                  </button>
                </div>
              </form>
            </section>
          )}

          <section className="mf-stack-sm" aria-label="Space feed">
            <h2 className="mf-h2">Space feed</h2>
            {feedQuery.isLoading ? (
              <div className="mf-card"><p className="mf-muted" style={{ margin: 0 }}>Loading space posts…</p></div>
            ) : spacePosts.length === 0 ? (
              <div className="mf-card">
                <p className="mf-muted" style={{ margin: 0 }}>
                  No posts in this space yet.
                </p>
              </div>
            ) : (
              spacePosts.map((post) => (
                <FeedPostCard
                  key={post.id}
                  post={post}
                  viewerAccountId={account?.accountId ?? null}
                />
              ))
            )}
          </section>
        </div>

        {/* Right column: Space Articles + Members / Owner Member Manager */}
        <div className="mf-stack">
          <section className="mf-card mf-stack-sm" aria-label="Space articles">
            <div className="mf-row-between">
              <h2 className="mf-h2" style={{ margin: 0 }}>
                <BookOpen size={16} style={{ verticalAlign: '-2px', marginRight: 6 }} aria-hidden="true" />
                Space articles
              </h2>
              <Link href="/articles" className="mf-btn mf-btn-ghost mf-btn-sm">
                All articles
              </Link>
            </div>
            {spaceArticles.length === 0 ? (
              <p className="mf-muted" style={{ margin: 0 }}>No articles published in this space yet.</p>
            ) : (
              spaceArticles.map((art) => (
                <Link
                  key={art.id}
                  href={`/articles/${encodeURIComponent(art.slug)}`}
                  className="mf-card-subtle mf-stack-sm"
                  style={{ textDecoration: 'none', color: 'inherit' }}
                >
                  <strong style={{ fontSize: '0.94rem' }}>{art.title}</strong>
                  {art.summary && <span className="mf-muted">{art.summary}</span>}
                  <span className="mf-hint">
                    {art.authorHandle ? `@${art.authorHandle}` : art.authorStageName || 'Creator'} · {art.readingTimeMinutes} min read
                  </span>
                </Link>
              ))
            )}
          </section>

          {/* Owner Member Manager (zero raw UUID inputs) */}
          {isOwner && (
            <section className="mf-card mf-stack-sm" data-testid="space-member-manager" aria-label="Manage space members">
              <h2 className="mf-h2" style={{ margin: 0 }}>
                <ShieldCheck size={16} style={{ verticalAlign: '-2px', marginRight: 6 }} aria-hidden="true" />
                Owner member manager
              </h2>
              <p className="mf-hint" style={{ margin: 0 }}>
                Invite or promote collaborators by @handle.
              </p>

              <form
                className="mf-stack-sm"
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!memberHandleInput.trim()) return;
                  void handleManageMember({
                    handle: memberHandleInput,
                    action: 'invite',
                    role: memberRoleInput,
                  });
                }}
              >
                <div className="mf-row" style={{ gap: '0.5rem' }}>
                  <div style={{ flex: 1, minWidth: 160 }}>
                    <label htmlFor="space-member-handle" className="mf-sr-only">
                      Member @handle
                    </label>
                    <input
                      id="space-member-handle"
                      className="mf-input"
                      data-testid="space-member-handle-input"
                      placeholder="@handle"
                      value={memberHandleInput}
                      onChange={(e) => setMemberHandleInput(e.target.value)}
                    />
                  </div>
                  <div>
                    <label htmlFor="space-member-role" className="mf-sr-only">
                      Member role
                    </label>
                    <select
                      id="space-member-role"
                      className="mf-select"
                      data-testid="space-member-role-select"
                      value={memberRoleInput}
                      onChange={(e) => setMemberRoleInput(e.target.value as 'MEMBER' | 'MODERATOR')}
                    >
                      <option value="MEMBER">Member</option>
                      <option value="MODERATOR">Moderator</option>
                    </select>
                  </div>
                  <button
                    type="submit"
                    className="mf-btn mf-btn-primary mf-btn-sm"
                    data-testid="space-member-invite-btn"
                    disabled={busy || !memberHandleInput.trim()}
                  >
                    <UserPlus size={14} aria-hidden="true" />
                    <span>Invite</span>
                  </button>
                </div>

                {lookupResults.length > 0 && (
                  <div className="mf-stack-sm" style={{ gap: '0.25rem' }}>
                    {lookupResults.slice(0, 5).map((acc) => (
                      <button
                        key={acc.accountId}
                        type="button"
                        className="mf-card-subtle mf-row-between"
                        style={{ padding: '0.4rem 0.65rem', cursor: 'pointer', textAlign: 'left' }}
                        onClick={() => {
                          if (acc.handle) setMemberHandleInput(`@${acc.handle}`);
                          setLookupResults([]);
                        }}
                      >
                        <span>
                          <strong>{acc.handle ? `@${acc.handle}` : 'Creator'}</strong>{' '}
                          {acc.stageName && <span className="mf-muted">· {acc.stageName}</span>}
                        </span>
                        <Badge tone="neutral">Pick</Badge>
                      </button>
                    ))}
                  </div>
                )}
              </form>
            </section>
          )}

          {/* Member Roster */}
          <section className="mf-card mf-stack-sm" aria-label="Space members">
            <h2 className="mf-h2" style={{ margin: 0 }}>
              <Users size={16} style={{ verticalAlign: '-2px', marginRight: 6 }} aria-hidden="true" />
              Members ({members.length})
            </h2>
            {members.length === 0 ? (
              <p className="mf-muted" style={{ margin: 0 }}>No members visible.</p>
            ) : (
              members.map((m) => (
                <div key={m.accountId} className="mf-card-subtle mf-row-between" style={{ padding: '0.6rem 0.75rem' }}>
                  <div>
                    <div className="mf-row" style={{ gap: '0.35rem' }}>
                      <strong style={{ fontSize: '0.88rem' }}>
                        {m.handle ? `@${m.handle}` : m.stageName || 'Member'}
                      </strong>
                      {m.isBot && (
                        <Badge tone="info">
                          <Bot size={12} aria-hidden="true" /> Bot
                        </Badge>
                      )}
                    </div>
                    <div className="mf-row" style={{ gap: '0.35rem', marginTop: '0.2rem' }}>
                      <Badge tone={m.role === 'OWNER' ? 'success' : m.role === 'MODERATOR' ? 'info' : 'neutral'}>
                        {m.role}
                      </Badge>
                      {m.status !== 'ACTIVE' && <Badge tone="warning">{m.status}</Badge>}
                    </div>
                  </div>
                  {isOwner && m.role !== 'OWNER' && m.handle && (
                    <div className="mf-row" style={{ gap: '0.3rem' }}>
                      <button
                        type="button"
                        className="mf-btn mf-btn-ghost mf-btn-sm"
                        disabled={busy}
                        onClick={() =>
                          void handleManageMember({
                            handle: m.handle!,
                            action: 'update',
                            role: m.role === 'MODERATOR' ? 'MEMBER' : 'MODERATOR',
                          })
                        }
                      >
                        {m.role === 'MODERATOR' ? 'Demote' : 'Make Mod'}
                      </button>
                      <button
                        type="button"
                        className="mf-btn mf-btn-danger mf-btn-sm"
                        data-testid={`space-revoke-${m.handle}`}
                        disabled={busy}
                        onClick={() =>
                          void handleManageMember({
                            handle: m.handle!,
                            action: 'revoke',
                            role: m.role === 'MODERATOR' ? 'MODERATOR' : 'MEMBER',
                          })
                        }
                      >
                        Revoke
                      </button>
                    </div>
                  )}
                </div>
              ))
            )}
          </section>
        </div>
      </div>
    </div>
    </ErrorBoundary>
  );
}
