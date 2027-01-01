'use client';

import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Ban, History, Laptop, Mail, Radio, ShieldAlert, Trash2 } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import {
  AccountHandlePicker,
  Alert,
  Badge,
  EmptyState,
  ErrorBoundary,
  Field,
  Skeleton,
  type LookupAccountOption,
} from '../../../components/ui';
import { apiFetch, apiGet, apiPost, formatApiError } from '../../../lib/api';
import { useAuth } from '../../../lib/auth-context';
import { useI18n, type Locale } from '../../../lib/i18n';
import type { RealtimeEventEnvelope } from '../../../lib/realtime-client';
import { QualificationsPanel } from '../../../components/hiring-completion';
import { M1SecurityPanels } from '../../../components/m1-security-panels';
import { PrivacyRightsCard } from '../../../components/privacy-rights-card';

interface SecurityEvent {
  id: string;
  seq: number;
  type: string;
  summary: string;
  occurredAt: number;
}

interface BlockedEntry {
  blockedId: string;
  blockedHandle?: string | null;
  createdAt: number;
}

const COPY: Record<
  Locale,
  {
    eyebrow: string;
    heading: string;
    lead: string;
    signInTitle: string;
    signInLead: string;
    authTitle: string;
    authDesc: string;
    permAssigned: string;
    permMissing: string;
    mfaVerified: string;
    mfaRequired: string;
    activeSessions: string;
    currentBadge: string;
    revokeBtn: string;
    rotateLabel: string;
    rotateBtn: string;
    revokeAllBtn: string;
    changeEmailTitle: string;
    newEmailLabel: string;
    updateBtn: string;
    blocksTitle: string;
    blocksDesc: string;
    blockTargetLabel: string;
    blockBtn: string;
    blockedBadge: string;
    noBlocks: string;
    timelineTitle: string;
    redactedBadge: string;
    noEvents: string;
    colSeq: string;
    colEvent: string;
    colRecorded: string;
    footerNote: string;
  }
