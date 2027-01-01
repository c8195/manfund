'use client';

import { useCallback, useEffect, useState } from 'react';
import { apiGet, apiPost, formatApiError } from '../lib/api';
import { useAuth } from '../lib/auth-context';
import { useI18n, type Locale } from '../lib/i18n';
import { AccountHandlePicker, Alert, EmptyState, Field, Skeleton } from './ui';

interface Round { title: string; evaluatorId: string; optional: boolean; requiredTaskId?: string }
interface Plan { version: number; rounds: Round[]; closingAt?: string | null }
interface Agreement { revision: number; planVersion: number; rounds: Round[]; notice: string; history: Agreement[] }
interface Qualification { id: string; title: string; kind: string; craftId?: string; status: string; validUntil?: string }

const HIRING_COPY: Record<
  Locale,
  {
    interviewPlan: string;
    agreedPlan: string;
    reviewedQuals: string;
    evaluatorLabel: string;
    evaluatorHint: string;
  }
> = {
  en: {
    interviewPlan: 'Interview plan',
    agreedPlan: 'Agreed interview plan',
    reviewedQuals: 'Reviewed qualifications',
    evaluatorLabel: 'Evaluator account',
    evaluatorHint: 'Choose yourself or an active project coordinator.',
  },
  hi: {
    interviewPlan: 'साक्षात्कार योजना',
    agreedPlan: 'सहमत साक्षात्कार योजना',
    reviewedQuals: 'समीक्षित योग्यताएँ',
    evaluatorLabel: 'मूल्यांकनकर्ता खाता',
    evaluatorHint: 'स्वयं या सक्रिय प्रोजेक्ट समन्वयक चुनें।',
  },
  te: {
    interviewPlan: 'ఇంటర్వ్యూ ప్లాన్',
    agreedPlan: 'ఒప్పుకున్న ఇంటర్వ్యూ ప్లాన్',
    reviewedQuals: 'సమీక్షించిన అర్హతలు',
    evaluatorLabel: 'మూల్యాంకన ఖాతా',
    evaluatorHint: 'మిమ్మల్ని లేదా క్రియాశీల ప్రాజెక్ట్ కోఆర్డినేటర్‌ను ఎంచుకోండి.',
  },
  ta: {
    interviewPlan: 'நேர்காணல் திட்டம்',
    agreedPlan: 'ஒப்புக்கொண்ட நேர்காணல் திட்டம்',
    reviewedQuals: 'மதிப்பாய்வு செய்யப்பட்ட தகுதிகள்',
    evaluatorLabel: 'மதிப்பீட்டாளர் கணக்கு',
    evaluatorHint: 'உங்களையோ அல்லது செயலில் உள்ள திட்ட ஒருங்கிணைப்பாளரையோ தேர்ந்தெடுக்கவும்.',
  },
};

