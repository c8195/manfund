'use client';

import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  CheckCircle2,
  Clock,
  Edit3,
  ExternalLink,
  Headphones,
  Plus,
  Radio,
  RefreshCw,
  Rss,
  ShieldCheck,
} from 'lucide-react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useMemo, useState } from 'react';
import { Alert, Badge, EmptyState, ErrorBoundary, Field, Skeleton, ToggleSwitch } from '../../components/ui';
import { apiFetch, formatApiError } from '../../lib/api';
import { useAuth } from '../../lib/auth-context';
import { useI18n, type Locale } from '../../lib/i18n';
import type { RealtimeEventEnvelope } from '../../lib/realtime-client';

type IngestStatus = 'IDLE' | 'QUEUED' | 'RUNNING' | 'SUCCEEDED' | 'FAILED' | 'BLOCKED_SSRF';

interface PodcastShow {
  id: string;
  ownerId: string;
  slug: string;
  title: string;
  feedUrl: string;
  description: string;
  authorName: string;
  imageUrl: string | null;
  websiteUrl: string | null;
  language: string;
  monetizationEnabled: boolean;
  published: boolean;
  lastIngestedAt: string | null;
  lastIngestStatus: IngestStatus;
  lastIngestError: string | null;
  ingestRequestedAt: string | null;
  episodeCount?: number;
  createdAt: string;
  updatedAt: string;
}

interface PodcastEpisode {
  id: string;
  showId: string;
  guid: string;
  title: string;
  description: string;
  audioUrl: string;
  websiteUrl: string | null;
  mimeType: string;
  byteSize: number | null;
  durationSeconds: number | null;
  episodeNumber: number | null;
  publishedAt: string | null;
  createdAt: string;
}

function slugifyTitle(value: string): string {
  return value
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);
}

function formatDuration(seconds: number | null | undefined): string {
  if (seconds === null || seconds === undefined || !Number.isFinite(seconds) || seconds < 0) {
    return '—';
  }
  const total = Math.floor(seconds);
  const hrs = Math.floor(total / 3600);
  const mins = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  if (hrs > 0) return `${hrs}:${pad(mins)}:${pad(secs)}`;
  return `${pad(mins)}:${pad(secs)}`;
}

function ingestStatusTone(status: IngestStatus): 'neutral' | 'info' | 'warning' | 'success' | 'danger' {
  switch (status) {
    case 'SUCCEEDED':
      return 'success';
    case 'QUEUED':
    case 'RUNNING':
      return 'info';
    case 'BLOCKED_SSRF':
    case 'FAILED':
      return 'danger';
    default:
      return 'neutral';
  }
}

function safeHref(raw: string | null | undefined): string | null {
  if (!raw) return null;
  try {
    const u = new URL(raw);
    if ((u.protocol === 'https:' || u.protocol === 'http:') && !u.username && !u.password) {
      return u.toString();
    }
    return null;
  } catch {
    return null;
  }
}

const PODCASTS_COPY: Record<
  Locale,
  {
    eyebrow: string;
    heading: string;
    lead: string;
    nonMonetized: string;
    browseEvents: string;
    directory: string;
    allShows: string;
    myShows: string;
  }
