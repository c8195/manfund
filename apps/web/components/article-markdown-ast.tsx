'use client';

import { Fragment, type ReactNode } from 'react';
import { useI18n, type Locale } from '../lib/i18n';
import { parseSanitizedHtmlToAst, type SafeHtmlAstNode } from '../lib/safe-html-ast';
import {
  normalizeLanguageTag,
  parseMarkdownToAst,
  stripBidiChars,
  WORDS_READ_PER_MINUTE,
  type AstBlockNode,
  type AstDocument,
  type AstInlineNode,
  type AstTableCell,
  type TocEntry,
} from '../../../packages/platform/markdown-safe.mjs';

function isSafeLinkHref(rawHref: string): { safe: boolean; external: boolean; href: string } {
  const cleaned = stripBidiChars(rawHref).trim();
  if (!cleaned) return { safe: false, external: false, href: '' };
  const collapsed = cleaned.replace(/[\x00-\x20\x7F]+/g, '');
  if (collapsed.startsWith('//') || collapsed.startsWith('/\\') || collapsed.startsWith('\\')) {
    return { safe: false, external: false, href: '' };
  }
  if (collapsed.startsWith('#') || (collapsed.startsWith('/') && !collapsed.startsWith('//'))) {
    return { safe: true, external: false, href: cleaned };
  }
  const m = /^([a-zA-Z][a-zA-Z0-9+.-]*):/.exec(collapsed);
  if (!m) return { safe: false, external: false, href: '' };
  const scheme = m[1].toLowerCase();
  if (scheme === 'https' || scheme === 'http') {
    return { safe: true, external: true, href: cleaned };
  }
  if (scheme === 'mailto' || scheme === 'tel') {
    return { safe: true, external: false, href: collapsed };
  }
  return { safe: false, external: false, href: '' };
}

function isSafeImageSrc(rawSrc: string): string | null {
  const cleaned = stripBidiChars(rawSrc).trim();
  if (!cleaned) return null;
  try {
    const u = new URL(cleaned);
    if (u.protocol === 'https:' || u.protocol === 'http:') {
      return cleaned;
    }
    return null;
  } catch {
    return null;
  }
}

export function extractTocFromAst(ast: AstDocument): TocEntry[] {
  const toc: TocEntry[] = [];
  function walk(blocks: AstBlockNode[]) {
    for (const block of blocks) {
      if (block.type === 'heading') {
        toc.push({
          depth: Math.max(1, Math.min(6, Number(block.depth) || 1)),
          id: block.id,
          text: block.text,
        });
      } else if (block.type === 'blockquote') {
        walk(block.children);
      } else if (block.type === 'list') {
        for (const item of block.children) {
          walk(item.children);
        }
      }
    }
  }
  walk(ast?.children ?? []);
  return toc;
}

export function computeMarkdownStats(markdown: string): {
  ast: AstDocument;
  toc: TocEntry[];
  wordCount: number;
  readingTimeMinutes: number;
} {
  const ast = parseMarkdownToAst(markdown);
  const toc = extractTocFromAst(ast);
  const cleaned = stripBidiChars(markdown ?? '');
  const matches = cleaned.match(/[\p{L}\p{N}_]+/gu);
  const wordCount = matches ? matches.length : 0;
  const readingTimeMinutes = wordCount === 0 ? 0 : Math.ceil(wordCount / WORDS_READ_PER_MINUTE);
  return { ast, toc, wordCount, readingTimeMinutes };
}

