export const WORDS_READ_PER_MINUTE: 275;
export const BIDI_CONTROL_RE: RegExp;

export type AstInlineNode =
  | { type: 'text'; value: string }
  | { type: 'inlineCode'; value: string }
  | { type: 'emphasis'; children: AstInlineNode[] }
  | { type: 'strong'; children: AstInlineNode[] }
  | { type: 'delete'; children: AstInlineNode[] }
  | { type: 'link'; href: string; title?: string; children: AstInlineNode[] }
  | { type: 'image'; src: string; alt: string; title?: string }
  | { type: 'hardBreak' }
  | { type: 'softBreak' }
  | { type: 'htmlInline'; value: string };

export type TableAlignment = 'left' | 'center' | 'right' | null;

export interface AstTableCell {
  type: 'tableCell';
  align: TableAlignment;
  children: AstInlineNode[];
}

export interface AstListItem {
  type: 'listItem';
  children: AstBlockNode[];
}

export type AstBlockNode =
  | { type: 'heading'; depth: number; id: string; text: string; children: AstInlineNode[] }
  | { type: 'paragraph'; children: AstInlineNode[] }
  | { type: 'blockquote'; children: AstBlockNode[] }
  | { type: 'list'; ordered: boolean; start: number; children: AstListItem[] }
  | { type: 'codeBlock'; language: string; code: string }
  | { type: 'table'; alignments: TableAlignment[]; head: AstTableCell[]; rows: AstTableCell[][] }
  | { type: 'thematicBreak' }
  | { type: 'htmlBlock'; value: string };

export interface AstDocument {
  type: 'document';
  children: AstBlockNode[];
  bidiStripped: boolean;
}

export interface TocEntry {
  depth: number;
  id: string;
  text: string;
}

export interface RenderedArticleMarkdown {
  html: string;
  toc: TocEntry[];
  readingTimeMinutes: number;
  wordCount: number;
  ast: AstDocument;
  bidiStripped: boolean;
}

export function stripBidiChars(value: unknown): string;
export function escapeHtml(value: unknown): string;
export function normalizeLanguageTag(raw: unknown): string;
export function slugifyTitle(
  title: unknown,
  options?: { uniqueSuffix?: string | number | null; maxLength?: number },
): string;
export function parseInlineMarkdown(
  input: unknown,
  options?: { insideLink?: boolean },
): AstInlineNode[];
export function parseMarkdownToAst(markdown: unknown): AstDocument;
export function renderAstToHtml(
  ast: AstDocument,
  options?: { includeHeadingIds?: boolean },
): { html: string; toc: TocEntry[] };
export function sanitizeHtmlAllowlist(html: unknown): string;
export function renderArticleMarkdown(markdown: unknown): RenderedArticleMarkdown;
export function renderSafeMarkdown(markdown: unknown): string;
export function extractIndexableText(buffer: unknown, mimeType: string): string;
