'use client';

import { Bell, CheckCheck, ExternalLink, Lock } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import { Alert, Badge, ToggleSwitch } from '../../../components/ui';
import { apiFetch, formatApiError } from '../../../lib/api';

interface PreferenceRow {
  eventType: string;
  inApp: boolean;
  email: boolean;
  mandatory: boolean;
}

interface InboxRow {
  id: string;
  eventType: string;
  title: string;
  summary: string;
  resourceRef: string;
  readAt: number | null;
  createdAt: number;
}

const EVENT_LABELS: Record<string, string> = {
  APPLICATION_STATUS: 'Application status changes',
  INTERVIEW_SCHEDULED: 'Interview scheduling updates',
  INQUIRY_MESSAGE: 'New two-party inquiry messages',
  VAULT_SECURITY: 'Studio Vault security events (mandatory)',
  SECURITY_ALERT: 'Account security & MFA alerts (mandatory)',
};

export default function NotificationsPage() {
  const router = useRouter();
  const [preferences, setPreferences] = useState<PreferenceRow[]>([]);
  const [inbox, setInbox] = useState<InboxRow[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ tone: 'info' | 'success' | 'warning' | 'danger'; text: string } | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    const res = await apiFetch<{ preferences: PreferenceRow[]; inbox: InboxRow[]; nextCursor: string | null }>('hiring/notifications?limit=20');
    setLoading(false);
    if (res.ok) {
      setPreferences(res.data.preferences ?? []);
      setInbox(res.data.inbox ?? []);
      setNextCursor(res.data.nextCursor ?? null);
    } else {
      setNotice({ tone: 'warning', text: formatApiError(res.error, res.status) });
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function updatePref(row: PreferenceRow, channel: 'inApp' | 'email', next: boolean) {
    setBusy(true);
    setNotice(null);
    const res = await apiFetch<PreferenceRow>('hiring/notifications/preferences', {
      method: 'POST',
      body: {
        eventType: row.eventType,
        inApp: channel === 'inApp' ? next : row.inApp,
        email: channel === 'email' ? next : row.email,
      },
    });
    setBusy(false);
    if (!res.ok) {
      setNotice({ tone: 'warning', text: formatApiError(res.error, res.status) });
      return;
    }
    setNotice({ tone: 'success', text: 'Notification preference saved.' });
    await load();
  }

  async function loadOlder() {
    if (!nextCursor) return;
    setBusy(true);
    const res = await apiFetch<{ inbox: InboxRow[]; nextCursor: string | null }>(
      `hiring/notifications?cursor=${encodeURIComponent(nextCursor)}&limit=20`,
    );
    setBusy(false);
    if (!res.ok) {
      setNotice({ tone: 'warning', text: formatApiError(res.error, res.status) });
      return;
    }
    setInbox((prev) => {
      const seen = new Set(prev.map((x) => x.id));
      return [...prev, ...(res.data.inbox ?? []).filter((x) => !seen.has(x.id))];
    });
    setNextCursor(res.data.nextCursor ?? null);
  }

  async function openNotification(id: string) {
    setBusy(true);
    setNotice(null);
    const res = await apiFetch<{ targetPath: string }>(`hiring/notifications/open?notificationId=${encodeURIComponent(id)}`);
    setBusy(false);
    if (!res.ok) {
      setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) });
      return;
    }
    router.push(res.data.targetPath);
  }

  async function markRead(id: string) {
    setBusy(true);
    const res = await apiFetch('hiring/notifications/read', {
      method: 'POST',
      body: { notificationId: id },
    });
    setBusy(false);
    if (res.ok) await load();
  }

  return (
    <div style={{ maxWidth: 920, margin: '0 auto' }} className="mf-stack">
      <div>
        <p className="mf-eyebrow">B06 · Preferences &amp; inbox</p>
        <h1 className="mf-h1">Notifications &amp; Alerts</h1>
        <p className="mf-lead">Control optional workflow updates while mandatory security and Vault alerts remain locked on.</p>
      </div>

      {notice && <Alert tone={notice.tone}>{notice.text}</Alert>}

      <section className="mf-card mf-stack">
        <h2 className="mf-h2" style={{ margin: 0 }}><Bell size={17} style={{ verticalAlign: '-3px' }} /> Delivery preferences</h2>
        {loading ? (
          <div>Loading preferences…</div>
        ) : (
          <div className="mf-stack-sm">
            {preferences.map((pref) => (
              <div key={pref.eventType} className="mf-card-subtle mf-row-between" style={{ flexWrap: 'wrap', gap: '0.75rem' }}>
                <div>
                  <strong>{EVENT_LABELS[pref.eventType] ?? pref.eventType}</strong>
                  {pref.mandatory && (
                    <div className="mf-hint"><Lock size={12} style={{ verticalAlign: '-1px' }} /> Locked on for account safety</div>
                  )}
                </div>
                <div className="mf-row" style={{ gap: '1.25rem' }}>
                  <ToggleSwitch
                    id={`pref-inapp-${pref.eventType}`}
                    label="In-app"
                    checked={pref.inApp}
                    disabled={busy || pref.mandatory}
                    onCheckedChange={(v) => void updatePref(pref, 'inApp', v)}
                  />
                  <ToggleSwitch
                    id={`pref-email-${pref.eventType}`}
                    label="Email"
                    checked={pref.email}
                    disabled={busy || pref.mandatory}
                    onCheckedChange={(v) => void updatePref(pref, 'email', v)}
                  />
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      <section className="mf-card mf-stack">
        <h2 className="mf-h2" style={{ margin: 0 }}>In-app inbox</h2>
        {loading ? (
          <div>Loading inbox…</div>
        ) : inbox.length === 0 ? (
          <p className="mf-muted" style={{ margin: 0 }}>No committed notifications yet.</p>
        ) : (
          <div className="mf-stack-sm">
            {inbox.map((n) => (
              <div key={n.id} className="mf-card-subtle mf-row-between" style={{ alignItems: 'flex-start', gap: '0.75rem' }}>
                <div>
                  <div className="mf-row" style={{ gap: '0.4rem' }}>
                    <strong>{n.title}</strong>
                    <Badge tone={n.readAt ? 'info' : 'success'}>{n.readAt ? 'Read' : 'Unread'}</Badge>
                  </div>
                  <div className="mf-muted">{n.summary}</div>
                  <div className="mf-hint">{new Date(n.createdAt).toLocaleString()} · {n.eventType}</div>
                </div>
                <div className="mf-row" style={{ gap: '0.4rem', flexShrink: 0 }}>
                  <button type="button" className="mf-btn mf-btn-ghost mf-btn-sm" disabled={busy} onClick={() => void openNotification(n.id)}>
                    <ExternalLink size={14} /> Open
                  </button>
                  {!n.readAt && (
                    <button type="button" className="mf-btn mf-btn-secondary mf-btn-sm" disabled={busy} onClick={() => void markRead(n.id)}>
                      <CheckCheck size={14} /> Mark read
                    </button>
                  )}
                </div>
              </div>
            ))}
            {nextCursor && (
              <div>
                <button type="button" className="mf-btn mf-btn-secondary mf-btn-sm" disabled={busy} onClick={() => void loadOlder()}>
                  Load older alerts
                </button>
              </div>
            )}
          </div>
        )}
      </section>
    </div>
  );
}
