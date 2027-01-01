'use client';

import { Crosshair, RotateCcw } from 'lucide-react';
import { useCallback, useId, useRef, useState, type KeyboardEvent, type PointerEvent as ReactPointerEvent } from 'react';
import { useI18n, type Locale } from '../lib/i18n';
import { BlurHashPreview, clampFocalCoord, computeObjectPosition } from './blurhash-preview';

export interface FocalPointPickerProps {
  focalX: number;
  focalY: number;
  onChange: (focalX: number, focalY: number) => void;
  previewSrc?: string | null;
  blurhash?: string | null;
  dominantColor?: string | null;
  altText?: string;
  disabled?: boolean;
  idPrefix?: string;
}

function roundCoord(val: number): number {
  return Math.round(clampFocalCoord(val) * 100) / 100;
}

function formatCoord(val: number): string {
  const n = roundCoord(val);
  return `${n >= 0 ? '+' : ''}${n.toFixed(2)}`;
}

const FOCAL_COPY: Record<Locale, { focalPoint: string; resetCenter: string }> = {
  en: { focalPoint: 'Focal point', resetCenter: 'Reset center' },
  hi: { focalPoint: 'फ़ोकल पॉइंट', resetCenter: 'केंद्र रीसेट करें' },
  te: { focalPoint: 'ఫోకల్ పాయింట్', resetCenter: 'మధ్యకు రీసెట్ చేయి' },
  ta: { focalPoint: 'குவியப் புள்ளி', resetCenter: 'மையத்தை மீட்டமை' },
};

