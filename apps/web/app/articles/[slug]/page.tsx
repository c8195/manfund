'use client';

import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Archive,
  ArrowLeft,
  BookOpen,
  Check,
  Clock,
  Edit3,
  ExternalLink,
  ListTree,
  MessageSquarePlus,
  Rss,
  ShieldCheck,
  User,
  Users,
  X,
} from 'lucide-react';
import Link from 'next/link';
import { useParams, useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useMemo, useState } from 'react';
import {
  AiDisclosureBadge,
  ArticleEditor,
  normalizeArticle,
  normalizeCoauthor,
  normalizeContextNote,
  normalizeSeries,
  type ArticleCoauthor,
  type ArticleContextNote,
  type ArticleCoverMedia,
  type ArticleRecord,
  type ArticleSeriesItem,
  type ArticleSeriesSummary,
  type ContextNoteKind,
  type ContextNoteStatus,
} from '../../../components/article-editor';
import { ArticleMarkdownAst, computeMarkdownStats } from '../../../components/article-markdown-ast';
import { BlurHashPreview } from '../../../components/blurhash-preview';
import { useToast } from '../../../components/toast-provider';
import { Alert, Badge, ErrorBoundary, Field, Skeleton } from '../../../components/ui';
import { apiFetch, formatApiError } from '../../../lib/api';
import { useAuth } from '../../../lib/auth-context';
import { useI18n, type Locale } from '../../../lib/i18n';
import type { RealtimeEventEnvelope } from '../../../lib/realtime-client';

interface ArticleDetailData {
  article: ArticleRecord;
  coauthors: ArticleCoauthor[];
  series: ArticleSeriesSummary | null;
  seriesArticles: ArticleSeriesItem[];
  contextNotes: ArticleContextNote[];
}

function normalizeSeriesItem(raw: Record<string, unknown>): ArticleSeriesItem {
  return {
    id: String(raw.id ?? ''),
    slug: String(raw.slug ?? ''),
    title: String(raw.title ?? ''),
    authorHandle: typeof (raw.authorHandle ?? raw.author_handle) === 'string'
      ? String(raw.authorHandle ?? raw.author_handle)
      : null,
    seriesPosition: (raw.seriesPosition ?? raw.series_position) !== null && (raw.seriesPosition ?? raw.series_position) !== undefined
      ? Number(raw.seriesPosition ?? raw.series_position)
      : null,
    status: (raw.status ?? 'PUBLISHED') as ArticleSeriesItem['status'],
    readingTimeMinutes: Number(raw.readingTimeMinutes ?? raw.reading_time_minutes ?? 1),
    publishedAt: typeof (raw.publishedAt ?? raw.published_at) === 'string'
      ? String(raw.publishedAt ?? raw.published_at)
      : null,
  };
}

function isSafeExternalUrl(raw: string | null | undefined): string | null {
  if (!raw) return null;
  try {
    const u = new URL(raw);
    if ((u.protocol === 'https:' || u.protocol === 'http:') && !u.username && !u.password) {
      return raw;
    }
    return null;
  } catch {
    return null;
  }
}

const ARTICLE_DETAIL_COPY: Record<
  Locale,
  {
    allArticles: string;
    authorRss: string;
    editArticle: string;
    closeEditor: string;
    archive: string;
    contextNotesHeading: string;
    tocTitle: string;
    undoLabel: string;
    archivedToast: string;
    restoredToast: string;
  }
