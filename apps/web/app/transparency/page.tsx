'use client';

import { FileText, Search, ShieldCheck } from 'lucide-react';
import Link from 'next/link';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Alert, Badge, EmptyState, Field, Skeleton } from '../../components/ui';
import { apiGet, apiPost, formatApiError } from '../../lib/api';
import { useI18n, type Locale } from '../../lib/i18n';

interface PolicyRow {
  policy_key: string;
  version: string;
  title: string;
  body_md: string;
  contact_route: string;
  published_at: string;
}

const TRANSP_COPY: Record<
  Locale,
  {
    eyebrow: string;
    title: string;
    subtitle: string;
    submitReport: string;
    checkStatus: string;
  }
> = {
  en: {
    eyebrow: 'B08 · Public policy & independent redress (MF-183)',
    title: 'Transparency & Appeals',
    subtitle: 'Plain-language rules for reporting, independent appeals, verification badges, and privacy — accessible signed in or out.',
    submitReport: 'Submit confidential report',
    checkStatus: 'Check status',
  },
  hi: {
    eyebrow: 'B08 · सार्वजनिक नीति व स्वतंत्र निवारण (MF-183)',
    title: 'पारदर्शिता व अपील',
    subtitle: 'रिपोर्टिंग, स्वतंत्र अपील, सत्यापन बैज और गोपनीयता के सरल नियम — साइन इन या बिना साइन इन उपलब्ध।',
    submitReport: 'गोपनीय रिपोर्ट सबमिट करें',
    checkStatus: 'स्थिति जाँचें',
  },
  te: {
    eyebrow: 'B08 · ప్రజా విధానం & స్వతంత్ర పరిష్కారం (MF-183)',
    title: 'పారదర్శకత & అప్పీల్స్',
    subtitle: 'నివేదికలు, స్వతంత్ర అప్పీల్స్, ధృవీకరణ బ్యాడ్జ్‌లు మరియు గోప్యతా నియమాలు.',
    submitReport: 'రహస్య నివేదిక సమర్పించండి',
    checkStatus: 'స్థితి తనిఖీ చేయండి',
  },
  ta: {
    eyebrow: 'B08 · பொதுக் கொள்கை & சுயாதீன தீர்வு (MF-183)',
    title: 'வெளிப்படைத்தன்மை & மேல்முறையீடுகள்',
    subtitle: 'புகாரளிப்பு, சுயாதீன மேல்முறையீடுகள், சரிபார்ப்புச் சின்னங்கள் மற்றும் தனியுரிமை விதிகள்.',
    submitReport: 'இரகசியப் புகாரைச் சமர்ப்பி',
    checkStatus: 'நிலையைச் சரிபார்',
  },
};

