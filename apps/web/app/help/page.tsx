'use client';

import { CheckCircle2, LifeBuoy, RotateCcw } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { useToast } from '../../components/toast-provider';
import { Alert, Badge, Field, Skeleton, ToggleSwitch } from '../../components/ui';
import { apiPost, formatApiError } from '../../lib/api';
import { useAuth } from '../../lib/auth-context';
import { useI18n, type Locale } from '../../lib/i18n';
import { TOUR_RESTART_EVENT, restartTourState } from '../../lib/onboarding-tour';

interface CaseReceipt {
  id: string;
  correlationId?: string;
  screen?: string;
  narrative?: string | null;
}

const HELP_COPY: Record<
  Locale,
  {
    eyebrow: string;
    title: string;
    subtitle: string;
    badge: string;
    screenLabel: string;
    refLabel: string;
    descLabel: string;
    descHint: string;
    consentLabel: string;
    consentHint: string;
    submitBtn: string;
    submittingBtn: string;
    tourCardTitle: string;
    tourCardBody: string;
    restartTourBtn: string;
    tourRestartedMsg: string;
  }
> = {
  en: {
    eyebrow: 'B04 · Contextual Help (MF-012)',
    title: 'Support request',
    subtitle: 'Free-text narratives are stripped unless you explicitly opt in to share them.',
    badge: 'Sanitized',
    screenLabel: 'Where did you get stuck?',
    refLabel: 'Correlation reference',
    descLabel: 'Optional description',
    descHint: 'Avoid sharing passwords, real IDs, or private scripts.',
    consentLabel: 'I consent to share the description text with support',
    consentHint: 'When off, the server strips the narrative automatically.',
    submitBtn: 'Open sanitized help case',
    submittingBtn: 'Submitting…',
    tourCardTitle: 'Guided walkthrough & setup checklist',
    tourCardBody: 'Replay the interactive spotlight tour and expand your persistent setup checklist at any time.',
    restartTourBtn: 'Restart onboarding tour & checklist',
    tourRestartedMsg: 'Onboarding tour & setup checklist restarted.',
  },
  hi: {
    eyebrow: 'B04 · प्रासंगिक सहायता (MF-012)',
    title: 'सहायता अनुरोध',
    subtitle: 'जब तक आप साझा करने के लिए स्पष्ट रूप से सहमत न हों, विवरण हटा दिया जाता है।',
    badge: 'सैनिटाइज़्ड',
    screenLabel: 'आप कहाँ अटके?',
    refLabel: 'सहसंबंध संदर्भ',
    descLabel: 'वैकल्पिक विवरण',
    descHint: 'पासवर्ड, वास्तविक ID या निजी स्क्रिप्ट साझा करने से बचें।',
    consentLabel: 'मैं सहायता के साथ विवरण साझा करने की सहमति देता/देती हूँ',
    consentHint: 'बंद होने पर सर्वर विवरण स्वतः हटा देता है।',
    submitBtn: 'सैनिटाइज़्ड सहायता केस खोलें',
    submittingBtn: 'सबमिट हो रहा है…',
    tourCardTitle: 'मार्गदर्शित टूर व सेटअप चेकलिस्ट',
    tourCardBody: 'किसी भी समय इंटरैक्टिव स्पॉटलाइट टूर और सेटअप चेकलिस्ट को फिर से शुरू करें।',
    restartTourBtn: 'ऑनबोर्डिंग टूर व चेकलिस्ट पुनः शुरू करें',
    tourRestartedMsg: 'ऑनबोर्डिंग टूर व सेटअप चेकलिस्ट पुनः शुरू हो गए।',
  },
  te: {
    eyebrow: 'B04 · సందర్భోచిత సహాయం (MF-012)',
    title: 'మద్దతు అభ్యర్థన',
    subtitle: 'మీరు స్పష్టంగా పంచుకోవడానికి అంగీకరించకపోతే ఉచిత-టెక్స్ట్ వివరణ తొలగించబడుతుంది.',
    badge: 'శానిటైజ్డ్',
    screenLabel: 'మీరు ఎక్కడ ఆగిపోయారు?',
    refLabel: 'సహసంబంధ సూచన',
    descLabel: 'ఐచ్ఛిక వివరణ',
    descHint: 'పాస్‌వర్డ్‌లు, అసలు IDలు లేదా ప్రైవేట్ స్క్రిప్ట్‌లు పంచుకోకండి.',
    consentLabel: 'వివరణను మద్దతుతో పంచుకోవడానికి నేను అంగీకరిస్తున్నాను',
    consentHint: 'ఆఫ్‌లో ఉంటే సర్వర్ వివరణను స్వయంచాలకంగా తొలగిస్తుంది.',
    submitBtn: 'శానిటైజ్డ్ సహాయ కేసు తెరవండి',
    submittingBtn: 'సమర్పిస్తోంది…',
    tourCardTitle: 'మార్గదర్శిత టూర్ & సెటప్ చెక్‌లిస్ట్',
    tourCardBody: 'ఎప్పుడైనా ఇంటరాక్టివ్ స్పాట్‌లైట్ టూర్ మరియు సెటప్ చెక్‌లిస్ట్‌ను మళ్లీ ప్రారంభించండి.',
    restartTourBtn: 'ఆన్‌బోర్డింగ్ టూర్ & చెక్‌లిస్ట్ మళ్లీ ప్రారంభించండి',
    tourRestartedMsg: 'ఆన్‌బోర్డింగ్ టూర్ & సెటప్ చెక్‌లిస్ట్ మళ్లీ ప్రారంభించబడ్డాయి.',
  },
  ta: {
    eyebrow: 'B04 · சூழ்நிலை உதவி (MF-012)',
    title: 'ஆதரவு கோரிக்கை',
    subtitle: 'நீங்கள் வெளிப்படையாகப் பகிர ஒப்புதல் அளிக்காவிட்டால் விளக்க உரை தானாக நீக்கப்படும்.',
    badge: 'தூய்மைப்படுத்தப்பட்டது',
    screenLabel: 'நீங்கள் எங்கே சிக்கினீர்கள்?',
    refLabel: 'தொடர்பு குறிப்பு',
    descLabel: 'விருப்ப விளக்கம்',
    descHint: 'கடவுச்சொற்கள், உண்மையான அடையாளங்கள் அல்லது தனிப்பட்ட திரைக்கதைகளைப் பகிர வேண்டாம்.',
    consentLabel: 'விளக்க உரையை ஆதரவுடன் பகிர ஒப்புக்கொள்கிறேன்',
    consentHint: 'அணைக்கப்பட்டால் சேவையகம் விளக்கத்தைத் தானாக நீக்கும்.',
    submitBtn: 'பாதுகாப்பான உதவி வழக்கைத் திற',
    submittingBtn: 'சமர்ப்பிக்கிறது…',
    tourCardTitle: 'வழிகாட்டி சுற்றுலா & அமைப்புப் பட்டியல்',
    tourCardBody: 'எப்போது வேண்டுமானாலும் ஊடாடும் வழிகாட்டி சுற்றுலாவையும் அமைப்புப் பட்டியலையும் மீண்டும் தொடங்கலாம்.',
    restartTourBtn: 'வழிகாட்டி சுற்றுலா & சரிபார்ப்புப் பட்டியலை மீண்டும் தொடங்கு',
    tourRestartedMsg: 'வழிகாட்டி சுற்றுலாவும் அமைப்புப் பட்டியலும் மீண்டும் தொடங்கப்பட்டன.',
  },
};

