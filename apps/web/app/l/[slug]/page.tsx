import { ArrowLeft, ExternalLink, ShieldAlert, ShieldBan, ShieldCheck } from 'lucide-react';
import { cookies } from 'next/headers';
import Link from 'next/link';
import { resolveServiceUrl } from '../../../../../packages/platform/service-discovery.mjs';
import { Alert, Badge } from '../../../components/ui';
import { resolveLocale, translate, type Locale } from '../../../lib/i18n-catalog';

export const dynamic = 'force-dynamic';

interface ResolvePayload {
  slug: string;
  targetUrl: string;
  targetType: string;
  targetRefId: string | null;
  riskLevel: 'SAFE' | 'WARN' | 'BLOCKED' | string;
  ruleAction: 'allow' | 'warn' | 'block' | 'whitelist' | 'none' | string;
  ruleReason: string | null;
  effectiveRisk: 'SAFE' | 'WARN' | 'BLOCKED' | string;
  reasons: string[];
}

const SAFELINK_COPY: Record<
  Locale,
  {
    serviceUnavailable: string;
    notFound: string;
    backToDiscover: string;
    blockedBadge: string;
    cautionBadge: string;
    verifiedBadge: string;
    blockedHeading: string;
    blockedBody: string;
    goBack: string;
    warnHeading: string;
    warnBody: string;
    proceedAnyway: string;
    safeHeading: string;
    safeLead: string;
    continueDest: string;
  }
> = {
  en: {
    serviceUnavailable: 'Link service unavailable',
    notFound: 'Short link not found',
    backToDiscover: 'Back to Discover',
    blockedBadge: 'Blocked destination',
    cautionBadge: 'Caution required',
    verifiedBadge: 'SafeLink verified',
    blockedHeading: 'Destination blocked by SafeLink',
    blockedBody: 'This short link cannot be opened.',
    goBack: 'Go back',
    warnHeading: 'Check this external link carefully',
    warnBody: 'Proceed with caution.',
    proceedAnyway: 'Proceed anyway',
    safeHeading: 'Leaving MAN-FUND',
    safeLead: 'Confirm the destination domain below before continuing. SafeLink never redirects automatically.',
    continueDest: 'Continue to destination',
  },
  hi: {
    serviceUnavailable: 'लिंक सेवा अनुपलब्ध है',
    notFound: 'शॉर्ट लिंक नहीं मिला',
    backToDiscover: 'डिस्कवर पर लौटें',
    blockedBadge: 'अवरुद्ध गंतव्य',
    cautionBadge: 'सावधानी आवश्यक',
    verifiedBadge: 'SafeLink सत्यापित',
    blockedHeading: 'SafeLink द्वारा गंतव्य अवरुद्ध',
    blockedBody: 'यह शॉर्ट लिंक खोला नहीं जा सकता।',
    goBack: 'वापस जाएँ',
    warnHeading: 'इस बाहरी लिंक को ध्यान से जाँचें',
    warnBody: 'सावधानी से आगे बढ़ें।',
    proceedAnyway: 'फिर भी आगे बढ़ें',
    safeHeading: 'MAN-FUND से बाहर जा रहे हैं',
    safeLead: 'जारी रखने से पहले नीचे गंतव्य डोमेन की पुष्टि करें। SafeLink स्वतः रीडायरेक्ट नहीं करता।',
    continueDest: 'गंतव्य पर जाएँ',
  },
  te: {
    serviceUnavailable: 'లింక్ సేవ అందుబాటులో లేదు',
    notFound: 'షార్ట్ లింక్ కనుగొనబడలేదు',
    backToDiscover: 'డిస్కవర్‌కు తిరిగి వెళ్ళండి',
    blockedBadge: 'నిరోధించబడిన గమ్యస్థానం',
    cautionBadge: 'జాగ్రత్త అవసరం',
    verifiedBadge: 'SafeLink ధృవీకరించబడింది',
    blockedHeading: 'SafeLink ద్వారా గమ్యస్థానం నిరోధించబడింది',
    blockedBody: 'ఈ షార్ట్ లింక్ తెరవడం సాధ్యం కాదు.',
    goBack: 'వెనుకకు వెళ్ళండి',
    warnHeading: 'ఈ బాహ్య లింక్‌ను జాగ్రత్తగా తనిఖీ చేయండి',
    warnBody: 'జాగ్రత్తగా కొనసాగండి.',
    proceedAnyway: 'అయినా కొనసాగండి',
    safeHeading: 'MAN-FUND నుండి నిష్క్రమిస్తున్నారు',
    safeLead: 'కొనసాగే ముందు దిగువ గమ్యస్థాన డొమైన్‌ను నిర్ధారించండి. SafeLink స్వయంచాలకంగా రీడైరెక్ట్ చేయదు.',
    continueDest: 'గమ్యస్థానానికి వెళ్ళండి',
  },
  ta: {
    serviceUnavailable: 'இணைப்புச் சேவை கிடைக்கவில்லை',
    notFound: 'குறுகிய இணைப்பு இல்லை',
    backToDiscover: 'கண்டறி பகுதிக்குத் திரும்பு',
    blockedBadge: 'தடுக்கப்பட்ட இலக்கு',
    cautionBadge: 'கவனம் தேவை',
    verifiedBadge: 'SafeLink சரிபார்க்கப்பட்டது',
    blockedHeading: 'SafeLink மூலம் இலக்கு தடுக்கப்பட்டது',
    blockedBody: 'இந்தக் குறுகிய இணைப்பைத் திறக்க முடியாது.',
    goBack: 'பின் செல்',
    warnHeading: 'இந்த வெளிப்புற இணைப்பைக் கவனமாகச் சரிபார்க்கவும்',
    warnBody: 'கவனத்துடன் தொடரவும்.',
    proceedAnyway: 'எனினும் தொடர்',
    safeHeading: 'MAN-FUND இலிருந்து வெளியேறுகிறீர்கள்',
    safeLead: 'தொடர்வதற்கு முன் கீழே உள்ள இலக்கு டொமைனை உறுதிப்படுத்தவும். SafeLink தானாகத் திருப்பிவிடாது.',
    continueDest: 'இலக்கிற்குத் தொடர்',
  },
};

