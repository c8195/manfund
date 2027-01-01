/**
 * Clean-room discovery search query operator parser and strict UTC date validator.
 * Browser/Next.js client compatible: zero `node:*` imports.
 */

import { stripBidiChars } from './markdown-safe.mjs';

export class SearchQueryError extends Error {
  constructor(code, message) {
    super(message || code);
    this.name = 'SearchQueryError';
    this.code = code;
    this.status = 400;
  }
}

const DATE_ONLY_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const ISO_DATETIME_RE = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,3}))?)?(Z|[+-]\d{2}:?\d{2})$/;

function assertValidUtcCalendarDate(year, month, day, raw) {
  if (month < 1 || month > 12 || day < 1 || day > 31) {
    throw new SearchQueryError('INVALID_SEARCH_DATE', `Invalid search date: ${raw}`);
  }
  const probe = new Date(Date.UTC(year, month - 1, day));
  if (
    Number.isNaN(probe.getTime()) ||
    probe.getUTCFullYear() !== year ||
    probe.getUTCMonth() !== month - 1 ||
    probe.getUTCDate() !== day
  ) {
    throw new SearchQueryError('INVALID_SEARCH_DATE', `Invalid calendar date: ${raw}`);
  }
  return probe;
}

/**
 * Validates and normalizes `since:` / `until:` dates in strict UTC.
 * - `YYYY-MM-DD` validates strict calendar round-trip (`2026-02-30` throws `INVALID_SEARCH_DATE`).
 * - `until` date-only expands to `T23:59:59.999Z`; `since` date-only expands to `T00:00:00.000Z`.
 */
export function parseSearchDate(rawValue, boundKind = 'since') {
  const raw = stripBidiChars(rawValue ?? '').trim();
  if (!raw) {
    throw new SearchQueryError('INVALID_SEARCH_DATE', `Empty ${boundKind} date`);
  }

  const dateOnly = DATE_ONLY_RE.exec(raw);
  if (dateOnly) {
    const year = Number.parseInt(dateOnly[1], 10);
    const month = Number.parseInt(dateOnly[2], 10);
    const day = Number.parseInt(dateOnly[3], 10);
    assertValidUtcCalendarDate(year, month, day, raw);
    const suffix = boundKind === 'until' ? 'T23:59:59.999Z' : 'T00:00:00.000Z';
    return `${dateOnly[1]}-${dateOnly[2]}-${dateOnly[3]}${suffix}`;
  }

  const isoMatch = ISO_DATETIME_RE.exec(raw);
  if (!isoMatch) {
    throw new SearchQueryError('INVALID_SEARCH_DATE', `Malformed ${boundKind} date: ${raw}`);
  }
  const year = Number.parseInt(isoMatch[1], 10);
  const month = Number.parseInt(isoMatch[2], 10);
  const day = Number.parseInt(isoMatch[3], 10);
  const hour = Number.parseInt(isoMatch[4], 10);
  const minute = Number.parseInt(isoMatch[5], 10);
  const second = isoMatch[6] !== undefined ? Number.parseInt(isoMatch[6], 10) : 0;

  assertValidUtcCalendarDate(year, month, day, raw);
  if (hour > 23 || minute > 59 || second > 59) {
    throw new SearchQueryError('INVALID_SEARCH_DATE', `Invalid time component in ${boundKind} date: ${raw}`);
  }

  const parsed = new Date(raw);
  if (Number.isNaN(parsed.getTime())) {
    throw new SearchQueryError('INVALID_SEARCH_DATE', `Unparseable ${boundKind} date: ${raw}`);
  }
  return parsed.toISOString();
}

