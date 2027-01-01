'use client';

import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  ExternalLink,
  FolderPlus,
  Image as ImageIcon,
  Link2,
  Lock,
  Plus,
  Radio,
  Search,
  Trash2,
} from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useMemo, useState } from 'react';
import { Alert, Badge, EmptyState, ErrorBoundary, Field, Skeleton } from '../../../components/ui';
import { apiFetch, formatApiError } from '../../../lib/api';
import { useAuth } from '../../../lib/auth-context';
import { useI18n, type Locale } from '../../../lib/i18n';
import type { RealtimeEventEnvelope } from '../../../lib/realtime-client';

interface CollectionSummary {
  id: string;
  ownerId: string;
  ownerHandle: string | null;
  ownerStageName: string | null;
  slug: string | null;
  title: string;
  description: string;
  visibility: 'public' | 'unlisted' | 'private';
  itemKind: string;
  itemIds: string[];
  itemCount: number;
  viewerIsOwner: boolean;
  createdAt: string;
  updatedAt: string;
}

interface HydratedCollectionItem {
  type: 'post' | 'article' | 'opportunity' | 'profile';
  id: string;
  note: string;
  item: Record<string, unknown>;
}

interface CollectionDetailResponse {
  collection: CollectionSummary;
  items: HydratedCollectionItem[];
}

interface SearchCandidate {
  type: 'post' | 'article' | 'opportunity' | 'profile';
  id: string;
  label: string;
  subtitle: string;
  handle?: string | null;
  slug?: string | null;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const COL_COPY: Record<
  Locale,
  {
    allCollections: string;
    deleteCol: string;
    manageHeading: string;
    findItems: string;
    addBtn: string;
    itemsHeading: string;
    emptyItems: string;
  }
> = {
  en: {
    allCollections: 'All collections',
    deleteCol: 'Delete collection',
    manageHeading: 'Add items to collection',
    findItems: 'Find items',
    addBtn: 'Add',
    itemsHeading: 'Items',
    emptyItems: 'No visible items in this collection yet.',
  },
  hi: {
    allCollections: 'सभी संग्रह',
    deleteCol: 'संग्रह हटाएँ',
    manageHeading: 'संग्रह में आइटम जोड़ें',
    findItems: 'आइटम खोजें',
    addBtn: 'जोड़ें',
    itemsHeading: 'आइटम',
    emptyItems: 'इस संग्रह में अभी कोई दृश्य आइटम नहीं है।',
  },
  te: {
    allCollections: 'అన్ని సేకరణలు',
    deleteCol: 'సేకరణను తొలగించు',
    manageHeading: 'సేకరణకు అంశాలను జోడించండి',
    findItems: 'అంశాలను కనుగొనండి',
    addBtn: 'జోడించు',
    itemsHeading: 'అంశాలు',
    emptyItems: 'ఈ సేకరణలో ఇంకా కనిపించే అంశాలు లేవు.',
  },
  ta: {
    allCollections: 'அனைத்து சேகரிப்புகள்',
    deleteCol: 'சேகரிப்பை நீக்கு',
    manageHeading: 'சேகரிப்பில் உருப்படிகளைச் சேர்',
    findItems: 'உருப்படிகளைக் கண்டறி',
    addBtn: 'சேர்',
    itemsHeading: 'உருப்படிகள்',
    emptyItems: 'இந்தச் சேகரிப்பில் இன்னும் உருப்படிகள் இல்லை.',
  },
};

export function CollectionDetailClient({ idOrSlug }: { idOrSlug: string }) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const { account, stage, realtimeStatus, addRealtimeListener } = useAuth();
  const { locale, t } = useI18n();
  const c = COL_COPY[locale];
  const isReady = Boolean(account && stage === 'READY');

