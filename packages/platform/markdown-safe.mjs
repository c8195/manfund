/**
 * Clean-room AST-based Markdown parser, fail-closed HTML allowlist sanitizer,
 * BIDI/Trojan-Source stripper, TOC extractor, reading-time estimator, and
 * plain-text upload indexer.
 *
 * Browser/Next.js client compatible: zero `node:*` imports.
 */

export const WORDS_READ_PER_MINUTE = 275;

/**
 * Bidirectional control characters (CVE-2021-42574 Trojan Source).
 */
export const BIDI_CONTROL_RE = /[\u061C\u200E\u200F\u202A-\u202E\u2066-\u2069]/g;

const STRIP_CONTROL_AND_BIDI_RE = /[\u0000\uFEFF\u061C\u200E\u200F\u202A-\u202E\u2066-\u2069]/g;

/**
 * Strips BIDI control characters, NUL bytes, and BOM from input text.
 */
export function stripBidiChars(value) {
  return String(value ?? '').replace(STRIP_CONTROL_AND_BIDI_RE, '');
}

/**
 * Escapes HTML special characters.
 */
export function escapeHtml(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

const LANGUAGE_ALIASES = new Map([
  ['js', 'javascript'],
  ['jsx', 'javascript'],
  ['mjs', 'javascript'],
  ['cjs', 'javascript'],
  ['javascript', 'javascript'],
  ['ts', 'typescript'],
  ['tsx', 'typescript'],
  ['mts', 'typescript'],
  ['cts', 'typescript'],
  ['typescript', 'typescript'],
  ['py', 'python'],
  ['python', 'python'],
  ['python3', 'python'],
  ['rb', 'ruby'],
  ['ruby', 'ruby'],
  ['rs', 'rust'],
  ['rust', 'rust'],
  ['go', 'go'],
  ['golang', 'go'],
  ['sh', 'shell'],
  ['bash', 'shell'],
  ['zsh', 'shell'],
  ['ksh', 'shell'],
  ['shell', 'shell'],
  ['shellscript', 'shell'],
  ['console', 'shell'],
  ['yml', 'yaml'],
  ['yaml', 'yaml'],
  ['md', 'markdown'],
  ['markdown', 'markdown'],
  ['c++', 'cpp'],
  ['cpp', 'cpp'],
  ['cc', 'cpp'],
  ['cxx', 'cpp'],
  ['c#', 'csharp'],
  ['cs', 'csharp'],
  ['csharp', 'csharp'],
  ['c', 'c'],
  ['h', 'c'],
  ['java', 'java'],
  ['kt', 'kotlin'],
  ['kotlin', 'kotlin'],
  ['swift', 'swift'],
  ['php', 'php'],
  ['sql', 'sql'],
  ['postgres', 'sql'],
  ['postgresql', 'sql'],
  ['psql', 'sql'],
  ['html', 'html'],
  ['htm', 'html'],
  ['xml', 'xml'],
  ['css', 'css'],
  ['scss', 'scss'],
  ['sass', 'sass'],
  ['json', 'json'],
  ['json5', 'json5'],
  ['jsonc', 'json'],
  ['toml', 'toml'],
  ['ini', 'ini'],
  ['diff', 'diff'],
  ['patch', 'diff'],
  ['dockerfile', 'docker'],
  ['docker', 'docker'],
  ['make', 'make'],
  ['makefile', 'make'],
  ['ps1', 'powershell'],
  ['pwsh', 'powershell'],
  ['powershell', 'powershell'],
  ['bat', 'batch'],
  ['cmd', 'batch'],
  ['batch', 'batch'],
  ['ex', 'elixir'],
  ['exs', 'elixir'],
  ['elixir', 'elixir'],
  ['erl', 'erlang'],
  ['erlang', 'erlang'],
  ['hs', 'haskell'],
  ['haskell', 'haskell'],
  ['lua', 'lua'],
  ['pl', 'perl'],
  ['perl', 'perl'],
  ['r', 'r'],
  ['scala', 'scala'],
  ['clj', 'clojure'],
  ['clojure', 'clojure'],
  ['graphql', 'graphql'],
  ['gql', 'graphql'],
  ['plain', 'plaintext'],
  ['plaintext', 'plaintext'],
  ['text', 'plaintext'],
  ['txt', 'plaintext'],
]);

/**
 * Normalizes a fenced code block language tag to a canonical identifier.
 */
export function normalizeLanguageTag(raw) {
  const cleaned = stripBidiChars(raw ?? '')
    .trim()
    .replace(/^`+|`+$/g, '')
    .trim();
  const token = (cleaned.split(/\s+/)[0] || '').toLowerCase();
  if (!token) return 'plaintext';
  if (LANGUAGE_ALIASES.has(token)) {
    return LANGUAGE_ALIASES.get(token);
  }
  if (/^[a-z0-9][a-z0-9_-]{0,31}$/.test(token)) {
    return token;
  }
  return 'plaintext';
}

/**
 * Slugifies a title into a URL/anchor-safe slug bounded to `^[a-z0-9][a-z0-9_-]{1,119}$`.
 */
export function slugifyTitle(title, options = {}) {
  const maxLength = Math.max(2, Math.min(120, Number(options.maxLength) || 120));
  const fallback = 'article';

  const normalizePart = (raw) => {
    const noBidi = stripBidiChars(raw ?? '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '');
    return noBidi
      .toLowerCase()
      .replace(/[^a-z0-9_-]+/g, '-')
      .replace(/-{2,}/g, '-')
      .replace(/^[-_]+|[-_]+$/g, '');
  };

  let base = normalizePart(title);
  if (!base) {
    base = fallback;
  }
  // Ensure first char is [a-z0-9]
  base = base.replace(/^[^a-z0-9]+/, '');
  if (!base) {
    base = fallback;
  }

  const suffixRaw = options.uniqueSuffix !== undefined && options.uniqueSuffix !== null
    ? normalizePart(String(options.uniqueSuffix))
    : '';

  let slug;
  if (suffixRaw) {
    const allowedBaseLen = Math.max(1, maxLength - suffixRaw.length - 1);
    const trimmedBase = base.slice(0, allowedBaseLen).replace(/[-_]+$/g, '') || 'a';
    slug = `${trimmedBase}-${suffixRaw}`;
  } else {
    slug = base;
  }

  slug = slug.slice(0, maxLength).replace(/[-_]+$/g, '');
  if (!/^[a-z0-9]/.test(slug)) {
    slug = fallback;
  }
  if (slug.length < 2) {
    slug = `${slug}-1`;
  }
  return slug;
}

const HTML_NAMED_ENTITIES = new Map([
  ['amp', '&'],
  ['lt', '<'],
  ['gt', '>'],
  ['quot', '"'],
  ['apos', "'"],
  ['nbsp', '\u00A0'],
  ['colon', ':'],
  ['sol', '/'],
  ['bsol', '\\'],
  ['tab', '\t'],
  ['newline', '\n'],
  ['lpar', '('],
  ['rpar', ')'],
  ['num', '#'],
  ['quest', '?'],
  ['equals', '='],
  ['semi', ';'],
  ['comma', ','],
  ['period', '.'],
  ['excl', '!'],
  ['commat', '@'],
  ['dollar', '$'],
  ['percnt', '%'],
  ['ast', '*'],
  ['plus', '+'],
  ['hyphen', '-'],
  ['lowbar', '_'],
  ['tilde', '~'],
  ['ndash', '\u2013'],
  ['mdash', '\u2014'],
  ['lsquo', '\u2018'],
  ['rsquo', '\u2019'],
  ['ldquo', '\u201C'],
  ['rdquo', '\u201D'],
  ['hellip', '\u2026'],
  ['copy', '\u00A9'],
  ['reg', '\u00AE'],
  ['trade', '\u2122'],
]);

const CP1252_C1 = [
  '\u20AC', '\u0081', '\u201A', '\u0192', '\u201E', '\u2026', '\u2020', '\u2021',
  '\u02C6', '\u2030', '\u0160', '\u2039', '\u0152', '\u008D', '\u017D', '\u008F',
  '\u0090', '\u2018', '\u2019', '\u201C', '\u201D', '\u2022', '\u2013', '\u2014',
  '\u02DC', '\u2122', '\u0161', '\u203A', '\u0153', '\u009D', '\u017E', '\u0178',
];

function decodeNumericCodePoint(cp) {
  if (!Number.isFinite(cp) || cp <= 0 || (cp >= 0xD800 && cp <= 0xDFFF) || cp > 0x10FFFF) {
    return '\uFFFD';
  }
  if (cp >= 0x80 && cp <= 0x9F) {
    return CP1252_C1[cp - 0x80];
  }
  try {
    return String.fromCodePoint(cp);
  } catch {
    return '\uFFFD';
  }
}

/**
 * Decodes HTML numeric (decimal/hex, with or without semicolon) and named entities.
 */
function decodeHtmlEntities(raw) {
  return String(raw ?? '').replace(/&(?:#([xX][0-9a-fA-F]+|[0-9]+);?|([a-zA-Z][a-zA-Z0-9]*);?)/g, (full, num, named) => {
    if (num) {
      const cp = num[0] === 'x' || num[0] === 'X'
        ? Number.parseInt(num.slice(1), 16)
        : Number.parseInt(num, 10);
      return decodeNumericCodePoint(cp);
    }
    if (named) {
      const lower = named.toLowerCase();
      if (HTML_NAMED_ENTITIES.has(named)) return HTML_NAMED_ENTITIES.get(named);
      if (HTML_NAMED_ENTITIES.has(lower)) return HTML_NAMED_ENTITIES.get(lower);
    }
    return full;
  });
}

/**
 * Strict fail-closed URI validator.
 * Decodes HTML entities and strips ASCII controls + BIDI chars before inspecting scheme.
 */
function sanitizeUri(rawUri, { kind = 'link' } = {}) {
  const decoded = decodeHtmlEntities(stripBidiChars(rawUri ?? ''));
  // Strip ASCII control characters (0x00-0x20, 0x7F) when checking scheme/structure
  // per WHATWG URL parser (which ignores ASCII tabs/newlines) and defense against "java\tscript:".
  const trimmed = decoded.trim();
  if (!trimmed) return null;

  // Strip all ASCII controls and whitespace for scheme inspection
  const collapsed = trimmed.replace(/[\x00-\x20\x7F]+/g, '');
  if (!collapsed) return null;

  // Block protocol-relative //evil.com and backslash-relative /\evil.com
  if (collapsed.startsWith('//') || collapsed.startsWith('/\\') || collapsed.startsWith('\\')) {
    return null;
  }

  if (kind === 'link') {
    if (collapsed.startsWith('#')) {
      return trimmed.replace(/[\x00-\x1F\x7F]/g, '');
    }
    if (collapsed.startsWith('/') && !collapsed.startsWith('//')) {
      return trimmed.replace(/[\x00-\x1F\x7F]/g, '');
    }
  }

  // Scheme check on control-stripped URI
  const schemeMatch = /^([a-zA-Z][a-zA-Z0-9+.-]*):/.exec(collapsed);
  if (!schemeMatch) {
    return null;
  }
  const scheme = schemeMatch[1].toLowerCase();

  if (kind === 'image') {
    if (scheme !== 'https' && scheme !== 'http') {
      return null;
    }
  } else {
    if (scheme !== 'https' && scheme !== 'http' && scheme !== 'mailto' && scheme !== 'tel') {
      return null;
    }
  }

  if (scheme === 'https' || scheme === 'http') {
    // Reject if embedded control chars or spaces inside scheme/authority
    const candidate = trimmed.replace(/[\x00-\x1F\x7F]/g, '');
    try {
      const parsed = new URL(candidate);
      if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
      if (!parsed.hostname) return null;
      return candidate;
    } catch {
      return null;
    }
  }

  if (scheme === 'mailto') {
    const clean = collapsed;
    if (clean.length <= 7 || /[\s<>"']/.test(clean)) return null;
    return clean;
  }

  if (scheme === 'tel') {
    const clean = collapsed;
    if (!/^tel:[+0-9().-]+$/i.test(clean)) return null;
    return clean;
  }

  return null;
}

function isDefaultImageAlt(alt) {
  return /^\s*image\s+description\s*$/i.test(String(alt ?? ''));
}

// ============================================================================
// Markdown AST Parser (strict linear O(N) inline & block scanning)
// ============================================================================

function buildInlineIndex(str) {
  const len = str.length;
  const codeSpanEnd = new Map();
  const bracketMatch = new Int32Array(len).fill(-1);
  const bracketStack = [];
  const absentTickFrom = new Map();

  const findCodeSpanEnd = (start) => {
    let ticks = 0;
    while (start + ticks < len && str[start + ticks] === '`') ticks++;
    const absentFrom = absentTickFrom.get(ticks);
    if (absentFrom !== undefined && start + ticks >= absentFrom) {
      return { ticks, closeEnd: -1 };
    }
    let j = start + ticks;
    while (j < len) {
      if (str[j] === '`') {
        let closeTicks = 0;
        while (j + closeTicks < len && str[j + closeTicks] === '`') closeTicks++;
        if (closeTicks === ticks) {
          return { ticks, closeEnd: j + closeTicks };
        }
        j += closeTicks;
      } else {
        j++;
      }
    }
    absentTickFrom.set(ticks, Math.min(absentFrom ?? Infinity, start + ticks));
    return { ticks, closeEnd: -1 };
  };

  let i = 0;
  while (i < len) {
    const ch = str[i];
    if (ch === '\\' && i + 1 < len) {
      i += 2;
      continue;
    }
    if (ch === '`') {
      const { ticks, closeEnd } = findCodeSpanEnd(i);
      if (closeEnd !== -1) {
        codeSpanEnd.set(i, { ticks, closeEnd });
        i = closeEnd;
      } else {
        i += ticks;
      }
      continue;
    }
    if (ch === '[') {
      bracketStack.push(i);
      i++;
      continue;
    }
    if (ch === ']') {
      if (bracketStack.length > 0) {
        const openIdx = bracketStack.pop();
        bracketMatch[openIdx] = i;
      }
      i++;
      continue;
    }
    i++;
  }

  return {
    codeSpanEnd,
    bracketMatch,
    noCloseAngleFrom: Infinity,
    noCloseCommentFrom: Infinity,
    noCloseParenFrom: Infinity,
  };
}

function findClosingDelimiter(str, startIdx, endIdx, delim, idx, localAbsent) {
  const absentFrom = localAbsent.get(delim);
  if (absentFrom !== undefined && startIdx >= absentFrom) {
    return -1;
  }
  let i = startIdx;
  while (i < endIdx) {
    if (str[i] === '\\' && i + 1 < endIdx) {
      i += 2;
      continue;
    }
    if (str[i] === '`') {
      const span = idx.codeSpanEnd.get(i);
      if (span && span.closeEnd <= endIdx) {
        i = span.closeEnd;
        continue;
      }
      let ticks = 0;
      while (i + ticks < endIdx && str[i + ticks] === '`') ticks++;
      i += ticks;
      continue;
    }
    if (i + delim.length <= endIdx && str.startsWith(delim, i)) {
      return i;
    }
    i++;
  }
  localAbsent.set(delim, Math.min(absentFrom ?? Infinity, startIdx));
  return -1;
}

function isWordChar(ch) {
  return Boolean(ch && /[A-Za-z0-9]/.test(ch));
}

function parseLinkOrImageDestination(str, openParenIdx, endIdx, idx) {
  if (openParenIdx + 1 >= idx.noCloseParenFrom) {
    return null;
  }
  let i = openParenIdx + 1;
  while (i < endIdx && (str[i] === ' ' || str[i] === '\t')) i++;
  if (i >= endIdx) {
    if (endIdx === str.length) idx.noCloseParenFrom = Math.min(idx.noCloseParenFrom, openParenIdx + 1);
    return null;
  }

  let url = '';
  if (str[i] === '<') {
    const closeAngle = i + 1 >= idx.noCloseAngleFrom ? -1 : str.indexOf('>', i + 1);
    if (closeAngle === -1 || closeAngle >= endIdx) {
      if (closeAngle === -1) idx.noCloseAngleFrom = Math.min(idx.noCloseAngleFrom, i + 1);
      return null;
    }
    if (str.slice(i + 1, closeAngle).includes('\n')) return null;
    url = str.slice(i + 1, closeAngle);
    i = closeAngle + 1;
  } else {
    let depth = 0;
    const urlStart = i;
    while (i < endIdx) {
      const ch = str[i];
      if (ch === '\\' && i + 1 < endIdx) {
        i += 2;
        continue;
      }
      if (ch === '(') {
        depth++;
        i++;
      } else if (ch === ')') {
        if (depth === 0) break;
        depth--;
        i++;
      } else if (ch === ' ' || ch === '\t' || ch === '\n') {
        break;
      } else {
        i++;
      }
    }
    url = str.slice(urlStart, i).replace(/\\([\\`*_{}[\]()#+\-.!|<>])/g, '$1');
  }

  while (i < endIdx && (str[i] === ' ' || str[i] === '\t')) i++;

  let title = '';
  if (i < endIdx && (str[i] === '"' || str[i] === "'" || str[i] === '(')) {
    const closeQuote = str[i] === '(' ? ')' : str[i];
    i++;
    const titleStart = i;
    while (i < endIdx && str[i] !== closeQuote) {
      if (str[i] === '\\' && i + 1 < endIdx) {
        i += 2;
      } else {
        i++;
      }
    }
    if (i >= endIdx) {
      if (endIdx === str.length) idx.noCloseParenFrom = Math.min(idx.noCloseParenFrom, openParenIdx + 1);
      return null;
    }
    title = str.slice(titleStart, i).replace(/\\([\\`*_{}[\]()#+\-.!"'])/g, '$1');
    i++;
    while (i < endIdx && (str[i] === ' ' || str[i] === '\t')) i++;
  }

  if (i >= endIdx || str[i] !== ')') {
    if (i >= str.length) {
      idx.noCloseParenFrom = Math.min(idx.noCloseParenFrom, openParenIdx + 1);
    }
    return null;
  }
  return { url, title, endIdx: i + 1 };
}

function pushTextNode(nodes, text) {
  if (!text) return;
  const last = nodes[nodes.length - 1];
  if (last && last.type === 'text') {
    last.value += text;
  } else {
    nodes.push({ type: 'text', value: text });
  }
}

function parseInlineRange(str, start, end, idx, insideLink) {
  const nodes = [];
  const localAbsent = new Map();
  let noValidUnderscoreFrom = Infinity;
  let i = start;

  while (i < end) {
    const ch = str[i];

    // Hard / soft line break
    if (ch === '\n') {
      const last = nodes[nodes.length - 1];
      if (last && last.type === 'text' && last.value.endsWith('  ')) {
        last.value = last.value.replace(/ +$/, '');
        if (!last.value) nodes.pop();
        nodes.push({ type: 'hardBreak' });
      } else {
        nodes.push({ type: 'softBreak' });
      }
      i++;
      continue;
    }

    // Backslash escape
    if (ch === '\\' && i + 1 < end) {
      const next = str[i + 1];
      if (next === '\n') {
        nodes.push({ type: 'hardBreak' });
        i += 2;
        continue;
      }
      if (/[\\`*_{}[\]()#+\-.!|<>~"'&]/.test(next)) {
        pushTextNode(nodes, next);
        i += 2;
        continue;
      }
    }

    // Inline code span (O(1) via precomputed index)
    if (ch === '`') {
      const span = idx.codeSpanEnd.get(i);
      if (span && span.closeEnd <= end) {
        let code = str.slice(i + span.ticks, span.closeEnd - span.ticks).replace(/\n/g, ' ');
        if (code.length >= 2 && code.startsWith(' ') && code.endsWith(' ') && /[^ ]/.test(code)) {
          code = code.slice(1, -1);
        }
        nodes.push({ type: 'inlineCode', value: code });
        i = span.closeEnd;
        continue;
      }
      let ticks = 0;
      while (i + ticks < end && str[i + ticks] === '`') ticks++;
      pushTextNode(nodes, '`'.repeat(ticks));
      i += ticks;
      continue;
    }

    // Image ![alt](src "title") (O(1) bracket check via precomputed bracketMatch)
    if (ch === '!' && i + 1 < end && str[i + 1] === '[') {
      const closeBracket = idx.bracketMatch[i + 1];
      if (closeBracket !== -1 && closeBracket + 1 < end && str[closeBracket + 1] === '(') {
        const dest = parseLinkOrImageDestination(str, closeBracket + 1, end, idx);
        if (dest) {
          const rawAlt = str.slice(i + 2, closeBracket);
          const safeSrc = sanitizeUri(dest.url, { kind: 'image' });
          const alt = isDefaultImageAlt(rawAlt) ? '' : rawAlt;
          if (safeSrc) {
            nodes.push({
              type: 'image',
              src: safeSrc,
              alt,
              ...(dest.title ? { title: dest.title } : {}),
            });
          } else if (alt) {
            pushTextNode(nodes, alt);
          }
          i = dest.endIdx;
          continue;
        }
      }
    }

    // Link [text](href "title") (O(1) bracket check via precomputed bracketMatch)
    if (ch === '[' && !insideLink) {
      const closeBracket = idx.bracketMatch[i];
      if (closeBracket !== -1 && closeBracket + 1 < end && str[closeBracket + 1] === '(') {
        const dest = parseLinkOrImageDestination(str, closeBracket + 1, end, idx);
        if (dest) {
          const safeHref = sanitizeUri(dest.url, { kind: 'link' });
          const children = parseInlineRange(str, i + 1, closeBracket, idx, true);
          if (safeHref) {
            nodes.push({
              type: 'link',
              href: safeHref,
              ...(dest.title ? { title: dest.title } : {}),
              children,
            });
          } else {
            nodes.push(...children);
          }
          i = dest.endIdx;
          continue;
        }
      }
    }

    // Autolink <https://...> or raw HTML inline <tag...> / <!--...-->
    if (ch === '<') {
      if (str.startsWith('<!--', i)) {
        const commentEnd = i + 4 >= idx.noCloseCommentFrom ? -1 : str.indexOf('-->', i + 4);
        if (commentEnd !== -1 && commentEnd + 3 <= end) {
          nodes.push({ type: 'htmlInline', value: str.slice(i, commentEnd + 3) });
          i = commentEnd + 3;
          continue;
        }
        if (commentEnd === -1) {
          idx.noCloseCommentFrom = Math.min(idx.noCloseCommentFrom, i + 4);
        }
      }
      const closeAngle = i + 1 >= idx.noCloseAngleFrom ? -1 : str.indexOf('>', i + 1);
      if (closeAngle !== -1 && closeAngle < end) {
        const inner = str.slice(i + 1, closeAngle);
        if (!inner.includes('\n')) {
          if (/^https?:\/\/[^\s<>]+$/i.test(inner) && !insideLink) {
            const safeHref = sanitizeUri(inner, { kind: 'link' });
            if (safeHref) {
              nodes.push({
                type: 'link',
                href: safeHref,
                children: [{ type: 'text', value: inner }],
              });
              i = closeAngle + 1;
              continue;
            }
          }
          if (/^\/?[a-zA-Z][a-zA-Z0-9:-]*(?:\s[^<>]*)?\/?$/.test(inner)) {
            nodes.push({ type: 'htmlInline', value: str.slice(i, closeAngle + 1) });
            i = closeAngle + 1;
            continue;
          }
        }
      } else if (closeAngle === -1) {
        idx.noCloseAngleFrom = Math.min(idx.noCloseAngleFrom, i + 1);
      }
    }

    // Strikethrough ~~text~~
    if (ch === '~' && i + 1 < end && str[i + 1] === '~') {
      const close = findClosingDelimiter(str, i + 2, end, '~~', idx, localAbsent);
      if (close !== -1 && close > i + 2) {
        nodes.push({
          type: 'delete',
          children: parseInlineRange(str, i + 2, close, idx, insideLink),
        });
        i = close + 2;
        continue;
      }
    }

    // Strong **...** or __...__
    if ((ch === '*' && i + 1 < end && str[i + 1] === '*') || (ch === '_' && i + 1 < end && str[i + 1] === '_')) {
      const delim = ch + ch;
      const canOpen = ch === '*' || !isWordChar(str[i - 1]);
      if (canOpen) {
        const close = findClosingDelimiter(str, i + 2, end, delim, idx, localAbsent);
        if (close !== -1 && close > i + 2 && (ch === '*' || !isWordChar(str[close + 2]))) {
          nodes.push({
            type: 'strong',
            children: parseInlineRange(str, i + 2, close, idx, insideLink),
          });
          i = close + 2;
          continue;
        }
      }
    }

    // Emphasis *...* or _..._
    if (ch === '*' || ch === '_') {
      const canOpen = ch === '*' || !isWordChar(str[i - 1]);
      if (canOpen && !(ch === '_' && i + 1 >= noValidUnderscoreFrom)) {
        let close = findClosingDelimiter(str, i + 1, end, ch, idx, localAbsent);
        while (close !== -1 && ch === '_' && close + 1 < end && isWordChar(str[close + 1])) {
          close = findClosingDelimiter(str, close + 1, end, ch, idx, localAbsent);
        }
        if (close === -1 && ch === '_') {
          noValidUnderscoreFrom = Math.min(noValidUnderscoreFrom, i + 1);
        }
        if (close !== -1 && close > i + 1 && !/^\s/.test(str[i + 1]) && !/\s$/.test(str[close - 1])) {
          nodes.push({
            type: 'emphasis',
            children: parseInlineRange(str, i + 1, close, idx, insideLink),
          });
          i = close + 1;
          continue;
        }
      }
    }

    pushTextNode(nodes, ch);
    i++;
  }

  return nodes;
}

export function parseInlineMarkdown(input, options = {}) {
  const { insideLink = false } = options;
  const str = stripBidiChars(input ?? '');
  if (!str) return [];
  const idx = buildInlineIndex(str);
  return parseInlineRange(str, 0, str.length, idx, insideLink);
}

function inlineNodesToPlainText(nodes) {
  let out = '';
  for (const node of nodes) {
    if (node.type === 'text' || node.type === 'inlineCode') {
      out += node.value;
    } else if (node.type === 'image') {
      out += node.alt || '';
    } else if (node.type === 'hardBreak' || node.type === 'softBreak') {
      out += ' ';
    } else if (Array.isArray(node.children)) {
      out += inlineNodesToPlainText(node.children);
    }
  }
  return out.replace(/\s+/g, ' ').trim();
}

function isThematicBreakLine(line) {
  return /^[ ]{0,3}(?:(\*[ ]*){3,}|(-[ ]*){3,}|(_[ ]*){3,})$/.test(line);
}

function parseAtxHeadingLine(line) {
  const match = /^[ ]{0,3}(#{1,6})(?:[ \t]+(.*))?$/.exec(line);
  if (!match) return null;
  const depth = match[1].length;
  let content = (match[2] ?? '').trim();
  content = content.replace(/[ \t]+#+[ \t]*$/, '').replace(/^#+[ \t]*$/, '').trim();
  return { depth, content };
}

function parseOpeningFence(line) {
  const match = /^[ ]{0,3}(`{3,}|~{3,})(.*)$/.exec(line);
  if (!match) return null;
  const fence = match[1];
  const info = match[2].trim();
  if (fence[0] === '`' && info.includes('`')) return null;
  return { fenceChar: fence[0], fenceLen: fence.length, info };
}

function isClosingFenceLine(line, fenceChar, minLen) {
  const trimmed = line.replace(/[ \t]+$/, '');
  const match = /^[ ]{0,3}(`+|~+)$/.exec(trimmed);
  if (!match) return false;
  return match[1][0] === fenceChar && match[1].length >= minLen;
}

function splitTableRow(line) {
  let trimmed = line.trim();
  if (trimmed.startsWith('|')) trimmed = trimmed.slice(1);
  if (trimmed.endsWith('|') && !trimmed.endsWith('\\|')) trimmed = trimmed.slice(0, -1);

  const cells = [];
  let current = '';
  for (let i = 0; i < trimmed.length; i++) {
    const ch = trimmed[i];
    if (ch === '\\' && trimmed[i + 1] === '|') {
      current += '|';
      i++;
    } else if (ch === '`') {
      let ticks = 0;
      while (i + ticks < trimmed.length && trimmed[i + ticks] === '`') ticks++;
      const open = trimmed.slice(i, i + ticks);
      current += open;
      i += ticks;
      while (i < trimmed.length) {
        if (trimmed[i] === '`') {
          let closeTicks = 0;
          while (i + closeTicks < trimmed.length && trimmed[i + closeTicks] === '`') closeTicks++;
          current += trimmed.slice(i, i + closeTicks);
          i += closeTicks;
          if (closeTicks === ticks) break;
        } else {
          current += trimmed[i];
          i++;
        }
      }
      i--;
    } else if (ch === '|') {
      cells.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  cells.push(current.trim());
  return cells;
}

function parseTableAlignments(headerLine, delimiterLine) {
  if (!headerLine || !delimiterLine || !headerLine.includes('|') || !delimiterLine.includes('|')) {
    return null;
  }
  let trimmed = delimiterLine.trim();
  if (trimmed.startsWith('|')) trimmed = trimmed.slice(1);
  if (trimmed.endsWith('|')) trimmed = trimmed.slice(0, -1);
  const parts = trimmed.split('|').map(s => s.trim());
  if (!parts.length) return null;
  const alignments = [];
  for (const part of parts) {
    if (!/^:?-+:?$/.test(part)) return null;
    const left = part.startsWith(':');
    const right = part.endsWith(':');
    if (left && right) alignments.push('center');
    else if (left) alignments.push('left');
    else if (right) alignments.push('right');
    else alignments.push(null);
  }
  const headers = splitTableRow(headerLine);
  if (headers.length !== alignments.length) return null;
  return { headers, alignments };
}

function parseListMarker(line) {
  const ul = /^([ ]{0,3})([-*+])[ \t]+(.*)$/.exec(line);
  if (ul) {
    return {
      ordered: false,
      start: 1,
      marker: ul[2],
      indent: ul[1].length + 2,
      content: ul[3],
    };
  }
  const ol = /^([ ]{0,3})(\d{1,9})([.)])[ \t]+(.*)$/.exec(line);
  if (ol) {
    return {
      ordered: true,
      start: Number.parseInt(ol[2], 10),
      marker: ol[3],
      indent: ol[1].length + ol[2].length + 2,
      content: ol[4],
    };
  }
  return null;
}

function isRawHtmlBlockStart(line) {
  const trimmed = line.trim();
  if (!trimmed.startsWith('<')) return false;
  if (trimmed.startsWith('<!--')) return true;
  if (/^<\/?[a-zA-Z][a-zA-Z0-9:-]*(?:\s|>|\/|$)/.test(trimmed)) return true;
  return false;
}

function allocateHeadingId(text, usedHeadingIds) {
  const base = slugifyTitle(text || 'section');
  if (!usedHeadingIds.has(base)) {
    usedHeadingIds.add(base);
    return base;
  }
  let suffix = 1;
  while (usedHeadingIds.has(`${base}-${suffix}`)) {
    suffix++;
  }
  const id = `${base}-${suffix}`;
  usedHeadingIds.add(id);
  return id;
}

function parseBlocksFromLines(lines, usedHeadingIds) {
  const blocks = [];
  let i = 0;

  const canInterruptParagraph = (line, nextLine) => {
    if (!line.trim()) return true;
    if (parseOpeningFence(line)) return true;
    if (parseAtxHeadingLine(line)) return true;
    if (/^[ ]{0,3}>/.test(line)) return true;
    if (isThematicBreakLine(line)) return true;
    if (parseListMarker(line)) return true;
    if (parseTableAlignments(line, nextLine)) return true;
    if (isRawHtmlBlockStart(line)) return true;
    return false;
  };

  while (i < lines.length) {
    const line = lines[i];

    // Blank line
    if (!line.trim()) {
      i++;
      continue;
    }

    // Fenced code block
    const fence = parseOpeningFence(line);
    if (fence) {
      const codeLines = [];
      i++;
      while (i < lines.length && !isClosingFenceLine(lines[i], fence.fenceChar, fence.fenceLen)) {
        codeLines.push(lines[i]);
        i++;
      }
      if (i < lines.length) i++;
      blocks.push({
        type: 'codeBlock',
        language: normalizeLanguageTag(fence.info),
        code: codeLines.join('\n'),
      });
      continue;
    }

    // Indented code block (4 spaces or 1 tab)
    if (/^(?: {4}|\t)/.test(line)) {
      const codeLines = [];
      while (i < lines.length) {
        if (!lines[i].trim()) {
          // Include blank line only if followed by more indented code
          let peek = i;
          while (peek < lines.length && !lines[peek].trim()) peek++;
          if (peek < lines.length && /^(?: {4}|\t)/.test(lines[peek])) {
            while (i < peek) {
              codeLines.push('');
              i++;
            }
            continue;
          }
          break;
        }
        if (!/^(?: {4}|\t)/.test(lines[i])) break;
        codeLines.push(lines[i].startsWith('\t') ? lines[i].slice(1) : lines[i].slice(4));
        i++;
      }
      blocks.push({
        type: 'codeBlock',
        language: 'plaintext',
        code: codeLines.join('\n'),
      });
      continue;
    }

    // ATX Heading
    const heading = parseAtxHeadingLine(line);
    if (heading) {
      const children = parseInlineMarkdown(heading.content);
      const text = inlineNodesToPlainText(children);
      const id = allocateHeadingId(text, usedHeadingIds);
      blocks.push({
        type: 'heading',
        depth: heading.depth,
        id,
        text,
        children,
      });
      i++;
      continue;
    }

    // Thematic break (must be checked before list marker because `- - -` starts with `-`)
    if (isThematicBreakLine(line)) {
      blocks.push({ type: 'thematicBreak' });
      i++;
      continue;
    }

    // Blockquote
    if (/^[ ]{0,3}>/.test(line)) {
      const quoteLines = [];
      while (i < lines.length) {
        if (/^[ ]{0,3}>/.test(lines[i])) {
          quoteLines.push(lines[i].replace(/^[ ]{0,3}> ?/, ''));
          i++;
        } else if (lines[i].trim() && !canInterruptParagraph(lines[i], lines[i + 1]) && quoteLines.length && quoteLines[quoteLines.length - 1].trim()) {
          quoteLines.push(lines[i]);
          i++;
        } else {
          break;
        }
      }
      blocks.push({
        type: 'blockquote',
        children: parseBlocksFromLines(quoteLines, usedHeadingIds),
      });
      continue;
    }

    // GFM-style pipe table
    const tableHeader = parseTableAlignments(line, lines[i + 1]);
    if (tableHeader) {
      const { headers, alignments } = tableHeader;
      const head = headers.map((cellText, colIdx) => ({
        type: 'tableCell',
        align: alignments[colIdx] ?? null,
        children: parseInlineMarkdown(cellText),
      }));
      i += 2;
      const rows = [];
      while (i < lines.length && lines[i].trim() && lines[i].includes('|') && !parseOpeningFence(lines[i])) {
        const rawCells = splitTableRow(lines[i]);
        const rowCells = alignments.map((align, colIdx) => ({
          type: 'tableCell',
          align: align ?? null,
          children: parseInlineMarkdown(rawCells[colIdx] ?? ''),
        }));
        rows.push(rowCells);
        i++;
      }
      blocks.push({
        type: 'table',
        alignments,
        head,
        rows,
      });
      continue;
    }

    // Ordered / unordered list
    const firstList = parseListMarker(line);
    if (firstList) {
      const ordered = firstList.ordered;
      const start = firstList.start;
      const items = [];
      while (i < lines.length) {
        const marker = parseListMarker(lines[i]);
        if (!marker || marker.ordered !== ordered) break;
        const itemLines = [marker.content];
        i++;
        while (i < lines.length) {
          const nextLine = lines[i];
          if (!nextLine.trim()) {
            let peek = i + 1;
            while (peek < lines.length && !lines[peek].trim()) peek++;
            if (peek < lines.length && (/^(?: {2,}|\t)/.test(lines[peek]))) {
              itemLines.push('');
              i++;
              continue;
            }
            break;
          }
          if (/^(?: {2,}|\t)/.test(nextLine)) {
            itemLines.push(nextLine.startsWith('\t') ? nextLine.slice(1) : nextLine.slice(Math.min(marker.indent, nextLine.search(/[^ ]|$/) || 2)));
            i++;
            continue;
          }
          if (parseListMarker(nextLine) || canInterruptParagraph(nextLine, lines[i + 1])) {
            break;
          }
          itemLines.push(nextLine);
          i++;
        }
        items.push({
          type: 'listItem',
          children: parseBlocksFromLines(itemLines, usedHeadingIds),
        });
      }
      blocks.push({
        type: 'list',
        ordered,
        start,
        children: items,
      });
      continue;
    }

    // Standalone raw HTML block -> escaped fail-closed
    if (isRawHtmlBlockStart(line)) {
      // If the line also contains trailing markdown (like `<script>alert(1)</script> [ok](https://...)`),
      // parse as paragraph so inline markdown on the same line continues to render safely while HTML stays escaped.
      const trimmed = line.trim();
      const singleBlockTagOnly = /^<!--[\s\S]*-->$/.test(trimmed) || /^<(script|style|iframe|svg|math|object|embed|form|div|table)\b[^>]*>[\s\S]*<\/\1>$/i.test(trimmed) || /^<[a-zA-Z][a-zA-Z0-9:-]*(?:\s[^>]*)?\/?>$/.test(trimmed);
      if (singleBlockTagOnly && !/\[[^\]]+\]\([^)]+\)/.test(trimmed)) {
        blocks.push({ type: 'htmlBlock', value: line });
        i++;
        continue;
      }
    }

    // Paragraph
    const paraLines = [line];
    i++;
    while (i < lines.length && !canInterruptParagraph(lines[i], lines[i + 1])) {
      paraLines.push(lines[i]);
      i++;
    }
    blocks.push({
      type: 'paragraph',
      children: parseInlineMarkdown(paraLines.join('\n')),
    });
  }

  return blocks;
}

/**
 * Parses Markdown into an explicit, sanitized AST.
 */
export function parseMarkdownToAst(markdown) {
  const raw = String(markdown ?? '').replace(/\r\n?/g, '\n');
  const cleaned = stripBidiChars(raw);
  const bidiStripped = cleaned !== raw;
  const lines = cleaned.split('\n');
  const usedHeadingIds = new Set();
  const children = parseBlocksFromLines(lines, usedHeadingIds);
  return {
    type: 'document',
    children,
    bidiStripped,
  };
}

// ============================================================================
// AST -> Safe HTML Renderer
// ============================================================================

function renderInlineNodesToHtml(nodes) {
  let out = '';
  for (const node of nodes) {
    switch (node.type) {
      case 'text':
        out += escapeHtml(node.value);
        break;
      case 'inlineCode':
        out += `<code>${escapeHtml(node.value)}</code>`;
        break;
      case 'emphasis':
        out += `<em>${renderInlineNodesToHtml(node.children)}</em>`;
        break;
      case 'strong':
        out += `<strong>${renderInlineNodesToHtml(node.children)}</strong>`;
        break;
      case 'delete':
        out += `<del>${renderInlineNodesToHtml(node.children)}</del>`;
        break;
      case 'link': {
        const href = sanitizeUri(node.href, { kind: 'link' });
        const inner = renderInlineNodesToHtml(node.children);
        if (!href) {
          out += inner;
        } else {
          const isExternal = /^https?:/i.test(href);
          const attrs = [`href="${escapeHtml(href)}"`];
          if (node.title) attrs.push(`title="${escapeHtml(node.title)}"`);
          if (isExternal) {
            attrs.push('rel="noopener noreferrer"', 'target="_blank"');
          }
          out += `<a ${attrs.join(' ')}>${inner}</a>`;
        }
        break;
      }
      case 'image': {
        const src = sanitizeUri(node.src, { kind: 'image' });
        if (src) {
          const alt = isDefaultImageAlt(node.alt) ? '' : String(node.alt ?? '');
          const attrs = [`src="${escapeHtml(src)}"`, `alt="${escapeHtml(alt)}"`];
          if (node.title) attrs.push(`title="${escapeHtml(node.title)}"`);
          out += `<img ${attrs.join(' ')}>`;
        }
        break;
      }
      case 'hardBreak':
        out += '<br>\n';
        break;
      case 'softBreak':
        out += '\n';
        break;
      case 'htmlInline':
        out += escapeHtml(node.value);
        break;
      default:
        break;
    }
  }
  return out;
}

/**
 * Renders a Markdown AST into allowlisted HTML and extracts the Table of Contents.
 */
export function renderAstToHtml(ast, options = {}) {
  const includeHeadingIds = Boolean(options.includeHeadingIds);
  const toc = [];

  const renderBlocks = (blocks) => {
    const out = [];
    for (const block of blocks) {
      switch (block.type) {
        case 'heading': {
          const depth = Math.max(1, Math.min(6, Number(block.depth) || 1));
          const id = block.id || slugifyTitle(block.text || 'section');
          const text = block.text ?? inlineNodesToPlainText(block.children ?? []);
          toc.push({ depth, id, text });
          const idAttr = includeHeadingIds ? ` id="${escapeHtml(id)}"` : '';
          out.push(`<h${depth}${idAttr}>${renderInlineNodesToHtml(block.children ?? [])}</h${depth}>`);
          break;
        }
        case 'paragraph':
          out.push(`<p>${renderInlineNodesToHtml(block.children ?? [])}</p>`);
          break;
        case 'blockquote':
          out.push(`<blockquote>\n${renderBlocks(block.children ?? [])}\n</blockquote>`);
          break;
        case 'list': {
          const tag = block.ordered ? 'ol' : 'ul';
          const startAttr = block.ordered && block.start && block.start !== 1 ? ` start="${Number(block.start)}"` : '';
          const itemsHtml = (block.children ?? []).map((item) => {
            const innerBlocks = item.children ?? [];
            if (innerBlocks.length === 1 && innerBlocks[0].type === 'paragraph') {
              return `<li>${renderInlineNodesToHtml(innerBlocks[0].children ?? [])}</li>`;
            }
            return `<li>${renderBlocks(innerBlocks)}</li>`;
          }).join('\n');
          out.push(`<${tag}${startAttr}>\n${itemsHtml}\n</${tag}>`);
          break;
        }
        case 'codeBlock': {
          const lang = normalizeLanguageTag(block.language);
          out.push(
            `<div class="highlight"><pre class="highlight ${escapeHtml(lang)}"><code class="language-${escapeHtml(lang)}" data-lang="${escapeHtml(lang)}">${escapeHtml(block.code ?? '')}</code></pre></div>`,
          );
          break;
        }
        case 'table': {
          const renderCell = (tag, cell) => {
            const align = cell.align === 'left' || cell.align === 'center' || cell.align === 'right'
              ? ` style="text-align: ${cell.align}"`
              : '';
            return `<${tag}${align}>${renderInlineNodesToHtml(cell.children ?? [])}</${tag}>`;
          };
          const headHtml = `<thead>\n<tr>${(block.head ?? []).map(c => renderCell('th', c)).join('')}</tr>\n</thead>`;
          const rowsHtml = (block.rows ?? []).map(
            row => `<tr>${row.map(c => renderCell('td', c)).join('')}</tr>`,
          ).join('\n');
          const bodyHtml = rowsHtml ? `\n<tbody>\n${rowsHtml}\n</tbody>` : '';
          out.push(`<table>\n${headHtml}${bodyHtml}\n</table>`);
          break;
        }
        case 'thematicBreak':
          out.push('<hr>');
          break;
        case 'htmlBlock':
          out.push(`<p>${escapeHtml(block.value ?? '')}</p>`);
          break;
        default:
          break;
      }
    }
    return out.join('\n');
  };

  const html = renderBlocks(ast?.children ?? []);
  return { html, toc };
}

// ============================================================================
// Fail-Closed HTML5 Allowlist Sanitizer
// ============================================================================

const ALLOWED_HTML_TAGS = new Set([
  'a', 'abbr', 'b', 'blockquote', 'br', 'cite', 'code', 'col', 'colgroup',
  'dd', 'del', 'div', 'dl', 'dt', 'em', 'figcaption', 'figure',
  'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'hr', 'i', 'img', 'kbd',
  'li', 'mark', 'ol', 'p', 'pre', 'q', 's', 'small', 'span', 'strong',
  'sub', 'sup', 'table', 'tbody', 'td', 'tfoot', 'th', 'thead', 'time', 'tr', 'u', 'ul',
]);

const VOID_HTML_TAGS = new Set(['br', 'col', 'hr', 'img']);

const DROP_SUBTREE_TAGS = new Set([
  'script', 'style', 'iframe', 'svg', 'math', 'object', 'embed',
  'noscript', 'template', 'textarea', 'title', 'xmp', 'noembed',
  'noframes', 'plaintext', 'applet', 'button', 'input', 'select', 'option',
]);

function parseTagAttributes(rawAttrs) {
  const attrs = [];
  let i = 0;
  while (i < rawAttrs.length) {
    while (i < rawAttrs.length && /[\s/]/.test(rawAttrs[i])) i++;
    if (i >= rawAttrs.length) break;

    const nameStart = i;
    while (i < rawAttrs.length && !/[\s=/>"'<]/.test(rawAttrs[i])) i++;
    const name = rawAttrs.slice(nameStart, i).toLowerCase();
    if (!name) {
      i++;
      continue;
    }

    while (i < rawAttrs.length && /\s/.test(rawAttrs[i])) i++;
    let value = '';
    if (rawAttrs[i] === '=') {
      i++;
      while (i < rawAttrs.length && /\s/.test(rawAttrs[i])) i++;
      if (rawAttrs[i] === '"' || rawAttrs[i] === "'") {
        const quote = rawAttrs[i++];
        const valStart = i;
        while (i < rawAttrs.length && rawAttrs[i] !== quote) i++;
        value = rawAttrs.slice(valStart, i);
        if (rawAttrs[i] === quote) i++;
      } else {
        const valStart = i;
        while (i < rawAttrs.length && !/[\s>]/.test(rawAttrs[i])) i++;
        value = rawAttrs.slice(valStart, i);
      }
    }
    attrs.push({ name, value: decodeHtmlEntities(stripBidiChars(value)) });
  }
  return attrs;
}

function sanitizeCellAlignStyle(styleValue) {
  for (const decl of String(styleValue ?? '').split(';')) {
    const colonIdx = decl.indexOf(':');
    if (colonIdx === -1) continue;
    const prop = decl.slice(0, colonIdx).trim().toLowerCase();
    const val = decl.slice(colonIdx + 1).trim().toLowerCase();
    if (prop === 'text-align' && (val === 'left' || val === 'center' || val === 'right')) {
      return `text-align: ${val}`;
    }
  }
  return null;
}

function sanitizeTagAttributes(tagName, parsedAttrs) {
  const safeAttrs = new Map();

  for (const { name, value } of parsedAttrs) {
    // Reject all event handlers, srcdoc, formaction, namespaced attributes, arbitrary style
    if (name.startsWith('on') || name === 'srcdoc' || name === 'formaction' || name.includes(':')) {
      continue;
    }

    if (name === 'id') {
      const cleanedId = value.trim();
      if (/^[a-zA-Z0-9_-]{1,120}$/.test(cleanedId)) {
        safeAttrs.set('id', cleanedId);
      }
      continue;
    }

    if (name === 'title' && (tagName === 'a' || tagName === 'img' || tagName === 'abbr')) {
      safeAttrs.set('title', value);
      continue;
    }

    if (name === 'class' && (tagName === 'div' || tagName === 'pre' || tagName === 'code' || tagName === 'span')) {
      const tokens = value
        .split(/\s+/)
        .filter(t => /^(?:highlight|language-[a-z0-9_-]{1,32}|[a-z0-9_-]{1,32})$/.test(t));
      if (tokens.length) {
        safeAttrs.set('class', tokens.join(' '));
      }
      continue;
    }

    if (name === 'data-lang' && tagName === 'code') {
      safeAttrs.set('data-lang', normalizeLanguageTag(value));
      continue;
    }

    if (tagName === 'a' && name === 'href') {
      const safeHref = sanitizeUri(value, { kind: 'link' });
      if (safeHref) {
        safeAttrs.set('href', safeHref);
      }
      continue;
    }

    if (tagName === 'img') {
      if (name === 'src') {
        const safeSrc = sanitizeUri(value, { kind: 'image' });
        if (safeSrc) safeAttrs.set('src', safeSrc);
      } else if (name === 'alt') {
        safeAttrs.set('alt', isDefaultImageAlt(value) ? '' : value);
      } else if ((name === 'width' || name === 'height') && /^\d{1,4}$/.test(value.trim())) {
        safeAttrs.set(name, value.trim());
      }
      continue;
    }

    if (tagName === 'ol' && name === 'start' && /^\d{1,6}$/.test(value.trim())) {
      safeAttrs.set('start', value.trim());
      continue;
    }

    if ((tagName === 'td' || tagName === 'th')) {
      if ((name === 'colspan' || name === 'rowspan') && /^\d{1,3}$/.test(value.trim())) {
        safeAttrs.set(name, value.trim());
      } else if (name === 'style') {
        const align = sanitizeCellAlignStyle(value);
        if (align) safeAttrs.set('style', align);
      }
      continue;
    }

    if ((tagName === 'col' || tagName === 'colgroup') && name === 'span' && /^\d{1,3}$/.test(value.trim())) {
      safeAttrs.set('span', value.trim());
      continue;
    }

    if (tagName === 'time' && name === 'datetime' && /^[0-9T:Z.+ -]{4,40}$/.test(value.trim())) {
      safeAttrs.set('datetime', value.trim());
    }
  }

  // Always enforce target="_blank" rel="noopener noreferrer" on external http/https anchors
  if (tagName === 'a' && safeAttrs.has('href')) {
    const href = safeAttrs.get('href');
    if (/^https?:/i.test(href)) {
      safeAttrs.set('rel', 'noopener noreferrer');
      safeAttrs.set('target', '_blank');
    }
  }

  // Ensure alt="" exists on img if omitted or cleared
  if (tagName === 'img' && safeAttrs.has('src') && !safeAttrs.has('alt')) {
    safeAttrs.set('alt', '');
  }

  return safeAttrs;
}

/**
 * Fail-closed allowlisted HTML5 sanitizer.
 * Strips executable/foreign subtrees, dangerous attributes, and unsafe URI schemes.
 */
export function sanitizeHtmlAllowlist(html) {
  const input = stripBidiChars(html ?? '');
  if (!input) return '';

  let out = '';
  const openStack = [];
  let dropDepth = 0;
  let dropTag = null;
  let i = 0;

  while (i < input.length) {
    const lt = input.indexOf('<', i);
    const textEnd = lt === -1 ? input.length : lt;
    if (textEnd > i) {
      if (dropDepth === 0) {
        const decodedText = decodeHtmlEntities(input.slice(i, textEnd));
        out += escapeHtml(decodedText);
      }
      i = textEnd;
      if (i >= input.length) break;
    }

    // Comment <!-- ... -->
    if (input.startsWith('<!--', i)) {
      const endComment = input.indexOf('-->', i + 4);
      i = endComment === -1 ? input.length : endComment + 3;
      continue;
    }

    // Processing instruction / doctype <! ... > or <? ... >
    if (input[i + 1] === '!' || input[i + 1] === '?') {
      const close = input.indexOf('>', i + 2);
      i = close === -1 ? input.length : close + 1;
      continue;
    }

    // End tag </...>
    if (input[i + 1] === '/') {
      const close = input.indexOf('>', i + 2);
      if (close === -1) break;
      const endName = input.slice(i + 2, close).trim().toLowerCase().replace(/[^a-z0-9:-].*$/, '');
      i = close + 1;

      if (dropDepth > 0) {
        if (endName === dropTag) {
          dropDepth--;
          if (dropDepth === 0) dropTag = null;
        }
        continue;
      }

      if (!ALLOWED_HTML_TAGS.has(endName) || VOID_HTML_TAGS.has(endName)) {
        continue;
      }

      const idx = openStack.lastIndexOf(endName);
      if (idx !== -1) {
        while (openStack.length > idx) {
          const popped = openStack.pop();
          out += `</${popped}>`;
        }
      }
      continue;
    }

    // Start tag <tag ...>
    const tagMatch = /^<([a-zA-Z][a-zA-Z0-9:-]*)/.exec(input.slice(i));
    if (!tagMatch) {
      if (dropDepth === 0) out += '&lt;';
      i++;
      continue;
    }

    const tagName = tagMatch[1].toLowerCase();
    // Scan forward to closing '>' respecting quotes
    let j = i + tagMatch[0].length;
    let inQuote = null;
    while (j < input.length) {
      const c = input[j];
      if (inQuote) {
        if (c === inQuote) inQuote = null;
      } else if (c === '"' || c === "'") {
        inQuote = c;
      } else if (c === '>') {
        break;
      }
      j++;
    }
    if (j >= input.length) {
      // Unclosed tag: drop fail-closed
      break;
    }

    const rawAttrSection = input.slice(i + tagMatch[0].length, j);
    const selfClosing = rawAttrSection.trimEnd().endsWith('/');
    i = j + 1;

    if (dropDepth > 0) {
      if (tagName === dropTag && !selfClosing && !VOID_HTML_TAGS.has(tagName)) {
        dropDepth++;
      }
      continue;
    }

    if (DROP_SUBTREE_TAGS.has(tagName)) {
      if (!selfClosing && !VOID_HTML_TAGS.has(tagName)) {
        dropDepth = 1;
        dropTag = tagName;
      }
      continue;
    }

    if (!ALLOWED_HTML_TAGS.has(tagName)) {
      // Unallowlisted tag (e.g. <form>, <font>, <blink>): strip tag, keep safe inner text
      continue;
    }

    const parsedAttrs = parseTagAttributes(rawAttrSection);
    const safeAttrs = sanitizeTagAttributes(tagName, parsedAttrs);

    // Drop <img> entirely if it has no valid http/https src
    if (tagName === 'img' && !safeAttrs.has('src')) {
      continue;
    }

    const attrStr = [...safeAttrs.entries()]
      .map(([k, v]) => ` ${k}="${escapeHtml(v)}"`)
      .join('');
    out += `<${tagName}${attrStr}>`;

    if (!VOID_HTML_TAGS.has(tagName) && !selfClosing) {
      openStack.push(tagName);
    }
  }

  while (openStack.length > 0) {
    out += `</${openStack.pop()}>`;
  }

  return out;
}

// ============================================================================
// Public High-Level Renderers & Upload Indexer
// ============================================================================

function countWords(text) {
  const cleaned = stripBidiChars(text ?? '');
  const matches = cleaned.match(/[\p{L}\p{N}_]+/gu);
  return matches ? matches.length : 0;
}

/**
 * Full long-form article Markdown renderer.
 * Returns sanitized HTML with heading IDs, TOC, word count, 275-WPM reading time, AST, and BIDI telemetry.
 */
export function renderArticleMarkdown(markdown) {
  const ast = parseMarkdownToAst(markdown);
  const { html, toc } = renderAstToHtml(ast, { includeHeadingIds: true });
  const wordCount = countWords(markdown);
  const readingTimeMinutes = wordCount === 0 ? 0 : Math.ceil(wordCount / WORDS_READ_PER_MINUTE);
  return {
    html,
    toc,
    readingTimeMinutes,
    wordCount,
    ast,
    bidiStripped: ast.bidiStripped,
  };
}

/**
 * Backward-compatible AST-backed safe Markdown renderer (`includeHeadingIds: false`).
 * Emits `<h1>Title</h1>` without `id` attributes and escapes raw `<script>` as `&lt;script&gt;`.
 */
export function renderSafeMarkdown(markdown) {
  const ast = parseMarkdownToAst(markdown);
  return renderAstToHtml(ast, { includeHeadingIds: false }).html;
}

/**
 * Clean-room plain text extractor for PDF/text upload indexing.
 * Browser-safe: guards `Buffer` access so client bundles do not require `node:buffer`.
 */
export function extractIndexableText(buffer, mimeType) {
  if (typeof Buffer === 'undefined' || !Buffer.isBuffer(buffer)) return '';
  if (mimeType === 'text/plain' || mimeType === 'text/markdown' || mimeType === 'text/csv') {
    return stripBidiChars(buffer.toString('utf8')).slice(0, 64 * 1024).trim();
  }
  if (mimeType === 'application/pdf') {
    const raw = buffer.toString('latin1');
    const out = [];
    const re = /\(((?:\\.|[^\\()\r\n]){1,200})\)/g;
    let match;
    while ((match = re.exec(raw)) !== null) {
      const unescaped = match[1]
        .replace(/\\([()\\])/g, '$1')
        .replace(/[^\x20-\x7E]/g, ' ')
        .trim();
      if (unescaped.length >= 2) {
        out.push(unescaped);
      }
      if (out.length >= 4096) break;
    }
    return stripBidiChars(out.join(' ')).replace(/\s+/g, ' ').slice(0, 32 * 1024).trim();
  }
  return '';
}