function renderInlineNodes(nodes: AstInlineNode[], keyPrefix: string): ReactNode[] {
  return nodes.map((node, idx) => {
    const key = `${keyPrefix}-${idx}`;
    switch (node.type) {
      case 'text':
        return <Fragment key={key}>{node.value}</Fragment>;
      case 'inlineCode':
        return <code key={key}>{node.value}</code>;
      case 'emphasis':
        return <em key={key}>{renderInlineNodes(node.children, key)}</em>;
      case 'strong':
        return <strong key={key}>{renderInlineNodes(node.children, key)}</strong>;
      case 'delete':
        return <del key={key}>{renderInlineNodes(node.children, key)}</del>;
      case 'link': {
        const checked = isSafeLinkHref(node.href);
        if (!checked.safe) {
          return <Fragment key={key}>{renderInlineNodes(node.children, key)}</Fragment>;
        }
        return (
          <a
            key={key}
            href={checked.href}
            title={node.title || undefined}
            target={checked.external ? '_blank' : undefined}
            rel={checked.external ? 'noopener noreferrer' : undefined}
          >
            {renderInlineNodes(node.children, key)}
          </a>
        );
      }
      case 'image': {
        const safeSrc = isSafeImageSrc(node.src);
        if (!safeSrc) return null;
        return (
          <img
            key={key}
            src={safeSrc}
            alt={node.alt ?? ''}
            title={node.title || undefined}
            loading="lazy"
          />
        );
      }
      case 'hardBreak':
        return <br key={key} />;
      case 'softBreak':
        return <Fragment key={key}>{'\n'}</Fragment>;
      case 'htmlInline':
        return <Fragment key={key}>{node.value}</Fragment>;
      default:
        return null;
    }
  });
}

function renderHeading(block: Extract<AstBlockNode, { type: 'heading' }>, key: string): ReactNode {
  const depth = Math.max(1, Math.min(6, Number(block.depth) || 1));
  const content = renderInlineNodes(block.children, key);
  switch (depth) {
    case 1:
      return <h1 key={key} id={block.id}>{content}</h1>;
    case 2:
      return <h2 key={key} id={block.id}>{content}</h2>;
    case 3:
      return <h3 key={key} id={block.id}>{content}</h3>;
    case 4:
      return <h4 key={key} id={block.id}>{content}</h4>;
    case 5:
      return <h5 key={key} id={block.id}>{content}</h5>;
    default:
      return <h6 key={key} id={block.id}>{content}</h6>;
  }
}

function renderTableCell(tag: 'th' | 'td', cell: AstTableCell, key: string): ReactNode {
  const style = cell.align ? { textAlign: cell.align } : undefined;
  const content = renderInlineNodes(cell.children, key);
  return tag === 'th' ? (
    <th key={key} style={style}>{content}</th>
  ) : (
    <td key={key} style={style}>{content}</td>
  );
}

function renderBlockNodes(blocks: AstBlockNode[], keyPrefix: string): ReactNode[] {
  return blocks.map((block, idx) => {
    const key = `${keyPrefix}-${idx}`;
    switch (block.type) {
      case 'heading':
        return renderHeading(block, key);
      case 'paragraph':
        return <p key={key}>{renderInlineNodes(block.children, key)}</p>;
      case 'blockquote':
        return <blockquote key={key}>{renderBlockNodes(block.children, key)}</blockquote>;
      case 'list': {
        const items = block.children.map((item, itemIdx) => {
          const itemKey = `${key}-li-${itemIdx}`;
          if (item.children.length === 1 && item.children[0].type === 'paragraph') {
            return <li key={itemKey}>{renderInlineNodes(item.children[0].children, itemKey)}</li>;
          }
          return <li key={itemKey}>{renderBlockNodes(item.children, itemKey)}</li>;
        });
        return block.ordered ? (
          <ol key={key} start={block.start && block.start !== 1 ? block.start : undefined}>
            {items}
          </ol>
        ) : (
          <ul key={key}>{items}</ul>
        );
      }
      case 'codeBlock': {
        const lang = normalizeLanguageTag(block.language);
        return (
          <div key={key} className="highlight">
            <pre className={`highlight ${lang}`}>
              <code className={`language-${lang}`} data-lang={lang}>
                {block.code}
              </code>
            </pre>
          </div>
        );
      }
      case 'table':
        return (
          <table key={key}>
            <thead>
              <tr>
                {block.head.map((cell, cIdx) => renderTableCell('th', cell, `${key}-th-${cIdx}`))}
              </tr>
            </thead>
            {block.rows.length > 0 && (
              <tbody>
                {block.rows.map((row, rIdx) => (
                  <tr key={`${key}-tr-${rIdx}`}>
                    {row.map((cell, cIdx) => renderTableCell('td', cell, `${key}-td-${rIdx}-${cIdx}`))}
                  </tr>
                ))}
              </tbody>
            )}
          </table>
        );
      case 'thematicBreak':
        return <hr key={key} />;
      case 'htmlBlock':
        return <p key={key}>{block.value}</p>;
      default:
        return null;
    }
  });
}

