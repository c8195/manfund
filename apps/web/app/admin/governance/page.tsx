'use client';

import { Lock, Scale, ShieldAlert, ShieldCheck } from 'lucide-react';
import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { M1GovernancePanels } from '../../../components/m1-governance-panels';
import {
  AccountHandlePicker,
  Alert,
  Badge,
  ErrorBoundary,
  Field,
  ResourcePicker,
} from '../../../components/ui';
import { apiGet, apiPost, formatApiError, type ProxyApiPostEndpoint } from '../../../lib/api';
import { useI18n, type Locale } from '../../../lib/i18n';

interface BudgetState {
  current_invitations: number;
  max_invitations: number;
  current_sessions: number;
  max_sessions: number;
  current_storage_bytes: number;
  current_reviewer_backlog: number;
  max_reviewer_backlog: number;
  remaining_budget_inr: string;
  min_budget_reserve_inr: string;
  high_watermark_paused: boolean;
}

interface CapInfo {
  accountId: string;
  hasFreshMfa: boolean;
  capabilities: string[];
}

interface ModAction { id: string; target_type: string; target_id: string; target_revision: number; action: string; reason: string; classifier_suggestion: string | null; created_at: string }
interface ModAppeal { id: string; moderation_action_id: string; reason: string; status: string; created_at: string }
interface IncidentRow { id: string; severity: string; data_category: string; suspected_watermark_alias: string | null; summary: string; status: string; attribution_status: string; revoked_token_count: number }

const GOV_COPY: Record<
  Locale,
  {
    reviewerPicker: string;
    oppPicker: string;
  }
> = {
  en: {
    reviewerPicker: 'Reviewer @handle to revoke',
    oppPicker: 'Role call to hide',
  },
  hi: {
    reviewerPicker: 'निरस्त करने हेतु समीक्षक @हैंडल',
    oppPicker: 'छिपाने हेतु रोल कॉल',
  },
  te: {
    reviewerPicker: 'రద్దు చేయడానికి సమీక్షకుడు @హ్యాండిల్',
    oppPicker: 'దాచడానికి రోల్ కాల్',
  },
  ta: {
    reviewerPicker: 'நீக்க வேண்டிய மதிப்பாய்வாளர் @பெயர்',
    oppPicker: 'மறைக்க வேண்டிய பணி அழைப்பு',
  },
};

