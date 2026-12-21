'use client';

import { Ban, History, Laptop, Mail, ShieldAlert, Trash2 } from 'lucide-react';
import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { Alert, Badge, Field } from '../../../components/ui';
import { apiFetch, formatApiError } from '../../../lib/api';
import { useAuth } from '../../../lib/auth-context';

interface SecurityEvent {
  id: string;
  seq: number;
  type: string;
  summary: string;
  occurredAt: number;
}

interface BlockedEntry {
  blockedId: string;
  createdAt: number;
}

export default function SecuritySettingsPage() {
  const { account, oidcUser, loading, refresh, signOut } = useAuth();
  const [events, setEvents] = useState<SecurityEvent[]>([]);
  const [blocks, setBlocks] = useState<BlockedEntry[]>([]);
  const [newEmail, setNewEmail] = useState('');
  const [blockId, setBlockId] = useState('');
  const [rotateDevice, setRotateDevice] = useState('studio-desktop');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ tone: 'info' | 'success' | 'warning' | 'danger'; text: string } | null>(null);

  const loadData = useCallback(async () => {
    if (!account) return;
    const ev = await apiFetch<{ events?: SecurityEvent[] }>(
      `auth/security-events?accountId=${encodeURIComponent(account.accountId)}`,
    );
    if (ev.ok) setEvents(ev.data.events ?? []);
    const me = await apiFetch<{ blockedAccounts?: BlockedEntry[] }>('profile/me');
    if (me.ok) setBlocks(me.data.blockedAccounts ?? []);
  }, [account]);

  useEffect(() => {
    if (account) {
      void loadData();
      setNewEmail(account.email);
    }
  }, [account, loadData]);
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const mfaErr = params.get('mfa_error');
    const reason = params.get('reason');
    if (mfaErr === 'account_changed') {
      setNotice({ tone: 'danger', text: 'MFA was not activated because you signed in with a different account. Use the exact same account.' });
    } else if (mfaErr === 'session_changed') {
      setNotice({ tone: 'danger', text: 'MFA was not activated because your browser session changed during verification. Try again.' });
    } else if (mfaErr === 'verification_required' && reason === 'missing_amr_otp') {
      setNotice({
        tone: 'danger',
        text: 'Your identity provider did not return a fresh authenticator OTP claim (amr: otp). Google-only accounts have no Keycloak password — use the local reviewer Keycloak account (from .\\tools\\setup-local-reviewer.ps1) for TOTP-gated review actions.',
      });
    } else if (mfaErr === 'verification_required' && reason === 'stale_auth_time') {
      setNotice({ tone: 'danger', text: 'Your authenticator verification was older than 5 minutes. Select Verify MFA and enter a fresh code.' });
    } else if (mfaErr) {
      setNotice({ tone: 'danger', text: 'MFA was not activated. Use the same account and verify a fresh authenticator code.' });
    } else if (params.get('mfa') === 'verified') {
      setNotice({ tone: 'success', text: 'MFA verified for this session.' });
    } else if (params.get('mfa') === 'setup_returned') {
      setNotice({ tone: 'info', text: 'Authenticator setup returned. Select Verify MFA to activate it for this session.' });
    }
  }, []);
  useEffect(()=>{
    if(!account?.reviewAccess?.mfaExpiresAt) return;
    const timer=setTimeout(()=>void refresh(),Math.max(0,new Date(account.reviewAccess.mfaExpiresAt).getTime()-Date.now()+100));
    return ()=>clearTimeout(timer);
  },[account?.reviewAccess?.mfaExpiresAt,refresh]);

  async function handleRevoke(deviceId: string, isCurrent: boolean) {
    if (isCurrent) {
      await signOut();
      return;
    }
    setBusy(true);
    const res = await apiFetch('auth/session/revoke', {
      method: 'POST',
      body: { deviceId },
      headers: { 'x-mf-current-device': '0' },
    });
    setBusy(false);
    if (!res.ok) {
      setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) });
      return;
    }
    await refresh();
    await loadData();
    setNotice({ tone: 'success', text: `Revoked session for device "${deviceId}".` });
  }

  async function handleRotate() {
    if (!rotateDevice.trim()) return;
    setBusy(true);
    const res = await apiFetch('auth/session/signin', { method: 'POST', body: { deviceId: rotateDevice.trim() } });
    setBusy(false);
    if (!res.ok) {
      setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) });
      return;
    }
    await refresh();
    await loadData();
    setNotice({ tone: 'success', text: `Session rotated to "${rotateDevice.trim()}". Old token invalidated.` });
  }

  async function handleChangeEmail() {
    if (!/@example\.invalid$/i.test(newEmail.trim())) {
      setNotice({ tone: 'danger', text: 'Local sandbox only accepts @example.invalid email addresses.' });
      return;
    }
    setBusy(true);
    const res = await apiFetch<{ challenge?: { token?: string } }>('auth/email/change', {
      method: 'POST',
      body: { newEmail: newEmail.trim() },
    });
    setBusy(false);
    if (!res.ok) {
      setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) });
      return;
    }
    await refresh();
    await loadData();
    setNotice({
      tone: 'warning',
      text: 'Email updated and old challenges revoked. Complete verification in Signup before creating or editing profile.',
    });
  }

  async function handleBlock() {
    if (!blockId.trim()) return;
    setBusy(true);
    const res = await apiFetch('profile/block', { method: 'POST', body: { blockedId: blockId.trim() } });
    setBusy(false);
    if (!res.ok) {
      setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) });
      return;
    }
    setBlockId('');
    await loadData();
    setNotice({ tone: 'success', text: 'Account blocked from mutual discovery and public profile views.' });
  }

  if (loading) return <div className="mf-card">Loading security center…</div>;
  if (!account) {
    return (
      <div className="mf-card mf-stack" style={{ maxWidth: 640, margin: '0 auto' }}>
        <h1 className="mf-h1">Sign in to manage security</h1>
        <p className="mf-lead">Session controls, email changes, and redacted security history are strictly owner-scoped.</p>
        <div className="mf-row">
          <Link href="/signup" className="mf-btn mf-btn-primary">Create account</Link>
          <Link href="/login" className="mf-btn mf-btn-secondary">Sign in</Link>
        </div>
      </div>
    );
  }

  return (
    <div className="mf-stack">
      <div className="mf-page-head">
        <div>
          <p className="mf-eyebrow">B03 · B04 · Security &amp; Privacy Center</p>
          <h1 className="mf-h1">Account security</h1>
          <p className="mf-lead">Manage active HttpOnly sessions, email verification, redacted audit events, and personal safety blocks.</p>
        </div>
        <span className="mf-mono mf-muted">ID: {account.accountId.slice(0, 8)}…</span>
      </div>

      {notice && <Alert tone={notice.tone}>{notice.text}</Alert>}

      <section className="mf-card mf-stack">
        <h2 className="mf-h2">Authenticator &amp; review access</h2>
        <p className="mf-muted">Set up an authenticator with your identity provider, then verify a fresh code to activate MFA for this session. Review permission is assigned separately.</p>
        <div className="mf-row">
          <Badge tone={account.reviewAccess?.grantExpiresAt ? 'success' : 'warning'}>{account.reviewAccess?.grantExpiresAt ? 'Project-review permission assigned' : 'No project-review permission'}</Badge>
          <Badge tone={account.reviewAccess?.mfaExpiresAt ? 'success' : 'warning'}>{account.reviewAccess?.mfaExpiresAt ? 'MFA verified for this session' : 'MFA verification required'}</Badge>
        </div>
        {account.reviewAccess?.mfaExpiresAt && <p className="mf-hint">MFA expires {new Date(account.reviewAccess.mfaExpiresAt).toLocaleTimeString()}. Verify again after expiry.</p>}
        {oidcUser ? (
          <div className="mf-stack-sm">
            {oidcUser.provider === 'google' && (
              <Alert tone="info">
                <strong>Signed in with Google:</strong> Your Google account has <strong>no Keycloak password</strong> (do not use &ldquo;Forgot password&rdquo; in Keycloak). Manage your Google password &amp; 2-Step Verification inside Google Account. For TOTP-gated project reviews or Vault creation in local dev, sign in with the separate <code>local-reviewer</code> Keycloak account created by <code>.\tools\setup-local-reviewer.ps1</code>.
              </Alert>
            )}
            {oidcUser.provider === 'keycloak' && (
              <p className="mf-hint" style={{ margin: 0 }}>
                For the local <code>local-reviewer</code> account, the password is shown once when you run <code>.\tools\setup-local-reviewer.ps1</code>. If you forgot it, run <code>.\tools\setup-local-reviewer.ps1 -ResetPassword</code> (no email reset needed locally).
              </p>
            )}
            <div className="mf-row" style={{ flexWrap: 'wrap' }}>
              <a className="mf-btn mf-btn-secondary" href={`/api/auth/oidc/start?purpose=setup-mfa&provider=${encodeURIComponent(oidcUser.provider === 'google' ? 'google' : 'keycloak')}`}>
                Set up authenticator
              </a>
              <a className="mf-btn mf-btn-primary" href={`/api/auth/oidc/start?purpose=verify-mfa&provider=${encodeURIComponent(oidcUser.provider === 'google' ? 'google' : 'keycloak')}`}>
                Verify MFA
              </a>
              <Link className="mf-btn mf-btn-secondary" href="/reviews">Open review workspace</Link>
            </div>
          </div>
        ) : (
          <div className="mf-stack-sm">
            <p className="mf-muted">Sign in through Keycloak to enroll an authenticator. Synthetic registration alone cannot enroll provider MFA.</p>
            <a className="mf-btn mf-btn-secondary" href="/api/auth/oidc/start?provider=keycloak">Sign in with Keycloak</a>
          </div>
        )}
      </section>

      <div className="mf-grid-2">
        <section className="mf-card mf-stack">
          <div className="mf-card-head">
            <div className="mf-row"><Laptop size={19} color="#0f6b53" /><h2 className="mf-h2" style={{ margin: 0 }}>Active sessions</h2></div>
            <Badge tone="info">{account.sessions.length}</Badge>
          </div>
          {account.sessions.map((s) => (
            <div key={s.sessionId} className="mf-card-subtle mf-row-between">
              <div>
                <strong>{s.deviceId}</strong> {s.isCurrent && <Badge tone="success">Current</Badge>}
                <div className="mf-hint">Expires {new Date(s.expiresAt).toLocaleTimeString()}</div>
              </div>
              <button
                type="button"
                className="mf-btn mf-btn-danger mf-btn-sm"
                disabled={busy}
                onClick={() => handleRevoke(s.deviceId, s.isCurrent)}
              >
                <Trash2 size={14} /> {s.isCurrent ? 'Sign out' : 'Revoke'}
              </button>
            </div>
          ))}
          <Field htmlFor="sec-device" label="Rotate current session to new device label">
            <div className="mf-row">
              <input id="sec-device" className="mf-input" style={{ flex: 1 }} value={rotateDevice} onChange={(e) => setRotateDevice(e.target.value)} />
              <button type="button" className="mf-btn mf-btn-secondary" disabled={busy} onClick={handleRotate}>Rotate</button>
            </div>
          </Field>
        </section>

        <div className="mf-stack">
          <section className="mf-card mf-stack">
            <div className="mf-row"><Mail size={19} color="#0f6b53" /><h2 className="mf-h2" style={{ margin: 0 }}>Change email address</h2></div>
            <p className="mf-muted" style={{ margin: 0 }}>Current: <strong>{account.email}</strong>. Changing resets verification and revokes prior email challenges.</p>
            <Field htmlFor="sec-email" label="New synthetic email">
              <div className="mf-row">
                <input id="sec-email" type="email" className="mf-input" style={{ flex: 1 }} value={newEmail} onChange={(e) => setNewEmail(e.target.value)} />
                <button type="button" className="mf-btn mf-btn-secondary" disabled={busy} onClick={handleChangeEmail}>Update</button>
              </div>
            </Field>
          </section>

          <section className="mf-card mf-stack">
            <div className="mf-row"><Ban size={19} color="#b42318" /><h2 className="mf-h2" style={{ margin: 0 }}>Personal safety blocks</h2></div>
            <p className="mf-muted" style={{ margin: 0 }}>Blocked accounts cannot view your public card or appear in your projections (`MF-038`).</p>
            <Field htmlFor="sec-block" label="Target account UUID">
              <div className="mf-row">
                <input id="sec-block" className="mf-input mf-mono" style={{ flex: 1 }} placeholder="00000000-0000-0000-0000-000000000000" value={blockId} onChange={(e) => setBlockId(e.target.value)} />
                <button type="button" className="mf-btn mf-btn-danger" disabled={busy || !blockId.trim()} onClick={handleBlock}>Block</button>
              </div>
            </Field>
            {blocks.length > 0 && (
              <div className="mf-stack-sm">
                {blocks.map((b) => (
                  <div key={b.blockedId} className="mf-card-subtle mf-row-between">
                    <span className="mf-mono">{b.blockedId}</span>
                    <Badge tone="danger">Blocked</Badge>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      </div>

      <section className="mf-card mf-stack">
        <div className="mf-row-between">
          <div className="mf-row"><History size={19} color="#0f6b53" /><h2 className="mf-h2" style={{ margin: 0 }}>Security event timeline</h2></div>
          <Badge tone="neutral">Redacted · Self-only</Badge>
        </div>
        {events.length === 0 ? (
          <p className="mf-muted" style={{ margin: 0 }}>No security events recorded yet.</p>
        ) : (
          <div className="mf-table-wrap">
            <table className="mf-table">
              <thead><tr><th>#</th><th>Event</th><th>Recorded</th></tr></thead>
              <tbody>
                {events.map((ev) => (
                  <tr key={ev.id}>
                    <td className="mf-mono">{ev.seq}</td>
                    <td><Badge tone="info">{ev.type}</Badge></td>
                    <td className="mf-muted">{new Date(ev.occurredAt).toLocaleString()}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <Alert tone="info">
        <ShieldAlert size={15} style={{ verticalAlign: '-2px', marginRight: 5 }} />
        Officer case-claim (`auth/cases/claim`) stays strictly gated behind provider MFA assertions and timed grants — no default staff permissions are provisioned.
      </Alert>
    </div>
  );
}
