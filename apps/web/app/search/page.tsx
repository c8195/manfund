'use client';

import { ArrowRight, Filter, Search, ShieldCheck, UserCircle2 } from 'lucide-react';
import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Alert, Badge, EmptyState, Field, Skeleton, Tabs, TabsContent, TabsList, TabsTrigger } from '../../components/ui';
import { apiGet, formatApiError, type TypedRequestOptions } from '../../lib/api';
import { useI18n, type Locale } from '../../lib/i18n';
import {
  applySearchFailure,
  applySearchResponse,
  beginSearchRequest,
  buildSearchFingerprint,
  canUseSearchCursor,
  createInitialSearchState,
  invalidateSearchForFilters,
  readSearchFiltersFromParams,
  serializeSearchFiltersToParams,
  type SearchFilters,
} from '../../lib/search-state';

interface SearchItem {
  id: string; projectTitle: string; projectFormat: string; craftId: string; craftLabel: string;
  title: string; duties: string; language: string; region: string;
  engagementType: string; payStatus: string; currency: string | null;
  amountMin: number | null; amountMax: number | null; payBasis: string | null; expensesNote: string;
}

interface SearchProfile {
  accountId: string; handle: string; stageName: string; pronouns: string | null;
  bio: string | null; craftId: string; craftLabel: string | null;
  region: string | null; workMode: string | null; languages: string[]; clearedPortfolioCount: number;
}

const SEARCH_COPY: Record<
  Locale,
  {
    eyebrow: string;
    title: string;
    subtitle: string;
    securityBadge: string;
    searchBtn: string;
    searchingBtn: string;
    tabRoleCalls: string;
    tabCreators: string;
    noCallsTitle: string;
    noCallsBody: string;
    noCreatorsTitle: string;
    noCreatorsBody: string;
  }
