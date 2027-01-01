'use client';

import { ArrowLeftRight, Link2, Unlink } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { apiFetch, formatApiError } from '../lib/api';
import { useAuth } from '../lib/auth-context';
import { useI18n } from '../lib/i18n';
import { clearAccountQueryCache } from './query-provider';
import { Badge } from './ui';

export interface LinkedAccountEntry {
  accountId: string;
  handle: string | null;
  stageName: string | null;
  isActive?: boolean;
  sessionExpiresAt?: string | null;
}

export function AccountSwitcher({
  inline = false,
  compact = false,
  onSwitched,
}: {
  inline?: boolean;
  compact?: boolean;
  onSwitched?: () => void;
}) {
  const { account, refresh } = useAuth();
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const [linked, setLinked] = useState<LinkedAccountEntry[]>([]);
  const [deviceGroupId, setDeviceGroupId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const loadLinked = useCallback(async () => {
    if (!account) return;
    const res = await apiFetch<{ deviceGroupId: string | null; accounts: LinkedAccountEntry[] }>(
      'superset/sessions/accounts',
    );
    if (res.ok) {
      setDeviceGroupId(res.data.deviceGroupId);
      setLinked(res.data.accounts ?? []);
    }
  }, [account]);

  useEffect(() => {
    if (account && (inline || open)) void loadLinked();
  }, [account, inline, open, loadLinked]);

  if (!account) return null;

  async function handleLink() {
    setBusy(true);
    setErr(null);
    const res = await apiFetch<{ deviceGroupId?: string }>('superset/sessions/link', {
      method: 'POST',
      body: deviceGroupId ? { deviceGroupId } : {},
    });
    setBusy(false);
    if (!res.ok) {
      setErr(formatApiError(res.error, res.status));
      return;
    }
    await loadLinked();
  }

  async function handleSwitch(targetAccountId: string) {
    if (!deviceGroupId || targetAccountId === account?.accountId) return;
    setBusy(true);
    setErr(null);
    const res = await apiFetch('superset/sessions/switch', {
      method: 'POST',
      body: { deviceGroupId, targetAccountId },
    });
    setBusy(false);
    if (!res.ok) {
      setErr(formatApiError(res.error, res.status));
      return;
    }
    clearAccountQueryCache();
    await refresh();
    setOpen(false);
    onSwitched?.();
  }

  async function handleUnlink(targetAccountId: string) {
    if (!deviceGroupId) return;
    setBusy(true);
    setErr(null);
    const res = await apiFetch('superset/sessions/unlink', {
      method: 'POST',
      body: { deviceGroupId, targetAccountId },
    });
    setBusy(false);
    if (!res.ok) {
      setErr(formatApiError(res.error, res.status));
      return;
    }
    await loadLinked();
  }

  const panelContent = (
    <>
      <div className="mf-row-between">
        <strong style={{ fontSize: compact ? '0.82rem' : '0.85rem' }}>{t('linkedAccountsTitle')}</strong>
        {!inline && (
          <button type="button" className="mf-btn mf-btn-ghost mf-btn-sm" onClick={() => setOpen(false)}>
            {t('close')}
          </button>
        )}
      </div>
      {err && (
        <p className="mf-error" role="alert" style={{ margin: 0 }}>
          {err}
        </p>
      )}
      {linked.length === 0 ? (
        <p className="mf-hint" style={{ margin: 0 }}>{t('linkedAccountsHint')}</p>
      ) : (
        <div className="mf-stack-sm">
          {linked.map((entry) => {
            const isCurrent = entry.accountId === account.accountId;
            return (
              <div
                key={entry.accountId}
                className="mf-card-subtle mf-row-between"
                style={{ padding: compact ? '0.4rem 0.55rem' : '0.45rem 0.6rem' }}
              >
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontSize: '0.82rem', fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis' }}>
                    {entry.handle ? `@${entry.handle}` : (entry.stageName || t('navProfile'))}
                  </div>
                  {isCurrent && <Badge tone="success">{t('activeAccountBadge')}</Badge>}
                </div>
                <div className="mf-row" style={{ gap: '0.25rem' }}>
                  {!isCurrent && (
                    <button
                      type="button"
                      className="mf-btn mf-btn-primary mf-btn-sm"
                      disabled={busy}
                      onClick={() => void handleSwitch(entry.accountId)}
                    >
                      {t('switchAccount')}
                    </button>
                  )}
                  <button
                    type="button"
                    className="mf-icon-btn"
                    aria-label={t('unlinkAccount')}
                    title={t('unlinkAccount')}
                    disabled={busy}
                    onClick={() => void handleUnlink(entry.accountId)}
                  >
                    <Unlink size={13} />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
      <button
        type="button"
        className="mf-btn mf-btn-secondary mf-btn-sm"
        disabled={busy}
        onClick={() => void handleLink()}
      >
        <Link2 size={14} />
        <span>{t('linkCurrentAccount')}</span>
      </button>
    </>
  );

  if (inline) {
    return (
      <section aria-label={t('linkedAccountsTitle')} className="mf-card-subtle mf-stack-sm" style={{ padding: '0.75rem' }}>
        {panelContent}
      </section>
    );
  }

  return (
    <div style={{ position: 'relative' }}>
      <button
        type="button"
        className="mf-icon-btn mf-hide-sm"
        aria-label={t('switchAccountLabel')}
        title={t('switchAccountLabel')}
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
      >
        <ArrowLeftRight size={15} />
      </button>
      {open && (
        <div
          className="mf-card mf-stack-sm"
          style={{
            position: 'absolute',
            right: 0,
            top: '2.6rem',
            width: compact ? 256 : 280,
            zIndex: 60,
            boxShadow: '0 12px 32px rgba(15, 23, 42, 0.14)',
          }}
        >
          {panelContent}
        </div>
      )}
    </div>
  );
}
