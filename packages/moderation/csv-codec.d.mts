export function sanitizeCsvCell(value: unknown): string;
export function formatCsvField(value: unknown): string;
export function serializeCsv(
  headers: string[],
  rows?: Array<Record<string, unknown> | unknown[]>,
): string;
export function parseCsv(
  text: string,
  options?: { maxRows?: number; maxBytes?: number },
): { headers: string[]; rows: Array<Record<string, string>> };
