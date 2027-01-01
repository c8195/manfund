'use client';

import {
  Bold,
  BookOpen,
  Code2,
  GripVertical,
  Heading2,
  Italic,
  Link2,
  List,
  Plus,
  Quote,
  Save,
  Send,
  Sparkles,
  Trash2,
  UploadCloud,
  UserPlus,
  Users,
} from 'lucide-react';
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import { slugifyTitle, stripBidiChars, type TocEntry } from '../../../packages/platform/markdown-safe.mjs';
import { apiFetch, formatApiError } from '../lib/api';
import { useI18n, type Locale } from '../lib/i18n';
import { useUnsavedChangesGuard } from '../lib/use-unsaved-changes';
import { ArticleMarkdownAst, computeMarkdownStats } from './article-markdown-ast';
import { BlurHashPreview } from './blurhash-preview';
import { MediaUploader, type UploadedMediaResult } from './media-uploader';
import { Alert, Badge, Disclosure, Field } from './ui';
import { UnsavedChangesBanner } from './unsaved-changes-banner';

export type AiDisclosureLevel = 'NONE' | 'ASSISTED_EDITING' | 'CO_GENERATED' | 'FULL_GENERATED';
export type ArticleStatus = 'DRAFT' | 'PUBLISHED' | 'UNLISTED' | 'ARCHIVED';
export type ContextNoteKind = 'CONTEXT' | 'CORRECTION' | 'SOURCE';
export type ContextNoteStatus = 'PROPOSED' | 'PUBLISHED' | 'DISMISSED';

export interface ArticleCoauthor {
  articleId: string;
  coauthorId: string;
  handle: string | null;
  stageName: string | null;
  status: 'INVITED' | 'ACCEPTED' | 'DECLINED';
  createdAt: string;
}

export interface ArticleSeriesSummary {
  id: string;
  authorId: string;
  authorHandle: string | null;
  authorStageName: string | null;
  slug: string;
  title: string;
  description: string;
  organizationId: string | null;
  subcommunityId: string | null;
  articleCount?: number;
  createdAt: string;
}

export interface ArticleSeriesItem {
  id: string;
  slug: string;
  title: string;
  authorHandle: string | null;
  seriesPosition: number | null;
  status: ArticleStatus;
  readingTimeMinutes: number;
  publishedAt: string | null;
}

export interface ArticleContextNote {
  id: string;
  articleId: string;
  authorId: string;
  authorHandle: string | null;
  authorStageName: string | null;
  noteKind: ContextNoteKind;
  noteText: string;
  status: ContextNoteStatus;
  moderatedBy: string | null;
  moderatedAt: string | null;
  createdAt: string;
}

export interface ArticleCoverMedia {
  mediaId: string;
  scanStatus: string;
  blurhash?: string | null;
  dominantColor?: string | null;
  width?: number | null;
  height?: number | null;
  aspectRatio?: number | null;
  focalX?: number;
  focalY?: number;
  altText?: string;
  previewUrl?: string | null;
}

export interface ArticleRecord {
  id: string;
  authorId: string;
  authorHandle: string | null;
  authorStageName: string | null;
  seriesId: string | null;
  seriesSlug: string | null;
  seriesTitle: string | null;
  seriesPosition: number | null;
  organizationId: string | null;
  organizationName: string | null;
  subcommunityId: string | null;
  subcommunityName: string | null;
  viewerIsAuthor?: boolean;
  viewerCoauthorStatus?: 'INVITED' | 'ACCEPTED' | 'DECLINED' | null;
  slug: string;
  title: string;
  summary: string;
  bodyMarkdown: string;
  bodyHtml: string;
  toc: TocEntry[];
  tags: string[];
  canonicalUrl: string | null;
  coverImageUrl: string | null;
  coverMediaId?: string | null;
  coverMedia?: ArticleCoverMedia | null;
  aiDisclosureLevel: AiDisclosureLevel;
  status: ArticleStatus;
  readingTimeMinutes: number;
  wordCount: number;
  revision: number;
  publishedAt: string | null;
  editedAt: string | null;
  createdAt: string;
  updatedAt: string;
  coauthors: ArticleCoauthor[];
}

export interface ArticleOrgMember {
  accountId: string;
  handle: string | null;
  stageName: string | null;
  organizationIds: string[];
  subcommunityIds: string[];
}

export interface ArticleOrgOption {
  id: string;
  slug: string | null;
  displayName: string;
  role?: string;
}

export interface ArticleSpaceOption {
  id: string;
  slug: string | null;
  displayName: string;
  role?: string;
}

interface LookupAccount {
  accountId: string;
  handle: string | null;
  stageName: string | null;
}

interface ArticleMediaOption {
  mediaId: string;
  filename: string;
  mediaKind: 'image' | 'document' | 'video_preview';
  scanStatus: string;
  blurhash: string | null;
  dominantColor: string | null;
  width: number | null;
  height: number | null;
  aspectRatio: number | null;
  focalX: number;
  focalY: number;
  altText: string;
  previewUrl: string | null;
}

export const AI_DISCLOSURE_META: Record<AiDisclosureLevel, { label: string; short: string }> = {
  NONE: { label: 'Human authored (No AI)', short: 'Human authored' },
  ASSISTED_EDITING: { label: 'AI-assisted editing', short: 'AI-assisted edit' },
  CO_GENERATED: { label: 'AI co-generated', short: 'AI co-generated' },
  FULL_GENERATED: { label: 'AI-generated draft', short: 'AI-generated' },
};

export function AiDisclosureBadge({ level }: { level: AiDisclosureLevel }) {
  const meta = AI_DISCLOSURE_META[level] ?? AI_DISCLOSURE_META.NONE;
  return (
    <span className="mf-ai-badge" data-level={level} title={meta.label}>
      <Sparkles size={11} aria-hidden="true" />
      <span>{meta.short}</span>
    </span>
  );
}

export function normalizeCoauthor(raw: Record<string, unknown>): ArticleCoauthor {
  return {
    articleId: String(raw.articleId ?? raw.article_id ?? ''),
    coauthorId: String(raw.coauthorId ?? raw.coauthor_id ?? raw.accountId ?? ''),
    handle: typeof (raw.handle ?? raw.coauthorHandle) === 'string' ? String(raw.handle ?? raw.coauthorHandle) : null,
    stageName: typeof (raw.stageName ?? raw.stage_name ?? raw.coauthorStageName) === 'string'
      ? String(raw.stageName ?? raw.stage_name ?? raw.coauthorStageName)
      : null,
    status: (raw.status ?? 'INVITED') as ArticleCoauthor['status'],
    createdAt: String(raw.createdAt ?? raw.created_at ?? ''),
  };
}

export function normalizeContextNote(raw: Record<string, unknown>): ArticleContextNote {
  return {
    id: String(raw.id ?? ''),
    articleId: String(raw.articleId ?? raw.article_id ?? ''),
    authorId: String(raw.authorId ?? raw.author_id ?? ''),
    authorHandle: typeof (raw.authorHandle ?? raw.author_handle) === 'string' ? String(raw.authorHandle ?? raw.author_handle) : null,
    authorStageName: typeof (raw.authorStageName ?? raw.author_stage_name) === 'string'
      ? String(raw.authorStageName ?? raw.author_stage_name)
      : null,
    noteKind: (raw.noteKind ?? raw.note_kind ?? 'CONTEXT') as ContextNoteKind,
    noteText: String(raw.noteText ?? raw.note_text ?? ''),
    status: (raw.status ?? 'PROPOSED') as ContextNoteStatus,
    moderatedBy: typeof (raw.moderatedBy ?? raw.moderated_by) === 'string' ? String(raw.moderatedBy ?? raw.moderated_by) : null,
    moderatedAt: typeof (raw.moderatedAt ?? raw.moderated_at) === 'string' ? String(raw.moderatedAt ?? raw.moderated_at) : null,
    createdAt: String(raw.createdAt ?? raw.created_at ?? ''),
  };
}

export function normalizeSeries(raw: Record<string, unknown>): ArticleSeriesSummary {
  return {
    id: String(raw.id ?? ''),
    authorId: String(raw.authorId ?? raw.author_id ?? ''),
    authorHandle: typeof (raw.authorHandle ?? raw.author_handle) === 'string' ? String(raw.authorHandle ?? raw.author_handle) : null,
    authorStageName: typeof (raw.authorStageName ?? raw.author_stage_name) === 'string'
      ? String(raw.authorStageName ?? raw.author_stage_name)
      : null,
    slug: String(raw.slug ?? ''),
    title: String(raw.title ?? ''),
    description: String(raw.description ?? ''),
    organizationId: typeof (raw.organizationId ?? raw.organization_id) === 'string' ? String(raw.organizationId ?? raw.organization_id) : null,
    subcommunityId: typeof (raw.subcommunityId ?? raw.subcommunity_id) === 'string' ? String(raw.subcommunityId ?? raw.subcommunity_id) : null,
    articleCount: raw.articleCount !== undefined ? Number(raw.articleCount) : undefined,
    createdAt: String(raw.createdAt ?? raw.created_at ?? ''),
  };
}

