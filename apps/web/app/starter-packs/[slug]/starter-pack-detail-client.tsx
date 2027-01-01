'use client';

import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowLeft,
  Check,
  ExternalLink,
  Image as ImageIcon,
  Link2,
  QrCode,
  Radio,
  Rss,
  Trash2,
  UserCheck,
  UserPlus,
  Users,
} from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useMemo, useState } from 'react';
import { Alert, Badge, ErrorBoundary, Skeleton } from '../../../components/ui';
import { apiFetch, formatApiError } from '../../../lib/api';
import { useAuth } from '../../../lib/auth-context';
import { useI18n, type Locale } from '../../../lib/i18n';
import type { RealtimeEventEnvelope } from '../../../lib/realtime-client';

interface PackMember {
  accountId: string;
  handle: string;
  stageName: string;
  bio: string;
  craftId: string | null;
  department: string | null;
  craftLabel: string | null;
  viewerFollowing: boolean;
}

interface PackFeed {
  id: string;
  name: string;
  slug: string | null;
  description: string;
  targetingBucket: string;
  chronologicalOnly: boolean;
}

interface StarterPackDetail {
  id: string;
  creatorId: string;
  creatorHandle: string | null;
  creatorStageName: string | null;
  slug: string;
  title: string;
  description: string;
  memberAccountIds: string[];
  memberCount: number;
  feedIds: string[];
  bulkFollowCount: number;
  qrSvg: string;
  qrPath: string;
  shareUrl: string;
  createdAt: string;
  updatedAt: string;
}

interface StarterPackDetailResponse {
  starterPack: StarterPackDetail;
  members: PackMember[];
  feeds: PackFeed[];
}

interface ParsedQrRect {
  x: number;
  y: number;
  width: number;
  height: number;
  fill: string;
}

interface ParsedQrSvg {
  viewBox: string;
  width: number;
  height: number;
  title: string;
  rects: ParsedQrRect[];
}

function parseSafeQrSvg(rawSvg: string): ParsedQrSvg | null {
  if (!rawSvg || typeof rawSvg !== 'string') return null;
  const vbMatch = /viewBox="0 0 (\d+) (\d+)"/.exec(rawSvg);
  if (!vbMatch) return null;
  const width = Number(vbMatch[1]);
  const height = Number(vbMatch[2]);
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width <= 0 || height <= 0) {
    return null;
  }
  const titleMatch = /<title>([^<]*)<\/title>/.exec(rawSvg);
  const title = titleMatch ? titleMatch[1] : 'Starter pack QR code';
  const rects: ParsedQrRect[] = [];
  const rectRe = /<rect x="(\d+)" y="(\d+)" width="(\d+)" height="(\d+)" fill="(#[0-9a-fA-F]{3,8})"\/>/g;
  let m: RegExpExecArray | null;
  while ((m = rectRe.exec(rawSvg)) !== null) {
    rects.push({
      x: Number(m[1]),
      y: Number(m[2]),
      width: Number(m[3]),
      height: Number(m[4]),
      fill: m[5],
    });
  }
  if (rects.length === 0) return null;
  return {
    viewBox: `0 0 ${width} ${height}`,
    width,
    height,
    title,
    rects,
  };
}

const PACK_COPY: Record<
  Locale,
  {
    allPacks: string;
    deletePack: string;
    followAll: string;
    followAllSynced: string;
    following: string;
    creatorsInPack: string;
    customFeeds: string;
  }
> = {
  en: {
    allPacks: 'All starter packs',
    deletePack: 'Delete pack',
    followAll: 'Follow all',
    followAllSynced: 'Follow all (synced)',
    following: 'Following',
    creatorsInPack: 'Creators in this pack',
    customFeeds: 'Recommended custom feeds',
  },
  hi: {
    allPacks: 'सभी स्टार्टर पैक्स',
    deletePack: 'पैक हटाएँ',
    followAll: 'सभी को फ़ॉलो करें',
    followAllSynced: 'सभी को फ़ॉलो किया (सिंक)',
    following: 'फ़ॉलो कर रहे हैं',
    creatorsInPack: 'इस पैक में क्रिएटर्स',
    customFeeds: 'अनुशंसित कस्टम फ़ीड्स',
  },
  te: {
    allPacks: 'అన్ని స్టార్టర్ ప్యాక్‌లు',
    deletePack: 'ప్యాక్ తొలగించు',
    followAll: 'అందరినీ ఫాలో అవ్వండి',
    followAllSynced: 'అందరినీ ఫాలో అవుతున్నారు (సింక్)',
    following: 'ఫాలో అవుతున్నారు',
    creatorsInPack: 'ఈ ప్యాక్‌లోని క్రియేటర్లు',
    customFeeds: 'సిఫార్సు చేసిన కస్టమ్ ఫీడ్‌లు',
  },
  ta: {
    allPacks: 'அனைத்து தொடக்கத் தொகுப்புகள்',
    deletePack: 'தொகுப்பை நீக்கு',
    followAll: 'அனைவரையும் பின்தொடர்',
    followAllSynced: 'அனைவரையும் பின்தொடர்கிறீர்கள் (ஒத்திசைக்கப்பட்டது)',
    following: 'பின்தொடர்கிறது',
    creatorsInPack: 'இந்தத் தொகுப்பில் உள்ள படைப்பாளர்கள்',
    customFeeds: 'பரிந்துரைக்கப்பட்ட தனிப்பயன் ஊட்டங்கள்',
  },
};

