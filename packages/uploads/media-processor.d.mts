export type MalwareVerdict = 'CLEAN' | 'INFECTED' | 'UNAVAILABLE';

export type MediaKind = 'image' | 'document' | 'video_preview';

export type MediaScanStatus =
  | 'PENDING_SCAN'
  | 'CLEARED'
  | 'REJECTED_TYPE_MISMATCH'
  | 'QUARANTINED_MALWARE'
  | 'INTEGRITY_MISMATCH'
  | 'REJECTED_UNSUPPORTED_FORMAT'
  | 'REJECTED_DECODE'
  | 'REJECTED_VIDEO_BOUNDS';

export type MediaProcessingStatus =
  | 'QUEUED'
  | 'PROCESSING'
  | 'COMPLETE'
  | 'FAILED'
  | 'BLOCKED_MALWARE';

export type MediaExtractionStatus = 'NONE' | 'EXTRACTED' | 'EMPTY' | 'FAILED';

export type MediaScannerFn = (
  bytes: Buffer,
) => Promise<'CLEAN' | 'INFECTED' | 'MALWARE' | 'UNAVAILABLE'> | 'CLEAN' | 'INFECTED' | 'MALWARE' | 'UNAVAILABLE';

export interface DisabledFormatInput {
  mimeType?: string;
  filename?: string;
  bytes?: Buffer | Uint8Array;
}

export interface ScanMalwareOptions {
  clamdHost?: string;
  clamdPort?: number | string;
  clamdTimeoutMs?: number;
  scanner?: MediaScannerFn;
  allowInProcess?: boolean;
}

export interface ProcessMediaBufferInput {
  bytes: Buffer | Uint8Array;
  mimeType: string;
  mediaKind?: MediaKind;
  filename?: string;
  scanner?: MediaScannerFn;
  clamdHost?: string;
  clamdPort?: number | string;
  clamdTimeoutMs?: number;
  allowInProcess?: boolean;
}

export interface MediaVariant {
  label: '480w' | '960w' | '1600w';
  width: number;
  height: number;
  contentType: 'image/webp';
  bytes: Buffer;
  sha256: string;
}

export interface ProcessedMediaResult {
  scanStatus: MediaScanStatus;
  processingStatus: MediaProcessingStatus;
  derivativeBytes: Buffer | null;
  derivativeSha256: string | null;
  webpBytes: Buffer | null;
  webpSha256: string | null;
  variants: MediaVariant[];
  blurhash: string | null;
  dominantColor: string | null;
  width: number | null;
  height: number | null;
  aspectRatio: number | null;
  durationMs: number | null;
  videoCodec: string | null;
  audioCodec: string | null;
  frameRate: number | null;
  extractedText: string;
  extractionStatus: MediaExtractionStatus;
  pageCount: number | null;
  processingError: string | null;
}

export function containsEicarSignature(bytes: Buffer | Uint8Array): boolean;

export function isDisabledFormat(input?: DisabledFormatInput): boolean;

export function computeDominantColor(rgbaPixels: Uint8Array | Uint8ClampedArray): string;

export function scanForEicarOrMalware(
  bytes: Buffer | Uint8Array,
  options?: ScanMalwareOptions,
): Promise<MalwareVerdict>;

export function processMediaBuffer(
  input: ProcessMediaBufferInput,
): Promise<ProcessedMediaResult>;