export function normalizeArticle(
  raw: Record<string, unknown>,
  fallbackCoauthors?: Array<Record<string, unknown>>,
): ArticleRecord {
  const tocRaw = raw.toc ?? raw.tocJson ?? raw.toc_json;
  const toc: TocEntry[] = Array.isArray(tocRaw)
    ? tocRaw.map((item) => {
        const entry = (item ?? {}) as Record<string, unknown>;
        return {
          depth: Number(entry.depth ?? 1),
          id: String(entry.id ?? ''),
          text: String(entry.text ?? ''),
        };
      })
    : [];

  const coauthorsRaw = Array.isArray(raw.coauthors)
    ? raw.coauthors
    : Array.isArray(fallbackCoauthors)
      ? fallbackCoauthors
      : [];
  const tagsRaw = Array.isArray(raw.tags) ? raw.tags.map((t) => String(t)) : [];

  return {
    id: String(raw.id ?? ''),
    authorId: String(raw.authorId ?? raw.author_id ?? ''),
    authorHandle: typeof (raw.authorHandle ?? raw.author_handle) === 'string' ? String(raw.authorHandle ?? raw.author_handle) : null,
    authorStageName: typeof (raw.authorStageName ?? raw.author_stage_name) === 'string'
      ? String(raw.authorStageName ?? raw.author_stage_name)
      : null,
    seriesId: typeof (raw.seriesId ?? raw.series_id) === 'string' ? String(raw.seriesId ?? raw.series_id) : null,
    seriesSlug: typeof (raw.seriesSlug ?? raw.series_slug) === 'string' ? String(raw.seriesSlug ?? raw.series_slug) : null,
    seriesTitle: typeof (raw.seriesTitle ?? raw.series_title) === 'string' ? String(raw.seriesTitle ?? raw.series_title) : null,
    seriesPosition: (raw.seriesPosition ?? raw.series_position) !== null && (raw.seriesPosition ?? raw.series_position) !== undefined
      ? Number(raw.seriesPosition ?? raw.series_position)
      : null,
    organizationId: typeof (raw.organizationId ?? raw.organization_id) === 'string'
      ? String(raw.organizationId ?? raw.organization_id)
      : null,
    organizationName: typeof (raw.organizationName ?? raw.organization_name) === 'string'
      ? String(raw.organizationName ?? raw.organization_name)
      : null,
    subcommunityId: typeof (raw.subcommunityId ?? raw.subcommunity_id) === 'string'
      ? String(raw.subcommunityId ?? raw.subcommunity_id)
      : null,
    subcommunityName: typeof (raw.subcommunityName ?? raw.subcommunity_name) === 'string'
      ? String(raw.subcommunityName ?? raw.subcommunity_name)
      : null,
    viewerIsAuthor: raw.viewerIsAuthor !== undefined ? Boolean(raw.viewerIsAuthor) : undefined,
    viewerCoauthorStatus: (raw.viewerCoauthorStatus ?? null) as ArticleRecord['viewerCoauthorStatus'],
    slug: String(raw.slug ?? ''),
    title: String(raw.title ?? ''),
    summary: String(raw.summary ?? ''),
    bodyMarkdown: String(raw.bodyMarkdown ?? raw.body_markdown ?? ''),
    bodyHtml: String(raw.bodyHtml ?? raw.body_html ?? ''),
    toc,
    tags: tagsRaw,
    canonicalUrl: typeof (raw.canonicalUrl ?? raw.canonical_url) === 'string'
      ? String(raw.canonicalUrl ?? raw.canonical_url)
      : null,
    coverImageUrl: typeof (raw.coverImageUrl ?? raw.cover_image_url) === 'string'
      ? String(raw.coverImageUrl ?? raw.cover_image_url)
      : null,
    coverMediaId: typeof (raw.coverMediaId ?? raw.cover_media_id) === 'string'
      ? String(raw.coverMediaId ?? raw.cover_media_id)
      : null,
    coverMedia: (raw.coverMedia && typeof raw.coverMedia === 'object')
      ? (raw.coverMedia as ArticleCoverMedia)
      : (raw.cover_media && typeof raw.cover_media === 'object')
        ? (raw.cover_media as ArticleCoverMedia)
        : null,
    aiDisclosureLevel: (raw.aiDisclosureLevel ?? raw.ai_disclosure_level ?? 'NONE') as AiDisclosureLevel,
    status: (raw.status ?? 'DRAFT') as ArticleStatus,
    readingTimeMinutes: Number(raw.readingTimeMinutes ?? raw.reading_time_minutes ?? 1),
    wordCount: Number(raw.wordCount ?? raw.word_count ?? 0),
    revision: Number(raw.revision ?? 1),
    publishedAt: typeof (raw.publishedAt ?? raw.published_at) === 'string' ? String(raw.publishedAt ?? raw.published_at) : null,
    editedAt: typeof (raw.editedAt ?? raw.edited_at) === 'string' ? String(raw.editedAt ?? raw.edited_at) : null,
    createdAt: String(raw.createdAt ?? raw.created_at ?? ''),
    updatedAt: String(raw.updatedAt ?? raw.updated_at ?? ''),
    coauthors: coauthorsRaw.map((c) => normalizeCoauthor((c ?? {}) as Record<string, unknown>)),
  };
}

function normalizeTagToken(raw: string): string {
  return stripBidiChars(raw)
    .trim()
    .toLowerCase()
    .replace(/^#/, '')
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 32);
}

export interface ArticleEditorProps {
  mode: 'create' | 'edit';
  initialArticle?: ArticleRecord;
  viewerAccountId?: string | null;
  onSaved: (article: ArticleRecord) => void;
  onCancel?: () => void;
}

const EDITOR_COPY: Record<
  Locale,
  {
    saveDraft: string;
    saveUnlisted: string;
    publish: string;
    saving: string;
    publishing: string;
    livePreview: string;
    metadataTitle: string;
    slugPreviewLabel: string;
    articleTitleLabel: string;
    articleTitleHint: string;
    articleTitlePlaceholder: string;
    urlSlugLabel: string;
    urlSlugHint: string;
    summaryLabel: string;
    summaryHint: string;
    summaryPlaceholder: string;
    tagsLabel: string;
    tagsPlaceholder: string;
    addTagBtn: string;
    aiLevelLabel: string;
    aiNone: string;
    aiAssisted: string;
    aiCoGen: string;
    aiFullGen: string;
    disclosureScope: string;
    organizationLabel: string;
    personalArticleOpt: string;
    spaceLabel: string;
    noSpaceOpt: string;
    seriesLabel: string;
    standaloneArticleOpt: string;
    closeBtn: string;
    newSeriesBtn: string;
    newSeriesTitleLabel: string;
    seriesDescLabel: string;
    createSeriesBtn: string;
    seriesOrderLabel: string;
    seriesOrderHint: string;
    seriesOrderSelectFirst: string;
    canonicalUrlLabel: string;
    canonicalUrlHint: string;
    coverUrlLabel: string;
    coverUrlHint: string;
    coverMediaTitle: string;
    hideUploaderBtn: string;
    uploadCoverBtn: string;
    chooseCoverLabel: string;
    chooseCoverHint: string;
    noCoverOpt: string;
    coauthorsTitle: string;
    orgSpaceOnlyBadge: string;
    inviteCoauthorLabel: string;
    inviteCoauthorHintScope: string;
    inviteCoauthorHintGlobal: string;
    inviteCoauthorPlaceholder: string;
    activeScopeMembersLabel: string;
    pendingInviteSuffix: string;
    markdownEditorLabel: string;
    charsSuffix: string;
    toolBold: string;
    toolItalic: string;
    toolHeading: string;
    toolLink: string;
    toolCode: string;
    toolQuote: string;
    toolList: string;
    markdownPlaceholder: string;
    markdownAstHelp: string;
    minReadSuffix: string;
    wordsSuffix: string;
    bidiStrippedBadge: string;
    tocTitle: string;
    saveHintDefault: string;
    editingRevisionPrefix: string;
  }