const AST_EMPTY_PREVIEW: Record<Locale, string> = {
  en: 'Nothing to preview yet. Start writing Markdown in the editor pane.',
  hi: 'पूर्वावलोकन के लिए अभी कुछ नहीं है। संपादक में मार्कडाउन लिखना शुरू करें।',
  te: 'ఇంకా ప్రివ్యూ చేయడానికి ఏమీ లేదు. ఎడిటర్‌లో మార్క్‌డౌన్ రాయడం ప్రారంభించండి.',
  ta: 'முன்னோட்டத்திற்கு இன்னும் எதுவுமில்லை. திருத்தியில் மார்க்டவுன் எழுதத் தொடங்குங்கள்.',
};

export function ArticleMarkdownAst({
  markdown,
  ast,
  className = '',
  testId,
}: {
  markdown?: string;
  ast?: AstDocument;
  className?: string;
  testId?: string;
}) {
  const { locale } = useI18n();
  const resolvedAst = ast ?? parseMarkdownToAst(markdown ?? '');
  return (
    <div className={`mf-article-prose ${className}`.trim()} data-testid={testId}>
      {resolvedAst.children.length === 0 ? (
        <p className="mf-muted">{AST_EMPTY_PREVIEW[locale]}</p>
      ) : (
        renderBlockNodes(resolvedAst.children, 'doc')
      )}
    </div>
  );
}

function parsePositiveInt(raw: string | undefined): number | undefined {
  if (!raw) return undefined;
  const n = Number.parseInt(raw, 10);
  return Number.isFinite(n) && n > 0 ? n : undefined;
}

