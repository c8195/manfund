export const MAX_ERROR_REPORT_BYTES = 16 * 1024;

export async function readBoundedErrorBody(req: Request): Promise<{ ok: true; text: string } | { ok: false }> {
  const rawLength = req.headers.get('content-length');
  if (rawLength !== null && rawLength.trim() !== '') {
    const parsedLength = Number(rawLength);
    if (Number.isFinite(parsedLength) && parsedLength > MAX_ERROR_REPORT_BYTES) {
      if (req.body) await req.body.cancel().catch(() => {});
      return { ok: false };
    }
  }
  if (!req.body) return { ok: true, text: '' };
  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value || value.byteLength === 0) continue;
      total += value.byteLength;
      if (total > MAX_ERROR_REPORT_BYTES) {
        await reader.cancel().catch(() => {});
        return { ok: false };
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    merged.set(c, offset);
    offset += c.byteLength;
  }
  return { ok: true, text: new TextDecoder().decode(merged) };
}
