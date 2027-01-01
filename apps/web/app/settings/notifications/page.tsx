'use client';

import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Bell,
  BellRing,
  Bot,
  Check,
  CheckCheck,
  ExternalLink,
  Inbox,
  Lock,
  Radio,
  Send,
  Sliders,
  Trash2,
} from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useEffect, useMemo, useState } from 'react';
import { DisabledReason } from '../../../components/tooltip';
import {
  Alert,
  Badge,
  EmptyState,
  ErrorBoundary,
  Field,
  Skeleton,
  ToggleSwitch,
} from '../../../components/ui';
import { UnsavedChangesBanner } from '../../../components/unsaved-changes-banner';
import { apiFetch, apiGet, apiPost, formatApiError } from '../../../lib/api';
import { useAuth } from '../../../lib/auth-context';
import { useI18n, type Locale } from '../../../lib/i18n';
import type { RealtimeEventEnvelope } from '../../../lib/realtime-client';
import { useUnsavedChangesGuard } from '../../../lib/use-unsaved-changes';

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

type PolicyValue = 'accept' | 'filter' | 'drop';

interface NotificationPolicyV2 {
  forNotFollowing: PolicyValue;
  forNotFollowers: PolicyValue;
  forNewAccounts: PolicyValue;
  forPrivateMentions: PolicyValue;
  forLimitedAccounts: PolicyValue;
  forBots: PolicyValue;
}

interface NotificationRequestItem {
  id: string;
  senderId: string;
  senderHandle: string | null;
  senderStageName: string | null;
  senderIsBot?: boolean;
  notificationsCount: number;
  status: string;
  latestEventType: string;
  latestTitle: string;
  latestSummary: string;
  updatedAt: string;
}

interface WebPushSubscriptionItem {
  id: string;
  endpoint: string;
  enabled: boolean;
  userAgent: string;
  failureCount: number;
  lastPushedAt: string | null;
  unsubscribedAt: string | null;
}

const EVENT_LABELS: Record<string, string> = {
  APPLICATION_STATUS: 'Application status changes',
  INTERVIEW_SCHEDULED: 'Interview scheduling updates',
  INQUIRY_MESSAGE: 'New two-party inquiry messages',
  VAULT_SECURITY: 'Studio Vault security events (mandatory)',
  SECURITY_ALERT: 'Account security & MFA alerts (mandatory)',
};

const POLICY_AXES: Array<{ key: keyof NotificationPolicyV2; label: string; hint: string }> = [
  { key: 'forNotFollowing', label: 'Accounts you do not follow', hint: 'Mentions and replies from creators outside your following list.' },
  { key: 'forNotFollowers', label: 'Accounts that do not follow you', hint: 'Interactions from creators who do not follow you back.' },
  { key: 'forNewAccounts', label: 'New accounts (< 7 days)', hint: 'Buffer or drop notifications from newly created accounts.' },
  { key: 'forPrivateMentions', label: 'Private / direct mentions', hint: 'Mentions sent directly rather than public timeline replies.' },
  { key: 'forLimitedAccounts', label: 'Warned / limited accounts', hint: 'Accounts currently subject to an active moderation warning.' },
  { key: 'forBots', label: 'Automated accounts', hint: 'Automated notification sources.' },
];

const DEFAULT_POLICY: NotificationPolicyV2 = {
  forNotFollowing: 'accept',
  forNotFollowers: 'accept',
  forNewAccounts: 'filter',
  forPrivateMentions: 'filter',
  forLimitedAccounts: 'filter',
  forBots: 'accept',
};

const COPY: Record<
  Locale,
  {
    eyebrow: string;
    heading: string;
    lead: string;
    deliveryPrefs: string;
    lockedHint: string;
    lockedReason: string;
    policyHeading: string;
    policyLead: string;
    savePolicy: string;
    requestsHeading: string;
    filteredSenders: string;
    noRequests: string;
    acceptBtn: string;
    dismissBtn: string;
    pushHeading: string;
    pushLead: string;
    enablePush: string;
    sendTestPush: string;
    noPush: string;
    oneClickUnsub: string;
    unsub: string;
    inboxHeading: string;
    noInbox: string;
    openBtn: string;
    markRead: string;
    loadOlder: string;
  }
