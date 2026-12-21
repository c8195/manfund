'use client';
import { useCallback, useEffect, useState } from 'react';
import { apiFetch, formatApiError } from '../lib/api';
import { useAuth } from '../lib/auth-context';
import { Alert, Field } from './ui';

interface Round { title: string; evaluatorId: string; optional: boolean; requiredTaskId?: string }
interface Plan { version: number; rounds: Round[]; closingAt?: string | null }
interface Agreement { revision: number; planVersion: number; rounds: Round[]; notice: string; history: Agreement[] }
interface Qualification { id: string; title: string; kind: string; craftId?: string; status: string; validUntil?: string }

export function OpeningPlanEditor({ opportunityId, editable, tasks = [] }: { opportunityId: string; editable: boolean; tasks?: {id: string; title: string}[] }) {
  const { account } = useAuth();
  const [plan, setPlan] = useState<Plan>({ version: 0, rounds: [] });
  const [rounds, setRounds] = useState<Round[]>([]);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [closing, setClosing] = useState('');
  useEffect(() => { let alive = true;
    void apiFetch<Plan>('hiring/plans?opportunityId=' + opportunityId).then(result => {
      if (alive && result.ok) { setPlan(result.data); setRounds(result.data.rounds); if (result.data.closingAt) { const date=new Date(result.data.closingAt); setClosing(new Date(date.getTime()-date.getTimezoneOffset()*60000).toISOString().slice(0,16)); } }
    }); return () => { alive = false; };
  }, [opportunityId]);
  if (!account) return null;
  const change = (index: number, patch: Partial<Round>) => setRounds(previous => previous.map((round, i) => i === index ? { ...round, ...patch } : round));
  async function save() {
    setBusy(true);
    const result = await apiFetch<Plan>('hiring/plans', { method: 'POST', body: { opportunityId, expectedVersion: plan.version, rounds, closingAt: closing ? new Date(closing).toISOString() : null } });
    setBusy(false);
    if (result.ok) { setPlan(result.data); setMessage('Plan saved. Existing applicants keep their agreed version until you explicitly update it with a notice.'); }
    else setMessage(formatApiError(result.error, result.status));
  }
  return <section className="mf-card mf-stack"><h2 className="mf-h2">Interview plan</h2>
    <p>Version {plan.version || 'not yet configured'}. Submitted applications retain their agreed plan.</p>
    {message && <Alert tone="info">{message}</Alert>}
    {editable ? <>
      <Field htmlFor="opening-closing-time" label="Application closing time (your local time)"><input id="opening-closing-time" type="datetime-local" className="mf-input" value={closing} onChange={event=>setClosing(event.target.value)} /></Field>
      {rounds.map((round, index) => <fieldset key={index} className="mf-card-subtle mf-stack-sm"><legend>Round {index + 1}</legend>
        <Field htmlFor={`plan-title-${index}`} label="Interview title"><input id={`plan-title-${index}`} className="mf-input" value={round.title} maxLength={160} onChange={event => change(index, { title: event.target.value })} /></Field>
        <Field htmlFor={`plan-evaluator-${index}`} label="Evaluator account"><input id={`plan-evaluator-${index}`} className="mf-input" value={round.evaluatorId} onChange={event => change(index, { evaluatorId: event.target.value })} /></Field>
        <p className="mf-hint">Choose yourself or an active project coordinator.</p>
        <label><input type="checkbox" checked={round.optional} onChange={event => change(index, { optional: event.target.checked })} /> Optional interview</label>
        <Field htmlFor={`plan-test-${index}`} label="Required submitted assessment"><select id={`plan-test-${index}`} className="mf-select" value={round.requiredTaskId ?? ''} onChange={event => change(index, { requiredTaskId: event.target.value || undefined })}><option value="">No additional assessment</option>{tasks.map(task => <option key={task.id} value={task.id}>{task.title}</option>)}</select></Field>
        <button className="mf-btn mf-btn-secondary" disabled={busy} onClick={() => setRounds(previous => previous.filter((_, i) => i !== index))}>Remove round {index + 1}</button>
      </fieldset>)}
      <div className="mf-row"><button className="mf-btn mf-btn-secondary" disabled={busy || rounds.length >= 12} onClick={() => setRounds(previous => [...previous, { title: '', evaluatorId: account.accountId, optional: false }])}>Add interview round</button>
      <button className="mf-btn mf-btn-primary" disabled={busy || !rounds.length} onClick={() => void save()}>Save opening plan</button></div>
    </> : <><p>{plan.closingAt ? `Applications close ${new Date(plan.closingAt).toLocaleString()}` : 'No automatic closing time'}</p><ol>{plan.rounds.map((round, i) => <li key={i}>{round.title}{round.optional ? ' (optional)' : ''}{round.requiredTaskId ? ' · submitted assessment required' : ''}</li>)}</ol></>}
  </section>;
}

