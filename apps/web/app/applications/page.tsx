'use client';
import { ApplicationAgreement } from '../../components/hiring-completion';
import { useAuth } from '../../lib/auth-context';

import { useQueryClient } from '@tanstack/react-query';
import {
  ArrowLeft,
  CalendarClock,
  CheckCircle2,
  EyeOff,
  Lock,
  MessageSquare,
  Send,
  ShieldCheck,
  UserCheck,
  XCircle,
} from 'lucide-react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  AccountHandlePicker,
  Alert,
  Badge,
  Disclosure,
  EmptyState,
  ErrorBoundary,
  Field,
  Skeleton,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  ToggleSwitch,
} from '../../components/ui';
import { apiGet, apiPost, formatApiError } from '../../lib/api';
import {
  getLocalStorageSafe,
  purgeDraftOnAuthFailure,
  readInquiryDraft,
  removeInquiryDraft,
  resolveDraftStorageEvent,
  saveInquiryDraft,
  shouldClearDraftRecordAfterSend,
  type DraftConflict,
} from '../../lib/inquiry-drafts';
import {
  classifyApplicationRealtimeEvent,
  mergeHistoryCursor,
  mergeInquiryMessagePages,
  type CursorState,
  type HistoryFetchMode,
} from '../../lib/inquiry-history';
import {
  acknowledgePendingMessage,
  createPendingInquiryMessage,
  editFailedMessageAsNewIntent,
  enqueuePendingMessage,
  markPendingMessageFailed,
  mergeAcknowledgedMessages,
  mergeServerMessage,
  preparePendingRetry,
  pruneReconciledPending,
  reconcileInquiryMessages,
  validateMessageAck,
  type InquiryMessage,
  type PendingInquiryMap,
  type PendingInquiryMessage,
} from '../../lib/inquiry-messages';
import { useI18n } from '../../lib/i18n';
import { canAccessInterviews, resolveApplicationStep } from '../../lib/workflow-machine';

interface ApplicationRow {
  id: string;
  opportunityId: string;
  opportunityTitle: string | null;
  projectId: string;
  projectTitle: string | null;
  applicantId: string;
  applicantStageName: string | null;
  applicantEmail?: string;
  coverNote: string;
  qualifyingBasis: string;
  contactConsentEmail: boolean;
  contactConsentPhone: boolean;
  status: string;
  respectfulMessage: string;
  internalNotes?: string;
  advisorySuggestion?: string | null;
  version: number;
  isOwner: boolean;
  isDelegate?: boolean;
  canCoordinate?: boolean;
  canMessageDelegate?: boolean;
  submittedAt: number | null;
  updatedAt: number | null;
}

interface InterviewRound {
  id: string;
  applicationId: string;
  roundNumber: number;
  title: string;
  interviewerLabel: string;
  scheduledAt: number | null;
  durationMinutes?: number;
  planVersion?: number;
  timezone: string;
  meetingUrl: string | null;
  status: string;
}

interface PlanRevision {
  id: string;
  roundId: string;
  version: number;
  createdAt: number;
  snapshot: { status?: string; scheduledAt?: string | null; durationMinutes?: number };
}

interface DelegateRow {
  id: string;
  projectId: string;
  delegateId: string;
  scope: 'COORDINATOR' | 'INBOX_RESPONDER';
  expiresAt: number;
  revokedAt: number | null;
}

interface AvailabilityRow {
  id: string;
  dayOfWeek: number;
  startMinute: number;
  endMinute: number;
  timezone: string;
}

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const fmtMin = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;

const STATUS_TONE: Record<string, 'info' | 'success' | 'warning' | 'danger'> = {
  SUBMITTED: 'info',
  UNDER_REVIEW: 'info',
  SHORTLISTED: 'success',
  INTERVIEWING: 'success',
  REJECTED: 'danger',
  WITHDRAWN: 'warning',
};

function ApplicationsContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const queryClient = useQueryClient();
  const { account, addRealtimeListener } = useAuth();
  const { locale, t } = useI18n();
  const delegatePickerLabel = locale === 'hi' ? 'प्रतिनिधि @हैंडल चुनें' : locale === 'te' ? 'ప్రతినిధి @హ్యాండిల్ ఎంచుకోండి' : locale === 'ta' ? 'பிரதிநிதி @பெயரைத் தேர்ந்தெடு' : 'Delegate creator @handle';

  const tab: 'candidate' | 'owner' = searchParams.get('tab') === 'owner' ? 'owner' : 'candidate';
  const appParam = searchParams.get('app') ?? '';
  const rawStep = searchParams.get('step');

  const [applications, setApplications] = useState<ApplicationRow[]>([]);
  const [rounds, setRounds] = useState<InterviewRound[]>([]);
  const [serverMessages, setServerMessages] = useState<InquiryMessage[]>([]);
  const [pendingMap, setPendingMap] = useState<PendingInquiryMap>({});
  const [msgCursor, setMsgCursor] = useState<string | null>(null);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [historyGap, setHistoryGap] = useState(false);
  const [delegates, setDelegates] = useState<DelegateRow[]>([]);
  const [availability, setAvailability] = useState<AvailabilityRow[]>([]);
  const [delegateAccountId, setDelegateAccountId] = useState('');
  const [delegateScope, setDelegateScope] = useState<'COORDINATOR' | 'INBOX_RESPONDER'>('COORDINATOR');
  const [availDay, setAvailDay] = useState(1);
  const [availStart, setAvailStart] = useState('10:00');
  const [availEnd, setAvailEnd] = useState('18:00');
  const [draftConflict, setDraftConflict] = useState<DraftConflict | null>(null);
  const [messagesAuthState, setMessagesAuthState] = useState<'loading' | 'authorized' | 'unauthenticated' | 'denied' | 'error'>('loading');
  const [storageUnavailable, setStorageUnavailable] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ tone: 'info' | 'success' | 'warning' | 'danger'; text: string } | null>(null);

  const accountId = account?.accountId ?? '';
  const pendingRef = useRef<PendingInquiryMap>({});
  const draftRevisionRef = useRef(0);
  const draftVersionRef = useRef(0);
  const draftHydratedForRef = useRef('');
  const sentDraftVersionByRequestRef = useRef<Map<string, number | null>>(new Map());
  const msgTextRef = useRef('');
  const messagesAuthStateRef = useRef<'loading' | 'authorized' | 'unauthenticated' | 'denied' | 'error'>('loading');
  const lastSubmittedRef = useRef<{ applicationId: string; draftRevision: number; rawDraftValue: string } | null>(null);
  const activeContextRef = useRef({ accountId: '', applicationId: '' });
  const isMountedRef = useRef(true);
  const ackSeqRef = useRef(0);
  const ackedMessagesRef = useRef<Map<string, { ackSeq: number; message: InquiryMessage }>>(new Map());
  const serverMessagesRef = useRef<InquiryMessage[]>([]);
  const cursorStateRef = useRef<CursorState>({ cursor: null, reachedStart: false });
  const messagesInitializedForRef = useRef('');
  const messagesEpochRef = useRef(0);
  const messagesRefreshInFlightRef = useRef(false);
  const messagesRefreshQueuedRef = useRef(false);
  const loadingOlderRef = useRef(false);
  const attemptedReadIdsRef = useRef<Set<string>>(new Set());
  const messageListRef = useRef<HTMLDivElement | null>(null);
  const scrollAnchorRef = useRef<{ id: string; top: number } | null>(null);
  const [roundTime, setRoundTime] = useState('');
  const [roundDuration, setRoundDuration] = useState(30);
  const [rescheduleTimes, setRescheduleTimes] = useState<Record<string, string>>({});
  const [revisionsByRound, setRevisionsByRound] = useState<Record<string, PlanRevision[]>>({});
  const [msgText, setMsgText] = useState('');
  const [decisionStatus, setDecisionStatus] = useState('SHORTLISTED');
  const [respectfulMessage, setRespectfulMessage] = useState('');
  const [internalNotes, setInternalNotes] = useState('');

  const [roundTitle, setRoundTitle] = useState('');
  const [roundNumber, setRoundNumber] = useState(1);
  const [meetingUrl, setMeetingUrl] = useState('');

  const loadApplications = useCallback(async () => {
    setLoading(true);
    const res = await apiGet<'hiring/applications', { applications: ApplicationRow[] }>('hiring/applications');
    setLoading(false);
    if (res.ok) {
      setApplications(res.data.applications ?? []);
    } else {
      setNotice({ tone: 'warning', text: formatApiError(res.error, res.status) });
    }
  }, []);

  const visibleApps = applications.filter((a) => (tab === 'owner' ? (a.isOwner || a.isDelegate) : (!a.isOwner && !a.isDelegate)));
  const selected = appParam ? visibleApps.find((a) => a.id === appParam) ?? null : null;
  const { step, redirectUrl } = resolveApplicationStep(rawStep, selected, tab);
  const canManageTeam = Boolean(selected?.isOwner);
  const canManageInterviews = Boolean(selected?.isOwner || selected?.canCoordinate);
  const messages = useMemo(
    () => reconcileInquiryMessages({
      serverMessages,
      pending: pendingMap,
      accountId,
      applicationId: selected?.id ?? '',
    }),
    [serverMessages, pendingMap, accountId, selected?.id],
  );

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    activeContextRef.current = { accountId, applicationId: selected?.id ?? '' };
  }, [accountId, selected?.id]);

  useEffect(() => {
    msgTextRef.current = msgText;
  }, [msgText]);

  useEffect(() => {
    messagesAuthStateRef.current = messagesAuthState;
  }, [messagesAuthState]);

  const setComposerText = useCallback((next: string) => {
    msgTextRef.current = next;
    setMsgText(next);
  }, []);

  const clearComposerForAuth = useCallback(() => {
    draftVersionRef.current = 0;
    draftHydratedForRef.current = '';
    setComposerText('');
    setDraftConflict(null);
  }, [setComposerText]);

  const updatePending = useCallback((updater: (prev: PendingInquiryMap) => PendingInquiryMap) => {
    const next = updater(pendingRef.current);
    pendingRef.current = next;
    setPendingMap(next);
    return next;
  }, []);

  const captureScrollAnchor = useCallback(() => {
    const listEl = messageListRef.current;
    if (!listEl || typeof window === 'undefined') {
      scrollAnchorRef.current = null;
      return;
    }
    const nodes = listEl.querySelectorAll<HTMLElement>('[data-message-id]');
    let chosen: { id: string; top: number } | null = null;
    for (const node of nodes) {
      const id = node.getAttribute('data-message-id');
      if (!id) continue;
      const rect = node.getBoundingClientRect();
      if (rect.bottom > 0) {
        chosen = { id, top: rect.top };
        break;
      }
    }
    if (!chosen && nodes.length > 0) {
      const last = nodes[nodes.length - 1];
      const id = last.getAttribute('data-message-id');
      if (id) chosen = { id, top: last.getBoundingClientRect().top };
    }
    scrollAnchorRef.current = chosen;
  }, []);

  const resetMessagesState = useCallback(() => {
    serverMessagesRef.current = [];
    cursorStateRef.current = { cursor: null, reachedStart: false };
    messagesInitializedForRef.current = '';
    attemptedReadIdsRef.current.clear();
    scrollAnchorRef.current = null;
    setServerMessages([]);
    setMsgCursor(null);
    setHistoryGap(false);
  }, []);

  const commitServerMessages = useCallback((next: InquiryMessage[], preserveScroll: boolean) => {
    if (preserveScroll) {
      captureScrollAnchor();
    } else {
      scrollAnchorRef.current = null;
    }
    serverMessagesRef.current = next;
    setServerMessages(next);
  }, [captureScrollAnchor]);

  const applyServerMessagesPage = useCallback((opts: {
    fetched: InquiryMessage[];
    incomingCursor: string | null;
    mode: HistoryFetchMode;
    fetchStartAckSeq: number;
    reqAccountId: string;
    appId: string;
  }) => {
    const { fetched, incomingCursor, mode, fetchStartAckSeq, reqAccountId, appId } = opts;
    const scopeKey = `${reqAccountId}::${appId}`;
    // Resolve mode at commit time so a slow initial request never clobbers already-initialized history.
    const effectiveMode: HistoryFetchMode =
      mode === 'older'
        ? 'older'
        : messagesInitializedForRef.current === scopeKey
          ? 'refresh'
          : mode;
    messagesInitializedForRef.current = scopeKey;
    const fetchedIds = new Set(fetched.map((m) => m.id));
    const newerAcks: InquiryMessage[] = [];
    for (const [msgId, entry] of ackedMessagesRef.current.entries()) {
      if (entry.ackSeq > fetchStartAckSeq) {
        newerAcks.push(entry.message);
      } else if (fetchedIds.has(msgId)) {
        ackedMessagesRef.current.delete(msgId);
      }
    }
    const incomingWithAcks = newerAcks.length > 0
      ? mergeAcknowledgedMessages(fetched, newerAcks)
      : fetched;
    const merged = mergeInquiryMessagePages({
      existing: effectiveMode === 'initial' ? [] : serverMessagesRef.current,
      incoming: incomingWithAcks,
      mode: effectiveMode,
      incomingCursor,
    });
    if (effectiveMode === 'initial' || merged.changed) {
      commitServerMessages(merged.messages, effectiveMode !== 'initial');
    }
    if (merged.gapDetected) {
      setHistoryGap(true);
    } else if (effectiveMode === 'initial') {
      setHistoryGap(false);
    }
    const nextCursorState = mergeHistoryCursor({
      mode: effectiveMode,
      current: cursorStateRef.current,
      incomingCursor,
    });
    cursorStateRef.current = nextCursorState;
    setMsgCursor(nextCursorState.cursor);
    updatePending((prev) => pruneReconciledPending(prev, reqAccountId, appId, merged.messages));
  }, [commitServerMessages, updatePending]);

  const handleMessageAuthFailure = useCallback((status: number, reqAccountId: string, appId: string) => {
    if (status === 403 || status === 401) {
      messagesEpochRef.current += 1;
    }
    resetMessagesState();
    if (status === 403) {
      setMessagesAuthState('denied');
      messagesAuthStateRef.current = 'denied';
      purgeDraftOnAuthFailure(getLocalStorageSafe(), {
        accountId: reqAccountId,
        applicationId: appId,
        status: 403,
      });
      clearComposerForAuth();
    } else if (status === 401) {
      setMessagesAuthState('unauthenticated');
      messagesAuthStateRef.current = 'unauthenticated';
      clearComposerForAuth();
    } else {
      setMessagesAuthState('error');
      messagesAuthStateRef.current = 'error';
    }
  }, [clearComposerForAuth, resetMessagesState]);

  const hydrateDraftAfterAuth = useCallback((reqAccountId: string, appId: string) => {
    const scopeKey = `${reqAccountId}::${appId}`;
    if (draftHydratedForRef.current === scopeKey) return;
    draftHydratedForRef.current = scopeKey;
    const stored = readInquiryDraft(getLocalStorageSafe(), {
      accountId: reqAccountId,
      applicationId: appId,
      authorized: true,
    });
    if (stored.status === 'unavailable') {
      setStorageUnavailable(true);
    } else {
      setStorageUnavailable(false);
      if (stored.status === 'ok' && !msgTextRef.current) {
        draftVersionRef.current = stored.record.version;
        setComposerText(stored.record.text);
        setDraftConflict(null);
      }
    }
  }, [setComposerText]);

  useLayoutEffect(() => {
    if (step !== 'messages') {
      scrollAnchorRef.current = null;
      return;
    }
    const anchor = scrollAnchorRef.current;
    scrollAnchorRef.current = null;
    if (!anchor || !messageListRef.current || typeof window === 'undefined') return;
    const nodes = messageListRef.current.querySelectorAll<HTMLElement>('[data-message-id]');
    for (const node of nodes) {
      if (node.getAttribute('data-message-id') === anchor.id) {
        const delta = node.getBoundingClientRect().top - anchor.top;
        if (Math.abs(delta) >= 1) {
          window.scrollBy({ top: delta, left: 0, behavior: 'instant' as ScrollBehavior });
        }
        break;
      }
    }
  }, [serverMessages, step]);

  useEffect(() => {
    void loadApplications();
  }, [loadApplications]);

  useEffect(() => {
    if (!loading && redirectUrl) {
      router.replace(redirectUrl);
    }
  }, [loading, redirectUrl, router]);

  const refreshInterviewsOnly = useCallback(async (appId: string) => {
    const reqAccountId = accountId;
    if (!appId || !reqAccountId) return;
    const rRes = await apiGet<'hiring/interviews', { rounds: InterviewRound[] }>('hiring/interviews', { applicationId: appId });
    if (
      !isMountedRef.current ||
      activeContextRef.current.accountId !== reqAccountId ||
      activeContextRef.current.applicationId !== appId
    ) {
      return;
    }
    if (rRes.ok) {
      const nextRounds = rRes.data.rounds ?? [];
      setRounds(nextRounds);
      setRoundNumber(nextRounds.length + 1);
    }
  }, [accountId]);

  const refreshMessagesOnly = useCallback(async (appId: string) => {
    const reqAccountId = accountId;
    if (!appId || !reqAccountId) return;
    if (messagesRefreshInFlightRef.current) {
      messagesRefreshQueuedRef.current = true;
      return;
    }
    messagesRefreshInFlightRef.current = true;
    try {
      do {
        messagesRefreshQueuedRef.current = false;
        const scopeKey = `${reqAccountId}::${appId}`;
        const startEpoch = messagesEpochRef.current;
        const mode: HistoryFetchMode = messagesInitializedForRef.current === scopeKey ? 'refresh' : 'initial';
        const fetchStartAckSeq = ackSeqRef.current;
        const mRes = await apiGet<'hiring/messages', { messages: InquiryMessage[]; nextCursor: string | null }>('hiring/messages', {
          applicationId: appId,
          limit: 30,
        });
        if (
          !isMountedRef.current ||
          activeContextRef.current.accountId !== reqAccountId ||
          activeContextRef.current.applicationId !== appId ||
          messagesEpochRef.current !== startEpoch
        ) {
          return;
        }
        if (mRes.ok) {
          applyServerMessagesPage({
            fetched: mRes.data.messages ?? [],
            incomingCursor: mRes.data.nextCursor ?? null,
            mode,
            fetchStartAckSeq,
            reqAccountId,
            appId,
          });
          setMessagesAuthState('authorized');
          messagesAuthStateRef.current = 'authorized';
          hydrateDraftAfterAuth(reqAccountId, appId);
        } else if (mRes.status === 403 || mRes.status === 401) {
          handleMessageAuthFailure(mRes.status, reqAccountId, appId);
          setNotice({ tone: 'warning', text: formatApiError(mRes.error, mRes.status) });
          return;
        } else if (messagesInitializedForRef.current !== scopeKey || messagesAuthStateRef.current !== 'authorized') {
          handleMessageAuthFailure(mRes.status, reqAccountId, appId);
          setNotice({ tone: 'warning', text: formatApiError(mRes.error, mRes.status) });
        } else {
          // Transient error during realtime refresh: preserve loaded history, cursor, pending items, and composer.
          setNotice({ tone: 'warning', text: formatApiError(mRes.error, mRes.status) });
        }
      } while (
        messagesRefreshQueuedRef.current &&
        isMountedRef.current &&
        activeContextRef.current.accountId === reqAccountId &&
        activeContextRef.current.applicationId === appId
      );
    } finally {
      messagesRefreshInFlightRef.current = false;
    }
  }, [accountId, applyServerMessagesPage, handleMessageAuthFailure, hydrateDraftAfterAuth]);

  const loadDetail = useCallback(async (
    appId: string,
    projectId?: string,
    ownerOnly?: boolean,
    opts?: { preserveHistory?: boolean },
  ) => {
    if (!appId) {
      setRounds([]);
      resetMessagesState();
      setMessagesAuthState('loading');
      messagesAuthStateRef.current = 'loading';
      clearComposerForAuth();
      return;
    }
    const reqAccountId = accountId;
    if (!reqAccountId) {
      setRounds([]);
      resetMessagesState();
      setMessagesAuthState('unauthenticated');
      messagesAuthStateRef.current = 'unauthenticated';
      clearComposerForAuth();
      return;
    }
    const scopeKey = `${reqAccountId}::${appId}`;
    const startEpoch = messagesEpochRef.current;
    const mode: HistoryFetchMode = opts?.preserveHistory || messagesInitializedForRef.current === scopeKey
      ? 'refresh'
      : 'initial';
    const fetchStartAckSeq = ackSeqRef.current;
    const [rRes, mRes] = await Promise.all([
      apiGet<'hiring/interviews', { rounds: InterviewRound[] }>('hiring/interviews', { applicationId: appId }),
      apiGet<'hiring/messages', { messages: InquiryMessage[]; nextCursor: string | null }>('hiring/messages', { applicationId: appId, limit: 30 }),
    ]);
    if (
      !isMountedRef.current ||
      activeContextRef.current.accountId !== reqAccountId ||
      activeContextRef.current.applicationId !== appId
    ) {
      return;
    }
    if (rRes.ok) {
      const nextRounds = rRes.data.rounds ?? [];
      setRounds(nextRounds);
      setRoundNumber(nextRounds.length + 1);
    }
    if (messagesEpochRef.current === startEpoch) {
      if (mRes.ok) {
        applyServerMessagesPage({
          fetched: mRes.data.messages ?? [],
          incomingCursor: mRes.data.nextCursor ?? null,
          mode,
          fetchStartAckSeq,
          reqAccountId,
          appId,
        });
        setMessagesAuthState('authorized');
        messagesAuthStateRef.current = 'authorized';
        hydrateDraftAfterAuth(reqAccountId, appId);
      } else if (
        mRes.status === 403 ||
        mRes.status === 401 ||
        messagesInitializedForRef.current !== scopeKey ||
        messagesAuthStateRef.current !== 'authorized'
      ) {
        handleMessageAuthFailure(mRes.status, reqAccountId, appId);
      }
    }
    if (projectId && ownerOnly) {
      const dRes = await apiGet<'hiring/delegates', { delegates: DelegateRow[] }>('hiring/delegates', { projectId });
      if (
        !isMountedRef.current ||
        activeContextRef.current.accountId !== reqAccountId ||
        activeContextRef.current.applicationId !== appId
      ) {
        return;
      }
      if (dRes.ok) setDelegates(dRes.data.delegates ?? []);
    }
    const aRes = await apiGet<'hiring/availability', { windows: AvailabilityRow[] }>(
      'hiring/availability',
      projectId ? { projectId } : undefined,
    );
    if (
      !isMountedRef.current ||
      activeContextRef.current.accountId !== reqAccountId ||
      activeContextRef.current.applicationId !== appId
    ) {
      return;
    }
    if (aRes.ok) setAvailability(aRes.data.windows ?? []);
    if (!rRes.ok || !mRes.ok) {
      if (!rRes.ok) setRounds([]);
      const failed = !rRes.ok ? rRes : mRes;
      setNotice({ tone: 'warning', text: formatApiError(failed.error, failed.status) });
    }
  }, [accountId, applyServerMessagesPage, clearComposerForAuth, handleMessageAuthFailure, hydrateDraftAfterAuth, resetMessagesState]);

  useEffect(() => {
    if (selected?.id) void loadDetail(selected.id, selected.projectId, selected.isOwner);
  }, [selected?.id, selected?.projectId, selected?.isOwner, loadDetail]);

  useEffect(() => {
    if (!selected?.id) return;
    return addRealtimeListener((env) => {
      const action = classifyApplicationRealtimeEvent(env, selected.id);
      if (action === 'refresh_messages') {
        void refreshMessagesOnly(selected.id);
      } else if (action === 'refresh_interviews') {
        void refreshInterviewsOnly(selected.id);
      }
    });
  }, [selected?.id, addRealtimeListener, refreshMessagesOnly, refreshInterviewsOnly]);

  // REC-14: Separate read-receipt call when opening the messages tab (deduped per unread message ID).
  useEffect(() => {
    if (step !== 'messages' || !selected?.id || messagesAuthState !== 'authorized') return;
    const unreadIds = messages
      .filter((m) => !m.mine && !m.readAt && !m.pending && !m.failed && !attemptedReadIdsRef.current.has(m.id))
      .map((m) => m.id);
    if (unreadIds.length === 0) return;
    const reqAccountId = accountId;
    const appId = selected.id;
    for (const id of unreadIds) attemptedReadIdsRef.current.add(id);
    void apiPost('hiring/messages/read', { applicationId: appId }).then((res) => {
      if (
        !isMountedRef.current ||
        activeContextRef.current.accountId !== reqAccountId ||
        activeContextRef.current.applicationId !== appId
      ) {
        return;
      }
      if (!res.ok) {
        for (const id of unreadIds) attemptedReadIdsRef.current.delete(id);
        if (res.status === 403 || res.status === 401) {
          handleMessageAuthFailure(res.status, reqAccountId, appId);
          setNotice({ tone: 'warning', text: formatApiError(res.error, res.status) });
        }
      }
    });
  }, [step, selected?.id, messages, messagesAuthState, accountId, handleMessageAuthFailure]);

  // J02: Cross-tab draft conflict & removal listener using live refs (no stale closure).
  useEffect(() => {
    if (!accountId || !selected?.id || messagesAuthState !== 'authorized' || typeof window === 'undefined') return;
    const onStorage = (ev: StorageEvent) => {
      const resolution = resolveDraftStorageEvent(
        { key: ev.key, newValue: ev.newValue, oldValue: ev.oldValue },
        {
          accountId,
          applicationId: selected.id,
          authorized: messagesAuthStateRef.current === 'authorized',
          currentText: msgTextRef.current,
          currentVersion: draftVersionRef.current,
        },
      );
      if (resolution.action === 'clear') {
        draftVersionRef.current = 0;
        setDraftConflict(null);
      } else if (resolution.action === 'sync_version') {
        draftVersionRef.current = resolution.nextVersion;
        setDraftConflict(null);
      } else if (resolution.action === 'conflict') {
        setDraftConflict(resolution.conflict);
      }
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, [accountId, selected?.id, messagesAuthState]);

  async function toggleConsent(app: ApplicationRow, field: 'email' | 'phone', value: boolean) {
    setBusy(true);
    setNotice(null);
    const res = await apiPost<'hiring/applications/consent', ApplicationRow>('hiring/applications/consent', {
      applicationId: app.id,
      contactConsentEmail: field === 'email' ? value : app.contactConsentEmail,
      contactConsentPhone: field === 'phone' ? value : app.contactConsentPhone,
    });
    setBusy(false);
    if (!res.ok) {
      setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) });
      return;
    }
    setNotice({ tone: 'success', text: 'Contact sharing consent updated immediately.' });
    await loadApplications();
  }

  async function handleWithdraw(app: ApplicationRow) {
    setBusy(true);
    setNotice(null);
    const res = await apiPost('hiring/applications/withdraw', { applicationId: app.id });
    setBusy(false);
    if (!res.ok) {
      setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) });
      return;
    }
    setNotice({ tone: 'success', text: 'Application withdrawn. You may re-apply while the call stays open.' });
    await loadApplications();
    await queryClient.invalidateQueries({ queryKey: ['dashboard-progress'] });
  }

  async function handleDecision(e: FormEvent) {
    e.preventDefault();
    if (!selected) return;
    setBusy(true);
    setNotice(null);
    const res = await apiPost<'hiring/applications/decide', ApplicationRow>('hiring/applications/decide', {
      applicationId: selected.id,
      nextStatus: decisionStatus,
      expectedVersion: selected.version,
      respectfulMessage,
      internalNotes: internalNotes || undefined,
    });
    setBusy(false);
    if (!res.ok) {
      setNotice({ tone: 'warning', text: formatApiError(res.error, res.status) });
      return;
    }
    setRespectfulMessage('');
    setNotice({ tone: 'success', text: `Decision recorded by human reviewer: ${res.data.status}.` });
    await loadApplications();
    await queryClient.invalidateQueries({ queryKey: ['dashboard-progress'] });
  }

  async function handleScheduleRound(e: FormEvent) {
    e.preventDefault();
    if (!selected) return;
    setBusy(true);
    setNotice(null);
    const res = await apiPost('hiring/interviews/schedule', {
      applicationId: selected.id,
      roundNumber: Number(roundNumber),
      title: roundTitle,
      meetingUrl: meetingUrl || undefined,
      scheduledAt: new Date(roundTime).toISOString(),
      durationMinutes: Number(roundDuration),
      timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    });
    setBusy(false);
    if (!res.ok) {
      setNotice({ tone: 'warning', text: formatApiError(res.error, res.status) });
      return;
    }
    setRoundTime('');
    setRoundTitle('');
    setMeetingUrl('');
    setNotice({ tone: 'success', text: `Interview round ${roundNumber} scheduled.` });
    await loadDetail(selected.id);
  }

  async function handleRescheduleRound(r: InterviewRound) {
    const nextVal = rescheduleTimes[r.id];
    if (!nextVal || !selected) return;
    setBusy(true);
    setNotice(null);
    const res = await apiPost('hiring/interviews/reschedule', {
      roundId: r.id,
      planVersion: r.planVersion ?? 1,
      scheduledAt: new Date(nextVal).toISOString(),
      durationMinutes: r.durationMinutes ?? 30,
    });
    setBusy(false);
    if (!res.ok) {
      setNotice({ tone: 'warning', text: formatApiError(res.error, res.status) });
      return;
    }
    setRescheduleTimes((prev) => ({ ...prev, [r.id]: '' }));
    setNotice({ tone: 'success', text: `Round ${r.roundNumber} rescheduled.` });
    await loadDetail(selected.id);
  }

  async function handleCancelRound(r: InterviewRound) {
    if (!selected) return;
    setBusy(true);
    setNotice(null);
    const res = await apiPost('hiring/interviews/cancel', {
      roundId: r.id,
      planVersion: r.planVersion ?? 1,
    });
    setBusy(false);
    if (!res.ok) {
      setNotice({ tone: 'warning', text: formatApiError(res.error, res.status) });
      return;
    }
    setNotice({ tone: 'success', text: `Round ${r.roundNumber} cancelled.` });
    await loadDetail(selected.id);
  }

  async function handleToggleRevisions(roundId: string) {
    if (revisionsByRound[roundId]) {
      setRevisionsByRound((prev) => {
        const copy = { ...prev };
        delete copy[roundId];
        return copy;
      });
      return;
    }
    const res = await apiGet<'hiring/interviews/revisions', { revisions: PlanRevision[] }>('hiring/interviews/revisions', { roundId });
    if (res.ok) {
      setRevisionsByRound((prev) => ({ ...prev, [roundId]: res.data.revisions ?? [] }));
    } else {
      setNotice({ tone: 'warning', text: formatApiError(res.error, res.status) });
    }
  }

  async function loadOlderMessages() {
    const cursor = cursorStateRef.current.cursor;
    if (
      !selected ||
      !cursor ||
      !accountId ||
      messagesAuthStateRef.current !== 'authorized' ||
      loadingOlderRef.current
    ) {
      return;
    }
    const reqAccountId = accountId;
    const appId = selected.id;
    const startEpoch = messagesEpochRef.current;
    const fetchStartAckSeq = ackSeqRef.current;
    loadingOlderRef.current = true;
    setLoadingOlder(true);
    try {
      const res = await apiGet<'hiring/messages', { messages: InquiryMessage[]; nextCursor: string | null }>('hiring/messages', {
        applicationId: appId,
        cursor,
        limit: 30,
      });
      if (
        !isMountedRef.current ||
        activeContextRef.current.accountId !== reqAccountId ||
        activeContextRef.current.applicationId !== appId ||
        messagesEpochRef.current !== startEpoch ||
        messagesAuthStateRef.current !== 'authorized'
      ) {
        return;
      }
      if (!res.ok) {
        if (res.status === 403 || res.status === 401) {
          handleMessageAuthFailure(res.status, reqAccountId, appId);
        }
        setNotice({ tone: 'warning', text: formatApiError(res.error, res.status) });
        return;
      }
      applyServerMessagesPage({
        fetched: res.data.messages ?? [],
        incomingCursor: res.data.nextCursor ?? null,
        mode: 'older',
        fetchStartAckSeq,
        reqAccountId,
        appId,
      });
    } finally {
      loadingOlderRef.current = false;
      if (isMountedRef.current) setLoadingOlder(false);
    }
  }

  function persistDraft(nextText: string, options?: { force?: boolean; baseVersion?: number }) {
    if (!selected || !accountId || messagesAuthStateRef.current !== 'authorized') return;
    const result = saveInquiryDraft(getLocalStorageSafe(), {
      accountId,
      applicationId: selected.id,
      authorized: true,
      text: nextText,
      baseVersion: options?.baseVersion ?? draftVersionRef.current,
      force: options?.force,
    });
    if (result.ok) {
      setStorageUnavailable(false);
      draftVersionRef.current = result.record ? result.record.version : 0;
      setDraftConflict(null);
    } else if (result.reason === 'conflict' && result.conflict) {
      setDraftConflict(result.conflict);
    } else if (result.reason === 'storage_unavailable') {
      setStorageUnavailable(true);
    }
  }

  function handleReloadLatestDraft() {
    if (!selected || !accountId || messagesAuthStateRef.current !== 'authorized') return;
    const stored = readInquiryDraft(getLocalStorageSafe(), {
      accountId,
      applicationId: selected.id,
      authorized: true,
    });
    if (stored.status === 'ok') {
      draftRevisionRef.current += 1;
      draftVersionRef.current = stored.record.version;
      lastSubmittedRef.current = null;
      setComposerText(stored.record.text);
      setDraftConflict(null);
      setStorageUnavailable(false);
    } else if (stored.status === 'missing' || stored.status === 'expired') {
      draftRevisionRef.current += 1;
      draftVersionRef.current = 0;
      lastSubmittedRef.current = null;
      setComposerText('');
      setDraftConflict(null);
    } else if (stored.status === 'unavailable') {
      setStorageUnavailable(true);
    }
  }

  function handleKeepMyDraft() {
    if (!selected || !accountId || messagesAuthStateRef.current !== 'authorized') return;
    if (!msgTextRef.current) {
      draftVersionRef.current = 0;
      setDraftConflict(null);
      return;
    }
    const baseVersion = draftConflict?.kind === 'modified' && draftConflict.remoteVersion !== null
      ? draftConflict.remoteVersion
      : 0;
    // Keep OCC enabled: if another tab wrote an even newer version or deleted it
    // while the conflict banner was open, surface the fresh conflict instead of clobbering it.
    persistDraft(msgTextRef.current, { baseVersion });
  }

  function handleDiscardLocalDraft() {
    const hadConflict = draftConflict !== null;
    const localVersion = draftVersionRef.current;
    draftRevisionRef.current += 1;
    draftVersionRef.current = 0;
    lastSubmittedRef.current = null;
    setComposerText('');
    setDraftConflict(null);
    if (selected && accountId && !hadConflict && localVersion > 0) {
      const storage = getLocalStorageSafe();
      const stored = readInquiryDraft(storage, {
        accountId,
        applicationId: selected.id,
        authorized: messagesAuthStateRef.current === 'authorized',
      });
      if (stored.status === 'ok' && stored.record.version === localVersion) {
        removeInquiryDraft(storage, { accountId, applicationId: selected.id });
      }
    }
  }

  async function dispatchPendingItem(item: PendingInquiryMessage) {
    const startEpoch = messagesEpochRef.current;
    const res = await apiPost<'hiring/messages/send', InquiryMessage>('hiring/messages/send', {
      applicationId: item.applicationId,
      body: item.body,
      requestId: item.requestId,
    });
    const isCurrentContext =
      isMountedRef.current &&
      activeContextRef.current.accountId === item.accountId &&
      activeContextRef.current.applicationId === item.applicationId;
    if (!res.ok) {
      const errorText = formatApiError(res.error, res.status);
      updatePending((prev) => markPendingMessageFailed(prev, item.key, errorText));
      if (res.status === 403 || res.status === 401) {
        purgeDraftOnAuthFailure(getLocalStorageSafe(), {
          accountId: item.accountId,
          applicationId: item.applicationId,
          status: res.status,
        });
        if (isCurrentContext) {
          handleMessageAuthFailure(res.status, item.accountId, item.applicationId);
        }
      }
      const alreadyConfirmed = serverMessagesRef.current.some(
        (m) =>
          m.id === item.requestId &&
          m.applicationId === item.applicationId &&
          m.body === item.body &&
          (!m.senderId || m.senderId === item.accountId),
      );
      if (isCurrentContext && (res.status === 403 || res.status === 401 || !alreadyConfirmed)) {
        setNotice({ tone: 'warning', text: errorText });
      }
      return;
    }
    try {
      validateMessageAck(item, res.data);
      updatePending((prev) => acknowledgePendingMessage(prev, item.key, res.data));
    } catch (err) {
      const errorText = formatApiError(err instanceof Error ? err.message : 'MESSAGE_ACK_ID_MISMATCH', 502);
      updatePending((prev) => markPendingMessageFailed(prev, item.key, errorText));
      if (isCurrentContext) {
        setNotice({ tone: 'danger', text: errorText });
      }
      return;
    }
    const sentDraftVersion = sentDraftVersionByRequestRef.current.get(item.requestId) ?? null;
    sentDraftVersionByRequestRef.current.delete(item.requestId);
    if (
      isCurrentContext &&
      messagesEpochRef.current === startEpoch &&
      messagesAuthStateRef.current === 'authorized'
    ) {
      ackSeqRef.current += 1;
      ackedMessagesRef.current.set(res.data.id, { ackSeq: ackSeqRef.current, message: res.data });
      commitServerMessages(mergeServerMessage(serverMessagesRef.current, res.data), true);
      const storedResult = readInquiryDraft(getLocalStorageSafe(), {
        accountId: item.accountId,
        applicationId: item.applicationId,
        authorized: messagesAuthStateRef.current === 'authorized',
      });
      if (
        shouldClearDraftRecordAfterSend({
          currentRevision: draftRevisionRef.current,
          sentRevision: item.draftRevision,
          sentDraftVersion,
          storedResult,
          sentRawValue: item.rawDraftValue,
        })
      ) {
        removeInquiryDraft(getLocalStorageSafe(), {
          accountId: item.accountId,
          applicationId: item.applicationId,
        });
        draftVersionRef.current = 0;
        setDraftConflict(null);
      }
    }
  }

  async function handleRetryMessage(pendingKey: string) {
    const prepared = preparePendingRetry(pendingRef.current, pendingKey);
    if (!prepared) return;
    pendingRef.current = prepared.map;
    setPendingMap(prepared.map);
    setNotice(null);
    await dispatchPendingItem(prepared.item);
  }

  function handleEditFailedAsNew(pendingKey: string) {
    const existing = pendingRef.current[pendingKey];
    if (!existing || existing.status !== 'failed' || !selected || messagesAuthStateRef.current !== 'authorized') return;
    if (msgText.trim() && msgText.trim() !== existing.body) {
      setNotice({
        tone: 'warning',
        text: 'Send or clear your current draft before editing a failed message.',
      });
      return;
    }
    const result = editFailedMessageAsNewIntent(pendingRef.current, pendingKey);
    if (!result) return;
    pendingRef.current = result.map;
    setPendingMap(result.map);
    lastSubmittedRef.current = null;
    draftRevisionRef.current += 1;
    setComposerText(result.body);
    persistDraft(result.body);
  }

  async function handleSendMessage(e: FormEvent) {
    e.preventDefault();
    if (!selected || !msgText.trim()) return;
    if (!accountId || messagesAuthStateRef.current !== 'authorized') {
      setNotice({ tone: 'warning', text: 'Sign in again or confirm access before sending a message.' });
      return;
    }
    const rawDraftValue = msgText;
    const sentRevision = draftRevisionRef.current;
    if (
      lastSubmittedRef.current &&
      lastSubmittedRef.current.applicationId === selected.id &&
      lastSubmittedRef.current.draftRevision === sentRevision &&
      lastSubmittedRef.current.rawDraftValue === rawDraftValue
    ) {
      return;
    }
    let item: PendingInquiryMessage;
    try {
      item = createPendingInquiryMessage({
        accountId,
        applicationId: selected.id,
        rawDraftValue,
        draftRevision: sentRevision,
      });
    } catch (err) {
      setNotice({ tone: 'warning', text: formatApiError(err instanceof Error ? err.message : 'INVALID_MESSAGE', 400) });
      return;
    }
    sentDraftVersionByRequestRef.current.set(
      item.requestId,
      draftVersionRef.current > 0 ? draftVersionRef.current : null,
    );
    lastSubmittedRef.current = { applicationId: selected.id, draftRevision: sentRevision, rawDraftValue };
    updatePending((prev) => enqueuePendingMessage(prev, item));
    setComposerText('');
    setNotice(null);
    await dispatchPendingItem(item);
  }

  async function handleGrantDelegate(e: FormEvent) {
    e.preventDefault();
    if (!selected || !delegateAccountId.trim()) return;
    setBusy(true);
    setNotice(null);
    const res = await apiPost('hiring/delegates/grant', {
      projectId: selected.projectId,
      delegateId: delegateAccountId.trim(),
      scope: delegateScope,
      ttlMinutes: 480,
    });
    setBusy(false);
    if (!res.ok) {
      setNotice({ tone: 'warning', text: formatApiError(res.error, res.status) });
      return;
    }
    setDelegateAccountId('');
    setNotice({ tone: 'success', text: `Granted ${delegateScope} access for 8 hours.` });
    await loadDetail(selected.id, selected.projectId, selected.isOwner);
  }

  async function handleRevokeDelegate(delegateGrantId: string) {
    if (!selected) return;
    setBusy(true);
    const res = await apiPost('hiring/delegates/revoke', { delegateGrantId });
    setBusy(false);
    if (!res.ok) {
      setNotice({ tone: 'warning', text: formatApiError(res.error, res.status) });
      return;
    }
    setNotice({ tone: 'success', text: 'Delegate access revoked immediately.' });
    await loadDetail(selected.id, selected.projectId, selected.isOwner);
  }

  async function handleAddAvailability(e: FormEvent) {
    e.preventDefault();
    if (!selected) return;
    const [sh, sm] = availStart.split(':').map(Number);
    const [eh, em] = availEnd.split(':').map(Number);
    setBusy(true);
    const res = await apiPost('hiring/availability', {
      dayOfWeek: availDay,
      startMinute: sh * 60 + sm,
      endMinute: eh * 60 + em,
      timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    });
    setBusy(false);
    if (!res.ok) {
      setNotice({ tone: 'warning', text: formatApiError(res.error, res.status) });
      return;
    }
    setNotice({ tone: 'success', text: 'Weekly availability window saved.' });
    await loadDetail(selected.id, selected.projectId, selected.isOwner);
  }

  const interviewsUnlocked = canAccessInterviews(selected?.status);
  const myAppsCount = applications.filter((a) => !a.isOwner && !a.isDelegate).length;
  const ownerAppsCount = applications.filter((a) => a.isOwner || a.isDelegate).length;
  const activeDelegatesCount = delegates.filter((d) => !d.revokedAt).length;

  const isShortlistedOrBeyond = Boolean(
    selected && ['SHORTLISTED', 'INTERVIEWING', 'OFFERED', 'ACCEPTED'].includes(selected.status),
  );
  const isOfferOrBeyond = Boolean(
    selected && ['OFFERED', 'ACCEPTED'].includes(selected.status),
  );
  const pipelineState = {
    review: selected ? (isShortlistedOrBeyond ? 'done' : 'active') : 'muted',
    shortlist: selected ? (interviewsUnlocked ? 'done' : selected.status === 'UNDER_REVIEW' ? 'active' : 'muted') : 'muted',
    interviews: selected ? (step === 'interviews' ? 'active' : rounds.length > 0 ? 'done' : interviewsUnlocked ? 'active' : 'muted') : 'muted',
    offer: selected ? (isOfferOrBeyond ? 'active' : 'muted') : 'muted',
  } as const;

  return (
    <div style={{ maxWidth: 1200, margin: '0 auto' }} className="mf-stack">
      <header className="mf-atelier-header">
        <div>
          <p className="mf-atelier-kicker">
            <span className="mf-atelier-kicker-dot" aria-hidden="true" />
            <span>06 · Hiring · Applications &amp; Reviews</span>
          </p>
          <h1 className="mf-atelier-title">
            {t('applicationsTitle')}
          </h1>
          <p className="mf-lead" style={{ marginTop: '0.45rem' }}>
            One focused screen per stage. Interviews unlock strictly after a human reviewer shortlists the candidate.
          </p>
        </div>
        <div className="mf-row" style={{ flexWrap: 'wrap' }}>
          <span className="mf-atelier-meta-pill">{myAppsCount} sent · {ownerAppsCount} incoming</span>
          <Link href="/settings/notifications" className="mf-btn mf-btn-secondary mf-btn-sm">Notification alerts</Link>
          <Link href="/search" className="mf-btn mf-btn-primary mf-btn-sm">Browse role calls</Link>
        </div>
      </header>

      {notice && <Alert tone={notice.tone}>{notice.text}</Alert>}

      <Tabs
        value={tab}
        onValueChange={(next) => {
          router.replace(`/applications?tab=${next === 'owner' ? 'owner' : 'candidate'}`);
        }}
      >
        <TabsList>
          <TabsTrigger value="candidate">{`My applications (${myAppsCount})`}</TabsTrigger>
          <TabsTrigger value="owner">{`Incoming & team (${ownerAppsCount})`}</TabsTrigger>
        </TabsList>

        <TabsContent value={tab}>
          {loading ? (
            <div className="mf-atelier-card">
              <Skeleton count={4} label={t('loading')} />
            </div>
          ) : !selected || step === 'list' ? (
            visibleApps.length === 0 ? (
              <EmptyState
                title={tab === 'candidate' ? 'No applications submitted yet' : 'No incoming candidate applications yet'}
                body={
                  tab === 'candidate'
                    ? 'Open any verified role call from Home or Search to apply step-by-step.'
                    : 'Publish a verified role call to receive candidate applications here.'
                }
                action={
                  <Link href={tab === 'candidate' ? '/search' : '/opportunities'} className="mf-btn mf-btn-primary mf-btn-sm">
                    {tab === 'candidate' ? 'Find open roles' : 'Manage role calls'}
                  </Link>
                }
              />
            ) : (
              <div className="mf-stack-sm">
                {visibleApps.map((app) => (
                  <Link
                    key={app.id}
                    href={`/applications?tab=${tab}&app=${encodeURIComponent(app.id)}&step=review`}
                    className="mf-atelier-listing-card"
                    style={{ gap: '0.5rem' }}
                  >
                    <div className="mf-row-between" style={{ flexWrap: 'wrap', gap: '0.5rem' }}>
                      <div>
                        <strong className="mf-atelier-serif" style={{ fontSize: '1.35rem', color: 'var(--mf-ink)' }}>
                          {app.opportunityTitle || 'Role call'}
                        </strong>
                        <div className="mf-hint">
                          {app.projectTitle || 'Project'} · {app.isOwner ? (app.applicantStageName || 'Candidate') : `Basis: ${app.qualifyingBasis}`}
                        </div>
                      </div>
                      <div className="mf-row" style={{ flexWrap: 'wrap' }}>
                        <Badge tone={STATUS_TONE[app.status] ?? 'info'}>{app.status}</Badge>
                        <span className="mf-row" style={{ color: 'var(--mf-primary)', fontSize: '0.84rem', fontWeight: 600 }}>Open →</span>
                      </div>
                    </div>
                  </Link>
                ))}
              </div>
            )
          ) : (
            <div className="mf-stack">
              {/* 4-Stage Atelier Pipeline Bar */}
              <section className="mf-atelier-pipeline" aria-label="Hiring stage pipeline">
                <div className="mf-atelier-pipeline-step" data-state={pipelineState.review}>
                  <span className="mf-atelier-step-num">01</span>
                  <div style={{ minWidth: 0 }}>
                    <div style={{ fontSize: '0.84rem', fontWeight: 600 }}>Review</div>
                    <div className="mf-hint" style={{ fontSize: '0.72rem' }}>Cover note &amp; consent</div>
                  </div>
                </div>
                <div className="mf-atelier-pipeline-step" data-state={pipelineState.shortlist}>
                  <span className="mf-atelier-step-num">02</span>
                  <div style={{ minWidth: 0 }}>
                    <div style={{ fontSize: '0.84rem', fontWeight: 600 }}>Shortlist</div>
                    <div className="mf-hint" style={{ fontSize: '0.72rem' }}>{interviewsUnlocked ? 'Unlocked' : 'Human decision'}</div>
                  </div>
                </div>
                <div className="mf-atelier-pipeline-step" data-state={pipelineState.interviews}>
                  <span className="mf-atelier-step-num">03</span>
                  <div style={{ minWidth: 0 }}>
                    <div style={{ fontSize: '0.84rem', fontWeight: 600 }}>Interviews</div>
                    <div className="mf-hint" style={{ fontSize: '0.72rem' }}>{rounds.length} scheduled</div>
                  </div>
                </div>
                <div className="mf-atelier-pipeline-step" data-state={pipelineState.offer}>
                  <span className="mf-atelier-step-num">04</span>
                  <div style={{ minWidth: 0 }}>
                    <div style={{ fontSize: '0.84rem', fontWeight: 600 }}>Deal &amp; Vault</div>
                    <div className="mf-hint" style={{ fontSize: '0.72rem' }}>{isOfferOrBeyond ? selected.status : 'After shortlist'}</div>
                  </div>
                </div>
              </section>

              <div className="mf-row-between" style={{ flexWrap: 'wrap', gap: '0.5rem' }}>
                <Link href={`/applications?tab=${tab}`} className="mf-btn mf-btn-ghost mf-btn-sm">
                  <ArrowLeft size={14} /> All applications
                </Link>
                <div className="mf-atelier-tab-bar" role="group" aria-label="Application stages">
                  <Link
                    href={`/applications?tab=${tab}&app=${encodeURIComponent(selected.id)}&step=review`}
                    className={`mf-btn mf-btn-sm ${step === 'review' ? 'mf-btn-primary' : 'mf-btn-ghost'}`}
                  >
                    1. Review &amp; consent
                  </Link>
                  {interviewsUnlocked ? (
                    <Link
                      href={`/applications?tab=${tab}&app=${encodeURIComponent(selected.id)}&step=interviews`}
                      className={`mf-btn mf-btn-sm ${step === 'interviews' ? 'mf-btn-primary' : 'mf-btn-ghost'}`}
                    >
                      2. Interviews ({rounds.length})
                    </Link>
                  ) : (
                    <span className="mf-btn mf-btn-ghost mf-btn-sm" aria-disabled="true" style={{ opacity: 0.55, cursor: 'not-allowed' }}>
                      <Lock size={13} /> 2. Interviews (shortlist first)
                    </span>
                  )}
                  <Link
                    href={`/applications?tab=${tab}&app=${encodeURIComponent(selected.id)}&step=messages`}
                    className={`mf-btn mf-btn-sm ${step === 'messages' ? 'mf-btn-primary' : 'mf-btn-ghost'}`}
                  >
                    3. Messages ({messages.length})
                  </Link>
                </div>
              </div>

              <div className="mf-atelier-split-7-5">
                <div className="mf-stack">
              {step === 'review' && (
                <section className="mf-atelier-card mf-stack">
                  <div className="mf-row-between">
                    <div>
                      <h2 className="mf-h2" style={{ margin: 0 }}>{selected.opportunityTitle || 'Role call'}</h2>
                      <div className="mf-muted">{selected.projectTitle} · v{selected.version}</div>
                    </div>
                    <Badge tone={STATUS_TONE[selected.status] ?? 'info'}>{selected.status}</Badge>
                  </div>

                  <div className="mf-card-subtle">
                    <div className="mf-hint">Cover note</div>
                    <p style={{ margin: '0.25rem 0 0' }}>{selected.coverNote || 'No cover note provided.'}</p>
                    <div className="mf-hint" style={{ marginTop: '0.5rem' }}>Qualifying basis: <strong>{selected.qualifyingBasis}</strong></div>
                  </div>

                  <ErrorBoundary>
                    <ApplicationAgreement key={selected.id} applicationId={selected.id} opportunityId={selected.opportunityId} owner={canManageTeam} onChoose={canManageInterviews ? (number,title) => { setRoundNumber(number); setRoundTitle(title); } : undefined} />
                  </ErrorBoundary>
                  {selected.respectfulMessage && (
                    <Alert tone="info"><strong>Decision note:</strong> {selected.respectfulMessage}</Alert>
                  )}

                  {canManageTeam ? (
                    <div className="mf-stack-sm">
                      <div className="mf-row" style={{ gap: '0.4rem' }}>
                        {selected.applicantEmail ? (
                          <Badge tone="success"><ShieldCheck size={12} /> Consented email: {selected.applicantEmail}</Badge>
                        ) : (
                          <Badge tone="warning"><EyeOff size={12} /> Email hidden until applicant consents</Badge>
                        )}
                      </div>
                      <form onSubmit={handleDecision} className="mf-stack-sm" style={{ borderTop: '1px solid var(--mf-border)', paddingTop: '0.75rem' }}>
                        <h3 className="mf-h3" style={{ margin: 0 }}><UserCheck size={16} style={{ verticalAlign: '-3px' }} /> Human hiring decision</h3>
                        <Field htmlFor="dec-status" label="Next status">
                          <select id="dec-status" className="mf-select" value={decisionStatus} onChange={(e) => setDecisionStatus(e.target.value)}>
                            <option value="UNDER_REVIEW">Under review</option>
                            <option value="SHORTLISTED">Shortlisted (unlocks Interviews)</option>
                            <option value="INTERVIEWING">Interviewing</option>
                            <option value="REJECTED">Rejected</option>
                          </select>
                        </Field>
                        <Field htmlFor="dec-msg" label="Respectful candidate message" hint="Required (5+ chars) when rejecting.">
                          <textarea id="dec-msg" className="mf-textarea" value={respectfulMessage} onChange={(e) => setRespectfulMessage(e.target.value)} placeholder="Clear, respectful update for the candidate…" />
                        </Field>
                        <Field htmlFor="dec-notes" label="Private owner notes (never shown to applicant or delegates)">
                          <input id="dec-notes" className="mf-input" value={internalNotes} onChange={(e) => setInternalNotes(e.target.value)} placeholder="Internal panel notes…" />
                        </Field>
                        <button type="submit" className="mf-btn mf-btn-primary mf-btn-sm" disabled={busy}>
                          <CheckCircle2 size={15} /> Record human decision
                        </button>
                      </form>
                      <Disclosure summary={`Team delegates (${delegates.filter((d) => !d.revokedAt).length} active)`}>
                        <form onSubmit={handleGrantDelegate} className="mf-stack-sm">
                          {delegates.length > 0 && (
                            <div className="mf-stack-sm">
                              {delegates.map((d) => (
                                <div key={d.id} className="mf-card-subtle mf-row-between" style={{ gap: '0.5rem', flexWrap: 'wrap' }}>
                                  <span className="mf-hint">{d.scope} · {d.delegateId.slice(0, 8)}… · {d.revokedAt ? 'Revoked' : `until ${new Date(d.expiresAt).toLocaleString()}`}</span>
                                  {!d.revokedAt && (
                                    <button type="button" className="mf-btn mf-btn-danger mf-btn-sm" disabled={busy} onClick={() => void handleRevokeDelegate(d.id)}>Revoke</button>
                                  )}
                                </div>
                              ))}
                            </div>
                          )}
                          <div className="mf-stack-sm">
                            <AccountHandlePicker
                              id={`delegate-picker-${selected.id}`}
                              label={delegatePickerLabel}
                              value={delegateAccountId || null}
                              onSelect={(acc) => setDelegateAccountId(acc?.accountId ?? '')}
                              excludeAccountIds={account ? [account.accountId] : undefined}
                            />
                            <div className="mf-row" style={{ gap: '0.5rem', flexWrap: 'wrap' }}>
                              <select aria-label="Delegate scope" className="mf-select" style={{ width: 'auto' }} value={delegateScope} onChange={(e) => setDelegateScope(e.target.value as 'COORDINATOR' | 'INBOX_RESPONDER')}>
                                <option value="COORDINATOR">Coordinator (interviews)</option>
                                <option value="INBOX_RESPONDER">Inbox responder (messages)</option>
                              </select>
                              <button type="submit" className="mf-btn mf-btn-secondary mf-btn-sm" disabled={busy || !delegateAccountId.trim()}>Grant</button>
                            </div>
                          </div>
                        </form>
                      </Disclosure>
                      {['SHORTLISTED', 'INTERVIEWING'].includes(selected.status) && (
                        <Disclosure summary="Draft / issue offer">
                          <div className="mf-stack-sm">
                            <p className="mf-hint" style={{ margin: 0 }}>
                              Requires verified identity + READY Studio Vault before issuing. Negotiate exact paid/unpaid terms here, then refine revisions and set the onboarding deadline on the offer screen.
                            </p>
                            <div className="mf-grid-2">
                              <Field htmlFor={`off-type-${selected.id}`} label="Engagement type">
                                <select id={`off-type-${selected.id}`} className="mf-select" defaultValue="CONTRACT">
                                  <option value="CONTRACT">Contract</option>
                                  <option value="FREELANCE">Freelance</option>
                                  <option value="EMPLOYEE">Employee</option>
                                  <option value="INTERNSHIP">Internship</option>
                                  <option value="VOLUNTEER">Volunteer</option>
                                </select>
                              </Field>
                              <Field htmlFor={`off-pay-${selected.id}`} label="Pay status">
                                <select id={`off-pay-${selected.id}`} className="mf-select" defaultValue="PAID">
                                  <option value="PAID">Paid</option>
                                  <option value="UNPAID">Unpaid / credit</option>
                                </select>
                              </Field>
                            </div>
                            <div className="mf-grid-2">
                              <Field htmlFor={`off-amt-${selected.id}`} label="Negotiated amount (if paid)">
                                <input id={`off-amt-${selected.id}`} type="number" min="0" step="0.01" defaultValue="5000" className="mf-input" />
                              </Field>
                              <Field htmlFor={`off-basis-${selected.id}`} label="Pay basis & currency (INR)">
                                <select id={`off-basis-${selected.id}`} className="mf-select" defaultValue="DAY">
                                  <option value="HOUR">Per hour</option>
                                  <option value="DAY">Per day</option>
                                  <option value="WEEK">Per week</option>
                                  <option value="MONTH">Per month</option>
                                  <option value="PROJECT">Per project</option>
                                </select>
                              </Field>
                            </div>
                            <Field htmlFor={`off-duties-${selected.id}`} label="Duties summary">
                              <input id={`off-duties-${selected.id}`} className="mf-input" defaultValue={`Engagement for ${selected.opportunityTitle || 'role call'}`} />
                            </Field>
                            <div className="mf-row" style={{ flexWrap: 'wrap' }}>
                              <button
                                type="button"
                                className="mf-btn mf-btn-primary mf-btn-sm"
                                disabled={busy}
                                onClick={async () => {
                                  const engagementType = (document.getElementById(`off-type-${selected.id}`) as HTMLSelectElement)?.value || 'CONTRACT';
                                  const payStatus = (document.getElementById(`off-pay-${selected.id}`) as HTMLSelectElement)?.value || 'PAID';
                                  const amount = Number((document.getElementById(`off-amt-${selected.id}`) as HTMLInputElement)?.value || 0);
                                  const payBasis = (document.getElementById(`off-basis-${selected.id}`) as HTMLSelectElement)?.value || 'DAY';
                                  const dutiesSummary = (document.getElementById(`off-duties-${selected.id}`) as HTMLInputElement)?.value?.trim() || `Engagement for ${selected.opportunityTitle || 'role call'}`;
                                  setBusy(true);
                                  const res = await apiPost<'engagements/offers/draft', { offer: { id: string } }>('engagements/offers/draft', {
                                      applicationId: selected.id,
                                      engagementType,
                                      payStatus,
                                      currency: payStatus === 'PAID' ? 'INR' : undefined,
                                      amount: payStatus === 'PAID' ? amount : undefined,
                                      payBasis: payStatus === 'PAID' ? payBasis : undefined,
                                      dutiesSummary,
                                      termsText: 'Engagement agreement subject to 8-step Studio Vault onboarding, confidentiality rules, and explicit owner authorization.',
                                  });
                                  setBusy(false);
                                  if (res.ok && res.data.offer?.id) {
                                    router.push(`/offers/${res.data.offer.id}`);
                                  } else if (res.error === 'OFFER_ALREADY_EXISTS') {
                                    router.push('/engagements');
                                  } else {
                                    setNotice({ tone: 'warning', text: formatApiError(res.error, res.status) });
                                  }
                                }}
                              >
                                Create offer draft
                              </button>
                              <Link href="/engagements" className="mf-btn mf-btn-secondary mf-btn-sm">Offers &amp; Onboarding</Link>
                            </div>
                          </div>
                        </Disclosure>
                      )}
                    </div>
                  ) : selected.isDelegate ? (
                    <Alert tone="info">
                      You have scoped delegate access ({selected.canCoordinate ? 'Coordinator' : 'Inbox responder'}). Final hiring decisions, private notes, and candidate contact emails remain owner-only.
                    </Alert>
                  ) : (
                    <div className="mf-stack-sm">
                      <ToggleSwitch
                        id="consent-email"
                        label="Share my verified email with this project owner"
                        checked={selected.contactConsentEmail}
                        disabled={busy}
                        onCheckedChange={(v) => void toggleConsent(selected, 'email', v)}
                      />
                      <ToggleSwitch
                        id="consent-phone"
                        label="Share my verified phone with this project owner"
                        checked={selected.contactConsentPhone}
                        disabled={busy}
                        onCheckedChange={(v) => void toggleConsent(selected, 'phone', v)}
                      />
                      {!['WITHDRAWN', 'REJECTED'].includes(selected.status) && (
                        <div>
                          <button type="button" className="mf-btn mf-btn-danger mf-btn-sm" disabled={busy} onClick={() => void handleWithdraw(selected)}>
                            <XCircle size={15} /> Withdraw application
                          </button>
                        </div>
                      )}
                    </div>
                  )}
                </section>
              )}

              {step === 'interviews' && (
                <section className="mf-atelier-card mf-stack-sm">
                  <h2 className="mf-h2" style={{ margin: 0 }}><CalendarClock size={17} style={{ verticalAlign: '-3px' }} /> Interview rounds</h2>
                  {rounds.length === 0 ? (
                    <p className="mf-muted" style={{ margin: 0 }}>No interview rounds scheduled yet.</p>
                  ) : (
                    <div className="mf-stack-sm">
                      {rounds.map((r) => (
                        <div key={r.id} className="mf-card-subtle mf-stack-sm">
                          <div className="mf-row-between">
                            <strong>Round {r.roundNumber}: {r.title}</strong>
                            <div className="mf-row" style={{ gap: '0.35rem' }}>
                              <Badge tone="neutral">{r.durationMinutes ?? 30} min · v{r.planVersion ?? 1}</Badge>
                              <Badge tone={r.status === 'CANCELLED' ? 'danger' : 'info'}>{r.status}</Badge>
                            </div>
                          </div>
                          {r.scheduledAt && (
                            <time dateTime={new Date(r.scheduledAt).toISOString()}>
                              {new Date(r.scheduledAt).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'long' })}
                            </time>
                          )}
                          <div className="mf-hint">
                            {r.meetingUrl ? (
                              <a href={r.meetingUrl} target="_blank" rel="noopener noreferrer">{r.meetingUrl}</a>
                            ) : 'Meeting link pending'}
                          </div>
                          <div className="mf-row" style={{ flexWrap: 'wrap', gap: '0.4rem' }}>
                            <button type="button" className="mf-btn mf-btn-ghost mf-btn-sm" onClick={() => void handleToggleRevisions(r.id)}>
                              {revisionsByRound[r.id] ? 'Hide history' : 'Plan history'}
                            </button>
                            {canManageInterviews && r.status !== 'CANCELLED' && (
                              <>
                                <input
                                  aria-label={`Reschedule time for round ${r.roundNumber}`}
                                  type="datetime-local"
                                  className="mf-input"
                                  style={{ width: 'auto', minWidth: 190 }}
                                  value={rescheduleTimes[r.id] ?? ''}
                                  onChange={(e) => setRescheduleTimes((prev) => ({ ...prev, [r.id]: e.target.value }))}
                                />
                                <button type="button" className="mf-btn mf-btn-secondary mf-btn-sm" disabled={busy || !rescheduleTimes[r.id]} onClick={() => void handleRescheduleRound(r)}>
                                  Reschedule
                                </button>
                                <button type="button" className="mf-btn mf-btn-danger mf-btn-sm" disabled={busy} onClick={() => void handleCancelRound(r)}>
                                  Cancel round
                                </button>
                              </>
                            )}
                          </div>
                          {revisionsByRound[r.id] && (
                            <div className="mf-stack-sm" style={{ borderTop: '1px solid var(--mf-border)', paddingTop: '0.4rem' }}>
                              {revisionsByRound[r.id].map((rev) => (
                                <div key={rev.id} className="mf-hint">
                                  v{rev.version} · {rev.snapshot.status ?? 'UPDATED'} · {new Date(rev.createdAt).toLocaleString()}
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                  {canManageInterviews && !['WITHDRAWN', 'REJECTED'].includes(selected.status) && (
                    <>
                      <Disclosure summary={`My weekly availability windows (${availability.length})`}>
                        <form onSubmit={handleAddAvailability} className="mf-stack-sm">
                          {availability.length > 0 && (
                            <div className="mf-hint">{availability.map((w) => `${DAYS[w.dayOfWeek]} ${fmtMin(w.startMinute)}–${fmtMin(w.endMinute)} (${w.timezone})`).join(' · ')}</div>
                          )}
                          <div className="mf-row" style={{ gap: '0.4rem', flexWrap: 'wrap' }}>
                            <select aria-label="Availability day" className="mf-select" style={{ width: 'auto' }} value={availDay} onChange={(e) => setAvailDay(Number(e.target.value))}>
                              {DAYS.map((d, i) => <option key={d} value={i}>{d}</option>)}
                            </select>
                            <input aria-label="Start time" type="time" className="mf-input" style={{ width: 'auto' }} value={availStart} onChange={(e) => setAvailStart(e.target.value)} />
                            <input aria-label="End time" type="time" className="mf-input" style={{ width: 'auto' }} value={availEnd} onChange={(e) => setAvailEnd(e.target.value)} />
                            <button type="submit" className="mf-btn mf-btn-secondary mf-btn-sm" disabled={busy}>Save window</button>
                          </div>
                        </form>
                      </Disclosure>
                      <form onSubmit={handleScheduleRound} className="mf-stack-sm" style={{ borderTop: '1px solid var(--mf-border)', paddingTop: '0.75rem' }}>
                      <Field htmlFor="round-title" label={`Schedule round ${roundNumber} title`}>
                        <input id="round-title" className="mf-input" value={roundTitle} onChange={(e) => setRoundTitle(e.target.value)} placeholder="e.g. Director chemistry call" required />
                      </Field>
                      <Field htmlFor="round-time" label="Interview date and time" hint="Use your local time. Overlapping slots are blocked automatically.">
                        <input id="round-time" className="mf-input" type="datetime-local" value={roundTime} onChange={(e) => setRoundTime(e.target.value)} required />
                      </Field>
                      <Field htmlFor="round-duration" label="Duration">
                        <select id="round-duration" className="mf-select" value={roundDuration} onChange={(e) => setRoundDuration(Number(e.target.value))}>
                          <option value={15}>15 minutes</option>
                          <option value={30}>30 minutes</option>
                          <option value={45}>45 minutes</option>
                          <option value={60}>60 minutes</option>
                          <option value={90}>90 minutes</option>
                        </select>
                      </Field>
                      <Field htmlFor="round-url" label="Approved HTTPS meeting link" hint="Google Meet, Microsoft Teams, or Zoom only.">
                        <input id="round-url" className="mf-input" value={meetingUrl} onChange={(e) => setMeetingUrl(e.target.value)} placeholder="https://meet.google.com/abc-defg-hij" />
                      </Field>
                      <button type="submit" className="mf-btn mf-btn-secondary mf-btn-sm" disabled={busy || !roundTitle.trim() || !roundTime}>
                        Schedule round {roundNumber}
                      </button>
                    </form>
                    </>
                  )}
                </section>
              )}

              {step === 'messages' && (
                <section className="mf-atelier-card mf-stack-sm">
                  <h2 className="mf-h2" style={{ margin: 0 }}><MessageSquare size={17} style={{ verticalAlign: '-3px' }} /> Two-party inquiry inbox</h2>
                  {msgCursor && (
                    <div>
                      <button
                        type="button"
                        className="mf-btn mf-btn-ghost mf-btn-sm"
                        disabled={loadingOlder}
                        onClick={() => void loadOlderMessages()}
                      >
                        {loadingOlder ? 'Loading older messages…' : 'Load older messages'}
                      </button>
                    </div>
                  )}
                  {historyGap && (
                    <Alert tone="warning">
                      More than 30 new messages arrived since your last refresh. Older loaded messages are preserved below; reload the page if you need the intervening messages.
                    </Alert>
                  )}
                  {messages.length === 0 ? (
                    <p className="mf-muted" style={{ margin: 0 }}>No inquiry messages yet. Only authorized parties can view this thread.</p>
                  ) : (
                    <div ref={messageListRef} className="mf-stack-sm">
                      {messages.map((m) => (
                        <div
                          key={m.id}
                          data-message-id={m.id}
                          className="mf-card-subtle"
                          style={{ borderLeft: m.mine ? '3px solid var(--mf-accent)' : '3px solid var(--mf-border)', opacity: m.pending ? 0.72 : 1 }}
                        >
                          <div className="mf-row-between">
                            <span className="mf-hint">{m.mine ? 'You' : selected.isOwner || selected.isDelegate ? 'Applicant' : 'Hiring team'}</span>
                            <span className="mf-hint">
                              {m.pending ? 'Sending…' : m.failed ? 'Failed' : m.readAt ? 'Read' : m.deliveredAt ? 'Delivered' : 'Sent'}
                            </span>
                          </div>
                          <div>{m.body}</div>
                          {m.failed && m.pendingKey && (
                            <div className="mf-stack-sm" style={{ marginTop: '0.3rem', gap: '0.35rem' }}>
                              {m.errorText && (
                                <div className="mf-hint" role="alert" style={{ color: 'var(--mf-danger)' }}>
                                  {m.errorText}
                                </div>
                              )}
                              <div className="mf-row" style={{ gap: '0.4rem', flexWrap: 'wrap' }}>
                                <button type="button" className="mf-btn mf-btn-secondary mf-btn-sm" onClick={() => void handleRetryMessage(m.pendingKey!)}>
                                  Retry send
                                </button>
                                <button type="button" className="mf-btn mf-btn-ghost mf-btn-sm" onClick={() => handleEditFailedAsNew(m.pendingKey!)}>
                                  Edit as new
                                </button>
                              </div>
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                  {messagesAuthState === 'denied' && (
                    <Alert tone="danger">
                      You no longer have permission to view or draft messages for this application. Any cached draft for your account on this thread has been cleared.
                    </Alert>
                  )}
                  {messagesAuthState === 'unauthenticated' && (
                    <Alert tone="warning">
                      Your session expired. Sign in again to confirm access before recovering or sending drafts.
                    </Alert>
                  )}
                  {storageUnavailable && (
                    <p className="mf-hint" role="status" style={{ margin: 0 }}>
                      Browser storage is unavailable (private browsing or restricted mode). Drafts remain in memory for this tab only.
                    </p>
                  )}
                  {draftConflict && (
                    <Alert tone="warning">
                      <div className="mf-stack-sm" style={{ gap: '0.4rem' }}>
                        <span>
                          {draftConflict.kind === 'removed'
                            ? 'Your message draft was removed or sent in another tab.'
                            : 'Your message draft was changed in another tab.'}
                        </span>
                        <div className="mf-row" style={{ gap: '0.4rem', flexWrap: 'wrap' }}>
                          {draftConflict.kind === 'modified' && (
                            <button type="button" className="mf-btn mf-btn-secondary mf-btn-sm" onClick={handleReloadLatestDraft}>
                              Reload saved draft
                            </button>
                          )}
                          {msgText.length > 0 && (
                            <button type="button" className="mf-btn mf-btn-ghost mf-btn-sm" onClick={handleKeepMyDraft}>
                              Keep my edit
                            </button>
                          )}
                          <button type="button" className="mf-btn mf-btn-ghost mf-btn-sm" onClick={handleDiscardLocalDraft}>
                            Clear composer
                          </button>
                        </div>
                      </div>
                    </Alert>
                  )}
                  <form onSubmit={handleSendMessage} className="mf-row" style={{ gap: '0.5rem' }}>
                    <input
                      aria-label="Inquiry message"
                      className="mf-input"
                      style={{ flex: 1 }}
                      value={msgText}
                      maxLength={2000}
                      disabled={messagesAuthState !== 'authorized'}
                      onChange={(e) => {
                        const next = e.target.value;
                        lastSubmittedRef.current = null;
                        draftRevisionRef.current += 1;
                        setComposerText(next);
                        persistDraft(next);
                      }}
                      placeholder={messagesAuthState === 'authorized' ? 'Ask or clarify role details…' : 'Confirm access to compose a message…'}
                    />
                    <button type="submit" className="mf-btn mf-btn-primary mf-btn-sm" disabled={messagesAuthState !== 'authorized' || !msgText.trim()}>
                      <Send size={14} /> Send
                    </button>
                  </form>
                </section>
              )}
                </div>

                {/* Right: Obsidian Hiring Activity & Audit Aside (live state only) */}
                <aside className="mf-atelier-sticky mf-obsidian-card mf-stack" aria-label="Application audit summary">
                  <div className="mf-row-between" style={{ gap: '0.5rem', flexWrap: 'wrap' }}>
                    <span className="mf-atelier-mono" style={{ fontSize: '0.68rem', letterSpacing: '0.12em', textTransform: 'uppercase', color: '#e58d6b' }}>
                      Audit Trail
                    </span>
                    <span className="mf-atelier-pill-tag">v{selected.version}</span>
                  </div>
                  <h3 className="mf-atelier-serif" style={{ margin: 0, fontSize: '1.55rem', color: '#f4efe8' }}>
                    Hiring Activity
                  </h3>
                  <div className="mf-atelier-timeline">
                    <div className="mf-atelier-timeline-item">
                      <span style={{ color: '#f4efe8', fontSize: '0.86rem', fontWeight: 500 }}>
                        Status: {selected.status}
                      </span>
                      <span className="mf-atelier-mono" style={{ color: 'rgba(244,239,232,0.58)', fontSize: '0.7rem' }}>
                        Basis: {selected.qualifyingBasis}
                      </span>
                    </div>
                    <div className="mf-atelier-timeline-item">
                      <span style={{ color: '#f4efe8', fontSize: '0.86rem', fontWeight: 500 }}>
                        Interview rounds: {rounds.length}
                      </span>
                      <span className="mf-atelier-mono" style={{ color: 'rgba(244,239,232,0.58)', fontSize: '0.7rem' }}>
                        {interviewsUnlocked ? 'Unlocked after shortlist' : 'Locked until shortlist'}
                      </span>
                    </div>
                    <div className="mf-atelier-timeline-item">
                      <span style={{ color: '#f4efe8', fontSize: '0.86rem', fontWeight: 500 }}>
                        Messages: {messages.length}
                      </span>
                      <span className="mf-atelier-mono" style={{ color: 'rgba(244,239,232,0.58)', fontSize: '0.7rem' }}>
                        Active delegates: {activeDelegatesCount}
                      </span>
                    </div>
                  </div>
                  <div className="mf-atelier-obs-panel">
                    <p className="mf-obsidian-muted" style={{ margin: 0, fontSize: '0.8rem', lineHeight: 1.5 }}>
                      Private owner notes, candidate emails, and final hiring decisions are strictly isolated behind scoped consent and PostgreSQL RLS.
                    </p>
                  </div>
                </aside>
              </div>
            </div>
          )}
        </TabsContent>
      </Tabs>
    </div>
  );
}

// Reset private notes, pending requests and drafts when the selected application changes.
function ApplicationRoute() {
  const params = useSearchParams();
  const { account } = useAuth();
  return <ApplicationsContent key={JSON.stringify([account?.accountId, params.get('tab'), params.get('app')])} />;
}

export default function ApplicationsPage() {
  return (
    <Suspense fallback={<div className="mf-card">Loading applications…</div>}>
      <ApplicationRoute />
    </Suspense>
  );
}
