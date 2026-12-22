/**
 * Pure domain helpers for Phase L4: Community, Q&A, Consent DMs & Polls.
 */
const SPAM_RE = /(free money|buy followers|telegram\.me\/|whatsapp\.com\/|click here now)/i;

export function validateCommunityPost({ postKind = 'UPDATE', body, sourceAttribution }) {
  const kind = String(postKind).toUpperCase();
  if (!['UPDATE', 'QUESTION', 'REVIEW', 'NEWS_SUBMISSION'].includes(kind)) throw new Error('INVALID_POST_KIND');
  const text = String(body ?? '').trim();
  if (text.length < 3 || text.length > 4000) throw new Error('INVALID_POST_BODY');
  if (SPAM_RE.test(text)) throw new Error('SPAM_FILTER_HELD');
  const src = sourceAttribution ? String(sourceAttribution).trim() : null;
  if (kind === 'NEWS_SUBMISSION' && !src) throw new Error('SOURCE_ATTRIBUTION_REQUIRED');
  return { postKind: kind, body: text, sourceAttribution: src };
}

export function validatePoll({ question, options }) {
  const q = String(question ?? '').trim();
  if (q.length < 5 || q.length > 240) throw new Error('INVALID_POLL_QUESTION');
  const opts = Array.isArray(options) ? options.map(o => String(o).trim()).filter(Boolean) : [];
  if (opts.length < 2 || opts.length > 6) throw new Error('INVALID_POLL_OPTIONS');
  return { question: q, options: opts };
}
