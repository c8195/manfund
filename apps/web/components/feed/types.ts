export interface FeedPostAttachment {
  id: string;
  attachmentKind: 'IMAGE' | 'LINK_CARD';
  portfolioItemId: string | null;
  mediaId: string | null;
  url: string | null;
  altText: string;
  sortOrder: number;
  width: number | null;
  height: number | null;
  isGalleryPromoted: boolean;
  scanStatus: string | null;
  previewDataUrl: string | null;
  blurhash?: string | null;
  dominantColor?: string | null;
  focalX?: number;
  focalY?: number;
  aspectRatio?: number | null;
  mediaKind?: string | null;
  mimeType?: string | null;
  processingStatus?: string | null;
  extractionStatus?: string | null;
  extractedTextPreview?: string | null;
}

export interface FeedQuotedPostSnippet {
  id: string;
  authorId?: string | null;
  authorHandle: string | null;
  authorStageName: string | null;
  authorIsBot?: boolean;
  body: string;
  contentWarning: string;
  createdAt: string;
}

export interface FeedQuote {
  id: string;
  quotedPostId: string;
  quotedAuthorId?: string | null;
  consentStatus: 'PENDING' | 'APPROVED' | 'DETACHED_BY_AUTHOR';
  detachedAt: string | null;
  quotedPost: FeedQuotedPostSnippet | null;
}

export interface FeedThreadgate {
  replyScope: 'EVERYONE' | 'FOLLOWERS' | 'MENTIONED' | 'NONE';
  allowQuotes: boolean;
  quoteApprovalMode: 'AUTO' | 'MANUAL' | 'NONE';
  hiddenReplyIds: string[];
}

export interface FeedPoll {
  id: string;
  postId: string | null;
  question: string;
  pollType: 'single' | 'multi' | 'scale' | 'text';
  options: string[];
  scaleMin: number | null;
  scaleMax: number | null;
  maxChoices: number | null;
  allowSkip: boolean;
  closesAt: string | null;
  closedAt: string | null;
  isClosed?: boolean;
  counts?: Record<string, number> | number[];
  optionCounts?: number[];
  scaleCounts?: Record<string, number>;
  scaleBuckets?: Array<{ value: number; count: number }>;
  scaleAverage?: number | null;
  textAnswers?: string[];
  textResponses?: string[];
  votesCount: number;
  skipsCount: number;
  viewerVoted: boolean;
  viewerSkipped: boolean;
  viewerVote?: {
    optionIndex?: number | null;
    optionIndices?: number[] | null;
    scaleValue?: number | null;
    textAnswer?: string | null;
  } | null;
}

export interface FeedPostRevision {
  id: string;
  postId: string;
  revision: number;
  editorId: string;
  title: string;
  body: string;
  contentWarning: string;
  language: string;
  altTextsJson: unknown[];
  editedAt: string;
}

export interface FeedPost {
  id: string;
  authorId: string;
  authorHandle: string | null;
  authorStageName: string | null;
  authorIsBot?: boolean;
  postKind: string;
  title: string;
  body: string;
  visibility: string;
  contentWarning: string;
  language: string;
  replyToPostId: string | null;
  rootPostId: string | null;
  threadPosition: number;
  tags: string[];
  hashtags: string[];
  mentionAccountIds: string[];
  sourceAttribution: string | null;
  moderationState: string;
  likeCount: number;
  repostCount: number;
  quoteCount: number;
  replyCount: number;
  revision: number;
  editedAt: string | null;
  deletedAt: string | null;
  createdAt: string;
  updatedAt: string;
  viewerLiked: boolean;
  viewerReposted: boolean;
  viewerBookmarked: boolean;
  attachments: FeedPostAttachment[];
  quote: FeedQuote | null;
  threadgate: FeedThreadgate | null;
  poll: FeedPoll | null;
  filterMatch?: { action: 'warn' | 'blur' | 'hide'; matched: string[] } | null;
}

export interface FeedBookmarkEntry {
  postId: string;
  savedAt: string;
  deleted: boolean;
  post?: FeedPost | null;
}