export default function HelpPage() {
  const { account, loading } = useAuth();
  const { locale, t } = useI18n();
  const { showToast } = useToast();
  const copy = HELP_COPY[locale] ?? HELP_COPY.en;
  const [screen, setScreen] = useState('verification');
  const [correlationId, setCorrelationId] = useState('ref-local-001');
  const [narrative, setNarrative] = useState('');
  const [consentShare, setConsentShare] = useState(false);
  const [receipt, setReceipt] = useState<CaseReceipt | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ tone: 'danger' | 'success'; text: string } | null>(null);

  function handleRestartTour() {
    const accountId = account?.accountId ?? 'anon';
    restartTourState(accountId);
    window.dispatchEvent(new CustomEvent(TOUR_RESTART_EVENT));
    setNotice({ tone: 'success', text: copy.tourRestartedMsg });
    showToast({ title: copy.tourRestartedMsg, tone: 'success' });
  }

  async function submitHelp(e: React.FormEvent) {
    e.preventDefault();
    if (!correlationId.trim()) {
      setNotice({ tone: 'danger', text: 'Enter a correlation reference ID.' });
      return;
    }
    setBusy(true);
    setNotice(null);
    const res = await apiPost<'profile/help/case', CaseReceipt>('profile/help/case', {
      correlationId: correlationId.trim(),
      screen,
      narrative: narrative.trim(),
      consentToShareNarrative: consentShare,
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

  if (loading) {
    return (
      <div className="mf-card" style={{ maxWidth: 720, margin: '0 auto' }}>
        <Skeleton count={3} label={t('loading')} />
      </div>
    );
  }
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
          <p className="mf-eyebrow">{copy.eyebrow}</p>
          <h1 className="mf-h1">{copy.title}</h1>
          <p className="mf-lead">{copy.subtitle}</p>
        </div>
        <Badge tone="info"><LifeBuoy size={12} /> {copy.badge}</Badge>
      </div>

      {notice && <Alert tone={notice.tone}>{notice.text}</Alert>}

      <form className="mf-card mf-stack" onSubmit={submitHelp}>
        <div className="mf-grid-2">
          <Field htmlFor="hlp-screen" label={copy.screenLabel}>
            <select id="hlp-screen" className="mf-select" value={screen} onChange={(e) => setScreen(e.target.value)}>
              <option value="verification">Email / OTP verification</option>
              <option value="onboarding">Onboarding wizard</option>
              <option value="handle">Handle reservation / rename</option>
              <option value="portfolio">Portfolio quarantine upload</option>
              <option value="privacy">Privacy &amp; visibility</option>
            </select>
          </Field>
          <Field htmlFor="hlp-ref" label={copy.refLabel}>
            <input id="hlp-ref" className="mf-input mf-mono" value={correlationId} onChange={(e) => setCorrelationId(e.target.value)} />
          </Field>
        </div>

        <Field htmlFor="hlp-note" label={copy.descLabel} hint={copy.descHint}>
          <textarea id="hlp-note" className="mf-textarea" value={narrative} onChange={(e) => setNarrative(e.target.value)} placeholder="Describe what happened…" />
        </Field>

        <div className="mf-card-subtle">
          <ToggleSwitch
            id="hlp-consent"
            checked={consentShare}
            onCheckedChange={setConsentShare}
            label={copy.consentLabel}
            hint={copy.consentHint}
          />
        </div>

        <button type="submit" className="mf-btn mf-btn-primary" disabled={busy}>
          {busy ? copy.submittingBtn : copy.submitBtn}
        </button>
      </form>

      {receipt && (
        <div className="mf-card mf-stack-sm">
          <div className="mf-row"><CheckCircle2 size={18} style={{ color: 'var(--mf-primary)' }} aria-hidden="true" /><strong>Case receipt</strong></div>
          <div className="mf-muted">Case ID: <code className="mf-mono">{receipt.id}</code></div>
          <div className="mf-muted">Narrative stored: <strong>{receipt.narrative ? receipt.narrative : 'None (stripped by privacy default)'}</strong></div>
        </div>
      )}

      <section className="mf-card mf-stack-sm" aria-label={copy.tourCardTitle}>
        <h2 className="mf-h2" style={{ margin: 0 }}>{copy.tourCardTitle}</h2>
        <p className="mf-muted" style={{ margin: 0 }}>{copy.tourCardBody}</p>
        <div>
          <button
            type="button"
            className="mf-btn mf-btn-secondary mf-btn-sm"
            onClick={handleRestartTour}
            data-testid="restart-tour-btn"
          >
            <RotateCcw size={14} aria-hidden="true" />
            <span>{copy.restartTourBtn}</span>
          </button>
        </div>
      </section>
    </div>
  );
}
