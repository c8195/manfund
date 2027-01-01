import { inflateSync } from 'node:zlib';
import { stripBidiChars } from '../platform/markdown-safe.mjs';

const DEFAULT_MAX_BYTES = 10 * 1024 * 1024;
const DEFAULT_MAX_DECOMPRESSED_BYTES = 4 * 1024 * 1024;
const DEFAULT_MAX_EXTRACTED_CHARS = 64 * 1024;

const PLAIN_TEXT_MIME_TYPES = new Set([
  'text/plain',
  'text/markdown',
  'text/csv',
  'application/json',
]);

function normalizeMimeType(mimeType) {
  return String(mimeType ?? '')
    .split(';')[0]
    .trim()
    .toLowerCase();
}

function hasBinaryControlBytes(buf) {
  for (let i = 0; i < buf.length; i++) {
    const b = buf[i];
    if (b === 0x00) return true;
    if (b < 0x20 && b !== 0x09 && b !== 0x0a && b !== 0x0b && b !== 0x0c && b !== 0x0d) {
      return true;
    }
  }
  return false;
}

function decodePdfBytesToString(rawBytes) {
  if (!rawBytes || rawBytes.length === 0) return '';
  // UTF-16BE BOM: 0xFE 0xFF
  if (rawBytes.length >= 2 && rawBytes[0] === 0xfe && rawBytes[1] === 0xff) {
    let out = '';
    for (let i = 2; i + 1 < rawBytes.length; i += 2) {
      const codeUnit = (rawBytes[i] << 8) | rawBytes[i + 1];
      if (codeUnit >= 0xd800 && codeUnit <= 0xdbff && i + 3 < rawBytes.length) {
        const low = (rawBytes[i + 2] << 8) | rawBytes[i + 3];
        if (low >= 0xdc00 && low <= 0xdfff) {
          const cp = 0x10000 + (((codeUnit - 0xd800) << 10) | (low - 0xdc00));
          out += String.fromCodePoint(cp);
          i += 2;
          continue;
        }
      }
      if (codeUnit !== 0) {
        out += String.fromCharCode(codeUnit);
      }
    }
    return out;
  }
  return Buffer.from(rawBytes).toString('latin1');
}

function parsePdfLiteralString(src, startIdx) {
  // startIdx points at '('
  let i = startIdx + 1;
  let depth = 1;
  const out = [];
  while (i < src.length && depth > 0) {
    const code = src.charCodeAt(i);
    if (code === 0x5c /* \ */) {
      i++;
      if (i >= src.length) break;
      const esc = src.charCodeAt(i);
      if (esc === 0x6e /* n */) {
        out.push(0x0a);
        i++;
      } else if (esc === 0x72 /* r */) {
        out.push(0x0d);
        i++;
      } else if (esc === 0x74 /* t */) {
        out.push(0x09);
        i++;
      } else if (esc === 0x62 /* b */) {
        out.push(0x08);
        i++;
      } else if (esc === 0x66 /* f */) {
        out.push(0x0c);
        i++;
      } else if (esc === 0x28 || esc === 0x29 || esc === 0x5c) {
        out.push(esc);
        i++;
      } else if (esc === 0x0d) {
        i++;
        if (i < src.length && src.charCodeAt(i) === 0x0a) i++;
      } else if (esc === 0x0a) {
        i++;
      } else if (esc >= 0x30 && esc <= 0x37) {
        let oct = esc - 0x30;
        let digits = 1;
        while (digits < 3 && i + digits < src.length) {
          const next = src.charCodeAt(i + digits);
          if (next < 0x30 || next > 0x37) break;
          oct = (oct << 3) | (next - 0x30);
          digits++;
        }
        out.push(oct & 0xff);
        i += digits;
      } else {
        out.push(esc & 0xff);
        i++;
      }
      continue;
    }
    if (code === 0x28 /* ( */) {
      depth++;
      out.push(code);
      i++;
      continue;
    }
    if (code === 0x29 /* ) */) {
      depth--;
      if (depth > 0) {
        out.push(code);
      }
      i++;
      continue;
    }
    out.push(code & 0xff);
    i++;
  }
  return { text: decodePdfBytesToString(out), nextIdx: i };
}

