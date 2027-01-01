const FORMULA_PREFIX_RE = /^(?:[=+\-@\t\r]|\s+[=+\-@\t\r])/;

/**
 * Neutralizes spreadsheet formula injection (CSV/Excel DDE) by prefixing a single quote
 * before values starting with =, +, -, @, tab, or carriage return.
 */
export function sanitizeCsvCell(value) {
  if (value === null || value === undefined) return '';
  let str = typeof value === 'object' ? JSON.stringify(value) : String(value);
  if (FORMULA_PREFIX_RE.test(str)) {
    str = `'${str}`;
  }
  return str;
}

export function formatCsvField(value) {
  const safe = sanitizeCsvCell(value);
  if (/[",\r\n]/.test(safe)) {
    return `"${safe.replaceAll('"', '""')}"`;
  }
  return safe;
}

/**
 * Serializes headers and row objects/arrays into RFC 4180 CSV with formula-injection neutralization.
 */
export function serializeCsv(headers, rows = []) {
  if (!Array.isArray(headers) || headers.length === 0) {
    throw new Error('INVALID_CSV_HEADERS');
  }
  const lines = [headers.map(h => formatCsvField(h)).join(',')];
  for (const row of Array.isArray(rows) ? rows : []) {
    if (Array.isArray(row)) {
      lines.push(headers.map((_, idx) => formatCsvField(row[idx] ?? '')).join(','));
    } else if (row && typeof row === 'object') {
      lines.push(headers.map(h => formatCsvField(row[h] ?? '')).join(','));
    } else {
      lines.push(headers.map(() => '').join(','));
    }
  }
  return `${lines.join('\r\n')}\r\n`;
}

/**
 * Strict RFC 4180 CSV parser supporting quoted fields, escaped quotes, and embedded newlines.
 */
export function parseCsv(text, { maxRows = 5000, maxBytes = 1024 * 1024 } = {}) {
  const raw = String(text ?? '');
  if (Buffer.byteLength(raw, 'utf8') > maxBytes) {
    throw new Error('CSV_TOO_LARGE');
  }
  const stripped = raw.charCodeAt(0) === 0xfeff ? raw.slice(1) : raw;
  if (!stripped.trim()) {
    return { headers: [], rows: [] };
  }

  const records = [];
  let row = [];
  let field = '';
  let inQuotes = false;
  let justClosedQuote = false;

  for (let i = 0; i < stripped.length; i++) {
    const ch = stripped[i];
    if (inQuotes) {
      if (ch === '"') {
        if (stripped[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
          justClosedQuote = true;
        }
      } else {
        field += ch;
      }
      continue;
    }

    if (justClosedQuote) {
      if (ch === ',') {
        row.push(field);
        field = '';
        justClosedQuote = false;
        continue;
      }
      if (ch === '\r' || ch === '\n') {
        row.push(field);
        records.push(row);
        if (records.length > maxRows + 1) throw new Error('CSV_TOO_MANY_ROWS');
        row = [];
        field = '';
        justClosedQuote = false;
        if (ch === '\r' && stripped[i + 1] === '\n') i += 1;
        continue;
      }
      throw new Error('INVALID_CSV');
    }

    if (ch === '"') {
      if (field.length > 0) throw new Error('INVALID_CSV');
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field);
      field = '';
    } else if (ch === '\r' || ch === '\n') {
      row.push(field);
      records.push(row);
      if (records.length > maxRows + 1) throw new Error('CSV_TOO_MANY_ROWS');
      row = [];
      field = '';
      if (ch === '\r' && stripped[i + 1] === '\n') i += 1;
    } else {
      field += ch;
    }
  }

  if (inQuotes) {
    throw new Error('INVALID_CSV');
  }
  if (field.length > 0 || row.length > 0 || justClosedQuote) {
    row.push(field);
    records.push(row);
    if (records.length > maxRows + 1) throw new Error('CSV_TOO_MANY_ROWS');
  }

  const nonEmptyRecords = records.filter(r => !(r.length === 1 && r[0] === ''));
  if (nonEmptyRecords.length === 0) {
    return { headers: [], rows: [] };
  }

  const headers = nonEmptyRecords[0].map(h => h.trim());
  const rows = [];
  for (let rIdx = 1; rIdx < nonEmptyRecords.length; rIdx++) {
    const vals = nonEmptyRecords[rIdx];
    const obj = {};
    for (let cIdx = 0; cIdx < headers.length; cIdx++) {
      obj[headers[cIdx]] = vals[cIdx] ?? '';
    }
    rows.push(obj);
  }
  return { headers, rows };
}