export function asStr(val: unknown, fallback = ''): string {
  return typeof val === 'string' ? val : fallback;
}

export function asOptStr(val: unknown): string | null {
  return typeof val === 'string' && val.length > 0 ? val : null;
}

export function asNum(val: unknown, fallback = 0): number {
  const n = Number(val);
  return Number.isFinite(n) ? n : fallback;
}

export function toSafeExternalUrl(raw: string | null | undefined, allowHttp = false): string | null {
  if (!raw) return null;
  try {
    const parsed = new URL(raw.trim());
    if (parsed.protocol === 'https:' || (allowHttp && parsed.protocol === 'http:')) {
      return parsed.toString();
    }
    return null;
  } catch {
    return null;
  }
}

export function normalizeFeedPoll(raw: Record<string, unknown> | null | undefined): FeedPoll | null {
  if (!raw || typeof raw !== 'object') return null;
  const id = asStr(raw.id);
  if (!id) return null;
  const options = Array.isArray(raw.options) ? raw.options.map((o) => String(o)) : [];
  const rawViewerVote = (raw.viewerVote && typeof raw.viewerVote === 'object' ? raw.viewerVote : null) as Record<string, unknown> | null;
  const rawOptionCounts = raw.optionCounts ?? raw.option_counts;
  const rawScaleBuckets = raw.scaleBuckets ?? raw.scale_buckets;
  const scaleBuckets = Array.isArray(rawScaleBuckets)
    ? rawScaleBuckets
        .filter((b): b is Record<string, unknown> => Boolean(b) && typeof b === 'object')
        .map((b) => ({ value: asNum(b.value), count: asNum(b.count) }))
    : undefined;
  const rawScaleAverage = raw.scaleAverage ?? raw.scale_average;
  const scaleAverage =
    rawScaleAverage !== undefined && rawScaleAverage !== null && Number.isFinite(Number(rawScaleAverage))
      ? Number(rawScaleAverage)
      : null;
  const rawTextAnswers = raw.textAnswers ?? raw.text_answers;
  const rawTextResponses = raw.textResponses ?? raw.text_responses;
  const textAnswers = Array.isArray(rawTextAnswers)
    ? rawTextAnswers.map((t) => String(t))
    : Array.isArray(rawTextResponses)
      ? rawTextResponses.map((t) => String(t))
      : undefined;
  const textResponses = Array.isArray(rawTextResponses)
    ? rawTextResponses.map((t) => String(t))
    : textAnswers;
  return {
    id,
    postId: asOptStr(raw.postId ?? raw.post_id),
    question: asStr(raw.question, 'Poll'),
    pollType: (raw.pollType ?? raw.poll_type ?? 'single') as FeedPoll['pollType'],
    options,
    scaleMin: raw.scaleMin !== undefined && raw.scaleMin !== null ? asNum(raw.scaleMin) : raw.scale_min !== undefined && raw.scale_min !== null ? asNum(raw.scale_min) : null,
    scaleMax: raw.scaleMax !== undefined && raw.scaleMax !== null ? asNum(raw.scaleMax) : raw.scale_max !== undefined && raw.scale_max !== null ? asNum(raw.scale_max) : null,
    maxChoices: raw.maxChoices !== undefined && raw.maxChoices !== null ? asNum(raw.maxChoices) : raw.max_choices !== undefined && raw.max_choices !== null ? asNum(raw.max_choices) : null,
    allowSkip: raw.allowSkip !== undefined ? Boolean(raw.allowSkip) : raw.allow_skip !== undefined ? Boolean(raw.allow_skip) : true,
    closesAt: asOptStr(raw.closesAt ?? raw.closes_at),
    closedAt: asOptStr(raw.closedAt ?? raw.closed_at),
    isClosed: typeof raw.isClosed === 'boolean' ? raw.isClosed : undefined,
    counts: (raw.counts ?? rawOptionCounts ?? undefined) as FeedPoll['counts'],
    optionCounts: Array.isArray(rawOptionCounts) ? rawOptionCounts.map((c) => asNum(c)) : undefined,
    scaleCounts: raw.scaleCounts && typeof raw.scaleCounts === 'object' ? (raw.scaleCounts as Record<string, number>) : undefined,
    scaleBuckets,
    scaleAverage,
    textAnswers,
    textResponses,
    votesCount: asNum(raw.votesCount ?? raw.totalVotes ?? raw.votes_count, 0),
    skipsCount: asNum(raw.skipsCount ?? raw.skipCount ?? raw.skips_count, 0),
    viewerVoted: Boolean(raw.viewerVoted ?? raw.viewer_voted),
    viewerSkipped: Boolean(raw.viewerSkipped ?? raw.viewer_skipped),
    viewerVote: rawViewerVote
      ? {
          optionIndex: rawViewerVote.optionIndex !== undefined && rawViewerVote.optionIndex !== null ? asNum(rawViewerVote.optionIndex) : null,
          optionIndices: Array.isArray(rawViewerVote.optionIndices) ? rawViewerVote.optionIndices.map((i) => asNum(i)) : null,
          scaleValue: rawViewerVote.scaleValue !== undefined && rawViewerVote.scaleValue !== null ? asNum(rawViewerVote.scaleValue) : null,
          textAnswer: asOptStr(rawViewerVote.textAnswer),
        }
      : null,
  };
}

