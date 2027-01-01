'use client';

import { useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, Globe2, Pin, Plus, Trash2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Alert, Badge, Field, Skeleton } from './ui';
import { apiGet, apiPost, formatApiError } from '../lib/api';
import { useAuth } from '../lib/auth-context';
import { useI18n, type Locale } from '../lib/i18n';

interface PropGroup { id: string; slug: string; label: string; target_type: string; created_by: string | null }
interface PropField { id: string; group_id: string; field_key: string; label: string; value_type: string; options: string[]; visibility: string }
interface PropValue { id: string; field_id: string; target_id: string; value_json: unknown }
interface VerifiedLinkRow { id: string; url: string; status: string; failure_reason: string | null; verified_at: string | null }
interface PinRow { id: string; item_type: string; item_id: string; position: number; title: string | null }
interface PortfolioOption { id: string; title: string }

const COPY: Record<
  Locale,
  {
    verifiedLinksTitle: string;
    externalUrlLabel: string;
    verifyBtn: string;
    revokeBtn: string;
    pinnedItemsTitle: string;
    pinBtn: string;
    unpinBtn: string;
    noPortfolioHint: string;
    customPropsTitle: string;
    addGroupBtn: string;
    addFieldBtn: string;
  }
> = {
  en: {
    verifiedLinksTitle: 'Verified links (rel="me")',
    externalUrlLabel: 'External HTTPS profile URL',
    verifyBtn: 'Verify',
    revokeBtn: 'Revoke',
    pinnedItemsTitle: 'Pinned items',
    pinBtn: 'Pin',
    unpinBtn: 'Unpin',
    noPortfolioHint: 'Add a portfolio item first to pin it to your public card.',
    customPropsTitle: 'Custom profile properties',
    addGroupBtn: 'Add group',
    addFieldBtn: 'Add field',
  },
  hi: {
    verifiedLinksTitle: 'सत्यापित लिंक (rel="me")',
    externalUrlLabel: 'बाहरी HTTPS प्रोफ़ाइल URL',
    verifyBtn: 'सत्यापित करें',
    revokeBtn: 'रद्द करें',
    pinnedItemsTitle: 'पिन किए गए आइटम',
    pinBtn: 'पिन करें',
    unpinBtn: 'अनपिन करें',
    noPortfolioHint: 'सार्वजनिक कार्ड पर पिन करने के लिए पहले पोर्टफोलियो आइटम जोड़ें।',
    customPropsTitle: 'कस्टम प्रोफ़ाइल गुण',
    addGroupBtn: 'समूह जोड़ें',
    addFieldBtn: 'फ़ील्ड जोड़ें',
  },
  te: {
    verifiedLinksTitle: 'ధృవీకరించబడిన లింకులు (rel="me")',
    externalUrlLabel: 'బాహ్య HTTPS ప్రొఫైల్ URL',
    verifyBtn: 'ధృవీకరించు',
    revokeBtn: 'రద్దు చేయండి',
    pinnedItemsTitle: 'పిన్ చేసిన అంశాలు',
    pinBtn: 'పిన్',
    unpinBtn: 'అన్‌పిన్',
    noPortfolioHint: 'మీ పబ్లిక్ కార్డ్‌కు పిన్ చేయడానికి ముందుగా పోర్ట్‌ఫోలియో అంశాన్ని జోడించండి.',
    customPropsTitle: 'కస్టమ్ ప్రొఫైల్ లక్షణాలు',
    addGroupBtn: 'సమూహాన్ని జోడించు',
    addFieldBtn: 'ఫీల్డ్‌ను జోడించు',
  },
  ta: {
    verifiedLinksTitle: 'சரிபார்க்கப்பட்ட இணைப்புகள் (rel="me")',
    externalUrlLabel: 'வெளிப்புற HTTPS சுயவிவர URL',
    verifyBtn: 'சரிபார்',
    revokeBtn: 'ரத்து செய்',
    pinnedItemsTitle: 'பின் செய்யப்பட்டவை',
    pinBtn: 'பின் செய்',
    unpinBtn: 'பின் நீக்கு',
    noPortfolioHint: 'உங்கள் பொது அட்டையில் பின் செய்ய முதலில் பணித்தொகுப்பு உருப்படியைச் சேர்க்கவும்.',
    customPropsTitle: 'தனிப்பயன் சுயவிவரப் பண்புகள்',
    addGroupBtn: 'குழு சேர்',
    addFieldBtn: 'புலம் சேர்',
  },
};