  const [busy, setBusy] = useState(false);
  const [showOgPreview, setShowOgPreview] = useState(false);
  const [shortLinkPath, setShortLinkPath] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ tone: 'info' | 'success' | 'warning' | 'danger'; text: string } | null>(null);

  // Owner item search picker (zero raw-UUID forms)
  const [pickerType, setPickerType] = useState<'post' | 'article' | 'profile' | 'opportunity'>('post');
  const [pickerQuery, setPickerQuery] = useState('');
  const [itemNote, setItemNote] = useState('');
  const [candidates, setCandidates] = useState<SearchCandidate[]>([]);
  const [searchingCandidates, setSearchingCandidates] = useState(false);

  const detailKey = useMemo(
    () => ['collection', idOrSlug, account?.accountId ?? 'anon'] as const,
    [idOrSlug, account?.accountId],
  );

  const detailQuery = useQuery<CollectionDetailResponse>({
    queryKey: detailKey,
    enabled: Boolean(idOrSlug),
    queryFn: async () => {
      const qs = new URLSearchParams();
      if (UUID_RE.test(idOrSlug)) {
        qs.set('id', idOrSlug);
      } else {
        qs.set('slug', idOrSlug);
      }
      const res = await apiFetch<CollectionDetailResponse>(`discovery/collections/detail?${qs.toString()}`);
      if (!res.ok || !res.data?.collection) {
        throw new Error(formatApiError(res.error, res.status));
      }
      return res.data;
    },
  });

  useEffect(() => {
    return addRealtimeListener((env: RealtimeEventEnvelope) => {
      if (
        env.event === 'collection.updated' ||
        env.event === 'collection.created' ||
        env.event === 'collection.deleted'
      ) {
        void queryClient.invalidateQueries({ queryKey: ['collection', idOrSlug] });
      }
    });
  }, [addRealtimeListener, queryClient, idOrSlug]);

  const collection = detailQuery.data?.collection ?? null;
  const items = detailQuery.data?.items ?? [];
  const isOwner = Boolean(
    collection && (collection.viewerIsOwner || (account?.accountId && account.accountId === collection.ownerId)),
  );

  async function searchCandidateItems(e?: React.FormEvent) {
    if (e) e.preventDefault();
    setSearchingCandidates(true);
    setNotice(null);
    const q = pickerQuery.trim();

    if (pickerType === 'profile') {
      const res = await apiFetch<{
        accounts?: Array<{ accountId: string; handle: string; stageName: string | null }>;
      }>(`superset/accounts/lookup?q=${encodeURIComponent(q.replace(/^@/, ''))}`);
      setSearchingCandidates(false);
      if (!res.ok) {
        setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) });
        return;
      }
      setCandidates(
        (res.data.accounts ?? []).map((a) => ({
          type: 'profile',
          id: a.accountId,
          label: a.stageName || `@${a.handle}`,
          subtitle: `@${a.handle}`,
          handle: a.handle,
        })),
      );
      return;
    }

    const searchType =
      pickerType === 'post'
        ? 'posts'
        : pickerType === 'article'
          ? 'articles'
          : 'opportunities';
    const res = await apiFetch<{
      posts?: Array<Record<string, unknown>>;
      articles?: Array<Record<string, unknown>>;
      opportunities?: Array<Record<string, unknown>>;
    }>(`discovery/search?type=${searchType}&q=${encodeURIComponent(q)}&limit=12`);
    setSearchingCandidates(false);
    if (!res.ok) {
      setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) });
      return;
    }

    if (pickerType === 'post') {
      setCandidates(
        (res.data.posts ?? []).map((p) => ({
          type: 'post',
          id: String(p.id ?? ''),
          label: String(p.title || String(p.body || '').slice(0, 72) || 'Post'),
          subtitle: p.authorHandle ? `@${String(p.authorHandle)}` : 'Post',
        })),
      );
    } else if (pickerType === 'article') {
      setCandidates(
        (res.data.articles ?? []).map((a) => ({
          type: 'article',
          id: String(a.id ?? ''),
          label: String(a.title ?? 'Article'),
          subtitle: a.authorHandle ? `@${String(a.authorHandle)} · ${String(a.slug ?? '')}` : String(a.slug ?? ''),
          slug: typeof a.slug === 'string' ? a.slug : null,
          handle: typeof a.authorHandle === 'string' ? a.authorHandle : null,
        })),
      );
    } else {
      setCandidates(
        (res.data.opportunities ?? []).map((o) => ({
          type: 'opportunity',
          id: String(o.id ?? ''),
          label: String(o.title ?? 'Role call'),
          subtitle: String(o.projectTitle ?? o.craftLabel ?? 'Opportunity'),
        })),
      );
    }
  }

  async function handleAddItem(candidate: SearchCandidate) {
    if (!collection) return;
    setBusy(true);
    setNotice(null);
    const res = await apiFetch('discovery/collections/items', {
      method: 'POST',
      body: {
        collectionId: collection.id,
        op: 'add',
        item: {
          type: candidate.type,
          id: candidate.id,
          note: itemNote.trim(),
        },
      },
    });
    setBusy(false);
    if (!res.ok) {
      setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) });
      return;
    }
    setItemNote('');
    setNotice({ tone: 'success', text: `Added "${candidate.label}" to collection.` });
    await queryClient.invalidateQueries({ queryKey: ['collection', idOrSlug] });
    await queryClient.invalidateQueries({ queryKey: ['collections'] });
  }

  async function handleRemoveItem(itemId: string) {
    if (!collection) return;
    setBusy(true);
    setNotice(null);
    const res = await apiFetch('discovery/collections/items', {
      method: 'POST',
      body: {
        collectionId: collection.id,
        op: 'remove',
        itemId,
      },
    });
    setBusy(false);
    if (!res.ok) {
      setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) });
      return;
    }
    setNotice({ tone: 'success', text: 'Item removed from collection.' });
    await queryClient.invalidateQueries({ queryKey: ['collection', idOrSlug] });
    await queryClient.invalidateQueries({ queryKey: ['collections'] });
  }

  async function handleMoveItem(index: number, delta: -1 | 1) {
    if (!collection) return;
    const nextIndex = index + delta;
    if (nextIndex < 0 || nextIndex >= items.length) return;
    const orderedIds = items.map((it) => it.id);
    const [moved] = orderedIds.splice(index, 1);
    orderedIds.splice(nextIndex, 0, moved);

    setBusy(true);
    setNotice(null);
    const res = await apiFetch('discovery/collections/items', {
      method: 'POST',
      body: {
        collectionId: collection.id,
        op: 'reorder',
        orderedItemIds: orderedIds,
      },
    });
    setBusy(false);
    if (!res.ok) {
      setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) });
      return;
    }
    await queryClient.invalidateQueries({ queryKey: ['collection', idOrSlug] });
  }

  async function handleCreateShareLink() {
    if (!collection) return;
    setBusy(true);
    setNotice(null);
    const origin = typeof window !== 'undefined' ? window.location.origin : 'http://127.0.0.1:3000';
    const res = await apiFetch<{ link?: { path?: string } }>('discovery/links/create', {
      method: 'POST',
      body: {
        targetUrl: `${origin}/collections/${encodeURIComponent(collection.id)}`,
        targetType: 'collection',
        targetRefId: collection.id,
      },
    });
    setBusy(false);
    if (!res.ok || !res.data.link?.path) {
      setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) });
      return;
    }
    setShortLinkPath(res.data.link.path);
    setNotice({ tone: 'success', text: `SafeLink share URL ready: ${res.data.link.path}` });
  }

  async function handleDeleteCollection() {
    if (!collection) return;
    setBusy(true);
    setNotice(null);
    const res = await apiFetch('discovery/collections/delete', {
      method: 'POST',
      body: { collectionId: collection.id },
    });
    setBusy(false);
    if (!res.ok) {
      setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) });
      return;
    }
    await queryClient.invalidateQueries({ queryKey: ['collections'] });
    router.push('/discover?tab=collections');
  }

  return (
    <ErrorBoundary>
    <div className="mf-stack" style={{ maxWidth: 960, margin: '0 auto' }}>
      <div className="mf-row-between">
        <Link href="/discover?tab=collections" className="mf-btn mf-btn-secondary mf-btn-sm">
          <ArrowLeft size={14} />
          <span>{c.allCollections}</span>
        </Link>
        <div className="mf-row" style={{ gap: '0.45rem' }}>
          {account && (
            <Badge tone={realtimeStatus === 'connected' ? 'success' : 'neutral'}>
              <Radio size={12} /> {locale === 'en' ? `Realtime: ${realtimeStatus}` : `${t('liveSyncLabel')}: ${realtimeStatus}`}
            </Badge>
          )}
          {isOwner && collection && (
            <button
              type="button"
              className="mf-btn mf-btn-danger mf-btn-sm"
              disabled={busy}
              onClick={() => void handleDeleteCollection()}
            >
              <Trash2 size={14} />
              <span>{c.deleteCol}</span>
            </button>
          )}
        </div>
      </div>

      {notice && <Alert tone={notice.tone}>{notice.text}</Alert>}

      {detailQuery.isLoading ? (
        <div className="mf-card">
          <Skeleton count={4} label={t('loading')} />
        </div>
      ) : detailQuery.error || !collection ? (
        <div className="mf-card mf-stack-sm">
          <Alert tone="danger">
            {detailQuery.error?.message ?? 'That curated collection could not be found or is private.'}
          </Alert>
          <div>
            <Link href="/discover?tab=collections" className="mf-btn mf-btn-secondary mf-btn-sm">
              Return to Discover
            </Link>
          </div>
        </div>
      ) : (
        <>
          <section className="mf-card mf-stack">
            <div className="mf-row-between" style={{ alignItems: 'flex-start' }}>
              <div className="mf-stack-sm" style={{ flex: '1 1 320px', minWidth: 0 }}>
                <div className="mf-row" style={{ gap: '0.45rem' }}>
                  <Badge
                    tone={
                      collection.visibility === 'public'
                        ? 'success'
                        : collection.visibility === 'unlisted'
                          ? 'info'
                          : 'warning'
                    }
                  >
                    {collection.visibility === 'private' && <Lock size={11} />}
                    <span>{collection.visibility}</span>
                  </Badge>
                  <Badge tone="neutral">{collection.itemKind}</Badge>
                  <Badge tone="neutral">{items.length} items</Badge>
                </div>
                <h1 className="mf-h1" style={{ marginBottom: 0 }}>{collection.title}</h1>
                {collection.description && <p className="mf-lead">{collection.description}</p>}
                <div className="mf-hint">
                  Curated by{' '}
                  {collection.ownerHandle ? (
                    <Link href={`/u/${encodeURIComponent(collection.ownerHandle)}`} style={{ fontWeight: 600 }}>
                      @{collection.ownerHandle}
                    </Link>
                  ) : (
                    <span>{collection.ownerStageName || 'Creator'}</span>
                  )}
                </div>
              </div>

              {collection.visibility !== 'private' && (
                <div className="mf-row" style={{ gap: '0.5rem' }}>
                  <button
                    type="button"
                    className="mf-btn mf-btn-secondary mf-btn-sm"
                    aria-expanded={showOgPreview}
                    onClick={() => setShowOgPreview((prev) => !prev)}
                  >
                    <ImageIcon size={14} />
                    <span>{showOgPreview ? 'Hide OG card' : 'Preview OG card'}</span>
                  </button>
                  {isReady && (
                    <button
                      type="button"
                      className="mf-btn mf-btn-secondary mf-btn-sm"
                      disabled={busy}
                      onClick={() => void handleCreateShareLink()}
                    >
                      <Link2 size={14} />
                      <span>Share short link</span>
                    </button>
                  )}
                </div>
              )}
            </div>

            {shortLinkPath && (
              <div className="mf-card-subtle mf-row-between">
                <div>
                  <div className="mf-hint">SafeLink short URL</div>
                  <div className="mf-mono" style={{ fontWeight: 600 }}>{shortLinkPath}</div>
                </div>
                <Link href={shortLinkPath} className="mf-btn mf-btn-secondary mf-btn-sm">
                  <span>Open interstitial</span>
                  <ExternalLink size={13} />
                </Link>
              </div>
            )}

            {showOgPreview && collection.visibility !== 'private' && (
              <div className="mf-card-subtle mf-stack-sm">
                <h2 className="mf-h3" style={{ margin: 0 }}>Dynamic OpenGraph PNG Card Preview</h2>
                <img
                  src={`/api/proxy/discovery/og-card?kind=collection&id=${encodeURIComponent(collection.id)}`}
                  alt={`OpenGraph preview card for ${collection.title}`}
                  loading="lazy"
                  decoding="async"
                  width={1200}
                  height={630}
                  style={{
                    width: '100%',
                    maxWidth: 640,
                    height: 'auto',
                    aspectRatio: '1200 / 630',
                    borderRadius: 'var(--mf-radius-sm)',
                    border: '1px solid var(--mf-border)',
                  }}
                />
              </div>
            )}
          </section>

          {/* Owner Item Picker (zero raw-UUID forms) */}
          {isOwner && (
            <section className="mf-card mf-stack" aria-label="Manage collection items">
              <div className="mf-row-between">
                <h2 className="mf-h2" style={{ margin: 0 }}>
                  <FolderPlus size={17} style={{ verticalAlign: '-3px', marginRight: 6 }} />
                  Add items to collection
                </h2>
                <span className="mf-hint">Search posts, articles, creator handles, or opportunities by title</span>
              </div>

              <form className="mf-stack-sm" onSubmit={(e) => void searchCandidateItems(e)}>
                <div className="mf-grid-2">
                  <Field htmlFor="collection-picker-type" label="Item type">
                    <select
                      id="collection-picker-type"
                      className="mf-select"
                      value={pickerType}
                      onChange={(e) => {
                        setPickerType(e.target.value as 'post' | 'article' | 'profile' | 'opportunity');
                        setCandidates([]);
                      }}
                    >
                      <option value="post">Community post</option>
                      <option value="article">Article</option>
                      <option value="profile">Creator profile (@handle)</option>
                      <option value="opportunity">Role call / opportunity</option>
                    </select>
                  </Field>

                  <Field htmlFor="collection-picker-query" label="Search by title, keyword, or @handle">
                    <input
                      id="collection-picker-query"
                      className="mf-input"
                      placeholder={pickerType === 'profile' ? 'Search @handle or stage name…' : 'Search by title or keyword…'}
                      value={pickerQuery}
                      onChange={(e) => setPickerQuery(e.target.value)}
                    />
                  </Field>
                </div>

                <Field htmlFor="collection-item-note" label="Curator note (optional)">
                  <input
                    id="collection-item-note"
                    className="mf-input"
                    maxLength={240}
                    placeholder="Why this belongs in the collection…"
                    value={itemNote}
                    onChange={(e) => setItemNote(e.target.value)}
                  />
                </Field>

                <div>
                  <button type="submit" className="mf-btn mf-btn-secondary mf-btn-sm" disabled={searchingCandidates}>
                    <Search size={14} />
                    <span>{searchingCandidates ? t('loading') : c.findItems}</span>
                  </button>
                </div>
              </form>

              {candidates.length > 0 && (
                <div className="mf-stack-sm">
                  {candidates.map((cand) => (
                    <div key={`${cand.type}:${cand.id}`} className="mf-card-subtle mf-row-between">
                      <div style={{ minWidth: 0, flex: '1 1 220px' }}>
                        <div className="mf-row" style={{ gap: '0.4rem' }}>
                          <Badge tone="neutral">{cand.type}</Badge>
                          <strong style={{ fontSize: '0.92rem' }}>{cand.label}</strong>
                        </div>
                        {cand.subtitle && <div className="mf-hint">{cand.subtitle}</div>}
                      </div>
                      <button
                        type="button"
                        className="mf-btn mf-btn-primary mf-btn-sm"
                        disabled={busy}
                        onClick={() => void handleAddItem(cand)}
                      >
                        <Plus size={14} />
                        <span>{c.addBtn}</span>
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </section>
          )}

          {/* Hydrated Items */}
          <section className="mf-card mf-stack" aria-label="Collection items">
            <h2 className="mf-h2" style={{ margin: 0 }}>{c.itemsHeading} ({items.length})</h2>
            {items.length === 0 ? (
              <EmptyState title={t('emptyTitle')} body={c.emptyItems} />
            ) : (
              <div className="mf-stack-sm">
                {items.map((entry, idx) => {
                  const data = entry.item || {};
                  const title =
                    String(
                      data.title ||
                        data.stageName ||
                        (data.handle ? `@${String(data.handle)}` : '') ||
                        String(data.body || '').slice(0, 90) ||
                        'Collection item',
                    );
                  const authorHandle =
                    typeof data.authorHandle === 'string'
                      ? data.authorHandle
                      : typeof data.handle === 'string'
                        ? data.handle
                        : null;
                  const href =
                    entry.type === 'post'
                      ? `/post/${encodeURIComponent(entry.id)}`
                      : entry.type === 'article' && typeof data.slug === 'string'
                        ? `/articles/${encodeURIComponent(data.slug)}${authorHandle ? `?author=${encodeURIComponent(authorHandle)}` : ''}`
                        : entry.type === 'profile' && authorHandle
                          ? `/u/${encodeURIComponent(authorHandle)}`
                          : '/opportunities';

                  return (
                    <div key={`${entry.type}:${entry.id}`} className="mf-card-subtle mf-stack-sm">
                      <div className="mf-row-between" style={{ alignItems: 'flex-start' }}>
                        <div className="mf-stack-sm" style={{ flex: '1 1 260px', minWidth: 0, gap: '0.25rem' }}>
                          <div className="mf-row" style={{ gap: '0.4rem' }}>
                            <Badge tone="info">{entry.type}</Badge>
                            <Link href={href} style={{ fontWeight: 700, fontSize: '0.96rem' }}>
                              {title}
                            </Link>
                          </div>
                          {typeof data.body === 'string' && data.body && (
                            <p className="mf-muted" style={{ margin: 0 }}>{data.body}</p>
                          )}
                          {typeof data.summary === 'string' && data.summary && (
                            <p className="mf-muted" style={{ margin: 0 }}>{data.summary}</p>
                          )}
                          {typeof data.bio === 'string' && data.bio && (
                            <p className="mf-muted" style={{ margin: 0 }}>{data.bio}</p>
                          )}
                          {entry.note && (
                            <div className="mf-hint">Curator note: {entry.note}</div>
                          )}
                        </div>

                        {isOwner && (
                          <div className="mf-row" style={{ gap: '0.3rem' }}>
                            <button
                              type="button"
                              className="mf-btn mf-btn-ghost mf-btn-sm"
                              aria-label={`Move ${title} up`}
                              disabled={busy || idx === 0}
                              onClick={() => void handleMoveItem(idx, -1)}
                            >
                              <ArrowUp size={13} />
                            </button>
                            <button
                              type="button"
                              className="mf-btn mf-btn-ghost mf-btn-sm"
                              aria-label={`Move ${title} down`}
                              disabled={busy || idx === items.length - 1}
                              onClick={() => void handleMoveItem(idx, 1)}
                            >
                              <ArrowDown size={13} />
                            </button>
                            <button
                              type="button"
                              className="mf-btn mf-btn-danger mf-btn-sm"
                              disabled={busy}
                              onClick={() => void handleRemoveItem(entry.id)}
                            >
                              <Trash2 size={13} />
                              <span>Remove</span>
                            </button>
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        </>
      )}
    </div>
    </ErrorBoundary>
  );
}