> = {
  en: {
    eyebrow: 'B03 · B04 · Security & Privacy Center',
    heading: 'Account security',
    lead: 'Manage active HttpOnly sessions, email verification, redacted audit events, and personal safety blocks.',
    signInTitle: 'Sign in to manage security',
    signInLead: 'Session controls, email changes, and redacted security history are strictly owner-scoped.',
    authTitle: 'Authenticator & review access',
    authDesc: 'Set up an authenticator with your identity provider, then verify a fresh code to activate MFA for this session. Review permission is assigned separately.',
    permAssigned: 'Project-review permission assigned',
    permMissing: 'No project-review permission',
    mfaVerified: 'MFA verified for this session',
    mfaRequired: 'MFA verification required',
    activeSessions: 'Active sessions',
    currentBadge: 'Current',
    revokeBtn: 'Revoke',
    rotateLabel: 'Rotate current session to new device label',
    rotateBtn: 'Rotate',
    revokeAllBtn: 'Lost a device? Sign out all devices',
    changeEmailTitle: 'Change email address',
    newEmailLabel: 'New synthetic email',
    updateBtn: 'Update',
    blocksTitle: 'Personal safety blocks',
    blocksDesc: 'Blocked accounts cannot view your public card or appear in your projections (`MF-038`).',
    blockTargetLabel: 'Block creator by @handle',
    blockBtn: 'Block',
    blockedBadge: 'Blocked',
    noBlocks: 'No personal safety blocks active.',
    timelineTitle: 'Security event timeline',
    redactedBadge: 'Redacted · Self-only',
    noEvents: 'No security events recorded yet.',
    colSeq: '#',
    colEvent: 'Event',
    colRecorded: 'Recorded',
    footerNote: 'Officer case-claim (`auth/cases/claim`) stays strictly gated behind provider MFA assertions and timed grants — no default staff permissions are provisioned.',
  },
  hi: {
    eyebrow: 'B03 · B04 · सुरक्षा व गोपनीयता केंद्र',
    heading: 'खाता सुरक्षा',
    lead: 'सक्रिय HttpOnly सत्र, ईमेल सत्यापन, संपादित ऑडिट इवेंट और व्यक्तिगत सुरक्षा ब्लॉक प्रबंधित करें।',
    signInTitle: 'सुरक्षा प्रबंधित करने के लिए साइन इन करें',
    signInLead: 'सत्र नियंत्रण, ईमेल परिवर्तन और सुरक्षा इतिहास केवल खाता स्वामी के लिए हैं।',
    authTitle: 'ऑथेंटिकेटर व समीक्षा पहुँच',
    authDesc: 'अपने पहचान प्रदाता के साथ ऑथेंटिकेटर सेट करें और इस सत्र के लिए MFA सक्रिय करने हेतु नया कोड सत्यापित करें।',
    permAssigned: 'प्रोजेक्ट-समीक्षा अनुमति प्राप्त',
    permMissing: 'कोई प्रोजेक्ट-समीक्षा अनुमति नहीं',
    mfaVerified: 'इस सत्र के लिए MFA सत्यापित',
    mfaRequired: 'MFA सत्यापन आवश्यक',
    activeSessions: 'सक्रिय सत्र',
    currentBadge: 'वर्तमान',
    revokeBtn: 'रद्द करें',
    rotateLabel: 'वर्तमान सत्र को नए डिवाइस लेबल पर घुमाएँ',
    rotateBtn: 'रोटेट करें',
    revokeAllBtn: 'डिवाइस खो गया? सभी डिवाइस से साइन आउट करें',
    changeEmailTitle: 'ईमेल पता बदलें',
    newEmailLabel: 'नया सिंथेटिक ईमेल',
    updateBtn: 'अपडेट करें',
    blocksTitle: 'व्यक्तिगत सुरक्षा ब्लॉक',
    blocksDesc: 'ब्लॉक किए गए खाते आपका सार्वजनिक कार्ड नहीं देख सकते और न ही आपके प्रोजेक्शन में दिखते हैं (`MF-038`)।',
    blockTargetLabel: '@हैंडल से क्रिएटर को ब्लॉक करें',
    blockBtn: 'ब्लॉक करें',
    blockedBadge: 'ब्लॉक',
    noBlocks: 'कोई सक्रिय सुरक्षा ब्लॉक नहीं है।',
    timelineTitle: 'सुरक्षा घटना समयरेखा',
    redactedBadge: 'संपादित · केवल स्वयं',
    noEvents: 'अभी तक कोई सुरक्षा घटना दर्ज नहीं हुई।',
    colSeq: '#',
    colEvent: 'घटना',
    colRecorded: 'दर्ज समय',
    footerNote: 'ऑफ़िसर केस-क्लेम (`auth/cases/claim`) प्रदाता MFA और समयबद्ध अनुदानों के अधीन है।',
  },
  te: {
    eyebrow: 'B03 · B04 · భద్రత & గోప్యతా కేంద్రం',
    heading: 'ఖాతా భద్రత',
    lead: 'క్రియాశీల HttpOnly సెషన్లు, ఇమెయిల్ ధృవీకరణ, ఆడిట్ ఈవెంట్లు మరియు వ్యక్తిగత భద్రతా బ్లాక్‌లను నిర్వహించండి.',
    signInTitle: 'భద్రతను నిర్వహించడానికి సైన్ ఇన్ చేయండి',
    signInLead: 'సెషన్ నియంత్రణలు, ఇమెయిల్ మార్పులు మరియు భద్రతా చరిత్ర యజమానికి మాత్రమే పరిమితం.',
    authTitle: 'ఆథెంటికేటర్ & సమీక్ష యాక్సెస్',
    authDesc: 'మీ గుర్తింపు ప్రదాతతో ఆథెంటికేటర్‌ను సెటప్ చేసి, ఈ సెషన్ కోసం MFA ధృవీకరించండి.',
    permAssigned: 'ప్రాజెక్ట్-సమీక్ష అనుమతి ఉంది',
    permMissing: 'ప్రాజెక్ట్-సమీక్ష అనుమతి లేదు',
    mfaVerified: 'ఈ సెషన్‌కు MFA ధృవీకరించబడింది',
    mfaRequired: 'MFA ధృవీకరణ అవసరం',
    activeSessions: 'క్రియాశీల సెషన్లు',
    currentBadge: 'ప్రస్తుతం',
    revokeBtn: 'రద్దు చేయండి',
    rotateLabel: 'ప్రస్తుత సెషన్‌ను కొత్త పరికర లేబుల్‌కు మార్చండి',
    rotateBtn: 'మార్చండి',
    revokeAllBtn: 'పరికరం పోయిందా? అన్ని పరికరాల నుండి సైన్ అవుట్ చేయండి',
    changeEmailTitle: 'ఇమెయిల్ చిరునామా మార్చండి',
    newEmailLabel: 'కొత్త సింథటిక్ ఇమెయిల్',
    updateBtn: 'అప్‌డేట్',
    blocksTitle: 'వ్యక్తిగత భద్రతా బ్లాక్‌లు',
    blocksDesc: 'బ్లాక్ చేసిన ఖాతాలు మీ పబ్లిక్ కార్డ్‌ను చూడలేవు (`MF-038`).',
    blockTargetLabel: '@హ్యాండిల్ ద్వారా క్రియేటర్‌ను బ్లాక్ చేయండి',
    blockBtn: 'బ్లాక్',
    blockedBadge: 'బ్లాక్ చేయబడింది',
    noBlocks: 'వ్యక్తిగత భద్రతా బ్లాక్‌లు లేవు.',
    timelineTitle: 'భద్రతా సంఘటనల కాలక్రమం',
    redactedBadge: 'సంపాదించబడింది · స్వయం మాత్రమే',
    noEvents: 'ఇంకా భద్రతా సంఘటనలు నమోదు కాలేదు.',
    colSeq: '#',
    colEvent: 'సంఘటన',
    colRecorded: 'నమోదు సమయం',
    footerNote: 'ఆఫీసర్ కేసు-క్లెయిమ్ (`auth/cases/claim`) ప్రొవైడర్ MFA మరియు సమయ-పరిమిత అనుమతుల వెనుక ఉంటుంది.',
  },
  ta: {
    eyebrow: 'B03 · B04 · பாதுகாப்பு & தனியுரிமை மையம்',
    heading: 'கணக்கு பாதுகாப்பு',
    lead: 'செயலில் உள்ள HttpOnly அமர்வுகள், மின்னஞ்சல் சரிபார்ப்பு, தணிக்கை நிகழ்வுகள் மற்றும் தனிப்பட்ட பாதுகாப்புத் தடைகளை நிர்வகிக்கவும்.',
    signInTitle: 'பாதுகாப்பை நிர்வகிக்க உள்நுழைக',
    signInLead: 'அமர்வு கட்டுப்பாடுகள், மின்னஞ்சல் மாற்றங்கள் மற்றும் பாதுகாப்பு வரலாறு உரிமையாளருக்கு மட்டுமே.',
    authTitle: 'அங்கீகார செயலி & மதிப்பாய்வு அணுகல்',
    authDesc: 'உங்கள் அடையாள வழங்குநருடன் அங்கீகார செயலியை அமைத்து, இந்த அமர்விற்கு MFA-ஐ சரிபார்க்கவும்.',
    permAssigned: 'திட்ட மதிப்பாய்வு அனுமதி உள்ளது',
    permMissing: 'திட்ட மதிப்பாய்வு அனுமதி இல்லை',
    mfaVerified: 'இந்த அமர்விற்கு MFA சரிபார்க்கப்பட்டது',
    mfaRequired: 'MFA சரிபார்ப்பு தேவை',
    activeSessions: 'செயலில் உள்ள அமர்வுகள்',
    currentBadge: 'தற்போதைய',
    revokeBtn: 'ரத்து செய்',
    rotateLabel: 'தற்போதைய அமர்வைப் புதிய சாதனப் பெயருக்கு மாற்றவும்',
    rotateBtn: 'மாற்று',
    revokeAllBtn: 'சாதனம் தொலைந்ததா? அனைத்து சாதனங்களிலிருந்தும் வெளியேறு',
    changeEmailTitle: 'மின்னஞ்சல் முகவரியை மாற்று',
    newEmailLabel: 'புதிய செயற்கை மின்னஞ்சல்',
    updateBtn: 'புதுப்பி',
    blocksTitle: 'தனிப்பட்ட பாதுகாப்புத் தடைகள்',
    blocksDesc: 'தடுக்கப்பட்ட கணக்குகள் உங்கள் பொது அட்டையைப் பார்க்க முடியாது (`MF-038`).',
    blockTargetLabel: '@பெயர் மூலம் படைப்பாளரைத் தடுக்கவும்',
    blockBtn: 'தடு',
    blockedBadge: 'தடுக்கப்பட்டது',
    noBlocks: 'தனிப்பட்ட பாதுகாப்புத் தடைகள் இல்லை.',
    timelineTitle: 'பாதுகாப்பு நிகழ்வு காலவரிசை',
    redactedBadge: 'சுருக்கப்பட்டது · சுய-மட்டும்',
    noEvents: 'இதுவரை பாதுகாப்பு நிகழ்வுகள் பதிவாகவில்லை.',
    colSeq: '#',
    colEvent: 'நிகழ்வு',
    colRecorded: 'பதிவான நேரம்',
    footerNote: 'அதிகாரி வழக்கு உரிமைகோரல் (`auth/cases/claim`) MFA மற்றும் காலவரையறுக்கப்பட்ட அனுமதிகளுக்கு உட்பட்டது.',
  },
};

