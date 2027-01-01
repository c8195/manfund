'use client';

import { CheckCircle2, ShieldAlert } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { AccountHandlePicker, Alert, Badge, Field, Skeleton } from '../../components/ui';
import { apiPost, formatApiError } from '../../lib/api';
import { useAuth } from '../../lib/auth-context';
import { useI18n, type Locale } from '../../lib/i18n';

const SAFETY_COPY: Record<
  Locale,
  {
    eyebrow: string;
    title: string;
    subtitle: string;
    badge: string;
    targetLabel: string;
    targetHint: string;
    reasonLabel: string;
    fileBtn: string;
    filingBtn: string;
  }
> = {
  en: {
    eyebrow: 'B04 · Trust & Safety (MF-038)',
    title: 'Safety report',
    subtitle: 'File a report for impersonation, harassment, or unsafe content. Works even if you have blocked the account.',
    badge: 'Protected route',
    targetLabel: 'Reported creator @handle',
    targetHint: 'Search by creator @handle or stage name — never enter personal phone numbers or private IDs.',
    reasonLabel: 'Reason',
    fileBtn: 'File safety report',
    filingBtn: 'Filing…',
  },
  hi: {
    eyebrow: 'B04 · विश्वास व सुरक्षा (MF-038)',
    title: 'सुरक्षा रिपोर्ट',
    subtitle: 'प्रतिरूपण, उत्पीड़न या असुरक्षित सामग्री की रिपोर्ट दर्ज करें। ब्लॉक किए गए खाते पर भी काम करता है।',
    badge: 'सुरक्षित मार्ग',
    targetLabel: 'रिपोर्ट किया गया क्रिएटर @हैंडल',
    targetHint: '@हैंडल या स्टेज नाम से खोजें — निजी फ़ोन नंबर या ID न डालें।',
    reasonLabel: 'कारण',
    fileBtn: 'सुरक्षा रिपोर्ट दर्ज करें',
    filingBtn: 'दर्ज हो रहा है…',
  },
  te: {
    eyebrow: 'B04 · నమ్మకం & భద్రత (MF-038)',
    title: 'భద్రతా నివేదిక',
    subtitle: 'నకిలీ, వేధింపులు లేదా అసురక్షిత కంటెంట్ కోసం నివేదిక దాఖలు చేయండి.',
    badge: 'రక్షిత మార్గం',
    targetLabel: 'నివేదించబడిన క్రియేటర్ @హ్యాండిల్',
    targetHint: '@హ్యాండిల్ లేదా స్టేజ్ పేరుతో వెతకండి — వ్యక్తిగత ఫోన్ నంబర్లు లేదా IDలు నమోదు చేయవద్దు.',
    reasonLabel: 'కారణం',
    fileBtn: 'భద్రతా నివేదిక దాఖలు చేయండి',
    filingBtn: 'దాఖలు చేస్తోంది…',
  },
  ta: {
    eyebrow: 'B04 · நம்பிக்கை & பாதுகாப்பு (MF-038)',
    title: 'பாதுகாப்புப் புகார்',
    subtitle: 'ஆள்மாறாட்டம், துன்புறுத்தல் அல்லது பாதுகாப்பற்ற உள்ளடக்கத்தைப் புகாரளிக்கவும்.',
    badge: 'பாதுகாக்கப்பட்ட வழி',
    targetLabel: 'புகாரளிக்கப்படும் படைப்பாளர் @பெயர்',
    targetHint: '@பெயர் அல்லது மேடைப் பெயரால் தேடவும் — தனிப்பட்ட தொலைபேசி எண்களை உள்ளிட வேண்டாம்.',
    reasonLabel: 'காரணம்',
    fileBtn: 'பாதுகாப்புப் புகாரைச் சமர்ப்பி',
    filingBtn: 'சமர்ப்பிக்கிறது…',
  },
};

export default function SafetyPage() {
  const { account, loading } = useAuth();
  const { locale, t } = useI18n();
  const copy = SAFETY_COPY[locale] ?? SAFETY_COPY.en;
  const [targetId, setTargetId] = useState('');
  const [targetHandle, setTargetHandle] = useState<string | null>(null);
  const [reason, setReason] = useState('impersonation');
  const [receipt, setReceipt] = useState<{ id?: string; reporterId?: string; reportedId?: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ tone: 'danger' | 'success'; text: string } | null>(null);

  async function submitReport(e: React.FormEvent) {
    e.preventDefault();
    if (!targetId) {
      setNotice({ tone: 'danger', text: 'Search and select a creator @handle to report.' });
      return;
    }
    setBusy(true);
    setNotice(null);
    const res = await apiPost<'profile/safety/report', { id?: string; reporterId?: string; reportedId?: string }>('profile/safety/report', {
      reportedId: targetId,
      reason,
    });
    setBusy(false);
    if (!res.ok) {
      setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) });
      return;
    }
    setReceipt(res.data);
    setTargetId('');
    setNotice({
      tone: 'success',
      text: `Safety report filed for ${targetHandle ?? 'creator'}. Your reporter identity is derived server-side and never spoofable.`,
    });
    setTargetHandle(null);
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
        <h1 className="mf-h1">Sign in to report a safety concern</h1>
        <p className="mf-lead">Reporting stays available even if contacts are unverified or an account has blocked you.</p>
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
        <Badge tone="danger"><ShieldAlert size={12} /> {copy.badge}</Badge>
      </div>

      {notice && <Alert tone={notice.tone}>{notice.text}</Alert>}

      <form className="mf-card mf-stack" onSubmit={(e) => void submitReport(e)}>
        <AccountHandlePicker
          id="saf-handle-search"
          label={copy.targetLabel}
          hint={copy.targetHint}
          value={targetId || null}
          selectedLabel={targetHandle}
          excludeAccountIds={[account.accountId]}
          onSelect={(acc) => {
            setTargetId(acc?.accountId ?? '');
            setTargetHandle(acc ? (acc.handle ? `@${acc.handle}` : acc.stageName) : null);
          }}
        />
        <Field htmlFor="saf-reason" label={copy.reasonLabel}>
          <select id="saf-reason" className="mf-select" value={reason} onChange={(e) => setReason(e.target.value)}>
            <option value="impersonation">Impersonation / fake handle</option>
            <option value="safety_concern">Safety concern</option>
            <option value="harassment">Harassment or unwanted contact</option>
            <option value="unauthorized_media">Unauthorized media use</option>
          </select>
        </Field>
        <div className="mf-row">
          <button type="submit" className="mf-btn mf-btn-danger" disabled={busy}>
            {busy ? copy.filingBtn : copy.fileBtn}
          </button>
          <Link href="/moderation" className="mf-btn mf-btn-secondary">Filters &amp; mod lists</Link>
          <Link href="/settings/security" className="mf-btn mf-btn-secondary">Manage personal blocks</Link>
          <Link href="/transparency" className="mf-btn mf-btn-ghost">Confidential whistleblower route</Link>
        </div>
      </form>

      {receipt && (
        <div className="mf-card mf-stack-sm">
          <div className="mf-row"><CheckCircle2 size={18} color="#0f6b53" /><strong>Report received</strong></div>
          <div className="mf-muted">Report ID: <code className="mf-mono">{receipt.id}</code></div>
          <div className="mf-muted">Server-bound reporter: <code className="mf-mono">{receipt.reporterId}</code></div>
        </div>
      )}
    </div>
  );
}
