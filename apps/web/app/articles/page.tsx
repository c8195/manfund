'use client';

import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  BookOpen,
  Clock,
  FileText,
  Hash,
  PenSquare,
  Radio,
  Rss,
  Search,
  User,
  Users,
  X,
} from 'lucide-react';
import Link from 'next/link';
import { useEffect, useMemo, useState } from 'react';
import {
  AiDisclosureBadge,
  normalizeArticle,
  normalizeSeries,
  type ArticleRecord,
  type ArticleSeriesSummary,
} from '../../components/article-editor';
import { Alert, Badge, EmptyState, ErrorBoundary, Field, Skeleton } from '../../components/ui';
import { apiFetch, formatApiError } from '../../lib/api';
import { useAuth } from '../../lib/auth-context';
import { useI18n, type Locale } from '../../lib/i18n';
import type { RealtimeEventEnvelope } from '../../lib/realtime-client';

interface ListResponse {
  articles: ArticleRecord[];
  nextCursor: string | null;
}

const ARTICLES_COPY: Record<
  Locale,
  {
    eyebrow: string;
    heading: string;
    lead: string;
    writeArticle: string;
    publishedTab: string;
    mineTab: string;
    searchBtn: string;
    emptyBody: string;
    writeFirst: string;
    loadMore: string;
    filterAuthor: string;
    seriesDir: string;
    syndication: string;
  }
> = {
  en: {
    eyebrow: 'Long-Form Publishing · AST-Safe Markdown & Feeds',
    heading: 'Articles & craft essays',
    lead: 'Technical breakdowns, production retrospectives, ordered series, co-authored essays, and community context notes.',
    writeArticle: 'Write article',
    publishedTab: 'Published',
    mineTab: 'My drafts & articles',
    searchBtn: 'Search',
    emptyBody: 'No published articles match your current filters.',
    writeFirst: 'Write the first article',
    loadMore: 'Load more articles',
    filterAuthor: 'Filter by author',
    seriesDir: 'Series directory',
    syndication: 'Syndication feeds',
  },
  hi: {
    eyebrow: 'दीर्घ प्रकाशन · AST-सुरक्षित मार्कडाउन व फ़ीड्स',
    heading: 'लेख व शिल्प निबंध',
    lead: 'तकनीकी विश्लेषण, प्रोडक्शन समीक्षा, क्रमित श्रृंखलाएँ, सह-लिखित निबंध और संदर्भ नोट्स।',
    writeArticle: 'लेख लिखें',
    publishedTab: 'प्रकाशित',
    mineTab: 'मेरे ड्राफ़्ट व लेख',
    searchBtn: 'खोजें',
    emptyBody: 'आपके वर्तमान फ़िल्टर से कोई प्रकाशित लेख मेल नहीं खाता।',
    writeFirst: 'पहला लेख लिखें',
    loadMore: 'और लेख लोड करें',
    filterAuthor: 'लेखक के अनुसार फ़िल्टर करें',
    seriesDir: 'श्रृंखला निर्देशिका',
    syndication: 'सिंडिकेशन फ़ीड्स',
  },
  te: {
    eyebrow: 'దీర్ఘ ప్రచురణ · AST-సురక్షిత మార్క్‌డౌన్ & ఫీడ్‌లు',
    heading: 'వ్యాసాలు & క్రాఫ్ట్ రచనలు',
    lead: 'సాంకేతిక విశ్లేషణలు, ప్రొడక్షన్ అనుభవాలు, సిరీస్‌లు, సహ-రచనలు మరియు కాంటెక్స్ట్ నోట్స్.',
    writeArticle: 'వ్యాసం రాయండి',
    publishedTab: 'ప్రచురించబడినవి',
    mineTab: 'నా డ్రాఫ్ట్‌లు & వ్యాసాలు',
    searchBtn: 'వెతకండి',
    emptyBody: 'ప్రస్తుత ఫిల్టర్‌లకు సరిపోయే ప్రచురించిన వ్యాసాలు లేవు.',
    writeFirst: 'మొదటి వ్యాసం రాయండి',
    loadMore: 'మరిన్ని వ్యాసాలు లోడ్ చేయండి',
    filterAuthor: 'రచయిత ద్వారా ఫిల్టర్ చేయండి',
    seriesDir: 'సిరీస్ డైరెక్టరీ',
    syndication: 'సిండికేషన్ ఫీడ్‌లు',
  },
  ta: {
    eyebrow: 'நீண்ட வடிவ வெளியீடு · AST-பாதுகாப்பான மார்க்டவுன் & ஊட்டங்கள்',
    heading: 'கட்டுரைகள் & கலைக் கட்டுரைகள்',
    lead: 'தொழில்நுட்பப் பகுப்பாய்வுகள், தயாரிப்பு அனுபவங்கள், தொடர்கள் மற்றும் சூழல் குறிப்புகள்.',
    writeArticle: 'கட்டுரை எழுது',
    publishedTab: 'வெளியிடப்பட்டவை',
    mineTab: 'என் வரைவுகள் & கட்டுரைகள்',
    searchBtn: 'தேடு',
    emptyBody: 'உங்கள் தற்போதைய வடிகட்டிகளுக்குப் பொருந்தும் கட்டுரைகள் இல்லை.',
    writeFirst: 'முதல் கட்டுரையை எழுதுங்கள்',
    loadMore: 'மேலும் கட்டுரைகளை ஏற்று',
    filterAuthor: 'ஆசிரியர் வாரியாக வடிகட்டு',
    seriesDir: 'தொடர் அடைவு',
    syndication: 'ஊட்டங்கள்',
  },
};

