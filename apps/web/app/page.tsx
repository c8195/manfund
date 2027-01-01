import { cookies } from 'next/headers';
import { resolveServiceUrl } from '../../../packages/platform/service-discovery.mjs';
import { createHealthClient } from '../.generated/health.mjs';
import { HomeEntry } from '../components/home-entry';
import { resolveLocale, type Locale } from '../lib/i18n-catalog';

export const dynamic = 'force-dynamic';

const translations: Record<
  Locale,
  {
    eyebrow: string;
    heroTitle: string;
    heroLead: string;
    statusLabel: string;
    up: string;
    down: string;
    ctaStart: string;
    ctaSignIn: string;
  }
> = {
  en: {
    eyebrow: 'Verified Film Crew Platform',
    heroTitle: 'Build a verified film crew identity you control.',
    heroLead: 'Create your account once, unlock onboarding step by step, connect with verified projects and role calls, and keep private details under your control.',
    statusLabel: 'Service status',
    up: 'Ready',
    down: 'Unavailable',
    ctaStart: 'Create account',
    ctaSignIn: 'Sign in with existing session',
  },
  te: {
    eyebrow: 'ధృవీకరించబడిన ఫిల్మ్ క్రూ ప్లాట్‌ఫామ్',
    heroTitle: 'మీ నియంత్రణలో ఉన్న ధృవీకరించబడిన ఫిల్మ్ క్రూ గుర్తింపును నిర్మించండి.',
    heroLead: 'వయస్సు ధృవీకరించబడిన ఖాతాను సృష్టించండి, దశలవారీగా ఆన్‌బోర్డింగ్ పూర్తి చేయండి, 11 సినిమా విభాగాలు మరియు 55 క్రాఫ్ట్‌ల నుండి ఎంచుకోండి.',
    statusLabel: 'సేవ స్థితి',
    up: 'సిద్ధంగా ఉంది',
    down: 'అందుబాటులో లేదు',
    ctaStart: 'ఖాతా సృష్టించండి',
    ctaSignIn: 'సైన్ ఇన్',
  },
  hi: {
    eyebrow: 'सत्यापित फ़िल्म क्रू प्लेटफ़ॉर्म',
    heroTitle: 'अपनी नियंत्रण वाली सत्यापित फ़िल्म क्रू पहचान बनाएँ।',
    heroLead: '18+ सत्यापित खाता बनाएँ, चरण-दर-चरण ऑनबोर्डिंग पूरी करें, 11 फ़िल्म विभागों और 55 शिल्पों में से चुनें।',
    statusLabel: 'सेवा की स्थिति',
    up: 'तैयार',
    down: 'उपलब्ध नहीं',
    ctaStart: 'खाता बनाएँ',
    ctaSignIn: 'साइन इन',
  },
  ta: {
    eyebrow: 'சரிபார்க்கப்பட்ட திரைப்படக் குழு தளம்',
    heroTitle: 'உங்கள் கட்டுப்பாட்டில் உள்ள சரிபார்க்கப்பட்ட திரைப்படக் குழு அடையாளத்தை உருவாக்குங்கள்.',
    heroLead: '18+ சரிபார்க்கப்பட்ட கணக்கை உருவாக்கி, படிப்படியாகத் தொடக்க வழிகாட்டியை முடித்து, 11 திரைப்படத் துறைகள் மற்றும் 55 கலைகளில் இருந்து தேர்ந்தெடுக்கவும்.',
    statusLabel: 'சேவை நிலை',
    up: 'தயார்',
    down: 'கிடைக்கவில்லை',
    ctaStart: 'கணக்கு உருவாக்கு',
    ctaSignIn: 'உள்ள அமர்வில் உள்நுழைக',
  },
};

export default async function Page({
  searchParams,
}: {
  searchParams: Promise<{ lang?: string }>;
}) {
  const { lang } = await searchParams;
  const cookieStore = await cookies();
  const locale = resolveLocale(lang ?? cookieStore.get('mf_lang')?.value);
  const copy = translations[locale];
  let ready = false;
  try {
    const apiBase = resolveServiceUrl('api');
    const client = createHealthClient(apiBase, (url, init) =>
      fetch(url, { ...init, signal: AbortSignal.timeout(2000) }),
    );
    ready = await client.getReadiness().then((r) => r.code === 200, () => false);
  } catch {
    ready = false;
  }

  return (
    <HomeEntry
      ready={ready}
      locale={locale}
      eyebrow={copy.eyebrow}
      heroTitle={copy.heroTitle}
      heroLead={copy.heroLead}
      statusLabel={copy.statusLabel}
      statusText={ready ? copy.up : copy.down}
      ctaStart={copy.ctaStart}
      ctaSignIn={copy.ctaSignIn}
    />
  );
}
