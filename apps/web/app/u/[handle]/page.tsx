import { Bot, ExternalLink, Globe2, ShieldCheck } from 'lucide-react';
import type { Metadata } from 'next';
import { resolveServiceUrl } from '../../../../../packages/platform/service-discovery.mjs';
import { cookies } from 'next/headers';
import Image from 'next/image';
import Link from 'next/link';
import { Badge } from '../../../components/ui';
import { resolveLocale, translate, type Locale } from '../../../lib/i18n-catalog';

export const dynamic = 'force-dynamic';

const PROFILE_COPY: Record<
  Locale,
  {
    notAvailable: string;
    serviceUnavailable: string;
    notFound: (h: string) => string;
    backHome: string;
    publicCard: string;
    about: string;
    bioPrivate: string;
    clearedExamples: string;
    strictProjection: string;
    links: string;
    noLinks: string;
    reviewedClaims: string;
    orgRep: string;
    idCheck: string;
    approvedReels: string;
    portfolio: string;
    publicCrafts: string;
    verifiedLinks: string;
    verified: string;
    pinnedHighlights: string;
    customProps: string;
  }
> = {
  en: {
    notAvailable: 'Profile not available',
    serviceUnavailable: 'The local profile service is currently unavailable.',
    notFound: (h) => `No active, verified public creator matches @${h}.`,
    backHome: 'Back to home',
    publicCard: 'Public card',
    about: 'About',
    bioPrivate: 'This creator keeps their bio private.',
    clearedExamples: 'Cleared portfolio examples',
    strictProjection: 'Strictly public projection · Legal name & contacts omitted',
    links: 'Links',
    noLinks: 'No public links shared.',
    reviewedClaims: 'Reviewed claims',
    orgRep: 'Organizational representation',
    idCheck: 'Identity check',
    approvedReels: 'Approved showreels',
    portfolio: 'Portfolio',
    publicCrafts: 'Public craft details',
    verifiedLinks: 'Verified links (rel="me")',
    verified: 'Verified',
    pinnedHighlights: 'Pinned highlights',
    customProps: 'Custom properties',
  },
  hi: {
    notAvailable: 'प्रोफ़ाइल उपलब्ध नहीं है',
    serviceUnavailable: 'स्थानीय प्रोफ़ाइल सेवा अभी उपलब्ध नहीं है।',
    notFound: (h) => `@${h} से मेल खाने वाला कोई सक्रिय, सत्यापित सार्वजनिक क्रिएटर नहीं है।`,
    backHome: 'होम पर वापस जाएँ',
    publicCard: 'सार्वजनिक कार्ड',
    about: 'परिचय',
    bioPrivate: 'यह क्रिएटर अपना परिचय निजी रखते हैं।',
    clearedExamples: 'स्वीकृत पोर्टफोलियो उदाहरण',
    strictProjection: 'पूर्णतः सार्वजनिक प्रक्षेपण · कानूनी नाम व संपर्क शामिल नहीं',
    links: 'लिंक',
    noLinks: 'कोई सार्वजनिक लिंक साझा नहीं किया गया।',
    reviewedClaims: 'समीक्षित दावे',
    orgRep: 'संस्थागत प्रतिनिधित्व',
    idCheck: 'पहचान जाँच',
    approvedReels: 'स्वीकृत शोरील',
    portfolio: 'पोर्टफोलियो',
    publicCrafts: 'सार्वजनिक कौशल विवरण',
    verifiedLinks: 'सत्यापित लिंक (rel="me")',
    verified: 'सत्यापित',
    pinnedHighlights: 'पिन किए गए मुख्य अंश',
    customProps: 'कस्टम गुण',
  },
  te: {
    notAvailable: 'ప్రొఫైల్ అందుబాటులో లేదు',
    serviceUnavailable: 'స్థానిక ప్రొఫైల్ సేవ ప్రస్తుతం అందుబాటులో లేదు.',
    notFound: (h) => `@${h} తో సరిపోలే క్రియాశీల, ధృవీకరించబడిన ప్రజా క్రియేటర్ లేరు.`,
    backHome: 'హోమ్‌కు తిరిగి వెళ్ళండి',
    publicCard: 'ప్రజా కార్డు',
    about: 'గురించి',
    bioPrivate: 'ఈ క్రియేటర్ తమ బయోను ప్రైవేట్‌గా ఉంచుతారు.',
    clearedExamples: 'క్లియర్ చేసిన పోర్ట్‌ఫోలియో నమూనాలు',
    strictProjection: 'పూర్తిగా ప్రజా వీక్షణ · చట్టపరమైన పేరు & సంప్రదింపు వివరాలు ఉండవు',
    links: 'లింకులు',
    noLinks: 'ప్రజా లింకులు పంచుకోబడలేదు.',
    reviewedClaims: 'సమీక్షించిన క్లెయిమ్‌లు',
    orgRep: 'సంస్థాగత ప్రాతినిధ్యం',
    idCheck: 'గుర్తింపు తనిఖీ',
    approvedReels: 'ఆమోదించిన షోరీల్స్',
    portfolio: 'పోర్ట్‌ఫోలియో',
    publicCrafts: 'ప్రజా క్రాఫ్ట్ వివరాలు',
    verifiedLinks: 'ధృవీకరించబడిన లింకులు (rel="me")',
    verified: 'ధృవీకరించబడింది',
    pinnedHighlights: 'పిన్ చేసిన ముఖ్యాంశాలు',
    customProps: 'కస్టమ్ లక్షణాలు',
  },
  ta: {
    notAvailable: 'சுயவிவரம் கிடைக்கவில்லை',
    serviceUnavailable: 'உள்ளூர் சுயவிவர சேவை தற்போது கிடைக்கவில்லை.',
    notFound: (h) => `@${h} உடன் பொருந்தும் செயலில் உள்ள, சரிபார்க்கப்பட்ட பொதுப் படைப்பாளர் இல்லை.`,
    backHome: 'முகப்புக்குத் திரும்பு',
    publicCard: 'பொது அட்டை',
    about: 'பற்றி',
    bioPrivate: 'இந்தப் படைப்பாளர் தமது சுயவிவரக் குறிப்பைத் தனிப்பட்டதாக வைத்துள்ளார்.',
    clearedExamples: 'அனுமதிக்கப்பட்ட பணித்தொகுப்பு மாதிரிகள்',
    strictProjection: 'முழுமையான பொதுப் பார்வை · சட்டப் பெயர் & தொடர்புகள் தவிர்க்கப்பட்டன',
    links: 'இணைப்புகள்',
    noLinks: 'பொது இணைப்புகள் எதுவும் பகிரப்படவில்லை.',
    reviewedClaims: 'மதிப்பாய்வு செய்யப்பட்ட உரிமைகோரல்கள்',
    orgRep: 'நிறுவனப் பிரதிநிதித்துவம்',
    idCheck: 'அடையாளச் சரிபார்ப்பு',
    approvedReels: 'அங்கீகரிக்கப்பட்ட ஷோரீல்கள்',
    portfolio: 'பணித்தொகுப்பு',
    publicCrafts: 'பொதுக் கலை விவரங்கள்',
    verifiedLinks: 'சரிபார்க்கப்பட்ட இணைப்புகள் (rel="me")',
    verified: 'சரிபார்க்கப்பட்டது',
    pinnedHighlights: 'பின் செய்யப்பட்ட சிறப்புகள்',
    customProps: 'தனிப்பயன் பண்புகள்',
  },
};