export function ApplicationAgreement({ applicationId, opportunityId, owner, onChoose }: { applicationId: string; opportunityId: string; owner: boolean; onChoose?: (round: number, title: string) => void }) {
  const [agreement, setAgreement] = useState<Agreement | null>(null);
  const [latest, setLatest] = useState(0);
  const [notice, setNotice] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const load = useCallback(async () => {
    const result = await apiFetch<Agreement>('hiring/plans/agreement?applicationId=' + applicationId);
    if (result.ok) setAgreement(result.data); else setMessage(formatApiError(result.error, result.status));
    if (owner) { const plan = await apiFetch<Plan>('hiring/plans?opportunityId=' + opportunityId); if (plan.ok) setLatest(plan.data.version); }
  }, [applicationId, opportunityId, owner]);
  useEffect(() => { void load(); }, [load]);
  async function migrate() {
    if (!agreement) return; setBusy(true);
    const result = await apiFetch('hiring/plans/migrate', { method: 'POST', body: { applicationId, expectedRevision: agreement.revision, planVersion: latest, notice } });
    setBusy(false);
    if (result.ok) { setNotice(''); setMessage('Updated plan recorded and the applicant notified.'); await load(); }
    else setMessage(formatApiError(result.error, result.status));
  }
  return <section className="mf-card-subtle mf-stack-sm"><h3 className="mf-h3">Agreed interview plan</h3>
    {message && <Alert tone="info">{message}</Alert>}
    {agreement && <><p>Opening plan {agreement.planVersion || 'legacy'} · agreement revision {agreement.revision}</p>
      <ol>{agreement.rounds.map((round, i) => <li key={i}>{round.title}{round.optional ? ' (optional)' : ''}{onChoose && <button className="mf-btn mf-btn-secondary mf-btn-sm" onClick={() => onChoose(i+1,round.title)}>Choose round {i+1}</button>}</li>)}</ol>
      <p>{agreement.notice}</p>
      {agreement.history.length > 1 && <details><summary>Agreement history</summary>{agreement.history.map(item => <p key={item.revision}>Revision {item.revision} · {item.notice}</p>)}</details>}
      {owner && latest > agreement.planVersion && <><Field htmlFor="plan-migration-notice" label="Explain the plan change to the applicant"><textarea id="plan-migration-notice" className="mf-textarea" maxLength={400} value={notice} onChange={event => setNotice(event.target.value)} /></Field><button className="mf-btn mf-btn-secondary" disabled={busy || notice.trim().length < 5} onClick={() => void migrate()}>Apply opening plan {latest} and notify applicant</button></>}
    </>}
  </section>;
}

