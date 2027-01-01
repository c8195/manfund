import { ArrowRight, Code2, ExternalLink } from 'lucide-react';
import { cookies } from 'next/headers';
import Link from 'next/link';
import { resolveLocale, type Locale } from '../../lib/i18n-catalog';
import StudioClient from './studio-client';

export const dynamic = 'force-dynamic';

const STUDIO_HUB_COPY: Record<Locale, {
  eyebrow: string;
  heading: string;
  lead: string;
  authOpenApi: string;
  routes: { href: string; label: string }[];
}> = {
  en: {
    eyebrow: 'Developer Walkthrough Hub',
    heading: 'Explore the real multi-page product',
    lead: 'The original single-page sandbox remains below for quick API inspection, alongside the full multi-page creator experience above.',
    authOpenApi: 'Auth OpenAPI',
    routes: [
      { href: '/signup', label: 'Signup & Contact Verification' },
      { href: '/login', label: 'Sign In & Device Rotation' },
      { href: '/onboarding', label: 'Guided Onboarding Wizard' },
      { href: '/profile/edit', label: 'Creator Profile Workspace' },
      { href: '/portfolio', label: 'Portfolio Quarantine (Uppy)' },
      { href: '/settings/security', label: 'Security & Safety Blocks' },
      { href: '/help', label: 'Contextual Help' },
      { href: '/safety', label: 'Safety Reporting' },
    ],
  },
  hi: {
    eyebrow: 'डेवलपर वॉकथ्रू हब',
    heading: 'पूर्ण बहु-पृष्ठ उत्पाद का अन्वेषण करें',
    lead: 'त्वरित API निरीक्षण के लिए मूल सिंगल-पेज सैंडबॉक्स नीचे बना रहता है।',
    authOpenApi: 'Auth OpenAPI',
    routes: [
      { href: '/signup', label: 'साइनअप और संपर्क सत्यापन' },
      { href: '/login', label: 'साइन इन और डिवाइस रोटेशन' },
      { href: '/onboarding', label: 'निर्देशित ऑनबोर्डिंग विज़ार्ड' },
      { href: '/profile/edit', label: 'क्रिएटर प्रोफ़ाइल कार्यक्षेत्र' },
      { href: '/portfolio', label: 'पोर्टफोलियो क्वारंटाइन (Uppy)' },
      { href: '/settings/security', label: 'सुरक्षा और संरक्षण ब्लॉक' },
      { href: '/help', label: 'संदर्भ सहायता' },
      { href: '/safety', label: 'सुरक्षा रिपोर्टिंग' },
    ],
  },
  te: {
    eyebrow: 'డెవలపర్ వాక్‌త్రూ హబ్',
    heading: 'పూర్తి మల్టీ-పేజీ ఉత్పత్తిని అన్వేషించండి',
    lead: 'త్వరిత API తనిఖీ కోసం అసలు సింగిల్-పేజీ శాండ్‌బాక్స్ క్రింద అందుబాటులో ఉంది.',
    authOpenApi: 'Auth OpenAPI',
    routes: [
      { href: '/signup', label: 'సైన్అప్ & సంప్రదింపు ధృవీకరణ' },
      { href: '/login', label: 'సైన్ ఇన్ & డివైజ్ రొటేషన్' },
      { href: '/onboarding', label: 'గైడెడ్ ఆన్‌బోర్డింగ్ విజార్డ్' },
      { href: '/profile/edit', label: 'క్రియేటర్ ప్రొఫైల్ కార్యస్థలం' },
      { href: '/portfolio', label: 'పోర్ట్‌ఫోలియో క్వారంటైన్ (Uppy)' },
      { href: '/settings/security', label: 'భద్రత & సేఫ్టీ బ్లాక్‌లు' },
      { href: '/help', label: 'సందర్భ సహాయం' },
      { href: '/safety', label: 'భద్రతా నివేదిక' },
    ],
  },
  ta: {
    eyebrow: 'டெவலப்பர் வழிகாட்டி மையம்',
    heading: 'முழு பல-பக்க தயாரிப்பை ஆராயுங்கள்',
    lead: 'விரைவான API ஆய்வுக்கான ஒற்றைப் பக்க சாண்ட்பாக்ஸ் கீழே உள்ளது.',
    authOpenApi: 'Auth OpenAPI',
    routes: [
      { href: '/signup', label: 'பதிவு & தொடர்பு சரிபார்ப்பு' },
      { href: '/login', label: 'உள்நுழைவு & சாதன சுழற்சி' },
      { href: '/onboarding', label: 'வழிகாட்டப்பட்ட தொடக்க வழிகாட்டி' },
      { href: '/profile/edit', label: 'படைப்பாளர் சுயவிவரப் பணியிடம்' },
      { href: '/portfolio', label: 'பணித்தொகுப்பு தனிமைப்படுத்தல் (Uppy)' },
      { href: '/settings/security', label: 'பாதுகாப்பு & தடுப்புகள்' },
      { href: '/help', label: 'சூழல் உதவி' },
      { href: '/safety', label: 'பாதுகாப்பு அறிக்கை' },
    ],
  },
};

export default async function StudioPage() {
  const cookieStore = await cookies();
  const locale = resolveLocale(cookieStore.get('mf_lang')?.value);
  const c = STUDIO_HUB_COPY[locale] ?? STUDIO_HUB_COPY.en;

  return (
    <div className="mf-stack" style={{ minWidth: 0 }}>
      <div className="mf-card mf-stack">
        <div className="mf-row-between mf-wrap" style={{ gap: '0.75rem' }}>
          <div style={{ minWidth: 0 }}>
            <p className="mf-eyebrow"><Code2 size={13} style={{ verticalAlign: '-2px', marginRight: 5 }} />{c.eyebrow}</p>
            <h1 className="mf-h1">{c.heading}</h1>
            <p className="mf-lead">{c.lead}</p>
          </div>
          <a href="/api/proxy/auth/openapi.json" target="_blank" rel="noreferrer" className="mf-btn mf-btn-secondary mf-btn-sm">
            {c.authOpenApi} <ExternalLink size={14} />
          </a>
        </div>
        <div className="mf-row mf-wrap">
          {c.routes.map((r) => (
            <Link key={r.href} href={r.href} className="mf-chip" style={{ textDecoration: 'none' }}>
              {r.label} <ArrowRight size={12} />
            </Link>
          ))}
        </div>
      </div>
      <StudioClient />
    </div>
  );
}