function SecuritySettingsContent() {
  const { account, oidcUser, loading, realtimeStatus, refresh, signOut, addRealtimeListener } = useAuth();
  const { locale, t } = useI18n();
  const c = COPY[locale];
  const queryClient = useQueryClient();
  const accountId = account?.accountId ?? 'signed-out';

  const [newEmail, setNewEmail] = useState('');
  const [selectedBlockTarget, setSelectedBlockTarget] = useState<LookupAccountOption | null>(null);
  const [rotateDevice, setRotateDevice] = useState('studio-desktop');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ tone: 'info' | 'success' | 'warning' | 'danger'; text: string } | null>(null);

  const eventsQuery = useQuery<SecurityEvent[]>({
    queryKey: ['security-events', accountId],
    enabled: Boolean(account?.accountId),
    queryFn: async () => {
      if (!account?.accountId) return [];
      const res = await apiGet<'auth/security-events', { events?: SecurityEvent[] }>(
        'auth/security-events',
        { accountId: account.accountId },
      );
      if (!res.ok) throw new Error(formatApiError(res.error, res.status));
      return res.data.events ?? [];
    },
  });

  const blocksQuery = useQuery<BlockedEntry[]>({
    queryKey: ['profile-blocks', accountId],
    enabled: Boolean(account?.accountId),
    queryFn: async () => {
      const res = await apiGet<'profile/me', { blockedAccounts?: BlockedEntry[] }>('profile/me');
      if (!res.ok) throw new Error(formatApiError(res.error, res.status));
      return res.data.blockedAccounts ?? [];
    },
  });

  useEffect(() => {
    if (account) {
      setNewEmail(account.email);
    }
  }, [account]);

  useEffect(() => {
    return addRealtimeListener((env: RealtimeEventEnvelope) => {
      if (env.event === 'notification.created' || env.event === 'warning.updated') {
        void queryClient.invalidateQueries({ queryKey: ['security-events', accountId] });
      }
    });
  }, [addRealtimeListener, queryClient, accountId]);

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
        text: 'Your identity provider did not return a fresh authenticator OTP claim (amr: otp). Click Set up authenticator first to enroll TOTP on this account, then click Verify MFA. (If using Google, run node tools/configure-local-keycloak-smtp.mjs so Google logins run the post-broker OTP step.)',
      });
    } else if (mfaErr === 'verification_required' && reason === 'stale_auth_time') {
      setNotice({ tone: 'danger', text: 'Your authenticator verification was older than 5 minutes. Select Verify MFA and enter a fresh code.' });
    } else if (mfaErr) {
      setNotice({ tone: 'danger', text: 'MFA was not activated. Use the same account and verify a fresh authenticator code.' });
    } else if (params.get('mfa') === 'verified') {
      setNotice({ tone: 'success', text: 'MFA verified for this session.' });
    } else if (params.get('mfa') === 'recovery_returned') {
      setNotice({ tone: 'info', text: 'Recovery setup returned from your identity provider. Keep confirmed recovery codes private and replace them through your provider when needed.' });
    } else if (params.get('mfa') === 'setup_returned') {
      setNotice({ tone: 'info', text: 'Authenticator setup returned. Select Verify MFA to activate it for this session.' });
    }
  }, []);

  useEffect(() => {
    if (!account?.reviewAccess?.mfaExpiresAt) return;
    const timer = setTimeout(
      () => void refresh(),
      Math.max(0, new Date(account.reviewAccess.mfaExpiresAt).getTime() - Date.now() + 100),
    );
    return () => clearTimeout(timer);
  }, [account?.reviewAccess?.mfaExpiresAt, refresh]);

  async function handleRevoke(deviceId: string, isCurrent: boolean) {
    if (isCurrent) {
      await signOut();
      return;
    }
    setBusy(true);
    const res = await apiPost('auth/session/revoke', { deviceId }, { headers: { 'x-mf-current-device': '0' } });
    setBusy(false);
    if (!res.ok) {
      setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) });
      return;
    }
    await refresh();
    await queryClient.invalidateQueries({ queryKey: ['security-events', accountId] });
    setNotice({ tone: 'success', text: `Revoked session for device "${deviceId}".` });
  }

  async function revokeEveryDevice() {
    if (!window.confirm('Sign out all application devices, including this one? Replace lost authenticators through Manage sign-in methods after signing in with a recovery code.')) return;
    setBusy(true);
    const result = await apiPost('auth/session/revoke-all', {});
    if (!result.ok) {
      setBusy(false);
      setNotice({ tone: 'danger', text: formatApiError(result.error, result.status) });
      return;
    }
    await signOut();
    setBusy(false);
  }

  async function handleRotate() {
    if (!rotateDevice.trim()) return;
    setBusy(true);
    const res = await apiPost('auth/session/signin', { deviceId: rotateDevice.trim() });
    setBusy(false);
    if (!res.ok) {
      setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) });
      return;
    }
    await refresh();
    await queryClient.invalidateQueries({ queryKey: ['security-events', accountId] });
    setNotice({ tone: 'success', text: `Session rotated to "${rotateDevice.trim()}". Old token invalidated.` });
  }

  async function handleChangeEmail() {
    if (!/@example\.invalid$/i.test(newEmail.trim())) {
      setNotice({ tone: 'danger', text: 'Local sandbox only accepts @example.invalid email addresses.' });
      return;
    }
    setBusy(true);
    const res = await apiPost<'auth/email/change', { challenge?: { token?: string } }>(
      'auth/email/change',
      { newEmail: newEmail.trim() },
    );
    setBusy(false);
    if (!res.ok) {
      setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) });
      return;
    }
    await refresh();
    await queryClient.invalidateQueries({ queryKey: ['security-events', accountId] });
    setNotice({
      tone: 'warning',
      text: 'Email updated and old challenges revoked. Complete verification in Signup before creating or editing profile.',
    });
  }

  async function handleBlock() {
    if (!selectedBlockTarget?.accountId) return;
    setBusy(true);
    const res = await apiFetch('profile/block', {
      method: 'POST',
      body: { blockedId: selectedBlockTarget.accountId },
    });
    setBusy(false);
    if (!res.ok) {
      setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) });
      return;
    }
    setSelectedBlockTarget(null);
    await queryClient.invalidateQueries({ queryKey: ['profile-blocks', accountId] });
    setNotice({ tone: 'success', text: 'Account blocked from mutual discovery and public profile views.' });
  }

  if (loading) {
    return (
      <div className="mf-card mf-stack">
        <Skeleton count={4} label={t('loading')} />
      </div>
    );
  }

  if (!account) {
    return (
      <div className="mf-card mf-stack" style={{ maxWidth: 640, margin: '0 auto' }}>
        <h1 className="mf-h1">{c.signInTitle}</h1>
        <p className="mf-lead">{c.signInLead}</p>
        <div className="mf-row">
          <Link href="/signup" className="mf-btn mf-btn-primary">{t('navSignUp')}</Link>
          <Link href="/login" className="mf-btn mf-btn-secondary">{t('navSignIn')}</Link>
        </div>
      </div>
    );
  }

  const events = eventsQuery.data ?? [];
  const blocks = blocksQuery.data ?? [];

  return (
    <ErrorBoundary>
      <div className="mf-stack">
        <div className="mf-page-head">
          <div>
            <p className="mf-eyebrow">{c.eyebrow}</p>
            <h1 className="mf-h1">{c.heading}</h1>
            <p className="mf-lead">{c.lead}</p>
          </div>
          <div className="mf-row" style={{ gap: '0.45rem' }}>
            <Badge tone={realtimeStatus === 'connected' ? 'success' : 'neutral'}>
              <Radio size={12} aria-hidden="true" /> {t('liveSyncLabel')}: {realtimeStatus}
            </Badge>
            <span className="mf-mono mf-muted">ID: {account.accountId.slice(0, 8)}…</span>
          </div>
        </div>

        {notice && <Alert tone={notice.tone}>{notice.text}</Alert>}

        <section className="mf-card mf-stack">
          <h2 className="mf-h2">{c.authTitle}</h2>
          <p className="mf-muted">{c.authDesc}</p>
          <div className="mf-row">
            <Badge tone={account.reviewAccess?.grantExpiresAt ? 'success' : 'warning'}>
              {account.reviewAccess?.grantExpiresAt ? c.permAssigned : c.permMissing}
            </Badge>
            <Badge tone={account.reviewAccess?.mfaExpiresAt ? 'success' : 'warning'}>
              {account.reviewAccess?.mfaExpiresAt ? c.mfaVerified : c.mfaRequired}
            </Badge>
          </div>
          {account.reviewAccess?.mfaExpiresAt && (
            <p className="mf-hint">MFA expires {new Date(account.reviewAccess.mfaExpiresAt).toLocaleTimeString()}. Verify again after expiry.</p>
          )}
          {oidcUser ? (
            <div className="mf-stack-sm">
              {oidcUser.provider === 'google' && (
                <Alert tone="info">
                  <strong>Signed in with Google:</strong> Your Google account has <strong>no Keycloak password</strong> (do not use &ldquo;Forgot password&rdquo; in Keycloak). After enrolling TOTP via <strong>Set up authenticator</strong>, clicking <strong>Verify MFA</strong> runs Keycloak&apos;s post-broker OTP step. Note that independent <code>/reviews</code> permission belongs only to the separate <code>local-reviewer</code> account created by <code>.\tools\setup-local-reviewer.ps1</code>.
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
                <a className="mf-btn mf-btn-secondary" href={`/api/auth/oidc/start?purpose=setup-recovery&provider=${encodeURIComponent(oidcUser.provider === 'google' ? 'google' : 'keycloak')}`}>
                  Set up recovery codes
                </a>
                <a className="mf-btn mf-btn-secondary" href={`${oidcUser.issuer}/account/#/security/signingin`} target="_blank" rel="noreferrer">
                  Manage sign-in methods
                </a>
                <a className="mf-btn mf-btn-secondary" href={`${oidcUser.issuer}/account/#/security/linked-accounts`} target="_blank" rel="noreferrer">Manage linked accounts</a>
              </div>
              <p className="mf-hint">Save recovery codes privately with your identity provider. Each code can be used once if your authenticator is unavailable. After recovery, replace the lost authenticator and revoke sessions from lost devices.</p>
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
              <div className="mf-row"><Laptop size={19} color="var(--mf-primary)" /><h2 className="mf-h2" style={{ margin: 0 }}>{c.activeSessions}</h2></div>
              <Badge tone="info">{account.sessions.length}</Badge>
            </div>
            {account.sessions.map((s) => (
              <div key={s.sessionId} className="mf-card-subtle mf-row-between">
                <div>
                  <strong>{s.deviceId}</strong> {s.isCurrent && <Badge tone="success">{c.currentBadge}</Badge>}
                  <div className="mf-hint">Expires {new Date(s.expiresAt).toLocaleTimeString()}</div>
                </div>
                <button
                  type="button"
                  className="mf-btn mf-btn-danger mf-btn-sm"
                  disabled={busy}
                  onClick={() => void handleRevoke(s.sessionId, s.isCurrent)}
                >
                  <Trash2 size={14} /> {s.isCurrent ? t('navSignOut') : c.revokeBtn}
                </button>
              </div>
            ))}
            <Field htmlFor="sec-device" label={c.rotateLabel}>
              <div className="mf-row">
                <input id="sec-device" className="mf-input" style={{ flex: 1 }} value={rotateDevice} onChange={(e) => setRotateDevice(e.target.value)} />
                <button type="button" className="mf-btn mf-btn-secondary" disabled={busy} onClick={() => void handleRotate()}>{c.rotateBtn}</button>
              </div>
            </Field>
            <button type="button" className="mf-btn mf-btn-danger" disabled={busy} onClick={() => void revokeEveryDevice()}>{c.revokeAllBtn}</button>
          </section>

          <div className="mf-stack">
            <section className="mf-card mf-stack">
              <div className="mf-row"><Mail size={19} color="var(--mf-primary)" /><h2 className="mf-h2" style={{ margin: 0 }}>{c.changeEmailTitle}</h2></div>
              <p className="mf-muted" style={{ margin: 0 }}>Current: <strong>{account.email}</strong>. Changing resets verification and revokes prior email challenges.</p>
              <Field htmlFor="sec-email" label={c.newEmailLabel}>
                <div className="mf-row">
                  <input id="sec-email" type="email" className="mf-input" style={{ flex: 1 }} value={newEmail} onChange={(e) => setNewEmail(e.target.value)} />
                  <button type="button" className="mf-btn mf-btn-secondary" disabled={busy} onClick={() => void handleChangeEmail()}>{c.updateBtn}</button>
                </div>
              </Field>
            </section>

            <section className="mf-card mf-stack">
              <div className="mf-row"><Ban size={19} color="var(--mf-danger)" /><h2 className="mf-h2" style={{ margin: 0 }}>{c.blocksTitle}</h2></div>
              <p className="mf-muted" style={{ margin: 0 }}>{c.blocksDesc}</p>
              <AccountHandlePicker
                id="sec-block"
                label={c.blockTargetLabel}
                value={selectedBlockTarget?.accountId ?? null}
                selectedLabel={selectedBlockTarget?.handle ? `@${selectedBlockTarget.handle}` : selectedBlockTarget?.stageName ?? null}
                excludeAccountIds={[account.accountId, ...blocks.map((b) => b.blockedId)]}
                onSelect={setSelectedBlockTarget}
                disabled={busy}
              />
              <div>
                <button
                  type="button"
                  className="mf-btn mf-btn-danger"
                  disabled={busy || !selectedBlockTarget?.accountId}
                  onClick={() => void handleBlock()}
                >
                  {c.blockBtn}
                </button>
              </div>
              {blocksQuery.isLoading ? (
                <Skeleton count={2} label={t('loading')} />
              ) : blocks.length === 0 ? (
                <p className="mf-muted" style={{ margin: 0 }}>{c.noBlocks}</p>
              ) : (
                <div className="mf-stack-sm">
                  {blocks.map((b) => (
                    <div key={b.blockedId} className="mf-card-subtle mf-row-between">
                      <span className="mf-mono">
                        {b.blockedHandle ? `@${b.blockedHandle}` : `Account ${b.blockedId.slice(0, 8)}…`}
                      </span>
                      <Badge tone="danger">{c.blockedBadge}</Badge>
                    </div>
                  ))}
                </div>
              )}
            </section>
          </div>
        </div>

        <M1SecurityPanels key={`m1-sec-${account.accountId}`} />

        <QualificationsPanel key={account.accountId} />

        <section className="mf-card mf-stack">
          <div className="mf-row-between">
            <div className="mf-row"><History size={19} color="var(--mf-primary)" /><h2 className="mf-h2" style={{ margin: 0 }}>{c.timelineTitle}</h2></div>
            <Badge tone="neutral">{c.redactedBadge}</Badge>
          </div>
          {eventsQuery.isLoading ? (
            <Skeleton count={3} label={t('loading')} />
          ) : eventsQuery.error ? (
            <Alert tone="danger">{eventsQuery.error.message}</Alert>
          ) : events.length === 0 ? (
            <EmptyState title={c.noEvents} body={t('emptyBody')} />
          ) : (
            <div className="mf-table-wrap">
              <table className="mf-table">
                <thead><tr><th>{c.colSeq}</th><th>{c.colEvent}</th><th>{c.colRecorded}</th></tr></thead>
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

        <PrivacyRightsCard />

        <Alert tone="info">
          <ShieldAlert size={15} style={{ verticalAlign: '-2px', marginRight: 5 }} />
          {c.footerNote}
        </Alert>
      </div>
    </ErrorBoundary>
  );
}

export default function SecuritySettingsPage() {
  const { account } = useAuth();
  return <SecuritySettingsContent key={account?.accountId ?? 'signed-out'} />;
}
