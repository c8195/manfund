'use client';

import { ArrowLeft, ArrowRight, CheckCircle2, Search } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { Alert, Badge, Field, Stepper, ToggleSwitch } from '../../components/ui';
import { apiFetch, formatApiError } from '../../lib/api';
import { useAuth } from '../../lib/auth-context';
import { useI18n } from '../../lib/i18n';
import { getOnboardingStep } from '../../lib/onboarding-machine';

interface CraftNode {
  id: string;
  department: string;
  label: string;
  localizedLabels: { en: string; te: string; hi: string };
  aliases: string[];
}

interface DepartmentDef {
  id: string;
  label: { en: string; te: string; hi: string };
}

interface ResumePayload {
  craftId?: string | null;
  languages?: string[];
  goals?: string[];
  skippedSteps?: string[];
  completedSteps?: string[];
}

const STEPS = ['Primary Craft', 'Languages', 'Creative Goals', 'Credits', 'Reserve Handle'];

export default function OnboardingPage() {
  const { account, loading, refresh, handle: accountHandle } = useAuth();
  const router = useRouter();
  const { locale } = useI18n();

  const [departments, setDepartments] = useState<DepartmentDef[]>([]);
  const [crafts, setCrafts] = useState<CraftNode[]>([]);
  const [deptFilter, setDeptFilter] = useState('');
  const [craftQuery, setCraftQuery] = useState('');

  const [step, setStep] = useState(0);
  const [craftId, setCraftId] = useState('');
  const [languages, setLanguages] = useState('');
  const [goals, setGoals] = useState('');
  const [skipCredits, setSkipCredits] = useState(true);
  const [handle, setHandle] = useState('');
  const [reservedHandle, setReservedHandle] = useState<string | null>(null);

  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ tone: 'info' | 'success' | 'warning' | 'danger'; text: string } | null>(null);

  useEffect(() => {
    void apiFetch<{ departments: DepartmentDef[]; crafts: CraftNode[] }>('profile/taxonomy').then((res) => {
      if (res.ok && res.data.crafts) {
        setDepartments(res.data.departments);
        setCrafts(res.data.crafts);
      }
    });
  }, []);

  useEffect(() => {
    if (!account || account.status !== 'CONTACTS_VERIFIED' || !account.ageEligible) return;
    void apiFetch<ResumePayload>('profile/onboarding/resume').then((res) => {
      if (!res.ok) return;
      setStep(getOnboardingStep(res.data));
      if (res.data.craftId) setCraftId(res.data.craftId);
      if (res.data.languages?.length) setLanguages(res.data.languages.join(', '));
      if (res.data.goals?.length) setGoals(res.data.goals.join(', '));
      if (res.data.skippedSteps?.includes('credits')) setSkipCredits(true);
    });
  }, [account]);

  useEffect(() => {
    if (accountHandle) {
      setReservedHandle(accountHandle);
      router.replace('/profile/edit');
    }
  }, [accountHandle, router]);

  const filteredCrafts = crafts.filter((c) => {
    if (deptFilter && c.department !== deptFilter) return false;
    const q = craftQuery.trim().toLowerCase();
    if (!q) return true;
    return (
      c.id.includes(q) ||
      c.label.toLowerCase().includes(q) ||
      c.aliases.some((a) => a.toLowerCase().includes(q)) ||
      Object.values(c.localizedLabels).some((l) => l.toLowerCase().includes(q))
    );
  });

  async function saveStep(payload: { step: string; data?: Record<string, unknown>; skip?: boolean }, nextStep: number) {
    setBusy(true);
    setNotice(null);
    const res = await apiFetch('profile/onboarding/step', { method: 'POST', body: payload });
    setBusy(false);
    if (!res.ok) {
      setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) });
      return;
    }
    setNotice({ tone: 'success', text: 'Saved. You can safely close or refresh and resume later.' });
    setStep(nextStep);
  }

  async function handleReserve() {
    setBusy(true);
    setNotice(null);
    const res = await apiFetch<{ handle?: string; status?: string }>('profile/handles/reserve', {
      method: 'POST',
      body: { handle: handle.trim() },
    });
    setBusy(false);
    if (!res.ok) {
      const code = res.data?.status ?? res.error;
      if (code === 'ACCOUNT_ALREADY_HAS_HANDLE') {
        const current = await refresh();
        if (current?.hasHandle || current?.handle) { router.replace('/profile/edit'); return; }
      }
      setNotice({ tone: 'danger', text: formatApiError(code, res.status) });
      return;
    }
    setReservedHandle(res.data.handle ?? handle.trim().toLowerCase());
    await refresh();
    router.replace('/profile/edit');
    setNotice({ tone: 'success', text: `Handle @${res.data.handle} reserved! Continue to build your creator profile.` });
  }

  if (loading) return <div className="mf-card">Loading onboarding…</div>;

  if (!account || account.status !== 'CONTACTS_VERIFIED' || !account.ageEligible) {
    return (
      <div className="mf-card mf-stack" style={{ maxWidth: 640, margin: '0 auto' }}>
        <h1 className="mf-h1">Complete verification first</h1>
        <p className="mf-lead">Onboarding requires a verified email, mobile OTP, and 18+ consent.</p>
        <div className="mf-row">
          <Link href="/signup" className="mf-btn mf-btn-primary">Continue signup <ArrowRight size={15} /></Link>
        </div>
      </div>
    );
  }

  const selectedCraft = crafts.find((c) => c.id === craftId);

  return (
    <div style={{ maxWidth: 880, margin: '0 auto' }}>
      <div className="mf-page-head">
        <div>
          <p className="mf-eyebrow">Guided Setup</p>
          <h1 className="mf-h1">Onboarding</h1>
          <p className="mf-lead">Pick your primary film craft from 11 departments (55 roles), languages, goals, and your unique public handle.</p>
        </div>
        {reservedHandle && <Badge tone="success">@{reservedHandle}</Badge>}
      </div>

      <Stepper steps={STEPS} currentIndex={reservedHandle && step === 4 ? 5 : step} />
      {notice && <Alert tone={notice.tone}>{notice.text}</Alert>}

      {step === 0 && (
        <div className="mf-card mf-stack">
          <div className="mf-card-head">
            <div>
              <h2 className="mf-h2">Choose your primary craft</h2>
              <p className="mf-muted" style={{ margin: 0 }}>Search across all {departments.length || 11} departments and {crafts.length || 55} roles (try DP, gaffer, foley, VFX).</p>
            </div>
            {selectedCraft && <Badge tone="info">{selectedCraft.localizedLabels[locale] ?? selectedCraft.label}</Badge>}
          </div>

          <div className="mf-grid-2">
            <Field htmlFor="ob-dept" label="Department filter">
              <select id="ob-dept" className="mf-select" value={deptFilter} onChange={(e) => setDeptFilter(e.target.value)}>
                <option value="">All departments ({crafts.length || 55} roles)</option>
                {departments.map((d) => (
                  <option key={d.id} value={d.id}>{d.label[locale] ?? d.label.en}</option>
                ))}
              </select>
            </Field>
            <Field htmlFor="ob-search" label="Search role or alias">
              <div style={{ position: 'relative' }}>
                <Search size={16} style={{ position: 'absolute', left: 10, top: 12, color: '#5a6d69' }} />
                <input
                  id="ob-search"
                  className="mf-input"
                  style={{ paddingLeft: 34 }}
                  placeholder="DP, gaffer, colorist, foley…"
                  value={craftQuery}
                  onChange={(e) => setCraftQuery(e.target.value)}
                />
              </div>
            </Field>
          </div>

          <div className="mf-row" style={{ maxHeight: 280, overflowY: 'auto', padding: '0.25rem 0' }}>
            {filteredCrafts.map((c) => (
              <button
                key={c.id}
                type="button"
                className="mf-chip-btn"
                data-selected={craftId === c.id}
                data-craft-id={c.id}
                onClick={() => setCraftId(c.id)}
              >
                {c.localizedLabels[locale] ?? c.label}
              </button>
            ))}
            {filteredCrafts.length === 0 && <span className="mf-muted">No matching film roles found.</span>}
          </div>

          <div className="mf-row-between">
            <span className="mf-muted">Selected ID: <code className="mf-mono">{craftId}</code></span>
            <button type="button" className="mf-btn mf-btn-primary" disabled={busy || !craftId} onClick={() => saveStep({ step: 'craft', data: { craftId } }, 1)}>
              Save &amp; continue <ArrowRight size={16} />
            </button>
          </div>
        </div>
      )}

      {step === 1 && (
        <div className="mf-card mf-stack">
          <h2 className="mf-h2">Working languages</h2>
          <Field htmlFor="ob-lang" label="Languages (comma-separated)" hint="Example: Telugu, English, Hindi, Tamil">
            <input id="ob-lang" className="mf-input" value={languages} onChange={(e) => setLanguages(e.target.value)} />
          </Field>
          <div className="mf-row-between">
            <button type="button" className="mf-btn mf-btn-secondary" onClick={() => setStep(0)}>
              <ArrowLeft size={15} /> Back
            </button>
            <button type="button" className="mf-btn mf-btn-secondary" disabled={busy} onClick={() => saveStep({step:'languages',skip:true}, 2)}>Skip for now</button>
            <button
              type="button"
              className="mf-btn mf-btn-primary"
              disabled={busy}
              onClick={() => saveStep({ step: 'languages', data: { languages: languages.split(',').map((s) => s.trim()).filter(Boolean) } }, 2)}
            >
              Save &amp; continue <ArrowRight size={16} />
            </button>
          </div>
        </div>
      )}

      {step === 2 && (
        <div className="mf-card mf-stack">
          <h2 className="mf-h2">Creative goals</h2>
          <Field htmlFor="ob-goals" label="Goals (comma-separated)" hint="Example: Narrative features, documentary sound, indie shorts">
            <input id="ob-goals" className="mf-input" value={goals} onChange={(e) => setGoals(e.target.value)} />
          </Field>
          <div className="mf-row-between">
            <button type="button" className="mf-btn mf-btn-secondary" onClick={() => setStep(1)}>
              <ArrowLeft size={15} /> Back
            </button>
            <button type="button" className="mf-btn mf-btn-secondary" disabled={busy} onClick={() => saveStep({step:'goals',skip:true}, 3)}>Skip for now</button>
            <button
              type="button"
              className="mf-btn mf-btn-primary"
              disabled={busy}
              onClick={() => saveStep({ step: 'goals', data: { goals: goals.split(',').map((s) => s.trim()).filter(Boolean) } }, 3)}
            >
              Save &amp; continue <ArrowRight size={16} />
            </button>
          </div>
        </div>
      )}

      {step === 3 && (
        <div className="mf-card mf-stack">
          <h2 className="mf-h2">Prior credits (optional)</h2>
          <p className="mf-muted" style={{ margin: 0 }}>Full verified filmography credits (`MF-026`/`MF-027`) are scheduled after the B04 pilot. You can skip this step now and add portfolio examples right away.</p>
          <div className="mf-card-subtle">
            <ToggleSwitch
              id="ob-skip-credits"
              checked={skipCredits}
              onCheckedChange={setSkipCredits}
              label="Skip credits for now"
              hint="You can return later without losing onboarding progress."
            />
          </div>
          <div className="mf-row-between">
            <button type="button" className="mf-btn mf-btn-secondary" onClick={() => setStep(2)}>
              <ArrowLeft size={15} /> Back
            </button>
            <button
              type="button"
              className="mf-btn mf-btn-primary"
              disabled={busy}
              onClick={() => saveStep({ step: 'credits', skip: skipCredits }, 4)}
            >
              Save &amp; continue <ArrowRight size={16} />
            </button>
          </div>
        </div>
      )}

      {step === 4 && (
        <div className="mf-card mf-stack">
          <h2 className="mf-h2">Reserve your unique handle</h2>
          <p className="mf-muted" style={{ margin: 0 }}>Your handle powers your public URL (`/u/your-handle`). Canonical lowercase, 3–30 chars, 30-day rename cooldown after reservation.</p>

          {reservedHandle ? (
            <div className="mf-card-subtle mf-row-between">
              <div className="mf-row">
                <CheckCircle2 size={22} color="#0f6b53" />
                <div>
                  <strong>@{reservedHandle}</strong>
                  <div className="mf-muted">Handle reserved and locked to your account.</div>
                </div>
              </div>
              <Link href="/profile/edit" className="mf-btn mf-btn-primary">
                Build your profile <ArrowRight size={16} />
              </Link>
            </div>
          ) : (
            <Field htmlFor="ob-handle" label="Canonical handle" hint="Example: CinemaCraft → cinemacraft">
              <div className="mf-row">
                <input
                  id="ob-handle"
                  className="mf-input mf-mono"
                  style={{ flex: 1 }}
                  value={handle}
                  placeholder="priyadp"
                  onChange={(e) => setHandle(e.target.value)}
                />
                <button type="button" className="mf-btn mf-btn-primary" disabled={busy || !handle.trim()} onClick={handleReserve}>
                  Reserve handle
                </button>
              </div>
            </Field>
          )}

          <div className="mf-row-between">
            <button type="button" className="mf-btn mf-btn-secondary" onClick={() => setStep(3)}>
              <ArrowLeft size={15} /> Back
            </button>
            {reservedHandle && (
              <Link href="/profile/edit" className="mf-btn mf-btn-ghost">Open Profile Editor</Link>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
