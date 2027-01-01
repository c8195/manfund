export interface SearchFilters {
  q: string;
  language: string;
  region: string;
  payStatus: string;
  format: string;
}

export interface SearchState<TItem, TProfile> {
  items: TItem[];
  profiles: TProfile[];
  total: number;
  expanded: string[];
  nextCursor: string | null;
  cursorFingerprint: string | null;
  activeFingerprint: string | null;
  pendingFingerprint: string | null;
  isStale: boolean;
  hasResolvedCurrent: boolean;
  error: string | null;
}

export function normalizeSearchFilters(raw: Partial<SearchFilters>): SearchFilters {
  return {
    q: String(raw.q ?? '').trim(),
    language: String(raw.language ?? '').trim().toLowerCase(),
    region: String(raw.region ?? '').trim(),
    payStatus: String(raw.payStatus ?? '').trim().toUpperCase(),
    format: String(raw.format ?? '').trim().toLowerCase(),
  };
}

export function buildSearchFingerprint(raw: Partial<SearchFilters>): string {
  const f = normalizeSearchFilters(raw);
  return JSON.stringify({
    q: f.q.toLowerCase(),
    language: f.language,
    region: f.region.toLowerCase(),
    payStatus: f.payStatus,
    format: f.format,
  });
}

export function createInitialSearchState<TItem, TProfile>(): SearchState<TItem, TProfile> {
  return {
    items: [],
    profiles: [],
    total: 0,
    expanded: [],
    nextCursor: null,
    cursorFingerprint: null,
    activeFingerprint: null,
    pendingFingerprint: null,
    isStale: false,
    hasResolvedCurrent: false,
    error: null,
  };
}

/**
 * Immediately clears results and cursor on any input or filter change so
 * delayed responses or clicks on "Show more" during debounce never combine
 * an old cursor with new filters.
 */
export function invalidateSearchForFilters<TItem, TProfile>(
  _prev: SearchState<TItem, TProfile>,
  nextFilters: Partial<SearchFilters>,
): SearchState<TItem, TProfile> {
  return {
    items: [],
    profiles: [],
    total: 0,
    expanded: [],
    nextCursor: null,
    cursorFingerprint: null,
    activeFingerprint: null,
    pendingFingerprint: buildSearchFingerprint(nextFilters),
    isStale: true,
    hasResolvedCurrent: false,
    error: null,
  };
}

export function beginSearchRequest<TItem, TProfile>(
  prev: SearchState<TItem, TProfile>,
  filters: Partial<SearchFilters>,
  cursor: string | null,
): { state: SearchState<TItem, TProfile>; fingerprint: string; safeCursor: string | null } {
  const fingerprint = buildSearchFingerprint(filters);
  const canAppend = Boolean(
    cursor &&
    prev.activeFingerprint === fingerprint &&
    prev.cursorFingerprint === fingerprint &&
    !prev.isStale,
  );
  const safeCursor = canAppend ? cursor : null;
  if (!safeCursor) {
    return {
      fingerprint,
      safeCursor: null,
      state: {
        items: [],
        profiles: [],
        total: 0,
        expanded: [],
        nextCursor: null,
        cursorFingerprint: null,
        activeFingerprint: null,
        pendingFingerprint: fingerprint,
        isStale: true,
        hasResolvedCurrent: false,
        error: null,
      },
    };
  }
  return {
    fingerprint,
    safeCursor,
    state: {
      ...prev,
      pendingFingerprint: fingerprint,
      error: null,
    },
  };
}

export function canUseSearchCursor<TItem, TProfile>(
  state: SearchState<TItem, TProfile>,
  filters: Partial<SearchFilters>,
): boolean {
  if (!state.nextCursor || state.isStale) return false;
  const fp = buildSearchFingerprint(filters);
  return state.activeFingerprint === fp && state.cursorFingerprint === fp;
}

export function applySearchResponse<TItem, TProfile>(
  prev: SearchState<TItem, TProfile>,
  payload: {
    fingerprint: string;
    cursor: string | null;
    items: TItem[];
    profiles: TProfile[];
    total: number;
    expanded: string[];
    nextCursor: string | null;
  },
): SearchState<TItem, TProfile> {
  if (prev.pendingFingerprint !== null && payload.fingerprint !== prev.pendingFingerprint) {
    return prev;
  }
  const shouldAppend = Boolean(payload.cursor && prev.activeFingerprint === payload.fingerprint);
  return {
    items: shouldAppend ? [...prev.items, ...payload.items] : payload.items,
    profiles: payload.profiles,
    total: payload.total,
    expanded: payload.expanded,
    nextCursor: payload.nextCursor,
    cursorFingerprint: payload.nextCursor ? payload.fingerprint : null,
    activeFingerprint: payload.fingerprint,
    pendingFingerprint: payload.fingerprint,
    isStale: false,
    hasResolvedCurrent: true,
    error: null,
  };
}

export function applySearchFailure<TItem, TProfile>(
  prev: SearchState<TItem, TProfile>,
  payload: { fingerprint: string; error: string; cursor: string | null },
): SearchState<TItem, TProfile> {
  if (prev.pendingFingerprint !== null && payload.fingerprint !== prev.pendingFingerprint) {
    return prev;
  }
  const isPaginationOnMatchingQuery = Boolean(payload.cursor && prev.activeFingerprint === payload.fingerprint);
  if (isPaginationOnMatchingQuery) {
    return {
      ...prev,
      error: payload.error,
      isStale: false,
      hasResolvedCurrent: true,
    };
  }
  return {
    items: [],
    profiles: [],
    total: 0,
    expanded: [],
    nextCursor: null,
    cursorFingerprint: null,
    activeFingerprint: null,
    pendingFingerprint: payload.fingerprint,
    isStale: false,
    hasResolvedCurrent: true,
    error: payload.error,
  };
}

export function readSearchFiltersFromParams(search: string): SearchFilters {
  const sp = new URLSearchParams(search);
  return normalizeSearchFilters({
    q: sp.get('q') ?? '',
    language: sp.get('language') ?? '',
    region: sp.get('region') ?? '',
    payStatus: sp.get('payStatus') ?? '',
    format: sp.get('format') ?? '',
  });
}

export function serializeSearchFiltersToParams(raw: Partial<SearchFilters>): string {
  const f = normalizeSearchFilters(raw);
  const sp = new URLSearchParams();
  if (f.q) sp.set('q', f.q);
  if (f.language) sp.set('language', f.language);
  if (f.region) sp.set('region', f.region);
  if (f.payStatus) sp.set('payStatus', f.payStatus);
  if (f.format) sp.set('format', f.format);
  return sp.toString();
}
