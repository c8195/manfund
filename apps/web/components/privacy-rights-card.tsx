'use client';

import { Download, RefreshCw, ShieldCheck, Trash2 } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { Alert, Badge } from './ui';
import { apiFetch, formatApiError } from '../lib/api';

interface PrivacyReqRow {
  id: string;
  kind: string;
  status: string;
  export_payload?: Record<string, unknown> | null;
  created_at: string;
  completed_at: string | null;
}

interface RetentionPolicyRow {
  evidence_class: string;
  purpose: string;
  retention_days: number;
  appeal_window_days: number;
  include_in_backup: boolean;
}

interface RetentionCaseRow {
  id: string;
  evidence_class: string;
  subject_ref: string;
  status: string;
  expires_at: string;
  appeal_held: boolean;
}

export function PrivacyRightsCard() {
  const [requests, setRequests] = useState<PrivacyReqRow[]>([]);
  const [policies, setPolicies] = useState<RetentionPolicyRow[]>([]);
  const [cases, setCases] = useState<RetentionCaseRow[]>([]);
  const [exportPreview, setExportPreview] = useState<Record<string, unknown> | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ tone: 'info' | 'success' | 'warning' | 'danger'; text: string } | null>(null);

  const load = useCallback(async () => {
    const res = await apiFetch<{ requests: PrivacyReqRow[]; retentionPolicies: RetentionPolicyRow[]; retentionCases: RetentionCaseRow[] }>('governance/privacy/requests');
    if (res.ok) {
      setRequests(res.data.requests ?? []);
      setPolicies(res.data.retentionPolicies ?? []);
      setCases(res.data.retentionCases ?? []);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function submit(kind: 'EXPORT' | 'WITHDRAW_SHARING' | 'DELETE_ACCOUNT') {
    setBusy(true);
    setNotice(null);
    const res = await apiFetch('governance/privacy/requests', {
      method: 'POST',
      body: { kind, note: `Requested via Security settings (${kind})` },
    });
    setBusy(false);
    if (!res.ok) return setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) });
    setNotice({ tone: 'success', text: kind === 'EXPORT' ? 'Export queued (click Regenerate & Complete to build against current rights).' : `${kind.replaceAll('_', ' ')} recorded.` });
    await load();
  }

  async function completeExport(requestId: string) {
    setBusy(true);
    setNotice(null);
    const res = await apiFetch<{ request: PrivacyReqRow }>('governance/privacy/export/complete', {
      method: 'POST',
      body: { requestId },
    });
    setBusy(false);
    if (!res.ok) return setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) });
    setExportPreview(res.data.request.export_payload ?? null);
    setNotice({ tone: 'success', text: 'Export regenerated against current sharing rights (other users’ private messages excluded).' });
    await load();
  }

  async function manageRetention(caseId: string, action: 'APPEAL_HOLD' | 'RESOLVE_PURGE') {
    setBusy(true);
    setNotice(null);
    const res = await apiFetch('governance/privacy/retention', { method: 'POST', body: { caseId, action } });
    setBusy(false);
    if (!res.ok) return setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) });
    setNotice({ tone: 'success', text: action === 'APPEAL_HOLD' ? '7-day appeal hold applied to this case only.' : 'Case resolved and marked purged.' });
    await load();
  }

  return (
    <section className="mf-card mf-stack">
      <div>
        <h2 className="mf-h2" style={{ margin: 0 }}>
          <ShieldCheck size={17} style={{ verticalAlign: '-3px', marginRight: 6 }} />
          Privacy Rights &amp; Retention (MF-013 / MF-176)
        </h2>
        <p className="mf-hint" style={{ margin: 0 }}>Export your own records (never other users&apos; private messages), withdraw optional sharing, manage 7-day appeal holds, or request deletion.</p>
      </div>

      {notice && <Alert tone={notice.tone}>{notice.text}</Alert>}

      <div className="mf-row" style={{ flexWrap: 'wrap' }}>
        <button type="button" className="mf-btn mf-btn-secondary mf-btn-sm" disabled={busy} onClick={() => void submit('EXPORT')}>
          <Download size={14} /> Queue data export
        </button>
        <button type="button" className="mf-btn mf-btn-secondary mf-btn-sm" disabled={busy} onClick={() => void submit('WITHDRAW_SHARING')}>
          Withdraw optional sharing
        </button>
        <button type="button" className="mf-btn mf-btn-danger mf-btn-sm" disabled={busy} onClick={() => void submit('DELETE_ACCOUNT')}>
          <Trash2 size={14} /> Request erasure
        </button>
      </div>

      {requests.length > 0 && (
        <div className="mf-stack-sm">
          {requests.slice(0, 5).map((r) => (
            <div key={r.id} className="mf-card-subtle mf-row-between" style={{ flexWrap: 'wrap', gap: '0.5rem' }}>
              <span><strong>{r.kind.replaceAll('_', ' ')}</strong> · {new Date(r.created_at).toLocaleString()}</span>
              <div className="mf-row">
                {r.kind === 'EXPORT' && r.status === 'QUEUED' && (
                  <button type="button" className="mf-btn mf-btn-primary mf-btn-sm" disabled={busy} onClick={() => void completeExport(r.id)}>
                    <RefreshCw size={13} /> Regenerate &amp; Complete
                  </button>
                )}
                {r.kind === 'EXPORT' && r.status === 'COMPLETED' && r.export_payload && (
                  <button type="button" className="mf-btn mf-btn-ghost mf-btn-sm" onClick={() => setExportPreview(r.export_payload ?? null)}>View JSON</button>
                )}
                <Badge tone={r.status === 'COMPLETED' ? 'success' : 'info'}>{r.status}</Badge>
              </div>
            </div>
          ))}
        </div>
      )}

      {exportPreview && (
        <pre className="mf-card-subtle" style={{ fontSize: '0.78rem', overflowX: 'auto', maxHeight: 240, margin: 0 }}>
          {JSON.stringify(exportPreview, null, 2)}
        </pre>
      )}

      {cases.length > 0 && (
        <div className="mf-stack-sm">
          <div className="mf-eyebrow" style={{ margin: 0 }}>Evidence retention cases</div>
          {cases.map((c) => (
            <div key={c.id} className="mf-card-subtle mf-row-between" style={{ flexWrap: 'wrap', gap: '0.5rem' }}>
              <span><strong>{c.evidence_class}</strong> ({c.subject_ref}) · expires {new Date(c.expires_at).toLocaleDateString()}</span>
              <div className="mf-row">
                <Badge tone={c.status === 'APPEAL_HELD' ? 'warning' : c.status === 'PURGED' ? 'neutral' : 'info'}>{c.status}</Badge>
                {c.status === 'ACTIVE' && (
                  <button type="button" className="mf-btn mf-btn-secondary mf-btn-sm" disabled={busy} onClick={() => void manageRetention(c.id, 'APPEAL_HOLD')}>Hold 7d appeal</button>
                )}
                {c.status === 'APPEAL_HELD' && (
                  <button type="button" className="mf-btn mf-btn-danger mf-btn-sm" disabled={busy} onClick={() => void manageRetention(c.id, 'RESOLVE_PURGE')}>Resolve &amp; purge</button>
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      {policies.length > 0 && (
        <div className="mf-stack-sm">
          <div className="mf-eyebrow" style={{ margin: 0 }}>Retention matrix (7-day appeal hold)</div>
          {policies.map((p) => (
            <div key={p.evidence_class} className="mf-hint">
              <strong>{p.evidence_class}</strong>: {p.retention_days}d · appeal window {p.appeal_window_days}d · backups: {p.include_in_backup ? 'yes' : 'excluded'}
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
