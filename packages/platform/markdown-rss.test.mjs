import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  BIDI_CONTROL_RE,
  WORDS_READ_PER_MINUTE,
  escapeHtml,
  extractIndexableText,
  normalizeLanguageTag,
  parseMarkdownToAst,
  renderArticleMarkdown,
  renderAstToHtml,
  renderSafeMarkdown,
  sanitizeHtmlAllowlist,
  slugifyTitle,
  stripBidiChars,
} from './markdown-safe.mjs';
import {
  buildAtomFeed,
  buildRssFeed,
  escapeXml,
  escapeXmlAttribute,
  formatRfc3339Utc,
  formatRfc822Utc,
  inspectSafeLink,
  sanitizeFeedHtml,
  sanitizeXmlText,
} from './safelink.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));

test('markdown-safe.mjs and safelink.mjs have zero node:* imports for browser/Next.js safety', () => {
  const mdSource = readFileSync(join(__dirname, 'markdown-safe.mjs'), 'utf8');
  const slSource = readFileSync(join(__dirname, 'safelink.mjs'), 'utf8');
  assert.doesNotMatch(mdSource, /['"]node:/);
  assert.doesNotMatch(slSource, /['"]node:/);
});

test('BIDI Trojan Source stripping works across stripBidiChars, slugifyTitle, AST, and rendered HTML', () => {
  const trojan = 'Hello\u202Eworld\u2066!\u200F\u061C\u200E\u202A\u202B\u202C\u202D\u2067\u2068\u2069';
  assert.equal(stripBidiChars(trojan), 'Helloworld!');
  assert.equal(BIDI_CONTROL_RE.test('\u202E'), true);
  BIDI_CONTROL_RE.lastIndex = 0;

  const cleanRes = renderArticleMarkdown('# Clean Title\n\nNormal paragraph.');
  assert.equal(cleanRes.bidiStripped, false);

  const dirtyRes = renderArticleMarkdown('# Hello\u202E World\n\nBody with \u2066hidden\u2069 bidi\u200F.');
  assert.equal(dirtyRes.bidiStripped, true);
  assert.doesNotMatch(dirtyRes.html, BIDI_CONTROL_RE);
  assert.equal(dirtyRes.toc[0].text, 'Hello World');
  assert.equal(dirtyRes.toc[0].id, 'hello-world');
});

test('slugifyTitle normalizes diacritics, bounds length, and enforces ^[a-z0-9][a-z0-9_-]{1,119}$', () => {
  const slugPattern = /^[a-z0-9][a-z0-9_-]{1,119}$/;
  const cases = [
    ['Café & Résumé — 2026!', undefined],
    ['', undefined],
    ['!!!---___', undefined],
    ['A', undefined],
    ['\u202EHidden\u2066 Title', { uniqueSuffix: 'ab12' }],
    ['X'.repeat(200), undefined],
    ['Y'.repeat(200), { uniqueSuffix: '9f8e7d' }],
  ];
  for (const [input, opts] of cases) {
    const slug = slugifyTitle(input, opts);
    assert.match(slug, slugPattern, `Failed for input: ${JSON.stringify(input)} -> ${slug}`);
  }
  assert.equal(slugifyTitle('Café & Résumé — 2026!'), 'cafe-resume-2026');
  assert.equal(slugifyTitle('Hello World', { uniqueSuffix: '42' }), 'hello-world-42');
});

test('normalizeLanguageTag normalizes aliases and falls back to plaintext', () => {
  assert.equal(normalizeLanguageTag('js'), 'javascript');
  assert.equal(normalizeLanguageTag('TSX'), 'typescript');
  assert.equal(normalizeLanguageTag('py'), 'python');
  assert.equal(normalizeLanguageTag('rb'), 'ruby');
  assert.equal(normalizeLanguageTag('bash'), 'shell');
  assert.equal(normalizeLanguageTag('yml'), 'yaml');
  assert.equal(normalizeLanguageTag('rs'), 'rust');
  assert.equal(normalizeLanguageTag('md'), 'markdown');
  assert.equal(normalizeLanguageTag(''), 'plaintext');
  assert.equal(normalizeLanguageTag('   '), 'plaintext');
  assert.equal(normalizeLanguageTag('bad<script>'), 'plaintext');
});

test('parseMarkdownToAst + renderAstToHtml handles headings, TOC deduplication, lists, blockquotes, code, and GFM tables', () => {
  const md = [
    '# Intro',
    '',
    '## Intro',
    '',
    '### Intro',
    '',
    '> Quoted **text** with `code_here` and snake_case_name',
    '',
    '1. First item',
    '2. Second item',
    '',
    '- Bullet A',
    '- Bullet B with ~~strike~~',
    '',
    '```js',
    'const x = "<script>alert(1)</script>";',
    '```',
    '',
    '| Left | Center | Right | Default |',
    '| :--- | :---: | ---: | --- |',
    '| a \\| b | mid | 42 | ok |',
    '',
    '---',
  ].join('\n');

  const ast = parseMarkdownToAst(md);
  assert.equal(ast.type, 'document');
  const { html, toc } = renderAstToHtml(ast, { includeHeadingIds: true });
  assert.deepEqual(toc, [
    { depth: 1, id: 'intro', text: 'Intro' },
    { depth: 2, id: 'intro-1', text: 'Intro' },
    { depth: 3, id: 'intro-2', text: 'Intro' },
  ]);
  assert.match(html, /<h1 id="intro">Intro<\/h1>/);
  assert.match(html, /<h2 id="intro-1">Intro<\/h2>/);
  assert.match(html, /<h3 id="intro-2">Intro<\/h3>/);
  assert.match(html, /<blockquote>/);
  assert.match(html, /snake_case_name/);
  assert.doesNotMatch(html, /<em>case<\/em>/);
  assert.match(html, /<ol>\n<li>First item<\/li>/);
  assert.match(html, /<del>strike<\/del>/);
  assert.match(html, /<pre class="highlight javascript"><code class="language-javascript" data-lang="javascript">/);
  assert.match(html, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
  assert.match(html, /<th style="text-align: left">Left<\/th>/);
  assert.match(html, /<th style="text-align: center">Center<\/th>/);
  assert.match(html, /<th style="text-align: right">Right<\/th>/);
  assert.match(html, /<td style="text-align: left">a \| b<\/td>/);
  assert.match(html, /<hr>/);

  // Backward compatibility: renderSafeMarkdown omits heading id attribute
  const safe = renderSafeMarkdown('# Title\n\nBody');
  assert.match(safe, /<h1>Title<\/h1>/);
  assert.doesNotMatch(safe, /id="title"/);
});

test('renderArticleMarkdown computes reading time at 275 WPM', () => {
  assert.equal(WORDS_READ_PER_MINUTE, 275);
  assert.equal(renderArticleMarkdown('').wordCount, 0);
  assert.equal(renderArticleMarkdown('').readingTimeMinutes, 0);

  const words275 = Array.from({ length: 275 }, (_, i) => `word${i}`).join(' ');
  const res275 = renderArticleMarkdown(words275);
  assert.equal(res275.wordCount, 275);
  assert.equal(res275.readingTimeMinutes, 1);

  const words276 = Array.from({ length: 276 }, (_, i) => `word${i}`).join(' ');
  const res276 = renderArticleMarkdown(words276);
  assert.equal(res276.wordCount, 276);
  assert.equal(res276.readingTimeMinutes, 2);
});

test('Markdown AST & sanitizeHtmlAllowlist block XSS payloads, obfuscated URIs, and enforce link/image rules', () => {
  const dangerousVectors = [
    '<script>alert(1)</script>',
    '<style>body{background:url(javascript:alert(1))}</style>',
    '<iframe src="https://evil.example"></iframe>',
    '<svg onload="alert(1)"><circle /></svg>',
    '<math><mi xlink:href="javascript:alert(1)">x</mi></math>',
    '<object data="https://evil.example"></object>',
    '<embed src="https://evil.example">',
    '<form action="https://evil.example"><input type="text"><textarea>x</textarea><button formaction="javascript:alert(1)">Go</button></form>',
    '<noscript><img src=x onerror=alert(1)></noscript>',
    '<template><script>alert(1)</script></template>',
    '<img src="https://example.com/pic.png" onerror="alert(1)" onload="alert(2)">',
    '<a href="javascript:alert(1)" onclick="alert(2)">bad1</a>',
    '<a href="java\tscript:alert(1)">bad2</a>',
    '<a href="&#106;&#97;&#118;&#97;&#115;&#99;&#114;&#105;&#112;&#116;&#58;alert(1)">bad3</a>',
    '<a href="&#x6a;avascript:alert(1)">bad4</a>',
    '<a href="javascript&colon;alert(1)">bad5</a>',
    '<a href="&#106avascript:alert(1)">bad6</a>',
    '<a href="data:text/html,<script>alert(1)</script>">bad7</a>',
    '<a href="vbscript:msgbox(1)">bad8</a>',
    '<a href="file:///etc/passwd">bad9</a>',
    '<a href="//evil.example/phish">bad10</a>',
    '<p style="position:fixed;inset:0" onmouseover="alert(1)">styled</p>',
    '<iframe srcdoc="<script>alert(1)</script>"></iframe>',
  ];

  for (const vec of dangerousVectors) {
    const cleaned = sanitizeHtmlAllowlist(vec);
    assert.doesNotMatch(cleaned, /<(script|style|iframe|svg|math|object|embed|form|input|textarea|button|noscript|template)\b/i);
    assert.doesNotMatch(cleaned, /\bon[a-z]+\s*=/i);
    assert.doesNotMatch(cleaned, /\b(?:srcdoc|formaction|xlink:href)\s*=/i);
    assert.doesNotMatch(cleaned, /href="(?:javascript|data|vbscript|file):/i);
    assert.doesNotMatch(cleaned, /href="\/\//i);
    assert.doesNotMatch(cleaned, /style="position/i);

    const mdRendered = renderArticleMarkdown(vec).html;
    assert.doesNotMatch(mdRendered, /<(script|style|iframe|svg|math|object|embed|form|input|textarea|button|noscript|template)\b/i);
  }

  // Allowed schemes & attributes in sanitizeHtmlAllowlist
  const safeHtml = sanitizeHtmlAllowlist(
    '<a href="https://example.com/a" target="_self" rel="opener">ext</a> ' +
    '<a href="mailto:user@example.invalid">mail</a> ' +
    '<a href="tel:+15550100">call</a> ' +
    '<a href="#section-1">frag</a> ' +
    '<a href="/articles/demo">rel</a> ' +
    '<img src="https://example.com/img.png" alt="Image Description">' +
    '<img src="data:image/png;base64,AAA" alt="blocked">',
  );
  assert.match(safeHtml, /<a href="https:\/\/example\.com\/a" rel="noopener noreferrer" target="_blank">ext<\/a>/);
  assert.match(safeHtml, /<a href="mailto:user@example\.invalid">mail<\/a>/);
  assert.match(safeHtml, /<a href="tel:\+15550100">call<\/a>/);
  assert.match(safeHtml, /<a href="#section-1">frag<\/a>/);
  assert.match(safeHtml, /<a href="\/articles\/demo">rel<\/a>/);
  assert.match(safeHtml, /<img src="https:\/\/example\.com\/img\.png" alt="">/);
  assert.doesNotMatch(safeHtml, /data:image\/png/);

  // Markdown image & link checks
  const md = renderArticleMarkdown(
    '[ext](https://example.com/x) [mail](mailto:hi@example.invalid) [frag](#sec) [path](/p) ' +
    '[bad1](javascript:alert(1)) [bad2](&#x6a;avascript:alert(1)) [bad3](//evil.example) ' +
    '![Image Description](https://example.com/a.jpg) ![badimg](data:text/html,xss)',
  );
  assert.match(md.html, /<a href="https:\/\/example\.com\/x" rel="noopener noreferrer" target="_blank">ext<\/a>/);
  assert.match(md.html, /<a href="mailto:hi@example\.invalid">mail<\/a>/);
  assert.match(md.html, /<a href="#sec">frag<\/a>/);
  assert.match(md.html, /<a href="\/p">path<\/a>/);
  assert.match(md.html, /<img src="https:\/\/example\.com\/a\.jpg" alt="">/);
  assert.doesNotMatch(md.html, /javascript:|data:text|evil\.example/);
});

test('XML 1.0 sanitization, date formatters, RSS 2.0, and Atom 1.0 feeds', () => {
  // Invalid XML 1.0 controls -> U+FFFD, CP1252 remapping, BIDI stripping
  const raw = 'A\tB\nC\rD\x00E\x08F\x0BG\x0CH\x1FI\uFFFEJ\uFFFFK\uD800L\u0080\u0093\u0094\u0099\u202EM🚀';
  const sanitized = sanitizeXmlText(raw);
  assert.equal(sanitized, 'A\tB\nC\rD\uFFFDE\uFFFDF\uFFFDG\uFFFDH\uFFFDI\uFFFDJ\uFFFDK\uFFFDL\u20AC\u201C\u201D\u2122M🚀');
  assert.doesNotMatch(sanitized, BIDI_CONTROL_RE);

  assert.equal(escapeXml('a & b < c > d "e" \'f\''), 'a &amp; b &lt; c &gt; d &quot;e&quot; &apos;f&apos;');
  assert.equal(escapeXmlAttribute('line1\nline2\r"q"'), 'line1&#10;line2&#13;&quot;q&quot;');

  // sanitizeFeedHtml replaces &nbsp; -> &#160; and removes XSS
  const feedHtml = sanitizeFeedHtml('<p>Hello&nbsp;world<script>alert(1)</script></p>');
  assert.equal(feedHtml, '<p>Hello&#160;world</p>');
  assert.doesNotMatch(feedHtml, /&nbsp;/);

  // Date formatters
  assert.equal(formatRfc822Utc('2026-01-05T09:04:03Z'), 'Mon, 05 Jan 2026 09:04:03 +0000');
  assert.equal(formatRfc3339Utc('2026-01-05T09:04:03.456Z'), '2026-01-05T09:04:03Z');

  // RSS 2.0 with CDATA breakout & undeclared entity neutralization
  const rss = buildRssFeed({
    title: 'MAN-FUND Articles',
    link: 'https://manfund.example/articles',
    selfUrl: 'https://manfund.example/api/v1/articles/feed.rss',
    description: 'Long-form publishing & updates',
    items: [
      {
        id: 'art-1',
        title: 'First & <Best> Article\u202E',
        author: 'Alice Synthetic',
        link: 'https://manfund.example/articles/first-article',
        summary: 'Summary\x00 text',
        contentHtml: '<p>Hello&nbsp;world ]]> <script>alert(1)</script></p>',
        publishedAt: '2026-01-05T09:04:03Z',
        tags: ['architecture', 'security'],
      },
    ],
  });
  assert.match(rss, /<rss version="2\.0" xmlns:atom="http:\/\/www\.w3\.org\/2005\/Atom" xmlns:dc="http:\/\/purl\.org\/dc\/elements\/1\.1\/" xmlns:content="http:\/\/purl\.org\/rss\/1\.0\/modules\/content\/">/);
  assert.match(rss, /<atom:link rel="self" type="application\/rss\+xml" href="https:\/\/manfund\.example\/api\/v1\/articles\/feed\.rss"\/>/);
  assert.match(rss, /<dc:creator>Alice Synthetic<\/dc:creator>/);
  assert.match(rss, /<pubDate>Mon, 05 Jan 2026 09:04:03 \+0000<\/pubDate>/);
  assert.match(rss, /<content:encoded><!\[CDATA\[<p>Hello&#160;world \]\]&gt; <\/p>\]\]><\/content:encoded>/);
  assert.equal((rss.match(/\]\]>/g) || []).length, 1);
  assert.match(rss, /<category>architecture<\/category>/);
  assert.match(rss, /<category>security<\/category>/);
  assert.doesNotMatch(rss, /&nbsp;/);
  assert.doesNotMatch(rss, /<script>/);
  assert.doesNotMatch(rss, BIDI_CONTROL_RE);

  // Atom 1.0 (RFC 4287)
  const atom = buildAtomFeed({
    id: 'https://manfund.example/api/v1/articles/feed.atom',
    title: 'MAN-FUND Articles',
    link: 'https://manfund.example/articles',
    selfUrl: 'https://manfund.example/api/v1/articles/feed.atom',
    updated: '2026-01-05T09:04:03Z',
    items: [
      {
        id: 'urn:manfund:article:1',
        title: 'Atom <Entry>',
        author: 'Alice Synthetic',
        link: 'https://manfund.example/articles/atom-entry',
        summary: 'Short summary',
        contentHtml: '<p>Body&nbsp;with <a href="https://example.com">link</a><svg onload="alert(1)"></svg></p>',
        publishedAt: '2026-01-05T09:04:03Z',
        updatedAt: '2026-01-05T10:00:00Z',
        tags: ['publishing'],
      },
    ],
  });
  assert.match(atom, /<feed xmlns="http:\/\/www\.w3\.org\/2005\/Atom">/);
  assert.match(atom, /<updated>2026-01-05T09:04:03Z<\/updated>/);
  assert.match(atom, /<published>2026-01-05T09:04:03Z<\/published>/);
  assert.match(atom, /<author><name>Alice Synthetic<\/name><\/author>/);
  assert.match(atom, /<summary type="text">Short summary<\/summary>/);
  assert.match(atom, /<content type="html">&lt;p&gt;Body&amp;#160;with &lt;a href=&quot;https:\/\/example\.com&quot; rel=&quot;noopener noreferrer&quot; target=&quot;_blank&quot;&gt;link&lt;\/a&gt;&lt;\/p&gt;<\/content>/);
  assert.match(atom, /<category term="publishing"\/>/);
  assert.doesNotMatch(atom, /&nbsp;/);
  assert.doesNotMatch(atom, /<svg/);
});

test('extractIndexableText handles non-Buffers safely and extracts text/PDF', () => {
  assert.equal(extractIndexableText(null, 'text/plain'), '');
  assert.equal(extractIndexableText(new Uint8Array([1, 2, 3]), 'application/pdf'), '');
  assert.equal(extractIndexableText(Buffer.from('Hello\u202E world'), 'text/plain'), 'Hello world');
  assert.equal(extractIndexableText(Buffer.from('BT (Scene \\(One\\) Draft) Tj ET'), 'application/pdf'), 'Scene (One) Draft');
  assert.equal(escapeHtml('<>&"\''), '&lt;&gt;&amp;&quot;&#39;');
  assert.equal(inspectSafeLink('https://evil\u202E.example/').allowed, false);
});

test('renderArticleMarkdown handles repeated unclosed brackets in linear time without O(N^2) CPU DoS', () => {
  const payload = '![a'.repeat(33_000); // 99,000 chars (within 100k bodyMarkdown limit)
  const started = performance.now();
  const res = renderArticleMarkdown(payload);
  const elapsedMs = performance.now() - started;
  assert.ok(res.html.length > 0);
  assert.ok(
    elapsedMs < 1000,
    `Expected linear-time parse (<1000ms) for repeated unclosed brackets, took ${elapsedMs.toFixed(1)}ms`,
  );
});
