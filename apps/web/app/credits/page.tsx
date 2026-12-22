'use client';

import { Award, Building2, KeyRound, ShieldCheck } from 'lucide-react';
import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { Alert, Badge, Field } from '../../components/ui';
import { apiFetch, formatApiError } from '../../lib/api';
import { useAuth } from '../../lib/auth-context';

interface CreditRow { id: string; project_id: string | null; project_title: string; role_title: string; department: string; credit_year: number | null; status: string }
interface OrgRow { id: string; org_type: string; display_name: string; region: string; visibility: string }
interface PasskeyRow { id: string; label: string; status: string; created_at: string }

export default function CreditsAndOrgsPage() {
  const { account, loading } = useAuth();
  const [credits, setCredits] = useState<CreditRow[]>([]);
  const [orgs, setOrgs] = useState<OrgRow[]>([]);
  const [passkeys, setPasskeys] = useState<PasskeyRow[]>([]);
  const [notice, setNotice] = useState<{ tone: 'info' | 'success' | 'danger'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const [projectTitle, setProjectTitle] = useState('');
  const [roleTitle, setRoleTitle] = useState('');
  const [creditYear, setCreditYear] = useState('2026');
  const [orgName, setOrgName] = useState('');
  const [orgType, setOrgType] = useState<'COMPANY_STUDIO' | 'SPONSOR_VENDOR'>('COMPANY_STUDIO');
  const [pkLabel, setPkLabel] = useState('');

  const loadAll = useCallback(async () => {
    const [cRes, oRes, pRes] = await Promise.all([
      apiFetch<{ credits: CreditRow[] }>('credits/credits'),
      apiFetch<{ orgs: OrgRow[] }>('credits/orgs'),
      apiFetch<{ passkeys: PasskeyRow[] }>('credits/passkeys'),
    ]);
    if (cRes.ok) setCredits(cRes.data.credits ?? []);
    if (oRes.ok) setOrgs(oRes.data.orgs ?? []);
    if (pRes.ok) setPasskeys(pRes.data.passkeys ?? []);
  }, []);

  useEffect(() => {
    if (account?.status === 'CONTACTS_VERIFIED' && account.ageEligible) void loadAll();
  }, [account, loadAll]);

  async function addCredit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true); setNotice(null);
    const res = await apiFetch('credits/credits', {
      method: 'POST', body: { projectTitle, roleTitle, creditYear: Number(creditYear) || undefined },
    });
    setBusy(false);
    if (!res.ok) { setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) }); return; }
    setProjectTitle(''); setRoleTitle('');
    await loadAll();
    setNotice({ tone: 'success', text: 'Credit saved as SELF_REPORTED (kept distinct from verified identity or skills).' });
  }

  async function addOrg(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true); setNotice(null);
    const res = await apiFetch('credits/orgs', { method: 'POST', body: { orgType, displayName: orgName, region: 'Hyderabad' } });
    setBusy(false);
    if (!res.ok) { setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) }); return; }
    setOrgName('');
    await loadAll();
    setNotice({ tone: 'success', text: 'Organization profile created.' });
  }

  async function addPasskey(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true); setNotice(null);
    const res = await apiFetch('credits/passkeys', {
      method: 'POST', body: { label: pkLabel, credentialId: `local-${Date.now()}-${pkLabel.replace(/\s+/g, '-')}` },
    });
    setBusy(false);
    if (!res.ok) { setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) }); return; }
    setPkLabel('');
    await loadAll();
    setNotice({ tone: 'success', text: 'Passkey metadata recorded (Keycloak MFA remains authoritative).' });
  }

  if (loading) return <div className="mf-card">Loading credits &amp; organizations…</div>;
  if (!account) return <div className="mf-card"><Link href="/login">Sign in</Link> to manage credits and organizations.</div>;

  return (
    <div className="mf-stack">
      <div className="mf-page-head">
        <div>
          <p className="mf-eyebrow">Phase L1 · Credits, Orgs &amp; Passkey Metadata</p>
          <h1 className="mf-h1">Screen credits &amp; studio organizations</h1>
          <p className="mf-lead">Self-reported credits stay clearly labeled until corroborated by a project owner. Ownership transfers require dual approval + independent governance MFA.</p>
        </div>
        <Badge tone="info"><ShieldCheck size={12} /> Local synthetic L1</Badge>
      </div>
      {notice && <Alert tone={notice.tone}>{notice.text}</Alert>}

      <div className="mf-grid-2">
        <form className="mf-card mf-stack" onSubmit={addCredit}>
          <h2 className="mf-h2"><Award size={18} /> Add screen credit</h2>
          <Field htmlFor="cr-proj" label="Project title"><input id="cr-proj" className="mf-input" value={projectTitle} onChange={e => setProjectTitle(e.target.value)} required /></Field>
          <div className="mf-grid-2">
            <Field htmlFor="cr-role" label="Role title"><input id="cr-role" className="mf-input" value={roleTitle} onChange={e => setRoleTitle(e.target.value)} required /></Field>
            <Field htmlFor="cr-year" label="Year"><input id="cr-year" type="number" className="mf-input" value={creditYear} onChange={e => setCreditYear(e.target.value)} /></Field>
          </div>
          <button type="submit" className="mf-btn mf-btn-primary" disabled={busy}>Save credit</button>
          {credits.map(c => (
            <div key={c.id} className="mf-card-subtle mf-row-between">
              <div><strong>{c.project_title}</strong><div className="mf-muted">{c.role_title}{c.credit_year ? ` · ${c.credit_year}` : ''}</div></div>
              <Badge tone={c.status === 'VERIFIED' ? 'success' : 'warning'}>{c.status}</Badge>
            </div>
          ))}
        </form>

        <div className="mf-stack">
          <form className="mf-card mf-stack" onSubmit={addOrg}>
            <h2 className="mf-h2"><Building2 size={18} /> Create studio / vendor org</h2>
            <Field htmlFor="org-name" label="Organization name"><input id="org-name" className="mf-input" value={orgName} onChange={e => setOrgName(e.target.value)} required /></Field>
            <Field htmlFor="org-type" label="Type">
              <select id="org-type" className="mf-select" value={orgType} onChange={e => setOrgType(e.target.value as 'COMPANY_STUDIO' | 'SPONSOR_VENDOR')}>
                <option value="COMPANY_STUDIO">Company / Studio</option>
                <option value="SPONSOR_VENDOR">Sponsor / Vendor</option>
              </select>
            </Field>
            <button type="submit" className="mf-btn mf-btn-secondary" disabled={busy}>Create organization</button>
            {orgs.map(o => (
              <div key={o.id} className="mf-card-subtle mf-row-between">
                <div><strong>{o.display_name}</strong><div className="mf-muted">{o.org_type} · {o.region}</div></div>
                <Badge tone="info">{o.visibility}</Badge>
              </div>
            ))}
          </form>

          <form className="mf-card mf-stack" onSubmit={addPasskey}>
            <h2 className="mf-h2"><KeyRound size={18} /> Passkey metadata (future-ready)</h2>
            <Field htmlFor="pk-label" label="Device label"><input id="pk-label" className="mf-input" value={pkLabel} onChange={e => setPkLabel(e.target.value)} required /></Field>
            <button type="submit" className="mf-btn mf-btn-secondary" disabled={busy}>Record passkey metadata</button>
            {passkeys.map(p => (
              <div key={p.id} className="mf-card-subtle mf-row-between">
                <span>{p.label}</span><Badge tone="info">{p.status}</Badge>
              </div>
            ))}
          </form>
        </div>
      </div>
    </div>
  );
}
