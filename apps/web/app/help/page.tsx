'use client';

import { CheckCircle2, LifeBuoy } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { Alert, Badge, Field, ToggleSwitch } from '../../components/ui';
import { apiFetch, formatApiError } from '../../lib/api';
import { useAuth } from '../../lib/auth-context';

interface CaseReceipt {
  id: string;
  correlationId?: string;
  screen?: string;
  narrative?: string | null;
}

export default function HelpPage() {
  const { account, loading } = useAuth();
  const [screen, setScreen] = useState('verification');
  const [correlationId, setCorrelationId] = useState('ref-local-001');
  const [narrative, setNarrative] = useState('');
  const [consentShare, setConsentShare] = useState(false);
  const [receipt, setReceipt] = useState<CaseReceipt | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ tone: 'danger' | 'success'; text: string } | null>(null);

  async function submitHelp(e: React.FormEvent) {
    e.preventDefault();
    if (!correlationId.trim()) {
      setNotice({ tone: 'danger', text: 'Enter a correlation reference ID.' });
      return;
    }
    setBusy(true);
    setNotice(null);
    const res = await apiFetch<CaseReceipt>('profile/help/case', {
      method: 'POST',
      body: {
        correlationId: correlationId.trim(),
        screen,
        narrative: narrative.trim(),
        consentToShareNarrative: consentShare,
      },
    });
    setBusy(false);
    if (!res.ok) {
      setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) });
      return;
    }
    setReceipt(res.data);
    setNotice({
      tone: 'success',
      text: res.data.narrative ? 'Support request recorded with consented narrative.' : 'Support request recorded. Free-text narrative was stripped by default.',
    });
  }

  if (loading) return <div className="mf-card">Loading help desk…</div>;
  if (!account) {
    return (
      <div className="mf-card mf-stack" style={{ maxWidth: 640, margin: '0 auto' }}>
        <h1 className="mf-h1">Sign in for contextual help</h1>
        <p className="mf-lead">Support tickets require an active account (no contact verification needed to ask for help).</p>
        <Link href="/signup" className="mf-btn mf-btn-primary">Create account</Link>
      </div>
    );
  }

  return (
    <div style={{ maxWidth: 720, margin: '0 auto' }} className="mf-stack">
      <div className="mf-page-head">
        <div>
          <p className="mf-eyebrow">B04 · Contextual Help (MF-012)</p>
          <h1 className="mf-h1">Support request</h1>
          <p className="mf-lead">Free-text narratives are stripped unless you explicitly opt in to share them.</p>
        </div>
        <Badge tone="info"><LifeBuoy size={12} /> Sanitized</Badge>
      </div>

      {notice && <Alert tone={notice.tone}>{notice.text}</Alert>}

      <form className="mf-card mf-stack" onSubmit={submitHelp}>
        <div className="mf-grid-2">
          <Field htmlFor="hlp-screen" label="Where did you get stuck?">
            <select id="hlp-screen" className="mf-select" value={screen} onChange={(e) => setScreen(e.target.value)}>
              <option value="verification">Email / OTP verification</option>
              <option value="onboarding">Onboarding wizard</option>
              <option value="handle">Handle reservation / rename</option>
              <option value="portfolio">Portfolio quarantine upload</option>
              <option value="privacy">Privacy &amp; visibility</option>
            </select>
          </Field>
          <Field htmlFor="hlp-ref" label="Correlation reference">
            <input id="hlp-ref" className="mf-input mf-mono" value={correlationId} onChange={(e) => setCorrelationId(e.target.value)} />
          </Field>
        </div>

        <Field htmlFor="hlp-note" label="Optional description" hint="Avoid sharing passwords, real IDs, or private scripts.">
          <textarea id="hlp-note" className="mf-textarea" value={narrative} onChange={(e) => setNarrative(e.target.value)} placeholder="Describe what happened…" />
        </Field>

        <div className="mf-card-subtle">
          <ToggleSwitch
            id="hlp-consent"
            checked={consentShare}
            onCheckedChange={setConsentShare}
            label="I consent to share the description text with support"
            hint="When off, the server strips the narrative automatically."
          />
        </div>

        <button type="submit" className="mf-btn mf-btn-primary" disabled={busy}>
          {busy ? 'Submitting…' : 'Open sanitized help case'}
        </button>
      </form>

      {receipt && (
        <div className="mf-card mf-stack-sm">
          <div className="mf-row"><CheckCircle2 size={18} color="#0f6b53" /><strong>Case receipt</strong></div>
          <div className="mf-muted">Case ID: <code className="mf-mono">{receipt.id}</code></div>
          <div className="mf-muted">Narrative stored: <strong>{receipt.narrative ? receipt.narrative : 'None (stripped by privacy default)'}</strong></div>
        </div>
      )}
    </div>
  );
}
