'use client';

import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Bell, Bot, CheckCheck, ExternalLink, Inbox } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useId, useRef, useState } from 'react';
import { apiGet, apiPost, formatApiError } from '../lib/api';
import { useAuth } from '../lib/auth-context';
import { formatLocaleDateTime } from '../lib/format-locale';
import { useI18n, type Locale } from '../lib/i18n';
import type { RealtimeEventEnvelope } from '../lib/realtime-client';
import { useToast } from './toast-provider';

interface InboxNotificationItem {
  id: string;
  recipientId: string;
  actorId: string | null;
  actorHandle: string | null;
  actorStageName: string | null;
  actorIsBot?: boolean;
  sourceKind: 'HIRING' | 'SOCIAL' | 'MODERATION' | 'SYSTEM' | string;
  eventType: string;
  title: string;
  summary: string;
  resourceRef: string;
  readAt: number | string | null;
  createdAt: number | string;
}

const POPOVER_COPY: Record<
  Locale,
  {
    triggerLabel: string;
    triggerUnreadLabel: (count: number) => string;
    heading: string;
    unreadBadge: (count: number) => string;
    markAllRead: string;
    markingAll: string;
    markedAllToast: (count: number) => string;
    viewAll: string;
    loading: string;
    emptyTitle: string;
    emptyBody: string;
    unreadDotLabel: string;
    botBadge: string;
    errorLoad: string;
  }
> = {
  en: {
    triggerLabel: 'Notifications',
    triggerUnreadLabel: (count) => `Notifications (${count} unread)`,
    heading: 'Recent notifications',
    unreadBadge: (count) => `${count} unread`,
    markAllRead: 'Mark all read',
    markingAll: 'Marking…',
    markedAllToast: (count) => (count > 0 ? `Marked ${count} notifications as read` : 'All caught up'),
    viewAll: 'View all',
    loading: 'Loading notifications…',
    emptyTitle: 'All caught up',
    emptyBody: 'No recent alerts or mentions.',
    unreadDotLabel: 'Unread',
    botBadge: 'Bot',
    errorLoad: 'Unable to load notifications right now.',
  },
  hi: {
    triggerLabel: 'सूचनाएँ',
    triggerUnreadLabel: (count) => `सूचनाएँ (${count} अपठित)`,
    heading: 'हाल की सूचनाएँ',
    unreadBadge: (count) => `${count} अपठित`,
    markAllRead: 'सभी पठित चिह्नित करें',
    markingAll: 'चिह्नित हो रहा है…',
    markedAllToast: (count) => (count > 0 ? `${count} सूचनाएँ पठित चिह्नित की गईं` : 'सब पठित है'),
    viewAll: 'सभी देखें',
    loading: 'सूचनाएँ लोड हो रही हैं…',
    emptyTitle: 'सब अद्यतन है',
    emptyBody: 'अभी कोई नई सूचना नहीं है।',
    unreadDotLabel: 'अपठित',
    botBadge: 'बॉट',
    errorLoad: 'अभी सूचनाएँ लोड नहीं हो सकीं।',
  },
  te: {
    triggerLabel: 'నోటిఫికేషన్లు',
    triggerUnreadLabel: (count) => `నోటిఫికేషన్లు (${count} చదవనివి)`,
    heading: 'ఇటీవలి నోటిఫికేషన్లు',
    unreadBadge: (count) => `${count} చదవనివి`,
    markAllRead: 'అన్నీ చదివినట్లు గుర్తించు',
    markingAll: 'గుర్తిస్తోంది…',
    markedAllToast: (count) => (count > 0 ? `${count} నోటిఫికేషన్లు చదివినట్లు గుర్తించబడ్డాయి` : 'అన్నీ చదివారు'),
    viewAll: 'అన్నీ చూడండి',
    loading: 'నోటిఫికేషన్లు లోడ్ అవుతున్నాయి…',
    emptyTitle: 'అన్నీ చదివారు',
    emptyBody: 'కొత్త అలర్ట్‌లు ఏవీ లేవు.',
    unreadDotLabel: 'చదవనిది',
    botBadge: 'బాట్',
    errorLoad: 'ప్రస్తుతం నోటిఫికేషన్లు లోడ్ చేయలేకపోయాము.',
  },
  ta: {
    triggerLabel: 'அறிவிப்புகள்',
    triggerUnreadLabel: (count) => `அறிவிப்புகள் (${count} படிக்காதவை)`,
    heading: 'சமீபத்திய அறிவிப்புகள்',
    unreadBadge: (count) => `${count} படிக்காதவை`,
    markAllRead: 'அனைத்தையும் படித்ததாகக் குறி',
    markingAll: 'குறிக்கிறது…',
    markedAllToast: (count) => (count > 0 ? `${count} அறிவிப்புகள் படித்ததாகக் குறிக்கப்பட்டன` : 'அனைத்தும் படிக்கப்பட்டன'),
    viewAll: 'அனைத்தையும் பார்',
    loading: 'அறிவிப்புகள் ஏற்றப்படுகின்றன…',
    emptyTitle: 'அனைத்தும் படிக்கப்பட்டன',
    emptyBody: 'புதிய எச்சரிக்கைகள் எதுவும் இல்லை.',
    unreadDotLabel: 'படிக்காதது',
    botBadge: 'பாட்',
    errorLoad: 'தற்போது அறிவிப்புகளை ஏற்ற முடியவில்லை.',
  },
};

