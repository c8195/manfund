const BINARY_CHUNK_LIMIT_BYTES = Math.floor(4.5 * 1024 * 1024); // 4_718_592 bytes
const JSON_CHUNK_LIMIT_BYTES = 6 * 1024 * 1024; // 6_291_456 bytes
const CSV_IMPORT_LIMIT_BYTES = 1024 * 1024; // 1_048_576 bytes
const DEFAULT_POST_LIMIT_BYTES = 256 * 1024; // 262_144 bytes

export function resolveProxyMaxBodyBytes(rel: string, contentType: string | null): number {
  const normalizedRel = String(rel || '').trim();
  const mediaType = String(contentType || '')
    .split(';')[0]
    .trim()
    .toLowerCase();

  if (normalizedRel === 'media/uploads/chunk') {
    return mediaType.startsWith('application/octet-stream')
      ? BINARY_CHUNK_LIMIT_BYTES
      : JSON_CHUNK_LIMIT_BYTES;
  }
  if (
    normalizedRel === 'engagements/vault/assets/upload' ||
    normalizedRel === 'prodops/expenses/receipt' ||
    normalizedRel === 'prodops/attendance'
  ) {
    return JSON_CHUNK_LIMIT_BYTES;
  }
  if (normalizedRel === 'moderation/domain-blocks/import.csv') {
    return CSV_IMPORT_LIMIT_BYTES;
  }
  return DEFAULT_POST_LIMIT_BYTES;
}

export type BoundedProxyBodyResult =
  | { ok: true; body: string | Uint8Array }
  | { ok: false; status: 413; error: 'PAYLOAD_TOO_LARGE' };

export async function readBoundedProxyBody(
  req: Request,
  maxBytes: number,
  mode: 'text' | 'bytes',
): Promise<BoundedProxyBodyResult> {
  const rawLength = req.headers.get('content-length');
  if (rawLength !== null && rawLength.trim() !== '') {
    const parsedLength = Number(rawLength);
    if (Number.isFinite(parsedLength) && parsedLength > maxBytes) {
      if (req.body) {
        await req.body.cancel().catch(() => {});
      }
      return { ok: false, status: 413, error: 'PAYLOAD_TOO_LARGE' };
    }
  }

  if (!req.body) {
    return {
      ok: true,
      body: mode === 'bytes' ? new Uint8Array(0) : '',
    };
  }

  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value || value.byteLength === 0) continue;

      total += value.byteLength;
      if (total > maxBytes) {
        chunks.length = 0;
        await reader.cancel().catch(() => {});
        return { ok: false, status: 413, error: 'PAYLOAD_TOO_LARGE' };
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }

  const combined = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    combined.set(chunk, offset);
    offset += chunk.byteLength;
  }

  if (mode === 'bytes') {
    return { ok: true, body: combined };
  }
  return { ok: true, body: new TextDecoder('utf-8').decode(combined) };
}
