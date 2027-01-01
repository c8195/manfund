'use client';

import {
  FileText,
  Film,
  Image as ImageIcon,
  Pause,
  Play,
  RefreshCw,
  ShieldAlert,
  UploadCloud,
  XCircle,
} from 'lucide-react';
import { useEffect, useId, useRef, useState, type DragEvent } from 'react';
import { apiFetch, formatApiError } from '../lib/api';
import { useI18n, type Locale } from '../lib/i18n';
import { FocalPointPicker } from './focal-point-picker';
import { Alert, Badge, Disclosure, Field } from './ui';

export interface UploadedMediaResult {
  mediaId: string;
  sessionId: string;
  filename: string;
  mimeType: string;
  mediaKind: 'image' | 'document' | 'video_preview';
  altText: string;
  focalX: number;
  focalY: number;
  scanStatus: string;
  processingStatus: string;
  sha256: string;
}

export interface MediaUploaderProps {
  targetScope?: 'media_library' | 'feed' | 'article' | 'portfolio';
  defaultChunkSize?: number;
  compact?: boolean;
  onUploaded?: (result: UploadedMediaResult) => void;
}

type UploadPhase = 'idle' | 'hashing' | 'uploading' | 'paused' | 'assembling' | 'done' | 'error';

const DISABLED_MIME_SET = new Set([
  'image/heic',
  'image/heif',
  'image/heic-sequence',
  'image/heif-sequence',
  'image/avif',
  'image/avif-sequence',
]);

const EXT_TO_MIME: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  pdf: 'application/pdf',
  txt: 'text/plain',
  md: 'text/markdown',
  markdown: 'text/markdown',
  csv: 'text/csv',
  json: 'application/json',
  mp4: 'video/mp4',
  mov: 'video/quicktime',
  webm: 'video/webm',
};

const MIME_TO_KIND: Record<string, 'image' | 'document' | 'video_preview'> = {
  'image/png': 'image',
  'image/jpeg': 'image',
  'image/gif': 'image',
  'image/webp': 'image',
  'application/pdf': 'document',
  'text/plain': 'document',
  'text/markdown': 'document',
  'text/x-markdown': 'document',
  'text/csv': 'document',
  'application/json': 'document',
  'video/mp4': 'video_preview',
  'video/quicktime': 'video_preview',
  'video/webm': 'video_preview',
};

function inferMimeAndKind(file: File): {
  mimeType: string;
  mediaKind: 'image' | 'document' | 'video_preview';
} | { errorCode: string } {
  const rawType = (file.type || '').split(';')[0].trim().toLowerCase();
  const ext = file.name.split('.').pop()?.toLowerCase() ?? '';

  if (DISABLED_MIME_SET.has(rawType) || ext === 'heic' || ext === 'heif' || ext === 'avif') {
    return { errorCode: 'UNSUPPORTED_MEDIA_FORMAT_DISABLED' };
  }

  let mimeType = rawType === 'text/x-markdown' ? 'text/markdown' : rawType;
  if (!mimeType || !MIME_TO_KIND[mimeType]) {
    mimeType = EXT_TO_MIME[ext] ?? mimeType;
  }

  const mediaKind = MIME_TO_KIND[mimeType];
  if (!mediaKind) {
    return { errorCode: 'UNSUPPORTED_MEDIA_TYPE' };
  }
  return { mimeType, mediaKind };
}