> = {
  en: {
    allArticles: 'All articles',
    authorRss: 'Author RSS',
    editArticle: 'Edit article',
    closeEditor: 'Close editor',
    archive: 'Archive',
    contextNotesHeading: 'Context notes',
    tocTitle: 'Table of contents',
    undoLabel: 'Undo',
    archivedToast: 'Article archived',
    restoredToast: 'Article restored',
  },
  hi: {
    allArticles: 'सभी लेख',
    authorRss: 'लेखक RSS',
    editArticle: 'लेख संपादित करें',
    closeEditor: 'संपादक बंद करें',
    archive: 'संग्रहीत करें',
    contextNotesHeading: 'संदर्भ नोट्स',
    tocTitle: 'विषय सूची',
    undoLabel: 'पूर्ववत करें',
    archivedToast: 'लेख संग्रहीत किया गया',
    restoredToast: 'लेख पुनर्स्थापित किया गया',
  },
  te: {
    allArticles: 'అన్ని వ్యాసాలు',
    authorRss: 'రచయిత RSS',
    editArticle: 'వ్యాసం సవరించండి',
    closeEditor: 'ఎడిటర్ మూసివేయి',
    archive: 'ఆర్కైవ్',
    contextNotesHeading: 'కాంటెక్స్ట్ నోట్స్',
    tocTitle: 'విషయ సూచిక',
    undoLabel: 'రద్దు చేయి',
    archivedToast: 'వ్యాసం ఆర్కైవ్ చేయబడింది',
    restoredToast: 'వ్యాసం పునరుద్ధరించబడింది',
  },
  ta: {
    allArticles: 'அனைத்துக் கட்டுரைகள்',
    authorRss: 'ஆசிரியர் RSS',
    editArticle: 'கட்டுரையைத் திருத்து',
    closeEditor: 'திருத்தியை மூடு',
    archive: 'காப்பகப்படுத்து',
    contextNotesHeading: 'சூழல் குறிப்புகள்',
    tocTitle: 'பொருளடக்கம்',
    undoLabel: 'செயல்தவிர்',
    archivedToast: 'கட்டுரை காப்பகப்படுத்தப்பட்டது',
    restoredToast: 'கட்டுரை மீட்டமைக்கப்பட்டது',
  },
};

