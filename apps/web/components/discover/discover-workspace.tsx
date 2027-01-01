'use client';

import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ExternalLink,
  Flame,
  FolderKanban,
  Link2,
  Plus,
  Radio,
  Rss,
  Search,
  ShieldAlert,
  ShieldCheck,
  SlidersHorizontal,
  Trash2,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useEffect, useMemo, useState } from 'react';
import {
  Alert,
  Badge,
  ErrorBoundary,
  Field,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  ToggleSwitch,
} from '../ui';
import { apiFetch, formatApiError } from '../../lib/api';
import { useAuth } from '../../lib/auth-context';
import { useI18n } from '../../lib/i18n';
import type { RealtimeEventEnvelope } from '../../lib/realtime-client';

import { type DiscoverTab, type SearchScopeType, type TrendEntry, type StarterPackSummary, type CollectionSummary, type FeedConfigRecord, type SearchResponse, type SafeLinkRuleRecord, type AccountLookupOption, type DraftCollectionItem, SEARCH_OPERATORS, parseCommaList, DISCOVER_COPY } from './copy-and-types';

export function DiscoverWorkspace() {
  const searchParams = useSearchParams();
  const queryClient = useQueryClient();
  const { account, stage, realtimeStatus, addRealtimeListener } = useAuth();
  const { locale, t } = useI18n();
  const c = DISCOVER_COPY[locale];
  const isReady = Boolean(account && stage === 'READY');

  const initialTabParam = searchParams.get('tab');
  const initialTab: DiscoverTab =
    initialTabParam === 'packs' ||
    initialTabParam === 'collections' ||
    initialTabParam === 'feeds' ||
    initialTabParam === 'safelink'
      ? initialTabParam
      : 'search';

  const [tab, setTab] = useState<DiscoverTab>(initialTab);
  const [notice, setNotice] = useState<{ tone: 'info' | 'success' | 'warning' | 'danger'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  // ── 1. Search & Trends state ────────────────────────────────────────────────
  const [searchDraft, setSearchDraft] = useState(searchParams.get('q') ?? '');
  const [activeSearchQuery, setActiveSearchQuery] = useState(searchParams.get('q') ?? '');
  const [searchType, setSearchType] = useState<SearchScopeType>('all');
  const [extraSearchResults, setExtraSearchResults] = useState<{
    posts: Array<Record<string, unknown>>;
    articles: Array<Record<string, unknown>>;
    starterPacks: StarterPackSummary[];
    profiles: Array<Record<string, unknown>>;
    opportunities: Array<Record<string, unknown>>;
  }>({ posts: [], articles: [], starterPacks: [], profiles: [], opportunities: [] });
  const [searchNextCursor, setSearchNextCursor] = useState<string | null>(null);

  // ── 2. Starter Packs state ──────────────────────────────────────────────────
  const [packMineOnly, setPackMineOnly] = useState(false);
  const [packFilterQ, setPackFilterQ] = useState('');
  const [packTitle, setPackTitle] = useState('');
  const [packSlug, setPackSlug] = useState('');
  const [packDesc, setPackDesc] = useState('');
  const [memberSearchQ, setMemberSearchQ] = useState('');
  const [memberOptions, setMemberOptions] = useState<AccountLookupOption[]>([]);
  const [selectedMembers, setSelectedMembers] = useState<AccountLookupOption[]>([]);
  const [selectedPackFeedIds, setSelectedPackFeedIds] = useState<string[]>([]);

  // ── 3. Collections state ────────────────────────────────────────────────────
  const [colMineOnly, setColMineOnly] = useState(false);
  const [colTitle, setColTitle] = useState('');
  const [colSlug, setColSlug] = useState('');
  const [colDesc, setColDesc] = useState('');
  const [colVisibility, setColVisibility] = useState<'public' | 'unlisted' | 'private'>('public');
  const [colItemKind, setColItemKind] = useState<'mixed' | 'post' | 'article' | 'opportunity' | 'profile'>('mixed');
  const [colItemQuery, setColItemQuery] = useState('');
  const [colItemType, setColItemType] = useState<'post' | 'article' | 'profile' | 'opportunity'>('post');
  const [colItemOptions, setColItemOptions] = useState<DraftCollectionItem[]>([]);
  const [selectedColItems, setSelectedColItems] = useState<DraftCollectionItem[]>([]);

  // ── 4. Custom Feeds state ───────────────────────────────────────────────────
  const [selectedFeedId, setSelectedFeedId] = useState<string>('');
  const [feedRunFilter, setFeedRunFilter] = useState('');
  const [feedName, setFeedName] = useState('');
  const [feedSlug, setFeedSlug] = useState('');
  const [feedDesc, setFeedDesc] = useState('');
  const [feedBucket, setFeedBucket] = useState('all');
  const [feedChrono, setFeedChrono] = useState(false);
  const [feedPublic, setFeedPublic] = useState(true);
  const [feedLookback, setFeedLookback] = useState('240');
  const [feedRecencyW, setFeedRecencyW] = useState('1');
  const [feedTagW, setFeedTagW] = useState('1');
  const [feedFollowW, setFeedFollowW] = useState('1.5');
  const [feedFtsW, setFeedFtsW] = useState('2');
  const [feedDiversityW, setFeedDiversityW] = useState('0.5');
  const [feedIncludeTags, setFeedIncludeTags] = useState('');
  const [feedExcludeTags, setFeedExcludeTags] = useState('');
  const [feedLanguages, setFeedLanguages] = useState('');

  // ── 5. SafeLink state ───────────────────────────────────────────────────────
  const [checkUrl, setCheckUrl] = useState('');
  const [checkResult, setCheckResult] = useState<{
    url: string;
    allowed: boolean;
    action: string;
    riskLevel: string;
    reasons: string[];
    reason?: string;
  } | null>(null);
  const [shortTargetUrl, setShortTargetUrl] = useState('');
  const [shortCustomSlug, setShortCustomSlug] = useState('');
  const [shortTargetType, setShortTargetType] = useState<'external' | 'starter_pack' | 'collection' | 'post' | 'article'>('external');
  const [createdShortLink, setCreatedShortLink] = useState<{ slug: string; path: string; riskLevel: string } | null>(null);
  const [selfSensitive, setSelfSensitive] = useState(false);
  const [ruleEventType, setRuleEventType] = useState<'addRule' | 'removeRule'>('addRule');
  const [rulePattern, setRulePattern] = useState<'domain' | 'subdomain' | 'url'>('domain');
  const [ruleAction, setRuleAction] = useState<'warn' | 'block' | 'allow' | 'whitelist'>('warn');
  const [ruleUrl, setRuleUrl] = useState('');
  const [ruleReason, setRuleReason] = useState('');

  useEffect(() => {
    const qpTab = searchParams.get('tab');
    if (
      qpTab === 'search' ||
      qpTab === 'packs' ||
      qpTab === 'collections' ||
      qpTab === 'feeds' ||
      qpTab === 'safelink'
    ) {
      setTab(qpTab);
    }
    const qpFeed = searchParams.get('feed');
    if (qpFeed) setSelectedFeedId(qpFeed);
  }, [searchParams]);

  useEffect(() => {
    return addRealtimeListener((env: RealtimeEventEnvelope) => {
      if (env.event.startsWith('starter_pack.')) {
        void queryClient.invalidateQueries({ queryKey: ['starter-packs'] });
        void queryClient.invalidateQueries({ queryKey: ['discover'] });
      } else if (env.event.startsWith('collection.')) {
        void queryClient.invalidateQueries({ queryKey: ['collections'] });
        void queryClient.invalidateQueries({ queryKey: ['discover'] });
      }
    });
  }, [addRealtimeListener, queryClient]);

  // ── Queries ─────────────────────────────────────────────────────────────────
  const trendsQuery = useQuery<{ trends: TrendEntry[] }>({
    queryKey: ['discover', 'trends', account?.accountId ?? 'anon'],
    queryFn: async () => {
      const res = await apiFetch<{ trends?: TrendEntry[] }>('discovery/trends?windowHours=168&limit=12');
      if (!res.ok) throw new Error(formatApiError(res.error, res.status));
      return { trends: res.data.trends ?? [] };
    },
  });

  const searchQuery = useQuery<SearchResponse>({
    queryKey: ['discover', 'search', account?.accountId ?? 'anon', activeSearchQuery, searchType],
    queryFn: async () => {
      const qs = new URLSearchParams();
      if (activeSearchQuery) qs.set('q', activeSearchQuery);
      qs.set('type', searchType);
      qs.set('limit', '15');
      const res = await apiFetch<SearchResponse>(`discovery/search?${qs.toString()}`);
      if (!res.ok) throw new Error(formatApiError(res.error, res.status));
      return res.data;
    },
  });

  useEffect(() => {
    setExtraSearchResults({ posts: [], articles: [], starterPacks: [], profiles: [], opportunities: [] });
    setSearchNextCursor(searchQuery.data?.nextCursor ?? null);
  }, [searchQuery.data?.nextCursor, activeSearchQuery, searchType]);

  const packsQuery = useQuery<{ starterPacks: StarterPackSummary[] }>({
    queryKey: ['starter-packs', account?.accountId ?? 'anon', packMineOnly, packFilterQ],
    queryFn: async () => {
      const qs = new URLSearchParams();
      if (packMineOnly && isReady) qs.set('mine', '1');
      if (packFilterQ.trim()) qs.set('q', packFilterQ.trim());
      qs.set('limit', '30');
      const res = await apiFetch<{ starterPacks?: StarterPackSummary[] }>(`discovery/starter-packs?${qs.toString()}`);
      if (!res.ok) throw new Error(formatApiError(res.error, res.status));
      return { starterPacks: res.data.starterPacks ?? [] };
    },
  });

  const collectionsQuery = useQuery<{ collections: CollectionSummary[] }>({
    queryKey: ['collections', account?.accountId ?? 'anon', colMineOnly],
    queryFn: async () => {
      const qs = new URLSearchParams();
      if (colMineOnly && isReady) qs.set('mine', '1');
      qs.set('limit', '30');
      const res = await apiFetch<{ collections?: CollectionSummary[] }>(`discovery/collections?${qs.toString()}`);
      if (!res.ok) throw new Error(formatApiError(res.error, res.status));
      return { collections: res.data.collections ?? [] };
    },
  });

  const feedConfigsQuery = useQuery<{ configs: FeedConfigRecord[] }>({
    queryKey: ['discover', 'feed-configs', account?.accountId ?? 'anon'],
    queryFn: async () => {
      const res = await apiFetch<{ configs?: FeedConfigRecord[] }>('discovery/feeds/configs');
      if (!res.ok) throw new Error(formatApiError(res.error, res.status));
      return { configs: res.data.configs ?? [] };
    },
  });

  const feedRunQuery = useQuery<{
    config: FeedConfigRecord;
    items: Array<Record<string, unknown>>;
  }>({
    queryKey: ['discover', 'feed-run', account?.accountId ?? 'anon', selectedFeedId, feedRunFilter],
    enabled: tab === 'feeds',
    queryFn: async () => {
      const qs = new URLSearchParams();
      if (selectedFeedId) {
        if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(selectedFeedId)) {
          qs.set('configId', selectedFeedId);
        } else {
          qs.set('slug', selectedFeedId);
        }
      }
      if (feedRunFilter.trim()) qs.set('q', feedRunFilter.trim());
      qs.set('limit', '20');
      const res = await apiFetch<{ config?: FeedConfigRecord; items?: Array<Record<string, unknown>> }>(
        `discovery/feeds/run?${qs.toString()}`,
      );
      if (!res.ok || !res.data.config) throw new Error(formatApiError(res.error, res.status));
      return { config: res.data.config, items: res.data.items ?? [] };
    },
  });

  const safeLinkRulesQuery = useQuery<{
    permitted: boolean;
    rules: SafeLinkRuleRecord[];
    cursor: string;
  }>({
    queryKey: ['discover', 'safelink-rules', account?.accountId ?? 'anon'],
    enabled: tab === 'safelink' && isReady,
    retry: false,
    queryFn: async () => {
      const res = await apiFetch<{ rules?: SafeLinkRuleRecord[]; cursor?: string }>('discovery/safelink/rules');
      if (res.status === 401 || res.status === 403) {
        return { permitted: false, rules: [], cursor: '0' };
      }
      if (!res.ok) throw new Error(formatApiError(res.error, res.status));
      return {
        permitted: true,
        rules: res.data.rules ?? [],
        cursor: res.data.cursor ?? '0',
      };
    },
  });

  // Member @handle lookup for Starter Pack creator (zero raw UUIDs)
  useEffect(() => {
    const clean = memberSearchQ.trim().replace(/^@/, '');
    if (!clean || !isReady) {
      setMemberOptions([]);
      return;
    }
    const timer = window.setTimeout(async () => {
      const res = await apiFetch<{ accounts?: AccountLookupOption[] }>(
        `superset/accounts/lookup?q=${encodeURIComponent(clean)}`,
      );
      if (res.ok) {
        setMemberOptions(res.data.accounts ?? []);
      }
    }, 150);
    return () => window.clearTimeout(timer);
  }, [memberSearchQ, isReady]);

  // Merged search results
  const mergedSearch = useMemo(() => {
    const base = searchQuery.data;
    return {
      posts: [...(base?.posts ?? []), ...extraSearchResults.posts],
      articles: [...(base?.articles ?? []), ...extraSearchResults.articles],
      starterPacks: [...(base?.starterPacks ?? []), ...extraSearchResults.starterPacks],
      profiles: [...(base?.profiles ?? []), ...extraSearchResults.profiles],
      opportunities: [...(base?.opportunities ?? []), ...extraSearchResults.opportunities],
    };
  }, [searchQuery.data, extraSearchResults]);

  // ── Handlers ────────────────────────────────────────────────────────────────
  async function loadMoreSearch() {
    if (!searchNextCursor || busy) return;
    setBusy(true);
    const qs = new URLSearchParams();
    if (activeSearchQuery) qs.set('q', activeSearchQuery);
    qs.set('type', searchType);
    qs.set('cursor', searchNextCursor);
    qs.set('limit', '15');
    const res = await apiFetch<SearchResponse>(`discovery/search?${qs.toString()}`);
    setBusy(false);
    if (res.ok && res.data) {
      setExtraSearchResults((prev) => ({
        posts: [...prev.posts, ...(res.data.posts ?? [])],
        articles: [...prev.articles, ...(res.data.articles ?? [])],
        starterPacks: [...prev.starterPacks, ...(res.data.starterPacks ?? [])],
        profiles: [...prev.profiles, ...(res.data.profiles ?? [])],
        opportunities: [...prev.opportunities, ...(res.data.opportunities ?? [])],
      }));
      setSearchNextCursor(res.data.nextCursor ?? null);
    }
  }

  async function handleCreatePack(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setNotice(null);
    const res = await apiFetch<{ starterPack?: StarterPackSummary }>('discovery/starter-packs/upsert', {
      method: 'POST',
      body: {
        title: packTitle.trim(),
        ...(packSlug.trim() ? { slug: packSlug.trim().toLowerCase() } : {}),
        description: packDesc.trim(),
        memberHandles: selectedMembers.map((m) => m.handle),
        feedIds: selectedPackFeedIds,
      },
    });
    setBusy(false);
    if (!res.ok) {
      setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) });
      return;
    }
    setPackTitle('');
    setPackSlug('');
    setPackDesc('');
    setSelectedMembers([]);
    setSelectedPackFeedIds([]);
    setMemberSearchQ('');
    setNotice({
      tone: 'success',
      text: `Starter pack "${res.data.starterPack?.title || 'created'}" saved.`,
    });
    await queryClient.invalidateQueries({ queryKey: ['starter-packs'] });
  }

  async function handleInlineBulkFollow(slug: string, title: string) {
    setBusy(true);
    setNotice(null);
    const res = await apiFetch<{ newlyFollowedCount?: number; skippedCount?: number }>(
      'discovery/starter-packs/bulk-follow',
      { method: 'POST', body: { slug } },
    );
    setBusy(false);
    if (!res.ok) {
      setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) });
      return;
    }
    setNotice({
      tone: 'success',
      text: `Followed ${Number(res.data.newlyFollowedCount ?? 0)} creators from "${title}".`,
    });
    await queryClient.invalidateQueries({ queryKey: ['starter-packs'] });
    await queryClient.invalidateQueries({ queryKey: ['starter-pack', slug] });
  }

  async function lookupCollectionDraftItems(e: React.FormEvent) {
    e.preventDefault();
    const q = colItemQuery.trim();
    if (colItemType === 'profile') {
      const res = await apiFetch<{ accounts?: AccountLookupOption[] }>(
        `superset/accounts/lookup?q=${encodeURIComponent(q.replace(/^@/, ''))}`,
      );
      if (res.ok) {
        setColItemOptions(
          (res.data.accounts ?? []).map((a) => ({
            type: 'profile',
            id: a.accountId,
            label: a.stageName || `@${a.handle}`,
            subtitle: `@${a.handle}`,
          })),
        );
      }
      return;
    }
    const scope =
      colItemType === 'post' ? 'posts' : colItemType === 'article' ? 'articles' : 'opportunities';
    const res = await apiFetch<SearchResponse>(
      `discovery/search?type=${scope}&q=${encodeURIComponent(q)}&limit=10`,
    );
    if (!res.ok) return;
    if (colItemType === 'post') {
      setColItemOptions(
        (res.data.posts ?? []).map((p) => ({
          type: 'post',
          id: String(p.id ?? ''),
          label: String(p.title || String(p.body || '').slice(0, 72) || 'Post'),
          subtitle: p.authorHandle ? `@${String(p.authorHandle)}` : 'Post',
        })),
      );
    } else if (colItemType === 'article') {
      setColItemOptions(
        (res.data.articles ?? []).map((a) => ({
          type: 'article',
          id: String(a.id ?? ''),
          label: String(a.title ?? 'Article'),
          subtitle: String(a.slug ?? ''),
        })),
      );
    } else {
      setColItemOptions(
        (res.data.opportunities ?? []).map((o) => ({
          type: 'opportunity',
          id: String(o.id ?? ''),
          label: String(o.title ?? 'Role call'),
          subtitle: String(o.projectTitle ?? ''),
        })),
      );
    }
  }

  async function handleCreateCollection(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setNotice(null);
    const res = await apiFetch<{ collection?: CollectionSummary }>('discovery/collections/upsert', {
      method: 'POST',
      body: {
        title: colTitle.trim(),
        ...(colSlug.trim() ? { slug: colSlug.trim().toLowerCase() } : {}),
        description: colDesc.trim(),
        visibility: colVisibility,
        itemKind: colItemKind,
        items: selectedColItems.map((it) => ({ type: it.type, id: it.id })),
      },
    });
    setBusy(false);
    if (!res.ok) {
      setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) });
      return;
    }
    setColTitle('');
    setColSlug('');
    setColDesc('');
    setSelectedColItems([]);
    setColItemOptions([]);
    setColItemQuery('');
    setNotice({
      tone: 'success',
      text: `Collection "${res.data.collection?.title || 'created'}" saved.`,
    });
    await queryClient.invalidateQueries({ queryKey: ['collections'] });
  }

  async function handleCreateFeedConfig(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setNotice(null);
    const res = await apiFetch<{ config?: FeedConfigRecord }>('discovery/feeds/configs/upsert', {
      method: 'POST',
      body: {
        name: feedName.trim(),
        ...(feedSlug.trim() ? { slug: feedSlug.trim().toLowerCase() } : {}),
        description: feedDesc.trim(),
        targetingBucket: feedBucket,
        chronologicalOnly: feedChrono,
        isPublic: feedPublic,
        lookbackHours: Number(feedLookback || 240),
        recencyWeight: Number(feedRecencyW || 1),
        tagWeight: Number(feedTagW || 1),
        followWeight: Number(feedFollowW || 1.5),
        ftsWeight: Number(feedFtsW || 2),
        diversityWeight: Number(feedDiversityW || 0.5),
        includeTags: parseCommaList(feedIncludeTags),
        excludeTags: parseCommaList(feedExcludeTags),
        languages: parseCommaList(feedLanguages),
        semanticSearchEnabled: false,
      },
    });
    setBusy(false);
    if (!res.ok) {
      setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) });
      return;
    }
    setFeedName('');
    setFeedSlug('');
    setFeedDesc('');
    if (res.data.config?.id) setSelectedFeedId(res.data.config.id);
    setNotice({ tone: 'success', text: `Custom feed "${res.data.config?.name || 'saved'}" updated.` });
    await queryClient.invalidateQueries({ queryKey: ['discover', 'feed-configs'] });
    await queryClient.invalidateQueries({ queryKey: ['discover', 'feed-run'] });
  }

  async function handleDeleteFeedConfig(configId: string) {
    setBusy(true);
    setNotice(null);
    const res = await apiFetch('discovery/feeds/configs/delete', {
      method: 'POST',
      body: { configId },
    });
    setBusy(false);
    if (!res.ok) {
      setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) });
      return;
    }
    if (selectedFeedId === configId) setSelectedFeedId('');
    setNotice({ tone: 'success', text: 'Custom feed deleted.' });
    await queryClient.invalidateQueries({ queryKey: ['discover', 'feed-configs'] });
  }

  async function handleCheckSafeLink(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setNotice(null);
    const res = await apiFetch<{
      url: string;
      allowed: boolean;
      action: string;
      riskLevel: string;
      reasons: string[];
      reason?: string;
    }>('discovery/safelink/check', {
      method: 'POST',
      body: { url: checkUrl.trim() },
    });
    setBusy(false);
    if (!res.ok) {
      setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) });
      return;
    }
    setCheckResult(res.data);
  }

  async function handleCreateShortLink(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setNotice(null);
    setCreatedShortLink(null);
    const res = await apiFetch<{ link?: { slug: string; path: string; riskLevel: string } }>(
      'discovery/links/create',
      {
        method: 'POST',
        body: {
          targetUrl: shortTargetUrl.trim(),
          ...(shortCustomSlug.trim() ? { slug: shortCustomSlug.trim() } : {}),
          targetType: shortTargetType,
        },
      },
    );
    setBusy(false);
    if (!res.ok || !res.data.link) {
      setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) });
      return;
    }
    setCreatedShortLink(res.data.link);
    setShortTargetUrl('');
    setShortCustomSlug('');
    setNotice({ tone: 'success', text: `Short link created: ${res.data.link.path}` });
  }

  async function handleToggleSelfSensitivity(nextVal: boolean) {
    setBusy(true);
    setNotice(null);
    const res = await apiFetch<{ sensitive?: boolean; governanceLocked?: boolean }>(
      'discovery/og-card/self-sensitivity',
      { method: 'POST', body: { sensitive: nextVal } },
    );
    setBusy(false);
    if (!res.ok) {
      setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) });
      return;
    }
    setSelfSensitive(Boolean(res.data.sensitive));
    setNotice({
      tone: 'success',
      text: res.data.sensitive
        ? 'Your avatar is now hidden on generated OpenGraph PNG cards.'
        : 'Self-marked avatar sensitivity cleared (governance labels, if any, remain enforced).',
    });
  }

  async function handleSubmitSafeLinkRule(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setNotice(null);
    const res = await apiFetch('discovery/safelink/rules', {
      method: 'POST',
      body: {
        eventType: ruleEventType,
        pattern: rulePattern,
        action: ruleAction,
        url: ruleUrl.trim(),
        reason: ruleReason.trim(),
      },
    });
    setBusy(false);
    if (!res.ok) {
      setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) });
      return;
    }
    setRuleUrl('');
    setRuleReason('');
    setNotice({ tone: 'success', text: 'SafeLink rule saved and cursor advanced.' });
    await queryClient.invalidateQueries({ queryKey: ['discover', 'safelink-rules'] });
  }

  return (
    <ErrorBoundary>
    <div className="mf-stack">
      <div className="mf-page-head">
        <div>
          <p className="mf-eyebrow">{c.eyebrow}</p>
          <h1 className="mf-h1">{c.heading}</h1>
          <p className="mf-lead">{c.lead}</p>
        </div>
        <div className="mf-row" style={{ gap: '0.45rem' }}>
          {account && (
            <Badge tone={realtimeStatus === 'connected' ? 'success' : 'neutral'}>
              <Radio size={12} /> {locale === 'en' ? `Realtime: ${realtimeStatus}` : `${t('liveSyncLabel')}: ${realtimeStatus}`}
            </Badge>
          )}
          <Link href="/community" className="mf-btn mf-btn-secondary mf-btn-sm">
            {c.communityFeed}
          </Link>
        </div>
      </div>

      {notice && <Alert tone={notice.tone}>{notice.text}</Alert>}

      <Tabs value={tab} onValueChange={(v) => setTab(v as DiscoverTab)}>
        <TabsList>
          <TabsTrigger value="search">
            <Search size={14} />
            <span>{c.tabSearch}</span>
          </TabsTrigger>
          <TabsTrigger value="packs">
            <Users size={14} />
            <span>{c.tabPacks}</span>
          </TabsTrigger>
          <TabsTrigger value="collections">
            <FolderKanban size={14} />
            <span>{c.tabCollections}</span>
          </TabsTrigger>
          <TabsTrigger value="feeds">
            <SlidersHorizontal size={14} />
            <span>{c.tabFeeds}</span>
          </TabsTrigger>
          <TabsTrigger value="safelink">
            <Link2 size={14} />
            <span>{c.tabSafelink}</span>
          </TabsTrigger>
        </TabsList>

        {/* ── TAB 1: SEARCH & TRENDS ────────────────────────────────────────── */}
        <TabsContent value="search">
          <div className="mf-feed-layout">
            <div className="mf-feed-main">
              <form
                className="mf-card mf-stack-sm"
                onSubmit={(e) => {
                  e.preventDefault();
                  setActiveSearchQuery(searchDraft.trim());
                }}
              >
                <div className="mf-grid-2">
                  <Field
                    htmlFor="discover-search-input"
                    label={c.searchOpsLabel}
                    hint={c.searchOpsHint}
                  >
                    <input
                      id="discover-search-input"
                      className="mf-input"
                      placeholder="e.g. sound from:priya tag:foley has:media lang:en since:2026-01-01"
                      value={searchDraft}
                      onChange={(e) => setSearchDraft(e.target.value)}
                    />
                  </Field>

                  <Field htmlFor="discover-search-type" label={c.scopeLabel}>
                    <select
                      id="discover-search-type"
                      className="mf-select"
                      value={searchType}
                      onChange={(e) => setSearchType(e.target.value as SearchScopeType)}
                    >
                      <option value="all">{c.scopeAll}</option>
                      <option value="posts">{c.scopePosts}</option>
                      <option value="articles">{c.scopeArticles}</option>
                      <option value="packs">{c.scopePacks}</option>
                      <option value="profiles">{c.scopeProfiles}</option>
                      <option value="opportunities">{c.scopeOpps}</option>
                    </select>
                  </Field>
                </div>

                <div className="mf-row" style={{ gap: '0.35rem' }}>
                  {SEARCH_OPERATORS.map((op) => (
                    <button
                      key={op.key}
                      type="button"
                      className="mf-tag-pill"
                      title={op.desc}
                      onClick={() => {
                        setSearchDraft((prev) => (prev ? `${prev} ${op.example}` : op.example));
                      }}
                    >
                      <span>{op.key}</span>
                    </button>
                  ))}
                </div>

                <div className="mf-row" style={{ gap: '0.5rem' }}>
                  <button type="submit" className="mf-btn mf-btn-primary mf-btn-sm">
                    <Search size={14} />
                    <span>{c.searchBtn}</span>
                  </button>
                  {(searchDraft || activeSearchQuery) && (
                    <button
                      type="button"
                      className="mf-btn mf-btn-ghost mf-btn-sm"
                      onClick={() => {
                        setSearchDraft('');
                        setActiveSearchQuery('');
                      }}
                    >
                      <X size={14} />
                      <span>{c.clearBtn}</span>
                    </button>
                  )}
                </div>
              </form>

              {searchQuery.error && <Alert tone="danger">{searchQuery.error.message}</Alert>}

              {searchQuery.isLoading ? (
                <div className="mf-card">
                  <p className="mf-muted" style={{ margin: 0 }}>{c.searchingMsg}</p>
                </div>
              ) : (
                <div className="mf-stack">
                  {mergedSearch.posts.length > 0 && (
                    <section className="mf-card mf-stack-sm" aria-label="Post search results">
                      <h2 className="mf-h3" style={{ margin: 0 }}>{c.postsHeading} ({mergedSearch.posts.length})</h2>
                      {mergedSearch.posts.map((p) => (
                        <div key={String(p.id)} className="mf-card-subtle mf-stack-sm">
                          <div className="mf-row-between">
                            <strong>
                              {p.authorHandle ? `@${String(p.authorHandle)}` : String(p.authorStageName || 'Creator')}
                            </strong>
                            <Badge tone="neutral">{String(p.language || 'en')}</Badge>
                          </div>
                          {typeof p.title === 'string' && p.title && (
                            <div style={{ fontWeight: 600 }}>{p.title}</div>
                          )}
                          <p style={{ margin: 0, fontSize: '0.9rem' }}>{String(p.body || '')}</p>
                          <div>
                            <Link href={`/post/${encodeURIComponent(String(p.id))}`} className="mf-btn mf-btn-secondary mf-btn-sm">
                              {c.openThreadBtn}
                            </Link>
                          </div>
                        </div>
                      ))}
                    </section>
                  )}

                  {mergedSearch.articles.length > 0 && (
                    <section className="mf-card mf-stack-sm" aria-label="Article search results">
                      <h2 className="mf-h3" style={{ margin: 0 }}>{c.articlesHeading} ({mergedSearch.articles.length})</h2>
                      {mergedSearch.articles.map((a) => (
                        <div key={String(a.id)} className="mf-card-subtle mf-stack-sm">
                          <Link
                            href={`/articles/${encodeURIComponent(String(a.slug || ''))}${
                              a.authorHandle ? `?author=${encodeURIComponent(String(a.authorHandle))}` : ''
                            }`}
                            style={{ fontWeight: 700 }}
                          >
                            {String(a.title || 'Article')}
                          </Link>
                          {typeof a.summary === 'string' && a.summary && (
                            <p className="mf-muted" style={{ margin: 0 }}>{a.summary}</p>
                          )}
                        </div>
                      ))}
                    </section>
                  )}

                  {mergedSearch.starterPacks.length > 0 && (
                    <section className="mf-card mf-stack-sm" aria-label="Starter pack search results">
                      <h2 className="mf-h3" style={{ margin: 0 }}>{c.packsHeading} ({mergedSearch.starterPacks.length})</h2>
                      {mergedSearch.starterPacks.map((sp) => (
                        <div key={sp.id} className="mf-card-subtle mf-row-between">
                          <div>
                            <Link href={`/starter-packs/${encodeURIComponent(sp.slug)}`} style={{ fontWeight: 700 }}>
                              {sp.title}
                            </Link>
                            <div className="mf-hint">
                              {sp.creatorHandle ? `@${sp.creatorHandle}` : 'Creator'} · {sp.memberCount} {c.membersSuffix}
                            </div>
                          </div>
                          <Link href={`/starter-packs/${encodeURIComponent(sp.slug)}`} className="mf-btn mf-btn-secondary mf-btn-sm">
                            {c.openPackBtn}
                          </Link>
                        </div>
                      ))}
                    </section>
                  )}

                  {mergedSearch.profiles.length > 0 && (
                    <section className="mf-card mf-stack-sm" aria-label="Creator search results">
                      <h2 className="mf-h3" style={{ margin: 0 }}>{c.creatorsHeading} ({mergedSearch.profiles.length})</h2>
                      <div className="mf-grid-2">
                        {mergedSearch.profiles.map((pr) => (
                          <div key={String(pr.accountId)} className="mf-card-subtle mf-stack-sm">
                            <Link href={`/u/${encodeURIComponent(String(pr.handle || ''))}`} style={{ fontWeight: 700 }}>
                              {String(pr.stageName || `@${String(pr.handle || '')}`)}
                            </Link>
                            <div className="mf-hint">@{String(pr.handle || '')}</div>
                            {typeof pr.craftLabel === 'string' && pr.craftLabel && (
                              <Badge tone="neutral">{pr.craftLabel}</Badge>
                            )}
                          </div>
                        ))}
                      </div>
                    </section>
                  )}

                  {mergedSearch.opportunities.length > 0 && (
                    <section className="mf-card mf-stack-sm" aria-label="Opportunity search results">
                      <h2 className="mf-h3" style={{ margin: 0 }}>{c.roleCallsHeading} ({mergedSearch.opportunities.length})</h2>
                      {mergedSearch.opportunities.map((opp) => (
                        <div key={String(opp.id)} className="mf-card-subtle mf-row-between">
                          <div>
                            <strong>{String(opp.title || 'Role call')}</strong>
                            <div className="mf-hint">
                              {String(opp.projectTitle || '')} · {String(opp.craftLabel || '')}
                            </div>
                          </div>
                          <Link href="/opportunities" className="mf-btn mf-btn-secondary mf-btn-sm">
                            {c.viewRoleCallsBtn}
                          </Link>
                        </div>
                      ))}
                    </section>
                  )}

                  {mergedSearch.posts.length === 0 &&
                    mergedSearch.articles.length === 0 &&
                    mergedSearch.starterPacks.length === 0 &&
                    mergedSearch.profiles.length === 0 &&
                    mergedSearch.opportunities.length === 0 && (
                      <div className="mf-card">
                        <p className="mf-muted" style={{ margin: 0 }}>
                          {c.noSearchResults}
                        </p>
                      </div>
                    )}

                  {searchNextCursor && (
                    <div style={{ display: 'flex', justifyContent: 'center' }}>
                      <button
                        type="button"
                        className="mf-btn mf-btn-secondary"
                        disabled={busy}
                        onClick={() => void loadMoreSearch()}
                      >
                        {c.loadMoreBtn}
                      </button>
                    </div>
                  )}
                </div>
              )}
            </div>

            <aside className="mf-feed-sidebar" aria-label="Trending hashtags">
              <div className="mf-card mf-stack-sm">
                <h2 className="mf-h3" style={{ margin: 0 }}>
                  <Flame size={15} style={{ verticalAlign: '-2px', marginRight: 5 }} />
                  {c.trendingTagsHeading}
                </h2>
                <p className="mf-hint" style={{ margin: 0 }}>
                  {c.trendingTagsHint}
                </p>
                {trendsQuery.isLoading ? (
                  <p className="mf-muted" style={{ margin: 0 }}>{c.loadingTrends}</p>
                ) : (trendsQuery.data?.trends ?? []).length === 0 ? (
                  <p className="mf-muted" style={{ margin: 0 }}>{c.noTrends}</p>
                ) : (
                  <div className="mf-stack-sm">
                    {(trendsQuery.data?.trends ?? []).map((tr) => (
                      <button
                        key={tr.tag}
                        type="button"
                        className="mf-card-subtle mf-row-between"
                        style={{ cursor: 'pointer', textAlign: 'left' }}
                        onClick={() => {
                          const nextQ = `tag:${tr.tag}`;
                          setSearchDraft(nextQ);
                          setActiveSearchQuery(nextQ);
                        }}
                      >
                        <span style={{ fontWeight: 600 }}>#{tr.tag}</span>
                        <span className="mf-hint">
                          {tr.distinctAuthors} {tr.distinctAuthors === 1 ? c.authorSingular : c.authorPlural}
                        </span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </aside>
          </div>
        </TabsContent>

        {/* ── TAB 2: STARTER PACKS ──────────────────────────────────────────── */}
        <TabsContent value="packs">
          <div className="mf-feed-layout">
            <div className="mf-feed-main">
              <div className="mf-card mf-row-between" style={{ padding: '0.9rem 1.15rem' }}>
                <div className="mf-tabs-list" style={{ marginBottom: 0 }}>
                  <button
                    type="button"
                    className="mf-tab-trigger"
                    data-state={!packMineOnly ? 'active' : 'inactive'}
                    onClick={() => setPackMineOnly(false)}
                  >
                    {c.allPacksTab}
                  </button>
                  {isReady && (
                    <button
                      type="button"
                      className="mf-tab-trigger"
                      data-state={packMineOnly ? 'active' : 'inactive'}
                      onClick={() => setPackMineOnly(true)}
                    >
                      {c.myPacksTab}
                    </button>
                  )}
                </div>
                <div style={{ flex: '1 1 200px', maxWidth: 260 }}>
                  <label htmlFor="pack-filter-input" className="mf-sr-only">{c.filterPacksLabel}</label>
                  <input
                    id="pack-filter-input"
                    className="mf-input"
                    style={{ minHeight: 36, padding: '0.35rem 0.75rem' }}
                    placeholder={c.filterPacksPlaceholder}
                    value={packFilterQ}
                    onChange={(e) => setPackFilterQ(e.target.value)}
                  />
                </div>
              </div>

              {packsQuery.error && <Alert tone="danger">{packsQuery.error.message}</Alert>}

              {packsQuery.isLoading ? (
                <div className="mf-card"><p className="mf-muted" style={{ margin: 0 }}>{c.loadingPacks}</p></div>
              ) : (packsQuery.data?.starterPacks ?? []).length === 0 ? (
                <div className="mf-card"><p className="mf-muted" style={{ margin: 0 }}>{c.noPacks}</p></div>
              ) : (
                <div className="mf-grid-2">
                  {(packsQuery.data?.starterPacks ?? []).map((pack) => (
                    <article key={pack.id} className="mf-card mf-stack-sm">
                      <div className="mf-row-between">
                        <Badge tone="info">{pack.memberCount} {c.creatorsSuffix}</Badge>
                        <span className="mf-hint">{pack.bulkFollowCount} {c.bulkFollowsSuffix}</span>
                      </div>
                      <h2 className="mf-h3" style={{ margin: 0 }}>
                        <Link href={`/starter-packs/${encodeURIComponent(pack.slug)}`}>
                          {pack.title}
                        </Link>
                      </h2>
                      {pack.description && <p className="mf-muted" style={{ margin: 0 }}>{pack.description}</p>}
                      <div className="mf-hint">
                        by {pack.creatorHandle ? `@${pack.creatorHandle}` : pack.creatorStageName || 'Creator'}
                      </div>
                      <div className="mf-row" style={{ gap: '0.45rem', marginTop: 'auto' }}>
                        <Link
                          href={`/starter-packs/${encodeURIComponent(pack.slug)}`}
                          className="mf-btn mf-btn-secondary mf-btn-sm"
                        >
                          {c.openPackQrBtn}
                        </Link>
                        {isReady && (
                          <button
                            type="button"
                            className="mf-btn mf-btn-primary mf-btn-sm"
                            disabled={busy}
                            onClick={() => void handleInlineBulkFollow(pack.slug, pack.title)}
                          >
                            <UserPlus size={13} />
                            <span>{c.followAllBtn}</span>
                          </button>
                        )}
                      </div>
                    </article>
                  ))}
                </div>
              )}
            </div>

            <aside className="mf-feed-sidebar" aria-label="Create starter pack">
              {isReady ? (
                <form className="mf-card mf-stack-sm" onSubmit={(e) => void handleCreatePack(e)}>
                  <h2 className="mf-h3" style={{ margin: 0 }}>{c.createPackHeading}</h2>
                  <Field htmlFor="pack-create-title" label={c.titleLabel}>
                    <input
                      id="pack-create-title"
                      className="mf-input"
                      minLength={3}
                      maxLength={120}
                      placeholder="e.g. Indie Sound & Foley Crew"
                      value={packTitle}
                      onChange={(e) => setPackTitle(e.target.value)}
                      required
                    />
                  </Field>
                  <Field htmlFor="pack-create-slug" label={c.slugOptLabel}>
                    <input
                      id="pack-create-slug"
                      className="mf-input"
                      placeholder="e.g. indie-sound-crew"
                      value={packSlug}
                      onChange={(e) => setPackSlug(e.target.value)}
                    />
                  </Field>
                  <Field htmlFor="pack-create-desc" label={c.descriptionLabel}>
                    <textarea
                      id="pack-create-desc"
                      className="mf-textarea"
                      style={{ minHeight: 74 }}
                      maxLength={500}
                      placeholder="Who is in this pack and why follow them?"
                      value={packDesc}
                      onChange={(e) => setPackDesc(e.target.value)}
                    />
                  </Field>
                  <Field
                    htmlFor="pack-member-lookup"
                    label={c.addCreatorsLabel}
                    hint={c.addCreatorsHint}
                  >
                    <input
                      id="pack-member-lookup"
                      className="mf-input"
                      placeholder={c.addCreatorsPlaceholder}
                      value={memberSearchQ}
                      onChange={(e) => setMemberSearchQ(e.target.value)}
                    />
                  </Field>

                  {memberOptions.length > 0 && (
                    <div className="mf-stack-sm">
                      {memberOptions.map((opt) => {
                        const already = selectedMembers.some((m) => m.accountId === opt.accountId);
                        return (
                          <button
                            key={opt.accountId}
                            type="button"
                            className="mf-card-subtle mf-row-between"
                            style={{ cursor: 'pointer', padding: '0.45rem 0.7rem' }}
                            disabled={already}
                            onClick={() => {
                              if (!already && selectedMembers.length < 50) {
                                setSelectedMembers((prev) => [...prev, opt]);
                              }
                            }}
                          >
                            <span>@{opt.handle} {opt.stageName ? `· ${opt.stageName}` : ''}</span>
                            <span className="mf-hint">{already ? c.addedText : c.addChipText}</span>
                          </button>
                        );
                      })}
                    </div>
                  )}

                  {selectedMembers.length > 0 && (
                    <div className="mf-row" style={{ gap: '0.35rem' }}>
                      {selectedMembers.map((m) => (
                        <button
                          key={m.accountId}
                          type="button"
                          className="mf-chip-btn"
                          onClick={() =>
                            setSelectedMembers((prev) => prev.filter((item) => item.accountId !== m.accountId))
                          }
                        >
                          <span>@{m.handle}</span>
                          <X size={12} />
                        </button>
                      ))}
                    </div>
                  )}

                  {(feedConfigsQuery.data?.configs ?? []).length > 0 && (
                    <div className="mf-stack-sm">
                      <div className="mf-label">{c.includeFeedsLabel}</div>
                      {(feedConfigsQuery.data?.configs ?? []).slice(0, 8).map((fc) => {
                        const checked = selectedPackFeedIds.includes(fc.id);
                        return (
                          <label key={fc.id} className="mf-row" style={{ gap: '0.45rem', fontSize: '0.84rem' }}>
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={(e) => {
                                if (e.target.checked) {
                                  if (selectedPackFeedIds.length < 5) {
                                    setSelectedPackFeedIds((prev) => [...prev, fc.id]);
                                  }
                                } else {
                                  setSelectedPackFeedIds((prev) => prev.filter((id) => id !== fc.id));
                                }
                              }}
                            />
                            <span>{fc.name}</span>
                          </label>
                        );
                      })}
                    </div>
                  )}

                  <button type="submit" className="mf-btn mf-btn-primary mf-btn-sm" disabled={busy}>
                    <Plus size={14} />
                    <span>{c.savePackBtn}</span>
                  </button>
                </form>
              ) : (
                <div className="mf-card mf-stack-sm">
                  <p className="mf-muted" style={{ margin: 0 }}>{c.signInPackPrompt}</p>
                  <Link href="/login?next=%2Fdiscover%3Ftab%3Dpacks" className="mf-btn mf-btn-primary mf-btn-sm">
                    {c.signInBtn}
                  </Link>
                </div>
              )}
            </aside>
          </div>
        </TabsContent>

        {/* ── TAB 3: COLLECTIONS ────────────────────────────────────────────── */}
        <TabsContent value="collections">
          <div className="mf-feed-layout">
            <div className="mf-feed-main">
              <div className="mf-card mf-row-between" style={{ padding: '0.9rem 1.15rem' }}>
                <div className="mf-tabs-list" style={{ marginBottom: 0 }}>
                  <button
                    type="button"
                    className="mf-tab-trigger"
                    data-state={!colMineOnly ? 'active' : 'inactive'}
                    onClick={() => setColMineOnly(false)}
                  >
                    {c.publicColsTab}
                  </button>
                  {isReady && (
                    <button
                      type="button"
                      className="mf-tab-trigger"
                      data-state={colMineOnly ? 'active' : 'inactive'}
                      onClick={() => setColMineOnly(true)}
                    >
                      {c.myColsTab}
                    </button>
                  )}
                </div>
              </div>

              {collectionsQuery.error && <Alert tone="danger">{collectionsQuery.error.message}</Alert>}

              {collectionsQuery.isLoading ? (
                <div className="mf-card"><p className="mf-muted" style={{ margin: 0 }}>{c.loadingCols}</p></div>
              ) : (collectionsQuery.data?.collections ?? []).length === 0 ? (
                <div className="mf-card"><p className="mf-muted" style={{ margin: 0 }}>{c.noCols}</p></div>
              ) : (
                <div className="mf-grid-2">
                  {(collectionsQuery.data?.collections ?? []).map((col) => (
                    <article key={col.id} className="mf-card mf-stack-sm">
                      <div className="mf-row-between">
                        <Badge
                          tone={
                            col.visibility === 'public'
                              ? 'success'
                              : col.visibility === 'unlisted'
                                ? 'info'
                                : 'warning'
                          }
                        >
                          {col.visibility}
                        </Badge>
                        <span className="mf-hint">{col.itemCount} {c.itemsSuffix}</span>
                      </div>
                      <h2 className="mf-h3" style={{ margin: 0 }}>
                        <Link href={`/collections/${encodeURIComponent(col.id)}`}>{col.title}</Link>
                      </h2>
                      {col.description && <p className="mf-muted" style={{ margin: 0 }}>{col.description}</p>}
                      <div className="mf-hint">
                        by {col.ownerHandle ? `@${col.ownerHandle}` : col.ownerStageName || 'Creator'}
                      </div>
                      <div style={{ marginTop: 'auto' }}>
                        <Link
                          href={`/collections/${encodeURIComponent(col.id)}`}
                          className="mf-btn mf-btn-secondary mf-btn-sm"
                        >
                          {c.openColBtn}
                        </Link>
                      </div>
                    </article>
                  ))}
                </div>
              )}
            </div>

            <aside className="mf-feed-sidebar" aria-label="Create collection">
              {isReady ? (
                <div className="mf-card mf-stack-sm">
                  <h2 className="mf-h3" style={{ margin: 0 }}>{c.createColHeading}</h2>
                  <form className="mf-stack-sm" onSubmit={(e) => void handleCreateCollection(e)}>
                    <Field htmlFor="col-create-title" label={c.titleLabel}>
                      <input
                        id="col-create-title"
                        className="mf-input"
                        minLength={2}
                        maxLength={100}
                        placeholder="e.g. Best Lighting Breakdowns"
                        value={colTitle}
                        onChange={(e) => setColTitle(e.target.value)}
                        required
                      />
                    </Field>
                    <Field htmlFor="col-create-slug" label={c.slugOptLabel}>
                      <input
                        id="col-create-slug"
                        className="mf-input"
                        placeholder="e.g. best-lighting"
                        value={colSlug}
                        onChange={(e) => setColSlug(e.target.value)}
                      />
                    </Field>
                    <Field htmlFor="col-create-visibility" label={c.visibilityLabel}>
                      <select
                        id="col-create-visibility"
                        className="mf-select"
                        value={colVisibility}
                        onChange={(e) => setColVisibility(e.target.value as 'public' | 'unlisted' | 'private')}
                      >
                        <option value="public">{c.visPublicOpt}</option>
                        <option value="unlisted">{c.visUnlistedOpt}</option>
                        <option value="private">{c.visPrivateOpt}</option>
                      </select>
                    </Field>
                    <Field htmlFor="col-create-kind" label={c.itemKindLabel}>
                      <select
                        id="col-create-kind"
                        className="mf-select"
                        value={colItemKind}
                        onChange={(e) =>
                          setColItemKind(
                            e.target.value as 'mixed' | 'post' | 'article' | 'opportunity' | 'profile',
                          )
                        }
                      >
                        <option value="mixed">{c.kindMixed}</option>
                        <option value="post">{c.kindPost}</option>
                        <option value="article">{c.kindArticle}</option>
                        <option value="profile">{c.kindProfile}</option>
                        <option value="opportunity">{c.kindOpp}</option>
                      </select>
                    </Field>
                    <Field htmlFor="col-create-desc" label={c.descriptionLabel}>
                      <textarea
                        id="col-create-desc"
                        className="mf-textarea"
                        style={{ minHeight: 68 }}
                        maxLength={500}
                        placeholder="Describe what you curated…"
                        value={colDesc}
                        onChange={(e) => setColDesc(e.target.value)}
                      />
                    </Field>

                    {selectedColItems.length > 0 && (
                      <div className="mf-row" style={{ gap: '0.35rem' }}>
                        {selectedColItems.map((it) => (
                          <button
                            key={`${it.type}:${it.id}`}
                            type="button"
                            className="mf-chip-btn"
                            onClick={() =>
                              setSelectedColItems((prev) =>
                                prev.filter((x) => !(x.type === it.type && x.id === it.id)),
                              )
                            }
                          >
                            <span>{it.label}</span>
                            <X size={12} />
                          </button>
                        ))}
                      </div>
                    )}

                    <button type="submit" className="mf-btn mf-btn-primary mf-btn-sm" disabled={busy}>
                      <Plus size={14} />
                      <span>{c.saveColBtn}</span>
                    </button>
                  </form>

                  <form className="mf-card-subtle mf-stack-sm" onSubmit={(e) => void lookupCollectionDraftItems(e)}>
                    <div className="mf-label">{c.preselectItemsLabel}</div>
                    <Field htmlFor="col-draft-item-type" label={c.itemTypeLabel}>
                      <select
                        id="col-draft-item-type"
                        className="mf-select"
                        value={colItemType}
                        onChange={(e) =>
                          setColItemType(e.target.value as 'post' | 'article' | 'profile' | 'opportunity')
                        }
                      >
                        <option value="post">{c.scopePosts.slice(0, -1) || 'Post'}</option>
                        <option value="article">Article</option>
                        <option value="profile">{c.optCreatorHandle}</option>
                        <option value="opportunity">{c.optRoleCall}</option>
                      </select>
                    </Field>
                    <Field htmlFor="col-draft-item-query" label={c.searchItemLabel}>
                      <input
                        id="col-draft-item-query"
                        className="mf-input"
                        placeholder={c.searchItemPlaceholder}
                        value={colItemQuery}
                        onChange={(e) => setColItemQuery(e.target.value)}
                      />
                    </Field>
                    <button type="submit" className="mf-btn mf-btn-secondary mf-btn-sm">
                      <Search size={13} />
                      <span>{c.findItemsBtn}</span>
                    </button>
                    {colItemOptions.map((opt) => (
                      <button
                        key={`${opt.type}:${opt.id}`}
                        type="button"
                        className="mf-card-subtle mf-row-between"
                        style={{ cursor: 'pointer', padding: '0.4rem 0.6rem', textAlign: 'left' }}
                        onClick={() => {
                          if (!selectedColItems.some((x) => x.type === opt.type && x.id === opt.id)) {
                            setSelectedColItems((prev) => [...prev, opt]);
                          }
                        }}
                      >
                        <span style={{ fontSize: '0.82rem' }}>{opt.label}</span>
                        <span className="mf-hint">{c.addChipText}</span>
                      </button>
                    ))}
                  </form>
                </div>
              ) : (
                <div className="mf-card mf-stack-sm">
                  <p className="mf-muted" style={{ margin: 0 }}>{c.signInColPrompt}</p>
                  <Link href="/login?next=%2Fdiscover%3Ftab%3Dcollections" className="mf-btn mf-btn-primary mf-btn-sm">
                    {c.signInBtn}
                  </Link>
                </div>
              )}
            </aside>
          </div>
        </TabsContent>

        {/* ── TAB 4: CUSTOM FEEDS (ADR-009 FTS-FIRST) ───────────────────────── */}
        <TabsContent value="feeds">
          <div className="mf-feed-layout">
            <div className="mf-feed-main">
              <div className="mf-card mf-stack-sm">
                <div className="mf-row-between">
                  <div>
                    <h2 className="mf-h2" style={{ margin: 0 }}>
                      <Rss size={16} style={{ verticalAlign: '-2px', marginRight: 6 }} />
                      {c.customFeedsHeading}
                    </h2>
                    <p className="mf-hint" style={{ margin: 0 }}>
                      {c.customFeedsHint}
                    </p>
                  </div>
                </div>

                <div className="mf-grid-2">
                  <Field htmlFor="feed-runner-select" label={c.activeFeedLabel}>
                    <select
                      id="feed-runner-select"
                      className="mf-select"
                      value={selectedFeedId}
                      onChange={(e) => setSelectedFeedId(e.target.value)}
                    >
                      <option value="">{c.defaultFeedOpt}</option>
                      {(feedConfigsQuery.data?.configs ?? []).map((fc) => (
                        <option key={fc.id} value={fc.id}>
                          {fc.name} ({fc.targetingBucket})
                        </option>
                      ))}
                    </select>
                  </Field>

                  <Field htmlFor="feed-runner-query" label={c.ftsFilterLabel}>
                    <input
                      id="feed-runner-query"
                      className="mf-input"
                      placeholder={c.ftsFilterPlaceholder}
                      value={feedRunFilter}
                      onChange={(e) => setFeedRunFilter(e.target.value)}
                    />
                  </Field>
                </div>

                {(feedConfigsQuery.data?.configs ?? []).length > 0 && (
                  <div className="mf-stack-sm">
                    {(feedConfigsQuery.data?.configs ?? []).map((fc) => (
                      <div key={fc.id} className="mf-card-subtle mf-row-between">
                        <div>
                          <strong>{fc.name}</strong>{' '}
                          <Badge tone="neutral">{fc.targetingBucket}</Badge>{' '}
                          <Badge tone="info">{fc.chronologicalOnly ? c.chronologicalBadge : c.ftsRankedBadge}</Badge>
                          {fc.description && <div className="mf-hint">{fc.description}</div>}
                        </div>
                        <div className="mf-row" style={{ gap: '0.4rem' }}>
                          <button
                            type="button"
                            className="mf-btn mf-btn-secondary mf-btn-sm"
                            onClick={() => setSelectedFeedId(fc.id)}
                          >
                            {c.runFeedBtn}
                          </button>
                          {account?.accountId === fc.accountId && (
                            <button
                              type="button"
                              className="mf-btn mf-btn-danger mf-btn-sm"
                              aria-label={`Delete feed ${fc.name}`}
                              disabled={busy}
                              onClick={() => void handleDeleteFeedConfig(fc.id)}
                            >
                              <Trash2 size={13} />
                            </button>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {feedRunQuery_section()}
            </div>

            <aside className="mf-feed-sidebar" aria-label="Create custom feed">
              {isReady ? (
                <form className="mf-card mf-stack-sm" onSubmit={(e) => void handleCreateFeedConfig(e)}>
                  <h2 className="mf-h3" style={{ margin: 0 }}>{c.createFeedHeading}</h2>
                  <Field htmlFor="feed-cfg-name" label={c.feedNameLabel}>
                    <input
                      id="feed-cfg-name"
                      className="mf-input"
                      minLength={2}
                      maxLength={60}
                      placeholder="e.g. Sound Post-Production"
                      value={feedName}
                      onChange={(e) => setFeedName(e.target.value)}
                      required
                    />
                  </Field>
                  <Field htmlFor="feed-cfg-slug" label={c.slugOptLabel}>
                    <input
                      id="feed-cfg-slug"
                      className="mf-input"
                      placeholder="e.g. sound-post"
                      value={feedSlug}
                      onChange={(e) => setFeedSlug(e.target.value)}
                    />
                  </Field>
                  <Field htmlFor="feed-cfg-desc" label={c.descriptionLabel}>
                    <input
                      id="feed-cfg-desc"
                      className="mf-input"
                      maxLength={300}
                      placeholder="Describe ranking goals…"
                      value={feedDesc}
                      onChange={(e) => setFeedDesc(e.target.value)}
                    />
                  </Field>
                  <Field htmlFor="feed-cfg-bucket" label={c.targetingBucketLabel}>
                    <select
                      id="feed-cfg-bucket"
                      className="mf-select"
                      value={feedBucket}
                      onChange={(e) => setFeedBucket(e.target.value)}
                    >
                      <option value="all">{c.bucketAll}</option>
                      <option value="feed_new_user">{c.bucketNew}</option>
                      <option value="feed_casual_user">{c.bucketCasual}</option>
                      <option value="feed_active_user">{c.bucketActive}</option>
                      <option value="feed_power_user">{c.bucketPower}</option>
                      <option value="digest">{c.bucketDigest}</option>
                    </select>
                  </Field>

                  <ToggleSwitch
                    id="feed-cfg-chrono"
                    checked={feedChrono}
                    onCheckedChange={setFeedChrono}
                    label={c.chronoOnlyLabel}
                  />
                  <ToggleSwitch
                    id="feed-cfg-public"
                    checked={feedPublic}
                    onCheckedChange={setFeedPublic}
                    label={c.publicShareLabel}
                  />

                  <div className="mf-grid-2">
                    <Field htmlFor="feed-cfg-lookback" label={c.lookbackLabel}>
                      <input
                        id="feed-cfg-lookback"
                        type="number"
                        min={1}
                        max={720}
                        className="mf-input"
                        value={feedLookback}
                        onChange={(e) => setFeedLookback(e.target.value)}
                      />
                    </Field>
                    <Field htmlFor="feed-cfg-fts-w" label={c.ftsWeightLabel}>
                      <input
                        id="feed-cfg-fts-w"
                        type="number"
                        min={0}
                        max={10}
                        step="0.1"
                        className="mf-input"
                        value={feedFtsW}
                        onChange={(e) => setFeedFtsW(e.target.value)}
                      />
                    </Field>
                    <Field htmlFor="feed-cfg-recency-w" label={c.recencyWeightLabel}>
                      <input
                        id="feed-cfg-recency-w"
                        type="number"
                        min={0}
                        max={10}
                        step="0.1"
                        className="mf-input"
                        value={feedRecencyW}
                        onChange={(e) => setFeedRecencyW(e.target.value)}
                      />
                    </Field>
                    <Field htmlFor="feed-cfg-follow-w" label={c.followWeightLabel}>
                      <input
                        id="feed-cfg-follow-w"
                        type="number"
                        min={0}
                        max={10}
                        step="0.1"
                        className="mf-input"
                        value={feedFollowW}
                        onChange={(e) => setFeedFollowW(e.target.value)}
                      />
                    </Field>
                    <Field htmlFor="feed-cfg-tag-w" label={c.tagWeightLabel}>
                      <input
                        id="feed-cfg-tag-w"
                        type="number"
                        min={0}
                        max={10}
                        step="0.1"
                        className="mf-input"
                        value={feedTagW}
                        onChange={(e) => setFeedTagW(e.target.value)}
                      />
                    </Field>
                    <Field htmlFor="feed-cfg-div-w" label={c.diversityWeightLabel}>
                      <input
                        id="feed-cfg-div-w"
                        type="number"
                        min={0}
                        max={10}
                        step="0.1"
                        className="mf-input"
                        value={feedDiversityW}
                        onChange={(e) => setFeedDiversityW(e.target.value)}
                      />
                    </Field>
                  </div>

                  <Field htmlFor="feed-cfg-include-tags" label={c.includeTagsLabel}>
                    <input
                      id="feed-cfg-include-tags"
                      className="mf-input"
                      placeholder="e.g. cinematography, lighting"
                      value={feedIncludeTags}
                      onChange={(e) => setFeedIncludeTags(e.target.value)}
                    />
                  </Field>
                  <Field htmlFor="feed-cfg-exclude-tags" label={c.excludeTagsLabel}>
                    <input
                      id="feed-cfg-exclude-tags"
                      className="mf-input"
                      placeholder="e.g. promo"
                      value={feedExcludeTags}
                      onChange={(e) => setFeedExcludeTags(e.target.value)}
                    />
                  </Field>
                  <Field htmlFor="feed-cfg-langs" label={c.languagesLabel}>
                    <input
                      id="feed-cfg-langs"
                      className="mf-input"
                      placeholder="e.g. en, te"
                      value={feedLanguages}
                      onChange={(e) => setFeedLanguages(e.target.value)}
                    />
                  </Field>

                  <button type="submit" className="mf-btn mf-btn-primary mf-btn-sm" disabled={busy}>
                    <Plus size={14} />
                    <span>{c.saveFeedBtn}</span>
                  </button>
                </form>
              ) : (
                <div className="mf-card mf-stack-sm">
                  <p className="mf-muted" style={{ margin: 0 }}>{c.signInFeedPrompt}</p>
                  <Link href="/login?next=%2Fdiscover%3Ftab%3Dfeeds" className="mf-btn mf-btn-primary mf-btn-sm">
                    {c.signInBtn}
                  </Link>
                </div>
              )}
            </aside>
          </div>
        </TabsContent>

        {/* ── TAB 5: SAFELINK & OG PRIVACY ──────────────────────────────────── */}
        <TabsContent value="safelink">
          <div className="mf-grid-2">
            <section className="mf-card mf-stack-sm" aria-label="SafeLink URL checker">
              <h2 className="mf-h2" style={{ margin: 0 }}>
                <ShieldCheck size={17} style={{ verticalAlign: '-3px', marginRight: 6 }} />
                {c.safelinkCheckerHeading}
              </h2>
              <p className="mf-hint" style={{ margin: 0 }}>
                {c.safelinkCheckerHint}
              </p>
              <form className="mf-stack-sm" onSubmit={(e) => void handleCheckSafeLink(e)}>
                <Field htmlFor="safelink-check-url" label={c.destUrlLabel}>
                  <input
                    id="safelink-check-url"
                    className="mf-input"
                    placeholder="https://example.invalid/reference"
                    value={checkUrl}
                    onChange={(e) => setCheckUrl(e.target.value)}
                    required
                  />
                </Field>
                <button type="submit" className="mf-btn mf-btn-primary mf-btn-sm" disabled={busy}>
                  {c.checkUrlBtn}
                </button>
              </form>

              {checkResult && (
                <Alert
                  tone={
                    checkResult.riskLevel === 'BLOCKED'
                      ? 'danger'
                      : checkResult.riskLevel === 'WARN'
                        ? 'warning'
                        : 'success'
                  }
                >
                  <div>
                    <strong>{c.verdictPrefix} {checkResult.riskLevel}</strong> (action: {checkResult.action})
                  </div>
                  {checkResult.reason && <div style={{ marginTop: '0.25rem' }}>{checkResult.reason}</div>}
                  {checkResult.reasons?.length > 0 && (
                    <div className="mf-hint" style={{ marginTop: '0.25rem', color: 'inherit' }}>
                      Signals: {checkResult.reasons.join(', ')}
                    </div>
                  )}
                </Alert>
              )}
            </section>

            <section className="mf-card mf-stack-sm" aria-label="Short link creator">
              <h2 className="mf-h2" style={{ margin: 0 }}>
                <Link2 size={17} style={{ verticalAlign: '-3px', marginRight: 6 }} />
                {c.shortLinkHeading}
              </h2>
              <p className="mf-hint" style={{ margin: 0 }}>
                {c.shortLinkHint}
              </p>
              {isReady ? (
                <form className="mf-stack-sm" onSubmit={(e) => void handleCreateShortLink(e)}>
                  <Field htmlFor="shortlink-target-url" label={c.targetUrlLabel}>
                    <input
                      id="shortlink-target-url"
                      className="mf-input"
                      placeholder="https://example.invalid/portfolio"
                      value={shortTargetUrl}
                      onChange={(e) => setShortTargetUrl(e.target.value)}
                      required
                    />
                  </Field>
                  <div className="mf-grid-2">
                    <Field htmlFor="shortlink-slug" label={c.customSlugOptLabel}>
                      <input
                        id="shortlink-slug"
                        className="mf-input"
                        placeholder="e.g. demo-reel"
                        value={shortCustomSlug}
                        onChange={(e) => setShortCustomSlug(e.target.value)}
                      />
                    </Field>
                    <Field htmlFor="shortlink-type" label={c.linkTypeLabel}>
                      <select
                        id="shortlink-type"
                        className="mf-select"
                        value={shortTargetType}
                        onChange={(e) =>
                          setShortTargetType(
                            e.target.value as 'external' | 'starter_pack' | 'collection' | 'post' | 'article',
                          )
                        }
                      >
                        <option value="external">{c.linkExternal}</option>
                        <option value="starter_pack">{c.linkPack}</option>
                        <option value="collection">{c.linkCol}</option>
                        <option value="post">{c.linkPost}</option>
                        <option value="article">{c.linkArticle}</option>
                      </select>
                    </Field>
                  </div>
                  <button type="submit" className="mf-btn mf-btn-primary mf-btn-sm" disabled={busy}>
                    {c.createShortLinkBtn}
                  </button>
                </form>
              ) : (
                <Link href="/login?next=%2Fdiscover%3Ftab%3Dsafelink" className="mf-btn mf-btn-secondary mf-btn-sm">
                  {c.signInLinkBtn}
                </Link>
              )}

              {createdShortLink && (
                <div className="mf-card-subtle mf-row-between">
                  <div>
                    <div className="mf-hint">{c.createdPrefix} ({createdShortLink.riskLevel})</div>
                    <div className="mf-mono" style={{ fontWeight: 600 }}>{createdShortLink.path}</div>
                  </div>
                  <Link href={createdShortLink.path} className="mf-btn mf-btn-secondary mf-btn-sm">
                    <span>{c.openInterstitialBtn}</span>
                    <ExternalLink size={13} />
                  </Link>
                </div>
              )}

              {isReady && (
                <div className="mf-card-subtle" style={{ marginTop: '0.5rem' }}>
                  <ToggleSwitch
                    id="og-self-sensitive-toggle"
                    checked={selfSensitive}
                    disabled={busy}
                    onCheckedChange={(v) => void handleToggleSelfSensitivity(v)}
                    label={c.hideAvatarLabel}
                    hint={c.hideAvatarHint}
                  />
                </div>
              )}
            </section>
          </div>

          {isReady && (
            <section className="mf-card mf-stack-sm" style={{ marginTop: '1.15rem' }} aria-label="Governance SafeLink rules">
              <div className="mf-row-between">
                <h2 className="mf-h3" style={{ margin: 0 }}>
                  <ShieldAlert size={16} style={{ verticalAlign: '-2px', marginRight: 6 }} />
                  {c.govRulesHeading}
                </h2>
                {safeLinkRulesQuery.data?.permitted && (
                  <Badge tone="info">{c.cursorPrefix} {safeLinkRulesQuery.data.cursor}</Badge>
                )}
              </div>

              {safeLinkRulesQuery.isLoading ? (
                <p className="mf-muted" style={{ margin: 0 }}>{c.checkingGovRules}</p>
              ) : !safeLinkRulesQuery.data?.permitted ? (
                <p className="mf-muted" style={{ margin: 0 }}>
                  {c.govRulesGrantHint}
                </p>
              ) : (
                <div className="mf-stack">
                  <form className="mf-card-subtle mf-stack-sm" onSubmit={(e) => void handleSubmitSafeLinkRule(e)}>
                    <div className="mf-grid-3">
                      <Field htmlFor="rule-event-type" label={c.eventLabel}>
                        <select
                          id="rule-event-type"
                          className="mf-select"
                          value={ruleEventType}
                          onChange={(e) => setRuleEventType(e.target.value as 'addRule' | 'removeRule')}
                        >
                          <option value="addRule">addRule</option>
                          <option value="removeRule">removeRule</option>
                        </select>
                      </Field>
                      <Field htmlFor="rule-pattern" label={c.patternLabel}>
                        <select
                          id="rule-pattern"
                          className="mf-select"
                          value={rulePattern}
                          onChange={(e) => setRulePattern(e.target.value as 'domain' | 'subdomain' | 'url')}
                        >
                          <option value="domain">domain</option>
                          <option value="subdomain">subdomain</option>
                          <option value="url">url</option>
                        </select>
                      </Field>
                      <Field htmlFor="rule-action" label={c.actionLabel}>
                        <select
                          id="rule-action"
                          className="mf-select"
                          value={ruleAction}
                          onChange={(e) =>
                            setRuleAction(e.target.value as 'warn' | 'block' | 'allow' | 'whitelist')
                          }
                        >
                          <option value="warn">warn</option>
                          <option value="block">block</option>
                          <option value="allow">allow</option>
                          <option value="whitelist">whitelist</option>
                        </select>
                      </Field>
                    </div>
                    <div className="mf-grid-2">
                      <Field htmlFor="rule-url" label={c.domainOrUrlLabel}>
                        <input
                          id="rule-url"
                          className="mf-input"
                          placeholder="caution.example.invalid"
                          value={ruleUrl}
                          onChange={(e) => setRuleUrl(e.target.value)}
                          required
                        />
                      </Field>
                      <Field htmlFor="rule-reason" label={c.reasonLabel}>
                        <input
                          id="rule-reason"
                          className="mf-input"
                          maxLength={300}
                          placeholder="Governance reason…"
                          value={ruleReason}
                          onChange={(e) => setRuleReason(e.target.value)}
                        />
                      </Field>
                    </div>
                    <div>
                      <button type="submit" className="mf-btn mf-btn-primary mf-btn-sm" disabled={busy}>
                        {c.recordRuleBtn}
                      </button>
                    </div>
                  </form>

                  <div className="mf-table-wrap">
                    <table className="mf-table">
                      <thead>
                        <tr>
                          <th>{c.colId}</th>
                          <th>{c.colEvent}</th>
                          <th>{c.colPattern}</th>
                          <th>{c.colAction}</th>
                          <th>{c.colTarget}</th>
                          <th>{c.colReason}</th>
                        </tr>
                      </thead>
                      <tbody>
                        {safeLinkRulesQuery.data.rules.map((r) => (
                          <tr key={r.id}>
                            <td className="mf-mono">{r.id}</td>
                            <td>{r.eventType}</td>
                            <td>{r.pattern}</td>
                            <td><Badge tone={r.action === 'block' ? 'danger' : r.action === 'warn' ? 'warning' : 'success'}>{r.action}</Badge></td>
                            <td className="mf-mono">{r.url}</td>
                            <td>{r.reason}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </section>
          )}
        </TabsContent>
      </Tabs>
    </div>
    </ErrorBoundary>
  );

  function feedRunQuery_section() {
    if (feedRunQuery.error) {
      return <Alert tone="danger">{feedRunQuery.error.message}</Alert>;
    }
    if (feedRunQuery.isLoading) {
      return (
        <div className="mf-card">
          <p className="mf-muted" style={{ margin: 0 }}>{c.runningFeedMsg}</p>
        </div>
      );
    }
    const items = feedRunQuery.data?.items ?? [];
    if (items.length === 0) {
      return (
        <div className="mf-card">
          <p className="mf-muted" style={{ margin: 0 }}>{c.noFeedItems}</p>
        </div>
      );
    }
    return (
      <div className="mf-stack-sm">
        {items.map((item) => {
          const itemType = String(item.itemType ?? 'post');
          const id = String(item.id ?? '');
          const handle = typeof item.authorHandle === 'string' ? item.authorHandle : null;
          const href =
            itemType === 'article' && typeof item.slug === 'string'
              ? `/articles/${encodeURIComponent(item.slug)}${handle ? `?author=${encodeURIComponent(handle)}` : ''}`
              : `/post/${encodeURIComponent(id)}`;
          return (
            <article key={`${itemType}:${id}`} className="mf-card mf-stack-sm">
              <div className="mf-row-between">
                <div className="mf-row" style={{ gap: '0.4rem' }}>
                  <Badge tone="info">{itemType}</Badge>
                  <strong>{handle ? `@${handle}` : String(item.authorStageName || 'Creator')}</strong>
                </div>
                <span className="mf-hint">{c.scorePrefix} {Number(item.score ?? 0).toFixed(2)}</span>
              </div>
              {typeof item.title === 'string' && item.title && (
                <h3 className="mf-h3" style={{ margin: 0 }}>
                  <Link href={href}>{item.title}</Link>
                </h3>
              )}
              <p className="mf-muted" style={{ margin: 0 }}>
                {String(item.body || item.summary || '')}
              </p>
              <div>
                <Link href={href} className="mf-btn mf-btn-secondary mf-btn-sm">
                  {c.openPrefix} {itemType}
                </Link>
              </div>
            </article>
          );
        })}
      </div>
    );
  }
}


