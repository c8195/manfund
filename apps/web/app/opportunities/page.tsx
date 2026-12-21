'use client';

import { useQueryClient } from '@tanstack/react-query';
import { ArrowRight, Megaphone, Pause, Play, Send, XCircle } from 'lucide-react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useCallback, useEffect, useState } from 'react';
import { Alert, Badge, Field, Stepper, ToggleSwitch } from '../../components/ui';
import { apiFetch, formatApiError } from '../../lib/api';
import { useAuth } from '../../lib/auth-context';
import { resolveOpportunitiesStep } from '../../lib/workflow-machine';

interface ProjectOpt { id: string; title: string; format: string; region: string; primaryLanguage: string }
interface CraftOpt { id: string; department: string; label: string }
interface DeptOpt { id: string; label: { en: string } }
interface OppRow {
  id: string; projectId: string; projectTitle: string; projectFormat: string;
  craftId: string; title: string; language: string; region: string;
  engagementType: string; payStatus: string; currency: string | null;
  amountMin: number | null; amountMax: number | null; payBasis: string | null;
  compensationPeriod: string | null; expensesNote: string;
  status: string; version: number; publisherVerified: boolean; projectEvidenceStatus: string;
}

function OpportunitiesContent() {
  const { account, loading } = useAuth();
  const router = useRouter();
  const searchParams = useSearchParams();
  const queryClient = useQueryClient();

  const [dataLoaded, setDataLoaded] = useState(false);
  const [projects, setProjects] = useState<ProjectOpt[]>([]);
  const [departments, setDepartments] = useState<DeptOpt[]>([]);
  const [crafts, setCrafts] = useState<CraftOpt[]>([]);
  const [rows, setRows] = useState<OppRow[]>([]);

  const [projectId, setProjectId] = useState('');
  const [craftId, setCraftId] = useState('cinematographer');
  const [title, setTitle] = useState('');
  const [duties, setDuties] = useState('');
  const [engagementType, setEngagementType] = useState('FREELANCE');
  const [isPaid, setIsPaid] = useState(true);
  const [currency, setCurrency] = useState('INR');
  const [amountMin, setAmountMin] = useState('2000');
  const [amountMax, setAmountMax] = useState('3000');
  const [payBasis, setPayBasis] = useState('DAY');
  const [compensationPeriod, setCompensationPeriod] = useState('');
  const [expensesNote, setExpensesNote] = useState('');

  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ tone: 'info' | 'success' | 'warning' | 'danger'; text: string } | null>(null);

  const loadAll = useCallback(async () => {
    const [pRes, tRes, lRes] = await Promise.all([
      apiFetch<{ projects: ProjectOpt[] }>('opportunities/projects'),
      apiFetch<{ departments: DeptOpt[]; crafts: CraftOpt[] }>('profile/taxonomy'),
      apiFetch<{ opportunities: OppRow[] }>('opportunities/list'),
    ]);
    if (pRes.ok) {
      const list = pRes.data.projects ?? [];
      setProjects(list);
      const qp = searchParams.get('projectId');
      if (!projectId && qp && list.some((p) => p.id === qp)) setProjectId(qp);
      else if (!projectId && list[0]?.id) setProjectId(list[0].id);
    }
    if (tRes.ok) {
      setDepartments(tRes.data.departments ?? []);
      setCrafts(tRes.data.crafts ?? []);
    }
    if (lRes.ok) setRows(lRes.data.opportunities ?? []);
    setDataLoaded(true);
  }, [projectId, searchParams]);

  useEffect(() => {
    if (account?.status === 'CONTACTS_VERIFIED' && account.ageEligible) {
      void loadAll();
    }
  }, [account, loadAll]);

  const rawStep = searchParams.get('step');
  const resolved = dataLoaded
    ? resolveOpportunitiesStep(rawStep, { projectCount: projects.length, opportunityCount: rows.length })
    : { step: 'draft' as const, redirectUrl: null };

  useEffect(() => {
    if (dataLoaded && resolved.redirectUrl) {
      router.replace(resolved.redirectUrl);
    }
  }, [dataLoaded, resolved.redirectUrl, router]);

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    if (!projectId) {
      router.replace('/projects?reason=create_project_first');
      return;
    }
    setBusy(true);
    setNotice(null);
    const res = await apiFetch('opportunities/create', {
      method: 'POST',
      body: {
        projectId, craftId, title: title.trim(), duties: duties.trim(),
        engagementType,
        payStatus: isPaid ? 'PAID' : 'UNPAID',
        ...(isPaid ? { currency, amountMin: Number(amountMin), amountMax: Number(amountMax), payBasis, compensationPeriod } : {}),
        expensesNote: expensesNote.trim(),
      },
    });
    setBusy(false);
    if (!res.ok) {
      setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) });
      return;
    }
    setTitle('');
    setDuties('');
    await loadAll();
    await queryClient.invalidateQueries({ queryKey: ['dashboard-progress'] });
    setNotice({ tone: 'success', text: 'Draft role call saved. Submit it for review and publish from Manage.' });
    router.replace('/opportunities?step=manage');
  }

  async function transition(row: OppRow, nextStatus: string) {
    setBusy(true);
    setNotice(null);
    const res = await apiFetch('opportunities/transition', {
      method: 'POST',
      body: { opportunityId: row.id, nextStatus, expectedVersion: row.version },
    });
    setBusy(false);
    if (!res.ok) {
      setNotice({ tone: 'warning', text: formatApiError(res.error, res.status) });
      return;
    }
    await loadAll();
    await queryClient.invalidateQueries({ queryKey: ['community-feed'] });
    setNotice({ tone: 'success', text: `Moved "${row.title}" to ${nextStatus}.` });
  }

  if (loading || (!dataLoaded && account?.status === 'CONTACTS_VERIFIED')) {
    return <div className="mf-card">Loading role calls…</div>;
  }
  if (!account || account.status !== 'CONTACTS_VERIFIED' || !account.ageEligible) {
    return (
      <div className="mf-card mf-stack" style={{ maxWidth: 640, margin: '0 auto' }}>
        <h1 className="mf-h1">Verify your account to draft role calls</h1>
        <Link href="/signup" className="mf-btn mf-btn-primary">Continue verification</Link>
      </div>
    );
  }
  if (projects.length === 0) {
    return (
      <div className="mf-card mf-stack" style={{ maxWidth: 640, margin: '2rem auto', textAlign: 'center' }}>
        <h1 className="mf-h1">Create a project first</h1>
        <p className="mf-lead">Redirecting to Projects — every role call belongs to a verified project.</p>
        <div>
          <Link href="/projects" className="mf-btn mf-btn-primary">Go to Projects <ArrowRight size={14} /></Link>
        </div>
      </div>
    );
  }

  return (
    <div style={{ maxWidth: 860, margin: '0 auto' }} className="mf-stack">
      <div className="mf-page-head">
        <div>
          <p className="mf-eyebrow">B05 · Opportunity Publishing</p>
          <h1 className="mf-h1">Role calls</h1>
          <p className="mf-lead">One focused step at a time: draft compensation details first, then review, publish, pause, or close.</p>
        </div>
        <div className="mf-row">
          <Link href="/opportunities?step=draft" className={`mf-btn mf-btn-sm ${resolved.step === 'draft' ? 'mf-btn-primary' : 'mf-btn-secondary'}`}>
            + New draft
          </Link>
          {rows.length > 0 && (
            <Link href="/opportunities?step=manage" className={`mf-btn mf-btn-sm ${resolved.step === 'manage' ? 'mf-btn-primary' : 'mf-btn-secondary'}`}>
              Manage ({rows.length})
            </Link>
          )}
        </div>
      </div>

      <Stepper steps={['1. Draft role call', '2. Review & publish']} currentIndex={resolved.step === 'draft' ? 0 : 1} />

      {notice && <Alert tone={notice.tone}>{notice.text}</Alert>}

      {resolved.step === 'draft' ? (
        <form className="mf-card mf-stack" onSubmit={handleCreate}>
          <h2 className="mf-h2" style={{ margin: 0 }}>Draft a role call</h2>
          <Field htmlFor="op-proj" label="Project">
            <select id="op-proj" className="mf-select" value={projectId} onChange={(e) => setProjectId(e.target.value)} required>
              {projects.map((p) => <option key={p.id} value={p.id}>{p.title} ({p.format})</option>)}
            </select>
          </Field>
          <Field htmlFor="op-craft" label="Film craft (55 roles)">
            <select id="op-craft" className="mf-select" value={craftId} onChange={(e) => setCraftId(e.target.value)}>
              {departments.map((d) => (
                <optgroup key={d.id} label={d.label.en}>
                  {crafts.filter((c) => c.department === d.id).map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
                </optgroup>
              ))}
            </select>
          </Field>
          <Field htmlFor="op-title" label="Call title">
            <input id="op-title" className="mf-input" placeholder="Director of Photography (Night Shoot)" value={title} onChange={(e) => setTitle(e.target.value)} required />
          </Field>
          <Field htmlFor="op-duties" label="Duties">
            <textarea id="op-duties" className="mf-textarea" value={duties} onChange={(e) => setDuties(e.target.value)} placeholder="Specific responsibilities and schedule expectations…" />
          </Field>
          <Field htmlFor="op-eng" label="Engagement type">
            <select id="op-eng" className="mf-select" value={engagementType} onChange={(e) => setEngagementType(e.target.value)}>
              <option value="FREELANCE">Freelance</option>
              <option value="CONTRACT">Contract</option>
              <option value="EMPLOYEE">Employee</option>
              <option value="INTERNSHIP">Internship</option>
              <option value="VOLUNTEER">Volunteer</option>
            </select>
          </Field>
          <div className="mf-card-subtle">
            <ToggleSwitch id="op-paid" checked={isPaid} onCheckedChange={setIsPaid} label={isPaid ? 'PAID role' : 'UNPAID role (labeled explicitly)'} />
          </div>
          {isPaid && (
            <div className="mf-stack-sm">
              <div className="mf-grid-3">
                <Field htmlFor="op-cur" label="Currency"><input id="op-cur" className="mf-input mf-mono" value={currency} onChange={(e) => setCurrency(e.target.value)} /></Field>
                <Field htmlFor="op-min" label="Min"><input id="op-min" type="number" className="mf-input" value={amountMin} onChange={(e) => setAmountMin(e.target.value)} /></Field>
                <Field htmlFor="op-max" label="Max"><input id="op-max" type="number" className="mf-input" value={amountMax} onChange={(e) => setAmountMax(e.target.value)} /></Field>
              </div>
              <div className="mf-grid-2">
                <Field htmlFor="op-basis" label="Pay basis">
                  <select id="op-basis" className="mf-select" value={payBasis} onChange={(e) => setPayBasis(e.target.value)}>
                    <option value="DAY">Per day</option>
                    <option value="HOUR">Per hour</option>
                    <option value="WEEK">Per week</option>
                    <option value="MONTH">Per month</option>
                    <option value="PROJECT">Per project</option>
                  </select>
                </Field>
                <Field htmlFor="op-period" label="Period (required for paid internship)">
                  <input id="op-period" className="mf-input" placeholder="3 months" value={compensationPeriod} onChange={(e) => setCompensationPeriod(e.target.value)} />
                </Field>
              </div>
            </div>
          )}
          <Field htmlFor="op-exp" label="Expenses note (optional)">
            <input id="op-exp" className="mf-input" placeholder="Meals & local transport covered" value={expensesNote} onChange={(e) => setExpensesNote(e.target.value)} />
          </Field>
          <div className="mf-row">
            <button type="submit" className="mf-btn mf-btn-primary" disabled={busy || !projectId}>
              <Megaphone size={16} /> Save draft role call
            </button>
          </div>
        </form>
      ) : (
        <div className="mf-stack">
          {rows.map((r) => (
            <article key={r.id} className="mf-card mf-stack-sm">
              <div className="mf-row-between" style={{ flexWrap: 'wrap', gap: '0.5rem' }}>
                <strong>{r.title}</strong>
                <div className="mf-row">
                  <Badge tone={r.payStatus === 'PAID' ? 'success' : 'warning'}>{r.payStatus} · {r.engagementType}</Badge>
                  <Badge tone={r.status === 'PUBLISHED' ? 'success' : r.status === 'CLOSED' ? 'danger' : 'info'}>{r.status} v{r.version}</Badge>
                </div>
              </div>
              <div className="mf-muted">{r.projectTitle} ({r.projectFormat}) · {r.region} · {r.language}</div>
              {r.payStatus === 'PAID' && (
                <div style={{ fontWeight: 600 }}>
                  {r.currency === 'INR' ? '₹' : `${r.currency} `}{new Intl.NumberFormat('en-IN').format(Number(r.amountMin ?? 0))}–{new Intl.NumberFormat('en-IN').format(Number(r.amountMax ?? 0))} per {r.payBasis?.toLowerCase()}
                  {r.compensationPeriod ? ` (${r.compensationPeriod})` : ''}
                </div>
              )}
              {r.expensesNote && <div className="mf-hint">Expenses: {r.expensesNote}</div>}
              <div className="mf-row" style={{ marginTop: '0.35rem', flexWrap: 'wrap' }}>
                <Link href={`/opportunities/${encodeURIComponent(r.id)}`} className="mf-btn mf-btn-ghost mf-btn-sm">View detail</Link>
                <Link href={`/assessments?opportunityId=${encodeURIComponent(r.id)}`} className="mf-btn mf-btn-ghost mf-btn-sm">+ Skill task</Link>
                {r.status === 'DRAFT' && (
                  <button type="button" className="mf-btn mf-btn-secondary mf-btn-sm" disabled={busy} onClick={() => void transition(r, 'REVIEW')}>
                    <Send size={13} /> Submit for review
                  </button>
                )}
                {(r.status === 'REVIEW' || r.status === 'PAUSED') && (
                  <button type="button" className="mf-btn mf-btn-primary mf-btn-sm" disabled={busy} onClick={() => void transition(r, 'PUBLISHED')}>
                    <Play size={13} /> Publish
                  </button>
                )}
                {r.status === 'PUBLISHED' && (
                  <button type="button" className="mf-btn mf-btn-secondary mf-btn-sm" disabled={busy} onClick={() => void transition(r, 'PAUSED')}>
                    <Pause size={13} /> Pause
                  </button>
                )}
                {(r.status === 'PUBLISHED' || r.status === 'PAUSED') && (
                  <button type="button" className="mf-btn mf-btn-danger mf-btn-sm" disabled={busy} onClick={() => void transition(r, 'CLOSED')}>
                    <XCircle size={13} /> Close
                  </button>
                )}
              </div>
              {!r.publisherVerified && r.status === 'REVIEW' && (
                <div className="mf-hint">Publishing requires reviewer-approved publisher identity + project evidence in <Link href="/reviews">/reviews</Link>.</div>
              )}
            </article>
          ))}
        </div>
      )}
    </div>
  );
}

export default function OpportunitiesPage() {
  return (
    <Suspense fallback={<div className="mf-card">Loading role calls…</div>}>
      <OpportunitiesContent />
    </Suspense>
  );
}
