'use client';

import { useQuery, useQueryClient } from '@tanstack/react-query';
import { GlobeLock, KeyRound, Layers, Shield, Users } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Alert, Badge, Skeleton } from './ui';
import { apiGet, apiPost, formatApiError } from '../lib/api';
import { useAuth } from '../lib/auth-context';
import { useI18n, type Locale } from '../lib/i18n';

interface LookupAccount { accountId: string; handle: string; stageName: string }
interface LookupResource { id: string; label: string; type: string }
interface RbacScheme { id: string; slug: string; display_name: string; scope: string; permission_mask: number; decodedPermissions: string[] }
interface UserGroup { id: string; slug: string; display_name: string; allow_mention: boolean }
interface AbacPolicy { id: string; name: string; resource_type: string; effect: string; priority: number; enabled: boolean }
interface CidrRule { id: string; cidr_block: string; action: string; scope: string; note: string }
interface GuestGrant { id: string; account_id: string; scope_type: string; scope_id: string; expires_at: string; revoked_at: string | null }
interface RegionCfg { region_code: string; min_age: number; aa_required: boolean }

const COPY: Record<
  Locale,
  {
    rbacTitle: string;
    groupsTitle: string;
    createBtn: string;
    abacTitle: string;
    addPolicyBtn: string;
    checkDecisionsBtn: string;
    cidrTitle: string;
    addBtn: string;
    guestsTitle: string;
    grantBtn: string;
    guestsEmpty: string;
    regionsTitle: string;
  }
> = {
  en: {
    rbacTitle: 'RBAC schemes (23-bit)',
    groupsTitle: 'User groups',
    createBtn: 'Create',
    abacTitle: 'ABAC policies & decisions (DENY-wins)',
    addPolicyBtn: 'Add policy',
    checkDecisionsBtn: 'Check decisions',
    cidrTitle: 'CIDR IP allow/block rules',
    addBtn: 'Add',
    guestsTitle: 'Scoped guest grants (1–30d)',
    grantBtn: 'Grant',
    guestsEmpty: 'Create a project/channel and public creator handle to issue scoped guest grants.',
    regionsTitle: 'Age assurance region policies',
  },
  hi: {
    rbacTitle: 'RBAC योजनाएँ (23-बिट)',
    groupsTitle: 'उपयोगकर्ता समूह',
    createBtn: 'बनाएँ',
    abacTitle: 'ABAC नीतियाँ व निर्णय (DENY-प्रमुख)',
    addPolicyBtn: 'नीति जोड़ें',
    checkDecisionsBtn: 'निर्णय जाँचें',
    cidrTitle: 'CIDR IP अनुमति/ब्लॉक नियम',
    addBtn: 'जोड़ें',
    guestsTitle: 'सीमित अतिथि अनुदान (1–30 दिन)',
    grantBtn: 'अनुदान दें',
    guestsEmpty: 'सीमित अतिथि अनुदान देने के लिए पहले प्रोजेक्ट/चैनल और सार्वजनिक हैंडल बनाएँ।',
    regionsTitle: 'आयु सत्यापन क्षेत्रीय नीतियाँ',
  },
  te: {
    rbacTitle: 'RBAC స్కీమ్‌లు (23-బిట్)',
    groupsTitle: 'వినియోగదారు సమూహాలు',
    createBtn: 'సృష్టించండి',
    abacTitle: 'ABAC విధానాలు & నిర్ణయాలు (DENY-ప్రాధాన్యత)',
    addPolicyBtn: 'విధానాన్ని జోడించు',
    checkDecisionsBtn: 'నిర్ణయాలను తనిఖీ చేయి',
    cidrTitle: 'CIDR IP అనుమతి/నిరోధ నియమాలు',
    addBtn: 'జోడించు',
    guestsTitle: 'పరిమిత అతిథి అనుమతులు (1–30 రోజులు)',
    grantBtn: 'అనుమతి ఇవ్వు',
    guestsEmpty: 'పరిమిత అతిథి అనుమతులు ఇవ్వడానికి ప్రాజెక్ట్/ఛానెల్ మరియు పబ్లిక్ హ్యాండిల్ సృష్టించండి.',
    regionsTitle: 'వయస్సు నిర్ధారణ ప్రాంతీయ విధానాలు',
  },
  ta: {
    rbacTitle: 'RBAC திட்டங்கள் (23-பிட்)',
    groupsTitle: 'பயனர் குழுக்கள்',
    createBtn: 'உருவாக்கு',
    abacTitle: 'ABAC கொள்கைகள் & முடிவுகள் (DENY-முதன்மை)',
    addPolicyBtn: 'கொள்கை சேர்',
    checkDecisionsBtn: 'முடிவுகளைச் சரிபார்',
    cidrTitle: 'CIDR IP அனுமதி/தடை விதிகள்',
    addBtn: 'சேர்',
    guestsTitle: 'வரையறுக்கப்பட்ட விருந்தினர் அனுமதிகள் (1–30 நாட்கள்)',
    grantBtn: 'அனுமதி வழங்கு',
    guestsEmpty: 'விருந்தினர் அனுமதிகளை வழங்க முதலில் திட்டம்/சேனல் மற்றும் பொது @பெயரை உருவாக்கவும்.',
    regionsTitle: 'வயது உறுதிப்படுத்தல் பிராந்தியக் கொள்கைகள்',
  },
};