export function normalizeFeedPost(raw: Record<string, unknown>): FeedPost {
  const rawAttachments = Array.isArray(raw.attachments) ? (raw.attachments as Array<Record<string, unknown>>) : [];
  const rawQuote = (raw.quote && typeof raw.quote === 'object' ? raw.quote : null) as Record<string, unknown> | null;
  const rawQuotedPost = (rawQuote?.quotedPost && typeof rawQuote.quotedPost === 'object' ? rawQuote.quotedPost : null) as Record<string, unknown> | null;
  const rawGate = (raw.threadgate && typeof raw.threadgate === 'object' ? raw.threadgate : null) as Record<string, unknown> | null;
  const rawPoll = (raw.poll && typeof raw.poll === 'object' ? raw.poll : null) as Record<string, unknown> | null;
  const rawFilter = (raw.filterMatch && typeof raw.filterMatch === 'object' ? raw.filterMatch : null) as Record<string, unknown> | null;

  const consentStatus = (rawQuote?.consentStatus ?? rawQuote?.consent_status ?? 'APPROVED') as FeedQuote['consentStatus'];

  return {
    id: asStr(raw.id),
    authorId: asStr(raw.authorId ?? raw.author_id),
    authorHandle: asOptStr(raw.authorHandle ?? raw.author_handle),
    authorStageName: asOptStr(raw.authorStageName ?? raw.author_stage_name),
    authorIsBot: Boolean(raw.authorIsBot ?? raw.author_is_bot),
    postKind: asStr(raw.postKind ?? raw.post_kind, 'UPDATE'),
    title: asStr(raw.title),
    body: asStr(raw.body),
    visibility: asStr(raw.visibility, 'PUBLIC'),
    contentWarning: asStr(raw.contentWarning ?? raw.content_warning),
    language: asStr(raw.language, 'en'),
    replyToPostId: asOptStr(raw.replyToPostId ?? raw.reply_to_post_id),
    rootPostId: asOptStr(raw.rootPostId ?? raw.root_post_id),
    threadPosition: asNum(raw.threadPosition ?? raw.thread_position, 0),
    tags: Array.isArray(raw.tags) ? raw.tags.map((t) => String(t)) : [],
    hashtags: Array.isArray(raw.hashtags) ? raw.hashtags.map((t) => String(t)) : [],
    mentionAccountIds: Array.isArray(raw.mentionAccountIds ?? raw.mention_account_ids)
      ? ((raw.mentionAccountIds ?? raw.mention_account_ids) as string[])
      : [],
    sourceAttribution: asOptStr(raw.sourceAttribution ?? raw.source_attribution),
    moderationState: asStr(raw.moderationState ?? raw.moderation_state, 'VISIBLE'),
    likeCount: asNum(raw.likeCount ?? raw.like_count, 0),
    repostCount: asNum(raw.repostCount ?? raw.repost_count, 0),
    quoteCount: asNum(raw.quoteCount ?? raw.quote_count, 0),
    replyCount: asNum(raw.replyCount ?? raw.reply_count, 0),
    revision: asNum(raw.revision, 1),
    editedAt: asOptStr(raw.editedAt ?? raw.edited_at),
    deletedAt: asOptStr(raw.deletedAt ?? raw.deleted_at),
    createdAt: asStr(raw.createdAt ?? raw.created_at),
    updatedAt: asStr(raw.updatedAt ?? raw.updated_at),
    viewerLiked: Boolean(raw.viewerLiked ?? raw.viewer_liked),
    viewerReposted: Boolean(raw.viewerReposted ?? raw.viewer_reposted),
    viewerBookmarked: Boolean(raw.viewerBookmarked ?? raw.viewer_bookmarked),
    attachments: rawAttachments.map((att) => {
      const mm =
        att.mediaMetadata && typeof att.mediaMetadata === 'object'
          ? (att.mediaMetadata as Record<string, unknown>)
          : null;
      const rawFocalX = att.focalX ?? att.focal_x ?? mm?.focalX ?? mm?.focal_x;
      const rawFocalY = att.focalY ?? att.focal_y ?? mm?.focalY ?? mm?.focal_y;
      const rawAspect = att.aspectRatio ?? att.aspect_ratio ?? mm?.aspectRatio ?? mm?.aspect_ratio;
      const rawW = att.width ?? mm?.width;
      const rawH = att.height ?? mm?.height;
      return {
        id: asStr(att.id),
        attachmentKind: (att.attachmentKind ?? att.attachment_kind ?? 'IMAGE') as 'IMAGE' | 'LINK_CARD',
        portfolioItemId: asOptStr(att.portfolioItemId ?? att.portfolio_item_id),
        mediaId: asOptStr(att.mediaId ?? att.media_id),
        url: asOptStr(att.url),
        altText: asStr(att.altText ?? att.alt_text),
        sortOrder: asNum(att.sortOrder ?? att.sort_order, 0),
        width: rawW !== undefined && rawW !== null ? asNum(rawW) : null,
        height: rawH !== undefined && rawH !== null ? asNum(rawH) : null,
        isGalleryPromoted: Boolean(att.isGalleryPromoted ?? att.is_gallery_promoted),
        scanStatus: asOptStr(att.scanStatus ?? att.scan_status ?? mm?.scanStatus ?? mm?.scan_status),
        previewDataUrl: asOptStr(att.previewDataUrl ?? att.preview_data_url),
        blurhash: asOptStr(att.blurhash ?? mm?.blurhash),
        dominantColor: asOptStr(att.dominantColor ?? att.dominant_color ?? mm?.dominantColor ?? mm?.dominant_color),
        focalX: rawFocalX !== undefined && rawFocalX !== null ? asNum(rawFocalX, 0) : 0,
        focalY: rawFocalY !== undefined && rawFocalY !== null ? asNum(rawFocalY, 0) : 0,
        aspectRatio: rawAspect !== undefined && rawAspect !== null ? asNum(rawAspect) : null,
        mediaKind: asOptStr(att.mediaKind ?? att.media_kind ?? mm?.mediaKind ?? mm?.media_kind),
        mimeType: asOptStr(att.mimeType ?? att.mime_type ?? mm?.mimeType ?? mm?.mime_type),
        processingStatus: asOptStr(att.processingStatus ?? att.processing_status ?? mm?.processingStatus ?? mm?.processing_status),
        extractionStatus: asOptStr(att.extractionStatus ?? att.extraction_status ?? mm?.extractionStatus ?? mm?.extraction_status),
        extractedTextPreview: asOptStr(att.extractedTextPreview ?? att.extracted_text_preview ?? mm?.extractedTextPreview ?? mm?.extracted_text_preview),
      };
    }),
    quote: rawQuote
      ? {
          id: asStr(rawQuote.id),
          quotedPostId: asStr(rawQuote.quotedPostId ?? rawQuote.quoted_post_id),
          quotedAuthorId: asOptStr(
            rawQuote.quotedAuthorId ??
              rawQuote.quoted_author_id ??
              rawQuotedPost?.authorId ??
              rawQuotedPost?.author_id,
          ),
          consentStatus,
          detachedAt: asOptStr(rawQuote.detachedAt ?? rawQuote.detached_at),
          quotedPost:
            consentStatus === 'APPROVED' && rawQuotedPost
              ? {
                  id: asStr(rawQuotedPost.id),
                  authorId: asOptStr(rawQuotedPost.authorId ?? rawQuotedPost.author_id),
                  authorHandle: asOptStr(rawQuotedPost.authorHandle ?? rawQuotedPost.author_handle),
                  authorStageName: asOptStr(rawQuotedPost.authorStageName ?? rawQuotedPost.author_stage_name),
                  authorIsBot: Boolean(rawQuotedPost.authorIsBot ?? rawQuotedPost.author_is_bot),
                  body: asStr(rawQuotedPost.body),
                  contentWarning: asStr(rawQuotedPost.contentWarning ?? rawQuotedPost.content_warning),
                  createdAt: asStr(rawQuotedPost.createdAt ?? rawQuotedPost.created_at),
                }
              : null,
        }
      : null,
    threadgate: rawGate
      ? {
          replyScope: (rawGate.replyScope ?? rawGate.reply_scope ?? 'EVERYONE') as FeedThreadgate['replyScope'],
          allowQuotes: rawGate.allowQuotes !== undefined ? Boolean(rawGate.allowQuotes) : rawGate.allow_quotes !== undefined ? Boolean(rawGate.allow_quotes) : true,
          quoteApprovalMode: (rawGate.quoteApprovalMode ?? rawGate.quote_approval_mode ?? 'AUTO') as FeedThreadgate['quoteApprovalMode'],
          hiddenReplyIds: Array.isArray(rawGate.hiddenReplyIds ?? rawGate.hidden_reply_ids)
            ? ((rawGate.hiddenReplyIds ?? rawGate.hidden_reply_ids) as string[])
            : [],
        }
      : null,
    poll: normalizeFeedPoll(rawPoll),
    filterMatch: rawFilter
      ? {
          action: (rawFilter.action === 'blur' ? 'blur' : rawFilter.action === 'hide' ? 'hide' : 'warn') as 'warn' | 'blur' | 'hide',
          matched: Array.isArray(rawFilter.matched) ? rawFilter.matched.map((m) => String(m)) : [],
        }
      : null,
  };
}