function parseSafeHttpDestination(rawUrl: string): { href: string; hostname: string } | null {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    return { href: parsed.href, hostname: parsed.hostname || parsed.host };
  } catch {
    return null;
  }
}

export default async function SafeLinkInterstitialPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const cleanSlug = decodeURIComponent(slug || '').trim();
  const cookieStore = await cookies();
  const locale = resolveLocale(cookieStore.get('mf_lang')?.value);
  const c = SAFELINK_COPY[locale];
  const titleLabel = translate(locale, 'safeLinkTitle');

  let resolved: ResolvePayload | null = null;
  let errorStatus: number | null = null;

  try {
    const resolveUrl = resolveServiceUrl('api', { path: '/api/v1/discovery/links/resolve' });
    const res = await fetch(
      `${resolveUrl}?slug=${encodeURIComponent(cleanSlug)}`,
      { cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(4000) },
    );
    if (res.ok) {
      resolved = (await res.json()) as ResolvePayload;
    } else {
      errorStatus = res.status;
    }
  } catch {
    errorStatus = 503;
  }

  if (!resolved) {
    return (
      <div className="mf-card mf-stack" style={{ maxWidth: 620, margin: '2.5rem auto' }}>
        <div className="mf-row" style={{ gap: '0.5rem' }}>
          <Badge tone="neutral">{titleLabel}</Badge>
        </div>
        <h1 className="mf-h1">
          {errorStatus === 503 ? c.serviceUnavailable : c.notFound}
        </h1>
        <p className="mf-lead">
          {errorStatus === 503
            ? 'The SafeLink verification service could not be reached right now.'
            : `No active or unexpired short link exists for "/l/${cleanSlug}".`}
        </p>
        <div>
          <Link href="/discover" className="mf-btn mf-btn-secondary">
            <ArrowLeft size={15} />
            <span>{c.backToDiscover}</span>
          </Link>
        </div>
      </div>
    );
  }

  const dest = parseSafeHttpDestination(resolved.targetUrl);
  const isBlocked =
    !dest ||
    resolved.effectiveRisk === 'BLOCKED' ||
    resolved.riskLevel === 'BLOCKED' ||
    resolved.ruleAction === 'block';
  const isWarn =
    !isBlocked &&
    (resolved.effectiveRisk === 'WARN' ||
      resolved.riskLevel === 'WARN' ||
      resolved.ruleAction === 'warn');

  const reasons = Array.isArray(resolved.reasons) ? resolved.reasons : [];

  return (
    <div className="mf-card mf-stack" style={{ maxWidth: 660, margin: '2.5rem auto' }}>
      <div className="mf-row-between">
        <Badge tone={isBlocked ? 'danger' : isWarn ? 'warning' : 'success'}>
          {isBlocked ? (
            <>
              <ShieldBan size={12} />
              <span>{c.blockedBadge}</span>
            </>
          ) : isWarn ? (
            <>
              <ShieldAlert size={12} />
              <span>{c.cautionBadge}</span>
            </>
          ) : (
            <>
              <ShieldCheck size={12} />
              <span>{c.verifiedBadge}</span>
            </>
          )}
        </Badge>
        <span className="mf-hint mf-mono">/l/{resolved.slug}</span>
      </div>

      {isBlocked ? (
        <>
          <h1 className="mf-h1">{c.blockedHeading}</h1>
          <Alert tone="danger">
            <strong>{c.blockedBody}</strong>
            <div style={{ marginTop: '0.35rem' }}>
              {resolved.ruleReason || 'SafeLink policy blocked this URL due to safety or SSRF rules.'}
            </div>
            {reasons.length > 0 && (
              <div className="mf-hint" style={{ marginTop: '0.35rem', color: 'inherit' }}>
                Flags: {reasons.join(', ')}
              </div>
            )}
          </Alert>
          {dest && (
            <div className="mf-card-subtle">
              <div className="mf-hint">Blocked host</div>
              <div className="mf-mono" style={{ fontWeight: 600 }}>{dest.hostname}</div>
            </div>
          )}
          <div className="mf-row">
            <Link href="/discover" className="mf-btn mf-btn-secondary">
              <ArrowLeft size={15} />
              <span>{c.goBack}</span>
            </Link>
          </div>
        </>
      ) : isWarn ? (
        <>
          <h1 className="mf-h1">{c.warnHeading}</h1>
          <Alert tone="warning">
            <strong>{c.warnBody}</strong> SafeLink flagged this destination before opening it.
            {resolved.ruleReason ? ` ${resolved.ruleReason}` : ''}
            {reasons.length > 0 && (
              <div className="mf-hint" style={{ marginTop: '0.35rem', color: 'inherit' }}>
                Signals: {reasons.join(', ')}
              </div>
            )}
          </Alert>
          <div className="mf-card-subtle mf-stack-sm">
            <div>
              <div className="mf-hint">Destination hostname</div>
              <div className="mf-mono" style={{ fontWeight: 700, fontSize: '1rem' }}>{dest.hostname}</div>
            </div>
            <div>
              <div className="mf-hint">Full destination URL</div>
              <div className="mf-mono" style={{ wordBreak: 'break-all', fontSize: '0.84rem' }}>{dest.href}</div>
            </div>
          </div>
          <div className="mf-row" style={{ gap: '0.75rem' }}>
            <Link href="/discover" className="mf-btn mf-btn-secondary">
              <ArrowLeft size={15} />
              <span>{c.goBack}</span>
            </Link>
            <a
              href={dest.href}
              rel="noopener noreferrer nofollow"
              className="mf-btn mf-btn-danger"
            >
              <span>{c.proceedAnyway}</span>
              <ExternalLink size={15} />
            </a>
          </div>
        </>
      ) : (
        <>
          <h1 className="mf-h1">{c.safeHeading}</h1>
          <p className="mf-lead">{c.safeLead}</p>
          <div className="mf-card-subtle mf-stack-sm">
            <div>
              <div className="mf-hint">Destination domain</div>
              <div className="mf-mono" style={{ fontWeight: 700, fontSize: '1rem' }}>{dest.hostname}</div>
            </div>
            <div>
              <div className="mf-hint">Destination URL</div>
              <div className="mf-mono" style={{ wordBreak: 'break-all', fontSize: '0.84rem' }}>{dest.href}</div>
            </div>
          </div>
          <div className="mf-row" style={{ gap: '0.75rem' }}>
            <Link href="/discover" className="mf-btn mf-btn-secondary">
              <ArrowLeft size={15} />
              <span>{c.goBack}</span>
            </Link>
            <a
              href={dest.href}
              rel="noopener noreferrer nofollow"
              className="mf-btn mf-btn-primary"
            >
              <span>{c.continueDest}</span>
              <ExternalLink size={15} />
            </a>
          </div>
        </>
      )}
    </div>
  );
}