> = {
  en: {
    eyebrow: 'Discovery · Multilingual Search',
    title: 'Search role calls & crew',
    subtitle: 'Search published role calls and opted-in public creator profiles across 11 film departments in English, Telugu, Hindi & Tamil.',
    securityBadge: 'Verified public listings',
    searchBtn: 'Search',
    searchingBtn: 'Searching…',
    tabRoleCalls: 'Published Role Calls',
    tabCreators: 'Creators',
    noCallsTitle: 'No published role calls match yet',
    noCallsBody: 'Only role calls on reviewer-verified projects with approved evidence appear publicly. Check the Creators tab or draft a project in Projects.',
    noCreatorsTitle: 'No opted-in public creators match',
    noCreatorsBody: 'Only verified profiles with handles appear here (legal names & contacts never exposed).',
  },
  hi: {
    eyebrow: 'खोज · बहुभाषी खोज',
    title: 'रोल कॉल व क्रू खोजें',
    subtitle: '11 फ़िल्म विभागों में प्रकाशित रोल कॉल और सार्वजनिक क्रिएटर प्रोफ़ाइल खोजें।',
    securityBadge: 'सत्यापित सार्वजनिक सूची',
    searchBtn: 'खोजें',
    searchingBtn: 'खोजा जा रहा है…',
    tabRoleCalls: 'प्रकाशित रोल कॉल्स',
    tabCreators: 'क्रिएटर्स',
    noCallsTitle: 'अभी कोई प्रकाशित रोल कॉल मेल नहीं खाती',
    noCallsBody: 'केवल समीक्षक-सत्यापित प्रोजेक्ट्स की रोल कॉल्स सार्वजनिक रूप से दिखती हैं।',
    noCreatorsTitle: 'कोई सार्वजनिक क्रिएटर मेल नहीं खाता',
    noCreatorsBody: 'केवल हैंडल वाली सत्यापित प्रोफ़ाइल यहाँ दिखती हैं।',
  },
  te: {
    eyebrow: 'అన్వేషణ · బహుభాషా శోధన',
    title: 'రోల్ కాల్స్ & క్రూ వెతకండి',
    subtitle: '11 ఫిల్మ్ విభాగాలలో ప్రచురించబడిన రోల్ కాల్స్ మరియు ప్రజా క్రియేటర్ ప్రొఫైల్‌లను శోధించండి.',
    securityBadge: 'ధృవీకరించబడిన ప్రజా జాబితాలు',
    searchBtn: 'వెతకండి',
    searchingBtn: 'వెతుకుతోంది…',
    tabRoleCalls: 'ప్రచురించబడిన రోల్ కాల్స్',
    tabCreators: 'క్రియేటర్లు',
    noCallsTitle: 'సరిపోయే రోల్ కాల్స్ ఇంకా లేవు',
    noCallsBody: 'సమీక్షకుడు ఆమోదించిన ప్రాజెక్ట్స్‌లోని రోల్ కాల్స్ మాత్రమే ఇక్కడ కనిపిస్తాయి.',
    noCreatorsTitle: 'సరిపోయే ప్రజా క్రియేటర్లు లేరు',
    noCreatorsBody: 'హ్యాండిల్ ఉన్న ధృవీకరించబడిన ప్రొఫైల్‌లు మాత్రమే ఇక్కడ కనిపిస్తాయి.',
  },
  ta: {
    eyebrow: 'கண்டுபிடிப்பு · பன்மொழித் தேடல்',
    title: 'பணி அழைப்புகள் & குழுவைத் தேடு',
    subtitle: '11 திரைப்படத் துறைகளில் வெளியிடப்பட்ட பணி அழைப்புகள் மற்றும் பொதுப் படைப்பாளர் சுயவிவரங்களைத் தேடுங்கள்.',
    securityBadge: 'சரிபார்க்கப்பட்ட பொதுப் பட்டியல்கள்',
    searchBtn: 'தேடு',
    searchingBtn: 'தேடுகிறது…',
    tabRoleCalls: 'வெளியிடப்பட்ட பணி அழைப்புகள்',
    tabCreators: 'படைப்பாளர்கள்',
    noCallsTitle: 'பொருந்தும் பணி அழைப்புகள் இல்லை',
    noCallsBody: 'மதிப்பாய்வாளர் அங்கீகரித்த திட்டங்களின் பணி அழைப்புகள் மட்டுமே பொதுவில் தோன்றும்.',
    noCreatorsTitle: 'பொருந்தும் பொதுப் படைப்பாளர்கள் இல்லை',
    noCreatorsBody: '@பெயர் கொண்ட சரிபார்க்கப்பட்ட சுயவிவரங்கள் மட்டுமே இங்கே தோன்றும்.',
  },
};

const CURRENCY_SYM: Record<string, string> = { INR: '₹', USD: '$', EUR: '€', GBP: '£' };
const BASIS_TEXT: Record<string, string> = { HOUR: 'per hour', DAY: 'per day', WEEK: 'per week', MONTH: 'per month', PROJECT: 'per project' };
function formatPay(i: SearchItem) {
  if (i.payStatus === 'UNPAID') return `UNPAID · ${i.engagementType}`;
  const sym = CURRENCY_SYM[i.currency ?? 'INR'] ?? `${i.currency} `;
  const fmt = (n: number | null) => new Intl.NumberFormat('en-IN').format(Number(n ?? 0));
  return `${sym}${fmt(i.amountMin)}–${fmt(i.amountMax)} ${BASIS_TEXT[i.payBasis ?? 'DAY'] ?? ''}`;
}

function extractInitials(label: string): string {
  const words = label.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return 'MF';
  const Segmenter = (Intl as { Segmenter?: new (locales?: string | string[], options?: { granularity: 'grapheme' }) => { segment: (input: string) => Iterable<{ segment: string }> } }).Segmenter;
  const firstGrapheme = (word: string): string => {
    if (typeof Segmenter === 'function') {
      const seg = new Segmenter(undefined, { granularity: 'grapheme' }).segment(word);
      for (const item of seg) return item.segment;
    }
    return Array.from(word)[0] ?? '';
  };
  return words.slice(0, 2).map(firstGrapheme).join('').toUpperCase() || 'MF';
}

