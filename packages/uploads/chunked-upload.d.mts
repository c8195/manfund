import type { MediaKind } from './media-processor.mjs';

export const MIN_CHUNK_SIZE: 1024;
export const MAX_CHUNK_SIZE: 4194304;
export const DEFAULT_CHUNK_SIZE: 262144;
export const MAX_CHUNKS: 2048;
export const DEFAULT_QUOTA_BYTES: 10485760;

export const MAX_MEDIA_BYTES_BY_KIND: Readonly<{
  image: 10485760;
  document: 10485760;
  video_preview: 8388608;
}>;

export const ALLOWED_MEDIA_KINDS: readonly MediaKind[];
export const ALLOWED_TARGET_SCOPES: readonly ('media_library' | 'feed' | 'article' | 'portfolio')[];
export const ALLOWED_MIME_TYPES_BY_KIND: Readonly<Record<MediaKind, readonly string[]>>;

export type TargetScope = 'media_library' | 'feed' | 'article' | 'portfolio';

export interface UploadInitInput {
  filename: string;
  mimeType: string;
  totalBytes: number;
  expectedSha256?: string | null;
  chunkSize?: number;
  mediaKind?: MediaKind;
  altText?: string;
  focalX?: number;
  focalY?: number;
  targetScope?: TargetScope;
}

export interface ValidatedUploadInit {
  filename: string;
  mimeType: string;
  totalBytes: number;
  expectedSha256: string | null;
  chunkSize: number;
  totalChunks: number;
  mediaKind: MediaKind;
  altText: string;
  focalX: number;
  focalY: number;
  targetScope: TargetScope;
}

export type ValidateUploadInitResult =
  | { ok: true; value: ValidatedUploadInit }
  | { ok: false; code: string; message: string };

export function computeSha256Hex(bytes: Buffer | Uint8Array): string;
export function normalizeSha256(value: unknown): string | null;
export function expectedChunkByteSize(params: {
  totalBytes: number;
  chunkSize: number;
  chunkIndex: number;
  totalChunks: number;
}): number | null;
export function validateUploadInit(input?: UploadInitInput): ValidateUploadInitResult;

export interface ChunkedUploadStateMachine {
  getQuotaUsed(ownerId: string): number;
  initSession(input: UploadInitInput & { ownerId: string }): Record<string, unknown>;
  putChunk(input: {
    ownerId: string;
    sessionId: string;
    chunkIndex: number;
    chunkSha256: string;
    chunkBytes: Buffer | Uint8Array;
  }): Record<string, unknown>;
  getSessionStatus(input: { ownerId: string; sessionId: string }): Record<string, unknown>;
  assembleSession(input: { ownerId: string; sessionId: string }): {
    ok: true;
    sessionId: string;
    mediaId: string;
    scanStatus: 'PENDING_SCAN';
    processingStatus: 'QUEUED';
    sha256: string;
  };
  abortSession(input: { ownerId: string; sessionId: string }): {
    ok: true;
    sessionId: string;
    status: 'ABORTED';
  };
  getMediaObject(mediaId: string): Record<string, unknown> | null;
}

export function createChunkedUploadStateMachine(options?: {
  maxQuotaBytes?: number;
  clock?: () => number;
  sessionTtlMs?: number;
}): ChunkedUploadStateMachine;
