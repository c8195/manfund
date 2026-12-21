'use client';

import { CheckCircle2, ShieldAlert } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { Alert, Badge, Field } from '../../components/ui';
import { apiFetch, formatApiError } from '../../lib/api';
import { useAuth } from '../../lib/auth-context';

export default function SafetyPage() {
  const { account, loading } = useAuth();
  const [reportedId, setReportedId] = useState('');
  const [reason, setReason] = useState('impersonation');
  const [receipt, setReceipt] = useState<{ id?: string; reporterId?: string; reportedId?: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ tone: 'danger' | 'success'; text: string } | null>(null);

  async function submitReport(e: React.FormEvent) {
    e.preventDefault();
    if (!reportedId.trim()) {
      setNotice({ tone: 'danger', text: 'Enter the account UUID you are reporting.' });
      return;
    }
    setBusy(true);
    setNotice(null);
    const res = await apiFetch<{ id?: string; reporterId?: string; reportedId?: string }>('profile/safety/report', {
      method: 'POST',
      body: { reportedId: reportedId.trim(), reason },
    });
    setBusy(false);
    if (!res.ok) {
      setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) });
      return;
    }
    setReceipt(res.data);
    setReportedId('');
    setNotice({ tone: 'success', text: 'Safety report filed securely. Your reporter identity is derived server-side and never spoofable.' });
  }

  if (loading) return <div className="mf-card">Loading safety center…</div>;
  if (!account) {
    return (
      <div className="mf-card mf-stack" style={{ maxWidth: 640, margin: '0 auto' }}>
        <h1 className="mf-h1">Sign in to report a safety concern</h1>
        <p className="mf-lead">Reporting stays available even if contacts are unverified or an account has blocked you.</p>
        <Link href="/signup" className="mf-btn mf-btn-primary">Create account</Link>
      </div>
    );
  }

  return (
    <div style={{ maxWidth: 720, margin: '0 auto' }} className="mf-stack">
      <div className="mf-page-head">
        <div>
          <p className="mf-eyebrow">B04 · Trust &amp; Safety (MF-038)</p>
          <h1 className="mf-h1">Safety report</h1>
          <p className="mf-lead">File a report for impersonation, harassment, or unsafe content. Works even if you have blocked the account.</p>
        </div>
        <Badge tone="danger"><ShieldAlert size={12} /> Protected route</Badge>
      </div>

      {notice && <Alert tone={notice.tone}>{notice.text}</Alert>}

      <form className="mf-card mf-stack" onSubmit={submitReport}>
        <Field htmlFor="saf-target" label="Reported account UUID" hint="Opaque ID only — never enter real personal phone numbers or IDs.">
          <input id="saf-target" className="mf-input mf-mono" placeholder="00000000-0000-0000-0000-000000000000" value={reportedId} onChange={(e) => setReportedId(e.target.value)} required />
        </Field>
        <Field htmlFor="saf-reason" label="Reason">
          <select id="saf-reason" className="mf-select" value={reason} onChange={(e) => setReason(e.target.value)}>
            <option value="impersonation">Impersonation / fake handle</option>
            <option value="safety_concern">Safety concern</option>
            <option value="harassment">Harassment or unwanted contact</option>
            <option value="unauthorized_media">Unauthorized media use</option>
          </select>
        </Field>
        <div className="mf-row">
          <button type="submit" className="mf-btn mf-btn-danger" disabled={busy}>
            {busy ? 'Filing…' : 'File safety report'}
          </button>
          <Link href="/settings/security" className="mf-btn mf-btn-secondary">Manage personal blocks</Link>
          <Link href="/transparency" className="mf-btn mf-btn-ghost">Confidential whistleblower route</Link>
        </div>
      </form>

      {receipt && (
        <div className="mf-card mf-stack-sm">
          <div className="mf-row"><CheckCircle2 size={18} color="#0f6b53" /><strong>Report received</strong></div>
          <div className="mf-muted">Report ID: <code className="mf-mono">{receipt.id}</code></div>
          <div className="mf-muted">Server-bound reporter: <code className="mf-mono">{receipt.reporterId}</code></div>
        </div>
      )}
    </div>
  );
}