function renderSafeHtmlNodes(nodes: SafeHtmlAstNode[], keyPrefix: string): ReactNode[] {
  return nodes.map((node, idx) => {
    const key = `${keyPrefix}-${idx}`;
    switch (node.type) {
      case 'text':
        return <Fragment key={key}>{node.value}</Fragment>;
      case 'br':
        return <br key={key} />;
      case 'hr':
        return <hr key={key} />;
      case 'img':
        return (
          <img
            key={key}
            src={node.src}
            alt={node.alt}
            title={node.title || undefined}
            width={node.width}
            height={node.height}
            loading="lazy"
          />
        );
      case 'element': {
        const children = renderSafeHtmlNodes(node.children, key);
        const id = node.attrs.id || undefined;
        const className = node.attrs.class || undefined;
        const title = node.attrs.title || undefined;
        switch (node.tag) {
          case 'a':
            return (
              <a
                key={key}
                id={id}
                href={node.attrs.href || undefined}
                title={title}
                target={node.attrs.target || undefined}
                rel={node.attrs.rel || undefined}
              >
                {children}
              </a>
            );
          case 'abbr':
            return <abbr key={key} id={id} title={title}>{children}</abbr>;
          case 'b':
            return <b key={key} id={id}>{children}</b>;
          case 'blockquote':
            return <blockquote key={key} id={id}>{children}</blockquote>;
          case 'cite':
            return <cite key={key} id={id}>{children}</cite>;
          case 'code':
            return (
              <code
                key={key}
                id={id}
                className={className}
                data-lang={node.attrs['data-lang'] || undefined}
              >
                {children}
              </code>
            );
          case 'col':
            return <col key={key} id={id} span={parsePositiveInt(node.attrs.span)} />;
          case 'colgroup':
            return <colgroup key={key} id={id} span={parsePositiveInt(node.attrs.span)}>{children}</colgroup>;
          case 'dd':
            return <dd key={key} id={id}>{children}</dd>;
          case 'del':
            return <del key={key} id={id}>{children}</del>;
          case 'div':
            return <div key={key} id={id} className={className}>{children}</div>;
          case 'dl':
            return <dl key={key} id={id}>{children}</dl>;
          case 'dt':
            return <dt key={key} id={id}>{children}</dt>;
          case 'em':
            return <em key={key} id={id}>{children}</em>;
          case 'figcaption':
            return <figcaption key={key} id={id}>{children}</figcaption>;
          case 'figure':
            return <figure key={key} id={id}>{children}</figure>;
          case 'h1':
            return <h1 key={key} id={id}>{children}</h1>;
          case 'h2':
            return <h2 key={key} id={id}>{children}</h2>;
          case 'h3':
            return <h3 key={key} id={id}>{children}</h3>;
          case 'h4':
            return <h4 key={key} id={id}>{children}</h4>;
          case 'h5':
            return <h5 key={key} id={id}>{children}</h5>;
          case 'h6':
            return <h6 key={key} id={id}>{children}</h6>;
          case 'i':
            return <i key={key} id={id}>{children}</i>;
          case 'kbd':
            return <kbd key={key} id={id}>{children}</kbd>;
          case 'li':
            return <li key={key} id={id}>{children}</li>;
          case 'mark':
            return <mark key={key} id={id}>{children}</mark>;
          case 'ol':
            return <ol key={key} id={id} start={parsePositiveInt(node.attrs.start)}>{children}</ol>;
          case 'p':
            return <p key={key} id={id}>{children}</p>;
          case 'pre':
            return <pre key={key} id={id} className={className}>{children}</pre>;
          case 'q':
            return <q key={key} id={id}>{children}</q>;
          case 's':
            return <s key={key} id={id}>{children}</s>;
          case 'small':
            return <small key={key} id={id}>{children}</small>;
          case 'span':
            return <span key={key} id={id} className={className}>{children}</span>;
          case 'strong':
            return <strong key={key} id={id}>{children}</strong>;
          case 'sub':
            return <sub key={key} id={id}>{children}</sub>;
          case 'sup':
            return <sup key={key} id={id}>{children}</sup>;
          case 'table':
            return <table key={key} id={id}>{children}</table>;
          case 'tbody':
            return <tbody key={key} id={id}>{children}</tbody>;
          case 'td':
            return (
              <td
                key={key}
                id={id}
                colSpan={parsePositiveInt(node.attrs.colspan)}
                rowSpan={parsePositiveInt(node.attrs.rowspan)}
                style={node.textAlign ? { textAlign: node.textAlign } : undefined}
              >
                {children}
              </td>
            );
          case 'tfoot':
            return <tfoot key={key} id={id}>{children}</tfoot>;
          case 'th':
            return (
              <th
                key={key}
                id={id}
                colSpan={parsePositiveInt(node.attrs.colspan)}
                rowSpan={parsePositiveInt(node.attrs.rowspan)}
                style={node.textAlign ? { textAlign: node.textAlign } : undefined}
              >
                {children}
              </th>
            );
          case 'thead':
            return <thead key={key} id={id}>{children}</thead>;
          case 'time':
            return <time key={key} id={id} dateTime={node.attrs.datetime || undefined}>{children}</time>;
          case 'tr':
            return <tr key={key} id={id}>{children}</tr>;
          case 'u':
            return <u key={key} id={id}>{children}</u>;
          case 'ul':
            return <ul key={key} id={id}>{children}</ul>;
          default:
            return <Fragment key={key}>{children}</Fragment>;
        }
      }
      default:
        return null;
    }
  });
}

export function SanitizedHtmlAst({
  html,
  className = '',
  testId,
}: {
  html: string;
  className?: string;
  testId?: string;
}) {
  const nodes = parseSanitizedHtmlToAst(html);
  return (
    <div className={`mf-article-prose ${className}`.trim()} data-testid={testId}>
      {renderSafeHtmlNodes(nodes, 'html')}
    </div>
  );
}