> = {
  en: {
    saveDraft: 'Save Draft',
    saveUnlisted: 'Save Unlisted',
    publish: 'Publish',
    saving: 'Saving…',
    publishing: 'Publishing…',
    livePreview: 'Live article preview',
    metadataTitle: 'Article metadata',
    slugPreviewLabel: 'Slug preview:',
    articleTitleLabel: 'Article title',
    articleTitleHint: '3 to 180 characters',
    articleTitlePlaceholder: 'e.g. Color Grading Workflows in Independent Cinema',
    urlSlugLabel: 'URL slug',
    urlSlugHint: 'Lowercase letters, numbers, dashes, or underscores',
    summaryLabel: 'Summary',
    summaryHint: 'Up to 300 characters — shown on the articles feed and RSS/Atom descriptions',
    summaryPlaceholder: 'Concise summary of the article…',
    tagsLabel: 'Tags (up to 4)',
    tagsPlaceholder: 'Add tag (e.g. cinematography)',
    addTagBtn: 'Add tag',
    aiLevelLabel: 'AI disclosure level',
    aiNone: 'Human authored (No AI)',
    aiAssisted: 'AI-assisted editing',
    aiCoGen: 'AI co-generated',
    aiFullGen: 'AI-generated draft',
    disclosureScope: 'Publishing scope, series, co-authors & canonical URL',
    organizationLabel: 'Organization',
    personalArticleOpt: 'Personal article (no organization)',
    spaceLabel: 'Community space',
    noSpaceOpt: 'No space (general feed)',
    seriesLabel: 'Series',
    standaloneArticleOpt: 'Standalone article (no series)',
    closeBtn: 'Close',
    newSeriesBtn: 'New series',
    newSeriesTitleLabel: 'New series title',
    seriesDescLabel: 'Series description',
    createSeriesBtn: 'Create series',
    seriesOrderLabel: 'Order in series',
    seriesOrderHint: 'Optional positive position (1, 2, 3…)',
    seriesOrderSelectFirst: 'Select a series first',
    canonicalUrlLabel: 'Canonical URL (optional)',
    canonicalUrlHint: 'Original publication URL',
    coverUrlLabel: 'Cover image URL (optional)',
    coverUrlHint: 'HTTPS image link',
    coverMediaTitle: 'Cover media (M7 Media Library)',
    hideUploaderBtn: 'Hide uploader',
    uploadCoverBtn: 'Upload cover media',
    chooseCoverLabel: 'Choose cover media by filename',
    chooseCoverHint: 'Select a cleared or queued image from your Media Library (zero raw UUIDs).',
    noCoverOpt: 'No M7 cover media selected',
    coauthorsTitle: 'Co-authors',
    orgSpaceOnlyBadge: 'Org/space members only',
    inviteCoauthorLabel: 'Invite co-author by @handle',
    inviteCoauthorHintScope: 'Non-members of the selected organization or space are rejected (403).',
    inviteCoauthorHintGlobal: 'Search active creators by @handle or stage name.',
    inviteCoauthorPlaceholder: 'Type @handle or stage name…',
    activeScopeMembersLabel: 'Active members in selected org/space:',
    pendingInviteSuffix: '(pending invite)',
    markdownEditorLabel: 'Markdown editor',
    charsSuffix: 'chars',
    toolBold: 'Bold',
    toolItalic: 'Italic',
    toolHeading: 'Heading',
    toolLink: 'Link',
    toolCode: 'Code',
    toolQuote: 'Quote',
    toolList: 'List',
    markdownPlaceholder: 'Write long-form Markdown with headings, tables, blockquotes, and fenced code blocks…',
    markdownAstHelp: 'AST-safe Markdown: raw scripts, unsafe URI schemes, and BIDI control characters are neutralized automatically.',
    minReadSuffix: 'min read',
    wordsSuffix: 'words',
    bidiStrippedBadge: 'BIDI stripped',
    tocTitle: 'Table of contents',
    saveHintDefault: 'Save as draft to keep private, or publish to the public feed and RSS/Atom.',
    editingRevisionPrefix: 'Editing revision',
  },
  hi: {
    saveDraft: 'ड्राफ़्ट सहेजें',
    saveUnlisted: 'असूचीबद्ध सहेजें',
    publish: 'प्रकाशित करें',
    saving: 'सहेजा जा रहा है…',
    publishing: 'प्रकाशित हो रहा है…',
    livePreview: 'लाइव लेख पूर्वावलोकन',
    metadataTitle: 'लेख मेटाडेटा',
    slugPreviewLabel: 'स्लग पूर्वावलोकन:',
    articleTitleLabel: 'लेख शीर्षक',
    articleTitleHint: '3 से 180 अक्षर',
    articleTitlePlaceholder: 'जैसे स्वतंत्र सिनेमा में कलर ग्रेडिंग कार्यप्रवाह',
    urlSlugLabel: 'URL स्लग',
    urlSlugHint: 'छोटे अक्षर, अंक, डैश या अंडरस्कोर',
    summaryLabel: 'सारांश',
    summaryHint: '300 अक्षरों तक — लेख फ़ीड और RSS/Atom में प्रदर्शित',
    summaryPlaceholder: 'लेख का संक्षिप्त सारांश…',
    tagsLabel: 'टैग (अधिकतम 4)',
    tagsPlaceholder: 'टैग जोड़ें (जैसे cinematography)',
    addTagBtn: 'टैग जोड़ें',
    aiLevelLabel: 'AI प्रकटीकरण स्तर',
    aiNone: 'मानव रचित (बिना AI)',
    aiAssisted: 'AI-सहायता प्राप्त संपादन',
    aiCoGen: 'AI सह-निर्मित',
    aiFullGen: 'AI-जनित ड्राफ़्ट',
    disclosureScope: 'प्रकाशन दायरा, श्रृंखला, सह-लेखक व कैनोनिकल URL',
    organizationLabel: 'संस्था',
    personalArticleOpt: 'व्यक्तिगत लेख (कोई संस्था नहीं)',
    spaceLabel: 'कम्युनिटी स्पेस',
    noSpaceOpt: 'कोई स्पेस नहीं (सामान्य फ़ीड)',
    seriesLabel: 'श्रृंखला',
    standaloneArticleOpt: 'स्वतंत्र लेख (कोई श्रृंखला नहीं)',
    closeBtn: 'बंद करें',
    newSeriesBtn: 'नई श्रृंखला',
    newSeriesTitleLabel: 'नई श्रृंखला का शीर्षक',
    seriesDescLabel: 'श्रृंखला विवरण',
    createSeriesBtn: 'श्रृंखला बनाएँ',
    seriesOrderLabel: 'श्रृंखला में क्रम',
    seriesOrderHint: 'वैकल्पिक धनात्मक स्थान (1, 2, 3…)',
    seriesOrderSelectFirst: 'पहले कोई श्रृंखला चुनें',
    canonicalUrlLabel: 'कैनोनिकल URL (वैकल्पिक)',
    canonicalUrlHint: 'मूल प्रकाशन URL',
    coverUrlLabel: 'कवर छवि URL (वैकल्पिक)',
    coverUrlHint: 'HTTPS छवि लिंक',
    coverMediaTitle: 'कवर मीडिया (M7 मीडिया लाइब्रेरी)',
    hideUploaderBtn: 'अपलोडर छिपाएँ',
    uploadCoverBtn: 'कवर मीडिया अपलोड करें',
    chooseCoverLabel: 'फ़ाइल नाम से कवर मीडिया चुनें',
    chooseCoverHint: 'अपनी मीडिया लाइब्रेरी से स्वीकृत या कतारबद्ध छवि चुनें।',
    noCoverOpt: 'कोई M7 कवर मीडिया चयनित नहीं',
    coauthorsTitle: 'सह-लेखक',
    orgSpaceOnlyBadge: 'केवल संस्था/स्पेस सदस्य',
    inviteCoauthorLabel: '@हैंडल से सह-लेखक आमंत्रित करें',
    inviteCoauthorHintScope: 'चयनित संस्था या स्पेस के गैर-सदस्य अस्वीकार किए जाते हैं (403)।',
    inviteCoauthorHintGlobal: '@हैंडल या स्टेज नाम से सक्रिय क्रिएटर्स खोजें।',
    inviteCoauthorPlaceholder: '@हैंडल या स्टेज नाम लिखें…',
    activeScopeMembersLabel: 'चयनित संस्था/स्पेस के सक्रिय सदस्य:',
    pendingInviteSuffix: '(लंबित आमंत्रण)',
    markdownEditorLabel: 'मार्कडाउन संपादक',
    charsSuffix: 'अक्षर',
    toolBold: 'बोल्ड',
    toolItalic: 'इटैलिक',
    toolHeading: 'शीर्षक',
    toolLink: 'लिंक',
    toolCode: 'कोड',
    toolQuote: 'उद्धरण',
    toolList: 'सूची',
    markdownPlaceholder: 'शीर्षकों, तालिकाओं, उद्धरणों और कोड ब्लॉक के साथ दीर्घ मार्कडाउन लिखें…',
    markdownAstHelp: 'AST-सुरक्षित मार्कडाउन: असुरक्षित स्क्रिप्ट, URI और BIDI वर्ण स्वतः निष्क्रिय किए जाते हैं।',
    minReadSuffix: 'मिनट पठन',
    wordsSuffix: 'शब्द',
    bidiStrippedBadge: 'BIDI हटाया गया',
    tocTitle: 'विषय-सूची',
    saveHintDefault: 'निजी रखने के लिए ड्राफ़्ट के रूप में सहेजें, या सार्वजनिक फ़ीड व RSS/Atom में प्रकाशित करें।',
    editingRevisionPrefix: 'संशोधन संपादित हो रहा है',
  },
  te: {
    saveDraft: 'డ్రాఫ్ట్ సేవ్ చేయి',
    saveUnlisted: 'అన్‌లిస్టెడ్ సేవ్ చేయి',
    publish: 'ప్రచురించు',
    saving: 'సేవ్ చేస్తోంది…',
    publishing: 'ప్రచురిస్తోంది…',
    livePreview: 'లైవ్ వ్యాసం ప్రివ్యూ',
    metadataTitle: 'వ్యాస మెటాడేటా',
    slugPreviewLabel: 'స్లగ్ ప్రివ్యూ:',
    articleTitleLabel: 'వ్యాస శీర్షిక',
    articleTitleHint: '3 నుండి 180 అక్షరాలు',
    articleTitlePlaceholder: 'ఉదా. స్వతంత్ర సినిమాలో కలర్ గ్రేడింగ్ విధానాలు',
    urlSlugLabel: 'URL స్లగ్',
    urlSlugHint: 'చిన్న అక్షరాలు, అంకెలు, డాష్‌లు లేదా అండర్‌స్కోర్లు',
    summaryLabel: 'సారాంశం',
    summaryHint: '300 అక్షరాల వరకు — వ్యాసాల ఫీడ్ మరియు RSS/Atom లో చూపబడుతుంది',
    summaryPlaceholder: 'వ్యాసం యొక్క సంక్షిప్త సారాంశం…',
    tagsLabel: 'ట్యాగ్‌లు (గరిష్టంగా 4)',
    tagsPlaceholder: 'ట్యాగ్ జోడించండి (ఉదా. cinematography)',
    addTagBtn: 'ట్యాగ్ జోడించండి',
    aiLevelLabel: 'AI వెల్లడి స్థాయి',
    aiNone: 'మానవ రచన (AI లేదు)',
    aiAssisted: 'AI-సహాయక సవరణ',
    aiCoGen: 'AI సహ-నిర్మితం',
    aiFullGen: 'AI-రూపొందించిన డ్రాఫ్ట్',
    disclosureScope: 'ప్రచురణ పరిధి, సిరీస్, సహ-రచయితలు & కానోనికల్ URL',
    organizationLabel: 'సంస్థ',
    personalArticleOpt: 'వ్యక్తిగత వ్యాసం (సంస్థ లేదు)',
    spaceLabel: 'కమ్యూనిటీ స్పేస్',
    noSpaceOpt: 'స్పేస్ లేదు (సాధారణ ఫీడ్)',
    seriesLabel: 'సిరీస్',
    standaloneArticleOpt: 'స్వతంత్ర వ్యాసం (సిరీస్ లేదు)',
    closeBtn: 'మూసివేయి',
    newSeriesBtn: 'కొత్త సిరీస్',
    newSeriesTitleLabel: 'కొత్త సిరీస్ శీర్షిక',
    seriesDescLabel: 'సిరీస్ వివరణ',
    createSeriesBtn: 'సిరీస్ సృష్టించండి',
    seriesOrderLabel: 'సిరీస్‌లో క్రమం',
    seriesOrderHint: 'ఐచ్ఛిక ధనాత్మక స్థానం (1, 2, 3…)',
    seriesOrderSelectFirst: 'ముందుగా సిరీస్ ఎంచుకోండి',
    canonicalUrlLabel: 'కానోనికల్ URL (ఐచ్ఛికం)',
    canonicalUrlHint: 'అసలు ప్రచురణ URL',
    coverUrlLabel: 'కవర్ చిత్రం URL (ఐచ్ఛికం)',
    coverUrlHint: 'HTTPS చిత్రం లింక్',
    coverMediaTitle: 'కవర్ మీడియా (M7 మీడియా లైబ్రరీ)',
    hideUploaderBtn: 'అప్‌లోడర్ దాచండి',
    uploadCoverBtn: 'కవర్ మీడియా అప్‌లోడ్ చేయండి',
    chooseCoverLabel: 'ఫైల్ పేరుతో కవర్ మీడియా ఎంచుకోండి',
    chooseCoverHint: 'మీ మీడియా లైబ్రరీ నుండి ఆమోదించిన లేదా క్యూలో ఉన్న చిత్రాన్ని ఎంచుకోండి.',
    noCoverOpt: 'M7 కవర్ మీడియా ఎంచుకోలేదు',
    coauthorsTitle: 'సహ-రచయితలు',
    orgSpaceOnlyBadge: 'సంస్థ/స్పేస్ సభ్యులు మాత్రమే',
    inviteCoauthorLabel: '@హ్యాండిల్ ద్వారా సహ-రచయితను ఆహ్వానించండి',
    inviteCoauthorHintScope: 'ఎంచుకున్న సంస్థ లేదా స్పేస్‌లో సభ్యులు కానివారు తిరస్కరించబడతారు (403).',
    inviteCoauthorHintGlobal: '@హ్యాండిల్ లేదా స్టేజ్ పేరుతో క్రియాశీల క్రియేటర్లను వెతకండి.',
    inviteCoauthorPlaceholder: '@హ్యాండిల్ లేదా స్టేజ్ పేరు టైప్ చేయండి…',
    activeScopeMembersLabel: 'ఎంచుకున్న సంస్థ/స్పేస్‌లోని క్రియాశీల సభ్యులు:',
    pendingInviteSuffix: '(పెండింగ్ ఆహ్వానం)',
    markdownEditorLabel: 'మార్క్‌డౌన్ ఎడిటర్',
    charsSuffix: 'అక్షరాలు',
    toolBold: 'బోల్డ్',
    toolItalic: 'ఇటాలిక్',
    toolHeading: 'శీర్షిక',
    toolLink: 'లింక్',
    toolCode: 'కోడ్',
    toolQuote: 'కోట్',
    toolList: 'జాబితా',
    markdownPlaceholder: 'శీర్షికలు, పట్టికలు, కోట్‌లు మరియు కోడ్ బ్లాక్‌లతో సుదీర్ఘ మార్క్‌డౌన్ రాయండి…',
    markdownAstHelp: 'AST-సురక్షిత మార్క్‌డౌన్: అసురక్షిత స్క్రిప్ట్‌లు, URIలు మరియు BIDI అక్షరాలు స్వయంచాలకంగా నిర్వీర్యం చేయబడతాయి.',
    minReadSuffix: 'నిమిషాల పఠనం',
    wordsSuffix: 'పదాలు',
    bidiStrippedBadge: 'BIDI తొలగించబడింది',
    tocTitle: 'విషయ సూచిక',
    saveHintDefault: 'ప్రైవేట్‌గా ఉంచడానికి డ్రాఫ్ట్‌గా సేవ్ చేయండి లేదా పబ్లిక్ ఫీడ్ మరియు RSS/Atomకు ప్రచురించండి.',
    editingRevisionPrefix: 'సవరణ సంఖ్య',
  },
  ta: {
    saveDraft: 'வரைவைச் சேமி',
    saveUnlisted: 'பட்டியலிடாததாகச் சேமி',
    publish: 'வெளியிடு',
    saving: 'சேமிக்கிறது…',
    publishing: 'வெளியிடுகிறது…',
    livePreview: 'நேரலைக் கட்டுரை முன்னோட்டம்',
    metadataTitle: 'கட்டுரை மெட்டாடேட்டா',
    slugPreviewLabel: 'ஸ்லக் முன்னோட்டம்:',
    articleTitleLabel: 'கட்டுரைத் தலைப்பு',
    articleTitleHint: '3 முதல் 180 எழுத்துகள்',
    articleTitlePlaceholder: 'எ.கா. சுயாதீன சினிமாவில் வண்ணத் தரப்படுத்தல்',
    urlSlugLabel: 'URL ஸ்லக்',
    urlSlugHint: 'சிறிய எழுத்துகள், எண்கள், கோடுகள் அல்லது அடிக்கோடுகள்',
    summaryLabel: 'சுருக்கம்',
    summaryHint: '300 எழுத்துகள் வரை — கட்டுரை ஊட்டம் மற்றும் RSS/Atom-இல் காட்டப்படும்',
    summaryPlaceholder: 'கட்டுரையின் சுருக்கமான விளக்கம்…',
    tagsLabel: 'குறிச்சொற்கள் (அதிகபட்சம் 4)',
    tagsPlaceholder: 'குறிச்சொல்லைச் சேர் (எ.கா. cinematography)',
    addTagBtn: 'குறிச்சொல் சேர்',
    aiLevelLabel: 'AI வெளிப்படுத்தல் நிலை',
    aiNone: 'மனித எழுத்து (AI இல்லை)',
    aiAssisted: 'AI-உதவியுடன் திருத்தம்',
    aiCoGen: 'AI இணை-உருவாக்கம்',
    aiFullGen: 'AI-உருவாக்கிய வரைவு',
    disclosureScope: 'வெளியீட்டு எல்லை, தொடர், இணை-ஆசிரியர்கள் & முதன்மை URL',
    organizationLabel: 'நிறுவனம்',
    personalArticleOpt: 'தனிப்பட்ட கட்டுரை (நிறுவனம் இல்லை)',
    spaceLabel: 'சமூக இடம்',
    noSpaceOpt: 'இடம் இல்லை (பொது ஊட்டம்)',
    seriesLabel: 'தொடர்',
    standaloneArticleOpt: 'தனிப்பட்ட கட்டுரை (தொடர் இல்லை)',
    closeBtn: 'மூடு',
    newSeriesBtn: 'புதிய தொடர்',
    newSeriesTitleLabel: 'புதிய தொடர் தலைப்பு',
    seriesDescLabel: 'தொடர் விளக்கம்',
    createSeriesBtn: 'தொடரை உருவாக்கு',
    seriesOrderLabel: 'தொடரில் வரிசை',
    seriesOrderHint: 'விருப்ப நேர்மறை எண் (1, 2, 3…)',
    seriesOrderSelectFirst: 'முதலில் ஒரு தொடரைத் தேர்ந்தெடுக்கவும்',
    canonicalUrlLabel: 'முதன்மை URL (விருப்பம்)',
    canonicalUrlHint: 'மூல வெளியீட்டு URL',
    coverUrlLabel: 'அட்டைப் பட URL (விருப்பம்)',
    coverUrlHint: 'HTTPS பட இணைப்பு',
    coverMediaTitle: 'அட்டை ஊடகம் (M7 ஊடக நூலகம்)',
    hideUploaderBtn: 'பதிவேற்றியை மறை',
    uploadCoverBtn: 'அட்டை ஊடகத்தைப் பதிவேற்று',
    chooseCoverLabel: 'கோப்புப் பெயரால் அட்டை ஊடகத்தைத் தேர்ந்தெடுக்கவும்',
    chooseCoverHint: 'உங்கள் ஊடக நூலகத்திலிருந்து அனுமதிக்கப்பட்ட படத்தைத் தேர்ந்தெடுக்கவும்.',
    noCoverOpt: 'M7 அட்டை ஊடகம் தேர்ந்தெடுக்கப்படவில்லை',
    coauthorsTitle: 'இணை-ஆசிரியர்கள்',
    orgSpaceOnlyBadge: 'நிறுவனம்/இட உறுப்பினர்கள் மட்டும்',
    inviteCoauthorLabel: '@கைப்பிடி மூலம் இணை-ஆசிரியரை அழைக்கவும்',
    inviteCoauthorHintScope: 'தேர்ந்தெடுக்கப்பட்ட நிறுவனம் அல்லது இடத்தில் உறுப்பினர் இல்லாதவர்கள் நிராகரிக்கப்படுவர் (403).',
    inviteCoauthorHintGlobal: '@கைப்பிடி அல்லது மேடைப் பெயரால் படைப்பாளர்களைத் தேடுங்கள்.',
    inviteCoauthorPlaceholder: '@கைப்பிடி அல்லது பெயரை உள்ளிடவும்…',
    activeScopeMembersLabel: 'தேர்ந்தெடுக்கப்பட்ட நிறுவனம்/இடத்தின் செயலில் உள்ள உறுப்பினர்கள்:',
    pendingInviteSuffix: '(நிலுவை அழைப்பு)',
    markdownEditorLabel: 'மார்க்டவுன் திருத்தி',
    charsSuffix: 'எழுத்துகள்',
    toolBold: 'தடிமன்',
    toolItalic: 'சாய்வு',
    toolHeading: 'தலைப்பு',
    toolLink: 'இணைப்பு',
    toolCode: 'குறியீடு',
    toolQuote: 'மேற்கோள்',
    toolList: 'பட்டியல்',
    markdownPlaceholder: 'தலைப்புகள், அட்டவணைகள், மேற்கோள்கள் மற்றும் குறியீட்டுத் தொகுதிகளுடன் மார்க்டவுன் எழுதுங்கள்…',
    markdownAstHelp: 'AST-பாதுகாப்பான மார்க்டவுன்: ஆபத்தான ஸ்கிரிப்டுகள், URIகள் மற்றும் BIDI எழுத்துகள் தானாக நீக்கப்படும்.',
    minReadSuffix: 'நிமிட வாசிப்பு',
    wordsSuffix: 'சொற்கள்',
    bidiStrippedBadge: 'BIDI நீக்கப்பட்டது',
    tocTitle: 'பொருளடக்கம்',
    saveHintDefault: 'தனிப்பட்டதாக வைக்க வரைவாகச் சேமிக்கவும், அல்லது பொது ஊட்டத்திலும் RSS/Atom-இலும் வெளியிடவும்.',
    editingRevisionPrefix: 'திருத்தப்படும் பதிப்பு',
  },
};