async function sha256Hex(buffer: ArrayBuffer): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', buffer);
  const bytes = new Uint8Array(digest);
  let hex = '';
  for (let i = 0; i < bytes.length; i += 1) {
    hex += bytes[i].toString(16).padStart(2, '0');
  }
  return hex;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KiB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MiB`;
}

const UPLOADER_COPY: Record<
  Locale,
  {
    pause: string;
    resume: string;
    retryChunks: string;
    abort: string;
    uploadScan: string;
  }
> = {
  en: {
    pause: 'Pause',
    resume: 'Resume upload',
    retryChunks: 'Retry missing chunks',
    abort: 'Abort',
    uploadScan: 'Upload & scan',
  },
  hi: {
    pause: 'रोकें',
    resume: 'अपलोड फिर शुरू करें',
    retryChunks: 'छूटे हुए चंक पुनः प्रयास करें',
    abort: 'रद्द करें',
    uploadScan: 'अपलोड व स्कैन करें',
  },
  te: {
    pause: 'పాజ్',
    resume: 'అప్‌లోడ్ కొనసాగించు',
    retryChunks: 'తప్పిన చంక్‌లను మళ్ళీ ప్రయత్నించు',
    abort: 'రద్దు చేయి',
    uploadScan: 'అప్‌లోడ్ & స్కాన్',
  },
  ta: {
    pause: 'இடைநிறுத்து',
    resume: 'பதிவேற்றத்தைத் தொடர்',
    retryChunks: 'விடுபட்ட துண்டுகளை மீண்டும் முயற்சி செய்',
    abort: 'கைவிடு',
    uploadScan: 'பதிவேற்றிச் சரிபார்',
  },
};

export function MediaUploader({
  targetScope = 'media_library',
  defaultChunkSize = 262_144,
  compact = false,
  onUploaded,
}: MediaUploaderProps) {
  const { locale } = useI18n();
  const c = UPLOADER_COPY[locale];
  const inputId = useId();
  const altId = useId();
  const chunkSelectId = useId();
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const pausedRef = useRef(false);

  const [dragActive, setDragActive] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [fileInfo, setFileInfo] = useState<{ mimeType: string; mediaKind: 'image' | 'document' | 'video_preview' } | null>(null);
  const [objectPreviewUrl, setObjectPreviewUrl] = useState<string | null>(null);

  const [altText, setAltText] = useState('');
  const [focalX, setFocalX] = useState(0);
  const [focalY, setFocalY] = useState(0);
  const [chunkSize, setChunkSize] = useState<number>(defaultChunkSize);

  const [phase, setPhase] = useState<UploadPhase>('idle');
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [totalChunks, setTotalChunks] = useState(0);
  const [uploadedChunksCount, setUploadedChunksCount] = useState(0);
  const [receivedBytes, setReceivedBytes] = useState(0);
  const [fullSha256, setFullSha256] = useState<string | null>(null);

  const [error, setError] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  useEffect(() => {
    if (!file || fileInfo?.mediaKind !== 'image') {
      setObjectPreviewUrl(null);
      return;
    }
    const url = URL.createObjectURL(file);
    setObjectPreviewUrl(url);
    return () => {
      URL.revokeObjectURL(url);
    };
  }, [file, fileInfo?.mediaKind]);

  function resetUploadState() {
    pausedRef.current = false;
    setPhase('idle');
    setSessionId(null);
    setTotalChunks(0);
    setUploadedChunksCount(0);
    setReceivedBytes(0);
    setFullSha256(null);
  }

  function handleSelectFile(nextFile: File | null) {
    setError(null);
    setStatusMessage(null);
    resetUploadState();

    if (!nextFile) {
      setFile(null);
      setFileInfo(null);
      return;
    }

    const inferred = inferMimeAndKind(nextFile);
    if ('errorCode' in inferred) {
      setFile(null);
      setFileInfo(null);
      setError(formatApiError(inferred.errorCode, 400));
      return;
    }

    const maxBytes = inferred.mediaKind === 'video_preview' ? 8_388_608 : 10_485_760;
    if (nextFile.size <= 0 || nextFile.size > maxBytes) {
      setFile(null);
      setFileInfo(null);
      setError(
        inferred.mediaKind === 'video_preview'
          ? formatApiError('REJECTED_VIDEO_BOUNDS', 400)
          : formatApiError('INVALID_FILE_SIZE', 400),
      );
      return;
    }

    setFile(nextFile);
    setFileInfo(inferred);
    if (!altText.trim()) {
      const cleanDefault = nextFile.name.replace(/\.[^.]+$/, '').replace(/[-_]+/g, ' ').trim();
      setAltText(cleanDefault);
    }
  }

  function handleDrop(e: DragEvent<HTMLDivElement>) {
    e.preventDefault();
    e.stopPropagation();
    setDragActive(false);
    const dropped = e.dataTransfer?.files?.[0] ?? null;
    handleSelectFile(dropped);
  }

  async function runChunkLoop(activeSessionId: string, activeFile: File, expectedChunks: number, activeChunkSize: number, startMissingIndices?: number[]) {
    pausedRef.current = false;
    setPhase('uploading');
    setError(null);

    const indices =
      startMissingIndices ??
      Array.from({ length: expectedChunks }, (_, i) => i);

    let completedCount = expectedChunks - indices.length;
    setUploadedChunksCount(completedCount);

    for (const chunkIndex of indices) {
      if (pausedRef.current) {
        setPhase('paused');
        setStatusMessage(`Upload paused at chunk ${completedCount} of ${expectedChunks}. Click Resume to continue.`);
        return;
      }

      const start = chunkIndex * activeChunkSize;
      const end = Math.min(activeFile.size, start + activeChunkSize);
      const sliceBuffer = await activeFile.slice(start, end).arrayBuffer();
      const chunkSha256 = await sha256Hex(sliceBuffer);

      const qs = new URLSearchParams({
        sessionId: activeSessionId,
        chunkIndex: String(chunkIndex),
        chunkSha256,
      });

      const res = await fetch(`/api/proxy/media/uploads/chunk?${qs.toString()}`, {
        method: 'POST',
        credentials: 'same-origin',
        headers: {
          'content-type': 'application/octet-stream',
          'x-mf-csrf': '1',
        },
        body: sliceBuffer,
        cache: 'no-store',
        signal: AbortSignal.timeout(15_000),
      });

      const json = (await res.json().catch(() => ({}))) as {
        error?: string;
        receivedBytes?: number;
      };

      if (!res.ok) {
        setPhase('error');
        setError(formatApiError(json.error, res.status));
        return;
      }

      completedCount += 1;
      setUploadedChunksCount(completedCount);
      setReceivedBytes(typeof json.receivedBytes === 'number' ? json.receivedBytes : end);
    }

    if (pausedRef.current) {
      setPhase('paused');
      setStatusMessage(`Upload paused at chunk ${completedCount} of ${expectedChunks}. Click Resume to continue.`);
      return;
    }

    setPhase('assembling');
    setStatusMessage('Verifying SHA-256 and queuing quarantine scan…');

    const assembleRes = await apiFetch<{
      ok?: boolean;
      sessionId?: string;
      mediaId?: string;
      scanStatus?: string;
      processingStatus?: string;
      sha256?: string;
    }>('media/uploads/assemble', {
      method: 'POST',
      body: { sessionId: activeSessionId },
      timeoutMs: 15_000,
    });

    if (!assembleRes.ok || !assembleRes.data.mediaId) {
      setPhase('error');
      setError(formatApiError(assembleRes.error, assembleRes.status));
      return;
    }

    setPhase('done');
    setStatusMessage(`Queued for scan (${assembleRes.data.scanStatus ?? 'PENDING_SCAN'}).`);
    const result: UploadedMediaResult = {
      mediaId: assembleRes.data.mediaId,
      sessionId: activeSessionId,
      filename: activeFile.name,
      mimeType: fileInfo?.mimeType ?? 'application/octet-stream',
      mediaKind: fileInfo?.mediaKind ?? 'image',
      altText: altText.trim(),
      focalX,
      focalY,
      scanStatus: assembleRes.data.scanStatus ?? 'PENDING_SCAN',
      processingStatus: assembleRes.data.processingStatus ?? 'QUEUED',
      sha256: assembleRes.data.sha256 ?? fullSha256 ?? '',
    };
    onUploaded?.(result);
  }

  async function handleStartUpload() {
    if (!file || !fileInfo) {
      setError('Select a supported file to upload.');
      return;
    }
    setError(null);
    setStatusMessage('Computing SHA-256 checksums…');
    setPhase('hashing');

    try {
      const fullBuf = await file.arrayBuffer();
      const digestHex = await sha256Hex(fullBuf);
      setFullSha256(digestHex);

      const safeChunkSize = Math.max(1024, Math.min(4_194_304, chunkSize));
      const initRes = await apiFetch<{
        sessionId?: string;
        totalChunks?: number;
        chunkSize?: number;
      }>('media/uploads/init', {
        method: 'POST',
        body: {
          filename: file.name,
          mimeType: fileInfo.mimeType,
          totalBytes: file.size,
          expectedSha256: digestHex,
          chunkSize: safeChunkSize,
          mediaKind: fileInfo.mediaKind,
          altText: altText.trim(),
          focalX,
          focalY,
          targetScope,
        },
        timeoutMs: 15_000,
      });

      if (!initRes.ok || !initRes.data.sessionId) {
        setPhase('error');
        setError(formatApiError(initRes.error, initRes.status));
        return;
      }

      const activeSessionId = initRes.data.sessionId;
      const expectedChunks = initRes.data.totalChunks ?? Math.ceil(file.size / safeChunkSize);
      const effectiveChunkSize = initRes.data.chunkSize ?? safeChunkSize;

      setSessionId(activeSessionId);
      setTotalChunks(expectedChunks);
      setUploadedChunksCount(0);
      setReceivedBytes(0);

      await runChunkLoop(activeSessionId, file, expectedChunks, effectiveChunkSize);
    } catch {
      setPhase('error');
      setError('Browser SHA-256 hashing or upload failed. Please retry.');
    }
  }

  async function handleResume() {
    if (!sessionId || !file) return;
    setError(null);
    setStatusMessage('Checking uploaded chunks…');

    const statusRes = await apiFetch<{
      status?: string;
      totalChunks?: number;
      chunkSize?: number;
      receivedBytes?: number;
      missingChunkIndices?: number[];
    }>(`media/uploads/status?sessionId=${encodeURIComponent(sessionId)}`, {
      method: 'GET',
    });

    if (!statusRes.ok) {
      setPhase('error');
      setError(formatApiError(statusRes.error, statusRes.status));
      return;
    }

    if (statusRes.data.status !== 'OPEN') {
      setPhase('error');
      setError(formatApiError('SESSION_NOT_OPEN', 400));
      return;
    }

    const expectedChunks = statusRes.data.totalChunks ?? totalChunks;
    const effectiveChunkSize = statusRes.data.chunkSize ?? chunkSize;
    const missing = Array.isArray(statusRes.data.missingChunkIndices)
      ? statusRes.data.missingChunkIndices
      : [];

    setTotalChunks(expectedChunks);
    setReceivedBytes(statusRes.data.receivedBytes ?? 0);
    await runChunkLoop(sessionId, file, expectedChunks, effectiveChunkSize, missing);
  }

  async function handleAbort() {
    pausedRef.current = true;
    if (sessionId) {
      await apiFetch('media/uploads/abort', {
        method: 'POST',
        body: { sessionId },
      });
    }
    resetUploadState();
    setStatusMessage('Upload session aborted.');
  }

  const pct =
    file && file.size > 0
      ? Math.min(100, Math.round((receivedBytes / file.size) * 100))
      : 0;

  return (
    <div className="mf-card mf-stack" data-testid="media-uploader">
      <div className="mf-row-between">
        <div>
          <h2 className="mf-h2" style={{ margin: 0 }}>
            <UploadCloud size={18} style={{ verticalAlign: '-3px', marginRight: 6 }} aria-hidden="true" />
            Chunked media upload
          </h2>
          <p className="mf-hint" style={{ margin: '0.2rem 0 0' }}>
            Supported: PNG, JPEG, GIF, WebP (≤10 MiB), PDF / TXT / MD (≤10 MiB), preview MP4 / WebM (≤8 MiB, ≤30s, ≤720p).
          </p>
        </div>
        <Badge tone="warning">
          <ShieldAlert size={12} aria-hidden="true" />
          HEIC/HEIF/AVIF disabled (ADR-020)
        </Badge>
      </div>

      {error && <Alert tone="danger">{error}</Alert>}
      {statusMessage && phase !== 'error' && (
        <Alert tone={phase === 'done' ? 'success' : 'info'}>{statusMessage}</Alert>
      )}

      <div
        className="mf-dropzone"
        data-active={dragActive ? 'true' : 'false'}
        data-testid="media-dropzone"
        onDragOver={(e) => {
          e.preventDefault();
          e.stopPropagation();
          setDragActive(true);
        }}
        onDragLeave={(e) => {
          e.preventDefault();
          e.stopPropagation();
          setDragActive(false);
        }}
        onDrop={handleDrop}
      >
        <div className="mf-stack-sm" style={{ alignItems: 'center' }}>
          <UploadCloud size={26} color="var(--mf-primary)" aria-hidden="true" />
          <div style={{ fontWeight: 600 }}>
            Drag &amp; drop a media file here, or browse from your device
          </div>
          <p className="mf-hint" style={{ margin: 0 }}>
            Per-chunk &amp; full-file SHA-256 verified before quarantine scan. HEIC/HEIF/AVIF disabled (ADR-020).
          </p>
          <div className="mf-row" style={{ justifyContent: 'center', marginTop: '0.35rem' }}>
            <label htmlFor={inputId} className="mf-btn mf-btn-secondary mf-btn-sm" style={{ cursor: 'pointer' }}>
              <span>Choose file</span>
            </label>
            <input
              ref={fileInputRef}
              id={inputId}
              type="file"
              aria-label="Choose media file to upload"
              accept=".png,.jpg,.jpeg,.gif,.webp,.pdf,.txt,.md,.markdown,.csv,.json,.mp4,.mov,.webm,image/png,image/jpeg,image/gif,image/webp,application/pdf,text/plain,text/markdown,text/csv,application/json,video/mp4,video/quicktime,video/webm"
              className="mf-sr-only"
              onChange={(e) => {
                const picked = e.target.files?.[0] ?? null;
                handleSelectFile(picked);
                e.target.value = '';
              }}
            />
          </div>
        </div>
      </div>

      {file && fileInfo && (
        <div className="mf-card-subtle mf-stack" data-testid="media-selected-file">
          <div className="mf-row-between">
            <div className="mf-row" style={{ gap: '0.5rem' }}>
              {fileInfo.mediaKind === 'image' ? (
                <ImageIcon size={16} color="var(--mf-primary)" aria-hidden="true" />
              ) : fileInfo.mediaKind === 'document' ? (
                <FileText size={16} color="var(--mf-primary)" aria-hidden="true" />
              ) : (
                <Film size={16} color="var(--mf-primary)" aria-hidden="true" />
              )}
              <strong>{file.name}</strong>
              <Badge tone="neutral">{fileInfo.mediaKind}</Badge>
              <Badge tone="info">{fileInfo.mimeType}</Badge>
              <span className="mf-hint">{formatBytes(file.size)}</span>
            </div>
            <button
              type="button"
              className="mf-btn mf-btn-ghost mf-btn-sm"
              disabled={phase === 'uploading' || phase === 'assembling'}
              onClick={() => handleSelectFile(null)}
            >
              Clear
            </button>
          </div>

          <Field
            htmlFor={altId}
            label="ALT text description"
            hint="Accessible description for screen readers (recommended for images & visual media)."
            badge={<span className="mf-hint">{altText.length} / 2000</span>}
          >
            <textarea
              id={altId}
              className="mf-textarea"
              style={{ minHeight: compact ? 64 : 78 }}
              maxLength={2000}
              placeholder="Describe the scene, framing, text content, or visual details…"
              value={altText}
              disabled={phase === 'uploading' || phase === 'assembling'}
              onChange={(e) => setAltText(e.target.value)}
            />
          </Field>

          {fileInfo.mediaKind === 'image' && !compact && (
            <FocalPointPicker
              focalX={focalX}
              focalY={focalY}
              onChange={(x, y) => {
                setFocalX(x);
                setFocalY(y);
              }}
              previewSrc={objectPreviewUrl}
              altText={altText || file.name}
              disabled={phase === 'uploading' || phase === 'assembling'}
            />
          )}

          {!compact && (
            <Disclosure summary="Chunking & integrity options">
              <div className="mf-grid-2">
                <Field htmlFor={chunkSelectId} label="Chunk size">
                  <select
                    id={chunkSelectId}
                    className="mf-select"
                    value={chunkSize}
                    disabled={phase === 'uploading' || phase === 'assembling' || Boolean(sessionId)}
                    onChange={(e) => setChunkSize(Number(e.target.value))}
                  >
                    <option value={262144}>256 KiB (default)</option>
                    <option value={65536}>64 KiB</option>
                    <option value={4096}>4 KiB (multi-chunk test)</option>
                    <option value={1048576}>1 MiB</option>
                  </select>
                </Field>
                <div className="mf-field">
                  <span className="mf-label">Estimated chunks</span>
                  <div className="mf-card-subtle" style={{ padding: '0.55rem 0.8rem' }}>
                    {Math.max(1, Math.ceil(file.size / chunkSize))} chunk(s) · SHA-256 verified
                  </div>
                </div>
              </div>
            </Disclosure>
          )}

          {(phase !== 'idle' || totalChunks > 0) && (
            <div className="mf-stack-sm" data-testid="media-upload-progress">
              <div className="mf-row-between" style={{ fontSize: '0.82rem' }}>
                <span>
                  Progress: {uploadedChunksCount} / {Math.max(1, totalChunks)} chunks ({formatBytes(receivedBytes)} / {formatBytes(file.size)})
                </span>
                <strong>{pct}%</strong>
              </div>
              <div
                className="mf-progress-track"
                role="progressbar"
                aria-label="Chunk upload progress"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={pct}
              >
                <div className="mf-progress-fill" style={{ width: `${pct}%` }} />
              </div>
            </div>
          )}

          <div className="mf-row" style={{ justifyContent: 'flex-end', gap: '0.5rem' }}>
            {phase === 'uploading' && (
              <button
                type="button"
                className="mf-btn mf-btn-secondary mf-btn-sm"
                onClick={() => {
                  pausedRef.current = true;
                }}
              >
                <Pause size={14} />
                <span>{c.pause}</span>
              </button>
            )}

            {(phase === 'paused' || phase === 'error') && sessionId && (
              <>
                <button
                  type="button"
                  className="mf-btn mf-btn-primary mf-btn-sm"
                  onClick={() => void handleResume()}
                >
                  {phase === 'paused' ? <Play size={14} /> : <RefreshCw size={14} />}
                  <span>{phase === 'paused' ? c.resume : c.retryChunks}</span>
                </button>
                <button
                  type="button"
                  className="mf-btn mf-btn-ghost mf-btn-sm"
                  onClick={() => void handleAbort()}
                >
                  <XCircle size={14} />
                  <span>{c.abort}</span>
                </button>
              </>
            )}

            {(phase === 'idle' || phase === 'done' || (phase === 'error' && !sessionId)) && (
              <button
                type="button"
                className="mf-btn mf-btn-primary"
                onClick={() => void handleStartUpload()}
              >
                <UploadCloud size={15} />
                <span>{c.uploadScan}</span>
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