function ArticleDetailContent() {
  const params = useParams<{ slug: string }>();
  const searchParams = useSearchParams();
  const router = useRouter();
  const queryClient = useQueryClient();
  const { account, addRealtimeListener } = useAuth();
  const { locale, t } = useI18n();
  const c = ARTICLE_DETAIL_COPY[locale];
  const { showToast } = useToast();

  const slug = typeof params?.slug === 'string' ? decodeURIComponent(params.slug) : '';
  const authorParam = searchParams.get('author')?.trim().replace(/^@/, '').toLowerCase() ?? '';

  const [editing, setEditing] = useState(false);
  const [noteKind, setNoteKind] = useState<ContextNoteKind>('CONTEXT');
  const [noteText, setNoteText] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ tone: 'info' | 'success' | 'warning' | 'danger'; text: string } | null>(null);

  const detailKey = useMemo(
    () => ['article-detail', slug, authorParam, account?.accountId ?? 'anon'] as const,
    [slug, authorParam, account?.accountId],
  );

  const detailQuery = useQuery<ArticleDetailData>({
    queryKey: detailKey,
    enabled: Boolean(slug),
    queryFn: async () => {
      const qs = new URLSearchParams();
      qs.set('slug', slug);
      if (authorParam) qs.set('authorHandle', authorParam);
      const res = await apiFetch<{
        article?: Record<string, unknown>;
        coauthors?: Array<Record<string, unknown>>;
        series?: Record<string, unknown> | null;
        seriesArticles?: Array<Record<string, unknown>>;
        contextNotes?: Array<Record<string, unknown>>;
      }>(`articles/detail?${qs.toString()}`);
      if (!res.ok || !res.data.article) {
        throw new Error(formatApiError(res.error, res.status));
      }
      const coauthors = (res.data.coauthors ?? []).map((c) => normalizeCoauthor(c));
      const article = normalizeArticle(res.data.article, res.data.coauthors);
      if (article.coauthors.length === 0 && coauthors.length > 0) {
        article.coauthors = coauthors;
      }
      return {
        article,
        coauthors,
        series: res.data.series ? normalizeSeries(res.data.series) : null,
        seriesArticles: (res.data.seriesArticles ?? []).map((item) => normalizeSeriesItem(item)),
        contextNotes: (res.data.contextNotes ?? []).map((n) => normalizeContextNote(n)),
      };
    },
  });

  useEffect(() => {
    return addRealtimeListener((env: RealtimeEventEnvelope) => {
      if (
        env.event === 'article.updated' ||
        env.event === 'article.published' ||
        env.event === 'article.deleted' ||
        env.event.startsWith('coauthor.') ||
        env.event.startsWith('context_note.') ||
        env.event.startsWith('media.')
      ) {
        void queryClient.invalidateQueries({ queryKey: ['article-detail', slug] });
      }
    });
  }, [addRealtimeListener, queryClient, slug]);

  const data = detailQuery.data ?? null;
  const article = data?.article ?? null;

  const isAuthor = Boolean(
    article &&
      (article.viewerIsAuthor === true || (account?.accountId && account.accountId === article.authorId)),
  );

  const viewerCoauthorEntry = useMemo(() => {
    if (!account?.accountId || !data) return null;
    return data.coauthors.find((c) => c.coauthorId === account.accountId) ?? null;
  }, [account?.accountId, data]);

  const viewerCoauthorStatus = article?.viewerCoauthorStatus ?? viewerCoauthorEntry?.status ?? null;

  const computedStats = useMemo(
    () => (article ? computeMarkdownStats(article.bodyMarkdown) : null),
    [article],
  );

  const toc = useMemo(() => {
    if (article?.toc && article.toc.length > 0) return article.toc;
    return computedStats?.toc ?? [];
  }, [article?.toc, computedStats?.toc]);

  const acceptedCoauthors = useMemo(
    () => (data?.coauthors ?? []).filter((c) => c.status === 'ACCEPTED'),
    [data?.coauthors],
  );

  const visibleContextNotes = useMemo(() => {
    const notes = data?.contextNotes ?? [];
    if (isAuthor) return notes;
    return notes.filter(
      (n) => n.status === 'PUBLISHED' || (account?.accountId && n.authorId === account.accountId),
    );
  }, [data?.contextNotes, isAuthor, account?.accountId]);

  async function handleCoauthorRespond(decision: 'ACCEPTED' | 'DECLINED') {
    if (!article) return;
    setBusy(true);
    setNotice(null);
    const res = await apiFetch('articles/coauthors/respond', {
      method: 'POST',
      body: {
        articleId: article.id,
        decision,
        status: decision,
      },
    });
    setBusy(false);
    if (!res.ok) {
      setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) });
      return;
    }
    setNotice({
      tone: 'success',
      text: decision === 'ACCEPTED' ? 'Co-author credit accepted.' : 'Co-author invitation declined.',
    });
    await queryClient.invalidateQueries({ queryKey: ['article-detail', slug] });
  }

  async function handleArchiveArticle() {
    if (!article) return;
    const priorStatus = article.status === 'PUBLISHED' || article.status === 'UNLISTED' ? article.status : 'DRAFT';
    const targetArticleId = article.id;
    setBusy(true);
    setNotice(null);
    const res = await apiFetch('articles/delete', {
      method: 'POST',
      body: { articleId: targetArticleId, id: targetArticleId },
    });
    setBusy(false);
    if (!res.ok) {
      setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) });
      return;
    }
    setNotice({ tone: 'success', text: 'Article archived.' });
    await queryClient.invalidateQueries({ queryKey: ['article-detail', slug] });
    showToast({
      title: c.archivedToast,
      tone: 'success',
      action: {
        label: c.undoLabel,
        onClick: async () => {
          const restoreRes = await apiFetch('articles/update', {
            method: 'POST',
            body: { articleId: targetArticleId, id: targetArticleId, status: priorStatus },
          });
          if (!restoreRes.ok) {
            setNotice({ tone: 'danger', text: formatApiError(restoreRes.error, restoreRes.status) });
            return;
          }
          setNotice({ tone: 'success', text: c.restoredToast });
          await queryClient.invalidateQueries({ queryKey: ['article-detail', slug] });
        },
      },
    });
  }

  async function handleSubmitContextNote(e: React.FormEvent) {
    e.preventDefault();
    if (!article) return;
    const trimmed = noteText.trim();
    if (trimmed.length < 10 || trimmed.length > 1000) {
      setNotice({ tone: 'danger', text: 'Context note must be between 10 and 1,000 characters.' });
      return;
    }
    setBusy(true);
    setNotice(null);
    const res = await apiFetch<{ contextNote?: Record<string, unknown> }>('articles/context-notes/create', {
      method: 'POST',
      body: {
        articleId: article.id,
        noteKind,
        noteText: trimmed,
      },
    });
    setBusy(false);
    if (!res.ok) {
      setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) });
      return;
    }
    setNoteText('');
    setNotice({
      tone: 'success',
      text: 'Context note submitted for author review. Only you and the article author see it while proposed.',
    });
    await queryClient.invalidateQueries({ queryKey: ['article-detail', slug] });
  }

  async function handleModerateContextNote(noteId: string, decision: ContextNoteStatus) {
    setBusy(true);
    setNotice(null);
    const res = await apiFetch('articles/context-notes/moderate', {
      method: 'POST',
      body: {
        noteId,
        decision,
        status: decision,
      },
    });
    setBusy(false);
    if (!res.ok) {
      setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) });
      return;
    }
    setNotice({
      tone: 'success',
      text: decision === 'PUBLISHED' ? 'Context note published.' : 'Context note dismissed.',
    });
    await queryClient.invalidateQueries({ queryKey: ['article-detail', slug] });
  }

  const safeCanonical = isSafeExternalUrl(article?.canonicalUrl);
  const safeCover = article?.coverImageUrl && article.coverImageUrl.startsWith('https://')
    ? isSafeExternalUrl(article.coverImageUrl)
    : null;
  const coverMedia = (article?.coverMedia ?? null) as (ArticleCoverMedia & { mediaKind?: string | null }) | null;
  const coverPreviewUrl =
    coverMedia?.scanStatus === 'CLEARED'
      ? coverMedia.previewUrl ||
        (coverMedia.mediaId ? `/api/proxy/media/preview?mediaId=${encodeURIComponent(coverMedia.mediaId)}` : null)
      : null;

  const loginReturnUrl = `/login?next=${encodeURIComponent(
    `/articles/${encodeURIComponent(slug)}${authorParam ? `?author=${encodeURIComponent(authorParam)}` : ''}`,
  )}`;

  return (
    <ErrorBoundary>
    <div className="mf-stack">
      <div className="mf-row-between">
        <Link href="/articles" className="mf-btn mf-btn-secondary mf-btn-sm">
          <ArrowLeft size={14} />
          <span>{c.allArticles}</span>
        </Link>

        <div className="mf-row" style={{ gap: '0.45rem' }}>
          {article?.authorHandle && (
            <a
              href={`/api/proxy/articles/feed.rss?author=${encodeURIComponent(article.authorHandle)}`}
              className="mf-btn mf-btn-secondary mf-btn-sm"
              target="_blank"
              rel="noopener noreferrer"
            >
              <Rss size={13} />
              <span>{c.authorRss}</span>
            </a>
          )}
          {isAuthor && article && (
            <>
              <button
                type="button"
                className="mf-btn mf-btn-secondary mf-btn-sm"
                onClick={() => setEditing((prev) => !prev)}
              >
                <Edit3 size={14} />
                <span>{editing ? c.closeEditor : c.editArticle}</span>
              </button>
              {article.status !== 'ARCHIVED' && (
                <button
                  type="button"
                  className="mf-btn mf-btn-ghost mf-btn-sm"
                  disabled={busy}
                  onClick={() => void handleArchiveArticle()}
                >
                  <Archive size={14} />
                  <span>{c.archive}</span>
                </button>
              )}
            </>
          )}
        </div>
      </div>

      {notice && <Alert tone={notice.tone}>{notice.text}</Alert>}

      {detailQuery.isLoading ? (
        <div className="mf-card">
          <Skeleton count={5} label={t('loading')} />
        </div>
      ) : detailQuery.error || !article ? (
        <div className="mf-card mf-stack-sm">
          <Alert tone="danger">
            {detailQuery.error?.message ?? 'That article could not be found or is no longer accessible.'}
          </Alert>
          <div>
            <Link href="/articles" className="mf-btn mf-btn-secondary mf-btn-sm">
              Return to articles
            </Link>
          </div>
        </div>
      ) : editing && isAuthor ? (
        <ArticleEditor
          mode="edit"
          initialArticle={article}
          viewerAccountId={account?.accountId ?? null}
          onCancel={() => setEditing(false)}
          onSaved={(saved) => {
            setEditing(false);
            setNotice({ tone: 'success', text: 'Article saved.' });
            const nextUrl = `/articles/${encodeURIComponent(saved.slug)}${
              saved.authorHandle ? `?author=${encodeURIComponent(saved.authorHandle)}` : ''
            }`;
            if (saved.slug !== slug) {
              router.replace(nextUrl);
            } else {
              void queryClient.invalidateQueries({ queryKey: ['article-detail', slug] });
            }
          }}
        />
      ) : (
        <>
          {viewerCoauthorStatus === 'INVITED' && (
            <Alert tone="info">
              <div className="mf-row-between" style={{ gap: '0.75rem' }}>
                <div>
                  <strong>Co-author invitation:</strong> You have been invited to co-author this article.
                </div>
                <div className="mf-row" style={{ gap: '0.4rem' }}>
                  <button
                    type="button"
                    className="mf-btn mf-btn-primary mf-btn-sm"
                    disabled={busy}
                    onClick={() => void handleCoauthorRespond('ACCEPTED')}
                  >
                    <Check size={13} />
                    <span>Accept</span>
                  </button>
                  <button
                    type="button"
                    className="mf-btn mf-btn-secondary mf-btn-sm"
                    disabled={busy}
                    onClick={() => void handleCoauthorRespond('DECLINED')}
                  >
                    <X size={13} />
                    <span>Decline</span>
                  </button>
                </div>
              </div>
            </Alert>
          )}

          <div className="mf-article-reader-layout">
            <div className="mf-stack" style={{ minWidth: 0 }}>
              {/* Article Header & AST Body */}
              <article className="mf-card mf-stack">
                <div className="mf-row" style={{ gap: '0.45rem' }}>
                  {article.status !== 'PUBLISHED' && (
                    <Badge tone={article.status === 'DRAFT' ? 'warning' : 'neutral'}>
                      {article.status}
                    </Badge>
                  )}
                  {article.organizationName && <Badge tone="info">{article.organizationName}</Badge>}
                  {article.subcommunityName && <Badge tone="neutral">{article.subcommunityName}</Badge>}
                  <Badge tone="neutral">
                    <Clock size={11} />
                    <span>{article.readingTimeMinutes} min read · {article.wordCount} words</span>
                  </Badge>
                  <AiDisclosureBadge level={article.aiDisclosureLevel} />
                </div>

                <h1 className="mf-h1" style={{ marginBottom: 0 }}>{article.title}</h1>

                {article.summary && (
                  <p className="mf-lead" style={{ marginTop: 0 }}>{article.summary}</p>
                )}

                <div className="mf-row-between" style={{ paddingBottom: '0.85rem', borderBottom: '1px solid var(--mf-border)' }}>
                  <div className="mf-row" style={{ gap: '0.6rem', fontSize: '0.88rem' }}>
                    {article.authorHandle ? (
                      <Link href={`/u/${encodeURIComponent(article.authorHandle)}`} style={{ fontWeight: 600 }}>
                        <User size={13} style={{ verticalAlign: '-2px', marginRight: 4 }} />
                        @{article.authorHandle}
                      </Link>
                    ) : (
                      <strong>{article.authorStageName || 'Creator'}</strong>
                    )}

                    {acceptedCoauthors.length > 0 && (
                      <span className="mf-muted">
                        <Users size={13} style={{ verticalAlign: '-2px', marginRight: 4 }} />
                        Co-authors:{' '}
                        {acceptedCoauthors
                          .map((c) => (c.handle ? `@${c.handle}` : c.stageName || 'Creator'))
                          .join(', ')}
                      </span>
                    )}

                    {article.publishedAt && (
                      <span className="mf-hint">
                        Published {new Date(article.publishedAt).toLocaleDateString()}
                      </span>
                    )}
                    {article.editedAt && (
                      <span className="mf-hint">
                        (Updated {new Date(article.editedAt).toLocaleDateString()})
                      </span>
                    )}
                  </div>

                  {safeCanonical && (
                    <a
                      href={safeCanonical}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="mf-hint"
                      style={{ display: 'inline-flex', alignItems: 'center', gap: '0.25rem' }}
                    >
                      <span>Canonical source</span>
                      <ExternalLink size={12} />
                    </a>
                  )}
                </div>

                {article.tags.length > 0 && (
                  <div className="mf-row" style={{ gap: '0.35rem' }}>
                    {article.tags.map((tag) => (
                      <Link
                        key={tag}
                        href={`/articles?tag=${encodeURIComponent(tag)}`}
                        className="mf-chip"
                      >
                        #{tag}
                      </Link>
                    ))}
                  </div>
                )}

                {coverMedia ? (
                  <div
                    style={{
                      borderRadius: 'var(--mf-radius-sm)',
                      border: '1px solid var(--mf-border)',
                      overflow: 'hidden',
                    }}
                    data-media-id={coverMedia.mediaId}
                  >
                    <BlurHashPreview
                      blurhash={coverMedia.blurhash}
                      dominantColor={coverMedia.dominantColor}
                      previewUrl={coverPreviewUrl}
                      alt={coverMedia.altText?.trim() || `Cover illustration for ${article.title}`}
                      focalX={coverMedia.focalX ?? 0}
                      focalY={coverMedia.focalY ?? 0}
                      width={coverMedia.width}
                      height={coverMedia.height}
                      aspectRatio={coverMedia.aspectRatio}
                      mediaKind={coverMedia.mediaKind ?? 'image'}
                      scanStatus={coverMedia.scanStatus}
                      minHeight={180}
                      maxHeight={360}
                      testId="article-cover-media"
                    />
                  </div>
                ) : safeCover ? (
                  <img
                    src={safeCover}
                    alt={`Cover illustration for ${article.title}`}
                    style={{
                      width: '100%',
                      maxHeight: 360,
                      objectFit: 'cover',
                      borderRadius: 'var(--mf-radius-sm)',
                      border: '1px solid var(--mf-border)',
                    }}
                    loading="lazy"
                  />
                ) : null}

                {/* Pure AST-to-React JSX rendering (zero dangerouslySetInnerHTML) */}
                <ArticleMarkdownAst ast={computedStats?.ast} markdown={article.bodyMarkdown} />
              </article>

              {/* Context Notes Panel */}
              <section className="mf-card mf-stack" aria-label="Community context notes">
                <div className="mf-row-between">
                  <div>
                    <h2 className="mf-h2" style={{ margin: 0 }}>
                      <ShieldCheck size={17} style={{ verticalAlign: '-3px', marginRight: 6 }} />
                      Context notes ({visibleContextNotes.length})
                    </h2>
                    <p className="mf-hint" style={{ margin: '0.2rem 0 0' }}>
                      Community-submitted clarifications, corrections, and primary source links.
                    </p>
                  </div>
                </div>

                {visibleContextNotes.length === 0 ? (
                  <p className="mf-muted" style={{ margin: 0 }}>
                    No published context notes on this article yet.
                  </p>
                ) : (
                  <div className="mf-stack-sm">
                    {visibleContextNotes.map((note) => (
                      <div key={note.id} className="mf-card-subtle mf-stack-sm">
                        <div className="mf-row-between">
                          <div className="mf-row" style={{ gap: '0.4rem' }}>
                            <Badge tone="info">{note.noteKind}</Badge>
                            <Badge
                              tone={
                                note.status === 'PUBLISHED'
                                  ? 'success'
                                  : note.status === 'DISMISSED'
                                    ? 'danger'
                                    : 'warning'
                              }
                            >
                              {note.status}
                            </Badge>
                            <span className="mf-hint">
                              by {note.authorHandle ? `@${note.authorHandle}` : note.authorStageName || 'Member'}
                            </span>
                          </div>
                          <span className="mf-hint">
                            {note.createdAt ? new Date(note.createdAt).toLocaleDateString() : ''}
                          </span>
                        </div>

                        <p style={{ margin: 0, fontSize: '0.92rem', whiteSpace: 'pre-wrap' }}>
                          {note.noteText}
                        </p>

                        {isAuthor && note.status === 'PROPOSED' && (
                          <div className="mf-row" style={{ gap: '0.4rem' }}>
                            <button
                              type="button"
                              className="mf-btn mf-btn-primary mf-btn-sm"
                              disabled={busy}
                              onClick={() => void handleModerateContextNote(note.id, 'PUBLISHED')}
                            >
                              <Check size={13} />
                              <span>Publish note</span>
                            </button>
                            <button
                              type="button"
                              className="mf-btn mf-btn-secondary mf-btn-sm"
                              disabled={busy}
                              onClick={() => void handleModerateContextNote(note.id, 'DISMISSED')}
                            >
                              <X size={13} />
                              <span>Dismiss</span>
                            </button>
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                )}

                {account ? (
                  <form className="mf-card-subtle mf-stack-sm" onSubmit={(e) => void handleSubmitContextNote(e)}>
                    <h3 className="mf-h3" style={{ margin: 0 }}>
                      <MessageSquarePlus size={15} style={{ verticalAlign: '-2px', marginRight: 5 }} />
                      Submit context note
                    </h3>
                    <Field htmlFor="context-note-kind" label="Note type">
                      <select
                        id="context-note-kind"
                        className="mf-select"
                        value={noteKind}
                        onChange={(e) => setNoteKind(e.target.value as ContextNoteKind)}
                      >
                        <option value="CONTEXT">Context</option>
                        <option value="CORRECTION">Correction</option>
                        <option value="SOURCE">Primary source</option>
                      </select>
                    </Field>
                    <Field
                      htmlFor="context-note-text"
                      label="Context note"
                      hint="10 to 1,000 characters. Proposed notes remain private to you and the author until published."
                    >
                      <textarea
                        id="context-note-text"
                        className="mf-textarea"
                        style={{ minHeight: 86 }}
                        maxLength={1000}
                        placeholder="Provide factual context, a polite correction, or a primary source citation…"
                        value={noteText}
                        onChange={(e) => setNoteText(e.target.value)}
                        required
                      />
                    </Field>
                    <div>
                      <button type="submit" className="mf-btn mf-btn-primary mf-btn-sm" disabled={busy}>
                        Submit context note
                      </button>
                    </div>
                  </form>
                ) : (
                  <div className="mf-card-subtle mf-row-between">
                    <span className="mf-muted">Sign in to contribute a context note or source citation.</span>
                    <Link href={loginReturnUrl} className="mf-btn mf-btn-secondary mf-btn-sm">
                      Sign in to submit context note
                    </Link>
                  </div>
                )}
              </section>
            </div>

            {/* Sidebar: TOC + Series Navigation */}
            <aside className="mf-stack" aria-label="Article outline and series" style={{ position: 'sticky', top: 82 }}>
              {toc.length > 0 && (
                <nav className="mf-toc-card" aria-label="Table of contents">
                  <div className="mf-row" style={{ gap: '0.4rem' }}>
                    <ListTree size={15} aria-hidden="true" />
                    <strong style={{ fontSize: '0.9rem' }}>{c.tocTitle}</strong>
                  </div>
                  <ul className="mf-toc-list">
                    {toc.map((entry) => (
                      <li key={entry.id}>
                        <a href={`#${entry.id}`} className="mf-toc-link" data-depth={entry.depth}>
                          {entry.text}
                        </a>
                      </li>
                    ))}
                  </ul>
                </nav>
              )}

              {data?.series && (
                <section className="mf-toc-card" aria-label="Series navigation">
                  <div className="mf-row" style={{ gap: '0.4rem' }}>
                    <BookOpen size={15} aria-hidden="true" />
                    <strong style={{ fontSize: '0.9rem' }}>{data.series.title}</strong>
                  </div>
                  {data.series.description && (
                    <p className="mf-hint" style={{ margin: 0 }}>{data.series.description}</p>
                  )}
                  <ol className="mf-toc-list" style={{ marginTop: '0.2rem' }}>
                    {data.seriesArticles.map((item, idx) => {
                      const isCurrent = item.id === article.id;
                      const itemHref = `/articles/${encodeURIComponent(item.slug)}${
                        item.authorHandle ? `?author=${encodeURIComponent(item.authorHandle)}` : ''
                      }`;
                      return (
                        <li key={item.id}>
                          <Link
                            href={itemHref}
                            className="mf-toc-link"
                            aria-current={isCurrent ? 'page' : undefined}
                            style={{
                              fontWeight: isCurrent ? 700 : 500,
                              background: isCurrent ? 'var(--mf-primary-soft)' : undefined,
                              color: isCurrent ? 'var(--mf-primary-hover)' : undefined,
                            }}
                          >
                            {item.seriesPosition ?? idx + 1}. {item.title}
                          </Link>
                        </li>
                      );
                    })}
                  </ol>
                </section>
              )}
            </aside>
          </div>
        </>
      )}
    </div>
    </ErrorBoundary>
  );
}

export default function ArticleDetailPage() {
  return (
    <Suspense
      fallback={
        <div className="mf-card">
          <p className="mf-muted" style={{ margin: 0 }}>Loading article…</p>
        </div>
      }
    >
      <ArticleDetailContent />
    </Suspense>
  );
}