export default function ArticlesPage() {
  const { account, stage, realtimeStatus, addRealtimeListener } = useAuth();
  const { locale, t } = useI18n();
  const c = ARTICLES_COPY[locale];
  const queryClient = useQueryClient();
  const isSignedInReady = Boolean(account && stage === 'READY');

  const [tab, setTab] = useState<'published' | 'mine'>('published');
  const [searchInput, setSearchInput] = useState('');
  const [activeQuery, setActiveQuery] = useState('');
  const [activeTag, setActiveTag] = useState('');
  const [activeSeriesSlug, setActiveSeriesSlug] = useState('');
  const [activeAuthorHandle, setActiveAuthorHandle] = useState('');
  const [extraArticles, setExtraArticles] = useState<ArticleRecord[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    const q = params.get('q')?.trim() ?? '';
    const tag = params.get('tag')?.trim().toLowerCase() ?? '';
    const series = params.get('series')?.trim() ?? params.get('seriesSlug')?.trim() ?? '';
    const author = params.get('author')?.trim().toLowerCase() ?? params.get('authorHandle')?.trim().toLowerCase() ?? '';
    if (q) {
      setSearchInput(q);
      setActiveQuery(q);
    }
    if (tag) setActiveTag(tag);
    if (series) setActiveSeriesSlug(series);
    if (author) setActiveAuthorHandle(author.replace(/^@/, ''));
  }, []);

  const listQuery = useQuery<ListResponse>({
    queryKey: ['articles-list', account?.accountId ?? 'anon', tab, activeQuery, activeTag, activeSeriesSlug, activeAuthorHandle],
    queryFn: async () => {
      const qs = new URLSearchParams();
      if (tab === 'mine' && isSignedInReady) {
        qs.set('mine', '1');
      }
      if (activeQuery) qs.set('q', activeQuery);
      if (activeTag) qs.set('tag', activeTag);
      if (activeSeriesSlug) qs.set('seriesSlug', activeSeriesSlug);
      if (activeAuthorHandle) qs.set('authorHandle', activeAuthorHandle);
      qs.set('limit', '20');
      const res = await apiFetch<{
        articles?: Array<Record<string, unknown>>;
        nextCursor?: string | null;
      }>(`articles/list?${qs.toString()}`);
      if (!res.ok) {
        throw new Error(formatApiError(res.error, res.status));
      }
      return {
        articles: (res.data.articles ?? []).map((a) => normalizeArticle(a)),
        nextCursor: res.data.nextCursor ?? null,
      };
    },
  });

  const seriesQuery = useQuery<ArticleSeriesSummary[]>({
    queryKey: ['articles-series-directory', account?.accountId ?? 'anon'],
    queryFn: async () => {
      const res = await apiFetch<{ series?: Array<Record<string, unknown>> }>('articles/series');
      if (!res.ok) return [];
      return (res.data.series ?? []).map((s) => normalizeSeries(s));
    },
  });

  useEffect(() => {
    return addRealtimeListener((env: RealtimeEventEnvelope) => {
      if (
        env.event === 'article.published' ||
        env.event === 'article.updated' ||
        env.event === 'article.deleted'
      ) {
        void queryClient.invalidateQueries({ queryKey: ['articles-list'] });
        void queryClient.invalidateQueries({ queryKey: ['articles-series-directory'] });
      }
    });
  }, [addRealtimeListener, queryClient]);

  useEffect(() => {
    setExtraArticles([]);
    setNextCursor(listQuery.data?.nextCursor ?? null);
  }, [listQuery.data?.nextCursor, tab, activeQuery, activeTag, activeSeriesSlug, activeAuthorHandle]);

  const articles = useMemo(() => {
    const base = listQuery.data?.articles ?? [];
    if (extraArticles.length === 0) return base;
    const seen = new Set(base.map((a) => a.id));
    return [...base, ...extraArticles.filter((a) => !seen.has(a.id))];
  }, [listQuery.data?.articles, extraArticles]);

  const discoveredTags = useMemo(() => {
    const counts = new Map<string, number>();
    for (const a of articles) {
      for (const t of a.tags) {
        const clean = t.toLowerCase();
        counts.set(clean, (counts.get(clean) ?? 0) + 1);
      }
    }
    return [...counts.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 10)
      .map(([tag]) => tag);
  }, [articles]);

  const feedQueryString = useMemo(() => {
    const qs = new URLSearchParams();
    if (activeTag) qs.set('tag', activeTag);
    if (activeSeriesSlug) qs.set('series', activeSeriesSlug);
    if (activeAuthorHandle) qs.set('author', activeAuthorHandle);
    const s = qs.toString();
    return s ? `?${s}` : '';
  }, [activeTag, activeSeriesSlug, activeAuthorHandle]);

  async function loadMore() {
    if (!nextCursor || loadingMore) return;
    setLoadingMore(true);
    const qs = new URLSearchParams();
    if (tab === 'mine' && isSignedInReady) qs.set('mine', '1');
    if (activeQuery) qs.set('q', activeQuery);
    if (activeTag) qs.set('tag', activeTag);
    if (activeSeriesSlug) qs.set('seriesSlug', activeSeriesSlug);
    if (activeAuthorHandle) qs.set('authorHandle', activeAuthorHandle);
    qs.set('cursor', nextCursor);
    qs.set('limit', '20');
    const res = await apiFetch<{
      articles?: Array<Record<string, unknown>>;
      nextCursor?: string | null;
    }>(`articles/list?${qs.toString()}`);
    setLoadingMore(false);
    if (res.ok) {
      setExtraArticles((prev) => [...prev, ...(res.data.articles ?? []).map((a) => normalizeArticle(a))]);
      setNextCursor(res.data.nextCursor ?? null);
    }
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
        <div className="mf-row" style={{ gap: '0.5rem' }}>
          {account && (
            <Badge tone={realtimeStatus === 'connected' ? 'success' : 'neutral'}>
              <Radio size={12} aria-hidden="true" /> {t('liveSyncLabel')}: {realtimeStatus}
            </Badge>
          )}
          <a
            href={`/api/proxy/articles/feed.rss${feedQueryString}`}
            className="mf-btn mf-btn-secondary mf-btn-sm"
            target="_blank"
            rel="noopener noreferrer"
          >
            <Rss size={14} />
            <span>RSS 2.0</span>
          </a>
          <a
            href={`/api/proxy/articles/feed.atom${feedQueryString}`}
            className="mf-btn mf-btn-secondary mf-btn-sm"
            target="_blank"
            rel="noopener noreferrer"
          >
            <Rss size={14} />
            <span>Atom 1.0</span>
          </a>
          <Link href="/articles/new" className="mf-btn mf-btn-primary mf-btn-sm">
            <PenSquare size={14} />
            <span>{c.writeArticle}</span>
          </Link>
        </div>
      </div>

      {listQuery.error && <Alert tone="danger">{listQuery.error.message}</Alert>}

      <div className="mf-feed-layout">
        <div className="mf-feed-main">
          {/* Tabs & Search */}
          <div className="mf-card mf-stack-sm" style={{ padding: '1rem 1.2rem' }}>
            <div className="mf-row-between" style={{ gap: '0.6rem' }}>
              <div className="mf-tabs-list" role="group" aria-label="Article visibility filter" style={{ marginBottom: 0 }}>
                <button
                  type="button"
                  className="mf-tab-trigger"
                  data-state={tab === 'published' ? 'active' : 'inactive'}
                  aria-pressed={tab === 'published'}
                  onClick={() => setTab('published')}
                >
                  {c.publishedTab}
                </button>
                {isSignedInReady && (
                  <button
                    type="button"
                    className="mf-tab-trigger"
                    data-state={tab === 'mine' ? 'active' : 'inactive'}
                    aria-pressed={tab === 'mine'}
                    onClick={() => setTab('mine')}
                  >
                    {c.mineTab}
                  </button>
                )}
              </div>

              <form
                className="mf-row"
                style={{ gap: '0.4rem', flex: '1 1 240px', justifyContent: 'flex-end' }}
                onSubmit={(e) => {
                  e.preventDefault();
                  setActiveQuery(searchInput.trim());
                }}
              >
                <label htmlFor="articles-search-input" className="mf-sr-only">
                  Search articles
                </label>
                <input
                  id="articles-search-input"
                  className="mf-input"
                  style={{ maxWidth: 260, minHeight: 36, padding: '0.35rem 0.75rem', fontSize: '0.86rem' }}
                  placeholder="Search articles…"
                  value={searchInput}
                  onChange={(e) => setSearchInput(e.target.value)}
                />
                <button type="submit" className="mf-btn mf-btn-secondary mf-btn-sm">
                  <Search size={13} />
                  <span>{c.searchBtn}</span>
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
                    data-active={activeTag === tag ? 'true' : 'false'}
                    onClick={() => setActiveTag((prev) => (prev === tag ? '' : tag))}
                  >
                    <Hash size={11} />
                    <span>{tag}</span>
                  </button>
                ))}
              </div>
            )}

            {(activeQuery || activeTag || activeSeriesSlug || activeAuthorHandle) && (
              <div className="mf-row" style={{ gap: '0.4rem' }}>
                {activeQuery && (
                  <button
                    type="button"
                    className="mf-chip-btn"
                    onClick={() => {
                      setActiveQuery('');
                      setSearchInput('');
                    }}
                  >
                    <span>Query: {activeQuery}</span>
                    <X size={12} />
                  </button>
                )}
                {activeTag && (
                  <button type="button" className="mf-chip-btn" onClick={() => setActiveTag('')}>
                    <span>#{activeTag}</span>
                    <X size={12} />
                  </button>
                )}
                {activeSeriesSlug && (
                  <button type="button" className="mf-chip-btn" onClick={() => setActiveSeriesSlug('')}>
                    <span>Series: {activeSeriesSlug}</span>
                    <X size={12} />
                  </button>
                )}
                {activeAuthorHandle && (
                  <button type="button" className="mf-chip-btn" onClick={() => setActiveAuthorHandle('')}>
                    <span>@{activeAuthorHandle}</span>
                    <X size={12} />
                  </button>
                )}
              </div>
            )}
          </div>

          {listQuery.isLoading ? (
            <div className="mf-card">
              <Skeleton count={4} label={t('loading')} />
            </div>
          ) : articles.length === 0 ? (
            <EmptyState
              icon={<BookOpen size={22} />}
              title={t('emptyTitle')}
              body={tab === 'mine' ? 'You have not created any drafts or articles yet.' : c.emptyBody}
              action={
                <Link href="/articles/new" className="mf-btn mf-btn-primary mf-btn-sm">
                  <PenSquare size={14} />
                  <span>{c.writeFirst}</span>
                </Link>
              }
            />
          ) : (
            articles.map((article) => {
              const articleHref = `/articles/${encodeURIComponent(article.slug)}${
                article.authorHandle ? `?author=${encodeURIComponent(article.authorHandle)}` : ''
              }`;
              const acceptedCoauthors = article.coauthors.filter((c) => c.status === 'ACCEPTED');
              return (
                <article key={article.id} className="mf-article-card">
                  <div className="mf-row-between" style={{ gap: '0.5rem' }}>
                    <div className="mf-row" style={{ gap: '0.45rem' }}>
                      {article.status !== 'PUBLISHED' && (
                        <Badge tone={article.status === 'DRAFT' ? 'warning' : 'neutral'}>
                          {article.status}
                        </Badge>
                      )}
                      {article.organizationName && (
                        <Badge tone="info">{article.organizationName}</Badge>
                      )}
                      {article.subcommunityName && (
                        <Badge tone="neutral">{article.subcommunityName}</Badge>
                      )}
                      {article.seriesTitle && (
                        <button
                          type="button"
                          className="mf-chip-btn"
                          style={{ padding: '0.18rem 0.6rem', fontSize: '0.75rem' }}
                          onClick={() => article.seriesSlug && setActiveSeriesSlug(article.seriesSlug)}
                        >
                          <BookOpen size={11} />
                          <span>
                            {article.seriesTitle}
                            {article.seriesPosition ? ` · Part ${article.seriesPosition}` : ''}
                          </span>
                        </button>
                      )}
                    </div>
                    <div className="mf-row" style={{ gap: '0.4rem' }}>
                      <Badge tone="neutral">
                        <Clock size={11} />
                        <span>{article.readingTimeMinutes} min read</span>
                      </Badge>
                      <AiDisclosureBadge level={article.aiDisclosureLevel} />
                    </div>
                  </div>

                  <h2 className="mf-h2" style={{ margin: '0.1rem 0 0' }}>
                    <Link href={articleHref} style={{ textDecoration: 'none', color: 'var(--mf-ink)' }}>
                      {article.title}
                    </Link>
                  </h2>

                  {article.summary && (
                    <p className="mf-muted" style={{ margin: 0, fontSize: '0.92rem' }}>
                      {article.summary}
                    </p>
                  )}

                  <div className="mf-row-between" style={{ paddingTop: '0.35rem', borderTop: '1px solid var(--mf-border)' }}>
                    <div className="mf-row" style={{ gap: '0.5rem', fontSize: '0.82rem' }}>
                      {article.authorHandle ? (
                        <button
                          type="button"
                          className="mf-btn mf-btn-ghost mf-btn-sm"
                          style={{ padding: '0.15rem 0.45rem', minHeight: 26 }}
                          onClick={() => setActiveAuthorHandle(article.authorHandle!)}
                        >
                          <User size={12} />
                          <span>@{article.authorHandle}</span>
                        </button>
                      ) : (
                        <span className="mf-muted">{article.authorStageName || 'Creator'}</span>
                      )}
                      {acceptedCoauthors.length > 0 && (
                        <span className="mf-muted">
                          <Users size={12} style={{ verticalAlign: '-2px', marginRight: 3 }} />
                          +{acceptedCoauthors.map((c) => (c.handle ? `@${c.handle}` : c.stageName || 'co-author')).join(', ')}
                        </span>
                      )}
                      {article.publishedAt && (
                        <span className="mf-hint">
                          {new Date(article.publishedAt).toLocaleDateString()}
                        </span>
                      )}
                    </div>

                    <div className="mf-row" style={{ gap: '0.3rem' }}>
                      {article.tags.map((tag) => (
                        <button
                          key={tag}
                          type="button"
                          className="mf-tag-pill"
                          onClick={() => setActiveTag(tag.toLowerCase())}
                        >
                          #{tag}
                        </button>
                      ))}
                    </div>
                  </div>
                </article>
              );
            })
          )}

          {nextCursor && (
            <div style={{ display: 'flex', justifyContent: 'center' }}>
              <button
                type="button"
                className="mf-btn mf-btn-secondary"
                disabled={loadingMore}
                onClick={() => void loadMore()}
              >
                {loadingMore ? 'Loading…' : 'Load more articles'}
              </button>
            </div>
          )}
        </div>

        {/* Sidebar: Author Filter + Series Directory + Feed Links */}
        <aside className="mf-feed-sidebar" aria-label="Article filters and series directory" style={{ position: 'sticky', top: 82 }}>
          <div className="mf-card mf-stack-sm">
            <h2 className="mf-h3" style={{ margin: 0 }}>
              <User size={15} style={{ verticalAlign: '-2px', marginRight: 5 }} />
              {c.filterAuthor}
            </h2>
            <form
              className="mf-row"
              style={{ gap: '0.4rem' }}
              onSubmit={(e) => {
                e.preventDefault();
              }}
            >
              <Field htmlFor="author-handle-filter" label="Author @handle">
                <input
                  id="author-handle-filter"
                  className="mf-input"
                  placeholder="e.g. priyadp"
                  value={activeAuthorHandle}
                  onChange={(e) => setActiveAuthorHandle(e.target.value.trim().replace(/^@/, '').toLowerCase())}
                />
              </Field>
            </form>
          </div>

          <div className="mf-card mf-stack-sm">
            <div className="mf-row-between">
              <h2 className="mf-h3" style={{ margin: 0 }}>
                <BookOpen size={15} style={{ verticalAlign: '-2px', marginRight: 5 }} />
                {c.seriesDir}
              </h2>
              {activeSeriesSlug && (
                <button
                  type="button"
                  className="mf-btn mf-btn-ghost mf-btn-sm"
                  onClick={() => setActiveSeriesSlug('')}
                >
                  Clear
                </button>
              )}
            </div>
            {seriesQuery.isLoading ? (
              <p className="mf-muted" style={{ margin: 0 }}>Loading series…</p>
            ) : (seriesQuery.data ?? []).length === 0 ? (
              <p className="mf-muted" style={{ margin: 0 }}>No series published yet.</p>
            ) : (
              <div className="mf-stack-sm">
                {(seriesQuery.data ?? []).map((series) => {
                  const selected = activeSeriesSlug === series.slug;
                  return (
                    <button
                      key={series.id}
                      type="button"
                      className="mf-card-subtle"
                      style={{
                        textAlign: 'left',
                        cursor: 'pointer',
                        borderColor: selected ? 'var(--mf-primary)' : undefined,
                        background: selected ? 'var(--mf-primary-soft)' : undefined,
                      }}
                      onClick={() => setActiveSeriesSlug((prev) => (prev === series.slug ? '' : series.slug))}
                    >
                      <div style={{ fontWeight: 600, fontSize: '0.88rem', color: 'var(--mf-ink)' }}>
                        {series.title}
                      </div>
                      {series.description && (
                        <div className="mf-hint" style={{ marginTop: '0.15rem' }}>
                          {series.description}
                        </div>
                      )}
                      <div className="mf-hint" style={{ marginTop: '0.2rem' }}>
                        {series.authorHandle ? `@${series.authorHandle}` : series.authorStageName || 'Creator'}
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          <div className="mf-card mf-stack-sm">
            <h2 className="mf-h3" style={{ margin: 0 }}>
              <FileText size={15} style={{ verticalAlign: '-2px', marginRight: 5 }} />
              {c.syndication}
            </h2>
            <p className="mf-hint" style={{ margin: 0 }}>
              Subscribe to published articles (filtered by active tag, series, or author).
            </p>
            <div className="mf-row" style={{ gap: '0.45rem' }}>
              <a
                href={`/api/proxy/articles/feed.rss${feedQueryString}`}
                className="mf-btn mf-btn-secondary mf-btn-sm"
                target="_blank"
                rel="noopener noreferrer"
              >
                <Rss size={13} />
                <span>RSS 2.0 XML</span>
              </a>
              <a
                href={`/api/proxy/articles/feed.atom${feedQueryString}`}
                className="mf-btn mf-btn-secondary mf-btn-sm"
                target="_blank"
                rel="noopener noreferrer"
              >
                <Rss size={13} />
                <span>Atom 1.0 XML</span>
              </a>
            </div>
          </div>
        </aside>
      </div>
    </div>
    </ErrorBoundary>
  );
}