export function M1ProfilePanels() {
  const { account } = useAuth();
  const { locale, t } = useI18n();
  const c = COPY[locale];
  const queryClient = useQueryClient();
  const accountId = account?.accountId ?? 'signed-out';

  const [newGroupLabel, setNewGroupLabel] = useState('');
  const [newGroupSlug, setNewGroupSlug] = useState('');
  const [selectedGroupId, setSelectedGroupId] = useState('');
  const [newFieldKey, setNewFieldKey] = useState('');
  const [newFieldLabel, setNewFieldLabel] = useState('');
  const [newFieldVis, setNewFieldVis] = useState<'public' | 'members' | 'private'>('public');
  const [draftValues, setDraftValues] = useState<Record<string, string>>({});

  const [linkUrl, setLinkUrl] = useState('');
  const [pinItemId, setPinItemId] = useState('');
  const [pinPosition, setPinPosition] = useState('0');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ tone: 'info' | 'success' | 'warning' | 'danger'; text: string } | null>(null);

  const panelsQuery = useQuery<{
    groups: PropGroup[];
    fields: PropField[];
    values: PropValue[];
    links: VerifiedLinkRow[];
    pins: PinRow[];
    portfolioOpts: PortfolioOption[];
  }>({
    queryKey: ['m1-profile-panels', accountId],
    enabled: Boolean(account?.accountId),
    queryFn: async () => {
      const [propRes, linkRes, pinRes, meRes] = await Promise.all([
        apiGet<'superset/properties', { groups: PropGroup[]; fields: PropField[]; values: PropValue[] }>('superset/properties'),
        apiGet<'superset/links', { links: VerifiedLinkRow[] }>('superset/links'),
        apiGet<'superset/pins', { pins: PinRow[] }>('superset/pins'),
        apiGet<'profile/me', { portfolio?: PortfolioOption[] }>('profile/me'),
      ]);
      return {
        groups: propRes.ok ? (propRes.data.groups ?? []) : [],
        fields: propRes.ok ? (propRes.data.fields ?? []) : [],
        values: propRes.ok ? (propRes.data.values ?? []) : [],
        links: linkRes.ok ? (linkRes.data.links ?? []) : [],
        pins: pinRes.ok ? (pinRes.data.pins ?? []) : [],
        portfolioOpts: meRes.ok ? (meRes.data.portfolio ?? []) : [],
      };
    },
  });

  useEffect(() => {
    if (!panelsQuery.data) return;
    const { groups: g, values: vals, portfolioOpts: opts } = panelsQuery.data;
    const map: Record<string, string> = {};
    for (const v of vals) {
      map[v.field_id] = typeof v.value_json === 'string' ? v.value_json : JSON.stringify(v.value_json);
    }
    setDraftValues(map);
    if (!selectedGroupId && g[0]) setSelectedGroupId(g[0].id);
    if (!pinItemId && opts[0]) setPinItemId(opts[0].id);
  }, [panelsQuery.data, selectedGroupId, pinItemId]);

  const groups = panelsQuery.data?.groups ?? [];
  const fields = panelsQuery.data?.fields ?? [];
  const values = panelsQuery.data?.values ?? [];
  const links = panelsQuery.data?.links ?? [];
  const pins = panelsQuery.data?.pins ?? [];
  const portfolioOpts = panelsQuery.data?.portfolioOpts ?? [];

  async function createGroup() {
    setBusy(true);
    setNotice(null);
    const res = await apiPost('superset/properties/groups', {
      slug: newGroupSlug.trim().toLowerCase(),
      label: newGroupLabel.trim(),
      targetType: 'profile',
    });
    setBusy(false);
    if (!res.ok) return setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) });
    setNewGroupLabel('');
    setNewGroupSlug('');
    setNotice({ tone: 'success', text: 'Custom property group created.' });
    await queryClient.invalidateQueries({ queryKey: ['m1-profile-panels', accountId] });
  }

  async function createField() {
    if (!selectedGroupId) return;
    setBusy(true);
    const res = await apiPost('superset/properties/fields', {
      groupId: selectedGroupId,
      fieldKey: newFieldKey.trim().toLowerCase(),
      label: newFieldLabel.trim(),
      valueType: 'text',
      visibility: newFieldVis,
    });
    setBusy(false);
    if (!res.ok) return setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) });
    setNewFieldKey('');
    setNewFieldLabel('');
    setNotice({ tone: 'success', text: 'Custom property field added.' });
    await queryClient.invalidateQueries({ queryKey: ['m1-profile-panels', accountId] });
  }

  async function saveValue(fieldId: string) {
    setBusy(true);
    const res = await apiPost('superset/properties/values', {
      fieldId,
      valueJson: draftValues[fieldId] ?? '',
    });
    setBusy(false);
    if (!res.ok) return setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) });
    setNotice({ tone: 'success', text: 'Property value saved.' });
    await queryClient.invalidateQueries({ queryKey: ['m1-profile-panels', accountId] });
  }

  async function queueRelMe() {
    setBusy(true);
    setNotice(null);
    const res = await apiPost('superset/links/verify', { url: linkUrl.trim() });
    setBusy(false);
    if (!res.ok) return setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) });
    setLinkUrl('');
    setNotice({ tone: 'success', text: 'Queued HTTPS link for SSRF-safe rel="me" verification by the background worker.' });
    await queryClient.invalidateQueries({ queryKey: ['m1-profile-panels', accountId] });
  }

  async function revokeLink(linkId: string) {
    setBusy(true);
    const res = await apiPost('superset/links/revoke', { linkId });
    setBusy(false);
    if (!res.ok) return setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) });
    await queryClient.invalidateQueries({ queryKey: ['m1-profile-panels', accountId] });
  }

  async function pinSelectedItem() {
    if (!pinItemId) return;
    setBusy(true);
    const res = await apiPost('superset/pins', {
      itemType: 'portfolio',
      itemId: pinItemId,
      position: Number(pinPosition) || 0,
    });
    setBusy(false);
    if (!res.ok) return setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) });
    setNotice({ tone: 'success', text: 'Pinned item to your public profile card.' });
    await queryClient.invalidateQueries({ queryKey: ['m1-profile-panels', accountId] });
  }

  async function unpinItem(pinId: string) {
    setBusy(true);
    const res = await apiPost('superset/pins/delete', { pinId });
    setBusy(false);
    if (!res.ok) return setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) });
    await queryClient.invalidateQueries({ queryKey: ['m1-profile-panels', accountId] });
  }

  if (panelsQuery.isLoading) {
    return (
      <div className="mf-card" style={{ marginTop: '1.25rem' }}>
        <Skeleton count={3} label={t('loading')} />
      </div>
    );
  }

  return (
    <div className="mf-stack" style={{ marginTop: '1.25rem' }}>
      {notice && <Alert tone={notice.tone}>{notice.text}</Alert>}

      <div className="mf-grid-2">
        <section className="mf-card mf-stack-sm">
          <div className="mf-row-between">
            <div className="mf-row"><Globe2 size={18} color="#0f6b53" /><h2 className="mf-h2" style={{ margin: 0 }}>{c.verifiedLinksTitle}</h2></div>
            <Badge tone="info">{links.length}</Badge>
          </div>
          <Field htmlFor="m1-relme-url" label={c.externalUrlLabel}>
            <div className="mf-row">
              <input id="m1-relme-url" type="url" className="mf-input" style={{ flex: 1 }} placeholder="https://example.com/your-page" value={linkUrl} onChange={(e) => setLinkUrl(e.target.value)} />
              <button type="button" className="mf-btn mf-btn-primary mf-btn-sm" disabled={busy || !linkUrl.trim()} onClick={() => void queueRelMe()}>
                {c.verifyBtn}
              </button>
            </div>
          </Field>
          {links.map((lk) => (
            <div key={lk.id} className="mf-card-subtle mf-row-between">
              <div style={{ minWidth: 0 }}>
                <div className="mf-mono" style={{ fontSize: '0.78rem', overflowWrap: 'anywhere' }}>{lk.url}</div>
                <Badge tone={lk.status === 'VERIFIED' ? 'success' : lk.status === 'FAILED' ? 'danger' : 'warning'}>
                  {lk.status === 'VERIFIED' && <CheckCircle2 size={11} />} {lk.status}
                </Badge>
                {lk.failure_reason && <span className="mf-hint" style={{ marginLeft: 6 }}>{lk.failure_reason}</span>}
              </div>
              {lk.status !== 'REVOKED' && (
                <button type="button" className="mf-btn mf-btn-danger mf-btn-sm" disabled={busy} onClick={() => void revokeLink(lk.id)}>
                  {c.revokeBtn}
                </button>
              )}
            </div>
          ))}
        </section>

        <section className="mf-card mf-stack-sm">
          <div className="mf-row-between">
            <div className="mf-row"><Pin size={18} color="#0f6b53" /><h2 className="mf-h2" style={{ margin: 0 }}>{c.pinnedItemsTitle}</h2></div>
            <Badge tone="neutral">{pins.length}</Badge>
          </div>
          {portfolioOpts.length > 0 ? (
            <div className="mf-row">
              <select aria-label="Choose portfolio item" className="mf-input" style={{ flex: 1 }} value={pinItemId} onChange={(e) => setPinItemId(e.target.value)}>
                {portfolioOpts.map((opt) => (
                  <option key={opt.id} value={opt.id}>{opt.title}</option>
                ))}
              </select>
              <input aria-label="Pin position" type="number" min={0} max={10} className="mf-input" style={{ width: 68 }} value={pinPosition} onChange={(e) => setPinPosition(e.target.value)} />
              <button type="button" className="mf-btn mf-btn-primary mf-btn-sm" disabled={busy} onClick={() => void pinSelectedItem()}>
                {c.pinBtn}
              </button>
            </div>
          ) : (
            <p className="mf-hint" style={{ margin: 0 }}>{c.noPortfolioHint}</p>
          )}
          {pins.map((p) => (
            <div key={p.id} className="mf-card-subtle mf-row-between">
              <span><strong>#{p.position}</strong> {p.title || p.item_type} <Badge tone="neutral">{p.item_type}</Badge></span>
              <button type="button" className="mf-btn mf-btn-ghost mf-btn-sm" disabled={busy} onClick={() => void unpinItem(p.id)}>
                <Trash2 size={13} /> {c.unpinBtn}
              </button>
            </div>
          ))}
        </section>
      </div>

      <section className="mf-card mf-stack-sm">
        <div className="mf-row-between">
          <h2 className="mf-h2" style={{ margin: 0 }}>{c.customPropsTitle}</h2>
          <Badge tone="neutral">{fields.length} fields · {values.length} saved</Badge>
        </div>
        <div className="mf-row" style={{ flexWrap: 'wrap' }}>
          <input aria-label="Property group slug" className="mf-input" style={{ maxWidth: 160 }} placeholder="slug (e.g. gear)" value={newGroupSlug} onChange={(e) => setNewGroupSlug(e.target.value)} />
          <input aria-label="Property group label" className="mf-input" style={{ maxWidth: 220 }} placeholder="Label (e.g. Camera Gear)" value={newGroupLabel} onChange={(e) => setNewGroupLabel(e.target.value)} />
          <button type="button" className="mf-btn mf-btn-secondary mf-btn-sm" disabled={busy || !newGroupSlug.trim() || !newGroupLabel.trim()} onClick={() => void createGroup()}>
            <Plus size={14} /> {c.addGroupBtn}
          </button>
        </div>
        {groups.length > 0 && (
          <div className="mf-row" style={{ flexWrap: 'wrap' }}>
            <select aria-label="Select group" className="mf-input" style={{ maxWidth: 180 }} value={selectedGroupId} onChange={(e) => setSelectedGroupId(e.target.value)}>
              {groups.map((g) => <option key={g.id} value={g.id}>{g.label}</option>)}
            </select>
            <input aria-label="Field key" className="mf-input" style={{ maxWidth: 150 }} placeholder="field_key" value={newFieldKey} onChange={(e) => setNewFieldKey(e.target.value)} />
            <input aria-label="Field label" className="mf-input" style={{ maxWidth: 190 }} placeholder="Field label" value={newFieldLabel} onChange={(e) => setNewFieldLabel(e.target.value)} />
            <select aria-label="Visibility" className="mf-input" style={{ maxWidth: 120 }} value={newFieldVis} onChange={(e) => setNewFieldVis(e.target.value as 'public' | 'members' | 'private')}>
              <option value="public">Public</option>
              <option value="members">Members</option>
              <option value="private">Private</option>
            </select>
            <button type="button" className="mf-btn mf-btn-secondary mf-btn-sm" disabled={busy || !newFieldKey.trim() || !newFieldLabel.trim()} onClick={() => void createField()}>
              {c.addFieldBtn}
            </button>
          </div>
        )}
        {fields.map((f) => (
          <div key={f.id} className="mf-card-subtle mf-row" style={{ flexWrap: 'wrap' }}>
            <strong style={{ minWidth: 140 }}>{f.label}</strong>
            <Badge tone="neutral">{f.visibility}</Badge>
            <input
              aria-label={`Value for ${f.label}`}
              className="mf-input"
              style={{ flex: 1, minWidth: 180 }}
              value={draftValues[f.id] ?? ''}
              onChange={(e) => setDraftValues((prev) => ({ ...prev, [f.id]: e.target.value }))}
            />
            <button type="button" className="mf-btn mf-btn-primary mf-btn-sm" disabled={busy} onClick={() => void saveValue(f.id)}>
              {t('save')}
            </button>
          </div>
        ))}
      </section>
    </div>
  );
}
