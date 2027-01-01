'use client';

import { ArrowRight, CheckCircle2, Clapperboard, Lock, Search, ShieldCheck } from 'lucide-react';
import Link from 'next/link';
import { useAuth } from '../lib/auth-context';
import { useI18n, type Locale } from '../lib/i18n';
import { HomeDashboard } from './home-dashboard';
import { Reveal } from './motion-primitives';
import { SocialAuthButtons } from './social-auth';
import { ErrorBoundary } from './ui';

interface HomeEntryProps {
  ready: boolean;
  locale: Locale;
  eyebrow: string;
  heroTitle: string;
  heroLead: string;
  statusLabel: string;
  statusText: string;
  ctaStart: string;
  ctaSignIn: string;
}

const ENTRY_COPY: Record<
  Locale,
  {
    getStarted: string;
    getStartedLead: string;
    point1: string;
    point2: string;
    point3: string;
    newProject: string;
  }
> = {
  en: {
    getStarted: 'Get started',
    getStartedLead: 'Sign in or create an account to begin step-by-step setup.',
    point1: 'Guided verification: email, mobile OTP, and 18+ consent',
    point2: '11 film departments and 55 localized crafts in English, Telugu, Hindi & Tamil',
    point3: 'Private details stay locked behind strict row-level security',
    newProject: 'New project',
  },
  hi: {
    getStarted: 'शुरू करें',
    getStartedLead: 'चरण-दर-चरण सेटअप शुरू करने के लिए साइन इन करें या खाता बनाएँ।',
    point1: 'मार्गदर्शित सत्यापन: ईमेल, मोबाइल OTP और 18+ सहमति',
    point2: '11 फ़िल्म विभाग और अंग्रेज़ी, तेलुगु, हिन्दी व तमिल में 55 शिल्प',
    point3: 'निजी विवरण सख्त रो-लेवल सुरक्षा के पीछे सुरक्षित रहते हैं',
    newProject: 'नया प्रोजेक्ट',
  },
  te: {
    getStarted: 'ప్రారంభించండి',
    getStartedLead: 'దశలవారీ సెటప్ ప్రారంభించడానికి సైన్ ఇన్ చేయండి లేదా ఖాతా సృష్టించండి.',
    point1: 'మార్గదర్శిత ధృవీకరణ: ఇమెయిల్, మొబైల్ OTP మరియు 18+ సమ్మతి',
    point2: '11 ఫిల్మ్ విభాగాలు మరియు ఇంగ్లీష్, తెలుగు, హిందీ & తమిళంలో 55 క్రాఫ్ట్‌లు',
    point3: 'ప్రైవేట్ వివరాలు కఠినమైన రో-లెవల్ భద్రత వెనుక ఉంటాయి',
    newProject: 'కొత్త ప్రాజెక్ట్',
  },
  ta: {
    getStarted: 'தொடங்குங்கள்',
    getStartedLead: 'படிப்படியான அமைப்பைத் தொடங்க உள்நுழையவும் அல்லது கணக்கை உருவாக்கவும்.',
    point1: 'வழிகாட்டப்பட்ட சரிபார்ப்பு: மின்னஞ்சல், கைபேசி OTP மற்றும் 18+ ஒப்புதல்',
    point2: '11 திரைப்படத் துறைகள் மற்றும் ஆங்கிலம், தெலுங்கு, இந்தி & தமிழில் 55 கலைகள்',
    point3: 'தனிப்பட்ட விவரங்கள் கடுமையான வரிசை-நிலை பாதுகாப்பில் உள்ளன',
    newProject: 'புதிய திட்டம்',
  },
};

