'use client';

import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  Eye,
  Filter,
  Globe,
  Plus,
  Radio,
  Shield,
  Tags,
  Trash2,
  Users,
  Volume2,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import {
  Alert,
  Badge,
  EmptyState,
  ErrorBoundary,
  Field,
  Skeleton,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from '../ui';
import { apiFetch, formatApiError } from '../../lib/api';
import { useAuth } from '../../lib/auth-context';
import { useI18n } from '../../lib/i18n';
import type { RealtimeEventEnvelope } from '../../lib/realtime-client';

import { type FilterKeywordItem, type CustomFilterV2, type LabelerCatalogItem, type LabelerSubscriptionItem, type ModListMember, type ModListItem, type ThreadMuteItem, type WarningItem, type DomainBlockItem, type LookupAccount, CANONICAL_CONTEXTS, EXPIRY_PRESETS, MOD_COPY } from './copy-and-types';

export function ModerationCenterWorkspace() {
  const { account, loading, realtimeStatus, addRealtimeListener } = useAuth();
  const { locale, t } = useI18n();
  const c = MOD_COPY[locale];
  const queryClient = useQueryClient();
  const accountId = account?.accountId ?? 'anon';

  const [activeTab, setActiveTab] = useState('filters');
  const [notice, setNotice] = useState<{ tone: 'info' | 'success' | 'warning' | 'danger'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  // Filters v2 state
  const [editingFilterId, setEditingFilterId] = useState<string | null>(null);
  const [filterTitle, setFilterTitle] = useState('');
  const [filterAction, setFilterAction] = useState<'warn' | 'blur' | 'hide'>('warn');
  const [filterContexts, setFilterContexts] = useState<string[]>(['home', 'notifications', 'public', 'thread', 'account']);
  const [filterExpirySec, setFilterExpirySec] = useState('');
  const [keywordDraft, setKeywordDraft] = useState('');
  const [keywordWholeWord, setKeywordWholeWord] = useState(true);
  const [filterKeywords, setFilterKeywords] = useState<FilterKeywordItem[]>([]);

  // Mod Lists state
  const [editingListId, setEditingListId] = useState<string | null>(null);
  const [listTitle, setListTitle] = useState('');
  const [listPurpose, setListPurpose] = useState<'mute' | 'block' | 'curate'>('mute');
  const [listMembers, setListMembers] = useState<ModListMember[]>([]);
  const [memberSearch, setMemberSearch] = useState('');
  const [memberMatches, setMemberMatches] = useState<LookupAccount[]>([]);

  // Appeal state
  const [appealDrafts, setAppealDrafts] = useState<Record<string, string>>({});

  // Queries (per-account key isolation)
  const filtersQuery = useQuery<CustomFilterV2[]>({
    queryKey: ['moderation-filters', accountId],
    enabled: Boolean(account?.accountId),
    queryFn: async () => {
      const res = await apiFetch<{ filters?: CustomFilterV2[] }>('moderation/filters');
      if (!res.ok) throw new Error(formatApiError(res.error, res.status));
      return res.data.filters ?? [];
    },
  });

  const labelersQuery = useQuery<{ catalog: LabelerCatalogItem[]; subscriptions: LabelerSubscriptionItem[]; count: number; max: number }>({
    queryKey: ['labelers', accountId],
    enabled: Boolean(account?.accountId),
    queryFn: async () => {
      const res = await apiFetch<{ catalog?: LabelerCatalogItem[]; subscriptions?: LabelerSubscriptionItem[]; count?: number; max?: number }>('moderation/labelers');
      if (!res.ok) throw new Error(formatApiError(res.error, res.status));
      return {
        catalog: res.data.catalog ?? [],
        subscriptions: res.data.subscriptions ?? [],
        count: Number(res.data.count ?? 0),
        max: Number(res.data.max ?? 20),
      };
    },
  });

  const modListsQuery = useQuery<ModListItem[]>({
    queryKey: ['mod-lists', accountId],
    enabled: Boolean(account?.accountId),
    queryFn: async () => {
      const res = await apiFetch<{ lists?: ModListItem[] }>('moderation/mod-lists');
      if (!res.ok) throw new Error(formatApiError(res.error, res.status));
      return res.data.lists ?? [];
    },
  });

  const threadMutesQuery = useQuery<ThreadMuteItem[]>({
    queryKey: ['thread-mutes', accountId],
    enabled: Boolean(account?.accountId),
    queryFn: async () => {
      const res = await apiFetch<{ mutes?: ThreadMuteItem[] }>('moderation/thread-mutes');
      if (!res.ok) throw new Error(formatApiError(res.error, res.status));
      return res.data.mutes ?? [];
    },
  });

  const warningsQuery = useQuery<WarningItem[]>({
    queryKey: ['moderation-warnings', accountId],
    enabled: Boolean(account?.accountId),
    queryFn: async () => {
      const res = await apiFetch<{ warnings?: WarningItem[] }>('moderation/warnings');
      if (!res.ok) throw new Error(formatApiError(res.error, res.status));
      return res.data.warnings ?? [];
    },
  });

  const domainBlocksQuery = useQuery<DomainBlockItem[]>({
    queryKey: ['domain-blocks', accountId],
    enabled: Boolean(account?.accountId),
    queryFn: async () => {
      const res = await apiFetch<{ blocks?: DomainBlockItem[] }>('moderation/domain-blocks');
      if (!res.ok) throw new Error(formatApiError(res.error, res.status));
      return res.data.blocks ?? [];
    },
  });

  // Live WS/SSE sync
  useEffect(() => {
    return addRealtimeListener((env: RealtimeEventEnvelope) => {
      if (env.event === 'filters_changed') {
        void queryClient.invalidateQueries({ queryKey: ['moderation-filters'] });
        void queryClient.invalidateQueries({ queryKey: ['mod-lists'] });
        void queryClient.invalidateQueries({ queryKey: ['thread-mutes'] });
      } else if (env.event === 'warning.updated') {
        void queryClient.invalidateQueries({ queryKey: ['moderation-warnings'] });
      }
    });
  }, [addRealtimeListener, queryClient]);

  // @handle lookup for mod list members
  useEffect(() => {
    const q = memberSearch.trim().replace(/^@+/, '');
    if (!q) {
      setMemberMatches([]);
      return;
    }
    const timer = window.setTimeout(async () => {
      const res = await apiFetch<{ accounts?: LookupAccount[] }>(`superset/accounts/lookup?q=${encodeURIComponent(q)}`);
      if (res.ok) {
        setMemberMatches(res.data.accounts ?? []);
      }
    }, 150);
    return () => window.clearTimeout(timer);
  }, [memberSearch]);

  const subscribedSlugSet = useMemo(() => {
    const s = new Set<string>();
    for (const sub of labelersQuery.data?.subscriptions ?? []) {
      if (sub.slug) s.add(sub.slug);
    }
    return s;
  }, [labelersQuery.data?.subscriptions]);

  const subscribedIdSet = useMemo(() => {
    const s = new Set<string>();
    for (const sub of labelersQuery.data?.subscriptions ?? []) {
      s.add(sub.labelerId);
    }
    return s;
  }, [labelersQuery.data?.subscriptions]);

  function addKeywordDraft() {
    const clean = keywordDraft.trim();
    if (!clean) return;
    setFilterKeywords((prev) => {
      if (prev.some((k) => k.keyword.toLowerCase() === clean.toLowerCase() && k.wholeWord === keywordWholeWord)) {
        return prev;
      }
      return [...prev, { keyword: clean, wholeWord: keywordWholeWord }];
    });
    setKeywordDraft('');
  }

  function resetFilterForm() {
    setEditingFilterId(null);
    setFilterTitle('');
    setFilterAction('warn');
    setFilterContexts(['home', 'notifications', 'public', 'thread', 'account']);
    setFilterExpirySec('');
    setFilterKeywords([]);
    setKeywordDraft('');
    setKeywordWholeWord(true);
  }

  async function saveFilter(e: React.FormEvent) {
    e.preventDefault();
    const pendingKw = keywordDraft.trim();
    const effectiveKeywords = pendingKw
      ? [...filterKeywords, { keyword: pendingKw, wholeWord: keywordWholeWord }]
      : filterKeywords;

    if (!filterTitle.trim()) {
      setNotice({ tone: 'danger', text: 'Enter a filter title.' });
      return;
    }
    if (filterContexts.length === 0) {
      setNotice({ tone: 'danger', text: 'Select at least one filter context.' });
      return;
    }

    setBusy(true);
    setNotice(null);
    const body: Record<string, unknown> = {
      ...(editingFilterId ? { id: editingFilterId } : {}),
      title: filterTitle.trim(),
      phrase: effectiveKeywords[0]?.keyword || filterTitle.trim(),
      action: filterAction,
      contexts: filterContexts,
      keywords: effectiveKeywords.length > 0 ? effectiveKeywords : [{ keyword: filterTitle.trim(), wholeWord: false }],
      ...(filterExpirySec ? { expiresInSeconds: Number(filterExpirySec) } : { expiresAt: null }),
    };

    const res = await apiFetch('moderation/filters/upsert', { method: 'POST', body });
    setBusy(false);
    if (!res.ok) {
      setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) });
      return;
    }
    resetFilterForm();
    setNotice({ tone: 'success', text: 'CustomFilter v2 rule saved and synced.' });
    await queryClient.invalidateQueries({ queryKey: ['moderation-filters'] });
    await queryClient.invalidateQueries({ queryKey: ['community-feed'] });
  }

  async function deleteFilter(filterId: string) {
    setBusy(true);
    const res = await apiFetch('moderation/filters/delete', { method: 'POST', body: { filterId } });
    setBusy(false);
    if (!res.ok) {
      setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) });
      return;
    }
    if (editingFilterId === filterId) resetFilterForm();
    setNotice({ tone: 'success', text: 'Custom filter deleted.' });
    await queryClient.invalidateQueries({ queryKey: ['moderation-filters'] });
    await queryClient.invalidateQueries({ queryKey: ['community-feed'] });
  }

  async function toggleLabeler(cat: LabelerCatalogItem, subscribed: boolean) {
    setBusy(true);
    setNotice(null);
    const res = await apiFetch(
      subscribed ? 'moderation/labelers/unsubscribe' : 'moderation/labelers/subscribe',
      { method: 'POST', body: { slug: cat.slug, labelerId: cat.id } },
    );
    setBusy(false);
    if (!res.ok) {
      setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) });
      return;
    }
    setNotice({
      tone: 'success',
      text: subscribed ? `Unsubscribed from ${cat.displayName}.` : `Subscribed to ${cat.displayName}.`,
    });
    await queryClient.invalidateQueries({ queryKey: ['labelers'] });
  }

  async function unsubscribeById(labelerId: string, name: string) {
    setBusy(true);
    const res = await apiFetch('moderation/labelers/unsubscribe', {
      method: 'POST',
      body: { labelerId },
    });
    setBusy(false);
    if (!res.ok) {
      setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) });
      return;
    }
    setNotice({ tone: 'success', text: `Unsubscribed from ${name}.` });
    await queryClient.invalidateQueries({ queryKey: ['labelers'] });
  }

  async function saveModList(e: React.FormEvent) {
    e.preventDefault();
    if (!listTitle.trim()) {
      setNotice({ tone: 'danger', text: 'Enter a moderation list title.' });
      return;
    }
    setBusy(true);
    setNotice(null);
    const res = await apiFetch('moderation/mod-lists/upsert', {
      method: 'POST',
      body: {
        ...(editingListId ? { id: editingListId } : {}),
        title: listTitle.trim(),
        purpose: listPurpose,
        memberAccountIds: listMembers.map((m) => m.accountId),
      },
    });
    setBusy(false);
    if (!res.ok) {
      setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) });
      return;
    }
    setEditingListId(null);
    setListTitle('');
    setListPurpose('mute');
    setListMembers([]);
    setMemberSearch('');
    setNotice({ tone: 'success', text: 'Moderation list saved.' });
    await queryClient.invalidateQueries({ queryKey: ['mod-lists'] });
  }

  async function deleteModList(listId: string) {
    setBusy(true);
    const res = await apiFetch('moderation/mod-lists/delete', { method: 'POST', body: { listId } });
    setBusy(false);
    if (!res.ok) {
      setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) });
      return;
    }
    setNotice({ tone: 'success', text: 'Moderation list deleted.' });
    await queryClient.invalidateQueries({ queryKey: ['mod-lists'] });
  }

  async function unmuteThread(rootPostId: string) {
    setBusy(true);
    const res = await apiFetch('moderation/thread-mutes/toggle', {
      method: 'POST',
      body: { rootPostId, muted: false },
    });
    setBusy(false);
    if (!res.ok) {
      setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) });
      return;
    }
    setNotice({ tone: 'success', text: 'Thread unmuted.' });
    await queryClient.invalidateQueries({ queryKey: ['thread-mutes'] });
  }

  async function submitWarningAppeal(warningId: string) {
    const reason = (appealDrafts[warningId] || '').trim();
    if (reason.length < 5) {
      setNotice({ tone: 'danger', text: 'Appeal reason must be at least 5 characters.' });
      return;
    }
    setBusy(true);
    setNotice(null);
    const res = await apiFetch('moderation/warnings/appeal', {
      method: 'POST',
      body: { warningId, reason },
    });
    setBusy(false);
    if (!res.ok) {
      setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) });
      return;
    }
    setAppealDrafts((prev) => ({ ...prev, [warningId]: '' }));
    setNotice({ tone: 'success', text: 'Appeal submitted for independent governance review.' });
    await queryClient.invalidateQueries({ queryKey: ['moderation-warnings'] });
  }

  if (loading) {
    return (
      <div className="mf-card">
        <Skeleton count={4} label={t('loading')} />
      </div>
    );
  }

  const labelerCount = labelersQuery.data?.count ?? 0;
  const labelerMax = labelersQuery.data?.max ?? 20;
  const labelerPct = Math.min(100, Math.round((labelerCount / Math.max(1, labelerMax)) * 100));

  return (
    <ErrorBoundary>
    <div style={{ maxWidth: 1020, margin: '0 auto' }} className="mf-stack">
      <div className="mf-page-head">
        <div>
          <p className="mf-eyebrow">{c.eyebrow}</p>
          <h1 className="mf-h1">{c.heading}</h1>
          <p className="mf-lead">{c.lead}</p>
        </div>
        <Badge tone={realtimeStatus === 'connected' ? 'success' : 'neutral'}>
          <Radio size={12} aria-hidden="true" /> {t('liveSyncLabel')}: {realtimeStatus}
        </Badge>
      </div>

      {notice && <Alert tone={notice.tone}>{notice.text}</Alert>}

      <Tabs value={activeTab} onValueChange={setActiveTab}>
        <TabsList>
          <TabsTrigger value="filters">
            <Filter size={14} aria-hidden="true" /> {c.tabFilters}
          </TabsTrigger>
          <TabsTrigger value="labelers">
            <Tags size={14} aria-hidden="true" /> {c.tabLabelers} ({labelerCount}/{labelerMax})
          </TabsTrigger>
          <TabsTrigger value="lists">
            <Users size={14} aria-hidden="true" /> {c.tabLists}
          </TabsTrigger>
          <TabsTrigger value="warnings">
            <AlertTriangle size={14} aria-hidden="true" /> {c.tabWarnings}
          </TabsTrigger>
          <TabsTrigger value="domains">
            <Globe size={14} aria-hidden="true" /> {c.tabDomains}
          </TabsTrigger>
        </TabsList>

        {/* Tab 1: Filters v2 */}
        <TabsContent value="filters">
          <div className="mf-stack">
            <form className="mf-card mf-stack" onSubmit={(e) => void saveFilter(e)}>
              <div className="mf-row-between">
                <h2 className="mf-h2" style={{ margin: 0 }}>
                  {editingFilterId ? 'Edit CustomFilter v2 rule' : 'Create CustomFilter v2 rule'}
                </h2>
                {editingFilterId && (
                  <button type="button" className="mf-btn mf-btn-ghost mf-btn-sm" onClick={resetFilterForm}>
                    Cancel edit
                  </button>
                )}
              </div>

              <div className="mf-grid-2">
                <Field htmlFor="flt-title" label="Filter title">
                  <input
                    id="flt-title"
                    className="mf-input"
                    maxLength={256}
                    placeholder="e.g. Spoiler protection"
                    value={filterTitle}
                    onChange={(e) => setFilterTitle(e.target.value)}
                    required
                  />
                </Field>

                <Field htmlFor="flt-action" label="Filter action">
                  <select
                    id="flt-action"
                    className="mf-select"
                    value={filterAction}
                    onChange={(e) => setFilterAction(e.target.value as 'warn' | 'blur' | 'hide')}
                  >
                    <option value="warn">Warn (amber collapsible banner)</option>
                    <option value="blur">Blur (obscure with reveal toggle)</option>
                    <option value="hide">Hide completely</option>
                  </select>
                </Field>
              </div>

              <div className="mf-stack-sm">
                <span className="mf-label">Contexts</span>
                <div className="mf-row" role="group" aria-label="Filter contexts">
                  {CANONICAL_CONTEXTS.map((ctx) => {
                    const checked = filterContexts.includes(ctx.id);
                    return (
                      <label
                        key={ctx.id}
                        htmlFor={`flt-ctx-${ctx.id}`}
                        className="mf-card-subtle"
                        style={{
                          padding: '0.4rem 0.75rem',
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: '0.4rem',
                          cursor: 'pointer',
                        }}
                      >
                        <input
                          id={`flt-ctx-${ctx.id}`}
                          type="checkbox"
                          checked={checked}
                          onChange={() => {
                            setFilterContexts((prev) =>
                              prev.includes(ctx.id) ? prev.filter((c) => c !== ctx.id) : [...prev, ctx.id],
                            );
                          }}
                        />
                        <span>{ctx.label}</span>
                      </label>
                    );
                  })}
                </div>
              </div>

              <div className="mf-grid-2">
                <Field htmlFor="flt-expiry" label="Expiration">
                  <select
                    id="flt-expiry"
                    className="mf-select"
                    value={filterExpirySec}
                    onChange={(e) => setFilterExpirySec(e.target.value)}
                  >
                    {EXPIRY_PRESETS.map((p) => (
                      <option key={p.label} value={p.value}>{p.label}</option>
                    ))}
                  </select>
                </Field>

                <Field htmlFor="flt-keyword-input" label="Add keyword or phrase">
                  <div className="mf-row" style={{ gap: '0.45rem' }}>
                    <input
                      id="flt-keyword-input"
                      className="mf-input"
                      style={{ flex: 1, minWidth: 140 }}
                      placeholder="Keyword to match…"
                      value={keywordDraft}
                      onChange={(e) => setKeywordDraft(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          addKeywordDraft();
                        }
                      }}
                    />
                    <label htmlFor="flt-whole-word" style={{ display: 'inline-flex', alignItems: 'center', gap: '0.3rem', fontSize: '0.84rem' }}>
                      <input
                        id="flt-whole-word"
                        type="checkbox"
                        checked={keywordWholeWord}
                        onChange={(e) => setKeywordWholeWord(e.target.checked)}
                      />
                      <span>Whole word</span>
                    </label>
                    <button type="button" className="mf-btn mf-btn-secondary mf-btn-sm" onClick={addKeywordDraft}>
                      <Plus size={14} aria-hidden="true" />
                      <span>Add</span>
                    </button>
                  </div>
                </Field>
              </div>

              {filterKeywords.length > 0 && (
                <div className="mf-row" style={{ gap: '0.4rem' }}>
                  {filterKeywords.map((kw, idx) => (
                    <span key={`${kw.keyword}-${kw.wholeWord}-${idx}`} className="mf-badge mf-badge-info" style={{ gap: '0.35rem' }}>
                      <span>{kw.keyword} ({kw.wholeWord ? 'whole-word' : 'substring'})</span>
                      <button
                        type="button"
                        aria-label={`Remove keyword ${kw.keyword}`}
                        style={{ background: 'transparent', border: 'none', cursor: 'pointer', color: 'inherit', padding: 0, display: 'inline-flex' }}
                        onClick={() => setFilterKeywords((prev) => prev.filter((_, i) => i !== idx))}
                      >
                        <X size={12} />
                      </button>
                    </span>
                  ))}
                </div>
              )}

              <div>
                <button type="submit" className="mf-btn mf-btn-primary" disabled={busy}>
                  {busy ? 'Saving…' : editingFilterId ? 'Update filter' : 'Save filter'}
                </button>
              </div>
            </form>

            <section className="mf-card mf-stack-sm">
              <h2 className="mf-h2" style={{ margin: 0 }}>Active &amp; saved filters</h2>
              {filtersQuery.isLoading ? (
                <p className="mf-muted">Loading filters…</p>
              ) : (filtersQuery.data ?? []).length === 0 ? (
                <p className="mf-muted" style={{ margin: 0 }}>No custom filters configured yet.</p>
              ) : (
                (filtersQuery.data ?? []).map((f) => (
                  <div key={f.id} className="mf-card-subtle mf-row-between" style={{ alignItems: 'flex-start' }}>
                    <div className="mf-stack-sm" style={{ gap: '0.3rem', minWidth: 0 }}>
                      <div className="mf-row" style={{ gap: '0.45rem' }}>
                        <strong>{f.title || f.phrase}</strong>
                        <Badge tone={f.action === 'hide' ? 'danger' : f.action === 'blur' ? 'info' : 'warning'}>
                          {f.action}
                        </Badge>
                        {f.expiresAt && <Badge tone="neutral">Expires {new Date(f.expiresAt).toLocaleString()}</Badge>}
                      </div>
                      <div className="mf-hint">
                        Contexts: {f.contexts.join(', ')}
                      </div>
                      <div className="mf-row" style={{ gap: '0.35rem' }}>
                        {f.keywords.map((k, idx) => (
                          <Badge key={`${k.keyword}-${idx}`} tone="neutral">
                            {k.keyword}{k.wholeWord ? ' · whole-word' : ''}
                          </Badge>
                        ))}
                      </div>
                    </div>
                    <div className="mf-row" style={{ gap: '0.35rem' }}>
                      <button
                        type="button"
                        className="mf-btn mf-btn-secondary mf-btn-sm"
                        onClick={() => {
                          setEditingFilterId(f.id);
                          setFilterTitle(f.title || f.phrase);
                          setFilterAction(f.action);
                          setFilterContexts(f.contexts);
                          setFilterKeywords(f.keywords.map((k) => ({ keyword: k.keyword, wholeWord: k.wholeWord })));
                          setFilterExpirySec('');
                        }}
                      >
                        Edit
                      </button>
                      <button
                        type="button"
                        className="mf-btn mf-btn-danger mf-btn-sm"
                        disabled={busy}
                        onClick={() => void deleteFilter(f.id)}
                      >
                        <Trash2 size={14} aria-hidden="true" />
                        <span>Delete</span>
                      </button>
                    </div>
                  </div>
                ))
              )}
            </section>
          </div>
        </TabsContent>

        {/* Tab 2: Labelers */}
        <TabsContent value="labelers">
          <div className="mf-stack">
            <section className="mf-card mf-stack-sm">
              <div className="mf-row-between">
                <div>
                  <h2 className="mf-h2" style={{ margin: 0 }}>Labeler subscriptions</h2>
                  <p className="mf-muted" style={{ margin: 0 }}>Subscribe to deterministic local safety labelers (maximum 20 per account).</p>
                </div>
                <Badge tone={labelerCount >= labelerMax ? 'warning' : 'success'} data-testid="labeler-quota-badge">
                  <span data-testid="labeler-quota-meter">{labelerCount} / {labelerMax}</span>
                </Badge>
              </div>
              <div
                aria-label={`Labeler quota ${labelerCount} of ${labelerMax}`}
                role="progressbar"
                aria-valuenow={labelerCount}
                aria-valuemin={0}
                aria-valuemax={labelerMax}
                style={{
                  height: 10,
                  borderRadius: 999,
                  background: 'rgba(29, 29, 31, 0.08)',
                  overflow: 'hidden',
                }}
              >
                <div
                  style={{
                    width: `${labelerPct}%`,
                    height: '100%',
                    background: labelerCount >= labelerMax ? 'var(--mf-accent)' : 'var(--mf-primary)',
                    transition: 'width 0.2s ease',
                  }}
                />
              </div>
            </section>

            <section className="mf-card mf-stack-sm">
              <h2 className="mf-h2" style={{ margin: 0 }}>Available local labelers</h2>
              {labelersQuery.isLoading ? (
                <p className="mf-muted">Loading labelers…</p>
              ) : (
                (labelersQuery.data?.catalog ?? []).map((cat) => {
                  const isSub = subscribedSlugSet.has(cat.slug) || subscribedIdSet.has(cat.id);
                  return (
                    <div key={cat.id} className="mf-card-subtle mf-row-between" style={{ alignItems: 'flex-start' }}>
                      <div style={{ minWidth: 0, flex: 1 }}>
                        <div className="mf-row" style={{ gap: '0.45rem' }}>
                          <strong>{cat.displayName}</strong>
                          <Badge tone="neutral">{cat.slug}</Badge>
                          <Badge tone="info">Default: {cat.defaultAction}</Badge>
                        </div>
                        <p className="mf-muted" style={{ margin: '0.25rem 0 0' }}>{cat.description}</p>
                      </div>
                      <button
                        type="button"
                        className={`mf-btn mf-btn-sm ${isSub ? 'mf-btn-secondary' : 'mf-btn-primary'}`}
                        disabled={busy}
                        onClick={() => void toggleLabeler(cat, isSub)}
                      >
                        {isSub ? 'Unsubscribe' : 'Subscribe'}
                      </button>
                    </div>
                  );
                })
              )}
              {(labelersQuery.data?.subscriptions ?? []).filter((s) => !s.slug).length > 0 && (
                <div className="mf-stack-sm" style={{ marginTop: '0.5rem' }}>
                  <h3 className="mf-h3" style={{ margin: 0 }}>Custom subscriptions</h3>
                  {(labelersQuery.data?.subscriptions ?? [])
                    .filter((s) => !s.slug)
                    .map((sub) => (
                      <div key={sub.labelerId} className="mf-card-subtle mf-row-between">
                        <span><strong>{sub.labelerName}</strong></span>
                        <button
                          type="button"
                          className="mf-btn mf-btn-secondary mf-btn-sm"
                          disabled={busy}
                          onClick={() => void unsubscribeById(sub.labelerId, sub.labelerName)}
                        >
                          Unsubscribe
                        </button>
                      </div>
                    ))}
                </div>
              )}
            </section>
          </div>
        </TabsContent>

        {/* Tab 3: Mod Lists & Thread Mutes */}
        <TabsContent value="lists">
          <div className="mf-stack">
            <form className="mf-card mf-stack" onSubmit={(e) => void saveModList(e)}>
              <h2 className="mf-h2" style={{ margin: 0 }}>
                {editingListId ? 'Edit moderation list' : 'Create moderation list'}
              </h2>
              <div className="mf-grid-2">
                <Field htmlFor="ml-title" label="List title">
                  <input
                    id="ml-title"
                    className="mf-input"
                    minLength={2}
                    maxLength={100}
                    placeholder="e.g. Unverified promo accounts"
                    value={listTitle}
                    onChange={(e) => setListTitle(e.target.value)}
                    required
                  />
                </Field>
                <Field htmlFor="ml-purpose" label="Purpose">
                  <select
                    id="ml-purpose"
                    className="mf-select"
                    value={listPurpose}
                    onChange={(e) => setListPurpose(e.target.value as 'mute' | 'block' | 'curate')}
                  >
                    <option value="mute">Mute (hide notifications &amp; feed posts)</option>
                    <option value="block">Block (strict mutual hide)</option>
                    <option value="curate">Curate (list only)</option>
                  </select>
                </Field>
              </div>

              <Field htmlFor="ml-member-lookup" label="Add members by @handle">
                <input
                  id="ml-member-lookup"
                  className="mf-input"
                  placeholder="Search @handle or stage name…"
                  value={memberSearch}
                  onChange={(e) => setMemberSearch(e.target.value)}
                />
              </Field>
              {memberMatches.length > 0 && (
                <div className="mf-stack-sm">
                  {memberMatches.slice(0, 5).map((acc) => (
                    <div key={acc.accountId} className="mf-card-subtle mf-row-between" style={{ padding: '0.45rem 0.75rem' }}>
                      <span>
                        <strong>{acc.stageName || (acc.handle ? `@${acc.handle}` : 'Creator')}</strong>
                        {acc.handle && <span className="mf-muted" style={{ marginLeft: '0.4rem' }}>@{acc.handle}</span>}
                      </span>
                      <button
                        type="button"
                        className="mf-btn mf-btn-secondary mf-btn-sm"
                        onClick={() => {
                          setListMembers((prev) =>
                            prev.some((m) => m.accountId === acc.accountId) ? prev : [...prev, acc],
                          );
                          setMemberSearch('');
                          setMemberMatches([]);
                        }}
                      >
                        Add member
                      </button>
                    </div>
                  ))}
                </div>
              )}

              {listMembers.length > 0 && (
                <div className="mf-row" style={{ gap: '0.4rem' }}>
                  {listMembers.map((m) => (
                    <span key={m.accountId} className="mf-badge mf-badge-neutral" style={{ gap: '0.3rem' }}>
                      <span>{m.handle ? `@${m.handle}` : m.stageName || 'Member'}</span>
                      <button
                        type="button"
                        aria-label={`Remove ${m.handle ? `@${m.handle}` : 'member'}`}
                        style={{ background: 'transparent', border: 'none', cursor: 'pointer', color: 'inherit', padding: 0, display: 'inline-flex' }}
                        onClick={() => setListMembers((prev) => prev.filter((x) => x.accountId !== m.accountId))}
                      >
                        <X size={12} />
                      </button>
                    </span>
                  ))}
                </div>
              )}

              <div className="mf-row">
                <button type="submit" className="mf-btn mf-btn-primary" disabled={busy}>
                  {editingListId ? 'Update list' : 'Save moderation list'}
                </button>
                {editingListId && (
                  <button
                    type="button"
                    className="mf-btn mf-btn-ghost"
                    onClick={() => {
                      setEditingListId(null);
                      setListTitle('');
                      setListMembers([]);
                    }}
                  >
                    Cancel
                  </button>
                )}
              </div>
            </form>

            <section className="mf-card mf-stack-sm">
              <h2 className="mf-h2" style={{ margin: 0 }}>Your moderation lists</h2>
              {(modListsQuery.data ?? []).length === 0 ? (
                <p className="mf-muted" style={{ margin: 0 }}>No moderation lists created yet.</p>
              ) : (
                (modListsQuery.data ?? []).map((list) => (
                  <div key={list.id} className="mf-card-subtle mf-row-between" style={{ alignItems: 'flex-start' }}>
                    <div className="mf-stack-sm" style={{ gap: '0.25rem' }}>
                      <div className="mf-row" style={{ gap: '0.45rem' }}>
                        <strong>{list.title}</strong>
                        <Badge tone={list.purpose === 'block' ? 'danger' : 'info'}>{list.purpose}</Badge>
                        <Badge tone="neutral">{list.members.length} members</Badge>
                      </div>
                      {list.members.length > 0 && (
                        <div className="mf-hint">
                          {list.members.map((m) => (m.handle ? `@${m.handle}` : m.stageName || 'Member')).join(', ')}
                        </div>
                      )}
                    </div>
                    <div className="mf-row" style={{ gap: '0.35rem' }}>
                      <button
                        type="button"
                        className="mf-btn mf-btn-secondary mf-btn-sm"
                        onClick={() => {
                          setEditingListId(list.id);
                          setListTitle(list.title);
                          setListPurpose(list.purpose);
                          setListMembers(list.members);
                        }}
                      >
                        Edit
                      </button>
                      <button
                        type="button"
                        className="mf-btn mf-btn-danger mf-btn-sm"
                        disabled={busy}
                        onClick={() => void deleteModList(list.id)}
                      >
                        Delete
                      </button>
                    </div>
                  </div>
                ))
              )}
            </section>

            <section className="mf-card mf-stack-sm">
              <h2 className="mf-h2" style={{ margin: 0 }}>
                <Volume2 size={17} style={{ verticalAlign: '-3px', marginRight: 6 }} />
                Muted conversation threads
              </h2>
              {(threadMutesQuery.data ?? []).length === 0 ? (
                <p className="mf-muted" style={{ margin: 0 }}>No muted threads.</p>
              ) : (
                (threadMutesQuery.data ?? []).map((tm) => (
                  <div key={tm.rootPostId} className="mf-card-subtle mf-row-between">
                    <div style={{ minWidth: 0, flex: 1 }}>
                      <strong>{tm.postTitle || 'Muted thread'}</strong>
                      {tm.postSnippet && <div className="mf-muted">{tm.postSnippet}</div>}
                      <div className="mf-hint">Muted {new Date(tm.mutedAt).toLocaleString()}</div>
                    </div>
                    <button
                      type="button"
                      className="mf-btn mf-btn-secondary mf-btn-sm"
                      disabled={busy}
                      onClick={() => void unmuteThread(tm.rootPostId)}
                    >
                      Unmute
                    </button>
                  </div>
                ))
              )}
            </section>
          </div>
        </TabsContent>

        {/* Tab 4: Warnings & Appeals */}
        <TabsContent value="warnings">
          <section className="mf-card mf-stack-sm">
            <div className="mf-row-between">
              <div>
                <h2 className="mf-h2" style={{ margin: 0 }}>Reversible account warnings (ADR-018)</h2>
                <p className="mf-muted" style={{ margin: 0 }}>Warnings are time-bounded and reversible. Appeals are reviewed by an independent governance reviewer.</p>
              </div>
              <Badge tone="info"><Shield size={12} /> Reversible</Badge>
            </div>
            {warningsQuery.isLoading ? (
              <p className="mf-muted">Loading warnings…</p>
            ) : (warningsQuery.data ?? []).length === 0 ? (
              <p className="mf-muted" style={{ margin: 0 }}>No account warnings on your record.</p>
            ) : (
              (warningsQuery.data ?? []).map((w) => (
                <div key={w.id} className="mf-card-subtle mf-stack-sm">
                  <div className="mf-row-between">
                    <div className="mf-row" style={{ gap: '0.45rem' }}>
                      <Badge tone={w.severity === 'FREEZE' ? 'danger' : w.severity === 'NONE' ? 'neutral' : 'warning'}>
                        {w.severity}
                      </Badge>
                      <Badge tone={w.status === 'OVERRULED' ? 'success' : w.status === 'APPEALED' ? 'info' : 'warning'}>
                        {w.status}
                      </Badge>
                      {w.reversible && <Badge tone="success">Reversible</Badge>}
                    </div>
                    <span className="mf-hint">{new Date(w.createdAt).toLocaleString()}</span>
                  </div>
                  <p style={{ margin: 0 }}>{w.reason}</p>
                  {w.expiresAt && <div className="mf-hint">Expires: {new Date(w.expiresAt).toLocaleString()}</div>}
                  {w.appealReason && (
                    <div className="mf-card" style={{ padding: '0.65rem 0.85rem' }}>
                      <strong>Your appeal:</strong> {w.appealReason}
                      {w.appealDecision && (
                        <div className="mf-hint" style={{ marginTop: '0.25rem' }}>
                          Decision: <strong>{w.appealDecision}</strong>
                          {w.appealReviewNote ? ` — ${w.appealReviewNote}` : ''}
                        </div>
                      )}
                    </div>
                  )}
                  {w.status === 'ACTIVE' && (
                    <div className="mf-stack-sm">
                      <Field htmlFor={`appeal-reason-${w.id}`} label="Appeal explanation">
                        <textarea
                          id={`appeal-reason-${w.id}`}
                          className="mf-textarea"
                          minLength={5}
                          maxLength={1000}
                          placeholder="Explain why this warning should be reversed…"
                          value={appealDrafts[w.id] ?? ''}
                          onChange={(e) => setAppealDrafts((prev) => ({ ...prev, [w.id]: e.target.value }))}
                        />
                      </Field>
                      <div>
                        <button
                          type="button"
                          className="mf-btn mf-btn-primary mf-btn-sm"
                          disabled={busy}
                          onClick={() => void submitWarningAppeal(w.id)}
                        >
                          Submit appeal
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              ))
            )}
          </section>
        </TabsContent>

        {/* Tab 5: Domain Blocks (obfuscated/redacted view) */}
        <TabsContent value="domains">
          <section className="mf-card mf-stack-sm">
            <div className="mf-row-between">
              <div>
                <h2 className="mf-h2" style={{ margin: 0 }}>Blocked &amp; silenced domains</h2>
                <p className="mf-muted" style={{ margin: 0 }}>Public transparency list. Obfuscated domains redact middle characters and omit internal moderator notes.</p>
              </div>
              <Badge tone="neutral"><Eye size={12} /> Redacted view</Badge>
            </div>
            {domainBlocksQuery.isLoading ? (
              <Skeleton count={2} label={t('loading')} />
            ) : (domainBlocksQuery.data ?? []).length === 0 ? (
              <EmptyState title={t('emptyTitle')} body="No domain blocks published." />
            ) : (
              (domainBlocksQuery.data ?? []).map((b, idx) => (
                <div key={`${b.publicDomain}-${idx}`} className="mf-card-subtle mf-row-between" style={{ alignItems: 'flex-start' }}>
                  <div className="mf-stack-sm" style={{ gap: '0.2rem' }}>
                    <div className="mf-row" style={{ gap: '0.45rem' }}>
                      <code className="mf-mono" style={{ fontWeight: 700 }}>{b.publicDomain || b.domain}</code>
                      <Badge tone={b.severity === 'suspend' ? 'danger' : 'warning'}>{b.severity}</Badge>
                      {b.rejectMedia && <Badge tone="neutral">Media rejected</Badge>}
                      {b.rejectReports && <Badge tone="neutral">Reports rejected</Badge>}
                    </div>
                    <div className="mf-muted">{b.reason}</div>
                    {b.publicComment && <div className="mf-hint">{b.publicComment}</div>}
                  </div>
                </div>
              ))
            )}
          </section>
        </TabsContent>
      </Tabs>
    </div>
    </ErrorBoundary>
  );
}

