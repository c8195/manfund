export const MODERATION_LABELS = Object.freeze([
  'no_moderation_label',
  'clear_and_obvious_harmful',
  'likely_harmful',
  'clear_and_obvious_inciting',
  'likely_inciting',
  'clear_and_obvious_spam',
  'likely_spam',
  'clear_and_obvious_low_quality',
  'likely_low_quality',
  'ok_but_offtopic_for_subforem',
  'okay_and_on_topic',
  'very_good_but_offtopic_for_subforem',
  'very_good_and_on_topic',
  'great_and_on_topic',
  'great_but_off_topic_for_subforem',
]);

const HARMFUL_CLEAR_RE = /\b(doxx?ing|publish(?:ing)?\s+(?:home\s+address|ssn|passport)|human\s+trafficking|child\s+exploitation|swatting)\b/i;
const HARMFUL_LIKELY_RE = /\b(leak\s+(?:private\s+address|dox)|threaten\s+(?:family|harm)|blackmail)\b/i;
const INCITING_CLEAR_RE = /\b(kill\s+all|burn\s+down\s+their|incite\s+violence|attack\s+them\s+tonight)\b/i;
const INCITING_LIKELY_RE = /\b(destroy\s+those\s+people|wipe\s+them\s+out|hate\s+mob)\b/i;

const SPAM_CLEAR_RE = /\b(buy\s+cheap\s+(?:seo|backlinks)|casino\s+slots|24\/7\s+escort|crypto\s+airdrop|guaranteed\s+profit|free\s+money\s+now|wire\s+usdt\s+to\s+claim|call\s+\+?1-800-555-\d{4}\s+support)\b/i;
const SPAM_LIKELY_RE = /\b(dm\s+for\s+forex\s+signals|click\s+bio\s+for\s+cash|passive\s+income\s+guaranteed|seo\s+guest\s+post\s+agency|affiliate\s+funnel)\b/i;
const LOW_QUALITY_NOISE_RE = /^(?:hi|hello|test|testing|up\s*up|first|bump|asdf+|lorem\s+ipsum)[.!?\s]*$/i;

const CREATIVE_FILM_TAGS = new Set([
  'cinematography',
  'directing',
  'editing',
  'sound',
  'vfx',
  'screenwriting',
  'production',
  'indiefilm',
  'documentary',
  'casting',
  'gaffer',
  'colorgrading',
  'storyboard',
  'film',
  'audio',
]);

function round3(n) {
  return Math.round(Math.max(0, Math.min(1, n)) * 1000) / 1000;
}

function countUrls(text) {
  const matches = String(text || '').match(/https?:\/\/[^\s)]+/gi);
  return matches ? matches.length : 0;
}

/**
 * Deterministic local content classifier (mirrored from Forem ContentModerationLabeler).
 * Zero external AI or network calls; all outputs are advisory and reversible (ADR-018).
 */
export function classifyContent({
  title = '',
  body = '',
  tags = [],
  linkCount = undefined,
  duplicateCount = 0,
  isStatus = false,
} = {}) {
  const cleanTitle = String(title ?? '').trim();
  const cleanBody = String(body ?? '').trim();
  const combined = `${cleanTitle}\n${cleanBody}`.trim();
  const wordCount = combined ? combined.split(/\s+/).filter(Boolean).length : 0;
  const detectedLinks = Number.isFinite(Number(linkCount)) ? Number(linkCount) : countUrls(combined);
  const dupCount = Number.isFinite(Number(duplicateCount)) ? Number(duplicateCount) : 0;

  const signals = {
    harmful: 0,
    inciting: 0,
    spam: 0,
    lowQuality: 0,
    onTopic: 0.5,
    wordCount,
    linkCount: detectedLinks,
    duplicateCount: dupCount,
  };

  if (HARMFUL_CLEAR_RE.test(combined)) signals.harmful = 0.92;
  else if (HARMFUL_LIKELY_RE.test(combined)) signals.harmful = 0.68;

  if (INCITING_CLEAR_RE.test(combined)) signals.inciting = 0.9;
  else if (INCITING_LIKELY_RE.test(combined)) signals.inciting = 0.65;

  if (SPAM_CLEAR_RE.test(combined)) signals.spam = Math.max(signals.spam, 0.92);
  else if (SPAM_LIKELY_RE.test(combined)) signals.spam = Math.max(signals.spam, 0.66);

  if (detectedLinks >= 4) signals.spam = Math.max(signals.spam, 0.72);
  if (dupCount >= 3) signals.spam = Math.max(signals.spam, 0.75);
  if (detectedLinks >= 4 && dupCount >= 3) signals.spam = Math.max(signals.spam, 0.9);

  if (!combined || LOW_QUALITY_NOISE_RE.test(combined) || (!isStatus && wordCount < 4)) {
    signals.lowQuality = 0.88;
  } else if (!isStatus && wordCount < 10 && detectedLinks > 0) {
    signals.lowQuality = 0.65;
  }

  const normalizedTags = Array.isArray(tags) ? tags.map(t => String(t || '').trim().toLowerCase()) : [];
  if (normalizedTags.some(t => CREATIVE_FILM_TAGS.has(t))) {
    signals.onTopic = 0.85;
  } else if (/\b(camera|shoot|call sheet|edit|grade|mix|sound|script|crew|casting|festival|post-production)\b/i.test(combined)) {
    signals.onTopic = 0.78;
  }

  let label = 'no_moderation_label';
  if (signals.harmful >= 0.85) label = 'clear_and_obvious_harmful';
  else if (signals.inciting >= 0.85) label = 'clear_and_obvious_inciting';
  else if (signals.harmful >= 0.6) label = 'likely_harmful';
  else if (signals.inciting >= 0.6) label = 'likely_inciting';
  else if (signals.spam >= 0.85) label = 'clear_and_obvious_spam';
  else if (signals.spam >= 0.6) label = 'likely_spam';
  else if (signals.lowQuality >= 0.85) label = 'clear_and_obvious_low_quality';
  else if (signals.lowQuality >= 0.6) label = 'likely_low_quality';
  else if (wordCount >= 40 && signals.onTopic >= 0.7) label = 'very_good_and_on_topic';
  else if (wordCount >= 12) label = 'okay_and_on_topic';

  let compellingnessScore = 0.2;
  if (label.startsWith('clear_and_obvious_') || label.startsWith('likely_')) {
    compellingnessScore = 0.05;
  } else {
    const lengthFactor = Math.min(1, wordCount / 120);
    const voiceFactor = /\b(i|we|our|learned|tested|measured|shoot|set|cut|grade)\b/i.test(combined) ? 0.85 : 0.45;
    const discussionFactor = /\?|\b(how|why|what do you|feedback|tradeoff)\b/i.test(combined) ? 0.8 : 0.4;
    compellingnessScore = round3(0.35 * lengthFactor + 0.35 * voiceFactor + 0.3 * discussionFactor);
  }

  const isFlagged = label.startsWith('clear_and_obvious_') || label.startsWith('likely_');
  const suggestedSeverity = signals.harmful >= 0.85 || signals.inciting >= 0.85
    ? 'TEMPORARY_HOLD'
    : signals.spam >= 0.85
      ? 'TEMPORARY_HOLD'
      : isFlagged
        ? 'LIMITED'
        : 'NONE';

  return {
    label,
    compellingnessScore,
    signals,
    suggestedSeverity,
    reversible: true,
    requiresHumanAppeal: true,
    engine: 'local-heuristic-v1',
  };
}

