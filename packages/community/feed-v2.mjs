import { validateRelMeUrl } from '../identity/abac.mjs';
import { inspectSafeLink } from '../platform/safelink.mjs';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SPAM_RE = /(free money|buy followers|telegram\.me\/|whatsapp\.com\/|click here now)/i;
const LANGUAGE_RE = /^[a-z]{2,3}(-[A-Za-z0-9]{2,8})?$/;
const HASHTAG_RE = /(?:^|[\s(\["'])#([a-zA-Z0-9_]{2,48})(?=$|[\s.,!?;:)'"\]])/g;
const MENTION_RE = /(?:^|[\s(\["'])@([a-zA-Z0-9][a-zA-Z0-9._-]{1,28}[a-zA-Z0-9_-])/g;

export const VALID_POST_KINDS = new Set(['UPDATE', 'QUESTION', 'REVIEW', 'NEWS_SUBMISSION', 'THREAD']);
export const VALID_VISIBILITIES = new Set(['PUBLIC', 'UNLISTED', 'FOLLOWERS', 'PRIVATE', 'DIRECT', 'DRAFT']);
export const VALID_REPLY_SCOPES = new Set(['EVERYONE', 'FOLLOWERS', 'MENTIONED', 'NONE']);
export const VALID_QUOTE_MODES = new Set(['AUTO', 'MANUAL', 'NONE']);
export const VALID_POLL_TYPES = new Set(['single', 'multi', 'scale', 'text']);
export const MAX_ATTACHMENTS_PER_POST = 12;

export class FeedValidationError extends Error {
  constructor(status, code, extra = undefined) {
    super(code);
    this.name = 'FeedValidationError';
    this.status = status;
    this.code = code;
    this.extra = extra;
  }
}

/**
 * Strictly parses a safe integer, rejecting null, booleans, empty strings,
 * non-finite numbers, decimals, arrays, and plain objects.
 */
export function parseStrictInt(val, errorCode = 'INVALID_INTEGER') {
  if (typeof val === 'number') {
    if (!Number.isSafeInteger(val)) {
      throw new FeedValidationError(400, errorCode);
    }
    return val;
  }
  if (typeof val === 'string') {
    const trimmed = val.trim();
    if (!/^-?\d+$/.test(trimmed)) {
      throw new FeedValidationError(400, errorCode);
    }
    const parsed = Number(trimmed);
    if (!Number.isSafeInteger(parsed)) {
      throw new FeedValidationError(400, errorCode);
    }
    return parsed;
  }
  throw new FeedValidationError(400, errorCode);
}

/**
 * Extracts normalized lowercase hashtags (up to 16) and @mention handles (up to 20).
 */
export function extractHashtagsAndMentions(body) {
  const text = String(body ?? '');
  const hashtags = [];
  const seenTags = new Set();
  for (const match of text.matchAll(HASHTAG_RE)) {
    const tag = match[1].toLowerCase();
    if (!seenTags.has(tag)) {
      seenTags.add(tag);
      hashtags.push(tag);
      if (hashtags.length >= 16) break;
    }
  }

  const mentionHandles = [];
  const seenHandles = new Set();
  for (const match of text.matchAll(MENTION_RE)) {
    const handle = match[1].replace(/\.+$/, '').toLowerCase();
    if (handle.length >= 3 && handle.length <= 30 && !seenHandles.has(handle)) {
      seenHandles.add(handle);
      mentionHandles.push(handle);
      if (mentionHandles.length >= 20) break;
    }
  }

  return { hashtags, mentionHandles };
}

/**
 * Validates and normalizes feed post creation/edit inputs.
 */
export function validateFeedPostInput(input = {}) {
  const rawKind = input.postKind === undefined || input.postKind === null ? 'UPDATE' : String(input.postKind).trim().toUpperCase();
  if (!VALID_POST_KINDS.has(rawKind)) {
    throw new FeedValidationError(400, 'INVALID_POST_KIND');
  }

  const body = String(input.body ?? '').trim();
  if (body.length < 3 || body.length > 4000) {
    throw new FeedValidationError(400, 'INVALID_POST_BODY');
  }
  if (SPAM_RE.test(body)) {
    throw new FeedValidationError(400, 'SPAM_FILTER_HELD');
  }

  const rawVis = input.visibility === undefined || input.visibility === null ? 'PUBLIC' : String(input.visibility).trim().toUpperCase();
  if (!VALID_VISIBILITIES.has(rawVis)) {
    throw new FeedValidationError(400, 'INVALID_VISIBILITY');
  }

  const title = input.title === undefined || input.title === null ? '' : String(input.title).trim();
  if (title.length > 200) {
    throw new FeedValidationError(400, 'INVALID_POST_TITLE');
  }

  const contentWarning = input.contentWarning === undefined || input.contentWarning === null
    ? ''
    : String(input.contentWarning).trim();
  if (contentWarning.length > 240) {
    throw new FeedValidationError(400, 'INVALID_CONTENT_WARNING');
  }

  const language = input.language === undefined || input.language === null || String(input.language).trim() === ''
    ? 'en'
    : String(input.language).trim();
  if (!LANGUAGE_RE.test(language)) {
    throw new FeedValidationError(400, 'INVALID_LANGUAGE');
  }

  const sourceAttribution = input.sourceAttribution ? String(input.sourceAttribution).trim() : null;
  if (rawKind === 'NEWS_SUBMISSION' && !sourceAttribution) {
    throw new FeedValidationError(400, 'SOURCE_ATTRIBUTION_REQUIRED');
  }
  if (sourceAttribution) {
    const compactSource = sourceAttribution.replace(/[\u0000-\u001f\s]+/g, '');
    if (/^(javascript|data|vbscript|file):/i.test(compactSource)) {
      throw new FeedValidationError(400, 'UNSAFE_SOURCE_ATTRIBUTION');
    }
    if (rawKind === 'NEWS_SUBMISSION' || sourceAttribution.includes(':') || /^\/\//.test(sourceAttribution)) {
      if (/[\u0000-\u001f\s]/.test(sourceAttribution)) {
        throw new FeedValidationError(400, 'UNSAFE_SOURCE_ATTRIBUTION');
      }
      try {
        validateAttachmentUrl(sourceAttribution);
      } catch (err) {
        throw new FeedValidationError(400, 'UNSAFE_SOURCE_ATTRIBUTION', err.extra);
      }
    }
  }

  let tags = [];
  if (input.tags !== undefined && input.tags !== null) {
    if (!Array.isArray(input.tags)) {
      throw new FeedValidationError(400, 'INVALID_TAGS');
    }
    const seen = new Set();
    for (const rawTag of input.tags) {
      const clean = String(rawTag ?? '').trim().replace(/^#/, '').toLowerCase();
      if (!clean) continue;
      if (clean.length > 48) {
        throw new FeedValidationError(400, 'INVALID_TAGS');
      }
      if (!seen.has(clean)) {
        seen.add(clean);
        tags.push(clean);
        if (tags.length >= 8) break;
      }
    }
  }

  const { hashtags, mentionHandles } = extractHashtagsAndMentions(body);

  return {
    postKind: rawKind,
    title,
    body,
    visibility: rawVis,
    contentWarning,
    language,
    tags,
    hashtags,
    mentionHandles,
    sourceAttribution,
  };
}

/**
 * Strictly validates link-card attachment URLs against SSRF, insecure schemes,
 * embedded credentials, punycode IDN, raw/alternate IPs, and private/loopback/CGNAT hosts.
 */
export function validateAttachmentUrl(rawUrl) {
  if (typeof rawUrl !== 'string') {
    throw new FeedValidationError(400, 'UNSAFE_ATTACHMENT_URL');
  }
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.length > 1024) {
    throw new FeedValidationError(400, 'UNSAFE_ATTACHMENT_URL');
  }
  const relMe = validateRelMeUrl(trimmed);
  if (!relMe.ok) {
    throw new FeedValidationError(400, 'UNSAFE_ATTACHMENT_URL', { reason: relMe.reason });
  }
  const safe = inspectSafeLink(relMe.url);
  if (!safe.allowed || safe.risk !== 'SAFE') {
    throw new FeedValidationError(400, 'UNSAFE_ATTACHMENT_URL', { reasons: safe.reasons });
  }
  if (!/^https:\/\/[^@\s]+$/.test(safe.url)) {
    throw new FeedValidationError(400, 'UNSAFE_ATTACHMENT_URL');
  }
  return safe.url;
}

/**
 * Validates up to 12 gallery attachments (`IMAGE` via portfolioItemId/mediaId or `LINK_CARD` via safe HTTPS URL).
 */
export function validateAttachmentsInput(attachments) {
  if (attachments === undefined || attachments === null) {
    return [];
  }
  if (!Array.isArray(attachments)) {
    throw new FeedValidationError(400, 'INVALID_ATTACHMENTS');
  }
  if (attachments.length > MAX_ATTACHMENTS_PER_POST) {
    throw new FeedValidationError(400, 'MAX_ATTACHMENTS_EXCEEDED');
  }

  const isGalleryPromoted = attachments.length > 4;
  const seenOrders = new Set();
  const normalized = [];

  for (let i = 0; i < attachments.length; i += 1) {
    const item = attachments[i];
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      throw new FeedValidationError(400, 'INVALID_ATTACHMENTS');
    }

    const inferredKind = item.attachmentKind
      ? String(item.attachmentKind).trim().toUpperCase()
      : (item.url !== undefined && item.url !== null && String(item.url).trim() !== '' ? 'LINK_CARD' : 'IMAGE');
    if (inferredKind !== 'IMAGE' && inferredKind !== 'LINK_CARD') {
      throw new FeedValidationError(400, 'INVALID_ATTACHMENT_KIND');
    }

    const altText = item.altText === undefined || item.altText === null ? '' : String(item.altText).trim();
    if (altText.length > 2000) {
      throw new FeedValidationError(400, 'INVALID_ATTACHMENT_ALT_TEXT');
    }

    const sortOrder = item.sortOrder === undefined || item.sortOrder === null
      ? i
      : parseStrictInt(item.sortOrder, 'INVALID_ATTACHMENT_ORDER');
    if (sortOrder < 0 || sortOrder > 11 || seenOrders.has(sortOrder)) {
      throw new FeedValidationError(400, 'INVALID_ATTACHMENT_ORDER');
    }
    seenOrders.add(sortOrder);

    let width = null;
    if (item.width !== undefined && item.width !== null) {
      const w = parseStrictInt(item.width, 'INVALID_ATTACHMENT_DIMENSIONS');
      if (w <= 0) {
        throw new FeedValidationError(400, 'INVALID_ATTACHMENT_DIMENSIONS');
      }
      width = w;
    }

    let height = null;
    if (item.height !== undefined && item.height !== null) {
      const h = parseStrictInt(item.height, 'INVALID_ATTACHMENT_DIMENSIONS');
      if (h <= 0) {
        throw new FeedValidationError(400, 'INVALID_ATTACHMENT_DIMENSIONS');
      }
      height = h;
    }

    if (inferredKind === 'IMAGE') {
      if (item.url !== undefined && item.url !== null && String(item.url).trim() !== '') {
        throw new FeedValidationError(400, 'INVALID_IMAGE_ATTACHMENT');
      }
      const portfolioItemId = item.portfolioItemId ? String(item.portfolioItemId).trim() : null;
      const mediaId = item.mediaId ? String(item.mediaId).trim() : null;
      if (!portfolioItemId && !mediaId) {
        throw new FeedValidationError(400, 'INVALID_IMAGE_ATTACHMENT');
      }
      if (portfolioItemId && !UUID_RE.test(portfolioItemId)) {
        throw new FeedValidationError(400, 'INVALID_PORTFOLIO_ITEM_ID');
      }
      if (mediaId && !UUID_RE.test(mediaId)) {
        throw new FeedValidationError(400, 'INVALID_MEDIA_ID');
      }
      normalized.push({
        attachmentKind: 'IMAGE',
        portfolioItemId,
        mediaId,
        url: null,
        altText,
        sortOrder,
        width,
        height,
        isGalleryPromoted,
      });
    } else {
      if (item.portfolioItemId || item.mediaId) {
        throw new FeedValidationError(400, 'INVALID_LINK_CARD_ATTACHMENT');
      }
      const safeUrl = validateAttachmentUrl(item.url);
      normalized.push({
        attachmentKind: 'LINK_CARD',
        portfolioItemId: null,
        mediaId: null,
        url: safeUrl,
        altText,
        sortOrder,
        width,
        height,
        isGalleryPromoted,
      });
    }
  }

  normalized.sort((a, b) => a.sortOrder - b.sortOrder);
  for (let i = 0; i < normalized.length; i += 1) {
    normalized[i].sortOrder = i;
  }

  return normalized;
}

/**
 * Validates multi-format creative polls (clean-room Forem/Bluesky pattern) and enforces ADR-012.
 */
export function validatePollV2(poll) {
  if (!poll || typeof poll !== 'object' || Array.isArray(poll)) {
    throw new FeedValidationError(400, 'INVALID_POLL');
  }
  if (poll.isFinancialOffering === true) {
    throw new FeedValidationError(403, 'ADR_012_DISABLED');
  }

  const question = String(poll.question ?? '').trim();
  if (question.length < 5 || question.length > 240) {
    throw new FeedValidationError(400, 'INVALID_POLL_QUESTION');
  }

  const pollType = poll.pollType === undefined || poll.pollType === null
    ? 'single'
    : String(poll.pollType).trim().toLowerCase();
  if (!VALID_POLL_TYPES.has(pollType)) {
    throw new FeedValidationError(400, 'INVALID_POLL_TYPE');
  }

  const allowSkip = poll.allowSkip === undefined ? true : Boolean(poll.allowSkip);

  let closesAt = null;
  if (poll.closesAt !== undefined && poll.closesAt !== null && String(poll.closesAt).trim() !== '') {
    const parsedMs = Date.parse(String(poll.closesAt));
    if (!Number.isFinite(parsedMs) || parsedMs <= Date.now()) {
      throw new FeedValidationError(400, 'INVALID_POLL_CLOSES_AT');
    }
    closesAt = new Date(parsedMs).toISOString();
  }

  if (pollType === 'single' || pollType === 'multi') {
    if (!Array.isArray(poll.options)) {
      throw new FeedValidationError(400, 'INVALID_POLL_OPTIONS');
    }
    const options = poll.options.map(o => String(o ?? '').trim()).filter(Boolean);
    if (options.length < 2 || options.length > 15 || options.some(o => o.length > 120)) {
      throw new FeedValidationError(400, 'INVALID_POLL_OPTIONS');
    }
    let maxChoices = null;
    if (pollType === 'multi' && poll.maxChoices !== undefined && poll.maxChoices !== null) {
      const mc = parseStrictInt(poll.maxChoices, 'INVALID_POLL_MAX_CHOICES');
      if (mc < 1 || mc > options.length) {
        throw new FeedValidationError(400, 'INVALID_POLL_MAX_CHOICES');
      }
      maxChoices = mc;
    }
    return {
      question,
      pollType,
      options,
      scaleMin: null,
      scaleMax: null,
      maxChoices,
      allowSkip,
      closesAt,
    };
  }

  if (pollType === 'scale') {
    if (Array.isArray(poll.options) && poll.options.length > 0) {
      throw new FeedValidationError(400, 'INVALID_POLL_OPTIONS');
    }
    const scaleMin = parseStrictInt(poll.scaleMin, 'INVALID_POLL_SCALE_BOUNDS');
    const scaleMax = parseStrictInt(poll.scaleMax, 'INVALID_POLL_SCALE_BOUNDS');
    if (
      scaleMax <= scaleMin ||
      (scaleMax - scaleMin) > 20
    ) {
      throw new FeedValidationError(400, 'INVALID_POLL_SCALE_BOUNDS');
    }
    return {
      question,
      pollType,
      options: [],
      scaleMin,
      scaleMax,
      maxChoices: null,
      allowSkip,
      closesAt,
    };
  }

  // pollType === 'text'
  if (Array.isArray(poll.options) && poll.options.length > 0) {
    throw new FeedValidationError(400, 'INVALID_POLL_OPTIONS');
  }
  return {
    question,
    pollType: 'text',
    options: [],
    scaleMin: null,
    scaleMax: null,
    maxChoices: null,
    allowSkip,
    closesAt,
  };
}

/**
 * Validates multi-question survey template payloads while strictly enforcing ADR-012.
 */
export function validateSurveyInput(survey) {
  if (!survey || typeof survey !== 'object' || Array.isArray(survey)) {
    throw new FeedValidationError(400, 'INVALID_SURVEY');
  }
  if (survey.isFinancialOffering === true) {
    throw new FeedValidationError(403, 'ADR_012_DISABLED');
  }

  const title = String(survey.title ?? '').trim();
  if (title.length < 3 || title.length > 160) {
    throw new FeedValidationError(400, 'INVALID_SURVEY');
  }

  if (!Array.isArray(survey.questions) || survey.questions.length < 1 || survey.questions.length > 25) {
    throw new FeedValidationError(400, 'INVALID_SURVEY');
  }

  const questions = survey.questions.map((rawQ, idx) => {
    if (!rawQ || typeof rawQ !== 'object' || Array.isArray(rawQ)) {
      throw new FeedValidationError(400, 'INVALID_SURVEY');
    }
    const prompt = String(rawQ.prompt ?? rawQ.question ?? '').trim();
    if (prompt.length < 3 || prompt.length > 300) {
      throw new FeedValidationError(400, 'INVALID_SURVEY');
    }
    const type = String(rawQ.type ?? rawQ.pollType ?? 'single').trim().toLowerCase();
    if (!VALID_POLL_TYPES.has(type)) {
      throw new FeedValidationError(400, 'INVALID_SURVEY');
    }
    const validated = validatePollV2({
      question: prompt.length < 5 ? `${prompt} (Q${idx + 1})` : prompt,
      pollType: type,
      options: rawQ.options,
      scaleMin: rawQ.scaleMin,
      scaleMax: rawQ.scaleMax,
      maxChoices: rawQ.maxChoices,
      allowSkip: rawQ.allowSkip,
      isFinancialOffering: rawQ.isFinancialOffering,
    });
    return {
      id: typeof rawQ.id === 'string' && rawQ.id.trim() ? rawQ.id.trim().slice(0, 64) : `q_${idx + 1}`,
      prompt,
      type: validated.pollType,
      options: validated.options,
      scaleMin: validated.scaleMin,
      scaleMax: validated.scaleMax,
      maxChoices: validated.maxChoices,
      required: rawQ.required !== false,
    };
  });

  let closesAt = null;
  if (survey.closesAt !== undefined && survey.closesAt !== null && String(survey.closesAt).trim() !== '') {
    const parsedMs = Date.parse(String(survey.closesAt));
    if (!Number.isFinite(parsedMs) || parsedMs <= Date.now()) {
      throw new FeedValidationError(400, 'INVALID_SURVEY');
    }
    closesAt = new Date(parsedMs).toISOString();
  }

  return { title, questions, closesAt };
}

/**
 * Validates survey responses against a survey's questions definition.
 */
export function validateSurveyAnswers(questionsJson, answers) {
  const questions = Array.isArray(questionsJson) ? questionsJson : [];
  if (questions.length === 0) {
    throw new FeedValidationError(400, 'INVALID_SURVEY_ANSWERS');
  }

  let normalizedInput = [];
  if (Array.isArray(answers)) {
    normalizedInput = answers;
  } else if (answers && typeof answers === 'object') {
    normalizedInput = questions.map((q, idx) => answers[q.id] ?? answers[String(idx)] ?? null);
  } else {
    throw new FeedValidationError(400, 'INVALID_SURVEY_ANSWERS');
  }

  if (normalizedInput.length !== questions.length) {
    throw new FeedValidationError(400, 'INVALID_SURVEY_ANSWERS');
  }

  const clean = [];
  for (let i = 0; i < questions.length; i += 1) {
    const q = questions[i];
    const ans = normalizedInput[i];
    if (ans === null || ans === undefined || ans === '') {
      if (q.required !== false) {
        throw new FeedValidationError(400, 'INVALID_SURVEY_ANSWERS');
      }
      clean.push(null);
      continue;
    }

    if (q.type === 'single') {
      const idx = parseStrictInt(ans, 'INVALID_SURVEY_ANSWERS');
      if (idx < 0 || idx >= (q.options?.length ?? 0)) {
        throw new FeedValidationError(400, 'INVALID_SURVEY_ANSWERS');
      }
      clean.push(idx);
    } else if (q.type === 'multi') {
      if (!Array.isArray(ans) || ans.length === 0) {
        throw new FeedValidationError(400, 'INVALID_SURVEY_ANSWERS');
      }
      const indices = ans.map(v => parseStrictInt(v, 'INVALID_SURVEY_ANSWERS'));
      const unique = new Set(indices);
      const maxC = q.maxChoices ?? (q.options?.length ?? 0);
      if (
        unique.size !== indices.length ||
        indices.length > maxC ||
        indices.some(v => v < 0 || v >= (q.options?.length ?? 0))
      ) {
        throw new FeedValidationError(400, 'INVALID_SURVEY_ANSWERS');
      }
      clean.push(indices);
    } else if (q.type === 'scale') {
      const val = parseStrictInt(ans, 'INVALID_SURVEY_ANSWERS');
      if (val < q.scaleMin || val > q.scaleMax) {
        throw new FeedValidationError(400, 'INVALID_SURVEY_ANSWERS');
      }
      clean.push(val);
    } else {
      const txt = String(ans).trim();
      if (txt.length < 1 || txt.length > 500) {
        throw new FeedValidationError(400, 'INVALID_SURVEY_ANSWERS');
      }
      clean.push(txt);
    }
  }
  return clean;
}

/**
 * Evaluates threadgate reply permission for an actor against a target post's policy.
 * Authors are always allowed to reply to their own posts (enabling self-threads on NONE).
 */
export function evaluateThreadgate({ policy, actorId, ownerId, isFollower = false, isMentioned = false }) {
  if (!actorId) {
    return { allowed: false, code: 'UNAUTHORIZED' };
  }
  if (!policy) {
    return { allowed: true };
  }
  const policyOwnerId = policy.ownerId ?? policy.owner_id ?? ownerId;
  if (policyOwnerId && actorId === policyOwnerId) {
    return { allowed: true };
  }
  const scope = policy.replyScope ?? policy.reply_scope ?? 'EVERYONE';
  switch (scope) {
    case 'EVERYONE':
      return { allowed: true };
    case 'FOLLOWERS':
      return isFollower ? { allowed: true } : { allowed: false, code: 'THREADGATE_REPLY_DENIED' };
    case 'MENTIONED':
      return isMentioned ? { allowed: true } : { allowed: false, code: 'THREADGATE_REPLY_DENIED' };
    case 'NONE':
    default:
      return { allowed: false, code: 'THREADGATE_REPLY_DENIED' };
  }
}
