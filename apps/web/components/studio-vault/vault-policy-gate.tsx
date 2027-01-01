'use client';

import { CheckCircle2, Download, ExternalLink, Lock, ShieldAlert, ShieldCheck, Trash2 } from 'lucide-react';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Alert, Badge, Field } from '../ui';
import { apiGet, apiPost, formatApiError } from '../../lib/api';

interface PolicyStatus {
  projectId: string;
  isOwner: boolean;
  viewerHandle: string;
  policy: {
    strictLockdownRequired: boolean;
    allowDownloads: boolean;
    allowPrint: boolean;
    allowClipboard: boolean;
    watermarkIncludeHandle: boolean;
    watermarkIncludeLogo: boolean;
    maxSessionMinutes: number;
    nsfwAutoFreeze: boolean;
    policyVersion: string;
  };
  consented: boolean;
  consentedAt?: string | null;
  uploadFrozen: boolean;
  uploadFreezeReason?: string | null;
  lockdown: {
    allowedConfidential: boolean;
    sessionMode: string;
    reason: string;
    syntheticOverrideActive: boolean;
    alternative?: string | null;
    device?: { platform?: string; sebSupported?: boolean; alternative?: string | null };
  };
}

interface LockdownSessionRow {
  id: string;
  viewerHandle: string;
  sessionMode: string;
  sebVerified: boolean;
  devicePlatform: string;
  startedAt: string;
  lastHeartbeatAt: string;
  expiresAt: string;
  revokedAt?: string | null;
  revokeReason?: string;
}