export default function SearchPage() {
  const { locale, t } = useI18n();
  const copy = SEARCH_COPY[locale] ?? SEARCH_COPY.en;
  const [q, setQ] = useState('');
  const [language, setLanguage] = useState('');
  const [region, setRegion] = useState('');
  const [payStatus, setPayStatus] = useState('');
  const [format, setFormat] = useState('');

  const [searchState, setSearchState] = useState(() => createInitialSearchState<SearchItem, SearchProfile>());
  const [busy, setBusy] = useState(false);

  const abortControllerRef = useRef<AbortController | null>(null);
  const debounceTimerRef = useRef<number | null>(null);
  const hasMountedRef = useRef(false);
  const skipInitialSyncRef = useRef(false);
  const searchStateRef = useRef(searchState);
  searchStateRef.current = searchState;

  const currentFilters: SearchFilters = { q, language, region, payStatus, format };
  const canShowMore = canUseSearchCursor(searchState, currentFilters);

  const syncUrlAndScrollKey = useCallback((filters: SearchFilters) => {
    if (typeof window === 'undefined') return;
    const qs = serializeSearchFiltersToParams(filters);
    const nextUrl = qs ? `${window.location.pathname}?${qs}` : window.location.pathname;
    if (`${window.location.pathname}${window.location.search}` !== nextUrl) {
      window.history.replaceState(null, '', nextUrl);
    }
  }, []);

  const runSearch = useCallback(async (overrideFilters?: SearchFilters, cursor?: string | null) => {
    if (debounceTimerRef.current !== null) {
      window.clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = null;
    }
    abortControllerRef.current?.abort();
    const controller = new AbortController();
    abortControllerRef.current = controller;

    const filters = overrideFilters ?? { q, language, region, payStatus, format };
    const { state: nextPending, fingerprint, safeCursor } = beginSearchRequest(
      searchStateRef.current,
      filters,
      cursor ?? null,
    );
    searchStateRef.current = nextPending;
    setSearchState(nextPending);
    setBusy(true);
    syncUrlAndScrollKey(filters);

    const reqOptions: Omit<TypedRequestOptions, 'method' | 'body'> & { signal?: AbortSignal } = {
      signal: controller.signal,
    };
    const res = await apiGet<'opportunities/search', {
      total: number; expandedTerms: string[];
      items: SearchItem[]; profiles: SearchProfile[]; nextCursor: string | null;
    }>('opportunities/search', {
      q: filters.q.trim() || undefined,
      language: filters.language.trim() || undefined,
      region: filters.region.trim() || undefined,
      payStatus: filters.payStatus || undefined,
      format: filters.format || undefined,
      cursor: safeCursor || undefined,
    }, reqOptions);
    if (controller.signal.aborted || abortControllerRef.current !== controller) {
      return;
    }
    setBusy(false);
    if (!res.ok) {
      const errorMessage =
        res.errorKind === 'network' || (res.status === 0 && res.error !== 'REQUEST_TIMEOUT' && res.error !== 'REQUEST_ABORTED')
          ? 'You appear to be offline or the network dropped. Reconnect and try searching again.'
          : res.status === 503 || res.status === 502 || res.status === 504 || res.error === 'SERVICE_UNAVAILABLE'
            ? 'Search is temporarily unavailable right now. Wait a moment and try again.'
            : formatApiError(res.error, res.status);
      setSearchState((prev) => {
        const failed = applySearchFailure(prev, {
          fingerprint,
          cursor: safeCursor,
          error: errorMessage,
        });
        searchStateRef.current = failed;
        return failed;
      });
      return;
    }
    setSearchState((prev) => {
      const updated = applySearchResponse(prev, {
        fingerprint,
        cursor: safeCursor,
        items: res.data.items ?? [],
        profiles: res.data.profiles ?? [],
        total: res.data.total ?? 0,
        expanded: res.data.expandedTerms ?? [],
        nextCursor: res.data.nextCursor ?? null,
      });
      searchStateRef.current = updated;
      return updated;
    });
    if (!safeCursor && typeof window !== 'undefined') {
      try {
        const saved = window.sessionStorage.getItem(`mf_search_scroll:${fingerprint}`);
        if (saved) {
          const y = Number(saved);
          if (Number.isFinite(y) && y > 0) {
            requestAnimationFrame(() => window.scrollTo(0, y));
          }
        }
      } catch {
        // Ignore storage errors in private browsing
      }
    }
  }, [q, language, region, payStatus, format, syncUrlAndScrollKey]);

  const invalidatePending = useCallback((nextFilters: SearchFilters) => {
    abortControllerRef.current?.abort();
    setSearchState((prev) => {
      const invalidated = invalidateSearchForFilters(prev, nextFilters);
      searchStateRef.current = invalidated;
      return invalidated;
    });
  }, []);

  useEffect(() => {
    const initial = typeof window !== 'undefined'
      ? readSearchFiltersFromParams(window.location.search)
      : { q: '', language: '', region: '', payStatus: '', format: '' };
    if (initial.q || initial.language || initial.region || initial.payStatus || initial.format) {
      skipInitialSyncRef.current = true;
      setQ(initial.q);
      setLanguage(initial.language);
      setRegion(initial.region);
      setPayStatus(initial.payStatus);
      setFormat(initial.format);
    }
    void runSearch(initial, null);
    return () => {
      if (debounceTimerRef.current !== null) {
        window.clearTimeout(debounceTimerRef.current);
        debounceTimerRef.current = null;
      }
      abortControllerRef.current?.abort();
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const saveScroll = () => {
      try {
        const fp = buildSearchFingerprint({ q, language, region, payStatus, format });
        window.sessionStorage.setItem(`mf_search_scroll:${fp}`, String(window.scrollY));
      } catch {
        // Ignore storage errors
      }
    };
    window.addEventListener('pagehide', saveScroll);
    return () => {
      saveScroll();
      window.removeEventListener('pagehide', saveScroll);
    };
  }, [q, language, region, payStatus, format]);

  useEffect(() => {
    if (!hasMountedRef.current) {
      hasMountedRef.current = true;
      return;
    }
    if (skipInitialSyncRef.current) {
      skipInitialSyncRef.current = false;
      return;
    }
    const nextFilters = { q, language, region, payStatus, format };
    invalidatePending(nextFilters);
    if (debounceTimerRef.current !== null) {
      window.clearTimeout(debounceTimerRef.current);
    }
    debounceTimerRef.current = window.setTimeout(() => {
      debounceTimerRef.current = null;
      void runSearch(nextFilters, null);
    }, 300);
    return () => {
      if (debounceTimerRef.current !== null) {
        window.clearTimeout(debounceTimerRef.current);
        debounceTimerRef.current = null;
      }
    };
  }, [q, language, region, payStatus, format, invalidatePending, runSearch]);

  const { items, profiles, total, expanded, nextCursor, hasResolvedCurrent, error } = searchState;

  return (
    <div className="mf-stack" style={{ gap: '1.35rem' }}>
      <header className="mf-atelier-header">
        <div>
          <p className="mf-atelier-kicker">
            <span className="mf-atelier-kicker-dot" aria-hidden="true" />
            <span>03 · {copy.eyebrow}</span>
          </p>
          <h1 className="mf-atelier-title">
            {copy.title}{' '}
            <span className="mf-atelier-title-accent">Atelier</span>
          </h1>
          <p className="mf-lead" style={{ marginTop: '0.45rem' }}>{copy.subtitle}</p>
        </div>
        <div className="mf-row" style={{ flexWrap: 'wrap' }}>
          <span className="mf-atelier-meta-pill">{total} calls · {profiles.length} crew</span>
          <Badge tone="success"><ShieldCheck size={12} /> {copy.securityBadge}</Badge>
        </div>
      </header>

      {error && <Alert tone="danger">{error}</Alert>}

      <form className="mf-atelier-toolbar" onSubmit={(e) => { e.preventDefault(); void runSearch(undefined, null); }}>
        <div className="mf-row" style={{ flexWrap: 'wrap' }}>
          <div style={{ position: 'relative', flex: 1, minWidth: 220 }}>
            <Search size={16} style={{ position: 'absolute', left: 12, top: '50%', transform: 'translateY(-50%)', color: 'var(--mf-ink-muted)' }} />
            <input
              aria-label="Search role calls and creators"
              className="mf-input"
              style={{ paddingLeft: 36 }}
              placeholder="Try: DP, editor, sound, gaffer, foley, Hyderabad…"
              value={q}
              onChange={(e) => setQ(e.target.value)}
            />
          </div>
          <button type="submit" className="mf-btn mf-btn-primary" disabled={busy}>
            <Filter size={15} /> {busy ? copy.searchingBtn : copy.searchBtn}
          </button>
        </div>

        <div className="mf-grid-3">
          <Field htmlFor="sr-lang" label="Language">
            <input id="sr-lang" className="mf-input" placeholder="telugu, hindi, english, tamil" value={language} onChange={(e) => setLanguage(e.target.value)} />
          </Field>
          <Field htmlFor="sr-reg" label="Region">
            <input id="sr-reg" className="mf-input" placeholder="Hyderabad, Mumbai, Chennai" value={region} onChange={(e) => setRegion(e.target.value)} />
          </Field>
          <div className="mf-grid-2">
            <Field htmlFor="sr-pay" label="Pay status">
              <select id="sr-pay" className="mf-select" value={payStatus} onChange={(e) => setPayStatus(e.target.value)}>
                <option value="">All</option>
                <option value="PAID">Paid</option>
                <option value="UNPAID">Unpaid</option>
              </select>
            </Field>
            <Field htmlFor="sr-fmt" label="Format">
              <select id="sr-fmt" className="mf-select" value={format} onChange={(e) => setFormat(e.target.value)}>
                <option value="">All</option>
                <option value="film">Film</option>
                <option value="short">Short</option>
                <option value="music">Music</option>
                <option value="reels">Reels</option>
                <option value="series">Series</option>
              </select>
            </Field>
          </div>
        </div>

        {expanded.length > 0 && (
          <div className="mf-hint">Also matched: <span className="mf-mono">{expanded.slice(0, 8).join(', ')}</span></div>
        )}
      </form>

      <Tabs defaultValue="opportunities">
        <TabsList>
          <TabsTrigger value="opportunities">{copy.tabRoleCalls} ({total})</TabsTrigger>
          <TabsTrigger value="creators"><UserCircle2 size={15} /> {copy.tabCreators} ({profiles.length})</TabsTrigger>
        </TabsList>

        <TabsContent value="opportunities">
          <div className="mf-stack">
            {!hasResolvedCurrent && (busy || searchState.isStale) ? (
              <div className="mf-atelier-card">
                <Skeleton count={3} label={t('loading')} />
              </div>
            ) : items.length === 0 ? (
              <EmptyState title={copy.noCallsTitle} body={copy.noCallsBody} />
            ) : items.map((item) => (
              <Link
                key={item.id}
                href={`/opportunities/${encodeURIComponent(item.id)}`}
                className="mf-atelier-listing-card"
              >
                <div className="mf-row-between" style={{ flexWrap: 'wrap', gap: '0.5rem' }}>
                  <h2 className="mf-atelier-serif" style={{ margin: 0, fontSize: '1.45rem', color: 'var(--mf-ink)' }}>{item.title}</h2>
                  <div className="mf-row" style={{ flexWrap: 'wrap' }}>
                    <Badge tone={item.payStatus === 'PAID' ? 'success' : 'warning'}>{item.payStatus} · {item.engagementType}</Badge>
                    <Badge tone="neutral">{item.projectFormat}</Badge>
                  </div>
                </div>
                <div className="mf-row" style={{ flexWrap: 'wrap', gap: '0.4rem' }}>
                  <span className="mf-atelier-chip-mono">{item.projectTitle}</span>
                  <span className="mf-atelier-chip-mono">{item.craftLabel}</span>
                  <span className="mf-atelier-chip-mono">{item.region}</span>
                  <span className="mf-atelier-chip-mono">{item.language}</span>
                </div>
                {item.duties && <p className="mf-muted" style={{ margin: 0, fontSize: '0.9rem' }}>{item.duties}</p>}
                <div className="mf-row-between" style={{ paddingTop: '0.55rem', borderTop: '1px solid var(--mf-border)', flexWrap: 'wrap', gap: '0.5rem' }}>
                  <strong className="mf-atelier-mono" style={{ fontSize: '0.88rem' }}>{formatPay(item)}</strong>
                  <span className="mf-row" style={{ color: 'var(--mf-primary)', fontSize: '0.84rem', fontWeight: 600 }}>
                    View &amp; draft application <ArrowRight size={14} />
                  </span>
                </div>
              </Link>
            ))}
            {canShowMore && (
              <div style={{ textAlign: 'center' }}>
                <button type="button" className="mf-btn mf-btn-secondary" disabled={busy || !canShowMore} onClick={() => void runSearch(currentFilters, nextCursor)}>
                  Show more
                </button>
              </div>
            )}
          </div>
        </TabsContent>

        <TabsContent value="creators">
          {!hasResolvedCurrent && (busy || searchState.isStale) ? (
            <div className="mf-atelier-card">
              <Skeleton count={3} label={t('loading')} />
            </div>
          ) : profiles.length === 0 ? (
            <EmptyState title={copy.noCreatorsTitle} body={copy.noCreatorsBody} />
          ) : (
            <div className="mf-atelier-crew-grid">
              {profiles.map((p, idx) => {
                const initials = extractInitials(p.stageName || p.handle || 'MF');
                const avatarTone = idx % 3 === 1 ? 'prussian' : idx % 3 === 2 ? 'copper' : undefined;
                return (
                  <Link
                    key={p.accountId}
                    href={`/u/${encodeURIComponent(p.handle)}`}
                    className="mf-atelier-crew-card"
                  >
                    <div className="mf-stack-sm">
                      <div className="mf-row-between" style={{ alignItems: 'flex-start', gap: '0.6rem' }}>
                        <div className="mf-row" style={{ gap: '0.75rem', minWidth: 0 }}>
                          <span
                            className="mf-atelier-avatar-tile"
                            data-tone={avatarTone}
                            data-script={/[\u0900-\u0d7f]/.test(initials) ? 'indic' : undefined}
                            aria-hidden="true"
                          >
                            {initials}
                          </span>
                          <div style={{ minWidth: 0 }}>
                            <strong style={{ display: 'block', fontSize: '1rem', overflowWrap: 'anywhere' }}>{p.stageName}</strong>
                            <span className="mf-hint mf-atelier-mono">@{p.handle}</span>
                          </div>
                        </div>
                        <Badge tone="info">{p.craftLabel ?? p.craftId}</Badge>
                      </div>
                      <div className="mf-row" style={{ flexWrap: 'wrap', gap: '0.35rem' }}>
                        {p.region && <span className="mf-atelier-chip-mono">{p.region}</span>}
                        {p.workMode && <span className="mf-atelier-chip-mono">{p.workMode}</span>}
                        {p.languages.slice(0, 3).map((lang) => (
                          <span key={lang} className="mf-atelier-chip-mono">{lang}</span>
                        ))}
                      </div>
                      {p.bio && <p className="mf-muted" style={{ margin: 0, fontSize: '0.86rem', lineHeight: 1.48 }}>{p.bio}</p>}
                    </div>
                    <div className="mf-row-between" style={{ paddingTop: '0.65rem', borderTop: '1px solid var(--mf-border)', flexWrap: 'wrap', gap: '0.4rem' }}>
                      <span className="mf-hint mf-atelier-mono">{p.clearedPortfolioCount} cleared items</span>
                      <span className="mf-row" style={{ color: 'var(--mf-primary)', fontSize: '0.82rem', fontWeight: 600 }}>
                        View card <ArrowRight size={13} />
                      </span>
                    </div>
                  </Link>
                );
              })}
            </div>
          )}
        </TabsContent>
      </Tabs>
    </div>
  );
}
