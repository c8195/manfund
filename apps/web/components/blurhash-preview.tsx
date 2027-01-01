'use client';

import { FileText, Film, ShieldAlert, ShieldCheck } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { decodeBlurHash, isValidBlurHash } from '../../../packages/uploads/blurhash.mjs';
import { useI18n, type Locale } from '../lib/i18n';

const HEX_COLOR_RE = /^#[0-9a-f]{6}$/i;

export function clampFocalCoord(value: number | null | undefined): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return 0;
  return Math.max(-1, Math.min(1, value));
}

export function computeObjectPosition(focalX = 0, focalY = 0): string {
  const x = clampFocalCoord(focalX);
  const y = clampFocalCoord(focalY);
  const pctX = (((x + 1) / 2) * 100).toFixed(2);
  const pctY = (((1 - y) / 2) * 100).toFixed(2);
  return `${pctX}% ${pctY}%`;
}

export interface BlurHashPreviewProps {
  blurhash?: string | null;
  dominantColor?: string | null;
  previewUrl?: string | null;
  alt: string;
  focalX?: number;
  focalY?: number;
  width?: number | null;
  height?: number | null;
  aspectRatio?: number | null;
  mediaKind?: string | null;
  scanStatus?: string | null;
  processingStatus?: string | null;
  className?: string;
  minHeight?: number;
  maxHeight?: number;
  testId?: string;
}

const BLURHASH_COPY: Record<Locale, { docCleared: string; vidCleared: string; imgCleared: string }> = {
  en: {
    docCleared: 'Document cleared',
    vidCleared: 'Video preview cleared',
    imgCleared: 'Cleared preview',
  },
  hi: {
    docCleared: 'दस्तावेज़ सत्यापित',
    vidCleared: 'वीडियो पूर्वावलोकन सत्यापित',
    imgCleared: 'सत्यापित पूर्वावलोकन',
  },
  te: {
    docCleared: 'పత్రం ఆమోదించబడింది',
    vidCleared: 'వీడియో ప్రివ్యూ ఆమోదించబడింది',
    imgCleared: 'ఆమోదించబడిన ప్రివ్యూ',
  },
  ta: {
    docCleared: 'ஆவணம் அனுமதிக்கப்பட்டது',
    vidCleared: 'வீடியோ முன்னோட்டம் அனுமதிக்கப்பட்டது',
    imgCleared: 'அனுமதிக்கப்பட்ட முன்னோட்டம்',
  },
};

export function BlurHashPreview({
  blurhash,
  dominantColor,
  previewUrl,
  alt,
  focalX = 0,
  focalY = 0,
  width,
  height,
  aspectRatio,
  mediaKind,
  scanStatus,
  processingStatus,
  className = '',
  minHeight = 140,
  maxHeight = 280,
  testId,
}: BlurHashPreviewProps) {
  const { locale } = useI18n();
  const c = BLURHASH_COPY[locale];
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [imgLoaded, setImgLoaded] = useState(false);
  const [imgError, setImgError] = useState(false);

  const safeColor = dominantColor && HEX_COLOR_RE.test(dominantColor) ? dominantColor : '#e9ecef';
  const validHash = isValidBlurHash(blurhash);
  const objectPosition = computeObjectPosition(focalX, focalY);

  useEffect(() => {
    setImgLoaded(false);
    setImgError(false);
  }, [previewUrl]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !validHash || !blurhash) return;
    try {
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      const w = 32;
      const h = 32;
      const pixels = decodeBlurHash(blurhash, w, h);
      const imgData = ctx.createImageData(w, h);
      imgData.data.set(pixels);
      ctx.putImageData(imgData, 0, 0);
    } catch {
      // Fall back gracefully to dominantColor background
    }
  }, [blurhash, validHash]);

  const computedRatio =
    aspectRatio && aspectRatio > 0
      ? aspectRatio
      : width && height && width > 0 && height > 0
        ? width / height
        : undefined;

  const isQuarantinedOrRejected =
    scanStatus === 'QUARANTINED_MALWARE' ||
    scanStatus === 'INTEGRITY_MISMATCH' ||
    Boolean(scanStatus && scanStatus.startsWith('REJECTED_'));

  const showImg = Boolean(previewUrl) && !imgError && !isQuarantinedOrRejected;

  return (
    <div
      className={`mf-blurhash-wrap ${className}`}
      data-testid={testId}
      data-dominant-color={safeColor}
      data-blurhash={validHash ? blurhash : undefined}
      style={{
        backgroundColor: safeColor,
        minHeight,
        maxHeight,
        aspectRatio: computedRatio ? String(computedRatio) : undefined,
      }}
    >
      {validHash && (
        <canvas
          ref={canvasRef}
          width={32}
          height={32}
          aria-hidden="true"
          className="mf-blurhash-canvas"
          data-testid="blurhash-canvas"
        />
      )}

      {showImg ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={previewUrl!}
          alt={alt}
          className="mf-blurhash-img"
          loading="lazy"
          decoding="async"
          width={width ?? 800}
          height={height ?? 450}
          data-loaded={imgLoaded ? 'true' : 'false'}
          style={{
            objectPosition,
            ...(computedRatio ? { aspectRatio: String(computedRatio) } : {}),
          }}
          onLoad={() => setImgLoaded(true)}
          onError={() => setImgError(true)}
        />
      ) : (
        <div className="mf-blurhash-fallback">
          {isQuarantinedOrRejected ? (
            <>
              <ShieldAlert size={22} color="var(--mf-danger)" aria-hidden="true" />
              <span className="mf-blurhash-status-pill" data-tone="danger">
                Blocked: {scanStatus}
              </span>
            </>
          ) : mediaKind === 'document' ? (
            <>
              <FileText size={22} color="var(--mf-ink)" aria-hidden="true" />
              <span className="mf-blurhash-status-pill">
                {processingStatus === 'COMPLETE' ? c.docCleared : `Processing (${scanStatus ?? 'PENDING_SCAN'})`}
              </span>
            </>
          ) : mediaKind === 'video_preview' ? (
            <>
              <Film size={22} color="var(--mf-ink)" aria-hidden="true" />
              <span className="mf-blurhash-status-pill">
                {processingStatus === 'COMPLETE' ? c.vidCleared : `Processing (${scanStatus ?? 'PENDING_SCAN'})`}
              </span>
            </>
          ) : (
            <>
              <ShieldCheck size={20} color="var(--mf-primary)" aria-hidden="true" />
              <span className="mf-blurhash-status-pill">
                {scanStatus === 'CLEARED' ? c.imgCleared : `Quarantine scan (${scanStatus ?? 'PENDING_SCAN'})`}
              </span>
            </>
          )}
        </div>
      )}
    </div>
  );
}