> = {
  en: {
    eyebrow: 'Community Audio · SSRF-Guarded RSS Feeds & Zero-Paywall Audio',
    heading: 'Film craft podcasts',
    lead: 'Subscribe to independent cinema and production craft shows, ingest RSS 2.0 / Atom feeds safely, and listen in-browser with zero monetization or paywalls.',
    nonMonetized: 'Non-monetized (ADR-012)',
    browseEvents: 'Browse Events',
    directory: 'Podcast directory',
    allShows: 'All shows',
    myShows: 'My shows',
  },
  hi: {
    eyebrow: 'कम्युनिटी ऑडियो · SSRF-सुरक्षित RSS फ़ीड व निःशुल्क ऑडियो',
    heading: 'फ़िल्म शिल्प पॉडकास्ट',
    lead: 'स्वतंत्र सिनेमा व प्रोडक्शन पॉडकास्ट से जुड़ें, सुरक्षित RSS 2.0 / Atom फ़ीड प्राप्त करें और बिना किसी शुल्क के सुनें।',
    nonMonetized: 'गैर-व्यावसायिक (ADR-012)',
    browseEvents: 'कार्यक्रम देखें',
    directory: 'पॉडकास्ट निर्देशिका',
    allShows: 'सभी शो',
    myShows: 'मेरे शो',
  },
  te: {
    eyebrow: 'కమ్యూనిటీ ఆడియో · SSRF-రక్షిత RSS ఫీడ్‌లు & ఉచిత ఆడియో',
    heading: 'ఫిల్మ్ క్రాఫ్ట్ పాడ్‌కాస్ట్‌లు',
    lead: 'స్వతంత్ర సినిమా & ప్రొడక్షన్ క్రాఫ్ట్ షోలకు సబ్‌స్క్రైబ్ చేయండి, సురక్షితంగా RSS ఫీడ్‌లను పొందండి.',
    nonMonetized: 'నాన్-మానిటైజ్డ్ (ADR-012)',
    browseEvents: 'ఈవెంట్స్ చూడండి',
    directory: 'పాడ్‌కాస్ట్ డైరెక్టరీ',
    allShows: 'అన్ని షోలు',
    myShows: 'నా షోలు',
  },
  ta: {
    eyebrow: 'சமூக ஒலி · SSRF-பாதுகாக்கப்பட்ட RSS ஊட்டங்கள் & இலவச ஒலி',
    heading: 'திரைக்கலைப் பாட்காஸ்ட்கள்',
    lead: 'சுயாதீன சினிமா & தயாரிப்புக் கலை நிகழ்ச்சிகளில் இணைந்து, பாதுகாப்பாக RSS ஊட்டங்களைப் பெற்றுக் கேளுங்கள்.',
    nonMonetized: 'வணிகமற்றது (ADR-012)',
    browseEvents: 'நிகழ்வுகளைப் பார்',
    directory: 'பாட்காஸ்ட் அடைவு',
    allShows: 'அனைத்து நிகழ்ச்சிகள்',
    myShows: 'என் நிகழ்ச்சிகள்',
  },
};

