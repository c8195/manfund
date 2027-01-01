'use client';

import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Edit3,
  FileText,
  Film,
  Image as ImageIcon,
  Radio,
  RefreshCw,
  Trash2,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { BlurHashPreview } from '../../components/blurhash-preview';
import { FocalPointPicker } from '../../components/focal-point-picker';
import { MediaUploader, type UploadedMediaResult } from '../../components/media-uploader';
import {
  Alert,
  Badge,
  Dialog,
  DialogContent,
  EmptyState,
  ErrorBoundary,
  Field,
  Skeleton,
} from '../../components/ui';
import { apiFetch, formatApiError } from '../../lib/api';
import { useAuth } from '../../lib/auth-context';
import { useI18n, type Locale } from '../../lib/i18n';
import type { RealtimeEventEnvelope } from '../../lib/realtime-client';

export interface MediaMetadataItem {
  mediaId: string;
  ownerId: string;
  mediaKind: 'image' | 'document' | 'video_preview';
  mimeType: string;
  filename: string;
  byteSize: number;
  altText: string;
  blurhash: string | null;
  dominantColor: string | null;
  focalX: number;
  focalY: number;
  width: number | null;
  height: number | null;
  aspectRatio: number | null;
  durationMs: number | null;
  videoCodec: string | null;
  audioCodec: string | null;
  frameRate: number | null;
  scanStatus: string;
  processingStatus: string;
  processingError: string | null;
  extractionStatus: string;
  extractedText: string;
  extractedTextPreview: string;
  pageCount: number | null;
  isPublicMassVideo: boolean;
  previewUrl: string | null;
  processedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

function scanBadgeTone(scanStatus: string): 'success' | 'warning' | 'danger' | 'info' | 'neutral' {
  if (scanStatus === 'CLEARED') return 'success';
  if (scanStatus === 'PENDING_SCAN') return 'info';
  if (scanStatus === 'QUARANTINED_MALWARE' || scanStatus.startsWith('REJECTED_') || scanStatus === 'INTEGRITY_MISMATCH') {
    return 'danger';
  }
  return 'neutral';
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KiB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MiB`;
}

const MEDIA_COPY: Record<
  Locale,
  {
    eyebrow: string;
    heading: string;
    lead: string;
    refresh: string;
    tabAll: string;
    tabImages: string;
    tabDocs: string;
    tabVideos: string;
    emptyMsg: string;
  }
> = {
  en: {
    eyebrow: 'Rich Media Pipeline · Chunked Uploads, BlurHash & Doc Extractor',
    heading: 'Media library',
    lead: 'Upload images, PDFs/text documents, and bounded preview clips with SHA-256 verification, quarantine scanning, interactive focal points, and ALT descriptions.',
    refresh: 'Refresh',
    tabAll: 'All media',
    tabImages: 'Images',
    tabDocs: 'Documents',
    tabVideos: 'Video previews',
    emptyMsg: 'No media items yet. Drag and drop an image, document, or bounded preview video above to get started.',
  },
  hi: {
    eyebrow: 'मीडिया पाइपलाइन · चंक्ड अपलोड, BlurHash व दस्तावेज़ निष्कर्षण',
    heading: 'मीडिया लाइब्रेरी',
    lead: 'SHA-256 सत्यापन, क्वारंटाइन स्कैनिंग, फ़ोकल पॉइंट और ALT विवरण के साथ चित्र, PDF और पूर्वावलोकन क्लिप अपलोड करें।',
    refresh: 'ताज़ा करें',
    tabAll: 'सभी मीडिया',
    tabImages: 'चित्र',
    tabDocs: 'दस्तावेज़',
    tabVideos: 'वीडियो पूर्वावलोकन',
    emptyMsg: 'अभी कोई मीडिया आइटम नहीं है। शुरू करने के लिए ऊपर फ़ाइल ड्रॉप करें।',
  },
  te: {
    eyebrow: 'రిచ్ మీడియా పైప్‌లైన్ · చంక్డ్ అప్‌లోడ్‌లు, BlurHash & డాక్ ఎక్స్‌ట్రాక్టర్',
    heading: 'మీడియా లైబ్రరీ',
    lead: 'SHA-256 ధృవీకరణ, క్వారంటైన్ స్కానింగ్, ఫోకల్ పాయింట్లు మరియు ALT వివరాలతో చిత్రాలు, PDFలు అప్‌లోడ్ చేయండి.',
    refresh: 'రిఫ్రెష్',
    tabAll: 'అన్ని మీడియా',
    tabImages: 'చిత్రాలు',
    tabDocs: 'పత్రాలు',
    tabVideos: 'వీడియో ప్రివ్యూలు',
    emptyMsg: 'ఇంకా మీడియా అంశాలు లేవు. ప్రారంభించడానికి పైన ఫైల్‌ను డ్రాప్ చేయండి.',
  },
  ta: {
    eyebrow: 'ஊடகக் குழாய் · துண்டு பதிவேற்றம், BlurHash & ஆவணப் பிரிப்பு',
    heading: 'ஊடக நூலகம்',
    lead: 'SHA-256 சரிபார்ப்பு, தனிமைப்படுத்தல் சோதனை, குவியப் புள்ளிகள் மற்றும் ALT உரையுடன் படங்கள் மற்றும் PDFகளைப் பதிவேற்றவும்.',
    refresh: 'புதுப்பி',
    tabAll: 'அனைத்து ஊடகமும்',
    tabImages: 'படங்கள்',
    tabDocs: 'ஆவணங்கள்',
    tabVideos: 'வீடியோ முன்னோட்டங்கள்',
    emptyMsg: 'இன்னும் ஊடக உருப்படிகள் இல்லை. தொடங்க மேலே கோப்பை இடவும்.',
  },
};

export default function MediaLibraryPage() {
  const { account, realtimeStatus, addRealtimeListener } = useAuth();
  const { locale, t } = useI18n();
  const c = MEDIA_COPY[locale];
  const queryClient = useQueryClient();

  const [kindFilter, setKindFilter] = useState<'all' | 'image' | 'document' | 'video_preview'>('all');
  const [notice, setNotice] = useState<{ tone: 'info' | 'success' | 'warning' | 'danger'; text: string } | null>(null);
  const [editTarget, setEditTarget] = useState<MediaMetadataItem | null>(null);
  const [editAlt, setEditAlt] = useState('');
  const [editFocalX, setEditFocalX] = useState(0);
  const [editFocalY, setEditFocalY] = useState(0);
  const [busyId, setBusyId] = useState<string | null>(null);

  const listQueryKey = useMemo(
    () => ['media-library', account?.accountId ?? 'anon', kindFilter] as const,
    [account?.accountId, kindFilter],
  );

  const mediaQuery = useQuery<{ items: MediaMetadataItem[]; nextCursor: string | null }>({
    queryKey: listQueryKey,
    enabled: Boolean(account?.accountId),
    refetchInterval: (query) => {
      const list = query.state.data?.items ?? [];
      const hasPending = list.some(
        (m) => m.scanStatus === 'PENDING_SCAN' || m.processingStatus === 'QUEUED' || m.processingStatus === 'PROCESSING',
      );
      return hasPending ? 1500 : false;
    },
    queryFn: async () => {
      const qs = new URLSearchParams({ limit: '50' });
      if (kindFilter !== 'all') qs.set('kind', kindFilter);
      const res = await apiFetch<{ items?: MediaMetadataItem[]; nextCursor?: string | null }>(
        `media/list?${qs.toString()}`,
      );
      if (!res.ok) {
        throw new Error(formatApiError(res.error, res.status));
      }
      return {
        items: Array.isArray(res.data.items) ? res.data.items : [],
        nextCursor: res.data.nextCursor ?? null,
      };
    },
  });

  useEffect(() => {
    return addRealtimeListener((env: RealtimeEventEnvelope) => {
      if (env.event === 'media.queued' || env.event === 'media.updated' || env.event === 'media.processed') {
        void queryClient.invalidateQueries({ queryKey: ['media-library'] });
      }
    });
  }, [addRealtimeListener, queryClient]);

  const items = mediaQuery.data?.items ?? [];

  function handleUploaded(result: UploadedMediaResult) {
    setNotice({
      tone: 'info',
      text: `Uploaded "${result.filename}" (${result.scanStatus}). Quarantine scan and processing queued.`,
    });
    void queryClient.invalidateQueries({ queryKey: ['media-library'] });
  }

  function openEditDialog(item: MediaMetadataItem) {
    setEditTarget(item);
    setEditAlt(item.altText ?? '');
    setEditFocalX(typeof item.focalX === 'number' ? item.focalX : 0);
    setEditFocalY(typeof item.focalY === 'number' ? item.focalY : 0);
  }

  async function handleSaveMetadata(e: React.FormEvent) {
    e.preventDefault();
    if (!editTarget) return;
    setBusyId(editTarget.mediaId);
    setNotice(null);

    const res = await apiFetch<Record<string, unknown>>('media/metadata/update', {
      method: 'POST',
      body: {
        mediaId: editTarget.mediaId,
        altText: editAlt.trim(),
        focalX: editFocalX,
        focalY: editFocalY,
      },
    });
    setBusyId(null);

    if (!res.ok) {
      setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) });
      return;
    }

    setEditTarget(null);
    setNotice({ tone: 'success', text: 'ALT text and focal point updated.' });
    await queryClient.invalidateQueries({ queryKey: ['media-library'] });
  }

  async function handleDelete(item: MediaMetadataItem) {
    setBusyId(item.mediaId);
    setNotice(null);
    const res = await apiFetch('media/delete', {
      method: 'POST',
      body: { mediaId: item.mediaId },
    });
    setBusyId(null);

    if (!res.ok) {
      setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) });
      return;
    }

    setNotice({ tone: 'success', text: `Deleted "${item.filename}".` });
    await queryClient.invalidateQueries({ queryKey: ['media-library'] });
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
          <Badge tone={realtimeStatus === 'connected' ? 'success' : 'neutral'}>
            <Radio size={12} aria-hidden="true" /> {locale === 'en' ? `Realtime: ${realtimeStatus}` : `${t('liveSyncLabel')}: ${realtimeStatus}`}
          </Badge>
          <button
            type="button"
            className="mf-btn mf-btn-secondary mf-btn-sm"
            onClick={() => void mediaQuery.refetch()}
          >
            <RefreshCw size={14} aria-hidden="true" />
            <span>{c.refresh}</span>
          </button>
        </div>
      </div>

      {notice && <Alert tone={notice.tone}>{notice.text}</Alert>}
      {mediaQuery.error && <Alert tone="danger">{mediaQuery.error.message}</Alert>}

      <MediaUploader targetScope="media_library" onUploaded={handleUploaded} />

      <div className="mf-row-between">
        <div className="mf-tabs-list" role="group" aria-label="Filter media library by kind" style={{ marginBottom: 0 }}>
          {(
            [
              { id: 'all', label: c.tabAll },
              { id: 'image', label: c.tabImages },
              { id: 'document', label: c.tabDocs },
              { id: 'video_preview', label: c.tabVideos },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              className="mf-tab-trigger"
              data-state={kindFilter === tab.id ? 'active' : 'inactive'}
              aria-pressed={kindFilter === tab.id}
              onClick={() => setKindFilter(tab.id)}
            >
              {tab.label}
            </button>
          ))}
        </div>
        <span className="mf-muted">{items.length} item(s)</span>
      </div>

      {mediaQuery.isLoading ? (
        <div className="mf-card">
          <Skeleton count={4} label={t('loading')} />
        </div>
      ) : items.length === 0 ? (
        <EmptyState title={t('emptyTitle')} body={c.emptyMsg} />
      ) : (
        <div className="mf-media-grid" data-testid="media-library-grid">
          {items.map((item) => {
            const isCleared = item.scanStatus === 'CLEARED';
            const previewSrc = isCleared
              ? item.previewUrl || `/api/proxy/media/preview?mediaId=${encodeURIComponent(item.mediaId)}`
              : null;

            return (
              <article
                key={item.mediaId}
                className="mf-media-card"
                data-testid={`media-card-${item.mediaId}`}
              >
                <BlurHashPreview
                  blurhash={item.blurhash}
                  dominantColor={item.dominantColor}
                  previewUrl={previewSrc}
                  alt={item.altText || item.filename}
                  focalX={item.focalX}
                  focalY={item.focalY}
                  width={item.width}
                  height={item.height}
                  aspectRatio={item.aspectRatio}
                  mediaKind={item.mediaKind}
                  scanStatus={item.scanStatus}
                  processingStatus={item.processingStatus}
                  minHeight={160}
                  maxHeight={240}
                />

                <div className="mf-stack-sm" style={{ padding: '0.95rem 1rem', flex: 1 }}>
                  <div className="mf-row-between" style={{ gap: '0.4rem' }}>
                    <div className="mf-row" style={{ gap: '0.35rem', minWidth: 0 }}>
                      {item.mediaKind === 'image' ? (
                        <ImageIcon size={14} color="var(--mf-primary)" aria-hidden="true" />
                      ) : item.mediaKind === 'document' ? (
                        <FileText size={14} color="var(--mf-primary)" aria-hidden="true" />
                      ) : (
                        <Film size={14} color="var(--mf-primary)" aria-hidden="true" />
                      )}
                      <strong style={{ fontSize: '0.92rem', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {item.filename || 'Untitled media'}
                      </strong>
                    </div>
                    <Badge tone={scanBadgeTone(item.scanStatus)}>{item.scanStatus}</Badge>
                  </div>

                  <div className="mf-row" style={{ gap: '0.35rem' }}>
                    <Badge tone="neutral">{item.processingStatus}</Badge>
                    <Badge tone="neutral">{item.mimeType}</Badge>
                    <span className="mf-hint">{formatBytes(item.byteSize)}</span>
                  </div>

                  {item.processingError && (
                    <Alert tone="danger">{formatApiError(item.processingError, 400)}</Alert>
                  )}

                  <div className="mf-row" style={{ gap: '0.6rem', fontSize: '0.8rem' }}>
                    {item.dominantColor && (
                      <span className="mf-row" style={{ gap: '0.3rem' }}>
                        <span
                          className="mf-color-swatch"
                          style={{ backgroundColor: item.dominantColor }}
                          aria-hidden="true"
                        />
                        <span className="mf-mono mf-muted">{item.dominantColor}</span>
                      </span>
                    )}
                    {item.width && item.height && (
                      <span className="mf-muted">
                        {item.width} × {item.height} px
                      </span>
                    )}
                    {item.durationMs !== null && (
                      <span className="mf-muted">
                        {(item.durationMs / 1000).toFixed(1)}s
                        {item.videoCodec ? ` · ${item.videoCodec}` : ''}
                        {item.frameRate ? ` · ${item.frameRate} fps` : ''}
                      </span>
                    )}
                  </div>

                  <div className="mf-hint" style={{ fontSize: '0.8rem' }}>
                    <strong>ALT:</strong> {item.altText ? item.altText : <em>None set</em>} ·{' '}
                    <span className="mf-mono">
                      Focus ({Number(item.focalX ?? 0).toFixed(2)}, {Number(item.focalY ?? 0).toFixed(2)})
                    </span>
                  </div>

                  {(item.mediaKind === 'document' || item.extractionStatus === 'EXTRACTED') && (
                    <div
                      className="mf-doc-preview"
                      data-testid={`doc-extract-${item.mediaId}`}
                    >
                      <div className="mf-row-between" style={{ marginBottom: '0.3rem' }}>
                        <strong style={{ fontSize: '0.78rem' }}>Extracted document text</strong>
                        <div className="mf-row" style={{ gap: '0.3rem' }}>
                          <Badge tone={item.extractionStatus === 'EXTRACTED' ? 'success' : 'neutral'}>
                            {item.extractionStatus}
                          </Badge>
                          {item.pageCount !== null && item.pageCount !== undefined && (
                            <Badge tone="neutral">{item.pageCount} page(s)</Badge>
                          )}
                        </div>
                      </div>
                      <p className="mf-muted" style={{ margin: 0, fontSize: '0.8rem', whiteSpace: 'pre-wrap' }}>
                        {item.extractedText || item.extractedTextPreview || 'No text extracted yet.'}
                      </p>
                    </div>
                  )}

                  <div style={{ flex: 1 }} />

                  <div className="mf-row-between" style={{ paddingTop: '0.5rem', borderTop: '1px solid var(--mf-border)' }}>
                    <button
                      type="button"
                      className="mf-btn mf-btn-secondary mf-btn-sm"
                      disabled={busyId === item.mediaId}
                      onClick={() => openEditDialog(item)}
                    >
                      <Edit3 size={13} aria-hidden="true" />
                      <span>Edit ALT &amp; focus</span>
                    </button>
                    <button
                      type="button"
                      className="mf-btn mf-btn-ghost mf-btn-sm"
                      disabled={busyId === item.mediaId}
                      aria-label={`Delete ${item.filename}`}
                      onClick={() => void handleDelete(item)}
                    >
                      <Trash2 size={13} aria-hidden="true" />
                      <span>Delete</span>
                    </button>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}

      <Dialog open={Boolean(editTarget)} onOpenChange={(open) => { if (!open) setEditTarget(null); }}>
        <DialogContent
          title="Edit ALT text & focal point"
          description={editTarget ? `Updating metadata for ${editTarget.filename}` : undefined}
        >
          {editTarget && (
            <form className="mf-stack" onSubmit={(e) => void handleSaveMetadata(e)}>
              <Field
                htmlFor="edit-media-alt"
                label="ALT text description"
                badge={<span className="mf-hint">{editAlt.length} / 2000</span>}
              >
                <textarea
                  id="edit-media-alt"
                  className="mf-textarea"
                  maxLength={2000}
                  value={editAlt}
                  onChange={(e) => setEditAlt(e.target.value)}
                  placeholder="Describe this media item for screen readers…"
                />
              </Field>

              <FocalPointPicker
                focalX={editFocalX}
                focalY={editFocalY}
                onChange={(x, y) => {
                  setEditFocalX(x);
                  setEditFocalY(y);
                }}
                previewSrc={
                  editTarget.scanStatus === 'CLEARED'
                    ? editTarget.previewUrl || `/api/proxy/media/preview?mediaId=${encodeURIComponent(editTarget.mediaId)}`
                    : null
                }
                blurhash={editTarget.blurhash}
                dominantColor={editTarget.dominantColor}
                altText={editAlt || editTarget.filename}
                idPrefix="edit-modal-focal"
              />

              <div className="mf-row-between">
                <button
                  type="button"
                  className="mf-btn mf-btn-ghost"
                  onClick={() => setEditTarget(null)}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="mf-btn mf-btn-primary"
                  disabled={busyId === editTarget.mediaId}
                >
                  {busyId === editTarget.mediaId ? 'Saving…' : 'Save metadata'}
                </button>
              </div>
            </form>
          )}
        </DialogContent>
      </Dialog>
    </div>
    </ErrorBoundary>
  );
}
