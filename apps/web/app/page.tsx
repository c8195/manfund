import Link from 'next/link';
import {
  ArrowRight,
  Compass,
  FolderLock,
  LifeBuoy,
  ShieldCheck,
  Sparkles,
  UserCircle2,
  UserPlus,
} from 'lucide-react';
import { createHealthClient } from '../.generated/health.mjs';

export const dynamic = 'force-dynamic';

const translations = {
  en: {
    eyebrow: 'B01–B04 Local Platform',
    heroTitle: 'Build a verified film crew identity you control.',
    heroLead: 'Create an adult-verified account, choose across 11 film departments and 55 crafts, keep private details locked behind PostgreSQL row-level security, and share only what you choose.',
    statusLabel: 'Service status',
    up: 'Ready',
    down: 'Unavailable',
    ctaStart: 'Create account',
    ctaResume: 'Continue onboarding',
    ctaProfile: 'Edit profile',
    ctaStudio: 'Developer walkthrough hub',
  },
  te: {
    eyebrow: 'B01–B04 స్థానిక ప్లాట్‌ఫామ్',
    heroTitle: 'మీ నియంత్రణలో ఉన్న ధృవీకరించబడిన ఫిల్మ్ క్రూ గుర్తింపును నిర్మించండి.',
    heroLead: 'వయస్సు ధృవీకరించబడిన ఖాతాను సృష్టించండి, 11 సినిమా విభాగాలు మరియు 55 క్రాఫ్ట్‌ల నుండి ఎంచుకోండి, వ్యక్తిగత వివరాలను ప్రైవేట్‌గా ఉంచండి.',
    statusLabel: 'సేవ స్థితి',
    up: 'సిద్ధంగా ఉంది',
    down: 'అందుబాటులో లేదు',
    ctaStart: 'ఖాతా సృష్టించండి',
    ctaResume: 'ఆన్‌బోర్డింగ్ కొనసాగించండి',
    ctaProfile: 'ప్రొఫైల్ సవరించండి',
    ctaStudio: 'డెవలపర్ హబ్',
  },
  hi: {
    eyebrow: 'B01–B04 स्थानीय प्लेटफ़ॉर्म',
    heroTitle: 'अपनी नियंत्रण वाली सत्यापित फ़िल्म क्रू पहचान बनाएँ।',
    heroLead: '18+ सत्यापित खाता बनाएँ, 11 फ़िल्म विभागों और 55 शिल्पों में से चुनें, निजी विवरण सुरक्षित रखें और केवल चुनी हुई जानकारी साझा करें।',
    statusLabel: 'सेवा की स्थिति',
    up: 'तैयार',
    down: 'उपलब्ध नहीं',
    ctaStart: 'खाता बनाएँ',
    ctaResume: 'ऑनबोर्डिंग जारी रखें',
    ctaProfile: 'प्रोफ़ाइल संपादित करें',
    ctaStudio: 'डेवलपर हब',
  },
};

