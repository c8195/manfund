export const VALID_FILTER_CONTEXTS = Object.freeze([
  'home',
  'notifications',
  'public',
  'thread',
  'account',
  'feed',
  'search',
]);

export const VALID_FILTER_ACTIONS = Object.freeze(['warn', 'blur', 'hide']);

const CONTEXT_EQUIVALENCE = Object.freeze({
  feed: new Set(['feed', 'home', 'public', 'thread']),
  home: new Set(['home', 'feed']),
  thread: new Set(['thread', 'feed']),
  public: new Set(['public', 'feed', 'search']),
  search: new Set(['search', 'public']),
  notifications: new Set(['notifications']),
  account: new Set(['account']),
});

const SEVERITY = Object.freeze({
  none: 0,
  warn: 1,
  blur: 2,
  hide: 3,
});

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function escapeRegExp(input) {
  return String(input ?? '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function contextMatchesFilter(filterContexts, runtimeContext = 'feed') {
  if (!Array.isArray(filterContexts) || filterContexts.length === 0) {
    return true;
  }
  const normalizedRuntime = String(runtimeContext || 'feed').trim().toLowerCase();
  const allowed = CONTEXT_EQUIVALENCE[normalizedRuntime] ?? new Set([normalizedRuntime]);
  for (const ctx of filterContexts) {
    if (allowed.has(String(ctx || '').trim().toLowerCase())) {
      return true;
    }
  }
  return false;
}

export function compileKeywordMatcher(keyword, wholeWord = true) {
  const clean = String(keyword ?? '').trim();
  if (!clean) return null;
  const escaped = escapeRegExp(clean);
  if (!wholeWord) {
    return new RegExp(escaped, 'iu');
  }
  return new RegExp(`(?<![\\p{L}\\p{N}_])${escaped}(?![\\p{L}\\p{N}_])`, 'iu');
}

export function normalizeFilterInput(input = {}) {
  const rawTitle = typeof input.title === 'string' ? input.title.trim() : '';
  const rawPhrase = typeof input.phrase === 'string' ? input.phrase.trim() : '';
  const title = rawTitle || rawPhrase;
  if (!title || title.length > 256) {
    throw new Error('INVALID_FILTER_TITLE');
  }

  const action = String(input.action ?? 'warn').trim().toLowerCase();
  if (!VALID_FILTER_ACTIONS.includes(action)) {
    throw new Error('INVALID_FILTER_ACTION');
  }

  const rawContexts = Array.isArray(input.contexts) && input.contexts.length > 0
    ? input.contexts
    : ['home', 'notifications', 'public', 'thread', 'account'];
  const contexts = [...new Set(rawContexts.map(c => String(c ?? '').trim().toLowerCase()).filter(Boolean))];
  if (contexts.length === 0 || contexts.some(c => !VALID_FILTER_CONTEXTS.includes(c))) {
    throw new Error('INVALID_FILTER_CONTEXT');
  }

  let expiresAt = null;
  if (input.expiresInSeconds !== undefined && input.expiresInSeconds !== null && input.expiresInSeconds !== '') {
    const secs = Number(input.expiresInSeconds);
    if (!Number.isFinite(secs) || secs < 60 || secs > 365 * 24 * 3600) {
      throw new Error('INVALID_FILTER_EXPIRY');
    }
    expiresAt = new Date(Date.now() + Math.trunc(secs) * 1000).toISOString();
  } else if (input.expiresAt !== undefined && input.expiresAt !== null && input.expiresAt !== '') {
    const ms = Date.parse(String(input.expiresAt));
    if (!Number.isFinite(ms)) {
      throw new Error('INVALID_FILTER_EXPIRY');
    }
    expiresAt = new Date(ms).toISOString();
  }

  const rawKeywords = Array.isArray(input.keywords) ? input.keywords : [];
  const keywords = [];
  const seenKw = new Set();
  for (const item of rawKeywords) {
    const kwText = typeof item === 'string' ? item.trim() : String(item?.keyword ?? '').trim();
    if (!kwText) continue;
    if (kwText.length > 512) {
      throw new Error('INVALID_FILTER_KEYWORD');
    }
    const wholeWord = typeof item === 'string' ? true : item?.wholeWord !== false && item?.whole_word !== false;
    const key = `${kwText.toLowerCase()}::${wholeWord ? '1' : '0'}`;
    if (!seenKw.has(key)) {
      seenKw.add(key);
      keywords.push({ keyword: kwText, wholeWord });
    }
  }
  if (keywords.length > 100) {
    throw new Error('TOO_MANY_FILTER_KEYWORDS');
  }

  const rawStatusIds = Array.isArray(input.statusIds) ? input.statusIds : [];
  const statusIds = [];
  const seenStatus = new Set();
  for (const sid of rawStatusIds) {
    const cleanSid = String(sid ?? '').trim().toLowerCase();
    if (!cleanSid) continue;
    if (!UUID_RE.test(cleanSid)) {
      throw new Error('INVALID_FILTER_STATUS_ID');
    }
    if (!seenStatus.has(cleanSid)) {
      seenStatus.add(cleanSid);
      statusIds.push(cleanSid);
    }
  }
  if (statusIds.length > 100) {
    throw new Error('TOO_MANY_FILTER_STATUSES');
  }

  if (keywords.length === 0 && statusIds.length === 0 && rawPhrase) {
    keywords.push({ keyword: rawPhrase, wholeWord: false });
  }

  return {
    title,
    phrase: rawPhrase || title,
    action,
    contexts,
    expiresAt,
    keywords,
    statusIds,
  };
}

export function matchFilterRule(filter, text, context = 'feed', now = Date.now(), extra = {}) {
  if (!filter || typeof filter !== 'object') return null;
  if (filter.expiresAt) {
    const expMs = Date.parse(filter.expiresAt);
    if (Number.isFinite(expMs) && expMs <= now) return null;
  }
  if (!contextMatchesFilter(filter.contexts, context)) return null;

  const hay = String(text ?? '');
  const hayLower = hay.toLowerCase();
  const matchedKeywords = [];
  const matchedStatuses = [];

  if (Array.isArray(filter.keywords) && filter.keywords.length > 0) {
    for (const entry of filter.keywords) {
      const kw = typeof entry === 'string' ? entry.trim() : String(entry?.keyword ?? '').trim();
      if (!kw) continue;
      const wholeWord = typeof entry === 'string' ? true : entry?.wholeWord !== false && entry?.whole_word !== false;
      const re = compileKeywordMatcher(kw, wholeWord);
      if (re && re.test(hay)) {
        matchedKeywords.push(kw);
      }
    }
  } else if (filter.phrase) {
    const phrase = String(filter.phrase);
    if (hayLower.includes(phrase.toLowerCase())) {
      matchedKeywords.push(phrase);
    }
  }

  const candidateIds = [extra?.statusId, extra?.quotedPostId, extra?.reblogOfId]
    .map(v => (typeof v === 'string' ? v.trim().toLowerCase() : ''))
    .filter(Boolean);
  if (candidateIds.length > 0 && Array.isArray(filter.statusIds) && filter.statusIds.length > 0) {
    const statusSet = new Set(filter.statusIds.map(s => String(s).trim().toLowerCase()));
    for (const id of candidateIds) {
      if (statusSet.has(id)) {
        matchedStatuses.push(id);
      }
    }
  }

  if (matchedKeywords.length === 0 && matchedStatuses.length === 0) {
    return null;
  }

  const matched = matchedKeywords.length > 0
    ? matchedKeywords
    : [filter.title || filter.phrase || matchedStatuses[0]];

  return {
    filterId: filter.id ?? null,
    title: filter.title || filter.phrase || '',
    action: VALID_FILTER_ACTIONS.includes(filter.action) ? filter.action : 'warn',
    matched,
    matchedKeywords,
    matchedStatuses,
  };
}

export function evaluateCustomFiltersV2(text, filters = [], context = 'feed', now = Date.now(), extra = {}) {
  let decision = 'none';
  const matched = [];
  const matchedFilters = [];

  for (const f of Array.isArray(filters) ? filters : []) {
    const hit = matchFilterRule(f, text, context, now, extra);
    if (!hit) continue;
    matched.push(...hit.matched);
    matchedFilters.push(hit);
    if ((SEVERITY[hit.action] || 0) > SEVERITY[decision]) {
      decision = hit.action;
    }
  }

  return {
    action: decision,
    matched,
    matchedFilters,
  };
}