export function StarterPackDetailClient({ slug }: { slug: string }) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const { account, stage, realtimeStatus, addRealtimeListener } = useAuth();
  const { locale, t } = useI18n();
  const c = PACK_COPY[locale];
  const isReady = Boolean(account && stage === 'READY');

  const [showQr, setShowQr] = useState(true);
  const [showOgPreview, setShowOgPreview] = useState(false);
  const [busy, setBusy] = useState(false);
  const [shortLinkPath, setShortLinkPath] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ tone: 'info' | 'success' | 'warning' | 'danger'; text: string } | null>(null);

  const detailKey = useMemo(
    () => ['starter-pack', slug, account?.accountId ?? 'anon'] as const,
    [slug, account?.accountId],
  );

  const detailQuery = useQuery<StarterPackDetailResponse>({
    queryKey: detailKey,
    enabled: Boolean(slug),
    queryFn: async () => {
      const res = await apiFetch<StarterPackDetailResponse>(
        `discovery/starter-packs/detail?slug=${encodeURIComponent(slug)}`,
      );
      if (!res.ok || !res.data?.starterPack) {
        throw new Error(formatApiError(res.error, res.status));
      }
      return res.data;
    },
  });

  useEffect(() => {
    return addRealtimeListener((env: RealtimeEventEnvelope) => {
      if (
        env.event === 'starter_pack.updated' ||
        env.event === 'starter_pack.created' ||
        env.event === 'starter_pack.deleted'
      ) {
        void queryClient.invalidateQueries({ queryKey: ['starter-pack', slug] });
      }
    });
  }, [addRealtimeListener, queryClient, slug]);

  const pack = detailQuery.data?.starterPack ?? null;
  const members = detailQuery.data?.members ?? [];
  const feeds = detailQuery.data?.feeds ?? [];
  const isCreator = Boolean(account?.accountId && pack && account.accountId === pack.creatorId);
  const parsedQr = useMemo(() => (pack?.qrSvg ? parseSafeQrSvg(pack.qrSvg) : null), [pack?.qrSvg]);

  async function handleBulkFollow() {
    if (!pack) return;
    setBusy(true);
    setNotice(null);
    const res = await apiFetch<{
      newlyFollowedCount?: number;
      skippedCount?: number;
      followedAccountIds?: string[];
    }>('discovery/starter-packs/bulk-follow', {
      method: 'POST',
      body: { slug: pack.slug },
    });
    setBusy(false);
    if (!res.ok) {
      setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) });
      return;
    }
    const newly = Number(res.data.newlyFollowedCount ?? 0);
    const skipped = Number(res.data.skippedCount ?? 0);
    setNotice({
      tone: 'success',
      text: `Bulk-follow complete: ${newly} newly followed${skipped > 0 ? `, ${skipped} skipped (self or blocked)` : ''}.`,
    });
    await queryClient.invalidateQueries({ queryKey: ['starter-pack', slug] });
    await queryClient.invalidateQueries({ queryKey: ['starter-packs'] });
    await queryClient.invalidateQueries({ queryKey: ['community-feed'] });
  }

  async function handleCreateShareLink() {
    if (!pack) return;
    setBusy(true);
    setNotice(null);
    const targetUrl =
      pack.shareUrl ||
      (typeof window !== 'undefined'
        ? `${window.location.origin}/starter-packs/${encodeURIComponent(pack.slug)}`
        : `http://127.0.0.1:3000/starter-packs/${encodeURIComponent(pack.slug)}`);
    const res = await apiFetch<{ link?: { path?: string; slug?: string } }>('discovery/links/create', {
      method: 'POST',
      body: {
        targetUrl,
        targetType: 'starter_pack',
        targetRefId: pack.id,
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

  async function handleDeletePack() {
    if (!pack) return;
    setBusy(true);
    setNotice(null);
    const res = await apiFetch('discovery/starter-packs/delete', {
      method: 'POST',
      body: { packId: pack.id },
    });
    setBusy(false);
    if (!res.ok) {
      setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) });
      return;
    }
    await queryClient.invalidateQueries({ queryKey: ['starter-packs'] });
    router.push('/discover?tab=packs');
  }

  const allAlreadyFollowed =
    members.length > 0 && members.every((m) => m.viewerFollowing || m.accountId === account?.accountId);

  return (
    <ErrorBoundary>
    <div className="mf-stack" style={{ maxWidth: 960, margin: '0 auto' }}>
      <div className="mf-row-between">
        <Link href="/discover?tab=packs" className="mf-btn mf-btn-secondary mf-btn-sm">
          <ArrowLeft size={14} />
          <span>{c.allPacks}</span>
        </Link>
        <div className="mf-row" style={{ gap: '0.45rem' }}>
          {account && (
            <Badge tone={realtimeStatus === 'connected' ? 'success' : 'neutral'}>
              <Radio size={12} /> {locale === 'en' ? `Realtime: ${realtimeStatus}` : `${t('liveSyncLabel')}: ${realtimeStatus}`}
            </Badge>
          )}
          {isCreator && pack && (
            <button
              type="button"
              className="mf-btn mf-btn-danger mf-btn-sm"
              disabled={busy}
              onClick={() => void handleDeletePack()}
            >
              <Trash2 size={14} />
              <span>{c.deletePack}</span>
            </button>
          )}
        </div>
      </div>

      {notice && <Alert tone={notice.tone}>{notice.text}</Alert>}

      {detailQuery.isLoading ? (
        <div className="mf-card">
          <Skeleton count={4} label={t('loading')} />
        </div>
      ) : detailQuery.error || !pack ? (
        <div className="mf-card mf-stack-sm">
          <Alert tone="danger">
            {detailQuery.error?.message ?? 'Starter pack not found.'}
          </Alert>
          <div>
            <Link href="/discover?tab=packs" className="mf-btn mf-btn-secondary mf-btn-sm">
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
                  <Badge tone="info">Starter Pack</Badge>
                  <Badge tone="neutral">
                    <Users size={12} />
                    <span>{members.length} creators</span>
                  </Badge>
                  <Badge tone="success">
                    <UserCheck size={12} />
                    <span>{pack.bulkFollowCount} bulk follows</span>
                  </Badge>
                </div>
                <h1 className="mf-h1" style={{ marginBottom: 0 }}>{pack.title}</h1>
                {pack.description && (
                  <p className="mf-lead">{pack.description}</p>
                )}
                <div className="mf-hint">
                  Curated by{' '}
                  {pack.creatorHandle ? (
                    <Link href={`/u/${encodeURIComponent(pack.creatorHandle)}`} style={{ fontWeight: 600 }}>
                      @{pack.creatorHandle}
                    </Link>
                  ) : (
                    <span>{pack.creatorStageName || 'Creator'}</span>
                  )}{' '}
                  · <span className="mf-mono">/starter-packs/{pack.slug}</span>
                </div>
              </div>

              <div className="mf-row" style={{ gap: '0.5rem' }}>
                {isReady ? (
                  <button
                    type="button"
                    className="mf-btn mf-btn-primary"
                    disabled={busy || members.length === 0}
                    onClick={() => void handleBulkFollow()}
                  >
                    {allAlreadyFollowed ? <Check size={15} /> : <UserPlus size={15} />}
                    <span>{allAlreadyFollowed ? c.followAllSynced : c.followAll}</span>
                  </button>
                ) : (
                  <Link
                    href={`/login?next=${encodeURIComponent(`/starter-packs/${pack.slug}`)}`}
                    className="mf-btn mf-btn-primary"
                  >
                    <UserPlus size={15} />
                    <span>Sign in to follow all</span>
                  </Link>
                )}

                <button
                  type="button"
                  className="mf-btn mf-btn-secondary mf-btn-sm"
                  aria-expanded={showQr}
                  onClick={() => setShowQr((prev) => !prev)}
                >
                  <QrCode size={14} />
                  <span>{showQr ? 'Hide QR' : 'Show QR'}</span>
                </button>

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

            {showQr && (
              <div className="mf-card-subtle mf-row-between" style={{ alignItems: 'center', gap: '1rem' }}>
                <div className="mf-stack-sm" style={{ flex: '1 1 220px', minWidth: 0 }}>
                  <h2 className="mf-h3" style={{ margin: 0 }}>Offline Starter Pack QR Code</h2>
                  <p className="mf-hint" style={{ margin: 0 }}>
                    Scan to open <span className="mf-mono">/starter-packs/{pack.slug}</span>. Generated locally with zero external requests.
                  </p>
                  <div>
                    <a
                      href={`/api/proxy/discovery/starter-packs/qr?slug=${encodeURIComponent(pack.slug)}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="mf-btn mf-btn-ghost mf-btn-sm"
                    >
                      <span>Open raw SVG</span>
                      <ExternalLink size={13} />
                    </a>
                  </div>
                </div>
                <div
                  style={{
                    background: '#ffffff',
                    padding: '0.5rem',
                    borderRadius: 'var(--mf-radius-sm)',
                    border: '1px solid var(--mf-border)',
                    display: 'inline-flex',
                  }}
                >
                  {parsedQr ? (
                    <svg
                      xmlns="http://www.w3.org/2000/svg"
                      viewBox={parsedQr.viewBox}
                      width={168}
                      height={168}
                      role="img"
                      aria-label={parsedQr.title}
                      shapeRendering="crispEdges"
                    >
                      <title>{parsedQr.title}</title>
                      {parsedQr.rects.map((rect, idx) => (
                        <rect
                          key={idx}
                          x={rect.x}
                          y={rect.y}
                          width={rect.width}
                          height={rect.height}
                          fill={rect.fill}
                        />
                      ))}
                    </svg>
                  ) : (
                    <img
                      src={`/api/proxy/discovery/starter-packs/qr?slug=${encodeURIComponent(pack.slug)}`}
                      alt={`QR code for ${pack.title}`}
                      loading="lazy"
                      decoding="async"
                      width={168}
                      height={168}
                    />
                  )}
                </div>
              </div>
            )}

            {showOgPreview && (
              <div className="mf-card-subtle mf-stack-sm">
                <div className="mf-row-between">
                  <h2 className="mf-h3" style={{ margin: 0 }}>Dynamic OpenGraph PNG Card Preview</h2>
                  <span className="mf-hint">Sensitive/labeled avatars are automatically hidden</span>
                </div>
                <img
                  src={`/api/proxy/discovery/og-card?kind=starter_pack&slug=${encodeURIComponent(pack.slug)}`}
                  alt={`OpenGraph preview card for ${pack.title}`}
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

          {/* Included Creators */}
          <section className="mf-card mf-stack" aria-label="Included creators">
            <div className="mf-row-between">
              <h2 className="mf-h2" style={{ margin: 0 }}>{c.creatorsInPack} ({members.length})</h2>
            </div>
            {members.length === 0 ? (
              <p className="mf-muted" style={{ margin: 0 }}>
                No visible creators are listed in this starter pack.
              </p>
            ) : (
              <div className="mf-grid-2">
                {members.map((member) => (
                  <div key={member.accountId} className="mf-card-subtle mf-stack-sm">
                    <div className="mf-row-between">
                      <div style={{ minWidth: 0 }}>
                        <Link
                          href={`/u/${encodeURIComponent(member.handle)}`}
                          style={{ fontWeight: 700, fontSize: '0.96rem', textDecoration: 'none' }}
                        >
                          {member.stageName || `@${member.handle}`}
                        </Link>
                        <div className="mf-hint">@{member.handle}</div>
                      </div>
                      {member.viewerFollowing && (
                        <Badge tone="success">
                          <Check size={11} />
                          <span>{c.following}</span>
                        </Badge>
                      )}
                    </div>
                    {member.craftLabel && (
                      <div>
                        <Badge tone="neutral">{member.craftLabel}</Badge>
                      </div>
                    )}
                    {member.bio && (
                      <p className="mf-muted" style={{ margin: 0, fontSize: '0.86rem' }}>{member.bio}</p>
                    )}
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* Included Custom Feeds */}
          {feeds.length > 0 && (
            <section className="mf-card mf-stack" aria-label="Included custom feeds">
              <h2 className="mf-h2" style={{ margin: 0 }}>
                <Rss size={16} style={{ verticalAlign: '-2px', marginRight: 6 }} />
                Recommended custom feeds ({feeds.length})
              </h2>
              <div className="mf-grid-2">
                {feeds.map((feed) => (
                  <div key={feed.id} className="mf-card-subtle mf-stack-sm">
                    <div className="mf-row-between">
                      <strong>{feed.name}</strong>
                      <Badge tone="info">
                        {feed.chronologicalOnly ? 'Chronological' : 'FTS Ranked'}
                      </Badge>
                    </div>
                    {feed.description && (
                      <p className="mf-muted" style={{ margin: 0 }}>{feed.description}</p>
                    )}
                    <div>
                      <Link
                        href={`/discover?tab=feeds&feed=${encodeURIComponent(feed.slug || feed.id)}`}
                        className="mf-btn mf-btn-secondary mf-btn-sm"
                      >
                        Open custom feed
                      </Link>
                    </div>
                  </div>
                ))}
              </div>
            </section>
          )}
        </>
      )}
    </div>
    </ErrorBoundary>
  );
}