export default async function Page({
  searchParams,
}: {
  searchParams: Promise<{ lang?: string }>;
}) {
  const { lang } = await searchParams;
  const locale = lang === 'te' || lang === 'hi' ? lang : 'en';
  const copy = translations[locale];
  const port = Number(process.env.API_PORT ?? 3001);
  const client = createHealthClient(`http://127.0.0.1:${port}`, (url, init) =>
    fetch(url, { ...init, signal: AbortSignal.timeout(2000) }),
  );
  const ready = await client.getReadiness().then((r) => r.code === 200, () => false);

  const journeys = [
    {
      href: '/signup',
      icon: UserPlus,
      title: '1. Account & verification',
      desc: 'Synthetic signup, single-use email token, email change, simulated mobile OTP with retry cap, 18+ age gate, and separate optional marketing consent.',
    },
    {
      href: '/onboarding',
      icon: Compass,
      title: '2. Guided onboarding',
      desc: 'Save-and-resume wizard with searchable 11-department / 55-role taxonomy in English, Telugu, and Hindi, plus canonical handle reservation.',
    },
    {
      href: '/profile/edit',
      icon: UserCircle2,
      title: '3. Creator profile workspace',
      desc: 'Multi-persona switcher, dynamic per-department fields with Public/Private switches, city/work-mode availability windows, credentials, badges, and handle rename.',
    },
    {
      href: '/portfolio',
      icon: FolderLock,
      title: '4. Safe portfolio quarantine',
      desc: 'Drag-and-drop PNG uploads powered by Uppy, explicit rights confirmation, storage quota tracking, and private quarantine status until scanning clears.',
    },
    {
      href: '/settings/security',
      icon: ShieldCheck,
      title: '5. Security & privacy center',
      desc: 'HttpOnly cookie sessions surviving refresh, active device list & revoke, email change, redacted security timeline, and personal safety blocks.',
    },
    {
      href: '/help',
      icon: LifeBuoy,
      title: '6. Contextual help & safety',
      desc: 'Sanitized support tickets without accidental narrative leaks, plus direct safety reporting for impersonation or abuse.',
    },
  ];

  return (
    <div lang={locale}>
      <section className="mf-hero">
        <div className="mf-row-between">
          <span className="mf-eyebrow" style={{ color: '#9ee6cf' }}>
            <Sparkles size={13} style={{ verticalAlign: '-2px', marginRight: 5 }} />
            {copy.eyebrow}
          </span>
          <span
            data-ready={ready}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '0.45rem',
              background: 'rgba(255,255,255,0.12)',
              padding: '0.3rem 0.7rem',
              borderRadius: 999,
              fontSize: '0.82rem',
              fontWeight: 600,
            }}
          >
            <span className="mf-status-dot" data-ready={ready} aria-hidden="true" />
            <span>{copy.statusLabel}: {ready ? copy.up : copy.down}</span>
          </span>
        </div>

        <h1>{copy.heroTitle}</h1>
        <p className="mf-lead">{copy.heroLead}</p>

        <div className="mf-row" style={{ marginTop: '1.4rem' }}>
          <Link href="/signup" className="mf-btn mf-btn-inverse">
            {copy.ctaStart}
            <ArrowRight size={16} />
          </Link>
          <Link href="/onboarding" className="mf-btn mf-btn-outline-light">
            {copy.ctaResume}
          </Link>
          <Link href="/profile/edit" className="mf-btn mf-btn-outline-light">
            {copy.ctaProfile}
          </Link>
          <Link href="/studio" className="mf-btn mf-btn-outline-light">
            {copy.ctaStudio}
          </Link>
        </div>

        <div className="mf-hero-stats">
          <div className="mf-hero-stat"><strong>11</strong><span>Film departments</span></div>
          <div className="mf-hero-stat"><strong>55</strong><span>Localized craft roles</span></div>
          <div className="mf-hero-stat"><strong>12</strong><span>PG 19 RLS migrations</span></div>
          <div className="mf-hero-stat"><strong>3</strong><span>Languages (EN / TE / HI)</span></div>
        </div>
      </section>

      <section aria-label="Platform journey">
        <div className="mf-grid-3">
          {journeys.map(({ href, icon: Icon, title, desc }) => (
            <Link
              key={href}
              href={href}
              className="mf-card"
              style={{ textDecoration: 'none', color: 'inherit', display: 'flex', flexDirection: 'column', gap: '0.55rem' }}
            >
              <div className="mf-row-between">
                <span
                  style={{
                    width: 38,
                    height: 38,
                    borderRadius: 10,
                    background: 'var(--mf-primary-soft)',
                    color: 'var(--mf-primary)',
                    display: 'grid',
                    placeItems: 'center',
                  }}
                >
                  <Icon size={19} />
                </span>
                <ArrowRight size={16} color="#5a6d69" />
              </div>
              <h2 className="mf-h3">{title}</h2>
              <p className="mf-muted" style={{ margin: 0 }}>{desc}</p>
            </Link>
          ))}
        </div>
      </section>

      <nav aria-label="Language" className="mf-row" style={{ marginTop: '1.5rem', justifyContent: 'center' }}>
        <a href="?lang=en" className="mf-chip">English</a>
        <a href="?lang=te" className="mf-chip">తెలుగు</a>
        <a href="?lang=hi" className="mf-chip">हिन्दी</a>
      </nav>
    </div>
  );
}