export function OpeningPlanEditor({
  opportunityId,
  editable,
  tasks = [],
}: {
  opportunityId: string;
  editable: boolean;
  tasks?: { id: string; title: string }[];
}) {
  const { account, handle } = useAuth();
  const { locale } = useI18n();
  const copy = HIRING_COPY[locale] ?? HIRING_COPY.en;
  const [plan, setPlan] = useState<Plan>({ version: 0, rounds: [] });
  const [rounds, setRounds] = useState<Round[]>([]);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [closing, setClosing] = useState('');
  const [loadingPlan, setLoadingPlan] = useState(true);

  useEffect(() => {
    let alive = true;
    setLoadingPlan(true);
    void apiGet<'hiring/plans', Plan>('hiring/plans', { opportunityId }).then((result) => {
      if (!alive) return;
      setLoadingPlan(false);
      if (result.ok) {
        setPlan(result.data);
        setRounds(result.data.rounds);
        if (result.data.closingAt) {
          const date = new Date(result.data.closingAt);
          setClosing(new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16));
        }
      }
    });
    return () => {
      alive = false;
    };
  }, [opportunityId]);

  if (!account) return null;
  const change = (index: number, patch: Partial<Round>) =>
    setRounds((previous) => previous.map((round, i) => (i === index ? { ...round, ...patch } : round)));

  async function save() {
    setBusy(true);
    const result = await apiPost<'hiring/plans', Plan>('hiring/plans', {
      opportunityId,
      expectedVersion: plan.version,
      rounds,
      closingAt: closing ? new Date(closing).toISOString() : null,
    });
    setBusy(false);
    if (result.ok) {
      setPlan(result.data);
      setMessage('Plan saved. Existing applicants keep their agreed version until you explicitly update it with a notice.');
    } else {
      setMessage(formatApiError(result.error, result.status));
    }
  }

  return (
    <section className="mf-card mf-stack">
      <h2 className="mf-h2">{copy.interviewPlan}</h2>
      <p>Version {plan.version || 'not yet configured'}. Submitted applications retain their agreed plan.</p>
      {message && <Alert tone="info">{message}</Alert>}
      {loadingPlan ? (
        <Skeleton count={2} />
      ) : editable ? (
        <>
          <Field htmlFor="opening-closing-time" label="Application closing time (your local time)">
            <input id="opening-closing-time" type="datetime-local" className="mf-input" value={closing} onChange={(event) => setClosing(event.target.value)} />
          </Field>
          {rounds.map((round, index) => (
            <fieldset key={index} className="mf-card-subtle mf-stack-sm">
              <legend>Round {index + 1}</legend>
              <Field htmlFor={`plan-title-${index}`} label="Interview title">
                <input id={`plan-title-${index}`} className="mf-input" value={round.title} maxLength={160} onChange={(event) => change(index, { title: event.target.value })} />
              </Field>
              <AccountHandlePicker
                id={`plan-evaluator-${index}`}
                label={copy.evaluatorLabel}
                hint={copy.evaluatorHint}
                value={round.evaluatorId || null}
                selectedLabel={
                  round.evaluatorId === account.accountId
                    ? (handle ? `@${handle}` : 'Owner (you)')
                    : undefined
                }
                onSelect={(acc) => change(index, { evaluatorId: acc?.accountId ?? account.accountId })}
              />
              <label>
                <input type="checkbox" checked={round.optional} onChange={(event) => change(index, { optional: event.target.checked })} /> Optional interview
              </label>
              <Field htmlFor={`plan-test-${index}`} label="Required submitted assessment">
                <select id={`plan-test-${index}`} className="mf-select" value={round.requiredTaskId ?? ''} onChange={(event) => change(index, { requiredTaskId: event.target.value || undefined })}>
                  <option value="">No additional assessment</option>
                  {tasks.map((task) => <option key={task.id} value={task.id}>{task.title}</option>)}
                </select>
              </Field>
              <button type="button" className="mf-btn mf-btn-secondary" disabled={busy} onClick={() => setRounds((previous) => previous.filter((_, i) => i !== index))}>
                Remove round {index + 1}
              </button>
            </fieldset>
          ))}
          <div className="mf-row">
            <button type="button" className="mf-btn mf-btn-secondary" disabled={busy || rounds.length >= 12} onClick={() => setRounds((previous) => [...previous, { title: '', evaluatorId: account.accountId, optional: false }])}>
              Add interview round
            </button>
            <button type="button" className="mf-btn mf-btn-primary" disabled={busy || !rounds.length} onClick={() => void save()}>
              Save opening plan
            </button>
          </div>
        </>
      ) : (
        <>
          <p>{plan.closingAt ? `Applications close ${new Date(plan.closingAt).toLocaleString()}` : 'No automatic closing time'}</p>
          <ol>{plan.rounds.map((round, i) => <li key={i}>{round.title}{round.optional ? ' (optional)' : ''}{round.requiredTaskId ? ' · submitted assessment required' : ''}</li>)}</ol>
        </>
      )}
    </section>
  );
}

