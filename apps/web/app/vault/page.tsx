'use client';

import { KeyRound, Lock, ShieldAlert, ShieldCheck, Trash2 } from 'lucide-react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useCallback, useEffect, useState, type FormEvent } from 'react';
import { Alert, Badge, Field, Stepper, ToggleSwitch } from '../../components/ui';
import { VaultB07Workspace } from '../../components/vault-b07-workspace';
import { apiFetch, formatApiError } from '../../lib/api';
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

interface VaultRow {
  id: string;
  projectId: string;
  projectTitle: string;
  projectFormat: string;
  status: string;
  storagePolicyOk: boolean;
  accessPolicyOk: boolean;
  candidateMemberCount: number;
  isOwner: boolean;
  version: number;
  grants: VaultGrant[];
}

function VaultContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const rawStep = searchParams.get('step');

  const [vaults, setVaults] = useState<VaultRow[]>([]);
  const [projects, setProjects] = useState<ProjectOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ tone: 'info' | 'success' | 'warning' | 'danger'; text: string } | null>(null);

  const [projectId, setProjectId] = useState('');
  const [storagePolicyOk, setStoragePolicyOk] = useState(true);
  const [accessPolicyOk, setAccessPolicyOk] = useState(true);

  const [grantVaultId, setGrantVaultId] = useState('');
  const [granteeId, setGranteeId] = useState('');
  const [scope, setScope] = useState('READ_METADATA');
  const [ttlMinutes, setTtlMinutes] = useState(60);

  const load = useCallback(async () => {
    setLoading(true);
    const [vRes, pRes] = await Promise.all([
      apiFetch<{ vaults: VaultRow[] }>('hiring/vault'),
      apiFetch<{ projects: ProjectOption[] }>('opportunities/projects'),
    ]);
    setLoading(false);
    if (vRes.ok) {
      const list = vRes.data.vaults ?? [];
      setVaults(list);
      const ready = list.filter((v) => v.isOwner && v.status === 'READY');
      setGrantVaultId((prev) => ready.some((v) => v.id === prev) ? prev : ready[0]?.id ?? '');
    } else {
      setNotice({ tone: 'warning', text: formatApiError(vRes.error, vRes.status) });
    }
    if (pRes.ok) {
      const projs = (pRes.data.projects ?? []).filter((p) => p.publisherVerified && p.evidenceStatus === 'APPROVED');
      setProjects(projs);
      setProjectId((prev) => (prev && projs.some((p) => p.id === prev) ? prev : projs[0]?.id ?? ''));
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const verifiedProjects = projects;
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

  async function handleCreateVault(e: FormEvent) {
    e.preventDefault();
    if (!projectId) return;
    setBusy(true);
    setNotice(null);
    const res = await apiFetch<VaultRow>('hiring/vault/create', {
      method: 'POST',
      body: { projectId, storagePolicyOk, accessPolicyOk },
    });
    setBusy(false);
    if (!res.ok) {
      setNotice({ tone: 'warning', text: formatApiError(res.error, res.status) });
      return;
    }
    setNotice(res.data.status === 'READY'
      ? { tone: 'success', text: 'Vault ready. No candidates have been added.' }
      : { tone: 'warning', text: res.data.status === 'PROVISIONING'
        ? 'Setup incomplete. Confirm both policies and retry for this project.'
        : 'Vault suspended. Access grants are disabled.' });
    await load();
    router.replace('/vault?step=manage');
  }

  async function handleGrant(e: FormEvent) {
    e.preventDefault();
    if (!grantVaultId || !granteeId.trim()) return;
    setBusy(true);
    setNotice(null);
    const res = await apiFetch('hiring/vault/grant', {
      method: 'POST',
      body: { vaultId: grantVaultId, granteeId: granteeId.trim(), scope, ttlMinutes: Number(ttlMinutes) },
    });
    setBusy(false);
    if (!res.ok) {
      setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) });
      return;
    }
    setGranteeId('');
    setNotice({ tone: 'success', text: 'Temporary non-candidate grant issued.' });
    await load();
    router.replace('/vault?step=manage');
  }

  async function handleRevoke(grantId: string) {
    setBusy(true);
    setNotice(null);
    const res = await apiFetch('hiring/vault/revoke', {
      method: 'POST',
      body: { grantId },
    });
    setBusy(false);
    if (!res.ok) {
      setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) });
      return;
    }
    setNotice({ tone: 'success', text: 'Temporary access grant revoked immediately.' });
    await load();
  }

  return (
    <div style={{ maxWidth: 920, margin: '0 auto' }} className="mf-stack">
      <div className="mf-row-between" style={{ flexWrap: 'wrap', gap: '0.6rem' }}>
        <div>
          <p className="mf-eyebrow">B06 · Confidential storage boundary</p>
          <h1 className="mf-h1">Studio Vault</h1>
          <p className="mf-lead">Owner-only Vault creation gated by step-up MFA and verified project evidence. Zero candidate membership is granted during B06.</p>
        </div>
        <Link href="/settings/security" className="mf-btn mf-btn-secondary mf-btn-sm">
          <KeyRound size={14} /> Security &amp; MFA
        </Link>
      </div>

      {notice && <Alert tone={notice.tone}>{notice.text}</Alert>}

      <Alert tone="info">
        <ShieldAlert size={16} style={{ verticalAlign: '-3px', marginRight: 6 }} />
        Active applicants are strictly blocked from receiving Vault grants (<code>NO_CANDIDATE_VAULT_MEMBERSHIP</code>).
      </Alert>

      {loading ? (
        <div className="mf-card">Loading vaults…</div>
      ) : step === 'locked' ? (
        <section className="mf-card mf-stack" style={{ textAlign: 'center', padding: '2rem' }}>
          <Lock size={28} color="#a6540d" style={{ margin: '0 auto' }} />
          <h2 className="mf-h2" style={{ margin: 0 }}>Verify a project first to unlock Studio Vault</h2>
          <p className="mf-muted">You can still recruit and publish role calls without a Vault once your project is approved in /reviews.</p>
          <div className="mf-row" style={{ justifyContent: 'center' }}>
            <Link href="/projects" className="mf-btn mf-btn-primary mf-btn-sm">Open Projects</Link>
            <Link href="/reviews" className="mf-btn mf-btn-secondary mf-btn-sm">Open Reviews</Link>
          </div>
        </section>
      ) : (
        <div className="mf-stack">
          <Stepper steps={['1. Create Vault', '2. Manage Vaults', '3. Temporary Grants']} currentIndex={step === 'create' ? 0 : step === 'manage' ? 1 : 2} />

          <div className="mf-row" style={{ flexWrap: 'wrap' }}>
            {verifiedProjects.length > 0 && (
              <Link href="/vault?step=create" className={`mf-btn mf-btn-sm ${step === 'create' ? 'mf-btn-primary' : 'mf-btn-secondary'}`}>
                Create Vault
              </Link>
            )}
            {vaults.length > 0 && (
              <Link href="/vault?step=manage" className={`mf-btn mf-btn-sm ${step === 'manage' ? 'mf-btn-primary' : 'mf-btn-secondary'}`}>
                Manage ({vaults.length})
              </Link>
            )}
            {readyOwned.length > 0 ? (
              <Link href="/vault?step=grants" className={`mf-btn mf-btn-sm ${step === 'grants' ? 'mf-btn-primary' : 'mf-btn-secondary'}`}>
                Issue grant
              </Link>
            ) : (
              <span className="mf-btn mf-btn-secondary mf-btn-sm" aria-disabled="true" style={{ opacity: 0.55, cursor: 'not-allowed' }}>
                <Lock size={13} /> Issue grant (ready Vault required)
              </span>
            )}
          </div>

          {step === 'create' && (
            <section className="mf-card mf-stack">
              <h2 className="mf-h2" style={{ margin: 0 }}><Lock size={17} style={{ verticalAlign: '-3px' }} /> Create owner-only Vault</h2>
              <form onSubmit={handleCreateVault} className="mf-stack">
                <Field htmlFor="vault-project" label="Verified project">
                  <select id="vault-project" className="mf-select" value={projectId} onChange={(e) => setProjectId(e.target.value)}>
                    {verifiedProjects.map((p) => (
                      <option key={p.id} value={p.id}>{p.title} ({p.format})</option>
                    ))}
                  </select>
                </Field>
                <div className="mf-grid-2">
                  <ToggleSwitch id="vault-storage-ok" label="Storage policy check verified" checked={storagePolicyOk} onCheckedChange={setStoragePolicyOk} />
                  <ToggleSwitch id="vault-access-ok" label="Access policy check verified" checked={accessPolicyOk} onCheckedChange={setAccessPolicyOk} />
                </div>
                <div>
                  <button type="submit" className="mf-btn mf-btn-primary mf-btn-sm" disabled={busy || !projectId}>
                    Create or retry Vault (MFA required)
                  </button>
                </div>
              </form>
            </section>
          )}

          {step === 'manage' && (
            <section className="mf-card mf-stack">
              <h2 className="mf-h2" style={{ margin: 0 }}>Your Vaults &amp; active grants</h2>
              <div className="mf-stack">
                {vaults.map((v) => (
                  <div key={v.id} className="mf-card-subtle mf-stack-sm">
                    <div className="mf-row-between" style={{ flexWrap: 'wrap', gap: '0.5rem' }}>
                      <div>
                        <strong>{v.projectTitle}</strong> <span className="mf-hint">({v.projectFormat})</span>
                        <div className="mf-hint">Vault ID: <code>{v.id}</code></div>
                      </div>
                      <div className="mf-row">
                        <Badge tone={v.status === 'READY' ? 'success' : 'warning'}>{v.status}</Badge>
                        <Badge tone="info"><ShieldCheck size={12} /> Candidate members: {v.candidateMemberCount}</Badge>
                      </div>
                    </div>
                    {v.grants.length > 0 && (
                      <div className="mf-stack-sm">
                        {v.grants.map((g) => (
                          <div key={g.id} className="mf-row-between" style={{ padding: '0.4rem 0.6rem', background: '#fff', borderRadius: 8, border: '1px solid var(--mf-border)' }}>
                            <div>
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
                    {v.status === 'READY' && (
                      <VaultB07Workspace vaultId={v.id} projectId={v.projectId} isOwner={v.isOwner} />
                    )}
                  </div>
                ))}
              </div>
            </section>
          )}

          {step === 'grants' && (
            <section className="mf-card mf-stack">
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
                  <Field htmlFor="grant-grantee" label="Grantee account UUID" hint="Must not be an active applicant on this project.">
                    <input id="grant-grantee" className="mf-input" value={granteeId} onChange={(e) => setGranteeId(e.target.value)} placeholder="00000000-0000-4000-8000-000000000000" required />
                  </Field>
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
      )}
    </div>
  );
}

export default function VaultPage() {
  return (
    <Suspense fallback={<div className="mf-card">Loading vaults…</div>}>
      <VaultContent />
    </Suspense>
  );
}
