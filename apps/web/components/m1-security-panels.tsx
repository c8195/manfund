'use client';

import { useQuery, useQueryClient } from '@tanstack/react-query';
import { KeyRound, ShieldCheck, Smartphone, Trash2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Alert, Badge, Field, Skeleton } from './ui';
import { apiGet, apiPost, formatApiError } from '../lib/api';
import { useAuth } from '../lib/auth-context';
import { useI18n, type Locale } from '../lib/i18n';
import { clearAccountQueryCache } from './query-provider';

interface PasskeyRow {
  id: string;
  credential_id: string;
  algorithm: string;
  sign_count: number;
  label: string;
  created_at: string;
  revoked_at: string | null;
}

interface LinkedEntry {
  accountId: string;
  handle: string | null;
  stageName: string | null;
}

interface PkceRow {
  id: string;
  client_kind: string;
  challenge_method: string;
  redirect_uri: string;
  expires_at: string;
  consumed_at: string | null;
}

interface AgeAssuranceState {
  regionCode: string;
  status?: string;
  assuranceStatus?: string;
  access?: string;
  sourceSignal?: string;
  biometricCollected?: boolean;
  regionConfig?: { min_age?: number; aa_required?: boolean } | null;
}

const COPY: Record<
  Locale,
  {
    passkeysTitle: string;
    authLabel: string;
    prepChallenge: string;
    noPasskeys: string;
    ageTitle: string;
    ageHint: string;
    submitCheck: string;
    switcherTitle: string;
    switcherHint: string;
    linkCurrent: string;
    pkceTitle: string;
    issueCode: string;
  }
> = {
  en: {
    passkeysTitle: 'Passkeys (WebAuthn)',
    authLabel: 'Authenticator label',
    prepChallenge: 'Prepare challenge',
    noPasskeys: 'No passkeys enrolled yet. Use a platform authenticator or security key when ready.',
    ageTitle: 'Age assurance (ADR-014/019)',
    ageHint: 'Region policy enforces 18+ minimum age with zero biometric collection. Self-attestation cannot self-promote to verified adult.',
    submitCheck: 'Submit check',
    switcherTitle: 'Multi-account switcher',
    switcherHint: 'Switching accounts rotates the HttpOnly cookie, clears TanStack Query cache, and notifies sibling tabs via BroadcastChannel.',
    linkCurrent: 'Link current account to this browser',
    pkceTitle: 'Native app PKCE (S256)',
    issueCode: 'Issue code',
  },
  hi: {
    passkeysTitle: 'पासकी (WebAuthn)',
    authLabel: 'ऑथेंटिकेटर लेबल',
    prepChallenge: 'चैलेंज तैयार करें',
    noPasskeys: 'अभी कोई पासकी नामांकित नहीं है।',
    ageTitle: 'आयु सत्यापन (ADR-014/019)',
    ageHint: 'क्षेत्रीय नीति शून्य बायोमेट्रिक संग्रह के साथ 18+ न्यूनतम आयु लागू करती है।',
    submitCheck: 'जाँच सबमिट करें',
    switcherTitle: 'मल्टी-अकाउंट स्विचर',
    switcherHint: 'खाता बदलने से HttpOnly कुकी रोटेट होती है और QueryClient कैश साफ़ होता है।',
    linkCurrent: 'वर्तमान खाता इस ब्राउज़र से लिंक करें',
    pkceTitle: 'नेटिव ऐप PKCE (S256)',
    issueCode: 'कोड जारी करें',
  },
  te: {
    passkeysTitle: 'పాస్‌కీలు (WebAuthn)',
    authLabel: 'ఆథెంటికేటర్ లేబుల్',
    prepChallenge: 'ఛాలెంజ్ సిద్ధం చేయండి',
    noPasskeys: 'ఇంకా పాస్‌కీలు నమోదు కాలేదు.',
    ageTitle: 'వయస్సు నిర్ధారణ (ADR-014/019)',
    ageHint: 'ప్రాంతీయ విధానం బయోమెట్రిక్ సేకరణ లేకుండా 18+ కనీస వయస్సును అమలు చేస్తుంది.',
    submitCheck: 'తనిఖీ సమర్పించండి',
    switcherTitle: 'బహుళ-ఖాతా స్విచర్',
    switcherHint: 'ఖాతాలను మార్చడం ద్వారా HttpOnly కుకీ రొటేట్ అవుతుంది మరియు QueryClient క్యాష్ క్లియర్ అవుతుంది.',
    linkCurrent: 'ప్రస్తుత ఖాతాను ఈ బ్రౌజర్‌కు లింక్ చేయండి',
    pkceTitle: 'నేటివ్ యాప్ PKCE (S256)',
    issueCode: 'కోడ్ జారీ చేయండి',
  },
  ta: {
    passkeysTitle: 'பாஸ்கீகள் (WebAuthn)',
    authLabel: 'அங்கீகார செயலிப் பெயர்',
    prepChallenge: 'சவாலைத் தயார் செய்',
    noPasskeys: 'இதுவரை பாஸ்கீகள் எதுவும் பதிவு செய்யப்படவில்லை.',
    ageTitle: 'வயது உறுதிப்படுத்தல் (ADR-014/019)',
    ageHint: 'பயோமெட்ரிக் சேகரிப்பு இன்றி 18+ குறைந்தபட்ச வயது விதி செயல்படுத்தப்படுகிறது.',
    submitCheck: 'சோதனையைச் சமர்ப்பி',
    switcherTitle: 'பல-கணக்கு மாற்றி',
    switcherHint: 'கணக்குகளை மாற்றும்போது HttpOnly குக்கீ சுழற்றப்பட்டு QueryClient தற்காலிக சேமிப்பு அழிக்கப்படும்.',
    linkCurrent: 'தற்போதைய கணக்கை இந்த உலாவியில் இணைக்கவும்',
    pkceTitle: 'நேட்டிவ் ஆப் PKCE (S256)',
    issueCode: 'குறியீட்டை வழங்கு',
  },
};