export function ApplicationAgreement({
  applicationId,
  opportunityId,
  owner,
  onChoose,
}: {
  applicationId: string;
  opportunityId: string;
  owner: boolean;
  onChoose?: (round: number, title: string) => void;
}) {
  const { locale } = useI18n();
  const copy = HIRING_COPY[locale] ?? HIRING_COPY.en;
  const [agreement, setAgreement] = useState<Agreement | null>(null);
  const [latest, setLatest] = useState(0);
  const [notice, setNotice] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const result = await apiGet<'hiring/plans/agreement', Agreement>('hiring/plans/agreement', { applicationId });
    if (result.ok) setAgreement(result.data);
    else setMessage(formatApiError(result.error, result.status));
    if (owner) {
      const plan = await apiGet<'hiring/plans', Plan>('hiring/plans', { opportunityId });
      if (plan.ok) setLatest(plan.data.version);
    }
  }, [applicationId, opportunityId, owner]);

  useEffect(() => {
    void load();
  }, [load]);

  async function migrate() {
    if (!agreement) return;
    setBusy(true);
    const result = await apiPost('hiring/plans/migrate', {
      applicationId,
      expectedRevision: agreement.revision,
      planVersion: latest,
      notice,
    });
    setBusy(false);
    if (result.ok) {
      setNotice('');
      setMessage('Updated plan recorded and the applicant notified.');
      await load();
    } else {
      setMessage(formatApiError(result.error, result.status));
    }
  }

  return (
    <section className="mf-card-subtle mf-stack-sm">
      <h3 className="mf-h3">{copy.agreedPlan}</h3>
      {message && <Alert tone="info">{message}</Alert>}
      {agreement && (
        <>
          <p>Opening plan {agreement.planVersion || 'legacy'} · agreement revision {agreement.revision}</p>
          <ol>
            {agreement.rounds.map((round, i) => (
              <li key={i}>
                {round.title}{round.optional ? ' (optional)' : ''}
                {onChoose && (
                  <button type="button" className="mf-btn mf-btn-secondary mf-btn-sm" onClick={() => onChoose(i + 1, round.title)}>
                    Choose round {i + 1}
                  </button>
                )}
              </li>
            ))}
          </ol>
          <p>{agreement.notice}</p>
          {agreement.history.length > 1 && (
            <details>
              <summary>Agreement history</summary>
              {agreement.history.map((item) => <p key={item.revision}>Revision {item.revision} · {item.notice}</p>)}
            </details>
          )}
          {owner && latest > agreement.planVersion && (
            <>
              <Field htmlFor="plan-migration-notice" label="Explain the plan change to the applicant">
                <textarea id="plan-migration-notice" className="mf-textarea" maxLength={400} value={notice} onChange={(event) => setNotice(event.target.value)} />
              </Field>
              <button type="button" className="mf-btn mf-btn-secondary" disabled={busy || notice.trim().length < 5} onClick={() => void migrate()}>
                Apply opening plan {latest} and notify applicant
              </button>
            </>
          )}
        </>
      )}
    </section>
  );
}

