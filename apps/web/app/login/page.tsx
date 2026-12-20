'use client';

import { ArrowRight, CheckCircle2, KeyRound, Laptop, LogOut, ShieldCheck } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { SocialAuthButtons } from '../../components/social-auth';
import { Alert, Badge, Field } from '../../components/ui';
import { apiFetch, formatApiError } from '../../lib/api';
import { useAuth } from '../../lib/auth-context';

export default function LoginPage() {
  const router = useRouter();
  const { account, oidcUser, loading, refresh, signOutOidc } = useAuth();
  const [deviceId, setDeviceId] = useState('web-browser-1');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ tone: 'info' | 'success' | 'danger'; text: string } | null>(null);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    const err = params.get('oidc_error');
    const status = params.get('oidc_status');
    if (err) {
      setNotice({ tone: 'danger', text: `Sign-in failed (${err.replaceAll('_', ' ')}). Check Keycloak/Google settings and try again.` });
    } else if (status === 'connected') {
      setNotice({ tone: 'success', text: 'Signed in via Keycloak OIDC + PKCE (S256). RS256 ID token verified against live JWKS.' });
    }
  }, []);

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
    <div style={{ maxWidth: 640, margin: '0 auto' }} className="mf-stack">
      <div className="mf-page-head">
        <div>
          <p className="mf-eyebrow">B03 · Google OAuth, Keycloak OIDC &amp; MFA</p>
          <h1 className="mf-h1">Sign in</h1>
          <p className="mf-lead">Continue with Google or Keycloak (with TOTP MFA &amp; any social provider configured in your realm).</p>
        </div>
      </div>

      {notice && <Alert tone={notice.tone}>{notice.text}</Alert>}

      <section className="mf-card mf-stack">
        <div className="mf-card-head">
          <h2 className="mf-h2" style={{ margin: 0 }}>Single sign-on (Live local Keycloak)</h2>
          <Badge tone={oidcUser ? 'success' : 'info'}>{oidcUser ? 'Connected' : 'PKCE S256'}</Badge>
        </div>

        {oidcUser ? (
          <div className="mf-stack">
            <div className="mf-card-subtle mf-row-between">
              <div className="mf-row">
                <CheckCircle2 size={22} color="#0f6b53" />
                <div>
                  <strong>{oidcUser.name}</strong>
                  <div className="mf-muted">{oidcUser.email}</div>
                  <div className="mf-hint">
                    Provider: {oidcUser.provider} · Email verified: {oidcUser.emailVerified ? 'Yes' : 'No'} · sub: <code className="mf-mono">{oidcUser.subject.slice(0, 12)}…</code>
                  </div>
                </div>
              </div>
              <button type="button" className="mf-btn mf-btn-danger mf-btn-sm" onClick={signOutOidc}>
                <LogOut size={14} /> Sign out
              </button>
            </div>
            {account ? (
              <div className="mf-row">
                <Link
                  href={account.status === 'CONTACTS_VERIFIED' && account.ageEligible ? '/onboarding' : '/signup'}
                  className="mf-btn mf-btn-primary"
                >
                  {account.status === 'CONTACTS_VERIFIED' && account.ageEligible
                    ? 'Continue onboarding'
                    : 'Complete OTP & 18+ consent'}
                  <ArrowRight size={15} />
                </Link>
                <Link href="/profile/edit" className="mf-btn mf-btn-secondary">Profile workspace</Link>
              </div>
            ) : (
              <Alert tone="info">
                Your Google / Keycloak identity is verified. Click below to finish linking your PostgreSQL profile session and continue to Mobile OTP, Onboarding, Profile, Portfolio, Security &amp; Help.
                <div style={{ marginTop: '0.6rem' }}>
                  <a href={`/api/auth/oidc/start?provider=${oidcUser.provider === 'google' ? 'google' : 'keycloak'}`} className="mf-btn mf-btn-primary mf-btn-sm">
                    Continue account setup <ArrowRight size={14} />
                  </a>
                </div>
              </Alert>
            )}
          </div>
        ) : (
          <SocialAuthButtons mode="signin" />
        )}
      </section>

      {loading ? (
        <div className="mf-card">Checking local sandbox session…</div>
      ) : account ? (
        <div className="mf-card mf-stack">
          <div className="mf-card-head">
            <div className="mf-row">
              <ShieldCheck size={20} color="#0f6b53" />
              <div>
                <h2 className="mf-h2">Local sandbox session active</h2>
                <p className="mf-muted" style={{ margin: 0 }}>{account.email}</p>
              </div>
            </div>
            <Badge tone={account.ageEligible && account.status === 'CONTACTS_VERIFIED' ? 'success' : 'warning'}>
              {account.ageEligible && account.status === 'CONTACTS_VERIFIED' ? 'Verified' : 'Incomplete'}
            </Badge>
          </div>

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
            <KeyRound size={20} color="#0f6b53" />
            <h2 className="mf-h3" style={{ margin: 0 }}>No active local session</h2>
          </div>
          <p className="mf-muted" style={{ margin: 0 }}>
            Prefer testing the offline PostgreSQL RLS profile wizard without Google? Create a synthetic account below.
          </p>
          <div className="mf-row">
            <Link href="/signup" className="mf-btn mf-btn-secondary">
              Create synthetic account
              <ArrowRight size={16} />
            </Link>
            <Link href="/studio" className="mf-btn mf-btn-ghost">Open Developer Hub</Link>
          </div>
        </div>
      )}
    </div>
  );
}
