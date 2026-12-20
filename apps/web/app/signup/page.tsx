'use client';

import { ArrowRight, CheckCircle2, Mail, RefreshCw, ShieldCheck, Smartphone } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { SocialAuthButtons } from '../../components/social-auth';
import { Alert, Badge, Field, Stepper, ToggleSwitch } from '../../components/ui';
import { apiFetch, formatApiError } from '../../lib/api';
import { useAuth } from '../../lib/auth-context';

export default function SignupPage() {
  const router = useRouter();
  const { account, loading, refresh } = useAuth();
  const [subject, setSubject] = useState('creator-demo-1');
  const [email, setEmail] = useState('creator@example.invalid');
  const [newEmail, setNewEmail] = useState('');
  const [showChangeEmail, setShowChangeEmail] = useState(false);

  const [emailToken, setEmailToken] = useState('');
  const [phone, setPhone] = useState('+910000000042');
  const [otpCode, setOtpCode] = useState('');
  const [otpExpiresAt, setOtpExpiresAt] = useState<number | null>(null);

  const [ageYears, setAgeYears] = useState(25);
  const [isAdultConfirmed, setIsAdultConfirmed] = useState(true);
  const [termsGranted, setTermsGranted] = useState(true);
  const [privacyGranted, setPrivacyGranted] = useState(true);
  const [marketingGranted, setMarketingGranted] = useState(false);

  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ tone: 'info' | 'success' | 'warning' | 'danger'; text: string } | null>(null);

  const currentStep = !account
    ? 0
    : account.status === 'INCOMPLETE_EMAIL_REQUIRED'
      ? 1
      : account.status === 'INCOMPLETE_PHONE_REQUIRED'
        ? 2
        : !account.ageEligible
          ? 3
          : 4;

  useEffect(() => {
    if (account?.email && !newEmail) {
      setNewEmail(account.email);
    }
  }, [account?.email, newEmail]);

  async function handleRegister(e: React.FormEvent) {
    e.preventDefault();
    if (!/^[a-zA-Z0-9_-]{1,100}$/.test(subject.trim())) {
      setNotice({ tone: 'danger', text: 'Subject ID must be 1–100 letters, numbers, underscores, or hyphens.' });
      return;
    }
    if (!/@example\.invalid$/i.test(email.trim())) {
      setNotice({ tone: 'danger', text: 'Local sandbox only accepts synthetic @example.invalid email addresses.' });
      return;
    }
    setBusy(true);
    setNotice(null);
    const res = await apiFetch<{
      challenge?: { token?: string };
      account?: { accountId: string };
    }>('auth/register', {
      method: 'POST',
      body: {
        issuer: 'https://idp.synthetic.invalid/realms/manfund',
        audience: 'manfund-web-synthetic',
        subject: subject.trim(),
        email: email.trim(),
      },
    });
    setBusy(false);
    if (!res.ok) {
      setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) });
      return;
    }
    setEmailToken(res.data.challenge?.token ?? '');
    await refresh();
    router.replace('/signup?step=email');
    setNotice({ tone: 'success', text: 'Account created! Verify your email token below.' });
  }

  async function handleVerifyEmail() {
    setBusy(true);
    setNotice(null);
    const res = await apiFetch('auth/email/verify', {
      method: 'POST',
      body: { token: emailToken.trim() },
    });
    setBusy(false);
    if (!res.ok) {
      setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) });
      return;
    }
    setEmailToken('');
    await refresh();
    router.replace('/signup?step=otp');
    setNotice({ tone: 'success', text: 'Email verified. Request a mobile OTP code next.' });
  }

  async function handleChangeEmail() {
    if (!/@example\.invalid$/i.test(newEmail.trim())) {
      setNotice({ tone: 'danger', text: 'Use a synthetic @example.invalid email address.' });
      return;
    }
    setBusy(true);
    setNotice(null);
    const res = await apiFetch<{ challenge?: { token?: string } }>('auth/email/change', {
      method: 'POST',
      body: { newEmail: newEmail.trim() },
    });
    setBusy(false);
    if (!res.ok) {
      setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) });
      return;
    }
    setEmailToken(res.data.challenge?.token ?? '');
    setShowChangeEmail(false);
    await refresh();
    setNotice({ tone: 'info', text: 'Email updated and old challenges revoked. Verify the new challenge token.' });
  }

  async function handleResendEmailToken() {
    if (!account?.email) return;
    setBusy(true);
    setNotice(null);
    const res = await apiFetch<{ challenge?: { token?: string } }>('auth/email/change', {
      method: 'POST',
      body: { newEmail: account.email },
    });
    setBusy(false);
    if (!res.ok) {
      setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) });
      return;
    }
    setEmailToken(res.data.challenge?.token ?? '');
    await refresh();
    setNotice({ tone: 'info', text: 'Fresh single-use verification token issued. Select Verify email to continue.' });
  }

  async function handleIssueOtp() {
    if (!/^\+91000000[0-9]{4}$/.test(phone.trim())) {
      setNotice({ tone: 'danger', text: 'Use synthetic phone format +91000000XXXX (last 4 digits).' });
      return;
    }
    setBusy(true);
    setNotice(null);
    const res = await apiFetch<{ code?: string; expiresAt?: number }>('auth/otp/issue', {
      method: 'POST',
      body: { phone: phone.trim(), purpose: 'REGISTRATION' },
    });
    setBusy(false);
    if (!res.ok) {
      setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) });
      return;
    }
    setOtpCode(res.data.code ?? '');
    setOtpExpiresAt(res.data.expiresAt ?? null);
    setNotice({ tone: 'info', text: 'Simulated OTP issued locally (previous codes invalidated). Select Verify OTP.' });
  }

  async function handleVerifyOtp() {
    setBusy(true);
    setNotice(null);
    const res = await apiFetch('auth/otp/verify', {
      method: 'POST',
      body: { phone: phone.trim(), purpose: 'REGISTRATION', code: otpCode.trim() },
    });
    setBusy(false);
    if (!res.ok) {
      setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) });
      return;
    }
    setOtpCode('');
    await refresh();
    router.replace('/signup?step=consent');
    setNotice({ tone: 'success', text: 'Mobile OTP verified. Complete the 18+ age gate and consent choices below.' });
  }

  async function handleConsent() {
    setBusy(true);
    setNotice(null);
    const res = await apiFetch<{ ageEligible?: boolean }>('auth/consent', {
      method: 'POST',
      body: {
        isAdultConfirmed,
        ageYears: Number(ageYears),
        consents: [
          { purpose: 'terms_of_service', noticeVersion: '2026-12-v1', granted: termsGranted },
          { purpose: 'privacy_notice', noticeVersion: '2026-12-v1', granted: privacyGranted },
          { purpose: 'marketing', noticeVersion: '2026-12-v1', granted: marketingGranted },
        ],
      },
    });
    setBusy(false);
    if (!res.ok) {
      setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) });
      return;
    }
    await refresh();
    if (res.data.ageEligible) {
      setNotice({ tone: 'success', text: 'Verification complete! Taking you to onboarding…' });
      router.replace('/onboarding');
    } else {
      setNotice({ tone: 'warning', text: 'This pilot is strictly for adults aged 18 and over. Profile creation remains blocked.' });
    }
  }

  if (loading) {
    return <div className="mf-card">Checking your session…</div>;
  }

  return (
    <div style={{ maxWidth: 820, margin: '0 auto' }}>
      <div className="mf-page-head">
        <div>
          <p className="mf-eyebrow">Step-by-step setup</p>
          <h1 className="mf-h1">Create &amp; verify your account</h1>
          <p className="mf-lead">Complete each step in order to unlock onboarding and your film crew profile.</p>
        </div>
        {!account && <Link href="/login" className="mf-btn mf-btn-secondary mf-btn-sm">Already have an account?</Link>}
      </div>

      <Stepper steps={['Account', 'Email', 'Mobile OTP', '18+ Consent', 'Ready']} currentIndex={currentStep} />

      {notice && <Alert tone={notice.tone}>{notice.text}</Alert>}

      {currentStep === 0 && (
        <div className="mf-stack">
          <section className="mf-card mf-stack">
            <div className="mf-card-head">
              <h2 className="mf-h2" style={{ margin: 0 }}>Sign up with Google or Keycloak</h2>
              <Badge tone="info">OIDC PKCE</Badge>
            </div>
            <SocialAuthButtons mode="signup" />
          </section>

          <form className="mf-card mf-stack" onSubmit={handleRegister}>
          <div className="mf-card-head">
            <div>
              <h2 className="mf-h2">Step 1 · Register synthetic identity</h2>
              <p className="mf-muted" style={{ margin: 0 }}>Bound to unique `(issuer, subject, audience)` — matching emails never merge portfolios.</p>
            </div>
            <Badge tone="info">Local Sandbox</Badge>
          </div>
          <div className="mf-grid-2">
            <Field htmlFor="reg-subject" label="Synthetic OIDC subject" hint="Unique ID, e.g. creator-demo-1">
              <input id="reg-subject" className="mf-input" value={subject} onChange={(e) => setSubject(e.target.value)} required />
            </Field>
            <Field htmlFor="reg-email" label="Synthetic email" hint="Must end with @example.invalid">
              <input id="reg-email" type="email" className="mf-input" value={email} onChange={(e) => setEmail(e.target.value)} required />
            </Field>
          </div>
          <div className="mf-row">
            <button type="submit" className="mf-btn mf-btn-primary" disabled={busy}>
              {busy ? 'Creating…' : 'Create account & issue email token'}
              <ArrowRight size={16} />
            </button>
          </div>
        </form>
        </div>
      )}

      {account && currentStep === 1 && (
        <div className="mf-card mf-stack">
          <div className="mf-card-head">
            <div className="mf-row">
              <Mail size={20} color="#0f6b53" />
              <div>
                <h2 className="mf-h2">Step 2 · Verify your email</h2>
                <p className="mf-muted" style={{ margin: 0 }}>Pending verification for <strong>{account.email}</strong></p>
              </div>
            </div>
            <button type="button" className="mf-btn mf-btn-ghost mf-btn-sm" onClick={() => setShowChangeEmail((v) => !v)}>
              <RefreshCw size={14} /> Change email
            </button>
          </div>

          {showChangeEmail && (
            <div className="mf-card-subtle mf-stack-sm">
              <Field htmlFor="change-email" label="New synthetic email" hint="Revokes all pending email challenges immediately.">
                <div className="mf-row">
                  <input id="change-email" type="email" className="mf-input" style={{ flex: 1 }} value={newEmail} onChange={(e) => setNewEmail(e.target.value)} />
                  <button type="button" className="mf-btn mf-btn-secondary" disabled={busy} onClick={handleChangeEmail}>
                    Update email
                  </button>
                </div>
              </Field>
            </div>
          )}

          <Field htmlFor="email-token" label="Single-use email challenge token" hint="Auto-filled after signup. If you reloaded the page, select Resend token.">
            <input id="email-token" type="password" className="mf-input mf-mono" value={emailToken} onChange={(e) => setEmailToken(e.target.value)} />
          </Field>
          <div className="mf-row">
            <button type="button" className="mf-btn mf-btn-primary" disabled={busy || !emailToken.trim()} onClick={handleVerifyEmail}>
              Verify email
            </button>
            <button type="button" className="mf-btn mf-btn-secondary" disabled={busy} onClick={handleResendEmailToken}>
              <RefreshCw size={14} /> Resend token
            </button>
          </div>
        </div>
      )}

      {account && currentStep === 2 && (
        <div className="mf-card mf-stack">
          <div className="mf-card-head">
            <div className="mf-row">
              <Smartphone size={20} color="#0f6b53" />
              <div>
                <h2 className="mf-h2">Step 3 · Mobile OTP verification</h2>
                <p className="mf-muted" style={{ margin: 0 }}>Registration-scoped OTP (3 retry cap, resend invalidates previous codes, phone never disclosed).</p>
              </div>
            </div>
            <Badge tone="success">Email verified</Badge>
          </div>

          <Field htmlFor="otp-phone" label="Synthetic mobile number" hint="Format: +910000000000 to +910000009999">
            <div className="mf-row">
              <input id="otp-phone" className="mf-input mf-mono" style={{ flex: 1 }} value={phone} onChange={(e) => setPhone(e.target.value)} />
              <button type="button" className="mf-btn mf-btn-secondary" disabled={busy} onClick={handleIssueOtp}>
                {otpExpiresAt ? 'Resend OTP' : 'Send OTP'}
              </button>
            </div>
          </Field>

          <Field htmlFor="otp-code" label="6-digit OTP code" hint={otpExpiresAt ? `Expires at ${new Date(otpExpiresAt).toLocaleTimeString()}` : 'Request an OTP above to simulate delivery.'}>
            <div className="mf-row">
              <input id="otp-code" className="mf-input mf-mono" style={{ maxWidth: 200 }} value={otpCode} onChange={(e) => setOtpCode(e.target.value)} placeholder="000000" />
              <button type="button" className="mf-btn mf-btn-primary" disabled={busy || !otpCode.trim()} onClick={handleVerifyOtp}>
                Verify OTP
              </button>
            </div>
          </Field>
        </div>
      )}

      {account && currentStep === 3 && (
        <div className="mf-card mf-stack">
          <div className="mf-card-head">
            <div className="mf-row">
              <ShieldCheck size={20} color="#0f6b53" />
              <div>
                <h2 className="mf-h2">Step 4 · Adult eligibility &amp; consent</h2>
                <p className="mf-muted" style={{ margin: 0 }}>Mandatory terms and privacy notices are recorded separately from optional marketing.</p>
              </div>
            </div>
            <Badge tone="success">Contacts verified</Badge>
          </div>

          <div className="mf-grid-2">
            <Field htmlFor="age-years" label="Age (years)" hint="Pilot is strictly limited to adults aged 18+.">
              <input id="age-years" type="number" min={13} max={120} className="mf-input" value={ageYears} onChange={(e) => setAgeYears(Number(e.target.value))} />
            </Field>
          </div>

          <div className="mf-card-subtle mf-stack">
            <ToggleSwitch
              id="consent-adult"
              checked={isAdultConfirmed}
              onCheckedChange={setIsAdultConfirmed}
              label="I confirm I am 18 years or older"
            />
            <ToggleSwitch
              id="consent-terms"
              checked={termsGranted}
              onCheckedChange={setTermsGranted}
              label="Accept Terms of Service (v2026-12-v1)"
              hint="Required to create a creator profile."
            />
            <ToggleSwitch
              id="consent-privacy"
              checked={privacyGranted}
              onCheckedChange={setPrivacyGranted}
              label="Accept Privacy Notice (v2026-12-v1)"
              hint="Required. Private fields stay behind RLS."
            />
            <ToggleSwitch
              id="consent-marketing"
              checked={marketingGranted}
              onCheckedChange={setMarketingGranted}
              label="Optional marketing updates"
              hint="You can decline this and still use every feature."
            />
          </div>

          <div className="mf-row">
            <button type="button" className="mf-btn mf-btn-primary" disabled={busy || !termsGranted || !privacyGranted} onClick={handleConsent}>
              Save eligibility &amp; consent
              <ArrowRight size={16} />
            </button>
          </div>
        </div>
      )}

      {account && currentStep === 4 && (
        <div className="mf-card mf-stack" style={{ textAlign: 'center', alignItems: 'center', padding: '2.25rem 1.5rem' }}>
          <CheckCircle2 size={44} color="#0f6b53" />
          <h2 className="mf-h2">Account verified &amp; ready</h2>
          <p className="mf-lead">
            <strong>{account.email}</strong> passed email verification, mobile OTP, and 18+ consent. Continue to choose your film craft and reserve your unique handle.
          </p>
          <div className="mf-row" style={{ justifyContent: 'center' }}>
            <Link href="/onboarding" className="mf-btn mf-btn-primary">
              Start onboarding
              <ArrowRight size={16} />
            </Link>
            <Link href="/profile/edit" className="mf-btn mf-btn-secondary">
              Go to profile editor
            </Link>
          </div>
        </div>
      )}
    </div>
  );
}