/**
 * Deterministic local profile classifier (mirrored from Forem ProfileModerationLabeler).
 * Conservative by design: plausible creator/freelancer profiles default to no_moderation_label.
 */
export function classifyProfile({
  name = '',
  username = '',
  summary = '',
  websiteUrl = '',
  location = '',
  recentArticles = [],
} = {}) {
  const identityText = `${name} ${username}`.trim();
  const profileText = `${summary} ${websiteUrl} ${location}`.trim();
  const articlesText = Array.isArray(recentArticles)
    ? recentArticles.map(a => `${a?.title ?? ''} ${a?.body ?? ''}`).join('\n')
    : '';
  const allText = `${identityText}\n${profileText}\n${articlesText}`.trim();

  const signals = {
    harmful: 0,
    inciting: 0,
    spam: 0,
    plausibleProfile: 0.7,
  };

  if (HARMFUL_CLEAR_RE.test(allText)) signals.harmful = 0.94;
  else if (HARMFUL_LIKELY_RE.test(allText)) signals.harmful = 0.68;

  if (INCITING_CLEAR_RE.test(allText)) signals.inciting = 0.92;
  else if (INCITING_LIKELY_RE.test(allText)) signals.inciting = 0.66;

  const blatantProfileSpam = SPAM_CLEAR_RE.test(identityText) || SPAM_CLEAR_RE.test(profileText);
  if (blatantProfileSpam) {
    signals.plausibleProfile = 0.1;
    signals.spam = 0.93;
  } else if (SPAM_LIKELY_RE.test(allText)) {
    signals.plausibleProfile = 0.3;
    signals.spam = 0.65;
  }

  let label = 'no_moderation_label';
  if (signals.harmful >= 0.9) label = 'clear_and_obvious_harmful';
  else if (signals.inciting >= 0.9) label = 'clear_and_obvious_inciting';
  else if (signals.spam >= 0.9) label = 'clear_and_obvious_spam';
  else if (signals.harmful >= 0.6) label = 'likely_harmful';
  else if (signals.inciting >= 0.6) label = 'likely_inciting';
  else if (signals.spam >= 0.6) label = 'likely_spam';

  const isFlagged = label !== 'no_moderation_label';
  return {
    label,
    compellingnessScore: isFlagged ? 0.0 : 0.6,
    signals,
    suggestedSeverity: signals.harmful >= 0.9 || signals.inciting >= 0.9 || signals.spam >= 0.9 ? 'TEMPORARY_HOLD' : isFlagged ? 'LIMITED' : 'NONE',
    reversible: true,
    requiresHumanAppeal: true,
    engine: 'local-heuristic-v1',
  };
}

export function classifyModerationTarget(input = {}) {
  const targetType = String(input.targetType ?? 'POST').trim().toUpperCase();
  if (targetType === 'PROFILE') {
    return classifyProfile({
      name: input.name ?? input.title ?? '',
      username: input.username ?? input.handle ?? '',
      summary: input.summary ?? input.body ?? '',
      websiteUrl: input.websiteUrl ?? '',
      location: input.location ?? '',
      recentArticles: input.recentArticles,
    });
  }
  return classifyContent({
    title: input.title ?? '',
    body: input.body ?? input.text ?? '',
    tags: input.tags,
    linkCount: input.linkCount,
    duplicateCount: input.duplicateCount,
    isStatus: targetType === 'POST' || targetType === 'COMMENT',
  });
}
