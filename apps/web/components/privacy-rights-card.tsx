'use client';

import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Download, RefreshCw, ShieldCheck, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { Alert, Badge, Skeleton } from './ui';
import { apiGet, apiPost, formatApiError } from '../lib/api';
import { useAuth } from '../lib/auth-context';
import { useI18n, type Locale } from '../lib/i18n';

interface PrivacyReqRow {
  id: string;
  kind: string;
  status: string;
  export_payload?: Record<string, unknown> | null;
  created_at: string;
  completed_at: string | null;
}

interface RetentionPolicyRow {
  evidence_class: string;
  purpose: string;
  retention_days: number;
  appeal_window_days: number;
  include_in_backup: boolean;
}

interface RetentionCaseRow {
  id: string;
  evidence_class: string;
  subject_ref: string;
  status: string;
  expires_at: string;
  appeal_held: boolean;
}

const COPY: Record<
  Locale,
  {
    title: string;
    hint: string;
    queueExport: string;
    withdrawSharing: string;
    requestErasure: string;
    regenComplete: string;
    viewJson: string;
    evidenceCases: string;
    hold7d: string;
    resolvePurge: string;
    retentionMatrix: string;
  }
> = {
  en: {
    title: 'Privacy Rights & Retention (MF-013 / MF-176)',
    hint: 'Export your own records (never other users\' private messages), withdraw optional sharing, manage 7-day appeal holds, or request deletion.',
    queueExport: 'Queue data export',
    withdrawSharing: 'Withdraw optional sharing',
    requestErasure: 'Request erasure',
    regenComplete: 'Regenerate & Complete',
    viewJson: 'View JSON',
    evidenceCases: 'Evidence retention cases',
    hold7d: 'Hold 7d appeal',
    resolvePurge: 'Resolve & purge',
    retentionMatrix: 'Retention matrix (7-day appeal hold)',
  },
  hi: {
    title: 'गोपनीयता अधिकार व प्रतिधारण (MF-013 / MF-176)',
    hint: 'अपने रिकॉर्ड निर्यात करें, वैकल्पिक साझाकरण वापस लें, 7-दिन की अपील होल्ड प्रबंधित करें या हटाने का अनुरोध करें।',
    queueExport: 'डेटा निर्यात कतार में लगाएँ',
    withdrawSharing: 'वैकल्पिक साझाकरण वापस लें',
    requestErasure: 'हटाने का अनुरोध करें',
    regenComplete: 'पुनः बनाएँ व पूर्ण करें',
    viewJson: 'JSON देखें',
    evidenceCases: 'साक्ष्य प्रतिधारण मामले',
    hold7d: '7 दिन अपील होल्ड',
    resolvePurge: 'समाधान व हटाएँ',
    retentionMatrix: 'प्रतिधारण मैट्रिक्स (7-दिन अपील विंडो)',
  },
  te: {
    title: 'గోప్యతా హక్కులు & నిలుపుదల (MF-013 / MF-176)',
    hint: 'మీ స్వంత రికార్డులను ఎగుమతి చేయండి, ఐచ్ఛిక భాగస్వామ్యాన్ని ఉపసంహరించుకోండి లేదా తొలగింపును అభ్యర్థించండి.',
    queueExport: 'డేటా ఎగుమతిని క్యూ చేయండి',
    withdrawSharing: 'ఐచ్ఛిక భాగస్వామ్యాన్ని ఉపసంహరించు',
    requestErasure: 'తొలగింపు అభ్యర్థన',
    regenComplete: 'మళ్ళీ రూపొందించి పూర్తి చేయి',
    viewJson: 'JSON చూడండి',
    evidenceCases: 'సాక్ష్యం నిలుపుదల కేసులు',
    hold7d: '7 రోజుల అప్పీల్ హోల్డ్',
    resolvePurge: 'పరిష్కరించి తొలగించు',
    retentionMatrix: 'నిలుపుదల మ్యాట్రిక్స్ (7-రోజుల అప్పీల్ హోల్డ్)',
  },
  ta: {
    title: 'தனியுரிமை உரிமைகள் & தக்கவைப்பு (MF-013 / MF-176)',
    hint: 'உங்கள் சொந்தப் பதிவுகளை ஏற்றுமதி செய்யவும், விருப்பப் பகிர்வைத் திரும்பப் பெறவும் அல்லது நீக்குமாறு கோரவும்.',
    queueExport: 'தரவு ஏற்றுமதியை வரிசைப்படுத்து',
    withdrawSharing: 'விருப்பப் பகிர்வைத் திரும்பப் பெறு',
    requestErasure: 'நீக்கக் கோரிக்கை',
    regenComplete: 'மீண்டும் உருவாக்கி முடி',
    viewJson: 'JSON பார்',
    evidenceCases: 'ஆதாரத் தக்கவைப்பு வழக்குகள்',
    hold7d: '7 நாள் மேல்முறையீடு நிறுத்தம்',
    resolvePurge: 'தீர்த்து நீக்கு',
    retentionMatrix: 'தக்கவைப்பு அணி (7-நாள் மேல்முறையீட்டுக் காலம்)',
  },
};

