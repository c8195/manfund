'use client';
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { apiFetch, formatApiError } from '../../../lib/api';

interface Node { id:string;label:string;department:string;revision:number;retired:boolean;successor_id:string|null;aliases:string[];localized_labels:Record<string,string> }
interface Reel {id:string;title:string;reel_url:string;reference_status:string;rights_declared:boolean}
export default function ProfileAdministration() {
  const [nodes,setNodes]=useState<Node[]>([]);
  const [history,setHistory]=useState<{node_id:string;revision:number;snapshot:Node}[]>([]);
  const [reels,setReels]=useState<Reel[]>([]);
  const [selected,setSelected]=useState('');
  const [label,setLabel]=useState('');
  const [department,setDepartment]=useState('');
  const [aliases,setAliases]=useState('');
  const [translations,setTranslations]=useState<Record<string,string>>({});
  const [successor,setSuccessor]=useState('');
  const [notice,setNotice]=useState('Checking review permission…');
  const [busy,setBusy]=useState(false);
  const [badgeCaseId,setBadgeCaseId]=useState('');
  const [badgeAction,setBadgeAction]=useState<'ISSUE'|'REVOKE'>('ISSUE');
  const [badgeId,setBadgeId]=useState('');
  const [badgeTier,setBadgeTier]=useState<'PERSONAL_IDENTITY'|'ORG_REPRESENTATION'>('PERSONAL_IDENTITY');
  const [badgeScope,setBadgeScope]=useState('Verified synthetic identity');
  const [badgeSource,setBadgeSource]=useState('LOCAL-CASE-REVIEW');
  const [badgeDays,setBadgeDays]=useState(90);
  async function reviewBadge(e:React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      const expiresAt = Date.now() + Math.max(1, Number(badgeDays) || 90) * 86_400_000;
      const body = badgeAction === 'ISSUE'
        ? { caseId: badgeCaseId.trim(), action: 'ISSUE', tier: badgeTier, scope: badgeScope.trim(), verificationSource: badgeSource.trim(), expiresAt }
        : { caseId: badgeCaseId.trim(), action: 'REVOKE', badgeId: badgeId.trim() };
      const res = await apiFetch<{ badgeId:string; action:string }>('profile/badge/review', { method: 'POST', body });
      setNotice(res.ok ? `Badge ${res.data.action.toLowerCase()}d (${res.data.badgeId}).` : formatApiError(res.error, res.status));
    } catch { setNotice('Badge review could not be saved. Try again.'); } finally { setBusy(false); }
  }
  async function load() {
    const [tax,review]=await Promise.all([apiFetch<{nodes:Node[];history:typeof history}>('profile/taxonomy/admin',{method:'POST',body:{action:'LIST'}}),apiFetch<{items:Reel[]}>('profile/portfolio/review',{method:'POST',body:{action:'LIST'}})]);
    setNodes(tax.ok ? tax.data.nodes : []);setHistory(tax.ok ? tax.data.history : []);setReels(review.ok ? review.data.items : []);
    setNotice(tax.ok || review.ok ? 'Review access verified.' : 'Active review permission and current MFA are required.');
  }
  useEffect(()=>{ void load(); },[]);
  function choose(id:string) {const node=nodes.find(n=>n.id===id);setSelected(id);setLabel(node?.label ?? '');setDepartment(node?.department ?? '');setAliases(node?.aliases.join(', ') ?? '');setTranslations(node?.localized_labels ?? {});}
  async function change(action:string,id=selected) {
    setBusy(true);
    try {
      const node=nodes.find(n=>n.id===id);
      const result=await apiFetch('profile/taxonomy/admin',{method:'POST',body:{action,id,expectedRevision:node?.revision,label,department,aliases:aliases.split(',').map(v=>v.trim()).filter(Boolean),localizedLabels:translations,successorId:successor}});
      if(!result.ok) {setNotice(formatApiError(result.error,result.status));return;}
      await load();setNotice('Taxonomy revision saved. Historical labels are preserved.');
    } catch {setNotice('The update could not be saved. Try again.');} finally {setBusy(false);}
  }
  async function review(id:string,action:string) {
    setBusy(true);
    try {const result=await apiFetch('profile/portfolio/review',{method:'POST',body:{id,action}});if(result.ok){await load();setNotice('Reel decision saved.');}else setNotice(formatApiError(result.error,result.status));}finally{setBusy(false);}
  }
  return <div className="mf-container mf-stack" style={{padding:'1rem 0',minWidth:0,maxWidth:'100%'}}>
    <h1 className="mf-h1">Craft and reel reviews</h1><p role="status">{notice}</p><Link href="/portfolio">Back to portfolio</Link>
    {nodes.length>0 && <section className="mf-card mf-stack"><h2 className="mf-h2">Craft taxonomy</h2>
      <label className="mf-field">Role<select style={{minWidth:0}} className="mf-select" aria-label="Taxonomy role" value={selected} onChange={e=>choose(e.target.value)}><option value="">Select a role</option>{nodes.map(n=><option key={n.id} value={n.id}>{n.label} ({n.id}){n.retired?' — retired':''}</option>)}</select></label>
      <label className="mf-field">Role label<input className="mf-input" aria-label="Role label" value={label} onChange={e=>setLabel(e.target.value)}/></label>
      <label className="mf-field">Department<select style={{minWidth:0}} className="mf-select" aria-label="Role department" value={department} onChange={e=>setDepartment(e.target.value)}><option value="">Select a department</option>{[...new Set(nodes.map(n=>n.department))].map(d=><option key={d} value={d}>{d.replaceAll('_',' ')}</option>)}</select></label>
      <label className="mf-field">Aliases<input className="mf-input" aria-label="Role aliases" value={aliases} onChange={e=>setAliases(e.target.value)}/></label>
      {[...new Set(['en','te','hi',...Object.keys(translations)])].map(locale=><label className="mf-field" key={locale}>Localized label ({locale})<input className="mf-input" aria-label={`Localized label (${locale})`} value={translations[locale]??''} onChange={e=>setTranslations({...translations,[locale]:e.target.value})}/></label>)}
      <button className="mf-btn mf-btn-primary" disabled={busy||!selected||nodes.find(n=>n.id===selected)?.retired} onClick={()=>void change('EDIT')}>Save taxonomy revision</button>
      <label className="mf-field">Successor role<select style={{minWidth:0}} className="mf-select" aria-label="Successor role" value={successor} onChange={e=>setSuccessor(e.target.value)}><option value="">Select a successor</option>{nodes.filter(n=>!n.retired&&n.id!==selected).map(n=><option key={n.id} value={n.id}>{n.label}</option>)}</select></label>
      <p>Merging retires the selected role and maps future searches to its successor. Historical labels remain available.</p>
      <button className="mf-btn mf-btn-secondary" disabled={busy||!selected||!successor||nodes.find(n=>n.id===selected)?.retired} onClick={()=>void change('MERGE')}>Merge selected role</button>
      <h3 className="mf-h3">Revision history</h3><ul>{history.filter(h=>h.node_id===selected).map(h=><li key={h.revision}>Revision {h.revision} — {h.snapshot.label}</li>)}</ul>
    </section>}
    {reels.length>0 && <section className="mf-card mf-stack"><h2 className="mf-h2">Reel review</h2>{reels.map(item=><article key={item.id} className="mf-card-subtle mf-stack-sm"><h3>{item.title}</h3><a href={item.reel_url} target="_blank" rel="noopener noreferrer">Open submitted reel</a><p>{item.reference_status}. Rights declared {item.rights_declared?'yes':'no'}.</p><p>Approval covers this URL reference and presentation permission. No video bytes are downloaded or malware-scanned.</p>{['APPROVE','REJECT','WITHDRAW'].map(action=><button key={action} className="mf-btn mf-btn-secondary" disabled={busy} onClick={()=>void review(item.id,action)}>{action==='APPROVE'?'Approve reel':action==='REJECT'?'Reject reel':'Withdraw reel'}</button>)}</article>)}</section>}
    <form className="mf-card mf-stack" onSubmit={reviewBadge}>
      <h2 className="mf-h2">Identity badge review (MF-036)</h2>
      <p className="mf-muted" style={{margin:0}}>Requires an assigned review case, active officer grant, and fresh non-revoked MFA. Reviewers cannot issue badges for their own account.</p>
      <div className="mf-grid-2">
        <label className="mf-field">Review case ID<input className="mf-input" value={badgeCaseId} onChange={e=>setBadgeCaseId(e.target.value)} required /></label>
        <label className="mf-field">Action<select className="mf-select" value={badgeAction} onChange={e=>setBadgeAction(e.target.value as 'ISSUE'|'REVOKE')}><option value="ISSUE">Issue badge</option><option value="REVOKE">Revoke badge</option></select></label>
      </div>
      {badgeAction === 'ISSUE' ? (
        <div className="mf-grid-2">
          <label className="mf-field">Tier<select className="mf-select" value={badgeTier} onChange={e=>setBadgeTier(e.target.value as 'PERSONAL_IDENTITY'|'ORG_REPRESENTATION')}><option value="PERSONAL_IDENTITY">PERSONAL_IDENTITY</option><option value="ORG_REPRESENTATION">ORG_REPRESENTATION</option></select></label>
          <label className="mf-field">Validity (days)<input type="number" min={1} max={365} className="mf-input" value={badgeDays} onChange={e=>setBadgeDays(Number(e.target.value))} /></label>
          <label className="mf-field">Claim scope<input className="mf-input" value={badgeScope} onChange={e=>setBadgeScope(e.target.value)} required /></label>
          <label className="mf-field">Verification source<input className="mf-input" value={badgeSource} onChange={e=>setBadgeSource(e.target.value)} required /></label>
        </div>
      ) : (
        <label className="mf-field">Badge ID (UUID)<input className="mf-input mf-mono" value={badgeId} onChange={e=>setBadgeId(e.target.value)} required /></label>
      )}
      <button type="submit" className="mf-btn mf-btn-secondary" disabled={busy || !badgeCaseId.trim()}>
        {badgeAction === 'ISSUE' ? 'Issue verified badge' : 'Revoke badge'}
      </button>
    </form>
  </div>;
}
