'use client';

import { ArrowRight, CheckCircle2, KeyRound, Laptop, LogOut, ShieldCheck } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { SocialAuthButtons } from '../../components/social-auth';
import { Alert, Badge, Disclosure, Field } from '../../components/ui';
import { apiFetch, formatApiError } from '../../lib/api';
import { useAuth } from '../../lib/auth-context';
import { getStageTargetUrl } from '../../lib/onboarding-machine';

export default function LoginPage() {
  const router = useRouter();
  const { account, oidcUser, loading, refresh, signOutOidc, stage } = useAuth();
  const [deviceId, setDeviceId] = useState('web-browser-1');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ tone: 'info' | 'success' | 'danger'; text: string } | null>(null);

  const [next, setNext] = useState<string>();
  const [bridgeMissing, setBridgeMissing] = useState(false);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    setNext(params.get('next') ?? undefined);
    const err = params.get('oidc_error');
    const status = params.get('oidc_status');
    if (err) {
      setNotice({ tone: 'danger', text: `Sign-in failed (${err.replaceAll('_', ' ')}). Check Keycloak/Google settings and try again.` });
    } else if (status === 'connected') {
      setBridgeMissing(true);
      setNotice({
        tone: 'danger',
        text: 'Keycloak verified your identity, but the local PostgreSQL session bridge is disabled because OIDC_ISSUER is missing from .env.local.',
      });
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
    <div style={{ maxWidth: 480, margin: '1rem auto' }} className="mf-stack">
      <div style={{ textAlign: 'center', marginBottom: '0.4rem' }}>
        <p className="mf-eyebrow">Account Access</p>
        <h1 className="mf-h1" style={{ fontSize: '2rem' }}>{oidcUser && account ? 'Account connected' : oidcUser ? 'Finish connecting account' : 'Sign in'}</h1>
        <p className="mf-lead" style={{ margin: '0 auto' }}>
          {oidcUser && account
            ? 'Your single sign-on and studio profile session are active.'
            : 'Continue with Google or Keycloak to pick up right where you left off.'}
        </p>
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
                  href={getStageTargetUrl(stage)}
                  className="mf-btn mf-btn-primary"
                >
                  {stage === 'READY' ? 'Open workspace' : 'Continue account setup'}
                  <ArrowRight size={15} />
                </Link>
                <Link href="/profile/edit" className="mf-btn mf-btn-secondary">Profile workspace</Link>
              </div>
            ) : bridgeMissing ? (
              <Alert tone="danger">
                Your identity was verified by Keycloak, but <code>OIDC_ISSUER</code> is not set in <code>.env.local</code>, so the app cannot create a PostgreSQL profile session yet. Add <code>OIDC_ISSUER=http://127.0.0.1:18080/realms/manfund</code> to <code>.env.local</code> and restart <code>.\tools\studio.ps1</code>, or create a synthetic account below.
              </Alert>
            ) : (
              <Alert tone="info">
                Your Google / Keycloak identity is verified, but your local PostgreSQL session is missing or expired. Click below to re-link your session cleanly.
                <div style={{ marginTop: '0.6rem' }}>
                  <a href={`/api/auth/oidc/start?provider=${oidcUser.provider === 'google' ? 'google' : 'keycloak'}`} className="mf-btn mf-btn-primary mf-btn-sm">
                    Re-link session <ArrowRight size={14} />
                  </a>
                </div>
              </Alert>
            )}
          </div>
        ) : (
          <div className="mf-stack-sm">
            <SocialAuthButtons mode="signin" next={next} />
          <Disclosure summary="Password & local reviewer help">
            <p className="mf-hint" style={{ margin: 0 }}>
              Google accounts have <strong>no Keycloak password</strong> (do not use &ldquo;Forgot password&rdquo; in Keycloak). For the local reviewer account (<code>local-reviewer</code>), run <code>.\tools\setup-local-reviewer.ps1 -ResetPassword</code> to print a fresh password without needing email.
            </p>
          </Disclosure>
          </div>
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

          <Disclosure summary="Rotate device session (advanced)">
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
          </Disclosure>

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
          </div>
        </div>
      )}
    </div>
  );
}