function tokenizeQuery(input) {
  const tokens = [];
  let i = 0;
  const len = input.length;

  while (i < len) {
    while (i < len && /\s/.test(input[i])) i++;
    if (i >= len) break;

    // Check for standalone quoted phrase "..." or '...'
    if (input[i] === '"' || input[i] === "'") {
      const quote = input[i];
      const start = i;
      i++;
      while (i < len && input[i] !== quote) i++;
      if (i < len && input[i] === quote) i++;
      tokens.push({ raw: input.slice(start, i), quoted: true });
      continue;
    }

    // Read token, allowing quoted value after `key:` (e.g., tag:"film noir")
    let raw = '';
    while (i < len && !/\s/.test(input[i])) {
      if ((input[i] === '"' || input[i] === "'") && raw.endsWith(':')) {
        const quote = input[i];
        i++;
        let inner = '';
        while (i < len && input[i] !== quote) {
          inner += input[i];
          i++;
        }
        if (i < len && input[i] === quote) i++;
        tokens.push({ raw: raw + inner, key: raw.slice(0, -1).toLowerCase(), value: inner, hadQuote: true });
        raw = '';
        break;
      }
      raw += input[i];
      i++;
    }
    if (raw) {
      const colonIdx = raw.indexOf(':');
      if (colonIdx > 0) {
        tokens.push({
          raw,
          key: raw.slice(0, colonIdx).toLowerCase(),
          value: raw.slice(colonIdx + 1),
          hadQuote: false,
        });
      } else {
        tokens.push({ raw, quoted: false });
      }
    }
  }
  return tokens;
}

const KNOWN_KEYS = new Set(['from', 'tag', 'has', 'lang', 'since', 'until']);
const TAG_RE = /^[a-z0-9][a-z0-9_-]{0,63}$/i;
const LANG_RE = /^[a-z]{2,3}(?:-[a-z0-9]{2,8})*$/i;

/**
 * Parses a discovery search query for operators (`from:`, `tag:`, `#tag`, `has:media`,
 * `lang:`, `since:`, `until:`) and remaining `freeText`.
 */
export function parseSearchOperators(rawQuery) {
  const cleaned = stripBidiChars(rawQuery ?? '').trim();
  const tokens = tokenizeQuery(cleaned);

  let from = null;
  const fromHandles = [];
  const tags = [];
  const tagSet = new Set();
  const fromSet = new Set();
  let hasMedia = false;
  let lang = null;
  let since = null;
  let until = null;
  const freeTokens = [];

  const addTag = (rawTag, allowSpaces = false) => {
    let cleanTag = String(rawTag || '').trim().replace(/^#+/, '').toLowerCase();
    if (allowSpaces) {
      cleanTag = cleanTag.replace(/\s+/g, '-');
    }
    if (cleanTag && TAG_RE.test(cleanTag) && !tagSet.has(cleanTag)) {
      tagSet.add(cleanTag);
      tags.push(cleanTag);
    }
  };

  for (const tok of tokens) {
    if (tok.key && KNOWN_KEYS.has(tok.key)) {
      const val = String(tok.value ?? '').trim();
      switch (tok.key) {
        case 'from': {
          const handle = val.replace(/^@+/, '').toLowerCase();
          if (handle) {
            from = handle;
            if (!fromSet.has(handle)) {
              fromSet.add(handle);
              fromHandles.push(handle);
            }
          }
          break;
        }
        case 'tag': {
          if (val) addTag(val, Boolean(tok.hadQuote));
          break;
        }
        case 'has': {
          if (val.toLowerCase() === 'media') {
            hasMedia = true;
          } else {
            freeTokens.push(tok.raw);
          }
          break;
        }
        case 'lang': {
          const cleanLang = val.toLowerCase();
          if (LANG_RE.test(cleanLang)) {
            lang = cleanLang;
          }
          break;
        }
        case 'since': {
          since = parseSearchDate(val, 'since');
          break;
        }
        case 'until': {
          until = parseSearchDate(val, 'until');
          break;
        }
      }
      continue;
    }

    if (!tok.quoted && tok.raw.startsWith('#') && tok.raw.length > 1) {
      const candidate = tok.raw.slice(1);
      if (TAG_RE.test(candidate)) {
        addTag(candidate);
        continue;
      }
    }

    freeTokens.push(tok.raw);
  }

  if (since && until && Date.parse(since) > Date.parse(until)) {
    throw new SearchQueryError('INVALID_DATE_RANGE', 'since date must not be after until date');
  }

  return {
    freeText: freeTokens.join(' ').trim(),
    from,
    fromHandles,
    tags,
    hasMedia,
    lang,
    since,
    until,
    operators: {
      from,
      fromHandles,
      tags,
      hasMedia,
      lang,
      since,
      until,
    },
  };
}