export function ArticleEditor({
  mode,
  initialArticle,
  viewerAccountId,
  onSaved,
  onCancel,
}: ArticleEditorProps) {
  const { locale, t } = useI18n();
  const c = EDITOR_COPY[locale];
  const [title, setTitle] = useState(initialArticle?.title ?? '');
  const [customSlug, setCustomSlug] = useState(initialArticle?.slug ?? '');
  const [slugTouched, setSlugTouched] = useState(mode === 'edit');
  const [summary, setSummary] = useState(initialArticle?.summary ?? '');
  const [bodyMarkdown, setBodyMarkdown] = useState(
    initialArticle?.bodyMarkdown ??
      '# Production Notes\n\nWrite your long-form article here using Markdown.\n\n## Key Takeaways\n\n- Share verified craft insights\n- Include code or shot-list tables\n',
  );
  const [tags, setTags] = useState<string[]>(initialArticle?.tags ?? []);
  const [tagDraft, setTagDraft] = useState('');
  const [canonicalUrl, setCanonicalUrl] = useState(initialArticle?.canonicalUrl ?? '');
  const [coverImageUrl, setCoverImageUrl] = useState(initialArticle?.coverImageUrl ?? '');
  const [coverMediaId, setCoverMediaId] = useState(initialArticle?.coverMediaId ?? '');
  const [mediaOptions, setMediaOptions] = useState<ArticleMediaOption[]>([]);
  const [showCoverUploader, setShowCoverUploader] = useState(false);
  const [aiDisclosureLevel, setAiDisclosureLevel] = useState<AiDisclosureLevel>(
    initialArticle?.aiDisclosureLevel ?? 'NONE',
  );

  // Zero-UUID Org / Space / Series selectors
  const [orgs, setOrgs] = useState<ArticleOrgOption[]>([]);
  const [spaces, setSpaces] = useState<ArticleSpaceOption[]>([]);
  const [orgSpaceMembers, setOrgSpaceMembers] = useState<ArticleOrgMember[]>([]);
  const [organizationId, setOrganizationId] = useState<string>(initialArticle?.organizationId ?? '');
  const [subcommunityId, setSubcommunityId] = useState<string>(initialArticle?.subcommunityId ?? '');

  const [seriesList, setSeriesList] = useState<ArticleSeriesSummary[]>([]);
  const [seriesId, setSeriesId] = useState<string>(initialArticle?.seriesId ?? '');
  const [seriesPosition, setSeriesPosition] = useState<string>(
    initialArticle?.seriesPosition ? String(initialArticle.seriesPosition) : '',
  );
  const [creatingSeries, setCreatingSeries] = useState(false);
  const [newSeriesTitle, setNewSeriesTitle] = useState('');
  const [newSeriesDesc, setNewSeriesDesc] = useState('');

  // Co-author management (@handle lookup + org/space member quick-pick)
  const [coauthors, setCoauthors] = useState<ArticleCoauthor[]>(initialArticle?.coauthors ?? []);
  const [queuedCoauthors, setQueuedCoauthors] = useState<LookupAccount[]>([]);
  const [coauthorQuery, setCoauthorQuery] = useState('');
  const [coauthorResults, setCoauthorResults] = useState<LookupAccount[]>([]);

  // Split pane state (25%..75%, default 50%)
  const [splitPct, setSplitPct] = useState(50);
  const [dragging, setDragging] = useState(false);
  const splitContainerRef = useRef<HTMLDivElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  const [busy, setBusy] = useState(false);
  const [coauthorBusy, setCoauthorBusy] = useState(false);
  const [error, setError] = useState<{ status?: number; text: string } | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const initialBodyDefault =
    initialArticle?.bodyMarkdown ??
    '# Production Notes\n\nWrite your long-form article here using Markdown.\n\n## Key Takeaways\n\n- Share verified craft insights\n- Include code or shot-list tables\n';

  const [savedSnapshot, setSavedSnapshot] = useState(() =>
    JSON.stringify({
      title: initialArticle?.title ?? '',
      customSlug: initialArticle?.slug ?? '',
      summary: initialArticle?.summary ?? '',
      bodyMarkdown: initialBodyDefault,
      tags: initialArticle?.tags ?? [],
      canonicalUrl: initialArticle?.canonicalUrl ?? '',
      coverImageUrl: initialArticle?.coverImageUrl ?? '',
      coverMediaId: initialArticle?.coverMediaId ?? '',
      aiDisclosureLevel: initialArticle?.aiDisclosureLevel ?? 'NONE',
      organizationId: initialArticle?.organizationId ?? '',
      subcommunityId: initialArticle?.subcommunityId ?? '',
      seriesId: initialArticle?.seriesId ?? '',
      seriesPosition: initialArticle?.seriesPosition ? String(initialArticle.seriesPosition) : '',
    }),
  );

  const currentSnapshot = useMemo(
    () =>
      JSON.stringify({
        title,
        customSlug,
        summary,
        bodyMarkdown,
        tags,
        canonicalUrl,
        coverImageUrl,
        coverMediaId,
        aiDisclosureLevel,
        organizationId,
        subcommunityId,
        seriesId,
        seriesPosition,
      }),
    [
      title,
      customSlug,
      summary,
      bodyMarkdown,
      tags,
      canonicalUrl,
      coverImageUrl,
      coverMediaId,
      aiDisclosureLevel,
      organizationId,
      subcommunityId,
      seriesId,
      seriesPosition,
    ],
  );

  const isDirty = currentSnapshot !== savedSnapshot || queuedCoauthors.length > 0;
  useUnsavedChangesGuard(isDirty);

  const loadPickers = useCallback(async () => {
    const [orgRes, seriesRes, mediaRes] = await Promise.all([
      apiFetch<{
        organizations?: Array<Record<string, unknown>>;
        orgs?: Array<Record<string, unknown>>;
        spaces?: Array<Record<string, unknown>>;
        subcommunities?: Array<Record<string, unknown>>;
        members?: Array<Record<string, unknown>>;
      }>('articles/orgs'),
      apiFetch<{ series?: Array<Record<string, unknown>> }>('articles/series?mine=1'),
      apiFetch<{ items?: ArticleMediaOption[] }>('media/list?limit=50'),
    ]);

    if (orgRes.ok) {
      const rawOrgs = orgRes.data.organizations ?? orgRes.data.orgs ?? [];
      setOrgs(
        rawOrgs.map((o) => ({
          id: String(o.id ?? o.orgId ?? ''),
          slug: typeof o.slug === 'string' ? o.slug : null,
          displayName: String(o.displayName ?? o.display_name ?? o.name ?? 'Organization'),
          role: typeof o.role === 'string' ? o.role : undefined,
        })),
      );
      const rawSpaces = orgRes.data.spaces ?? orgRes.data.subcommunities ?? [];
      setSpaces(
        rawSpaces.map((s) => ({
          id: String(s.id ?? s.subcommunityId ?? ''),
          slug: typeof s.slug === 'string' ? s.slug : null,
          displayName: String(s.displayName ?? s.display_name ?? s.name ?? 'Space'),
          role: typeof s.role === 'string' ? s.role : undefined,
        })),
      );
      const rawMembers = orgRes.data.members ?? [];
      setOrgSpaceMembers(
        rawMembers.map((m) => ({
          accountId: String(m.accountId ?? m.account_id ?? ''),
          handle: typeof m.handle === 'string' ? m.handle : null,
          stageName: typeof (m.stageName ?? m.stage_name) === 'string' ? String(m.stageName ?? m.stage_name) : null,
          organizationIds: Array.isArray(m.organizationIds) ? m.organizationIds.map(String) : [],
          subcommunityIds: Array.isArray(m.subcommunityIds) ? m.subcommunityIds.map(String) : [],
        })),
      );
    }

    if (seriesRes.ok) {
      setSeriesList((seriesRes.data.series ?? []).map((s) => normalizeSeries(s)));
    }
    if (mediaRes.ok && Array.isArray(mediaRes.data.items)) {
      setMediaOptions(mediaRes.data.items);
    }
  }, []);

  useEffect(() => {
    void loadPickers();
  }, [loadPickers]);

  useEffect(() => {
    const q = coauthorQuery.trim().replace(/^@/, '');
    if (!q) {
      setCoauthorResults([]);
      return;
    }
    const timer = window.setTimeout(async () => {
      const res = await apiFetch<{ accounts?: LookupAccount[] }>(
        `superset/accounts/lookup?q=${encodeURIComponent(q)}`,
      );
      if (res.ok) {
        setCoauthorResults(
          (res.data.accounts ?? []).filter((a) => a.accountId !== viewerAccountId),
        );
      }
    }, 160);
    return () => window.clearTimeout(timer);
  }, [coauthorQuery, viewerAccountId]);

  // Derived live AST, TOC, word count, reading time
  const stats = useMemo(() => computeMarkdownStats(bodyMarkdown), [bodyMarkdown]);

    const selectedCoverMedia = useMemo(() => {
      if (!coverMediaId) return null;
      const fromList = mediaOptions.find((m) => m.mediaId === coverMediaId);
      if (fromList) return fromList;
      if (initialArticle?.coverMedia && initialArticle.coverMedia.mediaId === coverMediaId) {
        return {
          ...initialArticle.coverMedia,
          filename: initialArticle.coverMedia.altText || 'Cover media',
          mediaKind: 'image' as const,
        };
      }
      return null;
    }, [coverMediaId, mediaOptions, initialArticle?.coverMedia]);

    function handleCoverUploaded(result: UploadedMediaResult) {
      const nextOpt: ArticleMediaOption = {
        mediaId: result.mediaId,
        filename: result.filename,
        mediaKind: result.mediaKind,
        scanStatus: result.scanStatus,
        blurhash: null,
        dominantColor: null,
        width: null,
        height: null,
        aspectRatio: null,
        focalX: result.focalX,
        focalY: result.focalY,
        altText: result.altText,
        previewUrl: null,
      };
      setMediaOptions((prev) => [nextOpt, ...prev.filter((m) => m.mediaId !== result.mediaId)]);
      setCoverMediaId(result.mediaId);
      setShowCoverUploader(false);
      void loadPickers();
    }

  const effectiveSlug = useMemo(() => {
    if (slugTouched && customSlug.trim()) {
      return slugifyTitle(customSlug.trim());
    }
    return slugifyTitle(title.trim() || 'untitled-article');
  }, [slugTouched, customSlug, title]);

  const activeScopeMembers = useMemo(() => {
    if (!organizationId && !subcommunityId) return [];
    const candidates: LookupAccount[] = [];
    const seen = new Set<string>();
    for (const m of orgSpaceMembers) {
      if (!m.accountId || m.accountId === viewerAccountId || seen.has(m.accountId)) continue;
      const inOrg = !organizationId || m.organizationIds.includes(organizationId);
      const inSpace = !subcommunityId || m.subcommunityIds.includes(subcommunityId);
      if (inOrg && inSpace) {
        seen.add(m.accountId);
        candidates.push({ accountId: m.accountId, handle: m.handle, stageName: m.stageName });
      }
    }
    return candidates;
  }, [orgSpaceMembers, organizationId, subcommunityId, viewerAccountId]);

  // Pointer drag resizing for split pane
  useEffect(() => {
    if (!dragging) return;
    const handleMove = (ev: PointerEvent) => {
      const container = splitContainerRef.current;
      if (!container) return;
      const rect = container.getBoundingClientRect();
      if (rect.width <= 0) return;
      const pct = Math.round(((ev.clientX - rect.left) / rect.width) * 100);
      setSplitPct(Math.max(25, Math.min(75, pct)));
    };
    const handleUp = () => setDragging(false);
    window.addEventListener('pointermove', handleMove);
    window.addEventListener('pointerup', handleUp);
    window.addEventListener('pointercancel', handleUp);
    return () => {
      window.removeEventListener('pointermove', handleMove);
      window.removeEventListener('pointerup', handleUp);
      window.removeEventListener('pointercancel', handleUp);
    };
  }, [dragging]);

  function handleSeparatorKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    if (e.key === 'ArrowLeft') {
      e.preventDefault();
      setSplitPct((prev) => Math.max(25, prev - 5));
    } else if (e.key === 'ArrowRight') {
      e.preventDefault();
      setSplitPct((prev) => Math.min(75, prev + 5));
    } else if (e.key === 'Home') {
      e.preventDefault();
      setSplitPct(25);
    } else if (e.key === 'End') {
      e.preventDefault();
      setSplitPct(75);
    }
  }

  function handleSeparatorPointerDown(e: ReactPointerEvent<HTMLDivElement>) {
    e.preventDefault();
    setDragging(true);
  }

  function applyFormat(
    prefix: string,
    suffix: string,
    placeholder: string,
    lineStart = false,
  ) {
    const el = textareaRef.current;
    if (!el) return;
    const start = el.selectionStart ?? bodyMarkdown.length;
    const end = el.selectionEnd ?? bodyMarkdown.length;
    const selected = bodyMarkdown.slice(start, end) || placeholder;
    const needsNewline = lineStart && start > 0 && bodyMarkdown[start - 1] !== '\n' ? '\n' : '';
    const replacement = `${needsNewline}${prefix}${selected}${suffix}`;
    const nextValue = bodyMarkdown.slice(0, start) + replacement + bodyMarkdown.slice(end);
    setBodyMarkdown(nextValue);

    window.requestAnimationFrame(() => {
      el.focus();
      const cursorStart = start + needsNewline.length + prefix.length;
      el.setSelectionRange(cursorStart, cursorStart + selected.length);
    });
  }

  function addTagFromDraft() {
    const parts = tagDraft
      .split(',')
      .map((p) => normalizeTagToken(p))
      .filter(Boolean);
    if (parts.length === 0) return;
    setError(null);
    const merged = [...tags];
    for (const part of parts) {
      if (!merged.includes(part)) {
        if (merged.length >= 4) {
          setError({ text: 'Articles can have at most 4 tags.' });
          return;
        }
        merged.push(part);
      }
    }
    setTags(merged);
    setTagDraft('');
  }

  async function handleCreateSeries() {
    const cleanTitle = stripBidiChars(newSeriesTitle).trim();
    if (cleanTitle.length < 2 || cleanTitle.length > 120) {
      setError({ text: 'Series title must be between 2 and 120 characters.' });
      return;
    }
    setBusy(true);
    setError(null);
    const res = await apiFetch<{ series?: Record<string, unknown> }>('articles/series/upsert', {
      method: 'POST',
      body: {
        title: cleanTitle,
        description: stripBidiChars(newSeriesDesc).trim(),
        ...(organizationId ? { organizationId } : {}),
        ...(subcommunityId ? { subcommunityId } : {}),
      },
    });
    setBusy(false);
    if (!res.ok || !res.data.series) {
      setError({ status: res.status, text: formatApiError(res.error, res.status) });
      return;
    }
    const created = normalizeSeries(res.data.series);
    setSeriesList((prev) => [created, ...prev.filter((s) => s.id !== created.id)]);
    setSeriesId(created.id);
    setCreatingSeries(false);
    setNewSeriesTitle('');
    setNewSeriesDesc('');
    setNotice(`Series "${created.title}" created and selected.`);
  }

  async function handleInviteCoauthor(target: LookupAccount) {
    if (!target.handle && !target.accountId) return;
    setError(null);
    setNotice(null);

    if (mode === 'create' || !initialArticle?.id) {
      if (!queuedCoauthors.some((c) => c.accountId === target.accountId)) {
        setQueuedCoauthors((prev) => [...prev, target]);
      }
      setCoauthorQuery('');
      setCoauthorResults([]);
      return;
    }

    setCoauthorBusy(true);
    const res = await apiFetch<{ coauthor?: Record<string, unknown>; coauthors?: Array<Record<string, unknown>> }>(
      'articles/coauthors/invite',
      {
        method: 'POST',
        body: {
          articleId: initialArticle.id,
          ...(target.handle ? { coauthorHandle: target.handle } : { coauthorId: target.accountId }),
        },
      },
    );
    setCoauthorBusy(false);

    if (!res.ok) {
      setError({ status: res.status, text: formatApiError(res.error, res.status) });
      return;
    }

    if (Array.isArray(res.data.coauthors)) {
      setCoauthors(res.data.coauthors.map((c) => normalizeCoauthor(c)));
    } else if (res.data.coauthor) {
      const added = normalizeCoauthor(res.data.coauthor);
      setCoauthors((prev) => [...prev.filter((c) => c.coauthorId !== added.coauthorId), added]);
    } else {
      setCoauthors((prev) => [
        ...prev.filter((c) => c.coauthorId !== target.accountId),
        {
          articleId: initialArticle.id,
          coauthorId: target.accountId,
          handle: target.handle,
          stageName: target.stageName,
          status: 'INVITED',
          createdAt: new Date().toISOString(),
        },
      ]);
    }
    setCoauthorQuery('');
    setCoauthorResults([]);
    setNotice(`Invited @${target.handle ?? target.stageName ?? 'creator'} as co-author.`);
  }

  async function handleRemoveCoauthor(coauthorId: string) {
    if (mode === 'create' || !initialArticle?.id) {
      setQueuedCoauthors((prev) => prev.filter((c) => c.accountId !== coauthorId));
      return;
    }
    setCoauthorBusy(true);
    setError(null);
    const res = await apiFetch('articles/coauthors/remove', {
      method: 'POST',
      body: { articleId: initialArticle.id, coauthorId },
    });
    setCoauthorBusy(false);
    if (!res.ok) {
      setError({ status: res.status, text: formatApiError(res.error, res.status) });
      return;
    }
    setCoauthors((prev) => prev.filter((c) => c.coauthorId !== coauthorId));
    setNotice('Co-author removed.');
  }

  async function handleSave(targetStatus: ArticleStatus) {
    setError(null);
    setNotice(null);

    const cleanTitle = stripBidiChars(title).trim();
    if (cleanTitle.length < 3 || cleanTitle.length > 180) {
      setError({ text: 'Article title must be between 3 and 180 characters.' });
      return;
    }
    const cleanBody = stripBidiChars(bodyMarkdown);
    if (cleanBody.trim().length < 1 || cleanBody.length > 100000) {
      setError({ text: 'Markdown body must be between 1 and 100,000 characters.' });
      return;
    }
    const cleanSummary = stripBidiChars(summary).trim();
    if (cleanSummary.length > 300) {
      setError({ text: 'Article summary must be 300 characters or fewer.' });
      return;
    }
    if (tags.length > 4) {
      setError({ text: 'Articles can have at most 4 tags.' });
      return;
    }

    const cleanCanonical = canonicalUrl.trim();
    if (cleanCanonical) {
      try {
        const u = new URL(cleanCanonical);
        if ((u.protocol !== 'https:' && u.protocol !== 'http:') || u.username || u.password) {
          setError({ text: 'Canonical URL must be an http:// or https:// URL without credentials.' });
          return;
        }
      } catch {
        setError({ text: 'Canonical URL is not a valid URL.' });
        return;
      }
    }

    const cleanCover = coverImageUrl.trim();
    if (cleanCover) {
      try {
        const u = new URL(cleanCover);
        if (u.protocol !== 'https:' || u.username || u.password) {
          setError({ text: 'Cover image URL must use https:// without embedded credentials.' });
          return;
        }
      } catch {
        setError({ text: 'Cover image URL is not a valid URL.' });
        return;
      }
    }

    let parsedPos: number | null = null;
    if (seriesId && seriesPosition.trim()) {
      const n = Number(seriesPosition.trim());
      if (!Number.isInteger(n) || n < 1) {
        setError({ text: 'Series position must be a positive integer (1, 2, 3…).' });
        return;
      }
      parsedPos = n;
    }

    setBusy(true);
    const bodyPayload: Record<string, unknown> = {
      title: cleanTitle,
      slug: slugTouched && customSlug.trim() ? effectiveSlug : undefined,
      summary: cleanSummary,
      bodyMarkdown: cleanBody,
      tags,
      canonicalUrl: cleanCanonical || null,
      coverImageUrl: cleanCover || null,
      coverMediaId: coverMediaId || null,
      aiDisclosureLevel,
      status: targetStatus,
      organizationId: organizationId || null,
      subcommunityId: subcommunityId || null,
      seriesId: seriesId || null,
      seriesPosition: seriesId ? parsedPos : null,
    };

    if (mode === 'create') {
      if (queuedCoauthors.length > 0) {
        const handles = queuedCoauthors.map((c) => c.handle).filter((h): h is string => Boolean(h));
        if (handles.length > 0) bodyPayload.coauthorHandles = handles;
        bodyPayload.coauthorIds = queuedCoauthors.map((c) => c.accountId);
      }
      const res = await apiFetch<{
        article?: Record<string, unknown>;
        coauthors?: Array<Record<string, unknown>>;
      }>('articles/create', {
        method: 'POST',
        body: bodyPayload,
      });
      setBusy(false);
      if (!res.ok || !res.data.article) {
        setError({ status: res.status, text: formatApiError(res.error, res.status) });
        return;
      }
      setSavedSnapshot(currentSnapshot);
      onSaved(normalizeArticle(res.data.article, res.data.coauthors));
      return;
    }

    if (!initialArticle?.id) {
      setBusy(false);
      setError({ text: 'Missing article ID for update.' });
      return;
    }

    const res = await apiFetch<{
      article?: Record<string, unknown>;
      coauthors?: Array<Record<string, unknown>>;
    }>('articles/update', {
      method: 'POST',
      body: {
        ...bodyPayload,
        articleId: initialArticle.id,
        id: initialArticle.id,
        expectedRevision: initialArticle.revision,
      },
    });
    setBusy(false);
    if (!res.ok || !res.data.article) {
      setError({ status: res.status, text: formatApiError(res.error, res.status) });
      return;
    }
    setSavedSnapshot(currentSnapshot);
    onSaved(normalizeArticle(res.data.article, res.data.coauthors));
  }

  return (
    <div className="mf-stack">
      <UnsavedChangesBanner isDirty={isDirty} />
      {error && (
        <Alert tone="danger">
          {error.status === 403 && <strong>403 · </strong>}
          {error.text}
        </Alert>
      )}
      {notice && <Alert tone="success">{notice}</Alert>}

      {/* Article Metadata Card (Zero raw-UUID inputs) */}
      <div className="mf-card mf-stack">
        <div className="mf-row-between">
          <div>
            <h2 className="mf-h2" style={{ margin: 0 }}>{c.metadataTitle}</h2>
            <p className="mf-hint" style={{ margin: '0.2rem 0 0' }}>
              {c.slugPreviewLabel} <code>/articles/{effectiveSlug}</code>
            </p>
          </div>
          <AiDisclosureBadge level={aiDisclosureLevel} />
        </div>

        <div className="mf-grid-2">
          <Field htmlFor="article-title" label={c.articleTitleLabel} hint={c.articleTitleHint}>
            <input
              id="article-title"
              className="mf-input"
              maxLength={180}
              placeholder={c.articleTitlePlaceholder}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              required
            />
          </Field>

          <Field htmlFor="article-slug" label={c.urlSlugLabel} hint={c.urlSlugHint}>
            <input
              id="article-slug"
              className="mf-input mf-mono"
              maxLength={120}
              placeholder={effectiveSlug}
              value={slugTouched ? customSlug : effectiveSlug}
              onChange={(e) => {
                setSlugTouched(true);
                setCustomSlug(e.target.value);
              }}
            />
          </Field>
        </div>

        <Field
          htmlFor="article-summary"
          label={c.summaryLabel}
          hint={c.summaryHint}
          badge={<span className="mf-hint">{summary.length} / 300</span>}
        >
          <textarea
            id="article-summary"
            className="mf-textarea"
            style={{ minHeight: 72 }}
            maxLength={300}
            placeholder={c.summaryPlaceholder}
            value={summary}
            onChange={(e) => setSummary(e.target.value)}
          />
        </Field>

        <div className="mf-grid-2">
          <Field
            htmlFor="article-tag-input"
            label={c.tagsLabel}
            badge={<span className="mf-hint">{tags.length} / 4</span>}
          >
            <div className="mf-stack-sm">
              <div className="mf-row" style={{ gap: '0.45rem' }}>
                <input
                  id="article-tag-input"
                  className="mf-input"
                  style={{ flex: 1 }}
                  placeholder={c.tagsPlaceholder}
                  value={tagDraft}
                  disabled={tags.length >= 4}
                  onChange={(e) => setTagDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ',') {
                      e.preventDefault();
                      addTagFromDraft();
                    }
                  }}
                />
                <button
                  type="button"
                  className="mf-btn mf-btn-secondary mf-btn-sm"
                  disabled={tags.length >= 4 || !tagDraft.trim()}
                  onClick={addTagFromDraft}
                >
                  <Plus size={14} />
                  <span>{c.addTagBtn}</span>
                </button>
              </div>
              {tags.length > 0 && (
                <div className="mf-row" style={{ gap: '0.35rem' }}>
                  {tags.map((tag) => (
                    <span key={tag} className="mf-chip">
                      <span>#{tag}</span>
                      <button
                        type="button"
                        className="mf-btn mf-btn-ghost mf-btn-sm"
                        style={{ minHeight: 20, padding: '0 0.2rem' }}
                        aria-label={`Remove tag ${tag}`}
                        onClick={() => setTags((prev) => prev.filter((t) => t !== tag))}
                      >
                        ×
                      </button>
                    </span>
                  ))}
                </div>
              )}
            </div>
          </Field>

          <Field htmlFor="article-ai-level" label={c.aiLevelLabel}>
            <select
              id="article-ai-level"
              className="mf-select"
              value={aiDisclosureLevel}
              onChange={(e) => setAiDisclosureLevel(e.target.value as AiDisclosureLevel)}
            >
              <option value="NONE">{c.aiNone}</option>
              <option value="ASSISTED_EDITING">{c.aiAssisted}</option>
              <option value="CO_GENERATED">{c.aiCoGen}</option>
              <option value="FULL_GENERATED">{c.aiFullGen}</option>
            </select>
          </Field>
        </div>

        <Disclosure
          summary={c.disclosureScope}
          defaultOpen={Boolean(organizationId || subcommunityId || seriesId || coauthors.length > 0 || queuedCoauthors.length > 0)}
        >
          <div className="mf-stack">
            <div className="mf-grid-2">
              <Field htmlFor="article-org-select" label={c.organizationLabel}>
                <select
                  id="article-org-select"
                  className="mf-select"
                  value={organizationId}
                  onChange={(e) => setOrganizationId(e.target.value)}
                >
                  <option value="">{c.personalArticleOpt}</option>
                  {orgs.map((org) => (
                    <option key={org.id} value={org.id}>
                      {org.displayName}
                    </option>
                  ))}
                </select>
              </Field>

              <Field htmlFor="article-space-select" label={c.spaceLabel}>
                <select
                  id="article-space-select"
                  className="mf-select"
                  value={subcommunityId}
                  onChange={(e) => setSubcommunityId(e.target.value)}
                >
                  <option value="">{c.noSpaceOpt}</option>
                  {spaces.map((sp) => (
                    <option key={sp.id} value={sp.id}>
                      {sp.displayName}
                    </option>
                  ))}
                </select>
              </Field>
            </div>

            <div className="mf-grid-2">
              <Field htmlFor="article-series-select" label={c.seriesLabel}>
                <div className="mf-stack-sm">
                  <div className="mf-row" style={{ gap: '0.45rem' }}>
                    <select
                      id="article-series-select"
                      className="mf-select"
                      style={{ flex: 1 }}
                      value={seriesId}
                      onChange={(e) => setSeriesId(e.target.value)}
                    >
                      <option value="">{c.standaloneArticleOpt}</option>
                      {seriesList.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.title}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      className="mf-btn mf-btn-secondary mf-btn-sm"
                      onClick={() => setCreatingSeries((prev) => !prev)}
                    >
                      <BookOpen size={14} />
                      <span>{creatingSeries ? c.closeBtn : c.newSeriesBtn}</span>
                    </button>
                  </div>

                  {creatingSeries && (
                    <div className="mf-card-subtle mf-stack-sm">
                      <Field htmlFor="new-series-title" label={c.newSeriesTitleLabel}>
                        <input
                          id="new-series-title"
                          className="mf-input"
                          maxLength={120}
                          placeholder="e.g. Indie Post-Production Handbook"
                          value={newSeriesTitle}
                          onChange={(e) => setNewSeriesTitle(e.target.value)}
                        />
                      </Field>
                      <Field htmlFor="new-series-desc" label={c.seriesDescLabel}>
                        <input
                          id="new-series-desc"
                          className="mf-input"
                          maxLength={500}
                          placeholder="Optional overview of this series"
                          value={newSeriesDesc}
                          onChange={(e) => setNewSeriesDesc(e.target.value)}
                        />
                      </Field>
                      <div>
                        <button
                          type="button"
                          className="mf-btn mf-btn-primary mf-btn-sm"
                          disabled={busy}
                          onClick={() => void handleCreateSeries()}
                        >
                          {c.createSeriesBtn}
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              </Field>

              <Field
                htmlFor="article-series-position"
                label={c.seriesOrderLabel}
                hint={c.seriesOrderHint}
              >
                <input
                  id="article-series-position"
                  type="number"
                  min={1}
                  step={1}
                  disabled={!seriesId}
                  className="mf-input"
                  placeholder={seriesId ? '1' : c.seriesOrderSelectFirst}
                  value={seriesPosition}
                  onChange={(e) => setSeriesPosition(e.target.value)}
                />
              </Field>
            </div>

            <div className="mf-grid-2">
              <Field htmlFor="article-canonical-url" label={c.canonicalUrlLabel} hint={c.canonicalUrlHint}>
                <input
                  id="article-canonical-url"
                  type="url"
                  className="mf-input"
                  placeholder="https://example.invalid/original-essay"
                  value={canonicalUrl}
                  onChange={(e) => setCanonicalUrl(e.target.value)}
                />
              </Field>

              <Field htmlFor="article-cover-url" label={c.coverUrlLabel} hint={c.coverUrlHint}>
                <input
                  id="article-cover-url"
                  type="url"
                  className="mf-input"
                  placeholder="https://example.invalid/cover.png"
                  value={coverImageUrl}
                  onChange={(e) => setCoverImageUrl(e.target.value)}
                />
              </Field>
            </div>

            <div className="mf-card-subtle mf-stack-sm">
              <div className="mf-row-between">
                <strong style={{ fontSize: '0.88rem' }}>{c.coverMediaTitle}</strong>
                <button
                  type="button"
                  className="mf-btn mf-btn-secondary mf-btn-sm"
                  onClick={() => setShowCoverUploader((prev) => !prev)}
                >
                  <UploadCloud size={14} />
                  <span>{showCoverUploader ? c.hideUploaderBtn : c.uploadCoverBtn}</span>
                </button>
              </div>

              <Field
                htmlFor="article-cover-media-select"
                label={c.chooseCoverLabel}
                hint={c.chooseCoverHint}
              >
                <select
                  id="article-cover-media-select"
                  className="mf-select"
                  value={coverMediaId}
                  onChange={(e) => setCoverMediaId(e.target.value)}
                >
                  <option value="">{c.noCoverOpt}</option>
                  {mediaOptions
                    .filter((m) => m.scanStatus === 'CLEARED' || m.scanStatus === 'PENDING_SCAN')
                    .map((item) => (
                      <option key={item.mediaId} value={item.mediaId}>
                        {item.filename} · {item.mediaKind} ({item.scanStatus})
                      </option>
                    ))}
                </select>
              </Field>

              {selectedCoverMedia && (
                <BlurHashPreview
                  blurhash={selectedCoverMedia.blurhash}
                  dominantColor={selectedCoverMedia.dominantColor}
                  previewUrl={
                    selectedCoverMedia.scanStatus === 'CLEARED'
                      ? selectedCoverMedia.previewUrl || `/api/proxy/media/preview?mediaId=${encodeURIComponent(selectedCoverMedia.mediaId)}`
                      : null
                  }
                  alt={selectedCoverMedia.altText || selectedCoverMedia.filename || title || 'Article cover'}
                  focalX={selectedCoverMedia.focalX ?? 0}
                  focalY={selectedCoverMedia.focalY ?? 0}
                  width={selectedCoverMedia.width}
                  height={selectedCoverMedia.height}
                  aspectRatio={selectedCoverMedia.aspectRatio}
                  mediaKind={selectedCoverMedia.mediaKind}
                  scanStatus={selectedCoverMedia.scanStatus}
                  minHeight={120}
                  maxHeight={200}
                />
              )}

              {showCoverUploader && (
                <MediaUploader
                  targetScope="article"
                  compact
                  onUploaded={handleCoverUploaded}
                />
              )}
            </div>

            {/* Co-author @handle Inviter (Zero raw-UUID inputs) */}
            <div className="mf-card-subtle mf-stack-sm">
              <div className="mf-row-between">
                <strong style={{ fontSize: '0.88rem' }}>
                  <Users size={14} style={{ verticalAlign: '-2px', marginRight: 5 }} />
                  {c.coauthorsTitle}
                </strong>
                {(organizationId || subcommunityId) && (
                  <Badge tone="info">{c.orgSpaceOnlyBadge}</Badge>
                )}
              </div>

              <Field
                htmlFor="coauthor-handle-lookup"
                label={c.inviteCoauthorLabel}
                hint={
                  organizationId || subcommunityId
                    ? c.inviteCoauthorHintScope
                    : c.inviteCoauthorHintGlobal
                }
              >
                <input
                  id="coauthor-handle-lookup"
                  className="mf-input"
                  placeholder={c.inviteCoauthorPlaceholder}
                  value={coauthorQuery}
                  onChange={(e) => setCoauthorQuery(e.target.value)}
                />
              </Field>

              {activeScopeMembers.length > 0 && (
                <div className="mf-stack-sm">
                  <span className="mf-hint">{c.activeScopeMembersLabel}</span>
                  <div className="mf-row" style={{ gap: '0.35rem' }}>
                    {activeScopeMembers.map((member) => (
                      <button
                        key={member.accountId}
                        type="button"
                        className="mf-chip-btn"
                        disabled={coauthorBusy}
                        onClick={() => void handleInviteCoauthor(member)}
                      >
                        <UserPlus size={12} />
                        <span>{member.handle ? `@${member.handle}` : member.stageName || 'Member'}</span>
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {coauthorResults.length > 0 && (
                <div className="mf-row" style={{ gap: '0.35rem' }}>
                  {coauthorResults.slice(0, 6).map((acc) => (
                    <button
                      key={acc.accountId}
                      type="button"
                      className="mf-chip-btn"
                      disabled={coauthorBusy}
                      onClick={() => void handleInviteCoauthor(acc)}
                    >
                      <UserPlus size={12} />
                      <span>
                        {acc.handle ? `@${acc.handle}` : acc.stageName || 'Creator'}
                        {acc.stageName && acc.handle ? ` (${acc.stageName})` : ''}
                      </span>
                    </button>
                  ))}
                </div>
              )}

              {mode === 'create' && queuedCoauthors.length > 0 && (
                <div className="mf-row" style={{ gap: '0.4rem' }}>
                  {queuedCoauthors.map((ca) => (
                    <span key={ca.accountId} className="mf-chip">
                      <span>{ca.handle ? `@${ca.handle}` : ca.stageName || 'Co-author'} {c.pendingInviteSuffix}</span>
                      <button
                        type="button"
                        className="mf-btn mf-btn-ghost mf-btn-sm"
                        style={{ minHeight: 20, padding: '0 0.25rem' }}
                        aria-label={`Remove co-author ${ca.handle || ca.stageName || 'member'}`}
                        onClick={() => void handleRemoveCoauthor(ca.accountId)}
                      >
                        <Trash2 size={12} />
                      </button>
                    </span>
                  ))}
                </div>
              )}

              {mode === 'edit' && coauthors.length > 0 && (
                <div className="mf-row" style={{ gap: '0.4rem' }}>
                  {coauthors.map((ca) => (
                    <span key={ca.coauthorId} className="mf-chip">
                      <span>
                        {ca.handle ? `@${ca.handle}` : ca.stageName || 'Co-author'} · {ca.status}
                      </span>
                      <button
                        type="button"
                        className="mf-btn mf-btn-ghost mf-btn-sm"
                        style={{ minHeight: 20, padding: '0 0.25rem' }}
                        aria-label={`Remove co-author ${ca.handle || ca.stageName || 'member'}`}
                        disabled={coauthorBusy}
                        onClick={() => void handleRemoveCoauthor(ca.coauthorId)}
                      >
                        <Trash2 size={12} />
                      </button>
                    </span>
                  ))}
                </div>
              )}
            </div>
          </div>
        </Disclosure>
      </div>

      {/* WCAG 2.2 AA Split-Pane Editor & Live Preview */}
      <div
        ref={splitContainerRef}
        className="mf-article-split"
        style={{ ['--mf-split-pct' as string]: `${splitPct}%` }}
      >
        <section role="region" aria-label="Markdown editor" className="mf-article-pane">
          <div className="mf-article-pane-head">
            <label htmlFor="article-markdown-input" style={{ fontWeight: 650, fontSize: '0.9rem', margin: 0 }}>
              {c.markdownEditorLabel}
            </label>
            <span className="mf-hint">
              {bodyMarkdown.length.toLocaleString()} / 100,000 {c.charsSuffix}
            </span>
          </div>

          <div className="mf-article-toolbar" role="toolbar" aria-label="Markdown formatting">
            <button
              type="button"
              className="mf-article-toolbar-btn"
              onClick={() => applyFormat('**', '**', 'bold text')}
            >
              <Bold size={13} aria-hidden="true" />
              <span>{c.toolBold}</span>
            </button>
            <button
              type="button"
              className="mf-article-toolbar-btn"
              onClick={() => applyFormat('*', '*', 'italic text')}
            >
              <Italic size={13} aria-hidden="true" />
              <span>{c.toolItalic}</span>
            </button>
            <button
              type="button"
              className="mf-article-toolbar-btn"
              onClick={() => applyFormat('## ', '', 'Section heading', true)}
            >
              <Heading2 size={13} aria-hidden="true" />
              <span>{c.toolHeading}</span>
            </button>
            <button
              type="button"
              className="mf-article-toolbar-btn"
              onClick={() => applyFormat('[', '](https://example.invalid)', 'link text')}
            >
              <Link2 size={13} aria-hidden="true" />
              <span>{c.toolLink}</span>
            </button>
            <button
              type="button"
              className="mf-article-toolbar-btn"
              onClick={() => applyFormat('`', '`', 'code')}
            >
              <Code2 size={13} aria-hidden="true" />
              <span>{c.toolCode}</span>
            </button>
            <button
              type="button"
              className="mf-article-toolbar-btn"
              onClick={() => applyFormat('> ', '', 'Quoted note', true)}
            >
              <Quote size={13} aria-hidden="true" />
              <span>{c.toolQuote}</span>
            </button>
            <button
              type="button"
              className="mf-article-toolbar-btn"
              onClick={() => applyFormat('- ', '', 'List item', true)}
            >
              <List size={13} aria-hidden="true" />
              <span>{c.toolList}</span>
            </button>
          </div>

          <textarea
            ref={textareaRef}
            id="article-markdown-input"
            aria-describedby="article-markdown-help"
            className="mf-article-editor-textarea"
            maxLength={100000}
            value={bodyMarkdown}
            onChange={(e) => setBodyMarkdown(e.target.value)}
            placeholder={c.markdownPlaceholder}
          />
          <div
            id="article-markdown-help"
            className="mf-hint"
            style={{ padding: '0.5rem 1rem', borderTop: '1px solid var(--mf-border)', background: 'var(--mf-surface-subtle)' }}
          >
            {c.markdownAstHelp}
          </div>
        </section>

        <div
          role="separator"
          aria-orientation="vertical"
          aria-label="Resize editor and preview panes"
          aria-valuemin={25}
          aria-valuemax={75}
          aria-valuenow={splitPct}
          tabIndex={0}
          className="mf-article-resizer"
          data-dragging={dragging ? 'true' : 'false'}
          onKeyDown={handleSeparatorKeyDown}
          onPointerDown={handleSeparatorPointerDown}
          title="Drag or use Left/Right arrow keys to resize panes"
        >
          <GripVertical size={14} aria-hidden="true" />
        </div>

        <section
          role="region"
          aria-label="Live article preview"
          tabIndex={0}
          className="mf-article-pane"
        >
          <div className="mf-article-pane-head">
            <strong style={{ fontSize: '0.9rem' }}>{c.livePreview}</strong>
            <div className="mf-row" style={{ gap: '0.4rem' }}>
              <Badge tone="neutral">
                {stats.readingTimeMinutes} {c.minReadSuffix} · {stats.wordCount} {c.wordsSuffix}
              </Badge>
              {stats.ast.bidiStripped && (
                <Badge tone="warning">{c.bidiStrippedBadge}</Badge>
              )}
            </div>
          </div>

          <div className="mf-article-preview-pane">
            {title.trim() && (
              <div style={{ marginBottom: '1rem', paddingBottom: '0.85rem', borderBottom: '1px solid var(--mf-border)' }}>
                <h1 className="mf-h1" style={{ fontSize: '1.65rem', marginBottom: '0.35rem' }}>
                  {stripBidiChars(title).trim()}
                </h1>
                {summary.trim() && (
                  <p className="mf-muted" style={{ margin: '0 0 0.5rem' }}>
                    {stripBidiChars(summary).trim()}
                  </p>
                )}
                <div className="mf-row" style={{ gap: '0.4rem' }}>
                  <AiDisclosureBadge level={aiDisclosureLevel} />
                  {tags.map((t) => (
                    <Badge key={t} tone="neutral">#{t}</Badge>
                  ))}
                </div>
              </div>
            )}

            {selectedCoverMedia && (
              <div style={{ marginBottom: '1rem' }}>
                <BlurHashPreview
                  blurhash={selectedCoverMedia.blurhash}
                  dominantColor={selectedCoverMedia.dominantColor}
                  previewUrl={
                    selectedCoverMedia.scanStatus === 'CLEARED'
                      ? selectedCoverMedia.previewUrl || `/api/proxy/media/preview?mediaId=${encodeURIComponent(selectedCoverMedia.mediaId)}`
                      : null
                  }
                  alt={selectedCoverMedia.altText || selectedCoverMedia.filename || title || 'Article cover preview'}
                  focalX={selectedCoverMedia.focalX ?? 0}
                  focalY={selectedCoverMedia.focalY ?? 0}
                  width={selectedCoverMedia.width}
                  height={selectedCoverMedia.height}
                  aspectRatio={selectedCoverMedia.aspectRatio}
                  mediaKind={selectedCoverMedia.mediaKind}
                  scanStatus={selectedCoverMedia.scanStatus}
                  minHeight={140}
                  maxHeight={240}
                />
              </div>
            )}

            {stats.toc.length > 0 && (
              <nav aria-label="Live table of contents" className="mf-card-subtle" style={{ marginBottom: '1rem' }}>
                <div className="mf-eyebrow" style={{ marginBottom: '0.35rem' }}>{c.tocTitle}</div>
                <ul className="mf-toc-list">
                  {stats.toc.map((entry) => (
                    <li key={entry.id}>
                      <a href={`#${entry.id}`} className="mf-toc-link" data-depth={entry.depth}>
                        {entry.text}
                      </a>
                    </li>
                  ))}
                </ul>
              </nav>
            )}

            <ArticleMarkdownAst ast={stats.ast} />
          </div>
        </section>
      </div>

      {/* Action Bar */}
      <div className="mf-card mf-row-between">
        <div className="mf-row" style={{ gap: '0.5rem' }}>
          {onCancel && (
            <button type="button" className="mf-btn mf-btn-ghost" disabled={busy} onClick={onCancel}>
              {t('cancel')}
            </button>
          )}
          <span className="mf-hint">
            {mode === 'edit' && initialArticle
              ? `${c.editingRevisionPrefix} ${initialArticle.revision} (${initialArticle.status})`
              : c.saveHintDefault}
          </span>
        </div>

        <div className="mf-row" style={{ gap: '0.5rem' }}>
          <button
            type="button"
            className="mf-btn mf-btn-secondary"
            disabled={busy}
            onClick={() => void handleSave('DRAFT')}
          >
            <Save size={15} />
            <span>{busy ? c.saving : c.saveDraft}</span>
          </button>
          <button
            type="button"
            className="mf-btn mf-btn-secondary"
            disabled={busy}
            onClick={() => void handleSave('UNLISTED')}
          >
            <span>{c.saveUnlisted}</span>
          </button>
          <button
            type="button"
            className="mf-btn mf-btn-primary"
            disabled={busy}
            onClick={() => void handleSave('PUBLISHED')}
          >
            <Send size={15} />
            <span>{busy ? c.publishing : c.publish}</span>
          </button>
        </div>
      </div>
    </div>
  );
}