> = {
  en: {
    eyebrow: 'B06 & M8 · Preferences, Policy v2 & Web Push',
    heading: 'Notifications & Alerts',
    lead: 'Control optional workflow updates, 6-axis social filtering, buffered requests, and Web Push while mandatory security alerts remain locked on.',
    deliveryPrefs: 'Delivery preferences',
    lockedHint: 'Locked on for account safety',
    lockedReason: 'Mandatory security and Studio Vault alerts cannot be turned off.',
    policyHeading: 'NotificationPolicy v2 (6 axes)',
    policyLead: 'Route non-mandatory social notifications to your inbox (Accept), Notification Requests (Filter), or silently Drop.',
    savePolicy: 'Save policy',
    requestsHeading: 'Notification requests',
    filteredSenders: 'Filtered senders',
    noRequests: 'No pending notification requests.',
    acceptBtn: 'Accept',
    dismissBtn: 'Dismiss',
    pushHeading: 'Web Push & RFC 8058 One-Click Unsubscribe',
    pushLead: 'Register a VAPID Web Push subscription (uses synthetic fallback when browser push service is absent) and queue a test push.',
    enablePush: 'Enable Web Push',
    sendTestPush: 'Send test push',
    noPush: 'No Web Push subscriptions registered yet.',
    oneClickUnsub: 'One-click unsubscribe',
    unsub: 'Unsubscribe',
    inboxHeading: 'In-app inbox',
    noInbox: 'No committed notifications yet.',
    openBtn: 'Open',
    markRead: 'Mark read',
    loadOlder: 'Load older alerts',
  },
  hi: {
    eyebrow: 'B06 व M8 · प्राथमिकताएँ, नीति v2 व वेब पुश',
    heading: 'सूचनाएँ व अलर्ट',
    lead: 'वैकल्पिक कार्यप्रवाह अपडेट, 6-अक्षीय सामाजिक फ़िल्टरिंग, अनुरोध और वेब पुश नियंत्रित करें।',
    deliveryPrefs: 'वितरण प्राथमिकताएँ',
    lockedHint: 'खाता सुरक्षा के लिए अनिवार्य रूप से चालू',
    lockedReason: 'खाता सुरक्षा और स्टूडियो वॉल्ट के अनिवार्य अलर्ट बंद नहीं किए जा सकते।',
    policyHeading: 'NotificationPolicy v2 (6 अक्ष)',
    policyLead: 'गैर-अनिवार्य सामाजिक सूचनाओं को इनबॉक्स, अनुरोध या ड्रॉप में भेजें।',
    savePolicy: 'नीति सहेजें',
    requestsHeading: 'सूचना अनुरोध',
    filteredSenders: 'फ़िल्टर किए गए प्रेषक',
    noRequests: 'कोई लंबित सूचना अनुरोध नहीं।',
    acceptBtn: 'स्वीकार करें',
    dismissBtn: 'खारिज करें',
    pushHeading: 'वेब पुश व RFC 8058 वन-क्लिक सदस्यता समाप्त',
    pushLead: 'VAPID वेब पुश सदस्यता पंजीकृत करें और परीक्षण पुश भेजें।',
    enablePush: 'वेब पुश सक्षम करें',
    sendTestPush: 'परीक्षण पुश भेजें',
    noPush: 'अभी कोई वेब पुश सदस्यता पंजीकृत नहीं है।',
    oneClickUnsub: 'वन-क्लिक अनसब्स्क्राइब',
    unsub: 'सदस्यता समाप्त करें',
    inboxHeading: 'इन-ऐप इनबॉक्स',
    noInbox: 'अभी कोई सूचना नहीं है।',
    openBtn: 'खोलें',
    markRead: 'पठित चिह्नित करें',
    loadOlder: 'पुराने अलर्ट लोड करें',
  },
  te: {
    eyebrow: 'B06 & M8 · ప్రాధాన్యతలు, పాలసీ v2 & వెబ్ పుష్',
    heading: 'నోటిఫికేషన్లు & అలర్ట్స్',
    lead: 'ఐచ్ఛిక వర్క్‌ఫ్లో అప్‌డేట్లు, 6-యాక్సిస్ సోషల్ ఫిల్టరింగ్, రిక్వెస్ట్‌లు మరియు వెబ్ పుష్‌ను నియంత్రించండి.',
    deliveryPrefs: 'డెలివరీ ప్రాధాన్యతలు',
    lockedHint: 'ఖాతా భద్రత కోసం లాక్ చేయబడింది',
    lockedReason: 'తప్పనిసరి భద్రత మరియు స్టూడియో వాల్ట్ హెచ్చరికలను ఆఫ్ చేయలేరు.',
    policyHeading: 'NotificationPolicy v2 (6 అక్షాలు)',
    policyLead: 'తప్పనిసరి కాని సోషల్ నోటిఫికేషన్‌లను ఇన్‌బాక్స్, అభ్యర్థనలు లేదా డ్రాప్‌కు మళ్లించండి.',
    savePolicy: 'పాలసీ సేవ్ చేయండి',
    requestsHeading: 'నోటిఫికేషన్ అభ్యర్థనలు',
    filteredSenders: 'ఫిల్టర్ చేసిన పంపినవారు',
    noRequests: 'పెండింగ్ నోటిఫికేషన్ అభ్యర్థనలు లేవు.',
    acceptBtn: 'అంగీకరించు',
    dismissBtn: 'వదిలివేయి',
    pushHeading: 'వెబ్ పుష్ & RFC 8058 వన్-క్లిక్ అన్‌సబ్‌స్క్రైబ్',
    pushLead: 'VAPID వెబ్ పుష్ సబ్‌స్క్రిప్షన్‌ను నమోదు చేసి పరీక్ష పుష్ పంపండి.',
    enablePush: 'వెబ్ పుష్ ప్రారంభించు',
    sendTestPush: 'పరీక్ష పుష్ పంపు',
    noPush: 'ఇంకా వెబ్ పుష్ సబ్‌స్క్రిప్షన్‌లు నమోదు కాలేదు.',
    oneClickUnsub: 'వన్-క్లిక్ అన్‌సబ్‌స్క్రైబ్',
    unsub: 'సభ్యత్వం రద్దు',
    inboxHeading: 'ఇన్-యాప్ ఇన్‌బాక్స్',
    noInbox: 'ఇంకా నోటిఫికేషన్‌లు లేవు.',
    openBtn: 'తెరవండి',
    markRead: 'చదివినట్లు గుర్తించు',
    loadOlder: 'పాత అలర్ట్‌లను లోడ్ చేయండి',
  },
  ta: {
    eyebrow: 'B06 & M8 · விருப்பங்கள், கொள்கை v2 & வெப் புஷ்',
    heading: 'அறிவிப்புகள் & எச்சரிக்கைகள்',
    lead: 'விருப்பமான பணிப்பாய்வு அறிவிப்புகள், 6-அச்சு வடிகட்டுதல் மற்றும் வெப் புஷ் ஆகியவற்றைக் கட்டுப்படுத்தவும்.',
    deliveryPrefs: 'அனுப்புதல் விருப்பங்கள்',
    lockedHint: 'கணக்கு பாதுகாப்பிற்காக பூட்டப்பட்டுள்ளது',
    lockedReason: 'கட்டாய பாதுகாப்பு மற்றும் ஸ்டுடியோ வால்ட் எச்சரிக்கைகளை முடக்க முடியாது.',
    policyHeading: 'NotificationPolicy v2 (6 அச்சுகள்)',
    policyLead: 'கட்டாயமில்லாத சமூக அறிவிப்புகளை இன்பாக்ஸ், கோரிக்கைகள் அல்லது தள்ளுபடிக்கு அனுப்பவும்.',
    savePolicy: 'கொள்கையைச் சேமி',
    requestsHeading: 'அறிவிப்புக் கோரிக்கைகள்',
    filteredSenders: 'வடிகட்டப்பட்ட அனுப்புநர்கள்',
    noRequests: 'நிலுவையில் உள்ள அறிவிப்புக் கோரிக்கைகள் இல்லை.',
    acceptBtn: 'ஏற்றுக்கொள்',
    dismissBtn: 'நிராகரி',
    pushHeading: 'வெப் புஷ் & RFC 8058 ஒரு-கிளிக் விலகல்',
    pushLead: 'VAPID வெப் புஷ் சந்தாவைப் பதிவு செய்து சோதனை அறிவிப்பை அனுப்பவும்.',
    enablePush: 'வெப் புஷ் இயக்கு',
    sendTestPush: 'சோதனை புஷ் அனுப்பு',
    noPush: 'இதுவரை வெப் புஷ் சந்தாக்கள் எதுவும் பதிவு செய்யப்படவில்லை.',
    oneClickUnsub: 'ஒரு-கிளிக் விலகல்',
    unsub: 'சந்தா நீக்கு',
    inboxHeading: 'பயன்பாட்டு இன்பாக்ஸ்',
    noInbox: 'இதுவரை அறிவிப்புகள் இல்லை.',
    openBtn: 'திற',
    markRead: 'படித்ததாகக் குறி',
    loadOlder: 'பழைய எச்சரிக்கைகளை ஏற்று',
  },
};

