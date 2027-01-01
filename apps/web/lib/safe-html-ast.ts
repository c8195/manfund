/**
 * Pure TypeScript fail-closed HTML5 AST parser for sanitized allowlist HTML.
 * Zero React/Next/Node built-in imports; compatible with Node v26.15.1 native type-stripping.
 */

export type SafeTextAlign = 'left' | 'center' | 'right';

export type SafeHtmlAstNode =
  | { type: 'text'; value: string }
  | { type: 'br' }
  | { type: 'hr' }
  | {
      type: 'img';
      src: string;
      alt: string;
      title?: string;
      width?: number;
      height?: number;
    }
  | {
      type: 'element';
      tag: string;
      attrs: Record<string, string>;
      textAlign?: SafeTextAlign;
      children: SafeHtmlAstNode[];
    };

const STRIP_CONTROL_AND_BIDI_RE = /[\u0000\uFEFF\u061C\u200E\u200F\u202A-\u202E\u2066-\u2069]/g;

function stripBidiAndControl(value: string): string {
  return String(value ?? '').replace(STRIP_CONTROL_AND_BIDI_RE, '');
}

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

const HTML_NAMED_ENTITIES = new Map<string, string>([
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

function decodeNumericCodePoint(cp: number): string {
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

export function decodeHtmlEntities(raw: string): string {
  return String(raw ?? '').replace(
    /&(?:#([xX][0-9a-fA-F]+|[0-9]+);?|([a-zA-Z][a-zA-Z0-9]*);?)/g,
    (full, num: string | undefined, named: string | undefined) => {
      if (num) {
        const cp =
          num[0] === 'x' || num[0] === 'X'
            ? Number.parseInt(num.slice(1), 16)
            : Number.parseInt(num, 10);
        return decodeNumericCodePoint(cp);
      }
      if (named) {
        const lower = named.toLowerCase();
        if (HTML_NAMED_ENTITIES.has(named)) return HTML_NAMED_ENTITIES.get(named) ?? full;
        if (HTML_NAMED_ENTITIES.has(lower)) return HTML_NAMED_ENTITIES.get(lower) ?? full;
      }
      return full;
    },
  );
}

export function sanitizeSafeHtmlUri(rawUri: string, kind: 'link' | 'image' = 'link'): string | null {
  const decoded = stripBidiAndControl(decodeHtmlEntities(stripBidiAndControl(rawUri ?? '')));
  const trimmed = decoded.trim();
  if (!trimmed) return null;

  const collapsed = trimmed.replace(/[\x00-\x20\x7F]+/g, '');
  if (!collapsed) return null;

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

  const schemeMatch = /^([a-zA-Z][a-zA-Z0-9+.-]*):/.exec(collapsed);
  if (!schemeMatch) {
    return null;
  }
  const scheme = schemeMatch[1].toLowerCase();

  if (kind === 'image') {
    if (scheme !== 'https' && scheme !== 'http') {
      return null;
    }
  } else if (scheme !== 'https' && scheme !== 'http' && scheme !== 'mailto' && scheme !== 'tel') {
    return null;
  }

  if (scheme === 'https' || scheme === 'http') {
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
    if (collapsed.length <= 7 || /[\s<>"']/.test(collapsed)) return null;
    return collapsed;
  }

  if (scheme === 'tel') {
    if (!/^tel:[+0-9().-]+$/i.test(collapsed)) return null;
    return collapsed;
  }

  return null;
}

interface ParsedRawAttr {
  name: string;
  value: string;
}

function parseTagAttributes(rawAttrs: string): ParsedRawAttr[] {
  const attrs: ParsedRawAttr[] = [];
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
    attrs.push({ name, value: stripBidiAndControl(decodeHtmlEntities(stripBidiAndControl(value))) });
  }
  return attrs;
}

function parseSafeCellTextAlign(styleValue: string): SafeTextAlign | undefined {
  for (const decl of String(styleValue ?? '').split(';')) {
    const colonIdx = decl.indexOf(':');
    if (colonIdx === -1) continue;
    const prop = decl.slice(0, colonIdx).trim().toLowerCase();
    const val = decl.slice(colonIdx + 1).trim().toLowerCase();
    if (prop === 'text-align' && (val === 'left' || val === 'center' || val === 'right')) {
      return val;
    }
  }
  return undefined;
}

function isDefaultImageAlt(alt: string): boolean {
  return /^\s*image\s+description\s*$/i.test(String(alt ?? ''));
}

function sanitizeElementAttributes(
  tagName: string,
  parsedAttrs: ParsedRawAttr[],
): { attrs: Record<string, string>; textAlign?: SafeTextAlign } {
  const attrs: Record<string, string> = {};
  let textAlign: SafeTextAlign | undefined;

  for (const { name, value } of parsedAttrs) {
    if (name.startsWith('on') || name === 'srcdoc' || name === 'formaction' || name.includes(':')) {
      continue;
    }

    if (name === 'id') {
      const cleanedId = value.trim();
      if (/^[a-zA-Z0-9_-]{1,120}$/.test(cleanedId)) {
        attrs.id = cleanedId;
      }
      continue;
    }

    if (name === 'title' && (tagName === 'a' || tagName === 'img' || tagName === 'abbr')) {
      attrs.title = value;
      continue;
    }

    if (name === 'class' && (tagName === 'div' || tagName === 'pre' || tagName === 'code' || tagName === 'span')) {
      const tokens = value
        .split(/\s+/)
        .filter((t) => /^(?:highlight|language-[a-z0-9_-]{1,32}|[a-z0-9_-]{1,32})$/.test(t));
      if (tokens.length > 0) {
        attrs.class = tokens.join(' ');
      }
      continue;
    }

    if (name === 'data-lang' && tagName === 'code') {
      const cleaned = value.trim().toLowerCase();
      if (/^[a-z0-9][a-z0-9_-]{0,31}$/.test(cleaned)) {
        attrs['data-lang'] = cleaned;
      }
      continue;
    }

    if (tagName === 'a' && name === 'href') {
      const safeHref = sanitizeSafeHtmlUri(value, 'link');
      if (safeHref) {
        attrs.href = safeHref;
      }
      continue;
    }

    if (tagName === 'img') {
      if (name === 'src') {
        const safeSrc = sanitizeSafeHtmlUri(value, 'image');
        if (safeSrc) attrs.src = safeSrc;
      } else if (name === 'alt') {
        attrs.alt = isDefaultImageAlt(value) ? '' : value;
      } else if ((name === 'width' || name === 'height') && /^\d{1,4}$/.test(value.trim())) {
        attrs[name] = value.trim();
      }
      continue;
    }

    if (tagName === 'ol' && name === 'start' && /^\d{1,6}$/.test(value.trim())) {
      attrs.start = value.trim();
      continue;
    }

    if (tagName === 'td' || tagName === 'th') {
      if ((name === 'colspan' || name === 'rowspan') && /^\d{1,3}$/.test(value.trim())) {
        attrs[name] = value.trim();
      } else if (name === 'style') {
        const align = parseSafeCellTextAlign(value);
        if (align) textAlign = align;
      }
      continue;
    }

    if ((tagName === 'col' || tagName === 'colgroup') && name === 'span' && /^\d{1,3}$/.test(value.trim())) {
      attrs.span = value.trim();
      continue;
    }

    if (tagName === 'time' && name === 'datetime' && /^[0-9T:Z.+ -]{4,40}$/.test(value.trim())) {
      attrs.datetime = value.trim();
    }
  }

  if (tagName === 'a' && attrs.href && /^https?:/i.test(attrs.href)) {
    attrs.rel = 'noopener noreferrer';
    attrs.target = '_blank';
  }

  if (tagName === 'img' && attrs.src && attrs.alt === undefined) {
    attrs.alt = '';
  }

  return { attrs, textAlign };
}

function pushTextNode(target: SafeHtmlAstNode[], value: string): void {
  if (!value) return;
  const last = target[target.length - 1];
  if (last && last.type === 'text') {
    last.value += value;
  } else {
    target.push({ type: 'text', value });
  }
}

interface OpenElementFrame {
  tag: string;
  node: Extract<SafeHtmlAstNode, { type: 'element' }>;
}

/**
 * Parses sanitized (or arbitrary) HTML into a fail-closed typed AST.
 * Executable tags (`script`, `style`, `iframe`, `svg`, etc.) and unsafe attributes/URIs are dropped.
 */
export function parseSanitizedHtmlToAst(safeHtml: string): SafeHtmlAstNode[] {
  const input = stripBidiAndControl(safeHtml ?? '');
  if (!input) return [];

  const rootChildren: SafeHtmlAstNode[] = [];
  const stack: OpenElementFrame[] = [];
  let dropDepth = 0;
  let dropTag: string | null = null;
  let i = 0;

  const currentChildren = (): SafeHtmlAstNode[] =>
    stack.length > 0 ? stack[stack.length - 1].node.children : rootChildren;

  while (i < input.length) {
    const lt = input.indexOf('<', i);
    const textEnd = lt === -1 ? input.length : lt;
    if (textEnd > i) {
      if (dropDepth === 0) {
        pushTextNode(currentChildren(), stripBidiAndControl(decodeHtmlEntities(input.slice(i, textEnd))));
      }
      i = textEnd;
      if (i >= input.length) break;
    }

    if (input.startsWith('<!--', i)) {
      const endComment = input.indexOf('-->', i + 4);
      i = endComment === -1 ? input.length : endComment + 3;
      continue;
    }

    if (input[i + 1] === '!' || input[i + 1] === '?') {
      const close = input.indexOf('>', i + 2);
      i = close === -1 ? input.length : close + 1;
      continue;
    }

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

      for (let idx = stack.length - 1; idx >= 0; idx--) {
        if (stack[idx].tag === endName) {
          stack.length = idx;
          break;
        }
      }
      continue;
    }

    const tagMatch = /^<([a-zA-Z][a-zA-Z0-9:-]*)/.exec(input.slice(i));
    if (!tagMatch) {
      if (dropDepth === 0) {
        pushTextNode(currentChildren(), '<');
      }
      i++;
      continue;
    }

    const tagName = tagMatch[1].toLowerCase();
    let j = i + tagMatch[0].length;
    let inQuote: string | null = null;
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
      continue;
    }

    const parsedAttrs = parseTagAttributes(rawAttrSection);
    const { attrs, textAlign } = sanitizeElementAttributes(tagName, parsedAttrs);

    if (tagName === 'br') {
      currentChildren().push({ type: 'br' });
      continue;
    }

    if (tagName === 'hr') {
      currentChildren().push({ type: 'hr' });
      continue;
    }

    if (tagName === 'img') {
      if (!attrs.src) continue;
      const imgNode: Extract<SafeHtmlAstNode, { type: 'img' }> = {
        type: 'img',
        src: attrs.src,
        alt: attrs.alt ?? '',
      };
      if (attrs.title) imgNode.title = attrs.title;
      if (attrs.width) imgNode.width = Number.parseInt(attrs.width, 10);
      if (attrs.height) imgNode.height = Number.parseInt(attrs.height, 10);
      currentChildren().push(imgNode);
      continue;
    }

    const elNode: Extract<SafeHtmlAstNode, { type: 'element' }> = {
      type: 'element',
      tag: tagName,
      attrs,
      ...(textAlign ? { textAlign } : {}),
      children: [],
    };
    currentChildren().push(elNode);

    if (!VOID_HTML_TAGS.has(tagName) && !selfClosing) {
      stack.push({ tag: tagName, node: elNode });
    }
  }

  return rootChildren;
}