interface PublicCardResponse {
  handle: string;
  portfolioCount: number;
  isBot?: boolean;
  json: {
    accountId: string;
    stageName: string;
    pronouns: string | null;
    links: string[];
    isBot?: boolean;
    bio?: string;
    activePersonaLabel?: string;
    activeDepartment?: string;
    reels?: {id:string;title:string;url:string}[];
    portfolio?: { id: string; title: string; previewDataUrl: string }[];
    badges?: { tier: string; issuer: string; scope: string; expiresAt: number; disclosure: string }[];
    verifiedLinks?: { id: string; url: string; verifiedAt: number | null }[];
    pinnedItems?: { id: string; itemType: string; itemId: string; position: number; title: string | null }[];
    customProperties?: { groupSlug: string; groupLabel: string; fieldKey: string; fieldLabel: string; valueType: string; value: unknown }[];
  };
  crafts?: {
    craftId: string;
    department: string;
    label: string;
    attributes: Record<string, unknown>;
  }[];
  verifiedLinks?: { id: string; url: string; verifiedAt: number | null }[];
  pinnedItems?: { id: string; itemType: string; itemId: string; position: number; title: string | null }[];
  customProperties?: { groupSlug: string; groupLabel: string; fieldKey: string; fieldLabel: string; valueType: string; value: unknown }[];
}

