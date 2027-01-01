'use client';

import { ArrowRight, CheckCircle2, KeyRound, Laptop, LogOut, ShieldCheck } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { normalizeAuthUserError } from '../../../../packages/identity/auth-errors.mjs';
import { SocialAuthButtons } from '../../components/social-auth';
import { Alert, Badge, Disclosure, Field, Skeleton } from '../../components/ui';
import { apiPost, formatApiError } from '../../lib/api';
import { useAuth } from '../../lib/auth-context';
import { useI18n, type Locale } from '../../lib/i18n';
import { getStageTargetUrl } from '../../lib/onboarding-machine';

const LOGIN_COPY: Record<
  Locale,
  {
    eyebrow: string;
    connected: string;
    finish: string;
    signIn: string;
    leadConnected: string;
    leadDefault: string;
    ssoTitle: string;
    connectedBadge: string;
    openWorkspace: string;
    continueSetup: string;
    profileWorkspace: string;
    relinkSession: string;
    pwHelpSummary: string;
    pwHelpBody: string;
    checkingSession: string;
    sandboxActive: string;
    verified: string;
    incomplete: string;
    rotateSummary: string;
    deviceLabel: string;
    deviceHint: string;
    rotating: string;
    rotateBtn: string;
    openProfileEditor: string;
    manageSessions: string;
    noActiveSession: string;
    noSessionHint: string;
    createSynthetic: string;
  }
