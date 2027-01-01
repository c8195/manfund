export type DocumentExtractionStatus = 'EXTRACTED' | 'EMPTY' | 'FAILED';

export interface DocumentExtractionOptions {
  maxBytes?: number;
  maxDecompressedBytes?: number;
  maxExtractedChars?: number;
}

export interface DocumentExtractionResult {
  status: DocumentExtractionStatus;
  text: string;
  pageCount: number | null;
  truncated: boolean;
  error: string | null;
}

export function extractDocumentText(
  buffer: Buffer | Uint8Array,
  mimeType: string,
  options?: DocumentExtractionOptions,
): DocumentExtractionResult;
