'use client';

import { ArrowRightLeft, Award, Building2, Flag, KeyRound, ShieldCheck, UserPlus, Users } from 'lucide-react';
import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { Alert, Badge, Field } from '../../components/ui';
import { apiFetch, formatApiError } from '../../lib/api';
import { useAuth } from '../../lib/auth-context';

interface CreditRow {
  id: string; account_id: string; project_id: string | null; project_title: string;
  role_title: string; department: string; credit_year: number | null; status: string;
  evidence_ref?: string | null;
}
interface OrgRow { id: string; owner_id: string; org_type: string; display_name: string; region: string; visibility: string; website_url: string | null }
interface MemberRow { id: string; org_id: string; account_id: string; role_group_id: string | null; status: string }
interface GroupRow { id: string; org_id: string; name: string; permissions: string[]; version: number }
interface PasskeyRow { id: string; label: string; status: string; created_at: string }
interface ProjectOpt { id: string; title: string }

const ORG_PERMS = ['LISTINGS_EDIT', 'MEMBERS_INVITE', 'CREDITS_DRAFT', 'REPORTS_VIEW'];

export default function CreditsAndOrgsPage() {
  const { account, loading } = useAuth();
  const [credits, setCredits] = useState<CreditRow[]>([]);
  const [publicCredits, setPublicCredits] = useState<CreditRow[]>([]);
  const [orgs, setOrgs] = useState<OrgRow[]>([]);
  const [members, setMembers] = useState<MemberRow[]>([]);
  const [groups, setGroups] = useState<GroupRow[]>([]);
  const [passkeys, setPasskeys] = useState<PasskeyRow[]>([]);
  const [projects, setProjects] = useState<ProjectOpt[]>([]);
  const [notice, setNotice] = useState<{ tone: 'info' | 'success' | 'warning' | 'danger'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const [projectId, setProjectId] = useState('');
  const [projectTitle, setProjectTitle] = useState('');
  const [roleTitle, setRoleTitle] = useState('');
  const [department, setDepartment] = useState('DIRECTION');
  const [creditYear, setCreditYear] = useState('2026');
  const [evidenceRef, setEvidenceRef] = useState('');
  const [disputeReason, setDisputeReason] = useState('');
  const [disputeCreditId, setDisputeCreditId] = useState('');

  const [orgName, setOrgName] = useState('');
  const [orgType, setOrgType] = useState<'COMPANY_STUDIO' | 'SPONSOR_VENDOR'>('COMPANY_STUDIO');
  const [orgRegion, setOrgRegion] = useState('Hyderabad');
  const [orgWebsite, setOrgWebsite] = useState('');
  const [selectedOrgId, setSelectedOrgId] = useState('');
  const [groupName, setGroupName] = useState('Producers');
  const [groupPerms, setGroupPerms] = useState<string[]>(['LISTINGS_EDIT', 'CREDITS_DRAFT']);
  const [inviteAcctId, setInviteAcctId] = useState('');
  const [inviteGroupId, setInviteGroupId] = useState('');

  const [fanKind, setFanKind] = useState<'FAN' | 'CRITIC'>('FAN');
  const [fanName, setFanName] = useState('');
  const [fanGenres, setFanGenres] = useState('Drama, Thriller');
  const [fanBio, setFanBio] = useState('');

  const [trProjectId, setTrProjectId] = useState('');
  const [trToOwnerId, setTrToOwnerId] = useState('');
  const [trReason, setTrReason] = useState('');
  const [trId, setTrId] = useState('');

  const [pkLabel, setPkLabel] = useState('');

  const loadAll = useCallback(async () => {
    const [cRes, pubRes, oRes, pRes, prRes] = await Promise.all([
      apiFetch<{ credits: CreditRow[] }>('credits/credits'),
      apiFetch<{ credits: CreditRow[] }>('credits/public'),
      apiFetch<{ orgs: OrgRow[]; members: MemberRow[]; groups: GroupRow[] }>('credits/orgs'),
      apiFetch<{ passkeys: PasskeyRow[] }>('credits/passkeys'),
      apiFetch<{ projects: ProjectOpt[] }>('opportunities/projects'),
    ]);
    if (cRes.ok) setCredits(cRes.data.credits ?? []);
    if (pubRes.ok) setPublicCredits(pubRes.data.credits ?? []);
    if (oRes.ok) {
      const nextOrgs = oRes.data.orgs ?? [];
      setOrgs(nextOrgs);
      setMembers(oRes.data.members ?? []);
      setGroups(oRes.data.groups ?? []);
      if (!selectedOrgId && nextOrgs[0]?.id) setSelectedOrgId(nextOrgs[0].id);
    }
    if (pRes.ok) setPasskeys(pRes.data.passkeys ?? []);
    if (prRes.ok) {
      const ps = prRes.data.projects ?? [];
      setProjects(ps);
      if (!trProjectId && ps[0]?.id) setTrProjectId(ps[0].id);
    }
  }, [selectedOrgId, trProjectId]);

  useEffect(() => {
    if (account?.status === 'CONTACTS_VERIFIED' && account.ageEligible) void loadAll();
  }, [account, loadAll]);

  async function addCredit(e: React.FormEvent) {
    e.preventDefault(); setBusy(true); setNotice(null);
    const chosenProj = projects.find(p => p.id === projectId);
    const res = await apiFetch('credits/credits', {
      method: 'POST',
      body: {
        projectId: projectId || undefined,
        projectTitle: (chosenProj?.title || projectTitle).trim(),
        roleTitle: roleTitle.trim(),
        department,
        creditYear: Number(creditYear) || undefined,
      },
    });
    setBusy(false);
    if (!res.ok) { setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) }); return; }
    setProjectTitle(''); setRoleTitle(''); setProjectId('');
    await loadAll();
    setNotice({ tone: 'success', text: projectId ? 'Credit submitted as PENDING_REVIEW for owner corroboration.' : 'Credit saved as SELF_REPORTED (kept distinct from identity/skills).' });
  }

  async function corroborateCredit(creditId: string) {
    setBusy(true); setNotice(null);
    const res = await apiFetch('credits/credits/corroborate', {
      method: 'POST', body: { creditId, evidenceRef: evidenceRef.trim() || 'call-sheet-verified' },
    });
    setBusy(false);
    if (!res.ok) { setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) }); return; }
    setEvidenceRef('');
    await loadAll();
    setNotice({ tone: 'success', text: 'Credit corroborated and published to verified public bridge.' });
  }

  async function submitDispute(e: React.FormEvent) {
    e.preventDefault(); setBusy(true); setNotice(null);
    const res = await apiFetch('credits/credits/dispute', {
      method: 'POST', body: { creditId: disputeCreditId, reason: disputeReason.trim() },
    });
    setBusy(false);
    if (!res.ok) { setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) }); return; }
    setDisputeReason(''); setDisputeCreditId('');
    setNotice({ tone: 'success', text: 'Credit dispute logged for review.' });
  }

  async function addOrg(e: React.FormEvent) {
    e.preventDefault(); setBusy(true); setNotice(null);
    const res = await apiFetch<OrgRow>('credits/orgs', {
      method: 'POST', body: { orgType, displayName: orgName, region: orgRegion, websiteUrl: orgWebsite.trim() || undefined },
    });
    setBusy(false);
    if (!res.ok) { setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) }); return; }
    setOrgName(''); setOrgWebsite(''); setSelectedOrgId(res.data.id);
    await loadAll();
    setNotice({ tone: 'success', text: 'Organization profile created.' });
  }

  async function saveRoleGroup(e: React.FormEvent) {
    e.preventDefault(); setBusy(true); setNotice(null);
    const res = await apiFetch('credits/orgs/role-group', {
      method: 'POST', body: { orgId: selectedOrgId, name: groupName.trim(), permissions: groupPerms },
    });
    setBusy(false);
    if (!res.ok) { setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) }); return; }
    await loadAll();
    setNotice({ tone: 'success', text: 'Role-group permissions bulk updated atomically.' });
  }

  async function inviteMember(e: React.FormEvent) {
    e.preventDefault(); setBusy(true); setNotice(null);
    const res = await apiFetch('credits/orgs/members/invite', {
      method: 'POST', body: { orgId: selectedOrgId, accountId: inviteAcctId.trim(), roleGroupId: inviteGroupId || undefined },
    });
    setBusy(false);
    if (!res.ok) { setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) }); return; }
    setInviteAcctId('');
    await loadAll();
    setNotice({ tone: 'success', text: 'Membership invite sent (PENDING).' });
  }

  async function respondMember(memberId: string, decision: 'ACTIVE' | 'DECLINED' | 'REVOKED') {
    setBusy(true); setNotice(null);
    const res = await apiFetch('credits/orgs/members/respond', { method: 'POST', body: { memberId, decision } });
    setBusy(false);
    if (!res.ok) { setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) }); return; }
    await loadAll();
    setNotice({ tone: 'success', text: `Membership updated to ${decision}.` });
  }

  async function saveFanProfile(e: React.FormEvent) {
    e.preventDefault(); setBusy(true); setNotice(null);
    const res = await apiFetch('credits/fan-profile', {
      method: 'POST',
      body: {
        personaKind: fanKind, displayName: fanName.trim(),
        favoriteGenres: fanGenres.split(',').map(s => s.trim()).filter(Boolean),
        bio: fanBio.trim(), visibility: 'PUBLIC',
      },
    });
    setBusy(false);
    if (!res.ok) { setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) }); return; }
    setNotice({ tone: 'success', text: `Limited ${fanKind} profile saved (zero hiring/Vault authority).` });
  }

  async function initiateTransfer(e: React.FormEvent) {
    e.preventDefault(); setBusy(true); setNotice(null);
    const res = await apiFetch<{ id: string }>('credits/transfers', {
      method: 'POST', body: { projectId: trProjectId, toOwnerId: trToOwnerId.trim(), reason: trReason.trim() },
    });
    setBusy(false);
    if (!res.ok) { setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) }); return; }
    setTrId(res.data.id);
    setNotice({ tone: 'success', text: `Transfer initiated (${res.data.id.slice(0, 8)}…). Waiting for incoming owner acceptance + governance MFA.` });
  }

  async function transferAction(action: 'accept' | 'finalize') {
    setBusy(true); setNotice(null);
    const res = await apiFetch(`credits/transfers/${action}`, { method: 'POST', body: { transferId: trId.trim() } });
    setBusy(false);
    if (!res.ok) { setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) }); return; }
    setNotice({ tone: 'success', text: action === 'accept' ? 'Incoming owner accepted — now requires independent governance MFA.' : 'Ownership transfer finalized and audited.' });
  }

  async function addPasskey(e: React.FormEvent) {
    e.preventDefault(); setBusy(true); setNotice(null);
    const res = await apiFetch('credits/passkeys', {
      method: 'POST', body: { label: pkLabel.trim(), credentialId: `local-${Date.now()}-${pkLabel.replace(/\s+/g, '-')}` },
    });
    setBusy(false);
    if (!res.ok) { setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) }); return; }
    setPkLabel('');
    await loadAll();
    setNotice({ tone: 'success', text: 'Passkey metadata recorded (Keycloak MFA remains authoritative).' });
  }

  if (loading) return <div className="mf-card">Loading credits &amp; organizations…</div>;
  if (!account) return <div className="mf-card mf-stack"><h1 className="mf-h1">Sign in to manage credits &amp; organizations</h1><Link href="/login" className="mf-btn mf-btn-primary">Sign in</Link></div>;

  return (
    <div className="mf-stack">
      <div className="mf-page-head">
        <div>
          <p className="mf-eyebrow">Phase L1 · Credits, Orgs, Ownership Transfer &amp; Passkeys (MF-005 / MF-026–036 / MF-095 / MF-140 / MF-143 / MF-153)</p>
          <h1 className="mf-h1">Screen credits &amp; studio organizations</h1>
          <p className="mf-lead">Self-reported credits stay clearly labeled until corroborated by a project owner. Ownership transfers require dual approval + independent governance MFA.</p>
        </div>
        <Badge tone="info"><ShieldCheck size={12} /> Full L1 Console</Badge>
      </div>
      {notice && <Alert tone={notice.tone}>{notice.text}</Alert>}

      <div className="mf-grid-2">
        <section className="mf-card mf-stack">
          <h2 className="mf-h2"><Award size={18} /> Screen credits</h2>
          <form className="mf-stack-sm" onSubmit={addCredit}>
            <Field htmlFor="cr-proj-pick" label="Link existing project (optional for corroborated credit)">
              <select id="cr-proj-pick" className="mf-select" value={projectId} onChange={e => setProjectId(e.target.value)}>
                <option value="">External / self-reported film</option>
                {projects.map(p => <option key={p.id} value={p.id}>{p.title}</option>)}
              </select>
            </Field>
            {!projectId && (
              <Field htmlFor="cr-proj" label="Project title"><input id="cr-proj" className="mf-input" value={projectTitle} onChange={e => setProjectTitle(e.target.value)} required /></Field>
            )}
            <div className="mf-grid-2">
              <Field htmlFor="cr-role" label="Role title"><input id="cr-role" className="mf-input" value={roleTitle} onChange={e => setRoleTitle(e.target.value)} required /></Field>
              <Field htmlFor="cr-dept" label="Department">
                <select id="cr-dept" className="mf-select" value={department} onChange={e => setDepartment(e.target.value)}>
                  {['DIRECTION', 'CINEMATOGRAPHY', 'EDITING', 'SOUND', 'PRODUCTION', 'ART', 'COSTUME', 'VFX', 'ACTING', 'WRITING'].map(d => <option key={d} value={d}>{d}</option>)}
                </select>
              </Field>
            </div>
            <Field htmlFor="cr-year" label="Year"><input id="cr-year" type="number" min={1900} max={2100} className="mf-input" value={creditYear} onChange={e => setCreditYear(e.target.value)} /></Field>
            <button type="submit" className="mf-btn mf-btn-primary" disabled={busy}>Save credit</button>
          </form>

          <Field htmlFor="cr-ev" label="Corroboration evidence reference (for project owners)">
            <input id="cr-ev" className="mf-input mf-mono" value={evidenceRef} onChange={e => setEvidenceRef(e.target.value)} placeholder="call-sheet-12" />
          </Field>
          {credits.length === 0 ? <p className="mf-muted" style={{ margin: 0 }}>No credits yet.</p> : credits.map(c => (
            <div key={c.id} className="mf-card-subtle mf-stack-sm">
              <div className="mf-row-between">
                <div><strong>{c.project_title}</strong><div className="mf-muted">{c.role_title} · {c.department}{c.credit_year ? ` · ${c.credit_year}` : ''}</div></div>
                <Badge tone={c.status === 'VERIFIED' ? 'success' : 'warning'}>{c.status}</Badge>
              </div>
              <div className="mf-row" style={{ gap: '0.5rem', flexWrap: 'wrap' }}>
                {c.status === 'PENDING_REVIEW' && c.project_id && c.account_id !== account.accountId && (
                  <button type="button" className="mf-btn mf-btn-primary mf-btn-sm" disabled={busy} onClick={() => void corroborateCredit(c.id)}>Corroborate credit</button>
                )}
                <button type="button" className="mf-btn mf-btn-secondary mf-btn-sm" onClick={() => setDisputeCreditId(c.id)}><Flag size={13} /> Dispute</button>
              </div>
            </div>
          ))}
          {disputeCreditId && (
            <form className="mf-card-subtle mf-stack-sm" onSubmit={submitDispute}>
              <strong>Open dispute for credit {disputeCreditId.slice(0, 8)}…</strong>
              <input className="mf-input" placeholder="Explain discrepancy (min 10 chars)" value={disputeReason} onChange={e => setDisputeReason(e.target.value)} required minLength={10} />
              <div className="mf-row"><button type="submit" className="mf-btn mf-btn-secondary mf-btn-sm" disabled={busy}>Submit dispute</button><button type="button" className="mf-btn mf-btn-ghost mf-btn-sm" onClick={() => setDisputeCreditId('')}>Cancel</button></div>
            </form>
          )}
          <div className="mf-hint">Public verified bridge count: <strong>{publicCredits.length}</strong></div>
        </section>

        <div className="mf-stack">
          <section className="mf-card mf-stack">
            <h2 className="mf-h2"><Building2 size={18} /> Studio / vendor organizations</h2>
            <form className="mf-stack-sm" onSubmit={addOrg}>
              <div className="mf-grid-2">
                <Field htmlFor="org-name" label="Name"><input id="org-name" className="mf-input" value={orgName} onChange={e => setOrgName(e.target.value)} required /></Field>
                <Field htmlFor="org-type" label="Type">
                  <select id="org-type" className="mf-select" value={orgType} onChange={e => setOrgType(e.target.value as 'COMPANY_STUDIO' | 'SPONSOR_VENDOR')}>
                    <option value="COMPANY_STUDIO">Company / Studio</option>
                    <option value="SPONSOR_VENDOR">Sponsor / Vendor</option>
                  </select>
                </Field>
              </div>
              <div className="mf-grid-2">
                <Field htmlFor="org-reg" label="Region"><input id="org-reg" className="mf-input" value={orgRegion} onChange={e => setOrgRegion(e.target.value)} /></Field>
                <Field htmlFor="org-web" label="Website (https://)"><input id="org-web" className="mf-input" value={orgWebsite} onChange={e => setOrgWebsite(e.target.value)} placeholder="https://..." /></Field>
              </div>
              <button type="submit" className="mf-btn mf-btn-secondary" disabled={busy}>Create organization</button>
            </form>
            {orgs.length > 0 && (
              <>
                <Field htmlFor="org-sel" label="Active organization">
                  <select id="org-sel" className="mf-select" value={selectedOrgId} onChange={e => setSelectedOrgId(e.target.value)}>
                    {orgs.map(o => <option key={o.id} value={o.id}>{o.display_name} ({o.org_type})</option>)}
                  </select>
                </Field>
                <form className="mf-card-subtle mf-stack-sm" onSubmit={saveRoleGroup}>
                  <strong><Users size={14} /> Bulk role-group permissions (MF-036)</strong>
                  <input className="mf-input" value={groupName} onChange={e => setGroupName(e.target.value)} placeholder="Group name" required />
                  <div className="mf-row" style={{ flexWrap: 'wrap', gap: '0.5rem' }}>
                    {ORG_PERMS.map(p => (
                      <label key={p} style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: '0.82rem' }}>
                        <input type="checkbox" checked={groupPerms.includes(p)} onChange={e => setGroupPerms(prev => e.target.checked ? [...prev, p] : prev.filter(x => x !== p))} />
                        {p}
                      </label>
                    ))}
                  </div>
                  <button type="submit" className="mf-btn mf-btn-secondary mf-btn-sm" disabled={busy || !selectedOrgId}>Save role group</button>
                </form>
                <form className="mf-card-subtle mf-stack-sm" onSubmit={inviteMember}>
                  <strong><UserPlus size={14} /> Invite member (MF-035)</strong>
                  <input className="mf-input mf-mono" value={inviteAcctId} onChange={e => setInviteAcctId(e.target.value)} placeholder="Account UUID" required />
                  <select className="mf-select" value={inviteGroupId} onChange={e => setInviteGroupId(e.target.value)}>
                    <option value="">No role group</option>
                    {groups.filter(g => g.org_id === selectedOrgId).map(g => <option key={g.id} value={g.id}>{g.name} ({g.permissions.join(', ')})</option>)}
                  </select>
                  <button type="submit" className="mf-btn mf-btn-secondary mf-btn-sm" disabled={busy || !selectedOrgId}>Send invite</button>
                </form>
                {members.map(m => (
                  <div key={m.id} className="mf-card-subtle mf-row-between" style={{ flexWrap: 'wrap', gap: '0.4rem' }}>
                    <span className="mf-mono" style={{ fontSize: '0.8rem' }}>{m.account_id.slice(0, 8)}… · <Badge tone={m.status === 'ACTIVE' ? 'success' : 'warning'}>{m.status}</Badge></span>
                    <div className="mf-row" style={{ gap: '0.3rem' }}>
                      {m.status === 'PENDING' && m.account_id === account.accountId && (
                        <>
                          <button type="button" className="mf-btn mf-btn-primary mf-btn-sm" disabled={busy} onClick={() => void respondMember(m.id, 'ACTIVE')}>Accept</button>
                          <button type="button" className="mf-btn mf-btn-secondary mf-btn-sm" disabled={busy} onClick={() => void respondMember(m.id, 'DECLINED')}>Decline</button>
                        </>
                      )}
                      {m.status === 'ACTIVE' && (
                        <button type="button" className="mf-btn mf-btn-secondary mf-btn-sm" disabled={busy} onClick={() => void respondMember(m.id, 'REVOKED')}>Revoke</button>
                      )}
                    </div>
                  </div>
                ))}
              </>
            )}
          </section>

          <form className="mf-card mf-stack-sm" onSubmit={saveFanProfile}>
            <h2 className="mf-h2">Limited Fan / Critic Profile (MF-033)</h2>
            <p className="mf-hint" style={{ margin: 0 }}>Grants zero hiring, Studio Vault, or privileged access.</p>
            <div className="mf-grid-2">
              <select className="mf-select" value={fanKind} onChange={e => setFanKind(e.target.value as 'FAN' | 'CRITIC')}>
                <option value="FAN">Film Fan</option>
                <option value="CRITIC">Film Critic</option>
              </select>
              <input className="mf-input" placeholder="Public display name" value={fanName} onChange={e => setFanName(e.target.value)} required />
            </div>
            <input className="mf-input" placeholder="Favorite genres (comma-separated)" value={fanGenres} onChange={e => setFanGenres(e.target.value)} />
            <input className="mf-input" placeholder="Short bio" value={fanBio} onChange={e => setFanBio(e.target.value)} />
            <button type="submit" className="mf-btn mf-btn-secondary mf-btn-sm" disabled={busy}>Save fan/critic profile</button>
          </form>

          <section className="mf-card mf-stack-sm">
            <h2 className="mf-h2"><ArrowRightLeft size={16} /> Dual-approval owner transfer (MF-153)</h2>
            <form className="mf-stack-sm" onSubmit={initiateTransfer}>
              <select className="mf-select" value={trProjectId} onChange={e => setTrProjectId(e.target.value)} required>
                <option value="">Select your project</option>
                {projects.map(p => <option key={p.id} value={p.id}>{p.title}</option>)}
              </select>
              <input className="mf-input mf-mono" placeholder="Incoming owner Account UUID" value={trToOwnerId} onChange={e => setTrToOwnerId(e.target.value)} required />
              <input className="mf-input" placeholder="Reason (min 10 chars)" value={trReason} onChange={e => setTrReason(e.target.value)} required minLength={10} />
              <button type="submit" className="mf-btn mf-btn-secondary mf-btn-sm" disabled={busy || !trProjectId}>Initiate transfer</button>
            </form>
            <input className="mf-input mf-mono" placeholder="Transfer ID (UUID) to accept or finalize" value={trId} onChange={e => setTrId(e.target.value)} />
            <div className="mf-row" style={{ gap: '0.4rem', flexWrap: 'wrap' }}>
              <button type="button" className="mf-btn mf-btn-secondary mf-btn-sm" disabled={busy || !trId.trim()} onClick={() => void transferAction('accept')}>Accept (incoming owner)</button>
              <button type="button" className="mf-btn mf-btn-secondary mf-btn-sm" disabled={busy || !trId.trim()} onClick={() => void transferAction('finalize')}>Finalize (governance MFA)</button>
            </div>
          </section>

          <form className="mf-card mf-stack-sm" onSubmit={addPasskey}>
            <h2 className="mf-h2"><KeyRound size={16} /> Passkey metadata (MF-005)</h2>
            <div className="mf-row" style={{ gap: '0.5rem' }}>
              <input className="mf-input" placeholder="Device label (e.g. Mac TouchID)" value={pkLabel} onChange={e => setPkLabel(e.target.value)} required />
              <button type="submit" className="mf-btn mf-btn-secondary mf-btn-sm" disabled={busy}>Record</button>
            </div>
            {passkeys.map(p => (
              <div key={p.id} className="mf-card-subtle mf-row-between"><span>{p.label}</span><Badge tone="info">{p.status}</Badge></div>
            ))}
          </form>
        </div>
      </div>
    </div>
  );
}