async function fetchPublicCard(handle: string): Promise<{ card: PublicCardResponse | null; errorCode: number | null }> {
  let publicProfileUrl: string;
  try {
    publicProfileUrl = resolveServiceUrl('api', { path: '/api/v1/profile/public' });
  } catch {
    return { card: null, errorCode: 503 };
  }
  try {
    const res = await fetch(
      `${publicProfileUrl}?handle=${encodeURIComponent(handle)}`,
      { cache: 'no-store', signal: AbortSignal.timeout(4000) },
    );
    if (res.ok) {
      return { card: (await res.json()) as PublicCardResponse, errorCode: null };
    }
    return { card: null, errorCode: res.status };
  } catch {
    return { card: null, errorCode: 503 };
  }
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ handle: string }>;
}): Promise<Metadata> {
  const { handle } = await params;
  const { card } = await fetchPublicCard(handle);
  if (!card?.json) {
    return {
      title: `@${handle} — MAN-FUND`,
      description: `Creator profile for @${handle} on MAN-FUND.`,
    };
  }
  const title = `${card.json.stageName} (@${handle}) — MAN-FUND`;
  const description = card.json.bio
    ? card.json.bio.slice(0, 160)
    : `${card.json.activePersonaLabel || 'Creator'} profile on MAN-FUND.`;
  return {
    title,
    description,
    openGraph: {
      title,
      description,
      type: 'profile',
    },
    twitter: {
      card: 'summary',
      title,
      description,
    },
  };
}