function sanitizeRelativeRef(raw: string | null | undefined): string {
  if (typeof raw !== 'string') return '/settings/notifications';
  const trimmed = raw.trim();
  if (!trimmed.startsWith('/') || trimmed.startsWith('//') || trimmed.includes('\\')) {
    return '/settings/notifications';
  }
  return trimmed;
}

export function NotificationPopover() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const { account, stage, addRealtimeListener } = useAuth();
  const { locale } = useI18n();
  const { showToast } = useToast();

  const copy = POPOVER_COPY[locale] ?? POPOVER_COPY.en;
  const isReady = stage === 'READY' && Boolean(account?.accountId);
  const accountId = account?.accountId ?? 'anon';

  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const popoverId = useId();
  const containerRef = useRef<HTMLDivElement | null>(null);

  const countQuery = useQuery<number>({
    queryKey: ['notifications-popover', 'count', accountId],
    enabled: isReady,
    queryFn: async () => {
      const res = await apiGet<'moderation/notifications/inbox', { notifications?: InboxNotificationItem[] }>(
        'moderation/notifications/inbox',
        { unreadOnly: '1', limit: 100 },
      );
      if (!res.ok) throw new Error(formatApiError(res.error, res.status));
      return (res.data.notifications ?? []).length;
    },
  });

  const recentQuery = useQuery<InboxNotificationItem[]>({
    queryKey: ['notifications-popover', 'recent', accountId],
    enabled: isReady && open,
    queryFn: async () => {
      const res = await apiGet<'moderation/notifications/inbox', { notifications?: InboxNotificationItem[] }>(
        'moderation/notifications/inbox',
        { limit: 8 },
      );
      if (!res.ok) throw new Error(formatApiError(res.error, res.status));
      return res.data.notifications ?? [];
    },
  });

  useEffect(() => {
    if (!isReady) return;
    return addRealtimeListener((env: RealtimeEventEnvelope) => {
      if (env.event === 'notification.created' || env.event === 'notification.updated') {
        void queryClient.invalidateQueries({ queryKey: ['notifications-popover'] });
      }
    });
  }, [isReady, addRealtimeListener, queryClient]);

  useEffect(() => {
    if (!open) return;
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        setOpen(false);
      }
    }
    function onPointerDown(event: PointerEvent) {
      const target = event.target as Node | null;
      if (containerRef.current && target && !containerRef.current.contains(target)) {
        setOpen(false);
      }
    }
    document.addEventListener('keydown', onKeyDown);
    document.addEventListener('pointerdown', onPointerDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      document.removeEventListener('pointerdown', onPointerDown);
    };
  }, [open]);

  if (!isReady) return null;

  const unreadCount = countQuery.data ?? 0;
  const triggerAria =
    unreadCount > 0 ? copy.triggerUnreadLabel(unreadCount) : copy.triggerLabel;

  async function invalidateAllNotificationQueries() {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ['notifications-popover'] }),
      queryClient.invalidateQueries({ queryKey: ['notifications'] }),
      queryClient.invalidateQueries({ queryKey: ['dashboard-progress'] }),
    ]);
  }

  async function handleMarkAllRead() {
    setBusy(true);
    const res = await apiPost<'moderation/notifications/read', { ok?: boolean; markedCount?: number }>(
      'moderation/notifications/read',
      { all: true },
    );
    setBusy(false);
    if (!res.ok) {
      showToast({ title: formatApiError(res.error, res.status), tone: 'danger' });
      return;
    }
    await invalidateAllNotificationQueries();
    showToast({
      title: copy.markedAllToast(Number(res.data.markedCount ?? 0)),
      tone: 'success',
    });
  }

  async function handleOpenItem(item: InboxNotificationItem) {
    setBusy(true);
    if (String(item.sourceKind).toUpperCase() === 'HIRING') {
      const res = await apiGet<'hiring/notifications/open', { targetPath?: string }>(
        'hiring/notifications/open',
        { notificationId: item.id },
      );
      setBusy(false);
      await invalidateAllNotificationQueries();
      setOpen(false);
      if (res.ok) {
        router.push(sanitizeRelativeRef(res.data.targetPath));
      } else {
        router.push(sanitizeRelativeRef(item.resourceRef));
      }
      return;
    }

    if (!item.readAt) {
      await apiPost('moderation/notifications/read', { notificationId: item.id });
    }
    setBusy(false);
    await invalidateAllNotificationQueries();
    setOpen(false);
    router.push(sanitizeRelativeRef(item.resourceRef));
  }

  const items = recentQuery.data ?? [];

  return (
    <div
      ref={containerRef}
      className="mf-notif-popover-wrap"
      style={{ position: 'relative', display: 'inline-flex', alignItems: 'center' }}
    >
      <button
        type="button"
        className="mf-icon-btn mf-hide-sm"
        title={triggerAria}
        aria-expanded={open}
        aria-haspopup="dialog"
        aria-controls={popoverId}
        data-testid="notification-popover-trigger"
        onClick={() => setOpen((prev) => !prev)}
        style={{ position: 'relative' }}
      >
        <Bell size={15} aria-hidden="true" />
        <span className="mf-sr-only">{triggerAria}</span>
        {unreadCount > 0 && (
          <span
            style={{
              position: 'absolute',
              top: '-4px',
              right: '-4px',
              minWidth: '17px',
              height: '17px',
              padding: '0 4px',
              borderRadius: '999px',
              background: 'var(--mf-danger-fill)',
              color: 'var(--mf-on-primary)',
              fontSize: '0.66rem',
              fontWeight: 700,
              lineHeight: '17px',
              textAlign: 'center',
              border: '1.5px solid var(--mf-surface)',
            }}
          >
            {unreadCount > 99 ? '99+' : unreadCount}
          </span>
        )}
      </button>

      {open && (
        <div
          id={popoverId}
          role="dialog"
          aria-label={copy.heading}
          data-testid="notification-popover"
          className="mf-card mf-stack-sm"
          style={{
            position: 'absolute',
            top: 'calc(100% + 0.5rem)',
            right: 0,
            zIndex: 55,
            width: 'min(380px, 92vw)',
            padding: '0.9rem 1rem',
            background: 'var(--mf-surface)',
            borderColor: 'var(--mf-border-strong)',
            boxShadow: 'var(--mf-shadow-lg)',
          }}
        >
          <div className="mf-row-between" style={{ gap: '0.5rem' }}>
            <div className="mf-row" style={{ gap: '0.4rem' }}>
              <strong style={{ fontSize: '0.92rem', color: 'var(--mf-ink)' }}>
                {copy.heading}
              </strong>
              {unreadCount > 0 && (
                <span className="mf-badge mf-badge-info">
                  {copy.unreadBadge(unreadCount)}
                </span>
              )}
            </div>
            <div className="mf-row" style={{ gap: '0.35rem' }}>
              <button
                type="button"
                className="mf-btn mf-btn-ghost mf-btn-sm"
                disabled={busy || unreadCount === 0}
                onClick={() => void handleMarkAllRead()}
                data-testid="notification-mark-all-read"
              >
                <CheckCheck size={13} aria-hidden="true" />
                <span>{busy ? copy.markingAll : copy.markAllRead}</span>
              </button>
            </div>
          </div>

          <div
            style={{
              maxHeight: '320px',
              overflowY: 'auto',
              display: 'flex',
              flexDirection: 'column',
              gap: '0.4rem',
            }}
          >
            {recentQuery.isLoading ? (
              <p className="mf-muted" style={{ margin: '0.75rem 0', textAlign: 'center' }}>
                {copy.loading}
              </p>
            ) : recentQuery.isError ? (
              <p className="mf-muted" style={{ margin: '0.75rem 0', textAlign: 'center' }}>
                {copy.errorLoad}
              </p>
            ) : items.length === 0 ? (
              <div
                className="mf-stack-sm"
                style={{
                  alignItems: 'center',
                  textAlign: 'center',
                  padding: '1.25rem 0.75rem',
                  background: 'var(--mf-surface-subtle)',
                  borderRadius: 'var(--mf-radius-sm)',
                }}
              >
                <Inbox size={18} style={{ color: 'var(--mf-primary)' }} aria-hidden="true" />
                <strong style={{ fontSize: '0.86rem' }}>{copy.emptyTitle}</strong>
                <span className="mf-hint">{copy.emptyBody}</span>
              </div>
            ) : (
              items.map((item) => {
                const isUnread = !item.readAt;
                const formattedTime = formatLocaleDateTime(item.createdAt, locale);
                return (
                  <button
                    key={item.id}
                    type="button"
                    disabled={busy}
                    onClick={() => void handleOpenItem(item)}
                    className="mf-card-subtle"
                    style={{
                      width: '100%',
                      textAlign: 'left',
                      cursor: 'pointer',
                      padding: '0.6rem 0.72rem',
                      borderRadius: 'var(--mf-radius-xs)',
                      border: `1px solid ${isUnread ? 'var(--mf-primary)' : 'var(--mf-border)'}`,
                      background: isUnread ? 'var(--mf-primary-soft)' : 'var(--mf-surface-subtle)',
                      color: 'var(--mf-ink)',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: '0.2rem',
                    }}
                  >
                    <div className="mf-row-between" style={{ gap: '0.4rem' }}>
                      <span className="mf-row" style={{ gap: '0.4rem', minWidth: 0 }}>
                        {isUnread && (
                          <span
                            aria-label={copy.unreadDotLabel}
                            style={{
                              width: '7px',
                              height: '7px',
                              borderRadius: '50%',
                              background: 'var(--mf-primary)',
                              flexShrink: 0,
                            }}
                          />
                        )}
                        <strong
                          style={{
                            fontSize: '0.84rem',
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                            whiteSpace: 'nowrap',
                          }}
                        >
                          {item.title}
                        </strong>
                      </span>
                      <span className="mf-badge mf-badge-neutral">{item.sourceKind}</span>
                    </div>

                    {item.summary && (
                      <span
                        className="mf-muted"
                        style={{
                          fontSize: '0.8rem',
                          display: '-webkit-box',
                          WebkitLineClamp: 2,
                          WebkitBoxOrient: 'vertical',
                          overflow: 'hidden',
                        }}
                      >
                        {item.summary}
                      </span>
                    )}

                    <div className="mf-row-between mf-hint" style={{ fontSize: '0.73rem' }}>
                      <span className="mf-row" style={{ gap: '0.35rem' }}>
                        {item.actorHandle && <span>@{item.actorHandle}</span>}
                        {item.actorIsBot && (
                          <span className="mf-badge mf-badge-info">
                            <Bot size={10} aria-hidden="true" /> {copy.botBadge}
                          </span>
                        )}
                      </span>
                      {formattedTime && <span>{formattedTime}</span>}
                    </div>
                  </button>
                );
              })
            )}
          </div>

          <div
            className="mf-row-between"
            style={{
              paddingTop: '0.5rem',
              borderTop: '1px solid var(--mf-border)',
            }}
          >
            <Link
              href="/settings/notifications"
              className="mf-btn mf-btn-secondary mf-btn-sm"
              style={{ width: '100%' }}
              onClick={() => setOpen(false)}
            >
              <span>{copy.viewAll}</span>
              <ExternalLink size={13} aria-hidden="true" />
            </Link>
          </div>
        </div>
      )}
    </div>
  );
}