export function HomeEntry({
  ready,
  locale,
  eyebrow,
  heroTitle,
  heroLead,
  statusLabel,
  statusText,
  ctaStart,
  ctaSignIn,
}: HomeEntryProps) {
  const { stage } = useAuth();
  const { locale: clientLocale, t } = useI18n();
  const activeLocale = clientLocale ?? locale;
  const copy = ENTRY_COPY[activeLocale] ?? ENTRY_COPY.en;
  const useServerCopy = activeLocale === locale;

  const shownEyebrow = useServerCopy ? eyebrow : t('homeEyebrow');
  const shownHeroTitle = useServerCopy ? heroTitle : t('homeHeroTitle');
  const shownHeroLead = useServerCopy ? heroLead : t('homeHeroLead');
  const shownStatusLabel = useServerCopy ? statusLabel : t('homeStatusLabel');
  const shownStatusText = useServerCopy ? statusText : t(ready ? 'homeStatusReady' : 'homeStatusUnavailable');
  const shownCtaStart = useServerCopy ? ctaStart : t('homeCtaStart');
  const shownCtaSignIn = useServerCopy ? ctaSignIn : t('homeCtaSignIn');

  const langNav = (
    <nav aria-label={t('langLabel')} className="mf-row" style={{ marginTop: '1.5rem', justifyContent: 'center' }}>
      <a href="?lang=en" className="mf-chip">English</a>
      <a href="?lang=te" className="mf-chip">తెలుగు</a>
      <a href="?lang=hi" className="mf-chip">हिन्दी</a>
      <a href="?lang=ta" className="mf-chip">தமிழ்</a>
    </nav>
  );

  if (stage === 'READY') {
    return (
      <div lang={activeLocale}>
        <Reveal>
          <section className="mf-hero" style={{ padding: '2rem 2.25rem' }}>
            <div className="mf-row-between" style={{ marginBottom: '0.65rem' }}>
              <span className="mf-eyebrow mf-atelier-mono" style={{ margin: 0 }}>
                <Clapperboard size={13} style={{ verticalAlign: '-2px', marginRight: 5 }} />
                {shownEyebrow}
              </span>
              <span data-ready={ready} className="mf-status-pill mf-atelier-mono">
                <span className="mf-status-dot" data-ready={ready} aria-hidden="true" />
                <span>{shownStatusLabel}: {shownStatusText}</span>
              </span>
            </div>
            <h1 className="mf-atelier-serif" style={{ fontSize: 'clamp(2.15rem, 3.8vw, 3.1rem)', lineHeight: 1.04, margin: '0 0 0.5rem' }}>
              {t('homeTitle')}
            </h1>
            <p className="mf-lead">{t('homeSubtitle')}</p>
            <div className="mf-row" style={{ marginTop: '1.35rem' }}>
              <Link href="/search" className="mf-btn mf-btn-inverse mf-btn-sm">
                <Search size={14} /> {t('navExplore')}
              </Link>
              <Link href="/projects" className="mf-btn mf-btn-primary mf-btn-sm">
                {copy.newProject}
              </Link>
              <Link href="/applications" className="mf-btn mf-btn-secondary mf-btn-sm">
                {t('navApplications')}
              </Link>
            </div>
          </section>
        </Reveal>

        <ErrorBoundary>
          <HomeDashboard />
        </ErrorBoundary>

        {langNav}
      </div>
    );
  }

  return (
    <div lang={activeLocale}>
      <Reveal>
        <section className="mf-hero">
          <div className="mf-auth-split">
            <div>
              <div className="mf-row" style={{ marginBottom: '0.9rem' }}>
                <span className="mf-eyebrow" style={{ margin: 0 }}>
                  <Clapperboard size={13} style={{ verticalAlign: '-2px', marginRight: 5 }} />
                  {shownEyebrow}
                </span>
                <span data-ready={ready} className="mf-status-pill">
                  <span className="mf-status-dot" data-ready={ready} aria-hidden="true" />
                  <span>{shownStatusLabel}: {shownStatusText}</span>
                </span>
              </div>

              <h1 className="mf-atelier-serif" style={{ fontSize: 'clamp(2.35rem, 4.4vw, 3.45rem)', lineHeight: 1.03, letterSpacing: '-0.025em' }}>
                {shownHeroTitle}
              </h1>
              <p className="mf-lead">{shownHeroLead}</p>

              <ul className="mf-auth-points">
                <li><CheckCircle2 size={17} color="var(--mf-primary)" /> {copy.point1}</li>
                <li><ShieldCheck size={17} color="var(--mf-primary)" /> {copy.point2}</li>
                <li><Lock size={17} color="var(--mf-primary)" /> {copy.point3}</li>
              </ul>
            </div>

            <Reveal delay={0.08}>
              <div className="mf-auth-card mf-atelier-card mf-stack">
                <div>
                  <h2 className="mf-h2" style={{ margin: 0 }}>{copy.getStarted}</h2>
                  <p className="mf-muted" style={{ margin: '0.25rem 0 0' }}>
                    {copy.getStartedLead}
                  </p>
                </div>

                <SocialAuthButtons mode="signin" />

                <div style={{ borderTop: '1px solid var(--mf-border)', paddingTop: '1rem' }} className="mf-stack-sm">
                  <Link href="/signup" className="mf-btn mf-btn-primary" style={{ width: '100%' }}>
                    {shownCtaStart}
                    <ArrowRight size={16} />
                  </Link>
                  <Link href="/login" className="mf-btn mf-btn-secondary" style={{ width: '100%' }}>
                    {shownCtaSignIn}
                  </Link>
                </div>
              </div>
            </Reveal>
          </div>
        </section>
      </Reveal>

      {langNav}
    </div>
  );
}