export function PrivacyRightsCard() {
  const { account } = useAuth();
  const { locale, t } = useI18n();
  const c = COPY[locale];
  const queryClient = useQueryClient();
  const accountId = account?.accountId ?? 'signed-out';

  const [exportPreview, setExportPreview] = useState<Record<string, unknown> | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ tone: 'info' | 'success' | 'warning' | 'danger'; text: string } | null>(null);

  const privacyQuery = useQuery<{
    requests: PrivacyReqRow[];
    retentionPolicies: RetentionPolicyRow[];
    retentionCases: RetentionCaseRow[];
  }>({
    queryKey: ['privacy-rights', accountId],
    enabled: Boolean(account?.accountId),
    queryFn: async () => {
      const res = await apiGet<
        'governance/privacy/requests',
        { requests: PrivacyReqRow[]; retentionPolicies: RetentionPolicyRow[]; retentionCases: RetentionCaseRow[] }
      >('governance/privacy/requests');
      if (!res.ok) throw new Error(formatApiError(res.error, res.status));
      return {
        requests: res.data.requests ?? [],
        retentionPolicies: res.data.retentionPolicies ?? [],
        retentionCases: res.data.retentionCases ?? [],
      };
    },
  });

  const requests = privacyQuery.data?.requests ?? [];
  const policies = privacyQuery.data?.retentionPolicies ?? [];
  const cases = privacyQuery.data?.retentionCases ?? [];

  async function submit(kind: 'EXPORT' | 'WITHDRAW_SHARING' | 'DELETE_ACCOUNT') {
    setBusy(true);
    setNotice(null);
    const res = await apiPost('governance/privacy/requests', {
      kind,
      note: `Requested via Security settings (${kind})`,
    });
    setBusy(false);
    if (!res.ok) return setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) });
    setNotice({
      tone: 'success',
      text: kind === 'EXPORT' ? 'Export queued (click Regenerate & Complete to build against current rights).' : `${kind.replaceAll('_', ' ')} recorded.`,
    });
    await queryClient.invalidateQueries({ queryKey: ['privacy-rights', accountId] });
  }

  async function completeExport(requestId: string) {
    setBusy(true);
    setNotice(null);
    const res = await apiPost<'governance/privacy/export/complete', { request: PrivacyReqRow }>(
      'governance/privacy/export/complete',
      { requestId },
    );
    setBusy(false);
    if (!res.ok) return setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) });
    setExportPreview(res.data.request.export_payload ?? null);
    setNotice({ tone: 'success', text: 'Export regenerated against current sharing rights (other users’ private messages excluded).' });
    await queryClient.invalidateQueries({ queryKey: ['privacy-rights', accountId] });
  }

  async function manageRetention(caseId: string, action: 'APPEAL_HOLD' | 'RESOLVE_PURGE') {
    setBusy(true);
    setNotice(null);
    const res = await apiPost('governance/privacy/retention', { caseId, action });
    setBusy(false);
    if (!res.ok) return setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) });
    setNotice({ tone: 'success', text: action === 'APPEAL_HOLD' ? '7-day appeal hold applied to this case only.' : 'Case resolved and marked purged.' });
    await queryClient.invalidateQueries({ queryKey: ['privacy-rights', accountId] });
  }

  return (
    <section className="mf-card mf-stack">
      <div>
        <h2 className="mf-h2" style={{ margin: 0 }}>
          <ShieldCheck size={17} style={{ verticalAlign: '-3px', marginRight: 6 }} />
          {c.title}
        </h2>
        <p className="mf-hint" style={{ margin: 0 }}>{c.hint}</p>
      </div>

      {notice && <Alert tone={notice.tone}>{notice.text}</Alert>}

      <div className="mf-row" style={{ flexWrap: 'wrap' }}>
        <button type="button" className="mf-btn mf-btn-secondary mf-btn-sm" disabled={busy} onClick={() => void submit('EXPORT')}>
          <Download size={14} /> {c.queueExport}
        </button>
        <button type="button" className="mf-btn mf-btn-secondary mf-btn-sm" disabled={busy} onClick={() => void submit('WITHDRAW_SHARING')}>
          {c.withdrawSharing}
        </button>
        <button type="button" className="mf-btn mf-btn-danger mf-btn-sm" disabled={busy} onClick={() => void submit('DELETE_ACCOUNT')}>
          <Trash2 size={14} /> {c.requestErasure}
        </button>
      </div>

      {privacyQuery.isLoading ? (
        <Skeleton count={2} label={t('loading')} />
      ) : requests.length > 0 && (
        <div className="mf-stack-sm">
          {requests.slice(0, 5).map((r) => (
            <div key={r.id} className="mf-card-subtle mf-row-between" style={{ flexWrap: 'wrap', gap: '0.5rem' }}>
              <span><strong>{r.kind.replaceAll('_', ' ')}</strong> · {new Date(r.created_at).toLocaleString()}</span>
              <div className="mf-row">
                {r.kind === 'EXPORT' && r.status === 'QUEUED' && (
                  <button type="button" className="mf-btn mf-btn-primary mf-btn-sm" disabled={busy} onClick={() => void completeExport(r.id)}>
                    <RefreshCw size={13} /> {c.regenComplete}
                  </button>
                )}
                {r.kind === 'EXPORT' && r.status === 'COMPLETED' && r.export_payload && (
                  <button type="button" className="mf-btn mf-btn-ghost mf-btn-sm" onClick={() => setExportPreview(r.export_payload ?? null)}>{c.viewJson}</button>
                )}
                <Badge tone={r.status === 'COMPLETED' ? 'success' : 'info'}>{r.status}</Badge>
              </div>
            </div>
          ))}
        </div>
      )}

      {exportPreview && (
        <pre className="mf-card-subtle" style={{ fontSize: '0.78rem', overflowX: 'auto', maxHeight: 240, margin: 0 }}>
          {JSON.stringify(exportPreview, null, 2)}
        </pre>
      )}

      {cases.length > 0 && (
        <div className="mf-stack-sm">
          <div className="mf-eyebrow" style={{ margin: 0 }}>{c.evidenceCases}</div>
          {cases.map((cs) => (
            <div key={cs.id} className="mf-card-subtle mf-row-between" style={{ flexWrap: 'wrap', gap: '0.5rem' }}>
              <span><strong>{cs.evidence_class}</strong> ({cs.subject_ref}) · expires {new Date(cs.expires_at).toLocaleDateString()}</span>
              <div className="mf-row">
                <Badge tone={cs.status === 'APPEAL_HELD' ? 'warning' : cs.status === 'PURGED' ? 'neutral' : 'info'}>{cs.status}</Badge>
                {cs.status === 'ACTIVE' && (
                  <button type="button" className="mf-btn mf-btn-secondary mf-btn-sm" disabled={busy} onClick={() => void manageRetention(cs.id, 'APPEAL_HOLD')}>{c.hold7d}</button>
                )}
                {cs.status === 'APPEAL_HELD' && (
                  <button type="button" className="mf-btn mf-btn-danger mf-btn-sm" disabled={busy} onClick={() => void manageRetention(cs.id, 'RESOLVE_PURGE')}>{c.resolvePurge}</button>
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      {policies.length > 0 && (
        <div className="mf-stack-sm">
          <div className="mf-eyebrow" style={{ margin: 0 }}>{c.retentionMatrix}</div>
          {policies.map((p) => (
            <div key={p.evidence_class} className="mf-hint">
              <strong>{p.evidence_class}</strong>: {p.retention_days}d · appeal window {p.appeal_window_days}d · backups: {p.include_in_backup ? 'yes' : 'excluded'}
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
