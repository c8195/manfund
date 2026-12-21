'use client';

import { Download, ShieldCheck, Trash2 } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { Alert, Badge } from './ui';
import { apiFetch, formatApiError } from '../lib/api';

interface PrivacyReqRow {
  id: string;
  kind: string;
  status: string;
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

export function PrivacyRightsCard() {
  const [requests, setRequests] = useState<PrivacyReqRow[]>([]);
  const [policies, setPolicies] = useState<RetentionPolicyRow[]>([]);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ tone: 'info' | 'success' | 'warning' | 'danger'; text: string } | null>(null);

  const load = useCallback(async () => {
    const res = await apiFetch<{ requests: PrivacyReqRow[]; retentionPolicies: RetentionPolicyRow[] }>('governance/privacy/requests');
    if (res.ok) {
      setRequests(res.data.requests ?? []);
      setPolicies(res.data.retentionPolicies ?? []);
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
    setNotice({ tone: 'success', text: kind === 'EXPORT' ? 'Export queued (regenerates against current rights before release).' : `${kind.replaceAll('_', ' ')} recorded.` });
    await load();
  }

  return (
    <section className="mf-card mf-stack">
      <div className="mf-row-between" style={{ flexWrap: 'wrap' }}>
        <div>
          <h2 className="mf-h2" style={{ margin: 0 }}>
            <ShieldCheck size={17} style={{ verticalAlign: '-3px', marginRight: 6 }} />
            Privacy Rights &amp; Retention (MF-013 / MF-176)
          </h2>
          <p className="mf-hint" style={{ margin: 0 }}>Export your own records (never other users&apos; private messages), withdraw optional sharing, or request deletion.</p>
        </div>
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
            <div key={r.id} className="mf-card-subtle mf-row-between">
              <span><strong>{r.kind.replaceAll('_', ' ')}</strong> · {new Date(r.created_at).toLocaleString()}</span>
              <Badge tone={r.status === 'COMPLETED' ? 'success' : 'info'}>{r.status}</Badge>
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