> = {
  en: {
    eyebrow: 'Account Access',
    connected: 'Account connected',
    finish: 'Finish connecting account',
    signIn: 'Sign in',
    leadConnected: 'Your single sign-on and studio profile session are active.',
    leadDefault: 'Continue with Google or Keycloak to pick up right where you left off.',
    ssoTitle: 'Single sign-on (Live local Keycloak)',
    connectedBadge: 'Connected',
    openWorkspace: 'Open workspace',
    continueSetup: 'Continue account setup',
    profileWorkspace: 'Profile workspace',
    relinkSession: 'Re-link session',
    pwHelpSummary: 'Password & local reviewer help',
    pwHelpBody: 'Google accounts have no Keycloak password (do not use “Forgot password” in Keycloak). For the local reviewer account (local-reviewer), run .\\tools\\setup-local-reviewer.ps1 -ResetPassword to print a fresh password without needing email.',
    checkingSession: 'Checking local sandbox session…',
    sandboxActive: 'Local sandbox session active',
    verified: 'Verified',
    incomplete: 'Incomplete',
    rotateSummary: 'Rotate device session (advanced)',
    deviceLabel: 'Device label',
    deviceHint: 'Example: studio-laptop, onset-tablet, review-browser',
    rotating: 'Rotating…',
    rotateBtn: 'Rotate session',
    openProfileEditor: 'Open profile editor',
    manageSessions: 'Manage all sessions',
    noActiveSession: 'No active local session',
    noSessionHint: 'Prefer testing the offline PostgreSQL RLS profile wizard without Google? Create a synthetic account below.',
    createSynthetic: 'Create synthetic account',
  },
  hi: {
    eyebrow: 'खाता प्रवेश',
    connected: 'खाता जुड़ा हुआ है',
    finish: 'खाता जोड़ना पूरा करें',
    signIn: 'साइन इन',
    leadConnected: 'आपका सिंगल साइन-ऑन और स्टूडियो प्रोफ़ाइल सत्र सक्रिय है।',
    leadDefault: 'जहाँ आपने छोड़ा था वहीं से जारी रखने के लिए Google या Keycloak से आगे बढ़ें।',
    ssoTitle: 'सिंगल साइन-ऑन (स्थानीय Keycloak)',
    connectedBadge: 'कनेक्टेड',
    openWorkspace: 'कार्यक्षेत्र खोलें',
    continueSetup: 'खाता सेटअप जारी रखें',
    profileWorkspace: 'प्रोफ़ाइल कार्यक्षेत्र',
    relinkSession: 'सत्र पुनः लिंक करें',
    pwHelpSummary: 'पासवर्ड और स्थानीय समीक्षक सहायता',
    pwHelpBody: 'Google खातों के लिए कोई Keycloak पासवर्ड नहीं होता। स्थानीय समीक्षक खाते (local-reviewer) के लिए .\\tools\\setup-local-reviewer.ps1 -ResetPassword चलाएँ।',
    checkingSession: 'स्थानीय सैंडबॉक्स सत्र जाँचा जा रहा है…',
    sandboxActive: 'स्थानीय सैंडबॉक्स सत्र सक्रिय है',
    verified: 'सत्यापित',
    incomplete: 'अपूर्ण',
    rotateSummary: 'डिवाइस सत्र घुमाएँ (उन्नत)',
    deviceLabel: 'डिवाइस लेबल',
    deviceHint: 'उदाहरण: studio-laptop, onset-tablet, review-browser',
    rotating: 'घुमाया जा रहा है…',
    rotateBtn: 'सत्र घुमाएँ',
    openProfileEditor: 'प्रोफ़ाइल संपादक खोलें',
    manageSessions: 'सभी सत्र प्रबंधित करें',
    noActiveSession: 'कोई सक्रिय स्थानीय सत्र नहीं',
    noSessionHint: 'Google के बिना ऑफ़लाइन PostgreSQL RLS प्रोफ़ाइल विज़ार्ड आज़माना चाहते हैं? नीचे सिंथेटिक खाता बनाएँ।',
    createSynthetic: 'सिंथेटिक खाता बनाएँ',
  },
  te: {
    eyebrow: 'ఖాతా ప్రవేశం',
    connected: 'ఖాతా కనెక్ట్ అయింది',
    finish: 'ఖాతా కనెక్షన్ పూర్తి చేయండి',
    signIn: 'సైన్ ఇన్',
    leadConnected: 'మీ సింగిల్ సైన్-ఆన్ మరియు స్టూడియో ప్రొఫైల్ సెషన్ క్రియాశీలంగా ఉన్నాయి.',
    leadDefault: 'మీరు ఆపిన చోటు నుండి కొనసాగించడానికి Google లేదా Keycloak తో కొనసాగండి.',
    ssoTitle: 'సింగిల్ సైన్-ఆన్ (స్థానిక Keycloak)',
    connectedBadge: 'కనెక్ట్ అయింది',
    openWorkspace: 'వర్క్‌స్పేస్ తెరవండి',
    continueSetup: 'ఖాతా సెటప్ కొనసాగించండి',
    profileWorkspace: 'ప్రొఫైల్ వర్క్‌స్పేస్',
    relinkSession: 'సెషన్ మళ్ళీ లింక్ చేయండి',
    pwHelpSummary: 'పాస్‌వర్డ్ & స్థానిక సమీక్ష సహాయం',
    pwHelpBody: 'Google ఖాతాలకు Keycloak పాస్‌వర్డ్ ఉండదు. స్థానిక సమీక్ష ఖాతా (local-reviewer) కోసం .\\tools\\setup-local-reviewer.ps1 -ResetPassword అమలు చేయండి.',
    checkingSession: 'స్థానిక సాండ్‌బాక్స్ సెషన్ తనిఖీ చేస్తోంది…',
    sandboxActive: 'స్థానిక సాండ్‌బాక్స్ సెషన్ క్రియాశీలంగా ఉంది',
    verified: 'ధృవీకరించబడింది',
    incomplete: 'అసంపూర్తి',
    rotateSummary: 'డివైజ్ సెషన్ రొటేట్ చేయండి (అధునాతన)',
    deviceLabel: 'డివైజ్ లేబుల్',
    deviceHint: 'ఉదాహరణ: studio-laptop, onset-tablet, review-browser',
    rotating: 'రొటేట్ అవుతోంది…',
    rotateBtn: 'సెషన్ రొటేట్ చేయండి',
    openProfileEditor: 'ప్రొఫైల్ ఎడిటర్ తెరవండి',
    manageSessions: 'అన్ని సెషన్లు నిర్వహించండి',
    noActiveSession: 'క్రియాశీల స్థానిక సెషన్ లేదు',
    noSessionHint: 'Google లేకుండా ఆఫ్‌లైన్ PostgreSQL RLS ప్రొఫైల్ విజార్డ్ పరీక్షించాలా? క్రింద సింథటిక్ ఖాతా సృష్టించండి.',
    createSynthetic: 'సింథటిక్ ఖాతా సృష్టించండి',
  },
  ta: {
    eyebrow: 'கணக்கு அணுகல்',
    connected: 'கணக்கு இணைக்கப்பட்டது',
    finish: 'கணக்கு இணைப்பை முடிக்கவும்',
    signIn: 'உள்நுழைக',
    leadConnected: 'உங்கள் ஒற்றை உள்நுழைவு மற்றும் ஸ்டுடியோ சுயவிவர அமர்வு செயலில் உள்ளன.',
    leadDefault: 'நீங்கள் விட்ட இடத்திலிருந்து தொடர Google அல்லது Keycloak உடன் தொடரவும்.',
    ssoTitle: 'ஒற்றை உள்நுழைவு (உள்ளூர் Keycloak)',
    connectedBadge: 'இணைக்கப்பட்டது',
    openWorkspace: 'பணியிடத்தைத் திற',
    continueSetup: 'கணக்கு அமைப்பைத் தொடர்',
    profileWorkspace: 'சுயவிவரப் பணியிடம்',
    relinkSession: 'அமர்வை மீண்டும் இணை',
    pwHelpSummary: 'கடவுச்சொல் & உள்ளூர் மதிப்பாய்வாளர் உதவி',
    pwHelpBody: 'Google கணக்குகளுக்கு Keycloak கடவுச்சொல் இல்லை. உள்ளூர் மதிப்பாய்வாளர் கணக்கிற்கு (local-reviewer) .\\tools\\setup-local-reviewer.ps1 -ResetPassword இயக்கவும்.',
    checkingSession: 'உள்ளூர் சாண்ட்பாக்ஸ் அமர்வு சரிபார்க்கப்படுகிறது…',
    sandboxActive: 'உள்ளூர் சாண்ட்பாக்ஸ் அமர்வு செயலில் உள்ளது',
    verified: 'சரிபார்க்கப்பட்டது',
    incomplete: 'முழுமையடையாதது',
    rotateSummary: 'சாதன அமர்வை சுழற்று (மேம்பட்டது)',
    deviceLabel: 'சாதனப் பெயர்',
    deviceHint: 'எடுத்துக்காட்டு: studio-laptop, onset-tablet, review-browser',
    rotating: 'சுழற்றப்படுகிறது…',
    rotateBtn: 'அமர்வை சுழற்று',
    openProfileEditor: 'சுயவிவரத் திருத்தியைத் திற',
    manageSessions: 'அனைத்து அமர்வுகளையும் நிர்வகி',
    noActiveSession: 'செயலில் உள்ள உள்ளூர் அமர்வு இல்லை',
    noSessionHint: 'Google இல்லாமல் ஆஃப்லைன் PostgreSQL RLS சுயவிவர வழிகாட்டியை சோதிக்க வேண்டுமா? கீழே செயற்கை கணக்கை உருவாக்கவும்.',
    createSynthetic: 'செயற்கை கணக்கை உருவாக்கு',
  },
};