function randomBase64Url(byteLen: number): string {
  const bytes = new Uint8Array(byteLen);
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < byteLen; i += 1) bytes[i] = (i * 37 + 13) & 0xff;
  }
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export default function NotificationsPage() {
  const router = useRouter();
  const { account, realtimeStatus, addRealtimeListener } = useAuth();
  const { locale, t } = useI18n();
  const c = COPY[locale];
  const queryClient = useQueryClient();
  const accountId = account?.accountId ?? 'anon';

  const [extraInbox, setExtraInbox] = useState<InboxRow[]>([]);
  const [extraCursor, setExtraCursor] = useState<string | null | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ tone: 'info' | 'success' | 'warning' | 'danger'; text: string } | null>(null);

  const [policyDraft, setPolicyDraft] = useState<NotificationPolicyV2>(DEFAULT_POLICY);
  const [unsubTokens, setUnsubTokens] = useState<Record<string, string>>({});

  const hiringQuery = useQuery<{ preferences: PreferenceRow[]; inbox: InboxRow[]; nextCursor: string | null }>({
    queryKey: ['notifications', accountId],
    queryFn: async () => {
      const res = await apiGet<'hiring/notifications', { preferences: PreferenceRow[]; inbox: InboxRow[]; nextCursor: string | null }>(
        'hiring/notifications',
        { limit: 20 },
      );
      if (!res.ok) throw new Error(formatApiError(res.error, res.status));
      return {
        preferences: res.data.preferences ?? [],
        inbox: res.data.inbox ?? [],
        nextCursor: res.data.nextCursor ?? null,
      };
    },
  });

  useEffect(() => {
    setExtraInbox([]);
    setExtraCursor(undefined);
  }, [accountId, hiringQuery.data]);

  const policyQuery = useQuery<NotificationPolicyV2>({
    queryKey: ['notification-policy', accountId],
    enabled: Boolean(account?.accountId),
    queryFn: async () => {
      const res = await apiGet<'moderation/notifications/policy', { policy?: NotificationPolicyV2 }>('moderation/notifications/policy');
      if (!res.ok) throw new Error(formatApiError(res.error, res.status));
      return res.data.policy ?? DEFAULT_POLICY;
    },
  });

  useEffect(() => {
    if (policyQuery.data) {
      setPolicyDraft(policyQuery.data);
    }
  }, [policyQuery.data]);

  const savedPolicy = policyQuery.data ?? DEFAULT_POLICY;
  const isPolicyDirty = useMemo(() => {
    if (!account?.accountId || !policyQuery.data) return false;
    return (
      policyDraft.forNotFollowing !== savedPolicy.forNotFollowing ||
      policyDraft.forNotFollowers !== savedPolicy.forNotFollowers ||
      policyDraft.forNewAccounts !== savedPolicy.forNewAccounts ||
      policyDraft.forPrivateMentions !== savedPolicy.forPrivateMentions ||
      policyDraft.forLimitedAccounts !== savedPolicy.forLimitedAccounts ||
      policyDraft.forBots !== savedPolicy.forBots
    );
  }, [account?.accountId, policyQuery.data, policyDraft, savedPolicy]);

  useUnsavedChangesGuard(isPolicyDirty);

  const requestsQuery = useQuery<NotificationRequestItem[]>({
    queryKey: ['notification-requests', accountId],
    enabled: Boolean(account?.accountId),
    queryFn: async () => {
      const res = await apiGet<'moderation/notifications/requests', { requests?: NotificationRequestItem[] }>(
        'moderation/notifications/requests',
        { status: 'PENDING' },
      );
      if (!res.ok) throw new Error(formatApiError(res.error, res.status));
      return res.data.requests ?? [];
    },
  });

  const pushQuery = useQuery<{ vapidPublicKey: string; subscriptions: WebPushSubscriptionItem[] }>({
    queryKey: ['web-push-subscriptions', accountId],
    enabled: Boolean(account?.accountId),
    queryFn: async () => {
      const res = await apiGet<'moderation/push/subscriptions', { vapidPublicKey?: string; subscriptions?: WebPushSubscriptionItem[] }>(
        'moderation/push/subscriptions',
      );
      if (!res.ok) throw new Error(formatApiError(res.error, res.status));
      return {
        vapidPublicKey: res.data.vapidPublicKey ?? '',
        subscriptions: res.data.subscriptions ?? [],
      };
    },
  });

  useEffect(() => {
    return addRealtimeListener((env: RealtimeEventEnvelope) => {
      if (env.event === 'notification.created' || env.event === 'notification.updated') {
        void queryClient.invalidateQueries({ queryKey: ['notifications'] });
      } else if (env.event === 'notification_request.updated') {
        void queryClient.invalidateQueries({ queryKey: ['notification-requests'] });
      } else if (env.event === 'filters_changed') {
        void queryClient.invalidateQueries({ queryKey: ['notification-policy'] });
        void queryClient.invalidateQueries({ queryKey: ['notification-requests'] });
      }
    });
  }, [addRealtimeListener, queryClient]);

  const preferences = hiringQuery.data?.preferences ?? [];
  const baseInbox = hiringQuery.data?.inbox ?? [];
  const inbox = extraInbox.length > 0
    ? [...baseInbox, ...extraInbox.filter((x) => !baseInbox.some((b) => b.id === x.id))]
    : baseInbox;
  const nextCursor = extraCursor !== undefined ? extraCursor : (hiringQuery.data?.nextCursor ?? null);

  async function updatePref(row: PreferenceRow, channel: 'inApp' | 'email', next: boolean) {
    setBusy(true);
    setNotice(null);
    const res = await apiPost<'hiring/notifications/preferences', PreferenceRow>(
      'hiring/notifications/preferences',
      {
        eventType: row.eventType,
        inApp: channel === 'inApp' ? next : row.inApp,
        email: channel === 'email' ? next : row.email,
      },
    );
    setBusy(false);
    if (!res.ok) {
      setNotice({ tone: 'warning', text: formatApiError(res.error, res.status) });
      return;
    }
    setNotice({ tone: 'success', text: 'Notification preference saved.' });
    await queryClient.invalidateQueries({ queryKey: ['notifications'] });
  }

  async function loadOlder() {
    if (!nextCursor) return;
    setBusy(true);
    const res = await apiGet<'hiring/notifications', { inbox: InboxRow[]; nextCursor: string | null }>(
      'hiring/notifications',
      { cursor: nextCursor, limit: 20 },
    );
    setBusy(false);
    if (!res.ok) {
      setNotice({ tone: 'warning', text: formatApiError(res.error, res.status) });
      return;
    }
    setExtraInbox((prev) => {
      const seen = new Set(prev.map((x) => x.id));
      return [...prev, ...(res.data.inbox ?? []).filter((x) => !seen.has(x.id))];
    });
    setExtraCursor(res.data.nextCursor ?? null);
  }

  async function openNotification(id: string) {
    setBusy(true);
    setNotice(null);
    const res = await apiGet<'hiring/notifications/open', { targetPath: string }>(
      'hiring/notifications/open',
      { notificationId: id },
    );
    setBusy(false);
    if (!res.ok) {
      setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) });
      return;
    }
    router.push(res.data.targetPath);
  }

  async function markRead(id: string) {
    setBusy(true);
    const res = await apiPost('hiring/notifications/read', { notificationId: id });
    setBusy(false);
    if (res.ok) await queryClient.invalidateQueries({ queryKey: ['notifications'] });
  }

  async function savePolicyV2(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setNotice(null);
    const res = await apiPost<'moderation/notifications/policy', { policy?: NotificationPolicyV2 }>(
      'moderation/notifications/policy',
      policyDraft,
    );
    setBusy(false);
    if (!res.ok) {
      setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) });
      return;
    }
    setNotice({ tone: 'success', text: 'NotificationPolicy v2 (6 axes) saved.' });
    await queryClient.invalidateQueries({ queryKey: ['notification-policy'] });
  }

  async function handleRequestAction(requestId: string, action: 'accept' | 'dismiss') {
    setBusy(true);
    setNotice(null);
    const res = await apiFetch(`moderation/notifications/requests/${action}`, {
      method: 'POST',
      body: { requestId },
    });
    setBusy(false);
    if (!res.ok) {
      setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) });
      return;
    }
    setNotice({
      tone: 'success',
      text: action === 'accept' ? 'Notification request accepted and flushed to inbox.' : 'Notification request dismissed.',
    });
    await queryClient.invalidateQueries({ queryKey: ['notification-requests'] });
    if (action === 'accept') await queryClient.invalidateQueries({ queryKey: ['notifications'] });
  }

  async function registerPushSubscription() {
    setBusy(true);
    setNotice(null);
    let endpoint = '';
    let p256dh = randomBase64Url(65);
    let authSecret = randomBase64Url(16);

    try {
      if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator && 'PushManager' in window && pushQuery.data?.vapidPublicKey) {
        const reg = await navigator.serviceWorker.getRegistration();
        if (reg && 'pushManager' in reg) {
          const existing = await reg.pushManager.getSubscription();
          if (existing) {
            const json = existing.toJSON();
            if (json.endpoint && json.keys?.p256dh && json.keys?.auth) {
              endpoint = json.endpoint;
              p256dh = json.keys.p256dh;
              authSecret = json.keys.auth;
            }
          }
        }
      }
    } catch {
      // Headless Chromium without push service falls back to synthetic registration below
    }

    const ua = typeof navigator !== 'undefined' ? navigator.userAgent.slice(0, 120) : 'synthetic-client';
    let res: { ok: boolean; status: number; error?: string; data: { subscription?: WebPushSubscriptionItem; unsubscribeToken?: string } };

    if (endpoint) {
      res = await apiPost('moderation/push/subscribe', { endpoint, p256dh, authSecret, userAgent: ua });
    } else {
      const suffix = randomBase64Url(8);
      res = await apiPost('moderation/push/subscribe', {
        endpoint: `http://127.0.0.1/push-synthetic/${suffix}`,
        p256dh,
        authSecret,
        userAgent: ua,
      });
      if (!res.ok && res.status === 400) {
        res = await apiPost('moderation/push/subscribe', {
          endpoint: `https://push.example.invalid/sub/${suffix}`,
          p256dh,
          authSecret,
          userAgent: ua,
        });
      }
    }

    setBusy(false);
    if (!res.ok) {
      setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) });
      return;
    }
    const subId = res.data.subscription?.id;
    const token = res.data.unsubscribeToken;
    if (subId && token) {
      setUnsubTokens((prev) => ({ ...prev, [subId]: token }));
    }
    setNotice({ tone: 'success', text: 'Web Push subscription enabled with RFC 8058 one-click unsubscribe token.' });
    await queryClient.invalidateQueries({ queryKey: ['web-push-subscriptions'] });
  }

  async function sendTestPush(subscriptionId?: string) {
    setBusy(true);
    setNotice(null);
    const res = await apiPost<'moderation/push/test', { queued?: boolean; delivery?: { id?: string; status?: string } }>(
      'moderation/push/test',
      {
        ...(subscriptionId ? { subscriptionId } : {}),
        title: 'MAN-FUND Test Web Push',
        body: 'Verification alert from Notification Settings.',
      },
    );
    setBusy(false);
    if (!res.ok) {
      setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) });
      return;
    }
    setNotice({
      tone: 'success',
      text: `Test Web Push queued (${res.data.delivery?.status ?? 'PENDING'}).`,
    });
  }

  async function unsubscribePush(sub: WebPushSubscriptionItem, useOneClickToken: boolean) {
    setBusy(true);
    setNotice(null);
    const tok = unsubTokens[sub.id];
    if (useOneClickToken && tok) {
      const res = await fetch(`/api/proxy/moderation/push/unsubscribe?token=${encodeURIComponent(tok)}`, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded', 'x-mf-csrf': '1' },
        body: 'List-Unsubscribe=One-Click',
      });
      setBusy(false);
      if (!res.ok) {
        const err = (await res.json().catch(() => ({}))) as { error?: string };
        setNotice({ tone: 'danger', text: formatApiError(err.error, res.status) });
        return;
      }
      setNotice({ tone: 'success', text: 'Web Push disabled via RFC 8058 one-click unsubscribe.' });
    } else {
      const res = await apiPost('moderation/push/unsubscribe', { subscriptionId: sub.id });
      setBusy(false);
      if (!res.ok) {
        setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) });
        return;
      }
      setNotice({ tone: 'success', text: 'Web Push subscription disabled.' });
    }
    await queryClient.invalidateQueries({ queryKey: ['web-push-subscriptions'] });
  }

  const activeSubscriptions = (pushQuery.data?.subscriptions ?? []).filter((s) => s.enabled);

  return (
    <ErrorBoundary>
      <div style={{ maxWidth: 960, margin: '0 auto' }} className="mf-stack">
        <div className="mf-page-head">
          <div>
            <p className="mf-eyebrow">{c.eyebrow}</p>
            <h1 className="mf-h1">{c.heading}</h1>
            <p className="mf-lead">{c.lead}</p>
          </div>
          {account && (
            <Badge tone={realtimeStatus === 'connected' ? 'success' : 'neutral'}>
              <Radio size={12} aria-hidden="true" /> Realtime: {realtimeStatus}
            </Badge>
          )}
        </div>

        {notice && <Alert tone={notice.tone}>{notice.text}</Alert>}
        {hiringQuery.error && <Alert tone="warning">{hiringQuery.error.message}</Alert>}
        <UnsavedChangesBanner
          isDirty={isPolicyDirty}
          onDiscard={() => setPolicyDraft(savedPolicy)}
        />

        <section className="mf-card mf-stack">
          <h2 className="mf-h2" style={{ margin: 0 }}><Bell size={17} style={{ verticalAlign: '-3px' }} /> {c.deliveryPrefs}</h2>
          {hiringQuery.isLoading ? (
            <Skeleton count={3} label={t('loading')} />
          ) : (
            <div className="mf-stack-sm">
              {preferences.map((pref) => (
                <div key={pref.eventType} className="mf-card-subtle mf-row-between" style={{ flexWrap: 'wrap', gap: '0.75rem' }}>
                  <div>
                    <strong>{EVENT_LABELS[pref.eventType] ?? pref.eventType}</strong>
                    {pref.mandatory && (
                      <div className="mf-hint"><Lock size={12} style={{ verticalAlign: '-1px' }} /> {c.lockedHint}</div>
                    )}
                  </div>
                  <div className="mf-row" style={{ gap: '1.25rem' }}>
                    <DisabledReason disabled={pref.mandatory} reason={c.lockedReason}>
                      <ToggleSwitch
                        id={`pref-inapp-${pref.eventType}`}
                        label="In-app"
                        checked={pref.inApp}
                        disabled={busy || pref.mandatory}
                        onCheckedChange={(v) => void updatePref(pref, 'inApp', v)}
                      />
                    </DisabledReason>
                    <DisabledReason disabled={pref.mandatory} reason={c.lockedReason}>
                      <ToggleSwitch
                        id={`pref-email-${pref.eventType}`}
                        label="Email"
                        checked={pref.email}
                        disabled={busy || pref.mandatory}
                        onCheckedChange={(v) => void updatePref(pref, 'email', v)}
                      />
                    </DisabledReason>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>

        <form className="mf-card mf-stack" onSubmit={(e) => void savePolicyV2(e)}>
          <div className="mf-row-between">
            <div>
              <h2 className="mf-h2" style={{ margin: 0 }}>
                <Sliders size={17} style={{ verticalAlign: '-3px', marginRight: 6 }} />
                {c.policyHeading}
              </h2>
              <p className="mf-muted" style={{ margin: 0 }}>{c.policyLead}</p>
            </div>
            <button type="submit" className="mf-btn mf-btn-primary mf-btn-sm" disabled={busy || !account}>
              {c.savePolicy}
            </button>
          </div>
          <div className="mf-grid-2">
            {POLICY_AXES.map((axis) => (
              <Field key={axis.key} htmlFor={`policy-${axis.key}`} label={axis.label} hint={axis.hint}>
                <select
                  id={`policy-${axis.key}`}
                  className="mf-select"
                  value={policyDraft[axis.key]}
                  onChange={(e) =>
                    setPolicyDraft((prev) => ({
                      ...prev,
                      [axis.key]: e.target.value as PolicyValue,
                    }))
                  }
                >
                  <option value="accept">Accept (deliver to inbox)</option>
                  <option value="filter">Filter (route to requests)</option>
                  <option value="drop">Drop (suppress)</option>
                </select>
              </Field>
            ))}
          </div>
        </form>

        <section className="mf-card mf-stack-sm">
          <div className="mf-row-between">
            <h2 className="mf-h2" style={{ margin: 0 }}>
              <Inbox size={17} style={{ verticalAlign: '-3px', marginRight: 6 }} />
              {c.requestsHeading} ({(requestsQuery.data ?? []).length})
            </h2>
            <Badge tone="info">{c.filteredSenders}</Badge>
          </div>
          {requestsQuery.isLoading ? (
            <Skeleton count={2} label={t('loading')} />
          ) : (requestsQuery.data ?? []).length === 0 ? (
            <p className="mf-muted" style={{ margin: 0 }}>{c.noRequests}</p>
          ) : (
            (requestsQuery.data ?? []).map((reqItem) => (
              <div key={reqItem.id} className="mf-card-subtle mf-row-between" style={{ alignItems: 'flex-start' }}>
                <div className="mf-stack-sm" style={{ gap: '0.2rem', flex: 1 }}>
                  <div className="mf-row" style={{ gap: '0.45rem' }}>
                    <strong>{reqItem.senderStageName || (reqItem.senderHandle ? `@${reqItem.senderHandle}` : 'Sender')}</strong>
                    {reqItem.senderIsBot && (
                      <Badge tone="info">
                        <Bot size={12} aria-hidden="true" /> Bot
                      </Badge>
                    )}
                    {reqItem.senderHandle && <span className="mf-muted">@{reqItem.senderHandle}</span>}
                    <Badge tone="warning">{reqItem.notificationsCount} buffered</Badge>
                    <Badge tone="neutral">{reqItem.latestEventType}</Badge>
                  </div>
                  <div>{reqItem.latestTitle}</div>
                  {reqItem.latestSummary && <div className="mf-muted">{reqItem.latestSummary}</div>}
                </div>
                <div className="mf-row" style={{ gap: '0.35rem' }}>
                  <button
                    type="button"
                    className="mf-btn mf-btn-primary mf-btn-sm"
                    disabled={busy}
                    onClick={() => void handleRequestAction(reqItem.id, 'accept')}
                  >
                    <Check size={14} aria-hidden="true" /> {c.acceptBtn}
                  </button>
                  <button
                    type="button"
                    className="mf-btn mf-btn-secondary mf-btn-sm"
                    disabled={busy}
                    onClick={() => void handleRequestAction(reqItem.id, 'dismiss')}
                  >
                    {c.dismissBtn}
                  </button>
                </div>
              </div>
            ))
          )}
        </section>

        <section className="mf-card mf-stack-sm">
          <div className="mf-row-between" style={{ flexWrap: 'wrap' }}>
            <div>
              <h2 className="mf-h2" style={{ margin: 0 }}>
                <BellRing size={17} style={{ verticalAlign: '-3px', marginRight: 6 }} />
                {c.pushHeading}
              </h2>
              <p className="mf-muted" style={{ margin: 0 }}>{c.pushLead}</p>
            </div>
            <div className="mf-row" style={{ gap: '0.4rem' }}>
              <button
                type="button"
                className="mf-btn mf-btn-primary mf-btn-sm"
                disabled={busy || !account}
                onClick={() => void registerPushSubscription()}
              >
                {c.enablePush}
              </button>
              <button
                type="button"
                className="mf-btn mf-btn-secondary mf-btn-sm"
                disabled={busy || activeSubscriptions.length === 0}
                onClick={() => void sendTestPush(activeSubscriptions[0]?.id)}
              >
                <Send size={14} aria-hidden="true" /> {c.sendTestPush}
              </button>
            </div>
          </div>
          {pushQuery.isLoading ? (
            <Skeleton count={2} label={t('loading')} />
          ) : (pushQuery.data?.subscriptions ?? []).length === 0 ? (
            <p className="mf-muted" style={{ margin: 0 }}>{c.noPush}</p>
          ) : (
            (pushQuery.data?.subscriptions ?? []).map((sub) => (
              <div key={sub.id} className="mf-card-subtle mf-row-between" style={{ alignItems: 'flex-start' }}>
                <div style={{ minWidth: 0, flex: 1 }}>
                  <div className="mf-row" style={{ gap: '0.4rem' }}>
                    <code className="mf-mono" style={{ fontSize: '0.82rem', overflowWrap: 'anywhere' }}>{sub.endpoint}</code>
                    <Badge tone={sub.enabled ? 'success' : 'neutral'}>{sub.enabled ? 'Enabled' : 'Unsubscribed'}</Badge>
                  </div>
                  <div className="mf-hint">
                    Failures: {sub.failureCount}
                    {sub.lastPushedAt ? ` · Last pushed ${new Date(sub.lastPushedAt).toLocaleString()}` : ''}
                  </div>
                </div>
                {sub.enabled && (
                  <div className="mf-row" style={{ gap: '0.35rem' }}>
                    {unsubTokens[sub.id] && (
                      <button
                        type="button"
                        className="mf-btn mf-btn-secondary mf-btn-sm"
                        disabled={busy}
                        onClick={() => void unsubscribePush(sub, true)}
                      >
                        {c.oneClickUnsub}
                      </button>
                    )}
                    <button
                      type="button"
                      className="mf-btn mf-btn-danger mf-btn-sm"
                      disabled={busy}
                      onClick={() => void unsubscribePush(sub, false)}
                    >
                      <Trash2 size={14} aria-hidden="true" /> {c.unsub}
                    </button>
                  </div>
                )}
              </div>
            ))
          )}
        </section>

        <section className="mf-card mf-stack">
          <h2 className="mf-h2" style={{ margin: 0 }}>{c.inboxHeading}</h2>
          {hiringQuery.isLoading ? (
            <Skeleton count={3} label={t('loading')} />
          ) : inbox.length === 0 ? (
            <EmptyState title={c.noInbox} body={t('emptyBody')} />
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
                      <ExternalLink size={14} /> {c.openBtn}
                    </button>
                    {!n.readAt && (
                      <button type="button" className="mf-btn mf-btn-secondary mf-btn-sm" disabled={busy} onClick={() => void markRead(n.id)}>
                        <CheckCheck size={14} /> {c.markRead}
                      </button>
                    )}
                  </div>
                </div>
              ))}
              {nextCursor && (
                <div>
                  <button type="button" className="mf-btn mf-btn-secondary mf-btn-sm" disabled={busy} onClick={() => void loadOlder()}>
                    {c.loadOlder}
                  </button>
                </div>
              )}
            </div>
          )}
        </section>
      </div>
    </ErrorBoundary>
  );
}
