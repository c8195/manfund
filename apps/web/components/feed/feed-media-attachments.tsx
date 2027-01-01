'use client';

import { ExternalLink, FileImage, FileText, ShieldCheck } from 'lucide-react';
import { BlurHashPreview } from '../blurhash-preview';
import { Badge } from '../ui';
import { toSafeExternalUrl, type FeedPostAttachment } from './types';

export function FeedMediaAttachments({
  imageAttachments,
  linkAttachments,
  hasPromotedGallery,
}: {
  imageAttachments: FeedPostAttachment[];
  linkAttachments: FeedPostAttachment[];
  hasPromotedGallery: boolean;
}) {
  return (
    <>
      {imageAttachments.length > 0 && (
        <div className="mf-stack-sm">
          {hasPromotedGallery && (
            <div className="mf-row" style={{ gap: '0.35rem' }}>
              <Badge tone="info">
                <FileImage size={12} />
                Gallery ({imageAttachments.length} items)
              </Badge>
            </div>
          )}
          <div
            className="mf-gallery-grid"
            data-count={String(Math.min(imageAttachments.length, 4))}
            data-promoted={hasPromotedGallery ? 'true' : 'false'}
          >
            {imageAttachments.map((att) => {
              const isRichMedia = Boolean(
                att.mediaId || att.blurhash || att.dominantColor || att.mediaKind,
              );
              const clearedUrl =
                att.previewDataUrl ||
                (att.mediaId && att.scanStatus === 'CLEARED'
                  ? `/api/proxy/media/preview?mediaId=${encodeURIComponent(att.mediaId)}`
                  : null);

              return (
                <div key={att.id || att.sortOrder} className="mf-gallery-tile">
                  <div className="mf-gallery-img-wrap">
                    {isRichMedia ? (
                      <BlurHashPreview
                        blurhash={att.blurhash}
                        dominantColor={att.dominantColor}
                        previewUrl={clearedUrl}
                        alt={att.altText || 'Gallery media attachment'}
                        focalX={att.focalX ?? 0}
                        focalY={att.focalY ?? 0}
                        width={att.width}
                        height={att.height}
                        aspectRatio={att.aspectRatio}
                        mediaKind={att.mediaKind}
                        scanStatus={att.scanStatus}
                        processingStatus={att.processingStatus}
                        minHeight={130}
                        maxHeight={260}
                      />
                    ) : clearedUrl ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={clearedUrl}
                        alt={att.altText || 'Gallery image attachment'}
                        className="mf-gallery-img"
                        loading="lazy"
                        decoding="async"
                        width={att.width ?? 800}
                        height={att.height ?? 450}
                        style={{ aspectRatio: `${att.width ?? 800} / ${att.height ?? 450}` }}
                      />
                    ) : (
                      <div className="mf-stack-sm" style={{ alignItems: 'center', padding: '1rem', textAlign: 'center' }}>
                        <ShieldCheck size={20} color="var(--mf-primary)" />
                        <span className="mf-hint">
                          {att.scanStatus === 'CLEAN' || att.scanStatus === 'CLEARED'
                            ? 'Cleared image attachment'
                            : `In scan quarantine (${att.scanStatus ?? 'PENDING_SCAN'})`}
                        </span>
                      </div>
                    )}
                  </div>
                  {att.extractionStatus === 'EXTRACTED' && (
                    <div className="mf-gallery-alt-bar" data-testid={`att-doc-badge-${att.id || att.sortOrder}`}>
                      <Badge tone="info">
                        <FileText size={11} />
                        Doc extracted
                      </Badge>
                      {att.extractedTextPreview && (
                        <span className="mf-muted" style={{ fontSize: '0.75rem' }}>
                          {att.extractedTextPreview}
                        </span>
                      )}
                    </div>
                  )}
                  {att.altText && (
                    <div className="mf-gallery-alt-bar">
                      <Badge tone="neutral">ALT</Badge>
                      <span>{att.altText}</span>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {linkAttachments.length > 0 && (
        <div className="mf-stack-sm">
          {linkAttachments.map((att) => {
            const safeLinkUrl = toSafeExternalUrl(att.url, false);
            return safeLinkUrl ? (
              <a
                key={att.id || att.sortOrder}
                href={safeLinkUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="mf-link-card"
              >
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontWeight: 600, fontSize: '0.88rem', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {att.url}
                  </div>
                  {att.altText && <div className="mf-hint">{att.altText}</div>}
                </div>
                <ExternalLink size={15} style={{ flexShrink: 0 }} />
              </a>
            ) : (
              <div key={att.id || att.sortOrder} className="mf-link-card">
                <div style={{ minWidth: 0 }}>
                  <span style={{ display: 'block', fontWeight: 600, fontSize: '0.88rem', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {att.url}
                  </span>
                  {att.altText && <div className="mf-hint">{att.altText}</div>}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </>
  );
}