export default function LoginPage() {
  const router = useRouter();
  const { account, oidcUser, loading, refresh, signOutOidc, stage } = useAuth();
  const { locale, t } = useI18n();
  const copy = LOGIN_COPY[locale] ?? LOGIN_COPY.en;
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
      setNotice({ tone: 'danger', text: normalizeAuthUserError(err, { surface: 'login' }) });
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
    const res = await apiPost('auth/session/signin', { deviceId: deviceId.trim() });
    setBusy(false);
    if (!res.ok) {
      setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) });
      return;
    }
    await refresh();
    setNotice({ tone: 'success', text: `Session rotated for device "${deviceId.trim()}". Old session token revoked and HttpOnly cookie replaced.` });
  }

  return (
    <div className="mf-atelier-auth-split">
      {/* Left: Editorial Cinema Framing (CSP-safe CSS + inline SVG viewfinder plate) */}
      <section className="mf-stack" style={{ gap: '1.35rem' }}>
        <div>
          <p className="mf-atelier-kicker">
            <span className="mf-atelier-kicker-dot" aria-hidden="true" />
            <span>01 · {copy.eyebrow}</span>
          </p>
          <h1 className="mf-atelier-title" style={{ fontSize: 'clamp(2.15rem, 4vw, 3.1rem)' }}>
            {oidcUser && account ? (
              copy.connected
            ) : oidcUser ? (
              copy.finish
            ) : (
              <>
                {copy.signIn}{' '}
                <span className="mf-atelier-title-accent">Atelier</span>
              </>
            )}
          </h1>
          <p className="mf-lead" style={{ marginTop: '0.7rem', maxWidth: '46ch' }}>
            {oidcUser && account ? copy.leadConnected : copy.leadDefault}
          </p>
        </div>

        <div className="mf-viewfinder-plate" aria-hidden="true">
          <span className="mf-viewfinder-corner" data-pos="tl" />
          <span className="mf-viewfinder-corner" data-pos="tr" />
          <span className="mf-viewfinder-corner" data-pos="bl" />
          <span className="mf-viewfinder-corner" data-pos="br" />
          <svg
            className="mf-viewfinder-reticle"
            viewBox="0 0 120 120"
            fill="none"
            xmlns="http://www.w3.org/2000/svg"
          >
            <circle cx="60" cy="60" r="46" stroke="rgba(244,239,232,0.32)" strokeWidth="1" strokeDasharray="4 6" />
            <circle cx="60" cy="60" r="24" stroke="rgba(229,141,107,0.65)" strokeWidth="1.2" />
            <line x1="60" y1="6" x2="60" y2="24" stroke="rgba(244,239,232,0.5)" strokeWidth="1" />
            <line x1="60" y1="96" x2="60" y2="114" stroke="rgba(244,239,232,0.5)" strokeWidth="1" />
            <line x1="6" y1="60" x2="24" y2="60" stroke="rgba(244,239,232,0.5)" strokeWidth="1" />
            <line x1="96" y1="60" x2="114" y2="60" stroke="rgba(244,239,232,0.5)" strokeWidth="1" />
            <circle cx="60" cy="60" r="2.5" fill="#e58d6b" />
          </svg>
          <div className="mf-viewfinder-caption">
            <div>
              <div className="mf-atelier-mono" style={{ fontSize: '0.68rem', letterSpacing: '0.12em', textTransform: 'uppercase', color: 'rgba(244,239,232,0.65)' }}>
                Verified Entry
              </div>
              <div className="mf-atelier-serif" style={{ fontSize: '1.45rem', color: '#f4efe8', marginTop: '0.15rem' }}>
                MAN-FUND Studio Gate
              </div>
            </div>
            <span className="mf-viewfinder-badge">PKCE S256 · RLS</span>
          </div>
        </div>
      </section>

      {/* Right: Atelier Auth Card */}
      <div className="mf-stack" style={{ gap: '1rem', alignItems: 'stretch' }}>
        {notice && <Alert tone={notice.tone}>{notice.text}</Alert>}

        <section className="mf-atelier-auth-card">
          <div className="mf-card-head" style={{ gap: '0.75rem' }}>
            <div>
              <h2 className="mf-h2" style={{ margin: 0 }}>{copy.ssoTitle}</h2>
              <p className="mf-hint" style={{ margin: '0.2rem 0 0' }}>{oidcUser ? copy.connectedBadge : 'Single sign-on & verified session'}</p>
            </div>
            <Badge tone={oidcUser ? 'success' : 'info'}>{oidcUser ? copy.connectedBadge : 'PKCE S256'}</Badge>
          </div>

          {oidcUser ? (
            <div className="mf-stack">
              <div className="mf-card-subtle mf-row-between" style={{ flexWrap: 'wrap', gap: '0.75rem' }}>
                <div className="mf-row">
                  <CheckCircle2 size={22} color="var(--mf-primary)" />
                  <div>
                    <strong>{oidcUser.name}</strong>
                    <div className="mf-muted">{oidcUser.email}</div>
                    <div className="mf-hint">
                      Provider: {oidcUser.provider} · Email verified: {oidcUser.emailVerified ? 'Yes' : 'No'} · sub: <code className="mf-mono">{oidcUser.subject.slice(0, 12)}…</code>
                    </div>
                  </div>
                </div>
                <button type="button" className="mf-btn mf-btn-danger mf-btn-sm" onClick={signOutOidc}>
                  <LogOut size={14} /> {t('navSignOut')}
                </button>
              </div>
              {account ? (
                <div className="mf-row" style={{ flexWrap: 'wrap' }}>
                  <Link
                    href={getStageTargetUrl(stage)}
                    className="mf-btn mf-btn-primary"
                  >
                    {stage === 'READY' ? copy.openWorkspace : copy.continueSetup}
                    <ArrowRight size={15} />
                  </Link>
                  <Link href="/profile/edit" className="mf-btn mf-btn-secondary">{copy.profileWorkspace}</Link>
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
                      {copy.relinkSession} <ArrowRight size={14} />
                    </a>
                  </div>
                </Alert>
              )}
            </div>
          ) : (
            <div className="mf-stack-sm">
              <SocialAuthButtons mode="signin" next={next} />
              <Disclosure summary={copy.pwHelpSummary}>
                <p className="mf-hint" style={{ margin: 0 }}>{copy.pwHelpBody}</p>
              </Disclosure>
            </div>
          )}

          <div style={{ height: 1, background: 'var(--mf-border)' }} />

          {loading ? (
            <Skeleton count={3} label={copy.checkingSession} />
          ) : account ? (
            <div className="mf-stack-sm">
              <div className="mf-card-head" style={{ gap: '0.5rem' }}>
                <div className="mf-row">
                  <ShieldCheck size={20} color="var(--mf-primary)" />
                  <div>
                    <h2 className="mf-h3" style={{ margin: 0 }}>{copy.sandboxActive}</h2>
                    <p className="mf-muted" style={{ margin: 0, fontSize: '0.84rem' }}>{account.email}</p>
                  </div>
                </div>
                <Badge tone={account.ageEligible && account.status === 'CONTACTS_VERIFIED' ? 'success' : 'warning'}>
                  {account.ageEligible && account.status === 'CONTACTS_VERIFIED' ? copy.verified : copy.incomplete}
                </Badge>
              </div>

              <Disclosure summary={copy.rotateSummary}>
                <form className="mf-stack" onSubmit={handleRotateDevice}>
                  <Field htmlFor="login-device" label={copy.deviceLabel} hint={copy.deviceHint}>
                    <div className="mf-row" style={{ flexWrap: 'wrap' }}>
                      <input id="login-device" className="mf-input" style={{ flex: 1, minWidth: 160 }} value={deviceId} onChange={(e) => setDeviceId(e.target.value)} />
                      <button type="submit" className="mf-btn mf-btn-primary" disabled={busy || !account.ageEligible || account.status !== 'CONTACTS_VERIFIED'}>
                        <Laptop size={16} />
                        {busy ? copy.rotating : copy.rotateBtn}
                      </button>
                    </div>
                  </Field>
                </form>
              </Disclosure>

              <div className="mf-row" style={{ flexWrap: 'wrap' }}>
                <button type="button" className="mf-btn mf-btn-secondary" onClick={() => router.push('/profile/edit')}>
                  {copy.openProfileEditor} <ArrowRight size={15} />
                </button>
                <Link href="/settings/security" className="mf-btn mf-btn-ghost">{copy.manageSessions}</Link>
              </div>
            </div>
          ) : (
            <div className="mf-stack-sm">
              <div className="mf-row">
                <KeyRound size={18} color="var(--mf-primary)" />
                <h2 className="mf-h3" style={{ margin: 0 }}>{copy.noActiveSession}</h2>
              </div>
              <p className="mf-muted" style={{ margin: 0, fontSize: '0.86rem' }}>{copy.noSessionHint}</p>
              <div className="mf-row">
                <Link href="/signup" className="mf-btn mf-btn-secondary" style={{ width: '100%', justifyContent: 'center' }}>
                  {copy.createSynthetic}
                  <ArrowRight size={16} />
                </Link>
              </div>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