export default function TransparencyPage() {
  const { locale, t } = useI18n();
  const copy = TRANSP_COPY[locale] ?? TRANSP_COPY.en;
  const [policies, setPolicies] = useState<PolicyRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [category, setCategory] = useState('MISLEADING_ROLE');
  const [summary, setSummary] = useState('');
  const [receiptIssued, setReceiptIssued] = useState<string | null>(null);
  const [lookupCode, setLookupCode] = useState('');
  const [lookupResult, setLookupResult] = useState<{ found?: boolean; status?: string; category?: string; resolutionNote?: string } | null>(null);
  const [notice, setNotice] = useState<{ tone: 'info' | 'success' | 'warning' | 'danger'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    const res = await apiGet<'governance/transparency', { policies: PolicyRow[] }>('governance/transparency');
    setLoading(false);
    if (res.ok) setPolicies(res.data.policies ?? []);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function handleFileReport(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setNotice(null);
    setReceiptIssued(null);
    const res = await apiPost<'governance/whistleblower/report', { receiptCode: string; reportId: string }>('governance/whistleblower/report', {
      category,
      summary,
    });
    setBusy(false);
    if (!res.ok) return setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) });
    setReceiptIssued(res.data.receiptCode);
    setSummary('');
    setNotice({ tone: 'success', text: 'Confidential report filed. Save your 16-digit receipt code — it is shown only once and cannot be viewed by accused parties.' });
  }

  async function handleLookup(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setLookupResult(null);
    setNotice(null);
    const res = await apiPost<'governance/whistleblower/lookup', { found?: boolean; status?: string; category?: string; resolutionNote?: string }>('governance/whistleblower/lookup', {
      receiptCode: lookupCode,
    });
    setBusy(false);
    if (!res.ok) return setNotice({ tone: 'warning', text: formatApiError(res.error, res.status) });
    setLookupResult(res.data);
  }

  return (
    <div style={{ maxWidth: 920, margin: '0 auto' }} className="mf-stack">
      <div className="mf-row-between" style={{ flexWrap: 'wrap', gap: '0.5rem' }}>
        <div>
          <p className="mf-eyebrow">{copy.eyebrow}</p>
          <h1 className="mf-h1">{copy.title}</h1>
          <p className="mf-lead">{copy.subtitle}</p>
        </div>
        <Badge tone="success"><ShieldCheck size={13} /> Policy v1.0</Badge>
      </div>

      {notice && <Alert tone={notice.tone}>{notice.text}</Alert>}

      {loading ? (
        <div className="mf-card">
          <Skeleton count={3} label={t('loading')} />
        </div>
      ) : policies.length === 0 ? (
        <EmptyState title={t('emptyTitle')} body={t('emptyBody')} />
      ) : (
        <div className="mf-grid-2">
          {policies.map((p) => (
            <section key={`${p.policy_key}-${p.version}`} className="mf-card mf-stack-sm">
              <div className="mf-row-between">
                <strong style={{ fontSize: '1rem' }}><FileText size={15} style={{ verticalAlign: '-2px', marginRight: 5 }} />{p.title}</strong>
                <Badge tone="neutral">v{p.version}</Badge>
              </div>
              <p className="mf-muted" style={{ margin: 0 }}>{p.body_md}</p>
              <div>
                <Link href={p.contact_route} className="mf-btn mf-btn-ghost mf-btn-sm">Open route</Link>
              </div>
            </section>
          ))}
        </div>
      )}

      <section className="mf-card mf-stack">
        <h2 className="mf-h2" style={{ margin: 0 }}>Confidential report (independent of project owners)</h2>
        <p className="mf-hint" style={{ margin: 0 }}>Accused owners and delegates are automatically excluded from viewing your identity, case list, or evidence (MF-055 / MF-151).</p>
        <form onSubmit={handleFileReport} className="mf-stack-sm">
          <Field htmlFor="wb-cat" label="Category">
            <select id="wb-cat" className="mf-select" value={category} onChange={(e) => setCategory(e.target.value)}>
              <option value="MISLEADING_ROLE">Misleading role or compensation</option>
              <option value="ABUSE">Abuse or coercion</option>
              <option value="HARASSMENT">Harassment</option>
              <option value="LEAK">Suspected script or Vault leak</option>
              <option value="SAFETY">Safety hazard</option>
              <option value="RETALIATION">Retaliation</option>
              <option value="OTHER">Other concern</option>
            </select>
          </Field>
          <Field htmlFor="wb-sum" label="Summary (synthetic details only in local mode)">
            <textarea id="wb-sum" className="mf-input" rows={3} value={summary} onChange={(e) => setSummary(e.target.value)} placeholder="Describe what happened (minimum 10 characters)" required />
          </Field>
          <div>
            <button type="submit" className="mf-btn mf-btn-primary mf-btn-sm" disabled={busy}>{copy.submitReport}</button>
          </div>
        </form>
        {receiptIssued && (
          <Alert tone="success">
            One-time 16-digit receipt code: <code style={{ fontWeight: 700, fontSize: '1rem' }}>{receiptIssued}</code>
          </Alert>
        )}
      </section>

      <section className="mf-card mf-stack-sm">
        <h2 className="mf-h2" style={{ margin: 0 }}><Search size={16} style={{ verticalAlign: '-2px', marginRight: 6 }} />Track report by receipt code</h2>
        <form onSubmit={handleLookup} className="mf-row" style={{ flexWrap: 'wrap' }}>
          <input aria-label="16-digit receipt code" className="mf-input" style={{ flex: 1, minWidth: 220 }} placeholder="XXXX-XXXX-XXXX-XXXX" value={lookupCode} onChange={(e) => setLookupCode(e.target.value)} />
          <button type="submit" className="mf-btn mf-btn-secondary mf-btn-sm" disabled={busy}>{copy.checkStatus}</button>
        </form>
        {lookupResult?.found && (
          <div className="mf-card-subtle">
            <div className="mf-row">
              <Badge tone="info">{lookupResult.status}</Badge>
              <span className="mf-hint">{lookupResult.category}</span>
            </div>
            {lookupResult.resolutionNote && <p className="mf-hint" style={{ margin: '0.35rem 0 0' }}>{lookupResult.resolutionNote}</p>}
          </div>
        )}
      </section>
    </div>
  );
}