export function FocalPointPicker({
  focalX,
  focalY,
  onChange,
  previewSrc,
  blurhash,
  dominantColor,
  altText = 'Focal point preview',
  disabled = false,
  idPrefix,
}: FocalPointPickerProps) {
  const { locale } = useI18n();
  const c = FOCAL_COPY[locale];
  const autoId = useId();
  const prefix = idPrefix ?? `focal-${autoId}`;
  const stageRef = useRef<HTMLDivElement | null>(null);
  const [dragging, setDragging] = useState(false);

  const safeX = roundCoord(focalX);
  const safeY = roundCoord(focalY);
  const leftPct = ((safeX + 1) / 2) * 100;
  const topPct = ((1 - safeY) / 2) * 100;
  const objectPosition = computeObjectPosition(safeX, safeY);

  const updateFromClientCoords = useCallback(
    (clientX: number, clientY: number) => {
      if (disabled) return;
      const el = stageRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      const nx = ((clientX - rect.left) / rect.width) * 2 - 1;
      const ny = 1 - ((clientY - rect.top) / rect.height) * 2;
      onChange(roundCoord(nx), roundCoord(ny));
    },
    [disabled, onChange],
  );

  function handlePointerDown(e: ReactPointerEvent<HTMLDivElement>) {
    if (disabled) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    setDragging(true);
    updateFromClientCoords(e.clientX, e.clientY);
  }

  function handlePointerMove(e: ReactPointerEvent<HTMLDivElement>) {
    if (!dragging || disabled) return;
    updateFromClientCoords(e.clientX, e.clientY);
  }

  function handlePointerUp(e: ReactPointerEvent<HTMLDivElement>) {
    if (!dragging) return;
    setDragging(false);
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // Ignore if capture was already released
    }
  }

  function handleStageKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    if (disabled) return;
    const step = e.shiftKey ? 0.2 : 0.05;
    if (e.key === 'ArrowLeft') {
      e.preventDefault();
      onChange(roundCoord(safeX - step), safeY);
    } else if (e.key === 'ArrowRight') {
      e.preventDefault();
      onChange(roundCoord(safeX + step), safeY);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      onChange(safeX, roundCoord(safeY + step));
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      onChange(safeX, roundCoord(safeY - step));
    } else if (e.key === 'Home' || e.key === '0') {
      e.preventDefault();
      onChange(0, 0);
    }
  }

  return (
    <div className="mf-stack-sm" data-testid="focal-point-picker">
      <div className="mf-row-between">
        <div className="mf-row" style={{ gap: '0.4rem' }}>
          <Crosshair size={14} aria-hidden="true" />
          <strong style={{ fontSize: '0.86rem' }}>{c.focalPoint}</strong>
          <span className="mf-mono mf-muted" data-testid="focal-coords">
            X: {formatCoord(safeX)}, Y: {formatCoord(safeY)}
          </span>
        </div>
        <button
          type="button"
          className="mf-btn mf-btn-ghost mf-btn-sm"
          disabled={disabled || (safeX === 0 && safeY === 0)}
          onClick={() => onChange(0, 0)}
        >
          <RotateCcw size={13} />
          <span>{c.resetCenter}</span>
        </button>
      </div>

      <div className="mf-focal-layout">
        <div
          ref={stageRef}
          tabIndex={disabled ? -1 : 0}
          role="group"
          aria-label={`Focal point target. Current X ${formatCoord(safeX)}, Y ${formatCoord(safeY)}. Use arrow keys to nudge or click to place.`}
          className="mf-focal-stage"
          data-dragging={dragging ? 'true' : 'false'}
          data-testid="focal-point-stage"
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={() => setDragging(false)}
          onKeyDown={handleStageKeyDown}
        >
          <BlurHashPreview
            blurhash={blurhash}
            dominantColor={dominantColor}
            previewUrl={previewSrc}
            alt={altText}
            focalX={safeX}
            focalY={safeY}
            minHeight={160}
            maxHeight={220}
          />
          <div
            className="mf-focal-crosshair"
            aria-hidden="true"
            style={{ left: `${leftPct}%`, top: `${topPct}%` }}
          />
        </div>

        <div className="mf-stack-sm" style={{ minWidth: 0 }}>
          <div className="mf-focal-sliders">
            <div className="mf-field">
              <div className="mf-label">
                <label htmlFor={`${prefix}-x`}>Horizontal X</label>
                <span className="mf-mono mf-hint">{formatCoord(safeX)}</span>
              </div>
              <input
                id={`${prefix}-x`}
                type="range"
                min={-1}
                max={1}
                step={0.05}
                value={safeX}
                disabled={disabled}
                aria-label="Horizontal focal point"
                aria-valuemin={-1}
                aria-valuemax={1}
                aria-valuenow={safeX}
                onChange={(e) => onChange(roundCoord(Number(e.target.value)), safeY)}
              />
            </div>

            <div className="mf-field">
              <div className="mf-label">
                <label htmlFor={`${prefix}-y`}>Vertical Y</label>
                <span className="mf-mono mf-hint">{formatCoord(safeY)}</span>
              </div>
              <input
                id={`${prefix}-y`}
                type="range"
                min={-1}
                max={1}
                step={0.05}
                value={safeY}
                disabled={disabled}
                aria-label="Vertical focal point"
                aria-valuemin={-1}
                aria-valuemax={1}
                aria-valuenow={safeY}
                onChange={(e) => onChange(safeX, roundCoord(Number(e.target.value)))}
              />
            </div>
          </div>

          <div className="mf-focal-preview-row" aria-label="Cropped aspect ratio previews">
            <div className="mf-focal-thumb-wrap">
              <span className="mf-hint">16:9 crop</span>
              <div
                className="mf-focal-thumb"
                style={{
                  aspectRatio: '16 / 9',
                  backgroundColor: dominantColor || '#e9ecef',
                }}
              >
                {previewSrc ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={previewSrc}
                    alt={`${altText} 16:9 crop`}
                    loading="lazy"
                    decoding="async"
                    width={320}
                    height={180}
                    style={{ width: '100%', height: '100%', objectFit: 'cover', objectPosition }}
                  />
                ) : (
                  <div
                    className="mf-focal-marker-mini"
                    style={{ left: `${leftPct}%`, top: `${topPct}%` }}
                  />
                )}
              </div>
            </div>

            <div className="mf-focal-thumb-wrap">
              <span className="mf-hint">1:1 crop</span>
              <div
                className="mf-focal-thumb"
                style={{
                  aspectRatio: '1 / 1',
                  backgroundColor: dominantColor || '#e9ecef',
                }}
              >
                {previewSrc ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={previewSrc}
                    alt={`${altText} 1:1 crop`}
                    loading="lazy"
                    decoding="async"
                    width={180}
                    height={180}
                    style={{ width: '100%', height: '100%', objectFit: 'cover', objectPosition }}
                  />
                ) : (
                  <div
                    className="mf-focal-marker-mini"
                    style={{ left: `${leftPct}%`, top: `${topPct}%` }}
                  />
                )}
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