async function generatePkcePair() {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  const verifier = btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
  const challenge = btoa(String.fromCharCode(...new Uint8Array(digest))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  return { verifier, challenge };
}

export function M1SecurityPanels() {
  const { account, refresh } = useAuth();
  const { locale, t } = useI18n();
  const c = COPY[locale];
  const queryClient = useQueryClient();
  const accountId = account?.accountId ?? 'signed-out';

  const [pkLabel, setPkLabel] = useState('Studio Passkey');
  const [clientKind, setClientKind] = useState<'android' | 'desktop' | 'web'>('android');
  const [redirectUri, setRedirectUri] = useState('manfund://oauth/callback');
  const [issuedCode, setIssuedCode] = useState<{ code: string; verifier: string } | null>(null);
  const [ageInfoOverride, setAgeInfoOverride] = useState<AgeAssuranceState | null>(null);
  const [ageRegion, setAgeRegion] = useState('IN');
  const [ageYears, setAgeYears] = useState('21');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ tone: 'info' | 'success' | 'warning' | 'danger'; text: string } | null>(null);

  const panelsQuery = useQuery<{
    passkeys: PasskeyRow[];
    deviceGroupId: string | null;
    linked: LinkedEntry[];
    exchanges: PkceRow[];
    ageInfo: AgeAssuranceState | null;
  }>({
    queryKey: ['m1-security-panels', accountId],
    enabled: Boolean(account?.accountId),
    queryFn: async () => {
      const [pRes, sRes, oRes, aRes] = await Promise.all([
        apiGet<'superset/passkeys', { credentials: PasskeyRow[] }>('superset/passkeys'),
        apiGet<'superset/sessions/accounts', { deviceGroupId: string | null; accounts: LinkedEntry[] }>('superset/sessions/accounts'),
        apiGet<'superset/oauth/pkce/clients', { exchanges: PkceRow[] }>('superset/oauth/pkce/clients'),
        apiGet<'superset/age-assurance', AgeAssuranceState>('superset/age-assurance'),
      ]);
      return {
        passkeys: pRes.ok ? (pRes.data.credentials ?? []) : [],
        deviceGroupId: sRes.ok ? sRes.data.deviceGroupId : null,
        linked: sRes.ok ? (sRes.data.accounts ?? []) : [],
        exchanges: oRes.ok ? (oRes.data.exchanges ?? []) : [],
        ageInfo: aRes.ok ? aRes.data : null,
      };
    },
  });

  useEffect(() => {
    const reg = panelsQuery.data?.ageInfo?.regionCode;
    if (reg) setAgeRegion(reg);
  }, [panelsQuery.data?.ageInfo?.regionCode]);

  const passkeys = panelsQuery.data?.passkeys ?? [];
  const deviceGroupId = panelsQuery.data?.deviceGroupId ?? null;
  const linked = panelsQuery.data?.linked ?? [];
  const exchanges = panelsQuery.data?.exchanges ?? [];
  const ageInfo = ageInfoOverride ?? panelsQuery.data?.ageInfo ?? null;

  async function issueRegisterChallenge() {
    setBusy(true);
    setNotice(null);
    const rpId = typeof window !== 'undefined' ? window.location.hostname : 'localhost';
    const origin = typeof window !== 'undefined' ? window.location.origin : 'http://127.0.0.1:3000';
    const res = await apiPost<'superset/passkeys/challenge', { challenge: string }>(
      'superset/passkeys/challenge',
      { purpose: 'register', rpId, origin },
    );
    setBusy(false);
    if (!res.ok) {
      setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) });
      return;
    }
    setNotice({
      tone: 'success',
      text: `Passkey registration challenge issued for "${pkLabel}" (${res.data.challenge.slice(0, 12)}…). Ready for WebAuthn authenticator attestation.`,
    });
  }

  async function revokePasskey(credentialId: string) {
    setBusy(true);
    const res = await apiPost('superset/passkeys/revoke', { credentialId });
    setBusy(false);
    if (!res.ok) {
      setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) });
      return;
    }
    setNotice({ tone: 'success', text: 'Passkey revoked.' });
    await queryClient.invalidateQueries({ queryKey: ['m1-security-panels', accountId] });
  }

  async function linkCurrentAccount() {
    setBusy(true);
    const res = await apiPost('superset/sessions/link', deviceGroupId ? { deviceGroupId } : {});
    setBusy(false);
    if (!res.ok) return setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) });
    setNotice({ tone: 'success', text: 'Current account linked to this device group.' });
    await queryClient.invalidateQueries({ queryKey: ['m1-security-panels', accountId] });
  }

  async function switchAccount(targetAccountId: string) {
    if (!deviceGroupId) return;
    setBusy(true);
    const res = await apiPost('superset/sessions/switch', { deviceGroupId, targetAccountId });
    setBusy(false);
    if (!res.ok) return setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) });
    clearAccountQueryCache();
    await refresh();
    await queryClient.invalidateQueries({ queryKey: ['m1-security-panels'] });
    setNotice({ tone: 'success', text: 'Switched active account with fresh QueryClient cache isolation.' });
  }

  async function issuePkceCode() {
    setBusy(true);
    setNotice(null);
    const { verifier, challenge } = await generatePkcePair();
    const res = await apiPost<'superset/oauth/pkce/authorize', { code: string }>(
      'superset/oauth/pkce/authorize',
      { clientKind, challengeMethod: 'S256', codeChallenge: challenge, redirectUri: redirectUri.trim() },
    );
    setBusy(false);
    if (!res.ok) return setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) });
    setIssuedCode({ code: res.data.code, verifier });
    setNotice({ tone: 'success', text: 'Single-use PKCE S256 authorization code created (10 min expiry).' });
    await queryClient.invalidateQueries({ queryKey: ['m1-security-panels', accountId] });
  }

  async function submitAgeCheck() {
    setBusy(true);
    setNotice(null);
    const res = await apiPost<'superset/age-assurance', AgeAssuranceState>(
      'superset/age-assurance',
      { regionCode: ageRegion, ageYears: Number(ageYears) },
    );
    setBusy(false);
    if (!res.ok) return setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) });
    setAgeInfoOverride(res.data);
    setNotice({ tone: 'info', text: 'Server-authoritative age assurance updated (biometrics never collected).' });
  }

  if (panelsQuery.isLoading) {
    return (
      <div className="mf-card">
        <Skeleton count={3} label={t('loading')} />
      </div>
    );
  }

  return (
    <div className="mf-stack">
      {notice && <Alert tone={notice.tone}>{notice.text}</Alert>}

      <div className="mf-grid-2">
        <section className="mf-card mf-stack-sm">
          <div className="mf-row-between">
            <div className="mf-row"><KeyRound size={18} color="#0f6b53" /><h2 className="mf-h2" style={{ margin: 0 }}>{c.passkeysTitle}</h2></div>
            <Badge tone="info">{passkeys.filter((p) => !p.revoked_at).length} {t('activeAccountBadge').toLowerCase()}</Badge>
          </div>
          <Field htmlFor="m1-pk-label" label={c.authLabel}>
            <div className="mf-row">
              <input id="m1-pk-label" className="mf-input" style={{ flex: 1 }} value={pkLabel} onChange={(e) => setPkLabel(e.target.value)} />
              <button type="button" className="mf-btn mf-btn-primary mf-btn-sm" disabled={busy || pkLabel.trim().length < 2} onClick={() => void issueRegisterChallenge()}>
                {c.prepChallenge}
              </button>
            </div>
          </Field>
          {passkeys.length === 0 ? (
            <p className="mf-hint" style={{ margin: 0 }}>{c.noPasskeys}</p>
          ) : (
            <div className="mf-stack-sm">
              {passkeys.map((pk) => (
                <div key={pk.id} className="mf-card-subtle mf-row-between">
                  <div>
                    <strong>{pk.label}</strong> <Badge tone={pk.revoked_at ? 'neutral' : 'success'}>{pk.revoked_at ? 'Revoked' : pk.algorithm}</Badge>
                    <div className="mf-hint">Sign count: {pk.sign_count}</div>
                  </div>
                  {!pk.revoked_at && (
                    <button type="button" className="mf-btn mf-btn-danger mf-btn-sm" disabled={busy} onClick={() => void revokePasskey(pk.id)}>
                      <Trash2 size={13} /> Revoke
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}
        </section>

        <section className="mf-card mf-stack-sm">
          <div className="mf-row-between">
            <div className="mf-row"><ShieldCheck size={18} color="#0f6b53" /><h2 className="mf-h2" style={{ margin: 0 }}>{c.ageTitle}</h2></div>
            <Badge tone={(ageInfo?.status ?? ageInfo?.assuranceStatus) === 'ASSURED_ADULT' ? 'success' : (ageInfo?.status ?? ageInfo?.assuranceStatus) === 'BLOCKED_UNDERAGE' ? 'danger' : 'warning'}>
              {ageInfo?.status || ageInfo?.assuranceStatus || ageInfo?.access || 'PENDING'}
            </Badge>
          </div>
          <p className="mf-hint" style={{ margin: 0 }}>{c.ageHint}</p>
          <div className="mf-row">
            <select aria-label="Region code" className="mf-input" style={{ maxWidth: 110 }} value={ageRegion} onChange={(e) => setAgeRegion(e.target.value)}>
              <option value="IN">IN</option>
              <option value="US">US</option>
              <option value="GB">GB</option>
              <option value="EU">EU</option>
            </select>
            <input aria-label="Age in years" type="number" min={13} max={120} className="mf-input" style={{ maxWidth: 100 }} value={ageYears} onChange={(e) => setAgeYears(e.target.value)} />
            <button type="button" className="mf-btn mf-btn-secondary mf-btn-sm" disabled={busy} onClick={() => void submitAgeCheck()}>
              {c.submitCheck}
            </button>
          </div>
        </section>
      </div>

      <div className="mf-grid-2">
        <section className="mf-card mf-stack-sm">
          <div className="mf-row-between">
            <h2 className="mf-h2" style={{ margin: 0 }}>{c.switcherTitle}</h2>
            <Badge tone="neutral">{linked.length} linked</Badge>
          </div>
          <p className="mf-hint" style={{ margin: 0 }}>{c.switcherHint}</p>
          <div className="mf-stack-sm">
            {linked.map((entry) => (
              <div key={entry.accountId} className="mf-card-subtle mf-row-between">
                <span><strong>{entry.handle ? `@${entry.handle}` : (entry.stageName || 'Account')}</strong></span>
                {entry.accountId === account?.accountId ? (
                  <Badge tone="success">{t('activeAccountBadge')}</Badge>
                ) : (
                  <button type="button" className="mf-btn mf-btn-primary mf-btn-sm" disabled={busy} onClick={() => void switchAccount(entry.accountId)}>
                    {t('switchAccount')}
                  </button>
                )}
              </div>
            ))}
          </div>
          <button type="button" className="mf-btn mf-btn-secondary mf-btn-sm" disabled={busy} onClick={() => void linkCurrentAccount()}>
            {c.linkCurrent}
          </button>
        </section>

        <section className="mf-card mf-stack-sm">
          <div className="mf-row-between">
            <div className="mf-row"><Smartphone size={18} color="#0f6b53" /><h2 className="mf-h2" style={{ margin: 0 }}>{c.pkceTitle}</h2></div>
            <Badge tone="neutral">{exchanges.length}</Badge>
          </div>
          <div className="mf-row">
            <select
              aria-label="Client kind"
              className="mf-input"
              style={{ maxWidth: 120 }}
              value={clientKind}
              onChange={(e) => {
                const k = e.target.value as 'android' | 'desktop' | 'web';
                setClientKind(k);
                setRedirectUri(k === 'android' ? 'manfund://oauth/callback' : 'http://127.0.0.1:4173/callback');
              }}
            >
              <option value="android">Android</option>
              <option value="desktop">Desktop</option>
              <option value="web">Web</option>
            </select>
            <input aria-label="Redirect URI" className="mf-input" style={{ flex: 1 }} value={redirectUri} onChange={(e) => setRedirectUri(e.target.value)} />
            <button type="button" className="mf-btn mf-btn-secondary mf-btn-sm" disabled={busy} onClick={() => void issuePkceCode()}>{c.issueCode}</button>
          </div>
          {issuedCode && (
            <div className="mf-card-subtle">
              <div className="mf-hint">Single-use auth code ready (expires in 10m; keep verifier secret):</div>
              <div className="mf-mono" style={{ fontSize: '0.75rem', wordBreak: 'break-all' }}>code={issuedCode.code.slice(0, 18)}…</div>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