export function M1GovernancePanels({ hasPriv }: { hasPriv: boolean }) {
  const { account } = useAuth();
  const { locale, t } = useI18n();
  const c = COPY[locale];
  const queryClient = useQueryClient();
  const accountId = account?.accountId ?? 'signed-out';

  const [groupSlug, setGroupSlug] = useState('');
  const [groupName, setGroupName] = useState('');
  const [policyName, setPolicyName] = useState('');
  const [policyEffect, setPolicyEffect] = useState<'ALLOW' | 'DENY'>('DENY');
  const [policyResource, setPolicyResource] = useState<'project' | 'vault' | 'channel' | 'document' | 'admin'>('project');
  const [decisionResult, setDecisionResult] = useState<string | null>(null);

  const [cidrBlock, setCidrBlock] = useState('');
  const [cidrAction, setCidrAction] = useState<'ALLOW' | 'BLOCK'>('ALLOW');
  const [guestAcctId, setGuestAcctId] = useState('');
  const [guestResId, setGuestResId] = useState('');
  const [guestDays, setGuestDays] = useState('7');

  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ tone: 'info' | 'success' | 'warning' | 'danger'; text: string } | null>(null);

  const govQuery = useQuery<{
    accounts: LookupAccount[];
    resources: LookupResource[];
    schemes: RbacScheme[];
    groups: UserGroup[];
    policies: AbacPolicy[];
    cidrRules: CidrRule[];
    guests: GuestGrant[];
    regions: RegionCfg[];
  }>({
    queryKey: ['m1-governance-panels', accountId, hasPriv],
    queryFn: async () => {
      const [aRes, rRes, rbRes, gRes, abRes, guRes, regRes, cRes] = await Promise.all([
        apiGet<'superset/accounts/lookup', { accounts: LookupAccount[] }>('superset/accounts/lookup'),
        apiGet<'superset/resources/lookup', { resources: LookupResource[] }>('superset/resources/lookup'),
        apiGet<'superset/rbac/schemes', { schemes: RbacScheme[] }>('superset/rbac/schemes'),
        apiGet<'superset/groups', { groups: UserGroup[] }>('superset/groups'),
        apiGet<'superset/abac/policies', { policies: AbacPolicy[] }>('superset/abac/policies'),
        apiGet<'superset/guests', { grants: GuestGrant[] }>('superset/guests'),
        apiGet<'superset/age-assurance/regions', { regions: RegionCfg[] }>('superset/age-assurance/regions'),
        hasPriv
          ? apiGet<'superset/cidr/rules', { rules: CidrRule[] }>('superset/cidr/rules')
          : Promise.resolve({ ok: false, status: 403, data: { rules: [] as CidrRule[] } }),
      ]);
      return {
        accounts: aRes.ok ? (aRes.data.accounts ?? []) : [],
        resources: rRes.ok ? (rRes.data.resources ?? []) : [],
        schemes: rbRes.ok ? (rbRes.data.schemes ?? []) : [],
        groups: gRes.ok ? (gRes.data.groups ?? []) : [],
        policies: abRes.ok ? (abRes.data.policies ?? []) : [],
        guests: guRes.ok ? (guRes.data.grants ?? []) : [],
        regions: regRes.ok ? (regRes.data.regions ?? []) : [],
        cidrRules: cRes.ok ? (cRes.data.rules ?? []) : [],
      };
    },
  });

  useEffect(() => {
    if (!govQuery.data) return;
    if (!guestAcctId && govQuery.data.accounts[0]) setGuestAcctId(govQuery.data.accounts[0].accountId);
    if (!guestResId && govQuery.data.resources[0]) setGuestResId(govQuery.data.resources[0].id);
  }, [govQuery.data, guestAcctId, guestResId]);

  const accounts = govQuery.data?.accounts ?? [];
  const resources = govQuery.data?.resources ?? [];
  const schemes = govQuery.data?.schemes ?? [];
  const groups = govQuery.data?.groups ?? [];
  const policies = govQuery.data?.policies ?? [];
  const cidrRules = govQuery.data?.cidrRules ?? [];
  const guests = govQuery.data?.guests ?? [];
  const regions = govQuery.data?.regions ?? [];

  async function createGroup() {
    setBusy(true);
    const res = await apiPost('superset/groups', {
      slug: groupSlug.trim().toLowerCase(),
      displayName: groupName.trim(),
    });
    setBusy(false);
    if (!res.ok) return setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) });
    setGroupSlug('');
    setGroupName('');
    setNotice({ tone: 'success', text: 'User group created.' });
    await queryClient.invalidateQueries({ queryKey: ['m1-governance-panels', accountId] });
  }

  async function createPolicy() {
    setBusy(true);
    const res = await apiPost('superset/abac/policies', {
      name: policyName.trim(),
      resourceType: policyResource,
      effect: policyEffect,
      priority: 100,
      conditions: { attr: 'subject.status', op: 'eq', value: 'ACTIVE' },
    });
    setBusy(false);
    if (!res.ok) return setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) });
    setPolicyName('');
    setNotice({ tone: 'success', text: 'ABAC policy saved.' });
    await queryClient.invalidateQueries({ queryKey: ['m1-governance-panels', accountId] });
  }

  async function testDecision() {
    const res = await apiPost<'superset/decisions/actions/search', { decision?: string; allowed?: boolean }>(
      'superset/decisions/actions/search',
      { resourceType: policyResource, actions: ['read', 'write'] },
    );
    if (res.ok) setDecisionResult(JSON.stringify(res.data));
    else setDecisionResult(formatApiError(res.error, res.status));
  }

  async function addCidrRule() {
    setBusy(true);
    const res = await apiPost('superset/cidr/rules', {
      cidrBlock: cidrBlock.trim(),
      action: cidrAction,
      scope: 'admin',
      note: 'Console rule',
    });
    setBusy(false);
    if (!res.ok) return setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) });
    setCidrBlock('');
    setNotice({ tone: 'success', text: 'CIDR rule created.' });
    await queryClient.invalidateQueries({ queryKey: ['m1-governance-panels', accountId] });
  }

  async function grantGuest() {
    const targetRes = resources.find((r) => r.id === guestResId);
    if (!guestAcctId || !targetRes) return;
    const scopeType = ['project', 'channel', 'event'].includes(targetRes.type) ? targetRes.type : 'project';
    setBusy(true);
    const res = await apiPost('superset/guests/grant', {
      accountId: guestAcctId,
      scopeType,
      scopeId: targetRes.id,
      ttlDays: Number(guestDays) || 7,
    });
    setBusy(false);
    if (!res.ok) return setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) });
    setNotice({ tone: 'success', text: 'Scoped guest grant issued.' });
    await queryClient.invalidateQueries({ queryKey: ['m1-governance-panels', accountId] });
  }

  if (govQuery.isLoading) {
    return (
      <div className="mf-card">
        <Skeleton count={4} label={t('loading')} />
      </div>
    );
  }

  return (
    <div className="mf-stack">
      {notice && <Alert tone={notice.tone}>{notice.text}</Alert>}

      <div className="mf-grid-2">
        <section className="mf-card mf-stack-sm">
          <div className="mf-row-between">
            <div className="mf-row"><KeyRound size={17} color="#0f6b53" /><h2 className="mf-h2" style={{ margin: 0 }}>{c.rbacTitle}</h2></div>
            <Badge tone="neutral">{schemes.length}</Badge>
          </div>
          {schemes.map((s) => (
            <div key={s.id} className="mf-card-subtle mf-row-between">
              <div>
                <strong>{s.display_name}</strong> <Badge tone="info">{s.scope}</Badge>
                <div className="mf-hint">Mask: <code>{s.permission_mask}</code> · {(s.decodedPermissions || []).slice(0, 4).join(', ')}</div>
              </div>
            </div>
          ))}
        </section>

        <section className="mf-card mf-stack-sm">
          <div className="mf-row-between">
            <div className="mf-row"><Users size={17} color="#0f6b53" /><h2 className="mf-h2" style={{ margin: 0 }}>{c.groupsTitle}</h2></div>
            <Badge tone="neutral">{groups.length}</Badge>
          </div>
          <div className="mf-row">
            <input aria-label="Group slug" className="mf-input" style={{ maxWidth: 130 }} placeholder="crew-unit-a" value={groupSlug} onChange={(e) => setGroupSlug(e.target.value)} />
            <input aria-label="Group name" className="mf-input" style={{ flex: 1 }} placeholder="Display name" value={groupName} onChange={(e) => setGroupName(e.target.value)} />
            <button type="button" className="mf-btn mf-btn-primary mf-btn-sm" disabled={busy || !groupSlug.trim() || !groupName.trim()} onClick={() => void createGroup()}>{c.createBtn}</button>
          </div>
          {groups.map((g) => (
            <div key={g.id} className="mf-card-subtle mf-row-between">
              <span><strong>{g.display_name}</strong> <span className="mf-mono mf-hint">@{g.slug}</span></span>
              <Badge tone="neutral">{g.allow_mention ? 'Mentionable' : 'Quiet'}</Badge>
            </div>
          ))}
        </section>
      </div>

      <section className="mf-card mf-stack-sm">
        <div className="mf-row-between">
          <div className="mf-row"><Layers size={17} color="#0f6b53" /><h2 className="mf-h2" style={{ margin: 0 }}>{c.abacTitle}</h2></div>
          <Badge tone="neutral">{policies.length}</Badge>
        </div>
        <div className="mf-row" style={{ flexWrap: 'wrap' }}>
          <input aria-label="Policy name" className="mf-input" style={{ flex: 1, minWidth: 180 }} placeholder="Policy name" value={policyName} onChange={(e) => setPolicyName(e.target.value)} />
          <select aria-label="Resource type" className="mf-input" style={{ maxWidth: 130 }} value={policyResource} onChange={(e) => setPolicyResource(e.target.value as 'project' | 'vault' | 'channel' | 'document' | 'admin')}>
            <option value="project">project</option>
            <option value="vault">vault</option>
            <option value="channel">channel</option>
            <option value="document">document</option>
            <option value="admin">admin</option>
          </select>
          <select aria-label="Effect" className="mf-input" style={{ maxWidth: 100 }} value={policyEffect} onChange={(e) => setPolicyEffect(e.target.value as 'ALLOW' | 'DENY')}>
            <option value="DENY">DENY</option>
            <option value="ALLOW">ALLOW</option>
          </select>
          <button type="button" className="mf-btn mf-btn-primary mf-btn-sm" disabled={busy || policyName.trim().length < 3} onClick={() => void createPolicy()}>{c.addPolicyBtn}</button>
          <button type="button" className="mf-btn mf-btn-secondary mf-btn-sm" onClick={() => void testDecision()}>{c.checkDecisionsBtn}</button>
        </div>
        {decisionResult && <p className="mf-mono mf-hint" style={{ margin: 0, overflowWrap: 'anywhere' }}>{decisionResult}</p>}
        {policies.map((p) => (
          <div key={p.id} className="mf-card-subtle mf-row-between">
            <span><strong>{p.name}</strong> <Badge tone={p.effect === 'DENY' ? 'danger' : 'success'}>{p.effect}</Badge> <Badge tone="neutral">{p.resource_type}</Badge></span>
            <span className="mf-hint">Priority {p.priority}</span>
          </div>
        ))}
      </section>

      <div className="mf-grid-2">
        <section className="mf-card mf-stack-sm">
          <div className="mf-row-between">
            <div className="mf-row"><GlobeLock size={17} color="#0f6b53" /><h2 className="mf-h2" style={{ margin: 0 }}>{c.cidrTitle}</h2></div>
            <Badge tone="neutral">{cidrRules.length}</Badge>
          </div>
          <div className="mf-row">
            <input aria-label="CIDR block" className="mf-input" style={{ flex: 1 }} placeholder="10.0.0.0/8" value={cidrBlock} onChange={(e) => setCidrBlock(e.target.value)} />
            <select aria-label="CIDR action" className="mf-input" style={{ maxWidth: 100 }} value={cidrAction} onChange={(e) => setCidrAction(e.target.value as 'ALLOW' | 'BLOCK')}>
              <option value="ALLOW">ALLOW</option>
              <option value="BLOCK">BLOCK</option>
            </select>
            <button type="button" className="mf-btn mf-btn-secondary mf-btn-sm" disabled={busy || !hasPriv || !cidrBlock.trim()} onClick={() => void addCidrRule()}>{c.addBtn}</button>
          </div>
          {cidrRules.map((r) => (
            <div key={r.id} className="mf-card-subtle mf-row-between">
              <span className="mf-mono">{r.cidr_block}</span>
              <Badge tone={r.action === 'BLOCK' ? 'danger' : 'success'}>{r.action} · {r.scope}</Badge>
            </div>
          ))}
        </section>

        <section className="mf-card mf-stack-sm">
          <div className="mf-row-between">
            <div className="mf-row"><Shield size={17} color="#0f6b53" /><h2 className="mf-h2" style={{ margin: 0 }}>{c.guestsTitle}</h2></div>
            <Badge tone="neutral">{guests.length}</Badge>
          </div>
          {accounts.length > 0 && resources.length > 0 ? (
            <div className="mf-row" style={{ flexWrap: 'wrap' }}>
              <select aria-label="Guest creator" className="mf-input" style={{ flex: 1, minWidth: 140 }} value={guestAcctId} onChange={(e) => setGuestAcctId(e.target.value)}>
                {accounts.map((a) => <option key={a.accountId} value={a.accountId}>@{a.handle} ({a.stageName})</option>)}
              </select>
              <select aria-label="Target resource" className="mf-input" style={{ flex: 1, minWidth: 140 }} value={guestResId} onChange={(e) => setGuestResId(e.target.value)}>
                {resources.map((r) => <option key={r.id} value={r.id}>{r.type}: {r.label}</option>)}
              </select>
              <input aria-label="Duration days" type="number" min={1} max={30} className="mf-input" style={{ width: 68 }} value={guestDays} onChange={(e) => setGuestDays(e.target.value)} />
              <button type="button" className="mf-btn mf-btn-primary mf-btn-sm" disabled={busy} onClick={() => void grantGuest()}>{c.grantBtn}</button>
            </div>
          ) : (
            <p className="mf-hint" style={{ margin: 0 }}>{c.guestsEmpty}</p>
          )}
          {guests.map((g) => (
            <div key={g.id} className="mf-card-subtle mf-row-between">
              <span className="mf-hint">{g.scope_type} · expires {new Date(g.expires_at).toLocaleDateString()}</span>
              <Badge tone={g.revoked_at ? 'neutral' : 'success'}>{g.revoked_at ? 'Revoked' : 'Active'}</Badge>
            </div>
          ))}
        </section>
      </div>

      {regions.length > 0 && (
        <section className="mf-card mf-stack-sm">
          <h2 className="mf-h2" style={{ margin: 0 }}>{c.regionsTitle}</h2>
          <div className="mf-row" style={{ flexWrap: 'wrap' }}>
            {regions.map((rg) => (
              <Badge key={rg.region_code} tone="info">
                {rg.region_code}: min {rg.min_age}+ {rg.aa_required ? '(required)' : '(optional)'}
              </Badge>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