export function getOptionVoteCount(poll: FeedPoll, index: number): number {
  if (Array.isArray(poll.optionCounts)) {
    return asNum(poll.optionCounts[index], 0);
  }
  if (Array.isArray(poll.counts)) {
    return asNum(poll.counts[index], 0);
  }
  if (poll.counts && typeof poll.counts === 'object') {
    return asNum((poll.counts as Record<string, number>)[String(index)], 0);
  }
  return 0;
}

export function getScaleVoteCount(poll: FeedPoll, val: number): number {
  if (Array.isArray(poll.scaleBuckets)) {
    const bucket = poll.scaleBuckets.find((b) => b.value === val);
    if (bucket) return asNum(bucket.count, 0);
  }
  if (poll.scaleCounts && typeof poll.scaleCounts === 'object') {
    return asNum(poll.scaleCounts[String(val)], 0);
  }
  if (poll.counts && typeof poll.counts === 'object' && !Array.isArray(poll.counts)) {
    return asNum((poll.counts as Record<string, number>)[String(val)], 0);
  }
  if (Array.isArray(poll.optionCounts) && poll.scaleMin !== null && poll.scaleMin !== undefined) {
    const idx = val - poll.scaleMin;
    if (idx >= 0 && idx < poll.optionCounts.length) {
      return asNum(poll.optionCounts[idx], 0);
    }
  }
  return 0;
}

export function formatThreadgateBadge(gate: FeedThreadgate | null): string | null {
  if (!gate) return null;
  if (gate.replyScope === 'NONE') return 'Replies off';
  if (gate.replyScope === 'FOLLOWERS') return 'Followers can reply';
  if (gate.replyScope === 'MENTIONED') return 'Mentioned can reply';
  return null;
}
