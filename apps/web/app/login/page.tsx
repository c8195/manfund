'use client';

import { ArrowRight, KeyRound, Laptop, ShieldCheck } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { Alert, Badge, Field } from '../../components/ui';
import { apiFetch, formatApiError } from '../../lib/api';
import { useAuth } from '../../lib/auth-context';

export default function LoginPage() {
  const router = useRouter();
  const { account, loading, refresh } = useAuth();
  const [deviceId, setDeviceId] = useState('web-browser-1');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ tone: 'info' | 'success' | 'danger'; text: string } | null>(null);

  async function handleRotateDevice(e: React.FormEvent) {
    e.preventDefault();
    if (!deviceId.trim()) {
      setNotice({ tone: 'danger', text: 'Enter a device label (e.g. studio-laptop).' });
      return;
    }
    setBusy(true);
    setNotice(null);
    const res = await apiFetch('auth/session/signin', {
      method: 'POST',
      body: { deviceId: deviceId.trim() },
    });
    setBusy(false);
    if (!res.ok) {
      setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) });
      return;
    }
    await refresh();
    setNotice({ tone: 'success', text: `Session rotated for device "${deviceId.trim()}". Old session token revoked and HttpOnly cookie replaced.` });
  }

  return (
    <div style={{ maxWidth: 640, margin: '0 auto' }}>
      <div className="mf-page-head">
        <div>
          <p className="mf-eyebrow">B03 · Session Management</p>
          <h1 className="mf-h1">Sign in &amp; device sessions</h1>
          <p className="mf-lead">Local sandbox sessions use an HttpOnly cookie bound to the synthetic OIDC provider (Keycloak PKCE login is wired externally in R01).</p>
        </div>
      </div>

      {notice && <Alert tone={notice.tone}>{notice.text}</Alert>}

      {loading ? (
        <div className="mf-card">Checking active session…</div>
      ) : account ? (
        <div className="mf-card mf-stack">
          <div className="mf-card-head">
            <div className="mf-row">
              <ShieldCheck size={20} color="#0f6b53" />
              <div>
                <h2 className="mf-h2">Active session detected</h2>
                <p className="mf-muted" style={{ margin: 0 }}>{account.email}</p>
              </div>
            </div>
            <Badge tone={account.ageEligible && account.status === 'CONTACTS_VERIFIED' ? 'success' : 'warning'}>
              {account.ageEligible && account.status === 'CONTACTS_VERIFIED' ? 'Verified' : 'Incomplete'}
            </Badge>
          </div>

          <p className="mf-muted" style={{ margin: 0 }}>
            Rotate your HttpOnly session to bind it to a new named device. Any previous token for this session is immediately revoked in PostgreSQL.
          </p>

          <form className="mf-stack" onSubmit={handleRotateDevice}>
            <Field htmlFor="login-device" label="Device label" hint="Example: studio-laptop, onset-tablet, review-browser">
              <div className="mf-row">
                <input id="login-device" className="mf-input" style={{ flex: 1 }} value={deviceId} onChange={(e) => setDeviceId(e.target.value)} />
                <button type="submit" className="mf-btn mf-btn-primary" disabled={busy || !account.ageEligible || account.status !== 'CONTACTS_VERIFIED'}>
                  <Laptop size={16} />
                  {busy ? 'Rotating…' : 'Rotate session'}
                </button>
              </div>
            </Field>
          </form>

          <div className="mf-row">
            <button type="button" className="mf-btn mf-btn-secondary" onClick={() => router.push('/profile/edit')}>
              Open profile editor <ArrowRight size={15} />
            </button>
            <Link href="/settings/security" className="mf-btn mf-btn-ghost">Manage all sessions</Link>
          </div>
        </div>
      ) : (
        <div className="mf-card mf-stack">
          <div className="mf-row">
            <KeyRound size={22} color="#0f6b53" />
            <h2 className="mf-h2" style={{ margin: 0 }}>No active local session</h2>
          </div>
          <p className="mf-lead">
            In this offline synthetic sandbox, passwords and live external OIDC login screens are intentionally disabled. Create a synthetic account to start an HttpOnly cookie session that persists across browser refreshes.
          </p>
          <Alert tone="info">
            When deployed with Keycloak (`R01`), this screen redirects to OIDC Authorization Code + PKCE with optional TOTP/WebAuthn MFA.
          </Alert>
          <div className="mf-row">
            <Link href="/signup" className="mf-btn mf-btn-primary">
              Create synthetic account
              <ArrowRight size={16} />
            </Link>
            <Link href="/studio" className="mf-btn mf-btn-secondary">Open Developer Hub</Link>
          </div>
        </div>
      )}
    </div>
  );
}
