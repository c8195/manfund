export function escapePdfText(value: unknown): string;
export function sha256Hex(buffer: Buffer | Uint8Array | string): string;

export function stripImageMetadata(
  inputBuffer: Buffer,
  contentType: string,
): Promise<{
  bytes: Buffer;
  stripped: boolean;
  contentType: string;
  rawInputSha256?: string;
  strippedSha256?: string;
}>;

export function buildWatermarkedPdf(options?: {
  title?: string;
  revisionLabel?: string;
  pages?: string[];
  viewerAlias?: string;
  projectLabel?: string;
  timestampUtc?: string;
}): {
  contentType: 'application/pdf';
  bytes: Buffer;
  sha256: string;
  pageCount: number;
  alias: string;
};

export interface EncryptedVaultBlob {
  keyId: string;
  algorithm: 'aes-256-gcm';
  originalSha256: string;
  ciphertextSha256: string;
  byteLength: number;
  ivHex: string;
  authTagHex: string;
  ciphertext: Buffer;
}

export function encryptVaultBlob(plaintext: Buffer | Uint8Array | string, options?: { key?: Buffer | string; keyId?: string; aad?: string }): EncryptedVaultBlob;
export function decryptVaultBlob(encrypted: EncryptedVaultBlob, options?: { key?: Buffer | string; aad?: string }): Buffer;

export function signPreviewUrl(options?: {
  path?: string;
  documentVersionId?: string;
  viewerId?: string;
  ttlSeconds?: number;
  secret?: string;
  nowSec?: number;
}): { url: string; exp: number; sig: string };

export function verifySignedPreviewUrl(options?: {
  path?: string;
  documentVersionId?: string;
  viewerId?: string;
  exp?: number | string;
  sig?: string;
  secret?: string;
  nowSec?: number;
}): { valid: boolean; reason: string };

export function parseByteRangeHeader(rangeHeader: string | null | undefined, totalLength: number):
  | { hasRange: false }
  | { hasRange: true; satisfiable: false }
  | { hasRange: true; satisfiable: true; start: number; end: number; chunkLength: number };

export function renderWatermarkedVideoPreview(options?: {
  inputBuffer?: Buffer;
  viewerAlias?: string;
  maxDurationSec?: number;
  ffmpegBin?: string;
  projectLabel?: string;
}): Promise<
  | { available: false; reason: string }
  | { available: true; contentType: 'video/mp4'; bytes: Buffer; originalSha256: string; derivativeSha256: string; alias?: string }
>;