export default function GovernanceConsolePage() {
  const { locale, t } = useI18n();
  const copy = GOV_COPY[locale] ?? GOV_COPY.en;
  const [notice, setNotice] = useState<{ tone: 'info' | 'success' | 'warning' | 'danger'; text: string } | null>(null);
  const [caps, setCaps] = useState<CapInfo | null>(null);
  const [budget, setBudget] = useState<BudgetState | null>(null);
  const [pausedOps, setPausedOps] = useState<string[]>([]);
  const [buildSha, setBuildSha] = useState('5577fef');
  const [gateStatus, setGateStatus] = useState<{ enrollmentOpen?: boolean; approvals?: number; requiredApprovals?: number; reason?: string } | null>(null);
  const [queue, setQueue] = useState<Array<{ id: string; category: string; status: string; summary: string }>>([]);
  const [modActions, setModActions] = useState<ModAction[]>([]);
  const [modAppeals, setModAppeals] = useState<ModAppeal[]>([]);
  const [incidents, setIncidents] = useState<IncidentRow[]>([]);

  const [hideTargetId, setHideTargetId] = useState('');
  const [hideReason, setHideReason] = useState('');
  const [incidentSummary, setIncidentSummary] = useState('');
  const [incidentAlias, setIncidentAlias] = useState('');
  const [budInvites, setBudInvites] = useState('');
  const [budBacklog, setBudBacklog] = useState('');
  const [revokeReviewerId, setRevokeReviewerId] = useState('');
  const [busy, setBusy] = useState(false);

  const hasPriv = Boolean(caps?.hasFreshMfa && caps.capabilities.includes('governance'));

  const loadBase = useCallback(async () => {
    const [cRes, bRes, gRes] = await Promise.all([
      apiGet<'governance/capabilities', CapInfo>('governance/capabilities'),
      apiGet<'governance/budget', { budget: BudgetState; pausedOperations: string[] }>('governance/budget'),
      apiGet<'governance/release/check', { enrollmentOpen: boolean; approvals: number; requiredApprovals: number; reason: string }>('governance/release/check', { buildSha }),
    ]);
    setCaps(cRes.ok ? cRes.data : null);
    if (bRes.ok) {
      setBudget(bRes.data.budget);
      setPausedOps(bRes.data.pausedOperations ?? []);
      setBudInvites(String(bRes.data.budget.current_invitations));
      setBudBacklog(String(bRes.data.budget.current_reviewer_backlog));
    }
    if (gRes.data) setGateStatus(gRes.data);
  }, [buildSha]);

  const loadPrivileged = useCallback(async () => {
    const [qRes, mRes, iRes] = await Promise.all([
      apiGet<'governance/whistleblower/queue', { reports: Array<{ id: string; category: string; status: string; summary: string }> }>('governance/whistleblower/queue'),
      apiGet<'governance/moderation/cases', { actions: ModAction[]; appeals: ModAppeal[] }>('governance/moderation/cases'),
      apiGet<'governance/incidents', { incidents: IncidentRow[] }>('governance/incidents'),
    ]);
    if (qRes.ok) setQueue(qRes.data.reports ?? []);
    if (mRes.ok) {
      setModActions(mRes.data.actions ?? []);
      setModAppeals(mRes.data.appeals ?? []);
    }
    if (iRes.ok) setIncidents(iRes.data.incidents ?? []);
    if (!qRes.ok) setNotice({ tone: 'warning', text: formatApiError(qRes.error, qRes.status) });
  }, []);

  useEffect(() => {
    void loadBase();
  }, [loadBase]);

  useEffect(() => {
    if (hasPriv) void loadPrivileged();
  }, [hasPriv, loadPrivileged]);

  async function callPriv(path: ProxyApiPostEndpoint, body: unknown, okText: string) {
    if (!hasPriv) return setNotice({ tone: 'warning', text: 'Active governance permission and fresh MFA are required.' });
    setBusy(true);
    setNotice(null);
    const res = await apiPost(path, body as Record<string, unknown>);
    setBusy(false);
    if (!res.ok) return setNotice({ tone: 'warning', text: formatApiError(res.error, res.status) });
    setNotice({ tone: 'success', text: okText });
    await loadBase();
    if (hasPriv) await loadPrivileged();
  }

  return (
    <div style={{ maxWidth: 960, margin: '0 auto' }} className="mf-stack">
      <div className="mf-row-between" style={{ flexWrap: 'wrap', gap: '0.5rem' }}>
        <div>
          <p className="mf-eyebrow">B08 · DB-capability privileged surface (MF-123)</p>
          <h1 className="mf-h1">{t('adminGovernanceTitle')}</h1>
          <p className="mf-lead">{t('adminGovernanceSubtitle')}</p>
        </div>
        <div className="mf-row">
          <Link href="/admin/pilot" className="mf-btn mf-btn-secondary mf-btn-sm">Pilot console</Link>
          <Link href="/settings/security" className="mf-btn mf-btn-secondary mf-btn-sm">Security &amp; MFA</Link>
        </div>
      </div>

      {notice && <Alert tone={notice.tone}>{notice.text}</Alert>}

      <Alert tone={hasPriv ? 'success' : 'info'}>
        {hasPriv
          ? `Verified governance operator grant + fresh MFA active (${caps?.capabilities.join(', ')}).`
          : `Read-only view: active 'governance' capability + fresh MFA required for actions (MFA: ${caps?.hasFreshMfa ? 'fresh' : 'missing'}, grants: ${caps?.capabilities.join(', ') || 'none'}).`}
      </Alert>

      <section className="mf-card mf-stack-sm">
        <div className="mf-row-between" style={{ flexWrap: 'wrap' }}>
          <h2 className="mf-h2" style={{ margin: 0 }}><Lock size={17} style={{ verticalAlign: '-3px', marginRight: 6 }} />Beta enrollment gate (MF-182)</h2>
          <Badge tone={gateStatus?.enrollmentOpen ? 'success' : 'danger'}>{gateStatus?.enrollmentOpen ? 'OPEN' : 'CLOSED (default)'}</Badge>
        </div>
        <div className="mf-row" style={{ flexWrap: 'wrap' }}>
          <input aria-label="Build SHA" className="mf-input" style={{ maxWidth: 180 }} value={buildSha} onChange={(e) => setBuildSha(e.target.value)} />
          <span className="mf-hint">Approvals: <strong>{gateStatus?.approvals ?? 0}</strong> / {gateStatus?.requiredApprovals ?? 2} · {gateStatus?.reason ?? 'BETA_GATE_CLOSED'}</span>
          <button type="button" className="mf-btn mf-btn-secondary mf-btn-sm" onClick={() => void loadBase()}>Recheck</button>
          <button type="button" className="mf-btn mf-btn-primary mf-btn-sm" disabled={busy || !hasPriv} onClick={() => void callPriv('governance/release/gate', { buildSha, enrollmentEnabled: true }, 'Release gate configured for build SHA.')}>Enable gate</button>
          <button type="button" className="mf-btn mf-btn-secondary mf-btn-sm" disabled={busy || !hasPriv} onClick={() => void callPriv('governance/release/approve', { buildSha, roleLabel: 'Security Reviewer' }, 'Named release approval recorded.')}>Approve SHA</button>
        </div>
        <div className="mf-stack-sm">
          <AccountHandlePicker
            id="gov-revoke-reviewer"
            label={copy.reviewerPicker}
            value={revokeReviewerId || null}
            onSelect={(acc) => setRevokeReviewerId(acc?.accountId ?? '')}
          />
          <div>
            <button type="button" className="mf-btn mf-btn-danger mf-btn-sm" disabled={busy || !hasPriv || !revokeReviewerId.trim()} onClick={() => void callPriv('governance/release/revoke', { buildSha, reviewerId: revokeReviewerId.trim() }, 'Approval revoked; gate closed if below threshold.')}>
              Revoke approval
            </button>
          </div>
        </div>
      </section>

      {budget && (
        <section className="mf-card mf-stack-sm">
          <div className="mf-row-between" style={{ flexWrap: 'wrap' }}>
            <h2 className="mf-h2" style={{ margin: 0 }}><ShieldCheck size={17} style={{ verticalAlign: '-3px', marginRight: 6 }} />Cohort budget circuit-breaker (MF-178)</h2>
            <Badge tone={budget.high_watermark_paused ? 'warning' : 'success'}>{budget.high_watermark_paused ? 'HIGH WATERMARK PAUSED' : 'WITHIN HEADROOM'}</Badge>
          </div>
          <div className="mf-grid-2">
            <div className="mf-card-subtle">Invitations: <strong>{budget.current_invitations} / {budget.max_invitations}</strong></div>
            <div className="mf-card-subtle">Sessions: <strong>{budget.current_sessions} / {budget.max_sessions}</strong></div>
            <div className="mf-card-subtle">Reviewer backlog: <strong>{budget.current_reviewer_backlog} / {budget.max_reviewer_backlog}</strong></div>
            <div className="mf-card-subtle">Budget reserve: <strong>₹{budget.remaining_budget_inr}</strong> (floor ₹{budget.min_budget_reserve_inr})</div>
          </div>
          <div className="mf-row" style={{ flexWrap: 'wrap' }}>
            <input aria-label="Current invitations" type="number" className="mf-input" style={{ maxWidth: 140 }} value={budInvites} onChange={(e) => setBudInvites(e.target.value)} placeholder="Invites" />
            <input aria-label="Reviewer backlog" type="number" className="mf-input" style={{ maxWidth: 140 }} value={budBacklog} onChange={(e) => setBudBacklog(e.target.value)} placeholder="Backlog" />
            <button type="button" className="mf-btn mf-btn-secondary mf-btn-sm" disabled={busy || !hasPriv} onClick={() => void callPriv('governance/budget', { invitations: Number(budInvites), backlog: Number(budBacklog) }, 'Budget metrics updated.')}>Update metrics</button>
          </div>
          {pausedOps.length > 0 && <Alert tone="warning">Paused: {pausedOps.join(', ')}. Safety reports, withdrawals, and recovery stay active.</Alert>}
        </section>
      )}

      <section className="mf-card mf-stack-sm">
        <h2 className="mf-h2" style={{ margin: 0 }}><Scale size={17} style={{ verticalAlign: '-3px', marginRight: 6 }} />Moderation hide &amp; independent appeals (MF-056)</h2>
        <div className="mf-grid-2">
          <ResourcePicker
            id="mod-tid"
            label={copy.oppPicker}
            resourceType="opportunity"
            value={hideTargetId || null}
            onSelect={(res) => setHideTargetId(res?.id ?? '')}
          />
          <Field htmlFor="mod-rsn" label="Reason">
            <input id="mod-rsn" className="mf-input" placeholder="Reason shown to affected creator" value={hideReason} onChange={(e) => setHideReason(e.target.value)} />
          </Field>
        </div>
        <div>
          <button type="button" className="mf-btn mf-btn-secondary mf-btn-sm" disabled={busy || !hasPriv || !hideTargetId.trim() || hideReason.trim().length < 5} onClick={() => void callPriv('governance/moderation/hide', { targetType: 'OPPORTUNITY', targetId: hideTargetId.trim(), targetRevision: 1, reason: hideReason.trim() }, 'Opportunity hidden from public search.')}>
            Hide from public search
          </button>
        </div>
        {modActions.slice(0, 5).map((a) => (
          <div key={a.id} className="mf-card-subtle mf-row-between">
            <span><strong>{a.action}</strong> {a.target_type} rev {a.target_revision} — {a.reason}</span>
            <Badge tone={a.action === 'HIDE' ? 'warning' : 'success'}>{a.action}</Badge>
          </div>
        ))}
        {modAppeals.filter((a) => a.status === 'PENDING').map((ap) => (
          <div key={ap.id} className="mf-card-subtle mf-row-between" style={{ flexWrap: 'wrap' }}>
            <span><strong>Appeal:</strong> {ap.reason}</span>
            <div className="mf-row">
              <button type="button" className="mf-btn mf-btn-primary mf-btn-sm" disabled={busy || !hasPriv} onClick={() => void callPriv('governance/moderation/appeal/decide', { appealId: ap.id, decision: 'REVERSED', note: 'Restored authorized revision' }, 'Appeal reversed; listing restored.')}>Reverse &amp; restore</button>
              <button type="button" className="mf-btn mf-btn-secondary mf-btn-sm" disabled={busy || !hasPriv} onClick={() => void callPriv('governance/moderation/appeal/decide', { appealId: ap.id, decision: 'UPHELD', note: 'Decision upheld' }, 'Appeal upheld.')}>Uphold</button>
            </div>
          </div>
        ))}
      </section>

      <section className="mf-card mf-stack-sm">
        <div className="mf-row-between" style={{ flexWrap: 'wrap' }}>
          <h2 className="mf-h2" style={{ margin: 0 }}><ShieldAlert size={17} style={{ verticalAlign: '-3px', marginRight: 6 }} />Whistleblower queue (conflict-filtered)</h2>
          <button type="button" className="mf-btn mf-btn-secondary mf-btn-sm" disabled={busy} onClick={() => void loadPrivileged()}>Reload queue</button>
        </div>
        {queue.length === 0 ? <p className="mf-hint" style={{ margin: 0 }}>No accessible reports (accused owners never see reports naming them).</p> : queue.map((r) => (
          <div key={r.id} className="mf-card-subtle mf-row-between"><span><strong>{r.category}</strong> — {r.summary}</span><Badge tone="info">{r.status}</Badge></div>
        ))}
      </section>

      <section className="mf-card mf-stack-sm">
        <h2 className="mf-h2" style={{ margin: 0 }}>Leak incidents (MF-149 / MF-174)</h2>
        <div className="mf-grid-2">
          <Field htmlFor="inc-alias" label="Suspected watermark alias">
            <input id="inc-alias" className="mf-input" placeholder="MF-XXXXXXXX-XXXXXX" value={incidentAlias} onChange={(e) => setIncidentAlias(e.target.value)} />
          </Field>
          <Field htmlFor="inc-sum" label="Summary">
            <input id="inc-sum" className="mf-input" placeholder="Describe disclosure & containment" value={incidentSummary} onChange={(e) => setIncidentSummary(e.target.value)} />
          </Field>
        </div>
        <div>
          <button type="button" className="mf-btn mf-btn-danger mf-btn-sm" disabled={busy || !hasPriv || incidentSummary.trim().length < 5} onClick={() => void callPriv('governance/incidents/leak', { severity: 'HIGH', dataCategory: 'VAULT_PREVIEW', watermarkAlias: incidentAlias || null, summary: incidentSummary }, 'Leak incident opened (no auto-ban).')}>Open incident</button>
        </div>
        {incidents.map((inc) => (
          <div key={inc.id} className="mf-card-subtle mf-row-between" style={{ flexWrap: 'wrap' }}>
            <span><strong>{inc.severity}</strong> · {inc.summary} ({inc.attribution_status})</span>
            <div className="mf-row">
              <Badge tone={inc.status === 'CLOSED' ? 'success' : 'warning'}>{inc.status}</Badge>
              {inc.status !== 'CLOSED' && (
                <button type="button" className="mf-btn mf-btn-secondary mf-btn-sm" disabled={busy || !hasPriv} onClick={() => void callPriv('governance/incidents/resolve', { incidentId: inc.id, status: 'CLOSED', attributionStatus: 'REVIEWED_NO_BAN' }, 'Incident closed after human review.')}>Close</button>
              )}
            </div>
          </div>
        ))}
      </section>
      <ErrorBoundary>
        <M1GovernancePanels hasPriv={hasPriv} />
      </ErrorBoundary>
    </div>
  );
}
