'use client';

import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  Flag,
  Globe,
  Radio,
  RefreshCw,
  Scale,
  Search,
  Send,
  Shield,
  Trash2,
  Upload,
  Webhook,
  X,
} from 'lucide-react';
import Link from 'next/link';
import { useEffect, useMemo, useState } from 'react';
import {
  Alert,
  Badge,
  Disclosure,
  ErrorBoundary,
  Field,
  Skeleton,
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

import { type CapInfo, type FlagRow, type WarningRow, type DomainBlockRow, type RetentionPolicyRow, type ComplianceJobRow, type WebhookRow, type WebhookDeliveryRow, type LookupAccount, type ClassifyResult, parsePromMetrics, ADMIN_MOD_COPY } from './copy-and-types';

export function AdminModerationWorkspace() {
  const { account, loading, realtimeStatus, addRealtimeListener } = useAuth();
  const { locale, t } = useI18n();
  const c = ADMIN_MOD_COPY[locale];
  const queryClient = useQueryClient();
  const accountId = account?.accountId ?? 'anon';

  const [tab, setTab] = useState('flags');
  const [notice, setNotice] = useState<{ tone: 'info' | 'success' | 'warning' | 'danger'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  // Classifier preview
  const [clsType, setClsType] = useState<'POST' | 'ARTICLE' | 'COMMENT' | 'PROFILE'>('POST');
  const [clsTitle, setClsTitle] = useState('');
  const [clsBody, setClsBody] = useState('');
  const [clsTags, setClsTags] = useState('cinematography');
  const [clsResult, setClsResult] = useState<ClassifyResult | null>(null);

  // Flag decision note
  const [flagNotes, setFlagNotes] = useState<Record<string, string>>({});

  // Warning issue (@handle picker — zero raw-UUID inputs!)
  const [warnHandleQuery, setWarnHandleQuery] = useState('');
  const [warnLookupResults, setWarnLookupResults] = useState<LookupAccount[]>([]);
  const [warnSelected, setWarnSelected] = useState<LookupAccount | null>(null);
  const [warnSeverity, setWarnSeverity] = useState<'LIMITED' | 'TEMPORARY_HOLD' | 'FREEZE' | 'NONE'>('LIMITED');
  const [warnReason, setWarnReason] = useState('');
  const [warnExpiryHours, setWarnExpiryHours] = useState('24');
  const [appealNotes, setAppealNotes] = useState<Record<string, string>>({});

  // Domain block form & CSV
  const [dbDomain, setDbDomain] = useState('');
  const [dbSeverity, setDbSeverity] = useState<'silence' | 'suspend' | 'noop'>('silence');
  const [dbReason, setDbReason] = useState('');
  const [dbRejectMedia, setDbRejectMedia] = useState(false);
  const [dbRejectReports, setDbRejectReports] = useState(false);
  const [dbObfuscate, setDbObfuscate] = useState(false);
  const [dbPublicComment, setDbPublicComment] = useState('');
  const [dbPrivateComment, setDbPrivateComment] = useState('');
  const [csvImportText, setCsvImportText] = useState('');

  // Retention & compliance
  const [retScope, setRetScope] = useState<'global' | 'channel' | 'moderation'>('global');
  const [retName, setRetName] = useState('Global Retention Policy');
  const [retDays, setRetDays] = useState('365');
  const [retEnabled, setRetEnabled] = useState(true);
  const [compScope, setCompScope] = useState<'audit_csv' | 'moderation_report' | 'account_archive'>('audit_csv');
  const [compFormat, setCompFormat] = useState<'csv' | 'json'>('csv');
  const [compKeywords, setCompKeywords] = useState('');

  // Outbound webhooks
  const [whName, setWhName] = useState('Moderation SIEM');
  const [whUrl, setWhUrl] = useState('');
  const [whEvents, setWhEvents] = useState('moderation.flag,warning.issued');
  const [whSecret, setWhSecret] = useState('');
  const [oneTimeSecret, setOneTimeSecret] = useState<string | null>(null);

  const capsQuery = useQuery<CapInfo | null>({
    queryKey: ['governance-capabilities', accountId],
    enabled: Boolean(account?.accountId),
    queryFn: async () => {
      const res = await apiFetch<CapInfo>('governance/capabilities');
      return res.ok ? res.data : null;
    },
  });

  const hasPriv = Boolean(capsQuery.data?.hasFreshMfa && capsQuery.data.capabilities.includes('governance'));

  const flagsQuery = useQuery<FlagRow[]>({
    queryKey: ['moderation-flags', accountId, hasPriv],
    enabled: Boolean(account?.accountId) && hasPriv,
    queryFn: async () => {
      const res = await apiFetch<{ flags?: FlagRow[] }>('moderation/flags?scope=all');
      if (!res.ok) throw new Error(formatApiError(res.error, res.status));
      return res.data.flags ?? [];
    },
  });

  const warningsQuery = useQuery<WarningRow[]>({
    queryKey: ['moderation-warnings', accountId, hasPriv],
    enabled: Boolean(account?.accountId) && hasPriv,
    queryFn: async () => {
      const res = await apiFetch<{ warnings?: WarningRow[] }>('moderation/warnings');
      if (!res.ok) throw new Error(formatApiError(res.error, res.status));
      return res.data.warnings ?? [];
    },
  });

  const domainBlocksQuery = useQuery<DomainBlockRow[]>({
    queryKey: ['domain-blocks', accountId, hasPriv],
    enabled: Boolean(account?.accountId),
    queryFn: async () => {
      const res = await apiFetch<{ blocks?: DomainBlockRow[] }>('moderation/domain-blocks');
      if (!res.ok) throw new Error(formatApiError(res.error, res.status));
      return res.data.blocks ?? [];
    },
  });

  const retentionQuery = useQuery<RetentionPolicyRow[]>({
    queryKey: ['retention-policies', accountId, hasPriv],
    enabled: Boolean(account?.accountId) && hasPriv,
    queryFn: async () => {
      const res = await apiFetch<{ policies?: RetentionPolicyRow[] }>('moderation/retention');
      if (!res.ok) throw new Error(formatApiError(res.error, res.status));
      return res.data.policies ?? [];
    },
  });

  const complianceQuery = useQuery<ComplianceJobRow[]>({
    queryKey: ['compliance-jobs', accountId, hasPriv],
    enabled: Boolean(account?.accountId) && hasPriv,
    queryFn: async () => {
      const res = await apiFetch<{ jobs?: ComplianceJobRow[] }>('moderation/compliance/jobs');
      if (!res.ok) throw new Error(formatApiError(res.error, res.status));
      return res.data.jobs ?? [];
    },
  });

  const webhooksQuery = useQuery<{ webhooks: WebhookRow[]; deliveries: WebhookDeliveryRow[] }>({
    queryKey: ['webhooks', accountId],
    enabled: Boolean(account?.accountId),
    queryFn: async () => {
      const res = await apiFetch<{ webhooks?: WebhookRow[]; deliveries?: WebhookDeliveryRow[] }>('moderation/webhooks');
      if (!res.ok) throw new Error(formatApiError(res.error, res.status));
      return {
        webhooks: res.data.webhooks ?? [],
        deliveries: res.data.deliveries ?? [],
      };
    },
  });

  const metricsQuery = useQuery<string>({
    queryKey: ['moderation-metrics', accountId],
    enabled: Boolean(account?.accountId),
    queryFn: async () => {
      const res = await fetch('/api/proxy/moderation/metrics', {
        cache: 'no-store',
        credentials: 'same-origin',
        headers: { 'x-mf-csrf': '1' },
      });
      if (!res.ok) throw new Error(`HTTP_${res.status}`);
      return res.text();
    },
  });

  useEffect(() => {
    return addRealtimeListener((env: RealtimeEventEnvelope) => {
      if (env.event === 'content_flag.updated') {
        void queryClient.invalidateQueries({ queryKey: ['moderation-flags'] });
      } else if (env.event === 'warning.updated') {
        void queryClient.invalidateQueries({ queryKey: ['moderation-warnings'] });
      } else if (env.event === 'compliance_job.updated') {
        void queryClient.invalidateQueries({ queryKey: ['compliance-jobs'] });
      }
    });
  }, [addRealtimeListener, queryClient]);

  useEffect(() => {
    const q = warnHandleQuery.trim().replace(/^@+/, '');
    if (!q || warnSelected) {
      setWarnLookupResults([]);
      return;
    }
    const timer = window.setTimeout(async () => {
      const res = await apiFetch<{ accounts?: LookupAccount[] }>(`superset/accounts/lookup?q=${encodeURIComponent(q)}`);
      if (res.ok) {
        setWarnLookupResults((res.data.accounts ?? []).filter((a) => a.accountId !== account?.accountId));
      }
    }, 150);
    return () => window.clearTimeout(timer);
  }, [warnHandleQuery, warnSelected, account?.accountId]);

  const parsedMetrics = useMemo(() => parsePromMetrics(metricsQuery.data ?? ''), [metricsQuery.data]);

  async function runClassifier(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    const res = await apiFetch<ClassifyResult>('moderation/classify', {
      method: 'POST',
      body: {
        targetType: clsType,
        title: clsTitle,
        name: clsTitle,
        body: clsBody,
        summary: clsBody,
        tags: clsTags.split(',').map((t) => t.trim()).filter(Boolean),
      },
    });
    setBusy(false);
    if (!res.ok) {
      setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) });
      return;
    }
    setClsResult(res.data);
  }

  async function decideFlag(flagId: string, decision: 'ASSIGNED' | 'REMOVED' | 'RETAINED' | 'DISMISSED') {
    setBusy(true);
    setNotice(null);
    const res = await apiFetch('moderation/flags/decide', {
      method: 'POST',
      body: { flagId, decision, note: (flagNotes[flagId] ?? '').trim() },
    });
    setBusy(false);
    if (!res.ok) {
      setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) });
      return;
    }
    setNotice({ tone: 'success', text: `Flag updated to ${decision}.` });
    await queryClient.invalidateQueries({ queryKey: ['moderation-flags'] });
  }

  async function issueWarning(e: React.FormEvent) {
    e.preventDefault();
    const targetHandle = warnSelected?.handle || warnHandleQuery.trim().replace(/^@+/, '');
    if (!warnSelected && !targetHandle) {
      setNotice({ tone: 'danger', text: 'Select a creator @handle to warn.' });
      return;
    }
    setBusy(true);
    setNotice(null);
    const res = await apiFetch('moderation/warnings/issue', {
      method: 'POST',
      body: {
        ...(warnSelected ? { accountId: warnSelected.accountId } : { handle: targetHandle }),
        severity: warnSeverity,
        reason: warnReason.trim(),
        expiresInHours: warnExpiryHours ? Number(warnExpiryHours) : undefined,
      },
    });
    setBusy(false);
    if (!res.ok) {
      setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) });
      return;
    }
    setWarnSelected(null);
    setWarnHandleQuery('');
    setWarnReason('');
    setNotice({ tone: 'success', text: 'Reversible ADR-018 warning issued.' });
    await queryClient.invalidateQueries({ queryKey: ['moderation-warnings'] });
  }

  async function decideAppeal(warningId: string, decision: 'UPHELD' | 'REVERSED') {
    setBusy(true);
    setNotice(null);
    const res = await apiFetch('moderation/warnings/appeal/decide', {
      method: 'POST',
      body: { warningId, decision, note: (appealNotes[warningId] ?? '').trim() },
    });
    setBusy(false);
    if (!res.ok) {
      setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) });
      return;
    }
    setNotice({
      tone: 'success',
      text: decision === 'REVERSED' ? 'Appeal reversed; warning overruled.' : 'Appeal upheld.',
    });
    await queryClient.invalidateQueries({ queryKey: ['moderation-warnings'] });
  }

  async function saveDomainBlock(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setNotice(null);
    const res = await apiFetch('moderation/domain-blocks/upsert', {
      method: 'POST',
      body: {
        domain: dbDomain.trim(),
        severity: dbSeverity,
        reason: dbReason.trim(),
        rejectMedia: dbRejectMedia,
        rejectReports: dbRejectReports,
        obfuscate: dbObfuscate,
        publicComment: dbPublicComment.trim(),
        privateComment: dbPrivateComment.trim(),
      },
    });
    setBusy(false);
    if (!res.ok) {
      setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) });
      return;
    }
    setDbDomain('');
    setDbReason('');
    setDbPublicComment('');
    setDbPrivateComment('');
    setNotice({ tone: 'success', text: 'Domain block saved.' });
    await queryClient.invalidateQueries({ queryKey: ['domain-blocks'] });
  }

  async function deleteDomainBlock(domain: string) {
    setBusy(true);
    const res = await apiFetch('moderation/domain-blocks/delete', { method: 'POST', body: { domain } });
    setBusy(false);
    if (!res.ok) {
      setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) });
      return;
    }
    setNotice({ tone: 'success', text: `Deleted domain block for ${domain}.` });
    await queryClient.invalidateQueries({ queryKey: ['domain-blocks'] });
  }

  async function importDomainCsv(e: React.FormEvent) {
    e.preventDefault();
    if (!csvImportText.trim()) return;
    setBusy(true);
    setNotice(null);
    const res = await apiFetch<{ importedCount?: number }>('moderation/domain-blocks/import.csv', {
      method: 'POST',
      body: { csv: csvImportText },
    });
    setBusy(false);
    if (!res.ok) {
      setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) });
      return;
    }
    setCsvImportText('');
    setNotice({ tone: 'success', text: `Imported ${res.data.importedCount ?? 0} domain block(s).` });
    await queryClient.invalidateQueries({ queryKey: ['domain-blocks'] });
  }

  async function saveRetention(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setNotice(null);
    const res = await apiFetch('moderation/retention/upsert', {
      method: 'POST',
      body: {
        scopeType: retScope,
        displayName: retName.trim(),
        retentionDays: Number(retDays),
        enabled: retEnabled,
      },
    });
    setBusy(false);
    if (!res.ok) {
      setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) });
      return;
    }
    setNotice({ tone: 'success', text: 'Data retention policy updated.' });
    await queryClient.invalidateQueries({ queryKey: ['retention-policies'] });
  }

  async function createComplianceJob(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setNotice(null);
    const res = await apiFetch('moderation/compliance/jobs/create', {
      method: 'POST',
      body: {
        scope: compScope,
        format: compFormat,
        keywords: compKeywords.trim(),
      },
    });
    setBusy(false);
    if (!res.ok) {
      setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) });
      return;
    }
    setCompKeywords('');
    setNotice({ tone: 'success', text: 'Compliance export job queued.' });
    await queryClient.invalidateQueries({ queryKey: ['compliance-jobs'] });
  }

  async function saveWebhook(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setNotice(null);
    setOneTimeSecret(null);
    const eventTypes = whEvents.split(',').map((s) => s.trim()).filter(Boolean);
    const res = await apiFetch<{ webhook?: WebhookRow; secret?: string }>('moderation/webhooks/upsert', {
      method: 'POST',
      body: {
        name: whName.trim(),
        targetUrl: whUrl.trim(),
        eventTypes,
        ...(whSecret.trim() ? { secret: whSecret.trim() } : {}),
      },
    });
    setBusy(false);
    if (!res.ok) {
      setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) });
      return;
    }
    if (res.data.secret) {
      setOneTimeSecret(res.data.secret);
    }
    setWhUrl('');
    setWhSecret('');
    setNotice({ tone: 'success', text: 'Outbound webhook saved.' });
    await queryClient.invalidateQueries({ queryKey: ['webhooks'] });
  }

  async function testWebhook(webhookId: string) {
    setBusy(true);
    setNotice(null);
    const res = await apiFetch('moderation/webhooks/test', {
      method: 'POST',
      body: { webhookId },
    });
    setBusy(false);
    if (!res.ok) {
      setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) });
      return;
    }
    setNotice({ tone: 'success', text: 'Signed test webhook delivery queued.' });
    await queryClient.invalidateQueries({ queryKey: ['webhooks'] });
  }

  async function deleteWebhook(webhookId: string) {
    setBusy(true);
    const res = await apiFetch('moderation/webhooks/delete', {
      method: 'POST',
      body: { webhookId },
    });
    setBusy(false);
    if (!res.ok) {
      setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) });
      return;
    }
    setNotice({ tone: 'success', text: 'Outbound webhook deleted.' });
    await queryClient.invalidateQueries({ queryKey: ['webhooks'] });
  }

  if (loading) {
    return (
      <div className="mf-card">
        <Skeleton count={4} label={t('loading')} />
      </div>
    );
  }

  return (
    <ErrorBoundary>
    <div style={{ maxWidth: 1080, margin: '0 auto' }} className="mf-stack">
      <div className="mf-page-head">
        <div>
          <p className="mf-eyebrow">{c.eyebrow}</p>
          <h1 className="mf-h1">{c.heading}</h1>
          <p className="mf-lead">{c.lead}</p>
        </div>
        <div className="mf-row" style={{ gap: '0.45rem' }}>
          <Badge tone={realtimeStatus === 'connected' ? 'success' : 'neutral'}>
            <Radio size={12} aria-hidden="true" /> {locale === 'en' ? `Realtime: ${realtimeStatus}` : `${t('liveSyncLabel')}: ${realtimeStatus}`}
          </Badge>
          <Link href="/admin/governance" className="mf-btn mf-btn-secondary mf-btn-sm">{c.govConsole}</Link>
          <Link href="/settings/security" className="mf-btn mf-btn-secondary mf-btn-sm">{c.secMfa}</Link>
        </div>
      </div>

      {notice && <Alert tone={notice.tone}>{notice.text}</Alert>}

      <Alert tone={hasPriv ? 'success' : 'warning'}>
        {hasPriv
          ? `${c.govGrantActivePrefix} (${capsQuery.data?.capabilities.join(', ')}).`
          : `${c.govGrantMissingPrefix} (MFA: ${capsQuery.data?.hasFreshMfa ? 'fresh' : 'missing'}, grants: ${capsQuery.data?.capabilities.join(', ') || 'none'}).`}
      </Alert>

      <Tabs value={tab} onValueChange={setTab}>
        <TabsList>
          <TabsTrigger value="flags"><Flag size={14} aria-hidden="true" /> {c.tabFlags}</TabsTrigger>
          <TabsTrigger value="warnings"><Scale size={14} aria-hidden="true" /> {c.tabWarnings}</TabsTrigger>
          <TabsTrigger value="domains"><Globe size={14} aria-hidden="true" /> {c.tabDomains}</TabsTrigger>
          <TabsTrigger value="compliance"><FileSpreadsheet size={14} aria-hidden="true" /> {c.tabCompliance}</TabsTrigger>
          <TabsTrigger value="webhooks"><Webhook size={14} aria-hidden="true" /> {c.tabWebhooks}</TabsTrigger>
          <TabsTrigger value="metrics"><Activity size={14} aria-hidden="true" /> {c.tabMetrics}</TabsTrigger>
        </TabsList>

        {/* Tab 1: Flagging Queue & Local Classifier */}
        <TabsContent value="flags">
          <div className="mf-stack">
            <form className="mf-card mf-stack-sm" onSubmit={(e) => void runClassifier(e)}>
              <div className="mf-row-between">
                <h2 className="mf-h2" style={{ margin: 0 }}>
                  <Shield size={17} style={{ verticalAlign: '-3px', marginRight: 6 }} />
                  {c.classifierHeading}
                </h2>
                <Badge tone="info">{c.zeroAiBadge}</Badge>
              </div>
              <div className="mf-grid-3">
                <Field htmlFor="cls-type" label={c.targetTypeLabel}>
                  <select
                    id="cls-type"
                    className="mf-select"
                    value={clsType}
                    onChange={(e) => setClsType(e.target.value as 'POST' | 'ARTICLE' | 'COMMENT' | 'PROFILE')}
                  >
                    <option value="POST">{c.optPost}</option>
                    <option value="ARTICLE">{c.optArticle}</option>
                    <option value="COMMENT">{c.optComment}</option>
                    <option value="PROFILE">{c.optProfile}</option>
                  </select>
                </Field>
                <Field htmlFor="cls-title" label={c.titleOrNameLabel}>
                  <input id="cls-title" className="mf-input" value={clsTitle} onChange={(e) => setClsTitle(e.target.value)} />
                </Field>
                <Field htmlFor="cls-tags" label={c.tagsCommaLabel}>
                  <input id="cls-tags" className="mf-input" value={clsTags} onChange={(e) => setClsTags(e.target.value)} />
                </Field>
              </div>
              <Field htmlFor="cls-body" label={c.contentSummaryLabel}>
                <textarea id="cls-body" className="mf-textarea" value={clsBody} onChange={(e) => setClsBody(e.target.value)} />
              </Field>
              <div>
                <button type="submit" className="mf-btn mf-btn-secondary mf-btn-sm" disabled={busy}>
                  {c.runClassifierBtn}
                </button>
              </div>
              {clsResult && (
                <div className="mf-card-subtle mf-stack-sm" data-testid="classifier-preview-result">
                  <div className="mf-row" style={{ gap: '0.45rem' }}>
                    <Badge tone={clsResult.suggestedSeverity === 'NONE' ? 'success' : 'warning'}>{clsResult.label}</Badge>
                    <Badge tone="info">{c.scorePrefix} {clsResult.compellingnessScore}</Badge>
                    <Badge tone="neutral">{c.suggestedPrefix} {clsResult.suggestedSeverity}</Badge>
                    <Badge tone="success">{clsResult.engine}</Badge>
                  </div>
                </div>
              )}
            </form>

            <section className="mf-card mf-stack-sm">
              <div className="mf-row-between">
                <h2 className="mf-h2" style={{ margin: 0 }}>{c.queueHeading}</h2>
                <button type="button" className="mf-btn mf-btn-secondary mf-btn-sm" onClick={() => void flagsQuery.refetch()}>
                  <RefreshCw size={14} aria-hidden="true" /> {c.refreshBtn}
                </button>
              </div>
              {!hasPriv ? (
                <p className="mf-muted" style={{ margin: 0 }}>{c.verifyMfaFlagsMsg}</p>
              ) : flagsQuery.isLoading ? (
                <p className="mf-muted">{c.loadingFlagsMsg}</p>
              ) : (flagsQuery.data ?? []).length === 0 ? (
                <p className="mf-muted" style={{ margin: 0 }}>{c.noFlagsMsg}</p>
              ) : (
                (flagsQuery.data ?? []).map((f) => (
                  <div key={f.id} className="mf-card-subtle mf-stack-sm">
                    <div className="mf-row-between">
                      <div className="mf-row" style={{ gap: '0.45rem' }}>
                        <Badge tone="neutral">{f.targetType}</Badge>
                        <Badge tone="warning">{f.reason}</Badge>
                        <Badge tone={f.status === 'PENDING' ? 'info' : f.status === 'REMOVED' ? 'danger' : 'success'}>{f.status}</Badge>
                        {f.classifierLabel && <Badge tone="neutral">Heuristic: {f.classifierLabel}</Badge>}
                      </div>
                      <span className="mf-hint">
                        {f.reporterHandle ? `${c.reportedByPrefix} @${f.reporterHandle} · ` : ''}
                        {new Date(f.createdAt).toLocaleString()}
                      </span>
                    </div>
                    {f.comment && <p style={{ margin: 0 }}>{f.comment}</p>}
                    <div className="mf-row" style={{ gap: '0.45rem' }}>
                      <label htmlFor={`flag-note-${f.id}`} className="mf-sr-only">{c.decisionNoteLabel}</label>
                      <input
                        id={`flag-note-${f.id}`}
                        className="mf-input"
                        style={{ flex: 1, minWidth: 160 }}
                        placeholder={c.decisionNotePlaceholder}
                        value={flagNotes[f.id] ?? ''}
                        onChange={(e) => setFlagNotes((prev) => ({ ...prev, [f.id]: e.target.value }))}
                      />
                      <button type="button" className="mf-btn mf-btn-danger mf-btn-sm" disabled={busy || !hasPriv} onClick={() => void decideFlag(f.id, 'REMOVED')}>
                        {c.removeBtn}
                      </button>
                      <button type="button" className="mf-btn mf-btn-primary mf-btn-sm" disabled={busy || !hasPriv} onClick={() => void decideFlag(f.id, 'RETAINED')}>
                        {c.retainBtn}
                      </button>
                      <button type="button" className="mf-btn mf-btn-secondary mf-btn-sm" disabled={busy || !hasPriv} onClick={() => void decideFlag(f.id, 'DISMISSED')}>
                        {c.dismissBtn}
                      </button>
                    </div>
                  </div>
                ))
              )}
            </section>
          </div>
        </TabsContent>

        {/* Tab 2: Warnings & Independent Appeals */}
        <TabsContent value="warnings">
          <div className="mf-stack">
            <form className="mf-card mf-stack" onSubmit={(e) => void issueWarning(e)}>
              <h2 className="mf-h2" style={{ margin: 0 }}>
                <AlertTriangle size={17} style={{ verticalAlign: '-3px', marginRight: 6 }} />
                {c.issueWarningHeading}
              </h2>

              <Field htmlFor="warn-handle-search" label={c.targetHandleLabel}>
                {warnSelected ? (
                  <div className="mf-card-subtle mf-row-between" style={{ padding: '0.5rem 0.75rem' }}>
                    <span>
                      <strong>{warnSelected.stageName || `@${warnSelected.handle ?? 'creator'}`}</strong>
                      {warnSelected.handle && <span className="mf-muted" style={{ marginLeft: '0.4rem' }}>@{warnSelected.handle}</span>}
                    </span>
                    <button
                      type="button"
                      className="mf-btn mf-btn-ghost mf-btn-sm"
                      onClick={() => {
                        setWarnSelected(null);
                        setWarnHandleQuery('');
                      }}
                    >
                      <X size={14} /> {c.changeBtn}
                    </button>
                  </div>
                ) : (
                  <div className="mf-stack-sm">
                    <div className="mf-row" style={{ gap: '0.4rem' }}>
                      <Search size={15} className="mf-muted" aria-hidden="true" />
                      <input
                        id="warn-handle-search"
                        className="mf-input"
                        style={{ flex: 1 }}
                        placeholder={c.searchHandlePlaceholder}
                        value={warnHandleQuery}
                        onChange={(e) => setWarnHandleQuery(e.target.value)}
                      />
                    </div>
                    {warnLookupResults.length > 0 && (
                      <div className="mf-stack-sm">
                        {warnLookupResults.slice(0, 5).map((acc) => (
                          <button
                            key={acc.accountId}
                            type="button"
                            className="mf-card-subtle mf-row-between"
                            style={{ padding: '0.45rem 0.75rem', cursor: 'pointer', width: '100%', textAlign: 'left' }}
                            onClick={() => {
                              setWarnSelected(acc);
                              setWarnHandleQuery(acc.handle ? `@${acc.handle}` : '');
                              setWarnLookupResults([]);
                            }}
                          >
                            <span>
                              <strong>{acc.stageName || `@${acc.handle ?? 'creator'}`}</strong>
                              {acc.handle && <span className="mf-muted" style={{ marginLeft: '0.4rem' }}>@{acc.handle}</span>}
                            </span>
                            <Badge tone="info">{c.selectBadge}</Badge>
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </Field>

              <div className="mf-grid-2">
                <Field htmlFor="warn-severity" label={c.severityLabel}>
                  <select
                    id="warn-severity"
                    className="mf-select"
                    value={warnSeverity}
                    onChange={(e) => setWarnSeverity(e.target.value as 'LIMITED' | 'TEMPORARY_HOLD' | 'FREEZE' | 'NONE')}
                  >
                    <option value="LIMITED">LIMITED</option>
                    <option value="TEMPORARY_HOLD">TEMPORARY_HOLD</option>
                    <option value="FREEZE">FREEZE</option>
                    <option value="NONE">NONE (advisory notice)</option>
                  </select>
                </Field>
                <Field htmlFor="warn-expiry" label={c.expiryHoursLabel}>
                  <input
                    id="warn-expiry"
                    type="number"
                    min={1}
                    max={8760}
                    className="mf-input"
                    value={warnExpiryHours}
                    onChange={(e) => setWarnExpiryHours(e.target.value)}
                  />
                </Field>
              </div>

              <Field htmlFor="warn-reason" label={c.warnReasonLabel}>
                <textarea
                  id="warn-reason"
                  className="mf-textarea"
                  minLength={10}
                  maxLength={2000}
                  value={warnReason}
                  onChange={(e) => setWarnReason(e.target.value)}
                  required
                />
              </Field>

              <div>
                <button type="submit" className="mf-btn mf-btn-danger" disabled={busy || !hasPriv}>
                  {c.issueWarningBtn}
                </button>
              </div>
            </form>

            <section className="mf-card mf-stack-sm">
              <h2 className="mf-h2" style={{ margin: 0 }}>{c.warningsQueueHeading}</h2>
              {!hasPriv ? (
                <p className="mf-muted" style={{ margin: 0 }}>{c.verifyMfaWarningsMsg}</p>
              ) : (warningsQuery.data ?? []).length === 0 ? (
                <p className="mf-muted" style={{ margin: 0 }}>{c.noWarningsMsg}</p>
              ) : (
                (warningsQuery.data ?? []).map((w) => (
                  <div key={w.id} className="mf-card-subtle mf-stack-sm">
                    <div className="mf-row-between">
                      <div className="mf-row" style={{ gap: '0.45rem' }}>
                        <strong>{w.accountHandle ? `@${w.accountHandle}` : 'Account'}</strong>
                        <Badge tone={w.severity === 'FREEZE' ? 'danger' : 'warning'}>{w.severity}</Badge>
                        <Badge tone={w.status === 'OVERRULED' ? 'success' : w.status === 'APPEALED' ? 'info' : 'warning'}>{w.status}</Badge>
                      </div>
                      <span className="mf-hint">
                        {w.issuerHandle ? `${c.issuedByPrefix} @${w.issuerHandle} · ` : ''}
                        {new Date(w.createdAt).toLocaleString()}
                      </span>
                    </div>
                    <p style={{ margin: 0 }}>{w.reason}</p>
                    {w.appealReason && (
                      <div className="mf-card" style={{ padding: '0.6rem 0.8rem' }}>
                        <strong>{c.appealLabel}</strong> {w.appealReason}
                        {w.appealDecision && (
                          <div className="mf-hint">
                            {c.outcomeLabel} <strong>{w.appealDecision}</strong>
                            {w.appealReviewNote ? ` — ${w.appealReviewNote}` : ''}
                          </div>
                        )}
                      </div>
                    )}
                    {(w.status === 'ACTIVE' || w.status === 'APPEALED') && (
                      <div className="mf-row" style={{ gap: '0.45rem' }}>
                        <label htmlFor={`appeal-note-${w.id}`} className="mf-sr-only">{c.appealNoteLabel}</label>
                        <input
                          id={`appeal-note-${w.id}`}
                          className="mf-input"
                          style={{ flex: 1, minWidth: 160 }}
                          placeholder={c.appealNotePlaceholder}
                          value={appealNotes[w.id] ?? ''}
                          onChange={(e) => setAppealNotes((prev) => ({ ...prev, [w.id]: e.target.value }))}
                        />
                        <button
                          type="button"
                          className="mf-btn mf-btn-primary mf-btn-sm"
                          disabled={busy || !hasPriv}
                          onClick={() => void decideAppeal(w.id, 'REVERSED')}
                        >
                          {c.reverseRestoreBtn}
                        </button>
                        <button
                          type="button"
                          className="mf-btn mf-btn-secondary mf-btn-sm"
                          disabled={busy || !hasPriv}
                          onClick={() => void decideAppeal(w.id, 'UPHELD')}
                        >
                          {c.upholdBtn}
                        </button>
                      </div>
                    )}
                  </div>
                ))
              )}
            </section>
          </div>
        </TabsContent>

        {/* Tab 3: Domain Blocks & CSV */}
        <TabsContent value="domains">
          <div className="mf-stack">
            <form className="mf-card mf-stack" onSubmit={(e) => void saveDomainBlock(e)}>
              <div className="mf-row-between">
                <h2 className="mf-h2" style={{ margin: 0 }}>{c.manageDomainBlocksHeading}</h2>
                <a
                  href="/api/proxy/moderation/domain-blocks/export.csv"
                  download="domain-blocks.csv"
                  className="mf-btn mf-btn-secondary mf-btn-sm"
                >
                  <Download size={14} aria-hidden="true" /> {c.exportCsvBtn}
                </a>
              </div>
              <div className="mf-grid-2">
                <Field htmlFor="db-domain" label={c.domainLabel}>
                  <input id="db-domain" className="mf-input" placeholder="spam.example.com" value={dbDomain} onChange={(e) => setDbDomain(e.target.value)} required />
                </Field>
                <Field htmlFor="db-severity" label={c.severityLabel}>
                  <select id="db-severity" className="mf-select" value={dbSeverity} onChange={(e) => setDbSeverity(e.target.value as 'silence' | 'suspend' | 'noop')}>
                    <option value="silence">silence</option>
                    <option value="suspend">suspend</option>
                    <option value="noop">noop</option>
                  </select>
                </Field>
              </div>
              <Field htmlFor="db-reason" label={c.reasonLabel}>
                <input id="db-reason" className="mf-input" value={dbReason} onChange={(e) => setDbReason(e.target.value)} required />
              </Field>
              <div className="mf-grid-2">
                <Field htmlFor="db-pub" label={c.publicCommentLabel}>
                  <input id="db-pub" className="mf-input" value={dbPublicComment} onChange={(e) => setDbPublicComment(e.target.value)} />
                </Field>
                <Field htmlFor="db-priv" label={c.privateCommentLabel}>
                  <input id="db-priv" className="mf-input" value={dbPrivateComment} onChange={(e) => setDbPrivateComment(e.target.value)} />
                </Field>
              </div>
              <div className="mf-row" style={{ gap: '1.25rem' }}>
                <ToggleSwitch id="db-rej-media" checked={dbRejectMedia} onCheckedChange={setDbRejectMedia} label={c.rejectMediaLabel} />
                <ToggleSwitch id="db-rej-reports" checked={dbRejectReports} onCheckedChange={setDbRejectReports} label={c.rejectReportsLabel} />
                <ToggleSwitch id="db-obfuscate" checked={dbObfuscate} onCheckedChange={setDbObfuscate} label={c.obfuscateLabel} />
              </div>
              <div>
                <button type="submit" className="mf-btn mf-btn-primary" disabled={busy || !hasPriv}>{c.saveDomainBlockBtn}</button>
              </div>
            </form>

            <form className="mf-card mf-stack-sm" onSubmit={(e) => void importDomainCsv(e)}>
              <h2 className="mf-h2" style={{ margin: 0 }}>
                <Upload size={17} style={{ verticalAlign: '-3px', marginRight: 6 }} />
                {c.importCsvHeading}
              </h2>
              <Field htmlFor="db-csv-import" label={c.csvRowsLabel} hint={c.csvRowsHint}>
                <textarea
                  id="db-csv-import"
                  className="mf-textarea mf-mono"
                  placeholder="domain,severity,reason&#10;spam.example.com,suspend,Automated spam"
                  value={csvImportText}
                  onChange={(e) => setCsvImportText(e.target.value)}
                />
              </Field>
              <div>
                <button type="submit" className="mf-btn mf-btn-secondary" disabled={busy || !hasPriv || !csvImportText.trim()}>
                  {c.importCsvBtn}
                </button>
              </div>
            </form>

            <section className="mf-card mf-stack-sm">
              <h2 className="mf-h2" style={{ margin: 0 }}>{c.currentDomainBlocksHeading}</h2>
              {(domainBlocksQuery.data ?? []).map((b) => (
                <div key={b.domain} className="mf-card-subtle mf-row-between" style={{ alignItems: 'flex-start' }}>
                  <div className="mf-stack-sm" style={{ gap: '0.2rem' }}>
                    <div className="mf-row" style={{ gap: '0.45rem' }}>
                      <code className="mf-mono" style={{ fontWeight: 700 }}>{b.domain}</code>
                      {b.obfuscate && <Badge tone="neutral">Public: {b.publicDomain}</Badge>}
                      <Badge tone={b.severity === 'suspend' ? 'danger' : 'warning'}>{b.severity}</Badge>
                    </div>
                    <div className="mf-muted">{b.reason}</div>
                    {b.privateComment && <div className="mf-hint">{c.privateNotePrefix} {b.privateComment}</div>}
                  </div>
                  <button
                    type="button"
                    className="mf-btn mf-btn-danger mf-btn-sm"
                    disabled={busy || !hasPriv}
                    onClick={() => void deleteDomainBlock(b.domain)}
                  >
                    <Trash2 size={14} aria-hidden="true" /> {t('delete')}
                  </button>
                </div>
              ))}
            </section>
          </div>
        </TabsContent>

        {/* Tab 4: Compliance Exports & Retention */}
        <TabsContent value="compliance">
          <div className="mf-stack">
            <form className="mf-card mf-stack-sm" onSubmit={(e) => void saveRetention(e)}>
              <h2 className="mf-h2" style={{ margin: 0 }}>{c.retentionHeading}</h2>
              <div className="mf-grid-3">
                <Field htmlFor="ret-scope" label={c.scopeLabel}>
                  <select id="ret-scope" className="mf-select" value={retScope} onChange={(e) => setRetScope(e.target.value as 'global' | 'channel' | 'moderation')}>
                    <option value="global">{c.optGlobal}</option>
                    <option value="channel">{c.optChannel}</option>
                    <option value="moderation">{c.optModeration}</option>
                  </select>
                </Field>
                <Field htmlFor="ret-name" label={c.policyNameLabel}>
                  <input id="ret-name" className="mf-input" value={retName} onChange={(e) => setRetName(e.target.value)} required />
                </Field>
                <Field htmlFor="ret-days" label={c.retentionDaysLabel}>
                  <input id="ret-days" type="number" min={1} max={3650} className="mf-input" value={retDays} onChange={(e) => setRetDays(e.target.value)} required />
                </Field>
              </div>
              <ToggleSwitch id="ret-enabled" checked={retEnabled} onCheckedChange={setRetEnabled} label={c.policyEnabledLabel} />
              <div>
                <button type="submit" className="mf-btn mf-btn-secondary" disabled={busy || !hasPriv}>{c.saveRetentionBtn}</button>
              </div>
              {(retentionQuery.data ?? []).map((p) => (
                <div key={p.id} className="mf-card-subtle mf-row-between">
                  <span><strong>{p.displayName}</strong> ({p.scopeType})</span>
                  <Badge tone={p.enabled ? 'success' : 'neutral'}>{p.retentionDays} {c.daysSuffix}</Badge>
                </div>
              ))}
            </form>

            <form className="mf-card mf-stack-sm" onSubmit={(e) => void createComplianceJob(e)}>
              <h2 className="mf-h2" style={{ margin: 0 }}>{c.complianceHeading}</h2>
              <div className="mf-grid-3">
                <Field htmlFor="comp-scope" label={c.exportScopeLabel}>
                  <select id="comp-scope" className="mf-select" value={compScope} onChange={(e) => setCompScope(e.target.value as 'audit_csv' | 'moderation_report' | 'account_archive')}>
                    <option value="audit_csv">{c.optAuditCsv}</option>
                    <option value="moderation_report">{c.optModReport}</option>
                    <option value="account_archive">{c.optAccountArchive}</option>
                  </select>
                </Field>
                <Field htmlFor="comp-format" label={c.formatLabel}>
                  <select id="comp-format" className="mf-select" value={compFormat} onChange={(e) => setCompFormat(e.target.value as 'csv' | 'json')}>
                    <option value="csv">{c.optCsvFormulaSafe}</option>
                    <option value="json">{c.optJson}</option>
                  </select>
                </Field>
                <Field htmlFor="comp-keywords" label={c.keywordFilterLabel}>
                  <input id="comp-keywords" className="mf-input" value={compKeywords} onChange={(e) => setCompKeywords(e.target.value)} />
                </Field>
              </div>
              <div>
                <button type="submit" className="mf-btn mf-btn-primary" disabled={busy || (compScope !== 'account_archive' && !hasPriv)}>
                  {c.queueExportBtn}
                </button>
              </div>
              {(complianceQuery.data ?? []).map((job) => (
                <div key={job.id} className="mf-card-subtle mf-row-between" style={{ alignItems: 'flex-start' }}>
                  <div>
                    <div className="mf-row" style={{ gap: '0.45rem' }}>
                      <strong>{job.scope}</strong>
                      <Badge tone="neutral">{job.format}</Badge>
                      <Badge tone={job.status === 'READY' ? 'success' : job.status === 'FAILED' ? 'danger' : 'info'}>{job.status}</Badge>
                    </div>
                    <div className="mf-hint">
                      {c.rowsPrefix} {job.rowCount ?? 0} · {c.retentionPrefix} {job.retentionDaysApplied ?? c.pendingText} {c.daysSuffix}
                      {job.artifactSha256 ? ` · SHA-256: ${job.artifactSha256.slice(0, 12)}…` : ''}
                    </div>
                  </div>
                  {job.status === 'READY' && (
                    <a
                      href={`/api/proxy/moderation/compliance/jobs/download?jobId=${encodeURIComponent(job.id)}`}
                      download={`compliance-${job.scope}.${job.format}`}
                      className="mf-btn mf-btn-secondary mf-btn-sm"
                    >
                      <Download size={14} aria-hidden="true" /> {c.downloadBtn}
                    </a>
                  )}
                </div>
              ))}
            </form>
          </div>
        </TabsContent>

        {/* Tab 5: Outbound Webhooks */}
        <TabsContent value="webhooks">
          <div className="mf-stack">
            {oneTimeSecret && (
              <Alert tone="success">
                <CheckCircle2 size={15} style={{ display: 'inline', verticalAlign: '-2px', marginRight: 5 }} />
                <strong>{c.oneTimeSecretLabel}</strong>{' '}
                <code className="mf-mono">{oneTimeSecret}</code> — {c.oneTimeSecretHint}
              </Alert>
            )}
            <form className="mf-card mf-stack" onSubmit={(e) => void saveWebhook(e)}>
              <h2 className="mf-h2" style={{ margin: 0 }}>{c.configWebhookHeading}</h2>
              <div className="mf-grid-2">
                <Field htmlFor="wh-name" label={c.webhookNameLabel}>
                  <input id="wh-name" className="mf-input" value={whName} onChange={(e) => setWhName(e.target.value)} required />
                </Field>
                <Field htmlFor="wh-url" label={c.targetUrlLabel} hint={c.targetUrlHint}>
                  <input id="wh-url" className="mf-input" placeholder="https://hooks.example.invalid/moderation" value={whUrl} onChange={(e) => setWhUrl(e.target.value)} required />
                </Field>
              </div>
              <div className="mf-grid-2">
                <Field htmlFor="wh-events" label={c.eventTypesLabel}>
                  <input id="wh-events" className="mf-input" value={whEvents} onChange={(e) => setWhEvents(e.target.value)} required />
                </Field>
                <Field htmlFor="wh-secret" label={c.signingSecretLabel}>
                  <input id="wh-secret" type="password" className="mf-input" minLength={16} maxLength={256} value={whSecret} onChange={(e) => setWhSecret(e.target.value)} />
                </Field>
              </div>
              <div>
                <button type="submit" className="mf-btn mf-btn-primary" disabled={busy}>{c.saveWebhookBtn}</button>
              </div>
            </form>

            <section className="mf-card mf-stack-sm">
              <h2 className="mf-h2" style={{ margin: 0 }}>{c.configuredWebhooksHeading}</h2>
              {(webhooksQuery.data?.webhooks ?? []).map((hook) => (
                <div key={hook.id} className="mf-card-subtle mf-row-between" style={{ alignItems: 'flex-start' }}>
                  <div style={{ minWidth: 0, flex: 1 }}>
                    <div className="mf-row" style={{ gap: '0.45rem' }}>
                      <strong>{hook.name}</strong>
                      <Badge tone={hook.enabled ? 'success' : 'neutral'}>{hook.enabled ? c.enabledBadge : c.disabledBadge}</Badge>
                      <Badge tone="neutral">{c.prefixLabel} {hook.secretPrefix || 'n/a'}</Badge>
                    </div>
                    <div className="mf-mono mf-muted" style={{ fontSize: '0.82rem', overflowWrap: 'anywhere' }}>{hook.targetUrl}</div>
                    <div className="mf-hint">{c.eventsPrefix} {hook.eventTypes.join(', ')}</div>
                  </div>
                  <div className="mf-row" style={{ gap: '0.35rem' }}>
                    <button type="button" className="mf-btn mf-btn-secondary mf-btn-sm" disabled={busy} onClick={() => void testWebhook(hook.id)}>
                      <Send size={14} aria-hidden="true" /> {c.testDeliveryBtn}
                    </button>
                    <button type="button" className="mf-btn mf-btn-danger mf-btn-sm" disabled={busy} onClick={() => void deleteWebhook(hook.id)}>
                      <Trash2 size={14} aria-hidden="true" /> {t('delete')}
                    </button>
                  </div>
                </div>
              ))}
              {(webhooksQuery.data?.deliveries ?? []).length > 0 && (
                <div className="mf-stack-sm" style={{ marginTop: '0.5rem' }}>
                  <h3 className="mf-h3" style={{ margin: 0 }}>{c.recentDeliveriesHeading}</h3>
                  {(webhooksQuery.data?.deliveries ?? []).map((d) => (
                    <div key={d.id} className="mf-card-subtle mf-row-between">
                      <span>
                        <strong>{d.eventType}</strong>
                        {d.lastError ? ` · ${d.lastError}` : ''}
                      </span>
                      <div className="mf-row" style={{ gap: '0.35rem' }}>
                        {d.httpStatus && <Badge tone="neutral">HTTP {d.httpStatus}</Badge>}
                        <Badge tone={d.status === 'SENT' ? 'success' : d.status === 'BLOCKED_SSRF' || d.status === 'FAILED' ? 'danger' : 'info'}>
                          {d.status}
                        </Badge>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>
          </div>
        </TabsContent>

        {/* Tab 6: Prometheus Metrics Overview */}
        <TabsContent value="metrics">
          <section className="mf-card mf-stack">
            <div className="mf-row-between">
              <div>
                <h2 className="mf-h2" style={{ margin: 0 }}>{c.metricsHeading}</h2>
                <p className="mf-muted" style={{ margin: 0 }}>{c.metricsSubtitle}</p>
              </div>
              <button type="button" className="mf-btn mf-btn-secondary mf-btn-sm" onClick={() => void metricsQuery.refetch()}>
                <RefreshCw size={14} aria-hidden="true" /> {c.refreshBtn}
              </button>
            </div>
            <div className="mf-grid-3">
              {parsedMetrics.map((m) => (
                <div key={m.name} className="mf-card-subtle">
                  <div className="mf-mono" style={{ fontSize: '0.78rem', color: 'var(--mf-ink-muted)' }}>{m.name}</div>
                  <div style={{ fontSize: '1.35rem', fontWeight: 700 }}>{m.value}</div>
                  {m.help && <div className="mf-hint">{m.help}</div>}
                </div>
              ))}
            </div>
            <Disclosure summary={c.rawPromSummary}>
              <pre className="mf-mono" style={{ fontSize: '0.78rem', overflowX: 'auto', margin: 0 }}>
                {metricsQuery.data ?? ''}
              </pre>
            </Disclosure>
          </section>
        </TabsContent>
      </Tabs>
    </div>
    </ErrorBoundary>
  );
}