function PodcastsContent() {
  const { account, addRealtimeListener } = useAuth();
  const { locale, t } = useI18n();
  const c = PODCASTS_COPY[locale];
  const queryClient = useQueryClient();
  const searchParams = useSearchParams();
  const urlSlug = searchParams.get('slug')?.trim().toLowerCase() ?? '';
  const accountKey = account?.accountId ?? 'anon';

  const [selectedSlugOrId, setSelectedSlugOrId] = useState<string>(urlSlug);
  const [filterTab, setFilterTab] = useState<'all' | 'mine'>('all');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ tone: 'info' | 'success' | 'warning' | 'danger'; text: string } | null>(null);

  // Create / Edit Show form state
  const [editingShowId, setEditingShowId] = useState<string | null>(null);
  const [title, setTitle] = useState('');
  const [slug, setSlug] = useState('');
  const [slugTouched, setSlugTouched] = useState(false);
  const [feedUrl, setFeedUrl] = useState('');
  const [description, setDescription] = useState('');
  const [authorName, setAuthorName] = useState('');
  const [published, setPublished] = useState(true);

  const showsQuery = useQuery<PodcastShow[]>({
    queryKey: ['podcasts-shows', accountKey],
    queryFn: async () => {
      const res = await apiFetch<{ shows?: PodcastShow[] }>('events/podcasts');
      if (!res.ok) {
        throw new Error(formatApiError(res.error, res.status));
      }
      return res.data.shows ?? [];
    },
  });

  const shows = useMemo(() => showsQuery.data ?? [], [showsQuery.data]);

  const visibleShows = useMemo(() => {
    if (filterTab === 'mine' && account?.accountId) {
      return shows.filter((s) => s.ownerId === account.accountId);
    }
    return shows;
  }, [shows, filterTab, account?.accountId]);

  useEffect(() => {
    if (urlSlug) {
      setSelectedSlugOrId(urlSlug);
      return;
    }
    if (!selectedSlugOrId && shows.length > 0) {
      setSelectedSlugOrId(shows[0].slug);
    }
  }, [urlSlug, selectedSlugOrId, shows]);

  useEffect(() => {
    return addRealtimeListener((env: RealtimeEventEnvelope) => {
      if (env.event === 'podcast.updated') {
        void queryClient.invalidateQueries({ queryKey: ['podcasts-shows'] });
        void queryClient.invalidateQueries({ queryKey: ['podcast-detail'] });
      }
    });
  }, [addRealtimeListener, queryClient]);

  const activeShowSummary = useMemo(() => {
    if (!selectedSlugOrId) return shows[0] ?? null;
    return shows.find((s) => s.slug === selectedSlugOrId || s.id === selectedSlugOrId) ?? null;
  }, [shows, selectedSlugOrId]);

  const detailQuery = useQuery<{ show: PodcastShow; episodes: PodcastEpisode[] } | null>({
    queryKey: ['podcast-detail', activeShowSummary?.id ?? selectedSlugOrId, accountKey],
    enabled: Boolean(activeShowSummary?.id || selectedSlugOrId),
    queryFn: async () => {
      const key = activeShowSummary?.id
        ? `showId=${encodeURIComponent(activeShowSummary.id)}`
        : `slug=${encodeURIComponent(selectedSlugOrId)}`;
      const res = await apiFetch<{ show?: PodcastShow; episodes?: PodcastEpisode[] }>(`events/podcasts/detail?${key}`);
      if (!res.ok || !res.data.show) {
        if (res.status === 404) return null;
        throw new Error(formatApiError(res.error, res.status));
      }
      return {
        show: res.data.show,
        episodes: res.data.episodes ?? [],
      };
    },
  });

  const activeShow = detailQuery.data?.show ?? activeShowSummary;
  const episodes = detailQuery.data?.episodes ?? [];
  const isOwner = Boolean(account?.accountId && activeShow && activeShow.ownerId === account.accountId);

  function resetForm() {
    setEditingShowId(null);
    setTitle('');
    setSlug('');
    setSlugTouched(false);
    setFeedUrl('');
    setDescription('');
    setAuthorName('');
    setPublished(true);
  }

  function startEditShow(show: PodcastShow) {
    setEditingShowId(show.id);
    setTitle(show.title);
    setSlug(show.slug);
    setSlugTouched(true);
    setFeedUrl(show.feedUrl);
    setDescription(show.description ?? '');
    setAuthorName(show.authorName ?? '');
    setPublished(Boolean(show.published));
    setNotice({ tone: 'info', text: `Editing "${show.title}".` });
  }

  async function handleSaveShow(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setNotice(null);
    const effectiveSlug = (slug.trim() || slugifyTitle(title)).toLowerCase();
    const res = await apiFetch<{ show: PodcastShow }>('events/podcasts/upsert', {
      method: 'POST',
      body: {
        ...(editingShowId ? { id: editingShowId } : {}),
        title: title.trim(),
        slug: effectiveSlug,
        feedUrl: feedUrl.trim(),
        description: description.trim(),
        authorName: authorName.trim(),
        published,
        monetizationEnabled: false,
      },
    });
    setBusy(false);
    if (!res.ok) {
      setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) });
      return;
    }
    const saved = res.data.show;
    setSelectedSlugOrId(saved.slug);
    resetForm();
    await queryClient.invalidateQueries({ queryKey: ['podcasts-shows'] });
    await queryClient.invalidateQueries({ queryKey: ['podcast-detail'] });
    setNotice({
      tone: 'success',
      text: editingShowId
        ? `Podcast "${saved.title}" updated (non-monetized per ADR-012).`
        : `Podcast "${saved.title}" created (non-monetized per ADR-012).`,
    });
  }

  async function triggerIngest(sync: boolean) {
    if (!activeShow) return;
    setBusy(true);
    setNotice(null);
    const res = await apiFetch<{
      ok?: boolean;
      status?: IngestStatus;
      queued?: boolean;
      insertedCount?: number;
      deduplicatedCount?: number;
      reason?: string;
    }>('events/podcasts/ingest', {
      method: 'POST',
      body: { showId: activeShow.id, sync },
    });
    setBusy(false);
    await queryClient.invalidateQueries({ queryKey: ['podcasts-shows'] });
    await queryClient.invalidateQueries({ queryKey: ['podcast-detail'] });
    if (!res.ok) {
      setNotice({
        tone: 'danger',
        text: res.data?.status === 'BLOCKED_SSRF'
          ? `RSS ingest blocked by SSRF guard (${res.data.reason ?? 'BLOCKED_SSRF'}).`
          : formatApiError(res.error, res.status),
      });
      return;
    }
    if (res.data.queued) {
      setNotice({ tone: 'info', text: 'RSS ingest queued for background worker processing.' });
    } else {
      setNotice({
        tone: 'success',
        text: `RSS ingest succeeded: ${res.data.insertedCount ?? 0} new episode(s), ${res.data.deduplicatedCount ?? 0} deduplicated.`,
      });
    }
  }

  return (
    <ErrorBoundary>
    <div className="mf-stack" data-testid="podcasts-page">
      <div className="mf-page-head">
        <div>
          <p className="mf-eyebrow">{c.eyebrow}</p>
          <h1 className="mf-h1">{c.heading}</h1>
          <p className="mf-lead">{c.lead}</p>
        </div>
        <div className="mf-row" style={{ gap: '0.5rem' }}>
          <span data-testid="podcast-adr012-badge">
            <Badge tone="info">
              <ShieldCheck size={12} />
              <span>{c.nonMonetized}</span>
            </Badge>
          </span>
          <Link href="/events" className="mf-btn mf-btn-secondary mf-btn-sm">
            <span>{c.browseEvents}</span>
          </Link>
        </div>
      </div>

      {notice && <Alert tone={notice.tone}>{notice.text}</Alert>}
      {showsQuery.error && <Alert tone="danger">{showsQuery.error.message}</Alert>}

      <div className="mf-grid-2">
        {/* Left column: Directory + Create/Edit Form */}
        <div className="mf-stack">
          <section className="mf-card mf-stack-sm" aria-labelledby="podcast-directory-heading" data-testid="podcast-directory">
            <div className="mf-row-between">
              <h2 id="podcast-directory-heading" className="mf-h2">
                <Headphones size={18} style={{ verticalAlign: '-3px', marginRight: 6 }} />
                {c.directory} ({visibleShows.length})
              </h2>
              {account && (
                <div className="mf-tabs-list" role="group" aria-label="Podcast directory filter" style={{ marginBottom: 0 }}>
                  <button
                    type="button"
                    className="mf-tab-trigger"
                    data-state={filterTab === 'all' ? 'active' : 'inactive'}
                    aria-pressed={filterTab === 'all'}
                    onClick={() => setFilterTab('all')}
                  >
                    {c.allShows}
                  </button>
                  <button
                    type="button"
                    className="mf-tab-trigger"
                    data-state={filterTab === 'mine' ? 'active' : 'inactive'}
                    aria-pressed={filterTab === 'mine'}
                    onClick={() => setFilterTab('mine')}
                  >
                    {c.myShows}
                  </button>
                </div>
              )}
            </div>

            {showsQuery.isLoading ? (
              <Skeleton count={3} label={t('loading')} />
            ) : visibleShows.length === 0 ? (
              <EmptyState
                title={t('emptyTitle')}
                body={filterTab === 'mine' ? 'You have not added any podcast shows yet.' : 'No published podcast shows yet.'}
              />
            ) : (
              <div className="mf-stack-sm">
                {visibleShows.map((show) => {
                  const selected = activeShow?.id === show.id;
                  const own = Boolean(account?.accountId && show.ownerId === account.accountId);
                  return (
                    <div
                      key={show.id}
                      className="mf-card-subtle mf-stack-sm"
                      data-testid={`podcast-show-card-${show.slug}`}
                      style={{
                        borderColor: selected ? 'var(--mf-primary)' : undefined,
                        background: selected ? 'var(--mf-primary-soft)' : undefined,
                      }}
                    >
                      <div className="mf-row-between" style={{ alignItems: 'flex-start' }}>
                        <div style={{ minWidth: 0, flex: 1 }}>
                          <div className="mf-row" style={{ gap: '0.4rem' }}>
                            <strong>{show.title}</strong>
                            {!show.published && <Badge tone="warning">Draft</Badge>}
                            <Badge tone={ingestStatusTone(show.lastIngestStatus)}>{show.lastIngestStatus}</Badge>
                          </div>
                          <div className="mf-muted" style={{ fontSize: '0.82rem' }}>
                            /{show.slug}
                            {show.authorName ? ` · ${show.authorName}` : ''}
                            {show.episodeCount !== undefined ? ` · ${show.episodeCount} episode${show.episodeCount === 1 ? '' : 's'}` : ''}
                          </div>
                        </div>
                        <div className="mf-row" style={{ gap: '0.35rem' }}>
                          <button
                            type="button"
                            className={`mf-btn mf-btn-sm ${selected ? 'mf-btn-primary' : 'mf-btn-secondary'}`}
                            data-testid={`podcast-select-${show.slug}`}
                            onClick={() => setSelectedSlugOrId(show.slug)}
                          >
                            {selected ? 'Selected' : 'Episodes'}
                          </button>
                          {own && (
                            <button
                              type="button"
                              className="mf-btn mf-btn-ghost mf-btn-sm"
                              aria-label={`Edit ${show.title}`}
                              onClick={() => startEditShow(show)}
                            >
                              <Edit3 size={13} />
                            </button>
                          )}
                        </div>
                      </div>
                      {show.description && (
                        <p className="mf-muted" style={{ margin: 0, fontSize: '0.84rem' }}>{show.description}</p>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          {account ? (
            <form
              className="mf-card mf-stack-sm"
              onSubmit={handleSaveShow}
              aria-labelledby="podcast-form-heading"
              data-testid="podcast-form"
            >
              <div className="mf-row-between">
                <h2 id="podcast-form-heading" className="mf-h2">
                  <Plus size={18} style={{ verticalAlign: '-3px', marginRight: 6 }} />
                  {editingShowId ? 'Edit podcast show' : 'Add podcast show'}
                </h2>
                {editingShowId && (
                  <button type="button" className="mf-btn mf-btn-ghost mf-btn-sm" onClick={resetForm}>
                    Cancel edit
                  </button>
                )}
              </div>
              <p className="mf-hint" style={{ margin: 0 }}>
                RSS feed URLs are checked against SSRF protections. Paid feeds and sponsor paywalls are disabled (ADR-012).
              </p>

              <div className="mf-grid-2">
                <Field htmlFor="podcast-title" label="Show title">
                  <input
                    id="podcast-title"
                    data-testid="podcast-title-input"
                    className="mf-input"
                    value={title}
                    onChange={(e) => {
                      const next = e.target.value;
                      setTitle(next);
                      if (!slugTouched && !editingShowId) {
                        setSlug(slugifyTitle(next));
                      }
                    }}
                    placeholder="Cinematography Uncut"
                    required
                    minLength={2}
                    maxLength={140}
                  />
                </Field>
                <Field htmlFor="podcast-slug" label="URL slug" hint="Lowercase letters, numbers, - or _">
                  <input
                    id="podcast-slug"
                    data-testid="podcast-slug-input"
                    className="mf-input mf-mono"
                    value={slug}
                    onChange={(e) => {
                      setSlugTouched(true);
                      setSlug(e.target.value.toLowerCase());
                    }}
                    placeholder="cinematography-uncut"
                    required
                    pattern="[a-z0-9][a-z0-9_\-]{1,64}"
                  />
                </Field>
              </div>

              <Field htmlFor="podcast-feed-url" label="RSS 2.0 / Atom feed URL">
                <input
                  id="podcast-feed-url"
                  data-testid="podcast-feed-url-input"
                  type="url"
                  className="mf-input"
                  value={feedUrl}
                  onChange={(e) => setFeedUrl(e.target.value)}
                  placeholder="https://feeds.example.com/show.xml"
                  required
                />
              </Field>

              <Field htmlFor="podcast-author" label="Author / Host name">
                <input
                  id="podcast-author"
                  data-testid="podcast-author-input"
                  className="mf-input"
                  value={authorName}
                  onChange={(e) => setAuthorName(e.target.value)}
                  placeholder="Priya Nair"
                  maxLength={140}
                />
              </Field>

              <Field htmlFor="podcast-description" label="Description">
                <textarea
                  id="podcast-description"
                  data-testid="podcast-description-input"
                  className="mf-textarea"
                  rows={3}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="Weekly conversations with directors of photography and sound designers."
                  maxLength={2000}
                />
              </Field>

              <ToggleSwitch
                id="podcast-published"
                checked={published}
                onCheckedChange={setPublished}
                label="Published in public directory"
                hint="Turn off to keep this show as an owner-only draft while testing RSS ingest."
              />

              <button
                type="submit"
                className="mf-btn mf-btn-primary"
                disabled={busy}
                data-testid="podcast-save-btn"
              >
                {editingShowId ? 'Save show changes' : 'Create podcast show'}
              </button>
            </form>
          ) : (
            <section className="mf-card mf-stack-sm">
              <h2 className="mf-h2">Host a community podcast</h2>
              <p className="mf-muted" style={{ margin: 0 }}>
                Sign in to register a non-monetized RSS show and trigger safe feed ingestion.
              </p>
              <div>
                <Link href="/login?next=/podcasts" className="mf-btn mf-btn-primary mf-btn-sm">
                  Sign in to add a show
                </Link>
              </div>
            </section>
          )}
        </div>

        {/* Right column: Selected Show Detail + RSS Ingest + Accessible Episode Audio Player */}
        <section className="mf-card mf-stack" aria-labelledby="podcast-detail-heading" data-testid="podcast-detail-panel">
          {!activeShow ? (
            <div className="mf-stack-sm">
              <h2 id="podcast-detail-heading" className="mf-h2">Select a podcast show</h2>
              <p className="mf-muted" style={{ margin: 0 }}>
                Choose a show from the directory to view its RSS ingest status and stream episodes.
              </p>
            </div>
          ) : (
            <>
              <div className="mf-card-head">
                <div style={{ minWidth: 0, flex: 1 }}>
                  <div className="mf-row" style={{ gap: '0.45rem', marginBottom: '0.3rem' }}>
                    <Badge tone="info"><Radio size={11} /> Free &amp; Non-monetized</Badge>
                    {!activeShow.published && <Badge tone="warning">Unpublished draft</Badge>}
                    <span data-testid="podcast-ingest-status">
                      <Badge tone={ingestStatusTone(activeShow.lastIngestStatus)}>
                        Ingest: {activeShow.lastIngestStatus}
                      </Badge>
                    </span>
                  </div>
                  <h2 id="podcast-detail-heading" className="mf-h2" style={{ marginBottom: '0.2rem' }}>
                    {activeShow.title}
                  </h2>
                  <p className="mf-muted" style={{ margin: 0 }}>
                    {activeShow.authorName ? `Hosted by ${activeShow.authorName} · ` : ''}
                    <span className="mf-mono">/{activeShow.slug}</span>
                    {activeShow.language ? ` · ${activeShow.language}` : ''}
                  </p>
                </div>
              </div>

              {activeShow.description && (
                <p style={{ margin: 0, color: 'var(--mf-ink-soft)' }}>{activeShow.description}</p>
              )}

              <div className="mf-card-subtle mf-stack-sm">
                <div className="mf-row-between">
                  <span className="mf-hint" style={{ overflowWrap: 'anywhere' }}>
                    <Rss size={13} style={{ verticalAlign: '-2px', marginRight: 5 }} />
                    Feed: <span className="mf-mono">{activeShow.feedUrl}</span>
                  </span>
                  {activeShow.lastIngestedAt && (
                    <span className="mf-hint">
                      <CheckCircle2 size={12} style={{ verticalAlign: '-2px', marginRight: 4 }} />
                      Last synced {new Date(activeShow.lastIngestedAt).toLocaleString()}
                    </span>
                  )}
                </div>

                {activeShow.lastIngestError && (
                  <Alert tone="danger">
                    Ingest error: <span className="mf-mono">{activeShow.lastIngestError}</span>
                  </Alert>
                )}

                {isOwner && (
                  <div className="mf-row" style={{ gap: '0.5rem' }}>
                    <button
                      type="button"
                      className="mf-btn mf-btn-primary mf-btn-sm"
                      disabled={busy}
                      data-testid="podcast-ingest-sync-btn"
                      onClick={() => void triggerIngest(true)}
                    >
                      <RefreshCw size={13} />
                      <span>Ingest RSS now</span>
                    </button>
                    <button
                      type="button"
                      className="mf-btn mf-btn-secondary mf-btn-sm"
                      disabled={busy}
                      data-testid="podcast-ingest-queue-btn"
                      onClick={() => void triggerIngest(false)}
                    >
                      Queue background ingest
                    </button>
                    <button
                      type="button"
                      className="mf-btn mf-btn-ghost mf-btn-sm"
                      onClick={() => startEditShow(activeShow)}
                    >
                      <Edit3 size={13} />
                      <span>Edit show</span>
                    </button>
                  </div>
                )}
              </div>

              <div className="mf-stack-sm" data-testid="podcast-episodes-list">
                <h3 className="mf-h3">Episodes ({episodes.length})</h3>
                {detailQuery.isLoading ? (
                  <p className="mf-muted" style={{ margin: 0 }}>Loading episodes…</p>
                ) : episodes.length === 0 ? (
                  <p className="mf-muted" style={{ margin: 0 }}>
                    No episodes ingested yet.
                    {isOwner ? ' Use "Ingest RSS now" above to fetch episodes from your feed.' : ''}
                  </p>
                ) : (
                  episodes.map((ep) => {
                    const epLink = safeHref(ep.websiteUrl);
                    return (
                      <article key={ep.id} className="mf-card-subtle mf-stack-sm" data-testid={`podcast-episode-${ep.id}`}>
                        <div className="mf-row-between" style={{ alignItems: 'flex-start' }}>
                          <div style={{ minWidth: 0, flex: 1 }}>
                            <div className="mf-row" style={{ gap: '0.4rem' }}>
                              {ep.episodeNumber !== null && (
                                <Badge tone="neutral">Ep. {ep.episodeNumber}</Badge>
                              )}
                              <strong>{ep.title}</strong>
                            </div>
                            <div className="mf-hint" style={{ marginTop: '0.2rem' }}>
                              {ep.publishedAt ? new Date(ep.publishedAt).toLocaleDateString() : 'Undated'}
                              {' · '}
                              <Clock size={11} style={{ verticalAlign: '-1px', marginRight: 3 }} />
                              {formatDuration(ep.durationSeconds)}
                              {ep.mimeType ? ` · ${ep.mimeType}` : ''}
                            </div>
                          </div>
                          {epLink && (
                            <a
                              href={epLink}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="mf-btn mf-btn-ghost mf-btn-sm"
                              aria-label={`Open episode notes for ${ep.title}`}
                            >
                              <ExternalLink size={13} />
                            </a>
                          )}
                        </div>

                        {ep.description && (
                          <p className="mf-muted" style={{ margin: 0, fontSize: '0.85rem' }}>
                            {ep.description}
                          </p>
                        )}

                        <audio
                          controls
                          preload="metadata"
                          src={ep.audioUrl}
                          aria-label={`Play episode ${ep.title}`}
                          data-testid={`podcast-audio-${ep.id}`}
                          style={{ width: '100%', maxWidth: '100%' }}
                        >
                          Your browser does not support embedded audio playback.
                        </audio>
                      </article>
                    );
                  })
                )}
              </div>
            </>
          )}
        </section>
      </div>
    </div>
    </ErrorBoundary>
  );
}

export default function PodcastsPage() {
  return (
    <Suspense fallback={<div className="mf-card"><Skeleton count={3} label="Loading podcasts…" /></div>}>
      <PodcastsContent />
    </Suspense>
  );
}