export default async function PublicProfilePage({
  params,
}: {
  params: Promise<{ handle: string }>;
}) {
  const { handle } = await params;
  const cookieStore = await cookies();
  const locale = resolveLocale(cookieStore.get('mf_lang')?.value);
  const copy = PROFILE_COPY[locale];
  const { card, errorCode } = await fetchPublicCard(handle);

  if (!card) {
    return (
      <div className="mf-card mf-stack" style={{ maxWidth: 600, margin: '2rem auto', textAlign: 'center' }} lang={locale}>
        <h1 className="mf-h1">{copy.notAvailable}</h1>
        <p className="mf-lead">
          {errorCode === 503
            ? copy.serviceUnavailable
            : copy.notFound(handle)}
        </p>
        <div className="mf-row" style={{ justifyContent: 'center' }}>
          <Link href="/" className="mf-btn mf-btn-secondary">{copy.backHome}</Link>
        </div>
      </div>
    );
  }

  const initials = card.json.stageName.trim().slice(0, 2).toUpperCase() || 'MF';

  return (
    <div style={{ maxWidth: 880, margin: '0 auto' }} lang={locale} aria-label={translate(locale, 'publicProfileTitle')}>
      <section className="mf-public-banner">
        <div className="mf-row" style={{ alignItems: 'center', gap: '1.15rem' }}>
          <div className="mf-avatar" aria-hidden="true">{initials}</div>
          <div>
            <div className="mf-row" style={{ gap: '0.5rem' }}>
              <Badge tone="success"><Globe2 size={12} /> {copy.publicCard}</Badge>
              {(card.isBot || card.json.isBot) && (
                <Badge tone="info"><Bot size={12} aria-hidden="true" /> Bot</Badge>
              )}
              {card.json.activePersonaLabel && <Badge tone="info">{card.json.activePersonaLabel}</Badge>}
            </div>
            <h1 style={{ margin: '0.4rem 0 0.15rem', fontSize: 'clamp(1.6rem, 3.5vw, 2.3rem)' }}>
              {card.json.stageName}
            </h1>
            <div style={{ color: 'var(--mf-ink-soft)', fontSize: '0.95rem', fontWeight: 500 }}>
              @{card.handle}
              {card.json.pronouns ? ` · ${card.json.pronouns}` : ''}
            </div>
          </div>
        </div>
      </section>

      <div className="mf-grid-2">
        <div className="mf-card mf-stack">
          <h2 className="mf-h2">{copy.about}</h2>
          {card.json.bio ? (
            <p style={{ margin: 0 }}>{card.json.bio}</p>
          ) : (
            <p className="mf-muted" style={{ margin: 0 }}>{copy.bioPrivate}</p>
          )}
          <div className="mf-card-subtle mf-row-between">
            <span className="mf-muted">{copy.clearedExamples}</span>
            <strong>{card.portfolioCount}</strong>
          </div>
          <div className="mf-row" style={{ fontSize: '0.82rem', color: 'var(--mf-ink-soft)' }}>
            <ShieldCheck size={15} color="#0f6b53" />
            <span>{copy.strictProjection}</span>
          </div>
        </div>

        <div className="mf-card mf-stack">
          <h2 className="mf-h2">{copy.links}</h2>
          {card.json.links?.length > 0 ? (
            <div className="mf-stack-sm">
              {card.json.links.map((url) => (
                <a key={url} href={url} rel="noopener noreferrer nofollow" target="_blank" className="mf-card-subtle mf-row-between" style={{ textDecoration: 'none' }}>
                  <span className="mf-mono" style={{ overflowWrap: 'anywhere' }}>{url}</span>
                  <ExternalLink size={15} />
                </a>
              ))}
            </div>
          ) : (
            <p className="mf-muted" style={{ margin: 0 }}>{copy.noLinks}</p>
          )}
        </div>
      </div>

      {card.json.badges && card.json.badges.length > 0 && (
        <section className="mf-card mf-stack" style={{ marginTop: '1.15rem' }}>
          <h2 className="mf-h2">{copy.reviewedClaims}</h2>
          {card.json.badges.map(badge => (
            <div key={`${badge.tier}-${badge.issuer}-${badge.scope}`}>
              <strong>{badge.tier === 'ORG_REPRESENTATION' ? copy.orgRep : copy.idCheck}</strong>
              <p>{badge.disclosure}</p>
              <p>Scope {badge.scope}. Valid until {new Date(badge.expiresAt).toISOString().slice(0,10)}.</p>
            </div>
          ))}
        </section>
      )}
      {card.json.reels && card.json.reels.length>0 && <section className="mf-card mf-stack" style={{marginTop:'1.15rem'}}><h2 className="mf-h2">{copy.approvedReels}</h2>{card.json.reels.map(reel=><a key={reel.id} href={reel.url} rel="noopener noreferrer" target="_blank">{reel.title}</a>)}</section>}
      {card.json.portfolio && card.json.portfolio.length > 0 && (
        <section className="mf-card mf-stack" style={{ marginTop: '1.15rem' }}>
          <h2 className="mf-h2">{copy.portfolio}</h2>
          {card.json.portfolio.map(item => (
            <figure key={item.id} style={{ margin: 0 }}>
              <Image src={item.previewDataUrl} alt={item.title} width={600} height={400} unoptimized style={{ maxWidth: '100%', height: 'auto', objectFit: 'contain' }} />
              <figcaption>{item.title}</figcaption>
            </figure>
          ))}
        </section>
      )}
      {card.crafts && card.crafts.length > 0 && (
        <section className="mf-card mf-stack" style={{ marginTop: '1.15rem' }}>
          <h2 className="mf-h2">{copy.publicCrafts}</h2>
          <div className="mf-grid-2">
            {card.crafts.map((c) => (
              <div key={c.craftId} className="mf-card-subtle mf-stack-sm">
                <strong>{c.label}</strong>
                {Object.entries(c.attributes).map(([k, v]) => (
                  <div key={k} className="mf-muted">
                    <span style={{ fontWeight: 600 }}>{k}:</span> {Array.isArray(v) ? v.join(', ') : String(v)}
                  </div>
                ))}
              </div>
            ))}
          </div>
        </section>
      )}
      {(card.verifiedLinks ?? card.json.verifiedLinks ?? []).length > 0 && (
        <section className="mf-card mf-stack" style={{ marginTop: '1.15rem' }}>
          <h2 className="mf-h2">{copy.verifiedLinks}</h2>
          <div className="mf-stack-sm">
            {(card.verifiedLinks ?? card.json.verifiedLinks ?? []).map((lk) => (
              <a key={lk.id} href={lk.url} rel="me noopener noreferrer nofollow" target="_blank" className="mf-card-subtle mf-row-between" style={{ textDecoration: 'none' }}>
                <span className="mf-mono" style={{ overflowWrap: 'anywhere' }}>{lk.url}</span>
                <Badge tone="success"><ShieldCheck size={11} /> {copy.verified}</Badge>
              </a>
            ))}
          </div>
        </section>
      )}
      {(card.pinnedItems ?? card.json.pinnedItems ?? []).length > 0 && (
        <section className="mf-card mf-stack" style={{ marginTop: '1.15rem' }}>
          <h2 className="mf-h2">{copy.pinnedHighlights}</h2>
          <div className="mf-grid-2">
            {(card.pinnedItems ?? card.json.pinnedItems ?? []).map((p) => (
              <div key={p.id} className="mf-card-subtle mf-row-between">
                <strong>{p.title || p.itemType}</strong>
                <Badge tone="info">{p.itemType}</Badge>
              </div>
            ))}
          </div>
        </section>
      )}
      {(card.customProperties ?? card.json.customProperties ?? []).length > 0 && (
        <section className="mf-card mf-stack" style={{ marginTop: '1.15rem' }}>
          <h2 className="mf-h2">{copy.customProps}</h2>
          <div className="mf-grid-2">
            {(card.customProperties ?? card.json.customProperties ?? []).map((prop) => (
              <div key={`${prop.groupSlug}-${prop.fieldKey}`} className="mf-card-subtle">
                <div className="mf-hint">{prop.groupLabel} · {prop.fieldLabel}</div>
                <strong>{typeof prop.value === 'string' ? prop.value : JSON.stringify(prop.value)}</strong>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