export function VaultPolicyGate({ projectId, isOwner }: { projectId: string; isOwner: boolean }) {
  const [status, setStatus] = useState<PolicyStatus | null>(null);
  const [sessions, setSessions] = useState<LockdownSessionRow[]>([]);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ tone: 'info' | 'success' | 'warning' | 'danger'; text: string } | null>(null);
  const [launchInfo, setLaunchInfo] = useState<{ launchUri: string | null; configKey: string | null; expiresAt: string } | null>(null);

  const [dosCheck, setDosCheck] = useState(false);
  const [wmCheck, setWmCheck] = useState(false);
  const [noCapCheck, setNoCapCheck] = useState(false);

  const [strictMode, setStrictMode] = useState(true);
  const [autoFreeze, setAutoFreeze] = useState(true);
  const [maxMinutes, setMaxMinutes] = useState(120);

  const load = useCallback(async () => {
    const [pRes, sRes] = await Promise.all([
      apiGet<'engagements/vault/policy', PolicyStatus>('engagements/vault/policy', { projectId }),
      apiGet<'engagements/vault/sessions', { sessions: LockdownSessionRow[] }>('engagements/vault/sessions', { projectId }),
    ]);
    if (pRes.ok) {
      setStatus(pRes.data);
      setStrictMode(Boolean(pRes.data.policy.strictLockdownRequired));
      setAutoFreeze(Boolean(pRes.data.policy.nsfwAutoFreeze));
      setMaxMinutes(Number(pRes.data.policy.maxSessionMinutes || 120));
    } else {
      setNotice({ tone: 'danger', text: `Could not load Vault policy: ${formatApiError(pRes.error, pRes.status)}` });
    }
    if (sRes.ok) {
      setSessions(sRes.data.sessions ?? []);
    } else if (pRes.ok) {
      setNotice({ tone: 'warning', text: `Could not load active sessions: ${formatApiError(sRes.error, sRes.status)}` });
    }
  }, [projectId]);

  async function launchSebSigned() {
    setBusy(true);
    setNotice(null);
    const res = await apiPost<'engagements/seb/handoff', { launchUri?: string | null; configKey?: string; expiresAt: string }>('engagements/seb/handoff', {
      projectId,
      purpose: 'VAULT_PREVIEW',
      ttlSeconds: 180,
    });
    setBusy(false);
    if (!res.ok) {
      setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) });
      return;
    }
    setLaunchInfo({
      launchUri: res.data.launchUri ?? null,
      configKey: res.data.configKey ?? null,
      expiresAt: res.data.expiresAt,
    });
    if (res.data.launchUri && typeof window !== 'undefined') {
      window.location.assign(res.data.launchUri);
      setNotice({ tone: 'success', text: `Signed Safe Exam Browser launch ready (expires ${new Date(res.data.expiresAt).toLocaleTimeString()}).` });
    } else {
      setNotice({ tone: 'warning', text: 'Download the .seb config file below to open this Vault inside Safe Exam Browser.' });
    }
  }

  useEffect(() => {
    void load();
  }, [load]);

  async function submitConsent(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setNotice(null);
    const res = await apiPost('engagements/vault/policy/consent', {
      projectId,
      policyVersion: status?.policy.policyVersion ?? '2026-12-sv1',
      dosAndDontsAccepted: dosCheck,
      watermarkNoticeAccepted: wmCheck,
      noCapturePledge: noCapCheck,
    });
    setBusy(false);
    if (!res.ok) {
      setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) });
      return;
    }
    setNotice({ tone: 'success', text: 'Pre-entry confidentiality consent recorded.' });
    await load();
  }

  async function saveDlpPolicy(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setNotice(null);
    const res = await apiPost('engagements/vault/policy', {
      projectId,
      strictLockdownRequired: strictMode,
      maxSessionMinutes: maxMinutes,
      nsfwAutoFreeze: autoFreeze,
      watermarkIncludeHandle: true,
      watermarkIncludeLogo: true,
    });
    setBusy(false);
    if (!res.ok) {
      setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) });
      return;
    }
    setNotice({ tone: 'success', text: 'DLP policy saved. Downloads, printing, and clipboard remain disabled.' });
    await load();
  }

  async function startSession() {
    setBusy(true);
    setNotice(null);
    const res = await apiPost('engagements/vault/sessions/start', { projectId });
    setBusy(false);
    if (!res.ok) {
      setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) });
      return;
    }
    setNotice({ tone: 'success', text: 'Vault lockdown session started and synced.' });
    await load();
  }

  async function revokeSession(sessionId: string) {
    setBusy(true);
    setNotice(null);
    const res = await apiPost('engagements/vault/sessions/revoke', { sessionId, reason: 'Revoked from Vault policy panel' });
    setBusy(false);
    if (!res.ok) {
      setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) });
      return;
    }
    setNotice({ tone: 'success', text: 'Session revoked immediately.' });
    await load();
  }

  return (
    <div className="mf-stack">
      {notice && <Alert tone={notice.tone}>{notice.text}</Alert>}

      {status && (
        <div className="mf-card-subtle mf-stack-sm">
          <div className="mf-row-between" style={{ flexWrap: 'wrap', gap: '0.5rem' }}>
            <h3 className="mf-h3" style={{ margin: 0 }}>
              <Lock size={15} style={{ verticalAlign: '-2px', marginRight: 6 }} />
              Two-Mode Lockdown Status
            </h3>
            <div className="mf-row" style={{ flexWrap: 'wrap' }}>
              <Badge tone={status.lockdown.sessionMode === 'SEB_LOCKDOWN' ? 'success' : status.lockdown.syntheticOverrideActive ? 'warning' : 'info'}>
                {status.lockdown.sessionMode}
              </Badge>
              <Badge tone={status.consented ? 'success' : 'warning'}>
                {status.consented ? 'Consent Recorded' : 'Consent Pending'}
              </Badge>
              {status.uploadFrozen && <Badge tone="danger">Uploads Frozen (Review Pending)</Badge>}
            </div>
          </div>
          <p className="mf-muted" style={{ margin: 0, fontSize: '0.9rem' }}>
            Viewer watermark identity: <code>{status.viewerHandle}</code> + opaque trace ID + centered MAN-FUND logo (zero email/phone/IP/govt ID printed).
          </p>
          {status.lockdown.alternative && (
            <Alert tone="warning">{status.lockdown.alternative}</Alert>
          )}
          <div className="mf-row" style={{ flexWrap: 'wrap', gap: '0.4rem' }}>
            <a
              href={`/api/proxy/engagements/seb/config?projectId=${encodeURIComponent(projectId)}`}
              className="mf-btn mf-btn-secondary mf-btn-sm"
              download
            >
              <Download size={13} /> Download .seb Config
            </a>
            {status.lockdown.device?.sebSupported !== false && (
              <button
                type="button"
                className="mf-btn mf-btn-primary mf-btn-sm"
                disabled={busy}
                onClick={() => void launchSebSigned()}
              >
                <ExternalLink size={13} /> Launch Safe Exam Browser
              </button>
            )}
          </div>
          {launchInfo && (
            <div className="mf-hint" style={{ fontSize: '0.8rem' }}>
              Signed launch link prepared (expires {new Date(launchInfo.expiresAt).toLocaleTimeString()}).
              {launchInfo.configKey && (
                <> Bind locally with <code>MANFUND_LOCKDOWN_CONFIG_KEY={launchInfo.configKey.slice(0, 16)}…</code> or run <code>.\tools\start-seb-studio.ps1 -ProjectId {projectId}</code>.</>
              )}
              {launchInfo.launchUri && (
                <> · <a href={launchInfo.launchUri} style={{ color: 'var(--mf-primary)', textDecoration: 'underline' }}>Retry SEB launch</a></>
              )}
            </div>
          )}
          {status.uploadFrozen && (
            <Alert tone="danger">
              <ShieldAlert size={14} style={{ verticalAlign: '-2px', marginRight: 4 }} />
              {status.uploadFreezeReason || 'Uploads temporarily frozen pending human review.'}
            </Alert>
          )}
        </div>
      )}

      {!status?.consented && (
        <form onSubmit={submitConsent} className="mf-card-subtle mf-stack-sm">
          <h3 className="mf-h3" style={{ margin: 0 }}>Pre-Entry Do&apos;s &amp; Don&apos;ts Gate</h3>
          <ul className="mf-muted" style={{ margin: 0, paddingLeft: '1.25rem', fontSize: '0.88rem' }}>
            <li><strong>DO:</strong> Use approved Safe Exam Browser (Windows/macOS/iOS) for confidential scripts, PDFs, videos, and receipts.</li>
            <li><strong>DO:</strong> Report suspected leaks immediately with the visible opaque trace alias.</li>
            <li><strong>DON&apos;T:</strong> Screenshot, screen-record, photograph with another device, copy, print, or upload explicit/unlawful material.</li>
          </ul>
          <label className="mf-row" style={{ fontSize: '0.88rem' }}>
            <input type="checkbox" checked={dosCheck} onChange={(e) => setDosCheck(e.target.checked)} required />
            I accept the Studio Vault Do&apos;s &amp; Don&apos;ts policy.
          </label>
          <label className="mf-row" style={{ fontSize: '0.88rem' }}>
            <input type="checkbox" checked={wmCheck} onChange={(e) => setWmCheck(e.target.checked)} required />
            I understand previews display my opaque trace alias, @handle, and MAN-FUND logo.
          </label>
          <label className="mf-row" style={{ fontSize: '0.88rem' }}>
            <input type="checkbox" checked={noCapCheck} onChange={(e) => setNoCapCheck(e.target.checked)} required />
            I pledge not to copy, download, or capture protected content.
          </label>
          <div>
            <button type="submit" className="mf-btn mf-btn-primary mf-btn-sm" disabled={busy || !(dosCheck && wmCheck && noCapCheck)}>
              <CheckCircle2 size={14} /> Accept &amp; Record Consent
            </button>
          </div>
        </form>
      )}

      {isOwner && (
        <form onSubmit={saveDlpPolicy} className="mf-card-subtle mf-stack-sm">
          <h3 className="mf-h3" style={{ margin: 0 }}>Owner DLP Policy Controls</h3>
          <div className="mf-grid-2">
            <label className="mf-row" style={{ fontSize: '0.88rem' }}>
              <input type="checkbox" checked={strictMode} onChange={(e) => setStrictMode(e.target.checked)} />
              Require real SEB lockdown for confidential previews
            </label>
            <label className="mf-row" style={{ fontSize: '0.88rem' }}>
              <input type="checkbox" checked={autoFreeze} onChange={(e) => setAutoFreeze(e.target.checked)} />
              Auto-freeze uploader temporarily on NSFW quarantine
            </label>
          </div>
          <Field htmlFor={`dlp-max-min-${projectId}`} label="Max lockdown session duration (minutes)">
            <input
              id={`dlp-max-min-${projectId}`}
              type="number"
              min={15}
              max={480}
              className="mf-input"
              value={maxMinutes}
              onChange={(e) => setMaxMinutes(Number(e.target.value))}
            />
          </Field>
          <div>
            <button type="submit" className="mf-btn mf-btn-secondary mf-btn-sm" disabled={busy}>
              <ShieldCheck size={14} /> Save DLP Policy
            </button>
          </div>
        </form>
      )}

      <div className="mf-card-subtle mf-stack-sm">
        <div className="mf-row-between" style={{ flexWrap: 'wrap', gap: '0.5rem' }}>
          <h3 className="mf-h3" style={{ margin: 0 }}>Active Lockdown Sessions ({sessions.filter((s) => !s.revokedAt).length})</h3>
          <button type="button" className="mf-btn mf-btn-secondary mf-btn-sm" disabled={busy} onClick={() => void startSession()}>
            Start / Sync Session
          </button>
        </div>
        {sessions.length === 0 ? (
          <p className="mf-hint" style={{ margin: 0 }}>No tracked Vault sessions yet.</p>
        ) : (
          <div className="mf-stack-sm">
            {sessions.map((s) => (
              <div key={s.id} className="mf-row-between" style={{ padding: '0.45rem 0.65rem', background: 'var(--mf-surface)', borderRadius: 8, border: '1px solid var(--mf-border)', flexWrap: 'wrap', gap: '0.4rem' }}>
                <div style={{ fontSize: '0.86rem' }}>
                  <strong>{s.viewerHandle}</strong> · <Badge tone={s.sebVerified ? 'success' : 'info'}>{s.sessionMode}</Badge>{' '}
                  <span className="mf-hint">{s.devicePlatform} · {s.revokedAt ? 'Revoked' : `Expires ${new Date(s.expiresAt).toLocaleTimeString()}`}</span>
                </div>
                {!s.revokedAt && (
                  <button type="button" className="mf-btn mf-btn-danger mf-btn-sm" disabled={busy} onClick={() => void revokeSession(s.id)}>
                    <Trash2 size={13} /> Revoke
                  </button>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