export function QualificationsPanel() {
  const [items, setItems] = useState<Qualification[]>([]);
  const [cases, setCases] = useState<Qualification[]>([]);
  const [title, setTitle] = useState(''); const [kind, setKind] = useState('TRAINING'); const [craft, setCraft] = useState('');
  const [caseId, setCaseId] = useState(''); const [source, setSource] = useState(''); const [until, setUntil] = useState('');
  const [message, setMessage] = useState(''); const [busy, setBusy] = useState(false);
  const load = useCallback(async () => { const result = await apiFetch<{ qualifications: Qualification[] }>('hiring/qualifications'); if (result.ok) setItems(result.data.qualifications); }, []);
  useEffect(() => { void load(); }, [load]);
  async function claim() {
    setBusy(true); const result = await apiFetch('hiring/qualifications/claim', { method: 'POST', body: { title, kind, craftId: craft || undefined } }); setBusy(false);
    if (result.ok) { setTitle(''); setMessage('Claim saved as self-reported. An independently assigned reviewer must verify it.'); await load(); }
    else setMessage(formatApiError(result.error, result.status));
  }
  async function reviewList() {
    setBusy(true); const result = await apiFetch<{ qualifications: Qualification[] }>('hiring/qualifications?caseId=' + encodeURIComponent(caseId)); setBusy(false);
    if (result.ok) setCases(result.data.qualifications); else { setCases([]); setMessage(formatApiError(result.error, result.status)); }
  }
  async function review(id: string, action: string) {
    setBusy(true); const result = await apiFetch('hiring/qualifications/review', { method: 'POST', body: { qualificationId: id, caseId, action, sourceRef: source, validUntil: until ? new Date(until).toISOString() : undefined } }); setBusy(false);
    if (result.ok) { setMessage('Review recorded.'); await reviewList(); await load(); } else setMessage(formatApiError(result.error, result.status));
  }
  return <section className="mf-card mf-stack"><h2 className="mf-h2">Reviewed qualifications</h2>
    <p>Training claims remain separate from identity checks. Reusable assessment results apply only to their reviewed craft and validity period.</p>
    {message && <Alert tone="info">{message}</Alert>}
    <ul>{items.map(item => <li key={item.id}>{item.title} · {item.kind} · {item.status}{item.validUntil ? ` · until ${new Date(item.validUntil).toLocaleDateString()}` : ''}</li>)}</ul>
    <Field htmlFor="qualification-title" label="Qualification title"><input id="qualification-title" className="mf-input" maxLength={160} value={title} onChange={event => setTitle(event.target.value)} /></Field>
    <Field htmlFor="qualification-kind" label="Claim type"><select id="qualification-kind" className="mf-select" value={kind} onChange={event => setKind(event.target.value)}><option value="TRAINING">Education or training</option><option value="ASSESSMENT">Reusable craft assessment</option><option value="IDENTITY">Identity evidence</option></select></Field>
    <Field htmlFor="qualification-craft" label="Craft catalogue ID (required for assessments)"><input id="qualification-craft" className="mf-input" value={craft} onChange={event => setCraft(event.target.value)} placeholder="cinematographer" /></Field>
    <button className="mf-btn mf-btn-primary" disabled={busy || !title.trim() || (kind === 'ASSESSMENT' && !craft.trim())} onClick={() => void claim()}>Save self-reported claim</button>
    <details><summary>Assigned qualification review</summary><div className="mf-stack-sm">
      <p>Review requires an active case assignment, current MFA, and an independent subject.</p>
      <Field htmlFor="qualification-case" label="Assigned case reference"><input id="qualification-case" className="mf-input" value={caseId} onChange={event => setCaseId(event.target.value)} /></Field>
      <button className="mf-btn mf-btn-secondary" disabled={busy || !caseId.trim()} onClick={() => void reviewList()}>Load assigned claims</button>
      <Field htmlFor="qualification-source" label="Opaque issuer or verification reference"><input id="qualification-source" className="mf-input" maxLength={200} value={source} onChange={event => setSource(event.target.value)} /></Field>
      <Field htmlFor="qualification-until" label="Verified until"><input id="qualification-until" type="datetime-local" className="mf-input" value={until} onChange={event => setUntil(event.target.value)} /></Field>
      {cases.map(item => <div key={item.id} className="mf-card-subtle"><p>{item.title} · {item.kind} · {item.status}</p>{item.status === 'SELF_REPORTED' && <button className="mf-btn mf-btn-primary" disabled={busy || !source.trim() || !until} onClick={() => void review(item.id,'APPROVE')}>Verify qualification</button>}{item.status === 'VERIFIED' && <button className="mf-btn mf-btn-danger" disabled={busy} onClick={() => void review(item.id,'REVOKE')}>Revoke qualification</button>}</div>)}
    </div></details>
  </section>;
}