export function QualificationsPanel() {
  const { locale } = useI18n();
  const copy = HIRING_COPY[locale] ?? HIRING_COPY.en;
  const [items, setItems] = useState<Qualification[]>([]);
  const [cases, setCases] = useState<Qualification[]>([]);
  const [title, setTitle] = useState('');
  const [kind, setKind] = useState('TRAINING');
  const [craft, setCraft] = useState('');
  const [caseId, setCaseId] = useState('');
  const [source, setSource] = useState('');
  const [until, setUntil] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const result = await apiGet<'hiring/qualifications', { qualifications: Qualification[] }>('hiring/qualifications');
    if (result.ok) setItems(result.data.qualifications);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function claim() {
    setBusy(true);
    const result = await apiPost('hiring/qualifications/claim', { title, kind, craftId: craft || undefined });
    setBusy(false);
    if (result.ok) {
      setTitle('');
      setMessage('Claim saved as self-reported. An independently assigned reviewer must verify it.');
      await load();
    } else {
      setMessage(formatApiError(result.error, result.status));
    }
  }

  async function reviewList() {
    setBusy(true);
    const result = await apiGet<'hiring/qualifications', { qualifications: Qualification[] }>('hiring/qualifications', { caseId });
    setBusy(false);
    if (result.ok) setCases(result.data.qualifications);
    else {
      setCases([]);
      setMessage(formatApiError(result.error, result.status));
    }
  }

  async function review(id: string, action: string) {
    setBusy(true);
    const result = await apiPost('hiring/qualifications/review', {
      qualificationId: id,
      caseId,
      action,
      sourceRef: source,
      validUntil: until ? new Date(until).toISOString() : undefined,
    });
    setBusy(false);
    if (result.ok) {
      setMessage('Review recorded.');
      await reviewList();
      await load();
    } else {
      setMessage(formatApiError(result.error, result.status));
    }
  }

  return (
    <section className="mf-card mf-stack">
      <h2 className="mf-h2">{copy.reviewedQuals}</h2>
      <p>Training claims remain separate from identity checks. Reusable assessment results apply only to their reviewed craft and validity period.</p>
      {message && <Alert tone="info">{message}</Alert>}
      {items.length === 0 ? (
        <EmptyState title="No qualification claims yet" body="Add a self-reported training or assessment claim below." />
      ) : (
        <ul>
          {items.map((item) => (
            <li key={item.id}>
              {item.title} · {item.kind} · {item.status}{item.validUntil ? ` · until ${new Date(item.validUntil).toLocaleDateString()}` : ''}
            </li>
          ))}
        </ul>
      )}
      <Field htmlFor="qualification-title" label="Qualification title">
        <input id="qualification-title" className="mf-input" maxLength={160} value={title} onChange={(event) => setTitle(event.target.value)} />
      </Field>
      <Field htmlFor="qualification-kind" label="Claim type">
        <select id="qualification-kind" className="mf-select" value={kind} onChange={(event) => setKind(event.target.value)}>
          <option value="TRAINING">Education or training</option>
          <option value="ASSESSMENT">Reusable craft assessment</option>
          <option value="IDENTITY">Identity evidence</option>
        </select>
      </Field>
      <Field htmlFor="qualification-craft" label="Craft catalogue ID (required for assessments)">
        <input id="qualification-craft" className="mf-input" value={craft} onChange={(event) => setCraft(event.target.value)} placeholder="cinematographer" />
      </Field>
      <button type="button" className="mf-btn mf-btn-primary" disabled={busy || !title.trim() || (kind === 'ASSESSMENT' && !craft.trim())} onClick={() => void claim()}>
        Save self-reported claim
      </button>
      <details>
        <summary>Assigned qualification review</summary>
        <div className="mf-stack-sm">
          <p>Review requires an active case assignment, current MFA, and an independent subject.</p>
          <Field htmlFor="qualification-case" label="Assigned case reference">
            <input id="qualification-case" className="mf-input" value={caseId} onChange={(event) => setCaseId(event.target.value)} />
          </Field>
          <button type="button" className="mf-btn mf-btn-secondary" disabled={busy || !caseId.trim()} onClick={() => void reviewList()}>
            Load assigned claims
          </button>
          <Field htmlFor="qualification-source" label="Opaque issuer or verification reference">
            <input id="qualification-source" className="mf-input" maxLength={200} value={source} onChange={(event) => setSource(event.target.value)} />
          </Field>
          <Field htmlFor="qualification-until" label="Verified until">
            <input id="qualification-until" type="datetime-local" className="mf-input" value={until} onChange={(event) => setUntil(event.target.value)} />
          </Field>
          {cases.map((item) => (
            <div key={item.id} className="mf-card-subtle">
              <p>{item.title} · {item.kind} · {item.status}</p>
              {item.status === 'SELF_REPORTED' && (
                <button type="button" className="mf-btn mf-btn-primary" disabled={busy || !source.trim() || !until} onClick={() => void review(item.id, 'APPROVE')}>
                  Verify qualification
                </button>
              )}
              {item.status === 'VERIFIED' && (
                <button type="button" className="mf-btn mf-btn-danger" disabled={busy} onClick={() => void review(item.id, 'REVOKE')}>
                  Revoke qualification
                </button>
              )}
            </div>
          ))}
        </div>
      </details>
    </section>
  );
}