function parsePdfHexString(src, startIdx) {
  // startIdx points at '<' (not '<<')
  let i = startIdx + 1;
  let hex = '';
  while (i < src.length) {
    const ch = src[i];
    i++;
    if (ch === '>') break;
    if (/[0-9a-fA-F]/.test(ch)) {
      hex += ch;
    }
  }
  if (hex.length % 2 === 1) {
    hex += '0';
  }
  const bytes = [];
  for (let j = 0; j + 1 < hex.length; j += 2) {
    bytes.push(Number.parseInt(hex.slice(j, j + 2), 16));
  }
  return { text: decodePdfBytesToString(bytes), nextIdx: i };
}

function extractTextFromPdfContentStream(contentStr, remainingCharBudget) {
  const pieces = [];
  let totalChars = 0;
  let i = 0;
  const len = contentStr.length;

  const appendPiece = (str) => {
    if (!str) return;
    pieces.push(str);
    totalChars += str.length;
  };

  while (i < len && totalChars < remainingCharBudget) {
    // Find next BT token
    const btIdx = contentStr.indexOf('BT', i);
    if (btIdx === -1) break;
    const beforeBt = btIdx > 0 ? contentStr[btIdx - 1] : ' ';
    const afterBt = btIdx + 2 < len ? contentStr[btIdx + 2] : ' ';
    if (!/[\s\r\n\]>)}\/]/.test(beforeBt) || !/[\s\r\n\[<(%/]/.test(afterBt)) {
      i = btIdx + 2;
      continue;
    }

    let j = btIdx + 2;
    const stack = [];
    let inTextBlock = true;

    while (j < len && inTextBlock && totalChars < remainingCharBudget) {
      const ch = contentStr[j];

      if (/\s/.test(ch)) {
        j++;
        continue;
      }

      if (ch === '%') {
        const eol = contentStr.indexOf('\n', j);
        j = eol === -1 ? len : eol + 1;
        continue;
      }

      if (ch === '(') {
        const parsed = parsePdfLiteralString(contentStr, j);
        stack.push({ type: 'string', value: parsed.text });
        j = parsed.nextIdx;
        continue;
      }

      if (ch === '<') {
        if (j + 1 < len && contentStr[j + 1] === '<') {
          j += 2;
          continue;
        }
        const parsed = parsePdfHexString(contentStr, j);
        stack.push({ type: 'string', value: parsed.text });
        j = parsed.nextIdx;
        continue;
      }

      if (ch === '>' && j + 1 < len && contentStr[j + 1] === '>') {
        j += 2;
        continue;
      }

      if (ch === '[') {
        const items = [];
        j++;
        while (j < len) {
          const inner = contentStr[j];
          if (/\s/.test(inner)) {
            j++;
          } else if (inner === ']') {
            j++;
            break;
          } else if (inner === '(') {
            const parsed = parsePdfLiteralString(contentStr, j);
            items.push({ type: 'string', value: parsed.text });
            j = parsed.nextIdx;
          } else if (inner === '<') {
            if (j + 1 < len && contentStr[j + 1] === '<') {
              j += 2;
            } else {
              const parsed = parsePdfHexString(contentStr, j);
              items.push({ type: 'string', value: parsed.text });
              j = parsed.nextIdx;
            }
          } else if (/[-+0-9.]/.test(inner)) {
            const numStart = j;
            j++;
            while (j < len && /[0-9.]/.test(contentStr[j])) j++;
            const num = Number(contentStr.slice(numStart, j));
            if (Number.isFinite(num)) {
              items.push({ type: 'number', value: num });
            }
          } else {
            j++;
          }
        }
        stack.push({ type: 'array', items });
        continue;
      }

      if (ch === "'" || ch === '"') {
        const top = stack.pop();
        if (top && top.type === 'string') {
          appendPiece('\n' + top.value);
        }
        stack.length = 0;
        j++;
        continue;
      }

      if (ch === '/') {
        j++;
        while (j < len && !/[\s()<>\[\]{}\/%]/.test(contentStr[j])) j++;
        continue;
      }

      // Read word / operator / number
      const tokStart = j;
      while (j < len && !/[\s()<>\[\]{}\/%'"]/.test(contentStr[j])) j++;
      const tok = contentStr.slice(tokStart, j);

      if (tok === 'ET') {
        inTextBlock = false;
        appendPiece('\n');
        break;
      }
      if (tok === 'Tj') {
        const top = stack.pop();
        if (top && top.type === 'string') {
          appendPiece(top.value);
        }
        stack.length = 0;
      } else if (tok === 'TJ') {
        const top = stack.pop();
        if (top && top.type === 'array') {
          let line = '';
          for (const item of top.items) {
            if (item.type === 'string') {
              line += item.value;
            } else if (item.type === 'number' && item.value < -100) {
              if (line && !/\s$/.test(line)) {
                line += ' ';
              }
            }
          }
          appendPiece(line);
        }
        stack.length = 0;
      } else if (tok === 'T*' || tok === 'Td' || tok === 'TD' || tok === 'Tm') {
        if (pieces.length > 0 && !/\s$/.test(pieces[pieces.length - 1])) {
          appendPiece(' ');
        }
        stack.length = 0;
      } else if (/^[-+]?(?:\d+\.?\d*|\.\d+)$/.test(tok)) {
        stack.push({ type: 'number', value: Number(tok) });
      } else {
        if (stack.length > 16) stack.length = 0;
      }
    }

    i = j;
  }

  return pieces.join('');
}

function findPrecedingDict(rawStr, streamKeywordIdx) {
  const searchStart = Math.max(0, streamKeywordIdx - 2048);
  const windowStr = rawStr.slice(searchStart, streamKeywordIdx);
  const closeIdx = windowStr.lastIndexOf('>>');
  if (closeIdx === -1) return '';
  let depth = 0;
  for (let i = closeIdx + 1; i >= 1; i--) {
    if (windowStr[i] === '>' && windowStr[i - 1] === '>') {
      depth++;
      i--;
    } else if (windowStr[i] === '<' && windowStr[i - 1] === '<') {
      depth--;
      if (depth === 0) {
        return windowStr.slice(i - 1, closeIdx + 2);
      }
      i--;
    }
  }
  return '';
}

function countPdfPages(rawStr) {
  const pageMatches = rawStr.match(/\/Type\s*\/Page(?![A-Za-z0-9_])/g);
  if (pageMatches && pageMatches.length > 0) {
    return pageMatches.length;
  }
  const pagesCountMatch = /\/Type\s*\/Pages\b[\s\S]{0,512}?\/Count\s+(\d+)/.exec(rawStr);
  if (pagesCountMatch) {
    const count = Number.parseInt(pagesCountMatch[1], 10);
    if (Number.isInteger(count) && count >= 0) return count;
  }
  return null;
}

function extractPdfDocument(buffer, { maxDecompressedBytes, maxExtractedChars }) {
  if (buffer.length < 5 || buffer.subarray(0, 5).toString('ascii') !== '%PDF-') {
    return { status: 'FAILED', text: '', pageCount: null, truncated: false, error: 'INVALID_PDF_HEADER' };
  }

  const rawStr = buffer.toString('latin1');
  const pageCount = countPdfPages(rawStr);
  const segments = [];
  let totalDecompressed = 0;
  let totalExtractedChars = 0;
  let streamsFound = 0;
  let hadStreamError = false;
  let bombExceeded = false;

  const streamRe = /\bstream(?:\r\n|\n|\r)/g;
  let match;
  while ((match = streamRe.exec(rawStr)) !== null) {
    const keywordIdx = match.index;
    // Skip 'endstream'
    if (keywordIdx >= 3 && rawStr.slice(keywordIdx - 3, keywordIdx) === 'end') {
      continue;
    }
    const dataStart = keywordIdx + match[0].length;
    const endMatch = /(?:\r\n|\n|\r)?endstream\b/.exec(rawStr.slice(dataStart));
    if (!endMatch) {
      hadStreamError = true;
      break;
    }

    streamsFound++;
    const dataEnd = dataStart + endMatch.index;
    streamRe.lastIndex = dataStart + endMatch.index + endMatch[0].length;

    const dict = findPrecedingDict(rawStr, keywordIdx);
    const hasFlateFilter =
      /\/Filter\s*\/FlateDecode\b/.test(dict) ||
      /\/Filter\s*\[\s*\/FlateDecode\b/.test(dict) ||
      /\/F\s*\/FlateDecode\b/.test(dict);
    const hasOtherFilter = !hasFlateFilter && /\/Filter\s*(?:\/|\[)/.test(dict);
    if (hasOtherFilter) {
      continue;
    }

    const remainingBudget = maxDecompressedBytes - totalDecompressed;
    if (remainingBudget <= 0) {
      bombExceeded = true;
      hadStreamError = true;
      break;
    }

    let contentStr = '';
    const slice = buffer.subarray(dataStart, dataEnd);
    if (hasFlateFilter) {
      try {
        const inflated = inflateSync(slice, { maxOutputLength: remainingBudget });
        totalDecompressed += inflated.length;
        contentStr = inflated.toString('latin1');
      } catch (err) {
        hadStreamError = true;
        if (err && err.code === 'ERR_BUFFER_TOO_LARGE') {
          bombExceeded = true;
          break;
        }
        continue;
      }
    } else {
      const capped = slice.subarray(0, Math.min(slice.length, remainingBudget));
      totalDecompressed += capped.length;
      contentStr = capped.toString('latin1');
    }

    if (contentStr.includes('BT')) {
      const extracted = extractTextFromPdfContentStream(
        contentStr,
        maxExtractedChars * 2 - totalExtractedChars,
      );
      if (extracted) {
        segments.push(extracted);
        totalExtractedChars += extracted.length;
        if (totalExtractedChars >= maxExtractedChars * 2) break;
      }
    }
  }

  if (streamsFound === 0 && rawStr.includes('BT')) {
    const extracted = extractTextFromPdfContentStream(rawStr, maxExtractedChars * 2);
    if (extracted) segments.push(extracted);
  }

  const normalized = stripBidiChars(segments.join('\n'))
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  if (bombExceeded) {
    return {
      status: 'FAILED',
      text: '',
      pageCount,
      truncated: false,
      error: 'PDF_DECOMPRESS_LIMIT_EXCEEDED',
    };
  }

  if (!normalized && hadStreamError) {
    return {
      status: 'FAILED',
      text: '',
      pageCount,
      truncated: false,
      error: 'MALFORMED_PDF_STREAM',
    };
  }

  const truncated = normalized.length > maxExtractedChars;
  const text = truncated ? normalized.slice(0, maxExtractedChars).trimEnd() : normalized;

  return {
    status: text ? 'EXTRACTED' : 'EMPTY',
    text,
    pageCount,
    truncated,
    error: null,
  };
}

export function extractDocumentText(
  buffer,
  mimeType,
  {
    maxBytes = DEFAULT_MAX_BYTES,
    maxDecompressedBytes = DEFAULT_MAX_DECOMPRESSED_BYTES,
    maxExtractedChars = DEFAULT_MAX_EXTRACTED_CHARS,
  } = {},
) {
  const bytes = Buffer.isBuffer(buffer)
    ? buffer
    : buffer instanceof Uint8Array
      ? Buffer.from(buffer)
      : null;

  if (!bytes || bytes.length === 0) {
    return { status: 'FAILED', text: '', pageCount: null, truncated: false, error: 'EMPTY_DOCUMENT' };
  }
  if (bytes.length > maxBytes) {
    return { status: 'FAILED', text: '', pageCount: null, truncated: false, error: 'DOCUMENT_TOO_LARGE' };
  }

  const normalizedMime = normalizeMimeType(mimeType);
  if (PLAIN_TEXT_MIME_TYPES.has(normalizedMime)) {
    if (hasBinaryControlBytes(bytes)) {
      return { status: 'FAILED', text: '', pageCount: null, truncated: false, error: 'BINARY_CONTROL_BYTES' };
    }
    let decoded;
    try {
      decoded = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    } catch {
      return { status: 'FAILED', text: '', pageCount: null, truncated: false, error: 'INVALID_UTF8' };
    }
    const cleaned = stripBidiChars(decoded).replace(/\r\n?/g, '\n').trim();
    const truncated = cleaned.length > maxExtractedChars;
    const text = truncated ? cleaned.slice(0, maxExtractedChars).trimEnd() : cleaned;
    return {
      status: text ? 'EXTRACTED' : 'EMPTY',
      text,
      pageCount: null,
      truncated,
      error: null,
    };
  }

  if (normalizedMime === 'application/pdf') {
    return extractPdfDocument(bytes, { maxDecompressedBytes, maxExtractedChars });
  }

  return {
    status: 'FAILED',
    text: '',
    pageCount: null,
    truncated: false,
    error: 'UNSUPPORTED_DOCUMENT_TYPE',
  };
}
