'use client';

import { useQuery, useQueryClient } from '@tanstack/react-query';
import { KeyRound, Lock, ShieldAlert, ShieldCheck, Trash2 } from 'lucide-react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { DisabledReason } from '../../components/tooltip';
import { AccountHandlePicker, Alert, Badge, ErrorBoundary, Field, Skeleton, Stepper } from '../../components/ui';
import { VaultB07Workspace } from '../../components/vault-b07-workspace';
import { apiGet, apiPost, formatApiError } from '../../lib/api';
import { useAuth } from '../../lib/auth-context';
import { useI18n, type Locale } from '../../lib/i18n';
import {
  beginVaultProvisioningAttempt,
  clearStoredVaultAttempt,
  getPendingVaultAttempt,
  getProvisioningChecksViewState,
  isUncertainVaultAttemptResult,
  loadStoredVaultAttempts,
  persistVaultAttempt,
  settleVaultProvisioningAttempt,
  type ProvisioningChecksStatus,
  type VaultAttemptMap,
  type VaultAttemptMode,
} from '../../lib/vault-provisioning';
import { resolveVaultStep } from '../../lib/workflow-machine';

interface ProjectOption {
  id: string;
  title: string;
  format: string;
  publisherVerified: boolean;
  evidenceStatus: string;
}

interface VaultGrant {
  id: string;
  granteeId: string;
  scope: string;
  expiresAt: number;
  revokedAt: number | null;
  isCandidateMembership: boolean;
}

interface ProvisioningCheckRow {
  id: string;
  checkKind: string;
  status: string;
  evidenceDetail: string;
  probedAt: string;
}

interface VaultRow {
  id: string;
  projectId: string;
  projectTitle: string;
  projectFormat: string;
  status: string;
  storagePolicyOk: boolean;
  accessPolicyOk: boolean;
  lastFailureReason?: string | null;
  lastStorageProbeAt?: string | null;
  lastAccessProbeAt?: string | null;
  lastAttemptId?: string | null;
  attemptId?: string | null;
  replayed?: boolean;
  recheck?: boolean;
  provisioningChecks?: ProvisioningCheckRow[] | null;
  provisioningChecksStatus?: ProvisioningChecksStatus;
  provisioningChecksError?: string | null;
  candidateMemberCount: number;
  isOwner: boolean;
  version: number;
  grants: VaultGrant[];
}

const VAULT_COPY: Record<
  Locale,
  {
    granteeLabel: string;
    granteeHint: string;
    grantDisabledReason: string;
  }
> = {
  en: {
    granteeLabel: 'Grantee creator @handle',
    granteeHint: 'Must not be an active applicant on this project.',
    grantDisabledReason: 'Create and verify an owner Vault in READY status before issuing temporary grants.',
  },
  hi: {
    granteeLabel: 'प्राप्तकर्ता क्रिएटर @हैंडल',
    granteeHint: 'इस प्रोजेक्ट का सक्रिय आवेदक नहीं होना चाहिए।',
    grantDisabledReason: 'अस्थायी अनुदान जारी करने से पहले READY स्थिति वाला स्वामी वॉल्ट बनाएँ।',
  },
  te: {
    granteeLabel: 'అనుమతి పొందే క్రియేటర్ @హ్యాండిల్',
    granteeHint: 'ఈ ప్రాజెక్ట్‌కు క్రియాశీల దరఖాస్తుదారు కాకూడదు.',
    grantDisabledReason: 'తాత్కాలిక అనుమతులు జారీ చేయడానికి ముందు READY స్థితిలో ఉన్న యజమాని వాల్ట్‌ను సృష్టించండి.',
  },
  ta: {
    granteeLabel: 'அனுமதி பெறும் படைப்பாளர் @பெயர்',
    granteeHint: 'இந்தத் திட்டத்தில் செயலில் உள்ள விண்ணப்பதாரராக இருக்கக்கூடாது.',
    grantDisabledReason: 'தற்காலிக அனுமதிகளை வழங்கும் முன் READY நிலையில் உள்ள உரிமையாளர் வால்ட்டை உருவாக்கவும்.',
  },
};

function VaultContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const rawStep = searchParams.get('step');
  const requestedProjectId = searchParams.get('project') ?? '';
  const isSebLaunch = searchParams.get('seb') === '1';
  const { account } = useAuth();
  const { locale, t } = useI18n();
  const copy = VAULT_COPY[locale] ?? VAULT_COPY.en;
  const queryClient = useQueryClient();
  const accountId = account?.accountId ?? 'anon';

  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const [notice, setNotice] = useState<{ tone: 'info' | 'success' | 'warning' | 'danger'; text: string } | null>(null);
  const [attempts, setAttempts] = useState<VaultAttemptMap>({});
  const attemptsRef = useRef<VaultAttemptMap>({});
  const activeAccountRef = useRef(accountId);

  function commitAttempts(next: VaultAttemptMap) {
    attemptsRef.current = next;
    setAttempts(next);
  }

  function browserSessionStorage(): Storage | null {
    try {
      return typeof window !== 'undefined' ? window.sessionStorage : null;
    } catch {
      return null;
    }
  }

  const [projectId, setProjectId] = useState('');

  const [grantVaultId, setGrantVaultId] = useState('');
  const [granteeId, setGranteeId] = useState('');
  const [scope, setScope] = useState('READ_METADATA');
  const [ttlMinutes, setTtlMinutes] = useState(60);

  const vaultQuery = useQuery({
    queryKey: ['vault-workspace', accountId],
    queryFn: async () => {
      const [vRes, pRes] = await Promise.all([
        apiGet<'hiring/vault', { vaults: VaultRow[]; provisioningChecksStatus?: ProvisioningChecksStatus; provisioningChecksError?: string | null }>('hiring/vault'),
        apiGet<'opportunities/projects', { projects: ProjectOption[] }>('opportunities/projects'),
      ]);
      return {
        vaults: vRes.ok ? (vRes.data.vaults ?? []) : [],
        projects: pRes.ok ? (pRes.data.projects ?? []).filter((p) => p.publisherVerified && p.evidenceStatus === 'APPROVED') : [],
        warning: vRes.ok ? null : formatApiError(vRes.error, vRes.status),
        checksUnavailable: vRes.ok && vRes.data.provisioningChecksStatus === 'unavailable',
      };
    },
  });

  const loading = vaultQuery.isLoading;
  const vaults = vaultQuery.data?.vaults ?? [];
  const verifiedProjects = vaultQuery.data?.projects ?? [];
  const checksUnavailable = vaultQuery.data?.checksUnavailable ?? false;
  const knownProjectIdsKey = useMemo(() => {
    const ids = new Set<string>();
    for (const p of verifiedProjects) if (p.id) ids.add(p.id);
    for (const v of vaults) if (v.isOwner && v.projectId) ids.add(v.projectId);
    return [...ids].sort().join(',');
  }, [verifiedProjects, vaults]);

  useEffect(() => {
    const accountChanged = activeAccountRef.current !== accountId;
    activeAccountRef.current = accountId;
    const ids = knownProjectIdsKey ? knownProjectIdsKey.split(',') : [];
    const loaded = loadStoredVaultAttempts(browserSessionStorage(), accountId, ids);
    if (accountChanged) {
      busyRef.current = false;
      setBusy(false);
      commitAttempts(loaded);
      return;
    }
    if (Object.keys(loaded).length > 0) {
      const merged: Record<string, (typeof loaded)[string]> = { ...attemptsRef.current };
      let changed = false;
      for (const [k, v] of Object.entries(loaded)) {
        if (!merged[k]) {
          merged[k] = v;
          changed = true;
        }
      }
      if (changed) commitAttempts(Object.freeze(merged));
    }
  }, [accountId, knownProjectIdsKey]);

  useEffect(() => {
    const ready = vaults.filter((v) => v.isOwner && v.status === 'READY');
    setGrantVaultId((prev) => (ready.some((v) => v.id === prev) ? prev : ready[0]?.id ?? ''));
  }, [vaults]);

  useEffect(() => {
    setProjectId((prev) => {
      if (requestedProjectId && verifiedProjects.some((p) => p.id === requestedProjectId)) {
        return requestedProjectId;
      }
      return prev && verifiedProjects.some((p) => p.id === prev) ? prev : verifiedProjects[0]?.id ?? '';
    });
  }, [verifiedProjects, requestedProjectId]);

  useEffect(() => {
    if (vaultQuery.data?.warning) {
      setNotice({ tone: 'warning', text: vaultQuery.data.warning });
    }
  }, [vaultQuery.data?.warning]);

  const ownedVaults = vaults.filter((v) => v.isOwner);
  const readyOwned = ownedVaults.filter((v) => v.status === 'READY');
  const grantedVaults = vaults.filter((v) => !v.isOwner);

  const { step, redirectUrl } = loading
    ? { step: 'manage' as const, redirectUrl: null }
    : resolveVaultStep(rawStep, {
        verifiedProjectCount: verifiedProjects.length,
        ownedVaultCount: ownedVaults.length,
        readyOwnedCount: readyOwned.length,
        grantedVaultCount: grantedVaults.length,
      });

  useEffect(() => {
    if (!loading && redirectUrl) {
      router.replace(redirectUrl);
    }
  }, [loading, redirectUrl, router]);

  async function executeVaultAttempt(
    targetProjectId: string,
    opts: { mode: VaultAttemptMode; deliberateRecheck: boolean },
  ) {
    if (!targetProjectId || busy || busyRef.current) return;
    const begun = beginVaultProvisioningAttempt({
      attempts: attemptsRef.current,
      accountId,
      projectId: targetProjectId,
      mode: opts.mode,
      deliberateRecheck: opts.deliberateRecheck,
    });
    const reqAccountId = accountId;
    busyRef.current = true;
    commitAttempts(begun.nextAttempts);
    // Persist as uncertain BEFORE sending so a reload, unmount, or account switch
    // during an in-flight hang still carries the exact same attemptId on retry.
    persistVaultAttempt(browserSessionStorage(), { ...begun.attempt, uncertain: true });
    setBusy(true);
    setNotice(null);
    const res = await apiPost<'hiring/vault/create', VaultRow>('hiring/vault/create', begun.payload);
    if (activeAccountRef.current !== reqAccountId) {
      if (res.ok || !isUncertainVaultAttemptResult(res)) {
        clearStoredVaultAttempt(browserSessionStorage(), reqAccountId, targetProjectId, begun.attempt.attemptId);
      }
      return;
    }
    busyRef.current = false;
    setBusy(false);
    const errText = res.ok ? null : formatApiError(res.error, res.status);
    const settled = settleVaultProvisioningAttempt({
      attempts: attemptsRef.current,
      attempt: begun.attempt,
      result: res,
      errorText: errText,
    });
    commitAttempts(settled.nextAttempts);
    if (settled.outcome === 'stale') return;
    if (settled.outcome === 'uncertain' && settled.retainedAttempt) {
      persistVaultAttempt(browserSessionStorage(), settled.retainedAttempt);
      setNotice({
        tone: 'warning',
        text: `${errText ?? 'Request outcome is uncertain.'} Keeping attempt ID ${settled.retainedAttempt.attemptId.slice(0, 8)}… for safe retry (no duplicate probe rows).`,
      });
      return;
    }
    clearStoredVaultAttempt(browserSessionStorage(), reqAccountId, targetProjectId, begun.attempt.attemptId);
    if (!res.ok) {
      setNotice({ tone: 'warning', text: errText ?? 'Vault provisioning failed.' });
      return;
    }
    const probesPassed = Boolean(res.data.storagePolicyOk && res.data.accessPolicyOk && !res.data.lastFailureReason);
    setNotice(res.data.status === 'READY'
      ? (probesPassed
        ? {
          tone: 'success',
          text: res.data.replayed
            ? 'Replayed prior Vault provisioning attempt. Vault is READY with no duplicate probe rows.'
            : 'Server storage and RLS checks passed. Vault is READY with zero candidates added.',
        }
        : {
          tone: 'warning',
          text: `Recheck reported a probe failure (${res.data.lastFailureReason ?? 'server probe failed'}). Vault remains READY; resolve the failed check before relying on it.`,
        })
      : {
        tone: res.data.status === 'SUSPENDED' ? 'danger' : 'warning',
        text: res.data.status === 'PROVISIONING'
          ? `Provisioning checks incomplete (${res.data.lastFailureReason ?? 'server probe pending'}). Offer issuance stays blocked until server checks pass.`
          : `Vault suspended (${res.data.lastFailureReason ?? 'server probe failed'}). Active grants and previews were revoked; run a passing server probe recheck to restore READY.`,
      });
    await queryClient.invalidateQueries({ queryKey: ['vault-workspace', reqAccountId] });
    router.replace('/vault?step=manage');
  }

  async function handleCreateVault(e: FormEvent) {
    e.preventDefault();
    await executeVaultAttempt(projectId, { mode: 'create', deliberateRecheck: false });
  }

  const createPendingAttempt = getPendingVaultAttempt(attempts, accountId, projectId);

  async function handleGrant(e: FormEvent) {
    e.preventDefault();
    if (!grantVaultId || !granteeId.trim()) return;
    setBusy(true);
    setNotice(null);
    const res = await apiPost('hiring/vault/grant', {
      vaultId: grantVaultId,
      granteeId: granteeId.trim(),
      scope,
      ttlMinutes: Number(ttlMinutes),
    });
    setBusy(false);
    if (!res.ok) {
      setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) });
      return;
    }
    setGranteeId('');
    setNotice({ tone: 'success', text: 'Temporary non-candidate grant issued.' });
    await queryClient.invalidateQueries({ queryKey: ['vault-workspace', accountId] });
    router.replace('/vault?step=manage');
  }

  async function handleRevoke(grantId: string) {
    setBusy(true);
    setNotice(null);
    const res = await apiPost('hiring/vault/revoke', { grantId });
    setBusy(false);
    if (!res.ok) {
      setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) });
      return;
    }
    setNotice({ tone: 'success', text: 'Temporary access grant revoked immediately.' });
    await queryClient.invalidateQueries({ queryKey: ['vault-workspace', accountId] });
  }

  return (
    <div style={{ maxWidth: 1220, margin: '0 auto' }} className="mf-stack">
      <header className="mf-atelier-header">
        <div>
          <p className="mf-atelier-kicker">
            <span className="mf-atelier-kicker-dot" aria-hidden="true" />
            <span>07 · B06 Confidential Storage Boundary</span>
          </p>
          <h1 className="mf-atelier-title">
            {t('vaultTitle')}{' '}
            <span className="mf-atelier-title-accent">Clearances</span>
          </h1>
          <p className="mf-lead" style={{ marginTop: '0.45rem' }}>{t('vaultSubtitle')}</p>
        </div>
        <div className="mf-row" style={{ flexWrap: 'wrap' }}>
          <span className="mf-atelier-meta-pill">{readyOwned.length} ready · {grantedVaults.length} shared</span>
          <Link href="/settings/security" className="mf-btn mf-btn-secondary mf-btn-sm">
            <KeyRound size={14} /> Security &amp; MFA
          </Link>
        </div>
      </header>

      {notice && <Alert tone={notice.tone}>{notice.text}</Alert>}

      {isSebLaunch && !loading && (
        <Alert tone={readyOwned.length > 0 ? 'success' : 'info'}>
          <Lock size={15} style={{ verticalAlign: '-2px', marginRight: 6 }} />
          {readyOwned.length > 0
            ? 'Opened in Safe Exam Browser launch mode. Confidential previews still require server-side SEB header attestation.'
            : 'Safe Exam Browser launch requires project owner or active crew membership. Temporary metadata grants remain read-only.'}
        </Alert>
      )}

      <Alert tone="info">
        <ShieldAlert size={16} style={{ verticalAlign: '-3px', marginRight: 6 }} />
        Active applicants are strictly blocked from receiving Vault grants (<code>NO_CANDIDATE_VAULT_MEMBERSHIP</code>).
      </Alert>

      {loading ? (
        <div className="mf-atelier-card">
          <Skeleton count={4} label={t('loading')} />
        </div>
      ) : step === 'locked' ? (
        <section className="mf-atelier-card mf-stack" style={{ textAlign: 'center', padding: '2.5rem 1.75rem' }}>
          <Lock size={28} color="var(--mf-primary)" style={{ margin: '0 auto' }} />
          <h2 className="mf-atelier-serif" style={{ margin: 0, fontSize: '1.75rem' }}>Verify a project first to unlock Studio Vault</h2>
          <p className="mf-muted" style={{ maxWidth: '54ch', margin: '0 auto' }}>You can still recruit and publish role calls without a Vault once your project is approved in /reviews.</p>
          <div className="mf-row" style={{ justifyContent: 'center', flexWrap: 'wrap' }}>
            <Link href="/projects" className="mf-btn mf-btn-primary mf-btn-sm">Open Projects</Link>
            <Link href="/reviews" className="mf-btn mf-btn-secondary mf-btn-sm">Open Reviews</Link>
          </div>
        </section>
      ) : (
        <div className="mf-stack">
          <Stepper steps={['Create Vault', 'Manage Vaults', 'Temporary Grants']} currentIndex={step === 'create' ? 0 : step === 'manage' ? 1 : 2} />

          <div className="mf-atelier-tab-bar" role="navigation" aria-label="Vault sections">
            {verifiedProjects.length > 0 && (
              <Link href="/vault?step=create" className={`mf-btn mf-btn-sm ${step === 'create' ? 'mf-btn-primary' : 'mf-btn-ghost'}`}>
                Create Vault
              </Link>
            )}
            {vaults.length > 0 && (
              <Link href="/vault?step=manage" className={`mf-btn mf-btn-sm ${step === 'manage' ? 'mf-btn-primary' : 'mf-btn-ghost'}`}>
                Manage ({vaults.length})
              </Link>
            )}
            {readyOwned.length > 0 ? (
              <Link href="/vault?step=grants" className={`mf-btn mf-btn-sm ${step === 'grants' ? 'mf-btn-primary' : 'mf-btn-ghost'}`}>
                Issue grant
              </Link>
            ) : (
              <DisabledReason disabled reason={copy.grantDisabledReason}>
                <span className="mf-btn mf-btn-ghost mf-btn-sm" aria-disabled="true" style={{ opacity: 0.55, cursor: 'not-allowed' }}>
                  <Lock size={13} /> Issue grant (ready Vault required)
                </span>
              </DisabledReason>
            )}
          </div>

          <div className="mf-atelier-split-7-5">
            <div className="mf-stack">
          {step === 'create' && (
            <section className="mf-atelier-card mf-stack">
              <h2 className="mf-h2" style={{ margin: 0 }}><Lock size={17} style={{ verticalAlign: '-3px', marginRight: 6 }} />Create owner-only Vault</h2>
              <form onSubmit={handleCreateVault} className="mf-stack">
                <Field htmlFor="vault-project" label="Verified project">
                  <select id="vault-project" className="mf-select" value={projectId} onChange={(e) => setProjectId(e.target.value)}>
                    {verifiedProjects.map((p) => (
                      <option key={p.id} value={p.id}>{p.title} ({p.format})</option>
                    ))}
                  </select>
                </Field>
                {createPendingAttempt?.uncertain && (
                  <Alert tone="warning">
                    Previous attempt outcome was uncertain. Retrying will reuse attempt ID{' '}
                    <code>{createPendingAttempt.attemptId.slice(0, 8)}…</code> to prevent duplicate probe rows.
                  </Alert>
                )}
                <Alert tone="info">
                  Readiness is enforced strictly by server-side probes: private storage reachability and active PostgreSQL <code>FORCE ROW LEVEL SECURITY</code> policies on Vault tables. Owners cannot self-certify readiness with client checkboxes.
                </Alert>
                <div className="mf-row" style={{ flexWrap: 'wrap', gap: '0.5rem' }}>
                  <button type="submit" className="mf-btn mf-btn-primary mf-btn-sm" disabled={busy || !projectId}>
                    {createPendingAttempt?.uncertain
                      ? 'Retry pending attempt (MFA required)'
                      : 'Run server checks & provision Vault (MFA required)'}
                  </button>
                  {createPendingAttempt?.uncertain && (
                    <button
                      type="button"
                      className="mf-btn mf-btn-secondary mf-btn-sm"
                      disabled={busy || !projectId}
                      onClick={() => void executeVaultAttempt(projectId, { mode: 'recheck', deliberateRecheck: true })}
                    >
                      Start fresh recheck (new attempt)
                    </button>
                  )}
                </div>
              </form>
            </section>
          )}

          {step === 'manage' && (
            <section className="mf-atelier-card mf-stack">
              <div className="mf-row-between" style={{ flexWrap: 'wrap', gap: '0.5rem' }}>
                <h2 className="mf-h2" style={{ margin: 0 }}>Your Vaults &amp; active grants</h2>
                <span className="mf-atelier-mono" style={{ fontSize: '0.72rem', color: 'var(--mf-info)' }}>
                  {readyOwned.length} ready owned · {vaults.length} total
                </span>
              </div>
              {checksUnavailable && (
                <Alert tone="warning">
                  Provisioning check history is temporarily unavailable. This does not mean server checks never ran.
                </Alert>
              )}
              <div className="mf-stack">
                {vaults.map((v) => {
                  const isRequested = Boolean(requestedProjectId && v.projectId === requestedProjectId);
                  const checksState = getProvisioningChecksViewState(v);
                  const pendingForProject = v.isOwner ? getPendingVaultAttempt(attempts, accountId, v.projectId) : null;
                  return (
                  <div
                    key={v.id}
                    className="mf-card-subtle mf-stack-sm"
                    style={isRequested ? { borderColor: 'var(--mf-primary)', borderWidth: 1.5 } : undefined}
                  >
                    <div className="mf-row-between" style={{ flexWrap: 'wrap', gap: '0.5rem' }}>
                      <div>
                        <strong className="mf-atelier-serif" style={{ fontSize: '1.35rem', color: 'var(--mf-ink)' }}>{v.projectTitle}</strong>{' '}
                        <span className="mf-hint">({v.projectFormat})</span>{' '}
                        {isRequested && <Badge tone="info">Selected</Badge>}
                        <div className="mf-hint">Vault ID: <code>{v.id}</code></div>
                      </div>
                      <div className="mf-row" style={{ flexWrap: 'wrap' }}>
                        <Badge tone={v.status === 'READY' ? 'success' : v.status === 'SUSPENDED' ? 'danger' : 'warning'}>{v.status}</Badge>
                        <Badge tone={v.storagePolicyOk ? 'success' : 'danger'}>Storage: {v.storagePolicyOk ? 'PASS' : 'PENDING/FAIL'}</Badge>
                        <Badge tone={v.accessPolicyOk ? 'success' : 'danger'}>RLS: {v.accessPolicyOk ? 'PASS' : 'PENDING/FAIL'}</Badge>
                        <Badge tone="info"><ShieldCheck size={12} /> Candidate members: {v.candidateMemberCount}</Badge>
                      </div>
                    </div>
                    {v.status === 'SUSPENDED' && (
                      <Alert tone="danger">
                        Vault is suspended. Active temporary grants and document previews were revoked fail-closed. Resolve the failed check and run a passing server probe recheck to restore <strong>READY</strong>.
                      </Alert>
                    )}
                    {v.lastFailureReason && (
                      <Alert tone="warning">Last provisioning check failure: <code>{v.lastFailureReason}</code></Alert>
                    )}
                    {checksState === 'unavailable' && (
                      <Alert tone="warning">
                        Server probe history: <strong>unavailable</strong> (query failed — not empty history).
                      </Alert>
                    )}
                    {checksState === 'never_checked' && (
                      <div className="mf-hint" style={{ fontSize: '0.8rem' }}>
                        Server probe history: never checked yet.
                      </div>
                    )}
                    {checksState === 'available' && Array.isArray(v.provisioningChecks) && (
                      <div className="mf-hint" style={{ fontSize: '0.8rem' }}>
                        Latest server probes:{' '}
                        {v.provisioningChecks.slice(0, 2).map((chk) => `${chk.checkKind}: ${chk.status}`).join(' · ')}
                      </div>
                    )}
                    {v.isOwner && (
                      <div className="mf-row" style={{ flexWrap: 'wrap', gap: '0.5rem' }}>
                        {pendingForProject?.uncertain ? (
                          <>
                            <button
                              type="button"
                              className="mf-btn mf-btn-primary mf-btn-sm"
                              disabled={busy}
                              onClick={() => void executeVaultAttempt(v.projectId, { mode: pendingForProject.mode, deliberateRecheck: false })}
                            >
                              Retry pending attempt ({pendingForProject.attemptId.slice(0, 8)}…)
                            </button>
                            <button
                              type="button"
                              className="mf-btn mf-btn-secondary mf-btn-sm"
                              disabled={busy}
                              onClick={() => void executeVaultAttempt(v.projectId, { mode: 'recheck', deliberateRecheck: true })}
                            >
                              Start fresh recheck (new attempt)
                            </button>
                          </>
                        ) : (
                          <button
                            type="button"
                            className="mf-btn mf-btn-secondary mf-btn-sm"
                            disabled={busy}
                            onClick={() => void executeVaultAttempt(v.projectId, { mode: 'recheck', deliberateRecheck: true })}
                          >
                            {v.status === 'SUSPENDED' ? 'Recheck server probes (restore READY)' : 'Recheck server probes'}
                          </button>
                        )}
                      </div>
                    )}
                    {v.grants.length > 0 && (
                      <div className="mf-stack-sm">
                        {v.grants.map((g) => (
                          <div key={g.id} className="mf-atelier-doc-row">
                            <div style={{ minWidth: 0 }}>
                              <strong>{g.scope}</strong> · <code style={{ fontSize: '0.8rem' }}>{g.granteeId.slice(0, 12)}…</code>
                              <span className="mf-hint"> · {g.revokedAt ? 'Revoked' : `Expires ${new Date(g.expiresAt).toLocaleString()}`}</span>
                            </div>
                            {v.isOwner && !g.revokedAt && (
                              <button type="button" className="mf-btn mf-btn-danger mf-btn-sm" disabled={busy} onClick={() => void handleRevoke(g.id)}>
                                <Trash2 size={13} /> Revoke
                              </button>
                            )}
                          </div>
                        ))}
                      </div>
                    )}
                    {v.status === 'READY' && v.isOwner && (
                      <div className="mf-atelier-doc-row">
                        <div style={{ minWidth: 0 }}>
                          <div style={{ fontWeight: 600, fontSize: '0.86rem' }}>
                            <Lock size={13} style={{ verticalAlign: '-2px', marginRight: 5 }} />
                            Lockdown Browser (.seb)
                          </div>
                          <div className="mf-hint" style={{ fontSize: '0.78rem' }}>
                            Download the signed project config and open it with Safe Exam Browser to unlock protected previews.
                          </div>
                        </div>
                        <div className="mf-row" style={{ gap: '0.45rem', flexWrap: 'wrap' }}>
                          <a
                            href={`/api/proxy/engagements/seb/config?projectId=${encodeURIComponent(v.projectId)}`}
                            className="mf-btn mf-btn-secondary mf-btn-sm"
                            download
                          >
                            Download .seb
                          </a>
                          <a
                            href={`/vault?step=manage&project=${encodeURIComponent(v.projectId)}&seb=1`}
                            className="mf-btn mf-btn-primary mf-btn-sm"
                          >
                            SEB Launch View
                          </a>
                        </div>
                      </div>
                    )}
                    {!v.isOwner && (
                      <Alert tone="info">
                        Temporary non-candidate grant (read-only metadata view). Full Vault workspace tools and Safe Exam Browser (.seb) lockdown launches require project owner or active crew membership.
                      </Alert>
                    )}
                  </div>
                  );
                })}
              </div>
            </section>
          )}

          {step === 'grants' && (
            <section className="mf-atelier-card mf-stack">
              <h2 className="mf-h2" style={{ margin: 0 }}>Issue temporary non-candidate grant</h2>
              <form onSubmit={handleGrant} className="mf-stack">
                <div className="mf-grid-2">
                  <Field htmlFor="grant-vault" label="Vault">
                    <select id="grant-vault" className="mf-select" value={grantVaultId} onChange={(e) => setGrantVaultId(e.target.value)}>
                      {readyOwned.map((v) => <option key={v.id} value={v.id}>{v.projectTitle}</option>)}
                    </select>
                  </Field>
                  <Field htmlFor="grant-scope" label="Least-privilege scope">
                    <select id="grant-scope" className="mf-select" value={scope} onChange={(e) => setScope(e.target.value)}>
                      <option value="READ_METADATA">READ_METADATA</option>
                      <option value="REVIEW_ASSETS">REVIEW_ASSETS</option>
                      <option value="MANAGE_CREW">MANAGE_CREW</option>
                    </select>
                  </Field>
                </div>
                <div className="mf-grid-2">
                  <AccountHandlePicker
                    id="grant-grantee"
                    label={copy.granteeLabel}
                    hint={copy.granteeHint}
                    value={granteeId || null}
                    onSelect={(acc) => setGranteeId(acc?.accountId ?? '')}
                    excludeAccountIds={account ? [account.accountId] : undefined}
                  />
                  <Field htmlFor="grant-ttl" label="Expiry (minutes, max 10080)">
                    <input id="grant-ttl" type="number" min={1} max={10080} className="mf-input" value={ttlMinutes} onChange={(e) => setTtlMinutes(Number(e.target.value))} />
                  </Field>
                </div>
                <div>
                  <button type="submit" className="mf-btn mf-btn-secondary mf-btn-sm" disabled={busy || !granteeId.trim()}>
                    Grant temporary access (MFA required)
                  </button>
                </div>
              </form>
            </section>
          )}
            </div>

            {/* Right: Obsidian Security Posture Aside (live data only) */}
            <aside className="mf-atelier-sticky mf-obsidian-card mf-stack" aria-label="Vault security posture">
              <div className="mf-row-between" style={{ gap: '0.5rem', flexWrap: 'wrap' }}>
                <span className="mf-atelier-mono" style={{ fontSize: '0.68rem', letterSpacing: '0.12em', textTransform: 'uppercase', color: '#e58d6b' }}>
                  Security Posture
                </span>
                <span className="mf-atelier-pill-tag">
                  {readyOwned.length > 0 ? 'Vault Ready' : 'Locked / Setup'}
                </span>
              </div>
              <h2 className="mf-atelier-serif" style={{ margin: 0, fontSize: '1.6rem', color: '#f4efe8' }}>
                Clearances &amp; Probe State
              </h2>
              <div className="mf-atelier-obs-panel mf-row-between" style={{ gap: '0.75rem' }}>
                <div>
                  <div style={{ fontSize: '0.86rem', fontWeight: 600, color: '#f4efe8' }}>Owned READY Vaults</div>
                  <div className="mf-atelier-mono" style={{ fontSize: '0.7rem', color: 'rgba(244,239,232,0.58)' }}>
                    Server storage + RLS enforced
                  </div>
                </div>
                <span className="mf-atelier-serif" style={{ fontSize: '1.65rem', color: '#9db8d6' }}>{readyOwned.length}</span>
              </div>
              <div className="mf-atelier-obs-panel mf-row-between" style={{ gap: '0.75rem' }}>
                <div>
                  <div style={{ fontSize: '0.86rem', fontWeight: 600, color: '#f4efe8' }}>Shared Clearances</div>
                  <div className="mf-atelier-mono" style={{ fontSize: '0.7rem', color: 'rgba(244,239,232,0.58)' }}>
                    Temporary read-only grants
                  </div>
                </div>
                <span className="mf-atelier-serif" style={{ fontSize: '1.65rem', color: '#f4efe8' }}>{grantedVaults.length}</span>
              </div>
              <div className="mf-atelier-obs-panel mf-stack-sm" style={{ gap: '0.45rem' }}>
                <div className="mf-atelier-mono" style={{ fontSize: '0.66rem', textTransform: 'uppercase', letterSpacing: '0.08em', color: 'rgba(244,239,232,0.55)' }}>
                  Fail-Closed Rules
                </div>
                <p className="mf-obsidian-muted" style={{ margin: 0, fontSize: '0.82rem', lineHeight: 1.5 }}>
                  Probe failures suspend access and revoke previews until a passing recheck restores <code>READY</code>. Active applicants are blocked from Vault grants.
                </p>
                <div className="mf-row" style={{ flexWrap: 'wrap', paddingTop: '0.25rem' }}>
                  <Link href="/reviews" className="mf-atelier-pill-tag" data-accent="copper" style={{ textDecoration: 'none' }}>
                    Reviewer Queue →
                  </Link>
                  <Link href="/settings/security" className="mf-atelier-pill-tag" style={{ textDecoration: 'none' }}>
                    MFA &amp; Sessions →
                  </Link>
                </div>
              </div>
            </aside>
          </div>

          {step === 'manage' && readyOwned.map((v) => (
            <section key={`workspace-${v.id}`} className="mf-stack-sm" aria-label={`Vault workspace for ${v.projectTitle}`}>
              <div className="mf-row-between" style={{ flexWrap: 'wrap', gap: '0.5rem' }}>
                <h2 className="mf-h2" style={{ margin: 0 }}>
                  {v.projectTitle} — Studio Vault Workspace
                </h2>
                <span className="mf-atelier-meta-pill">READY · Full width</span>
              </div>
              <ErrorBoundary>
                <VaultB07Workspace vaultId={v.id} projectId={v.projectId} isOwner={v.isOwner} />
              </ErrorBoundary>
            </section>
          ))}
        </div>
      )}
    </div>
  );
}

export default function VaultPage() {
  return (
    <Suspense fallback={<div className="mf-card"><Skeleton count={3} /></div>}>
      <VaultContent />
    </Suspense>
  );
}
