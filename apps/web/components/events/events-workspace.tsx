'use client';

import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Bell,
  Calendar,
  Download,
  Edit3,
  ExternalLink,
  Flag,
  GitBranch,
  Lock,
  Plus,
  Radio,
  Trash2,
  Users,
} from 'lucide-react';
import Link from 'next/link';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Alert, Badge, EmptyState, ErrorBoundary, Field, Skeleton } from '../ui';
import { apiFetch, formatApiError } from '../../lib/api';
import { useAuth } from '../../lib/auth-context';
import { useI18n } from '../../lib/i18n';
import type { RealtimeEventEnvelope } from '../../lib/realtime-client';

import { type EventRow, type EventSessionNode, type GateRow, type IngestRunRow, computeClientLiveState, liveStateLabel, liveStateTone, safeHttpsUrl, toLocalDateTimeInput, EVENTS_COPY, type EventDetailPayload } from './copy-and-types';

export function EventsWorkspace() {
  const { account, addRealtimeListener } = useAuth();
  const { locale, t } = useI18n();
  const c = EVENTS_COPY[locale];
  const queryClient = useQueryClient();
  const accountKey = account?.accountId ?? 'anon';

  const [selectedEventId, setSelectedEventId] = useState<string>('');
  const [icsText, setIcsText] = useState('');
  const [icsEventTitle, setIcsEventTitle] = useState('');
  const [notice, setNotice] = useState<{ tone: 'info' | 'success' | 'danger'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  // Create Event form
  const [title, setTitle] = useState('');
  const [startsAt, setStartsAt] = useState('2026-12-28T10:00');
  const [endsAt, setEndsAt] = useState('2026-12-28T12:00');
  const [capacity, setCapacity] = useState(25);
  const [meetingUrl, setMeetingUrl] = useState('https://meet.google.com/abc-defg-hij');
  const [publicArea, setPublicArea] = useState('Online');

  // Organizer Session Upsert form (zero raw UUID inputs — parent selected by title dropdown)
  const [editingSessionId, setEditingSessionId] = useState<string | null>(null);
  const [sessParentId, setSessParentId] = useState<string>('');
  const [sessTitle, setSessTitle] = useState('');
  const [sessTrack, setSessTrack] = useState('');
  const [sessSpeakers, setSessSpeakers] = useState('');
  const [sessSpeakerHandles, setSessSpeakerHandles] = useState('');
  const [sessStartsAt, setSessStartsAt] = useState('2026-12-28T10:15');
  const [sessEndsAt, setSessEndsAt] = useState('2026-12-28T11:00');
  const [sessStreamUrl, setSessStreamUrl] = useState('');
  const [sessRoom, setSessRoom] = useState('');
  const [sessDesc, setSessDesc] = useState('');

  // Saved Alert & Takedown forms
  const [alertLabel, setAlertLabel] = useState('');
  const [alertQuery, setAlertQuery] = useState('');
  const [alertRegion, setAlertRegion] = useState('Hyderabad');
  const [tdSource, setTdSource] = useState('TMDB_CATALOG');
  const [tdReason, setTdReason] = useState('');

  const eventsBundleQuery = useQuery<{
    events: EventRow[];
    gates: GateRow[];
    runs: IngestRunRow[];
  }>({
    queryKey: ['events-list', accountKey],
    queryFn: async () => {
      const [eRes, gRes, rRes] = await Promise.all([
        apiFetch<{ events: EventRow[] }>('events/list'),
        apiFetch<{ gates: GateRow[] }>('events/catalog-gates'),
        apiFetch<{ gates: GateRow[]; runs: IngestRunRow[] }>('events/catalog-ingest-runs'),
      ]);
      if (!eRes.ok) {
        throw new Error(formatApiError(eRes.error, eRes.status));
      }
      return {
        events: eRes.data.events ?? [],
        gates: (rRes.ok && rRes.data.gates) ? rRes.data.gates : (gRes.ok ? (gRes.data.gates ?? []) : []),
        runs: rRes.ok ? (rRes.data.runs ?? []) : [],
      };
    },
  });

  const events = useMemo(() => eventsBundleQuery.data?.events ?? [], [eventsBundleQuery.data]);
  const gates = useMemo(() => eventsBundleQuery.data?.gates ?? [], [eventsBundleQuery.data]);
  const ingestRuns = useMemo(() => eventsBundleQuery.data?.runs ?? [], [eventsBundleQuery.data]);

  useEffect(() => {
    setSelectedEventId((prev) => (prev && events.some((x) => x.id === prev) ? prev : events[0]?.id ?? ''));
  }, [events]);

  const detailQuery = useQuery<EventDetailPayload | null>({
    queryKey: ['events-detail', selectedEventId, accountKey],
    enabled: Boolean(selectedEventId),
    queryFn: async () => {
      const res = await apiFetch<EventDetailPayload>(
        `events/detail?eventId=${encodeURIComponent(selectedEventId)}`,
      );
      if (!res.ok || !res.data.event) return null;
      return res.data;
    },
  });

  const detail = detailQuery.data ?? null;

  const selectedEventIdRef = useRef(selectedEventId);
  selectedEventIdRef.current = selectedEventId;

  useEffect(() => {
    return addRealtimeListener((env: RealtimeEventEnvelope) => {
      if (env.event !== 'event_session.updated') return;
      void queryClient.invalidateQueries({ queryKey: ['events-list'] });
      const payload = env.payload && typeof env.payload === 'object' ? env.payload : {};
      const updatedEventId = typeof payload.eventId === 'string' && payload.eventId ? payload.eventId : null;
      const activeEventId = selectedEventIdRef.current;
      if (activeEventId && (!updatedEventId || updatedEventId === activeEventId)) {
        void queryClient.invalidateQueries({ queryKey: ['events-detail', activeEventId] });
      }
    });
  }, [addRealtimeListener, queryClient]);

  const parentSessionOptions = useMemo(() => {
    if (!detail?.sessions) return [];
    return detail.sessions.filter((s) => s.id !== editingSessionId);
  }, [detail?.sessions, editingSessionId]);

  function resetSessionForm() {
    setEditingSessionId(null);
    setSessParentId('');
    setSessTitle('');
    setSessTrack('');
    setSessSpeakers('');
    setSessSpeakerHandles('');
    if (detail?.event) {
      setSessStartsAt(toLocalDateTimeInput(detail.event.startsAt));
      setSessEndsAt(toLocalDateTimeInput(detail.event.endsAt));
    }
    setSessStreamUrl('');
    setSessRoom('');
    setSessDesc('');
  }

  function startEditSession(sess: EventSessionNode) {
    setEditingSessionId(sess.id);
    setSessParentId(sess.parentSessionId ?? '');
    setSessTitle(sess.title);
    setSessTrack(sess.trackName ?? '');
    setSessSpeakers((sess.speakerNames ?? []).join(', '));
    setSessSpeakerHandles((sess.speakerHandles ?? []).map((h) => `@${h}`).join(', '));
    setSessStartsAt(toLocalDateTimeInput(sess.startsAt));
    setSessEndsAt(toLocalDateTimeInput(sess.endsAt));
    setSessStreamUrl(sess.streamUrl ?? '');
    setSessRoom(sess.roomOrArea ?? '');
    setSessDesc(sess.description ?? '');
  }

  async function createEvent(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setNotice(null);
    const res = await apiFetch<{ id?: string }>('events/create', {
      method: 'POST',
      body: {
        title,
        startsAt: new Date(startsAt).toISOString(),
        endsAt: new Date(endsAt).toISOString(),
        capacity: Number(capacity),
        publicArea,
        meetingUrl: meetingUrl.trim() || undefined,
      },
    });
    setBusy(false);
    if (!res.ok) {
      setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) });
      return;
    }
    setTitle('');
    if (res.data?.id) setSelectedEventId(res.data.id);
    await queryClient.invalidateQueries({ queryKey: ['events-list'] });
    setNotice({ tone: 'success', text: 'Free event published (paid ticketing disabled per ADR-012).' });
  }

  async function rsvp(eventId: string) {
    setBusy(true);
    setNotice(null);
    const res = await apiFetch<{ status: string; meetingUrl?: string | null }>('events/rsvp', {
      method: 'POST',
      body: { eventId },
    });
    setBusy(false);
    if (!res.ok) {
      setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) });
      return;
    }
    if (selectedEventId === eventId) {
      await queryClient.invalidateQueries({ queryKey: ['events-detail', eventId] });
    }
    setNotice({
      tone: 'success',
      text: res.data.status === 'CONFIRMED'
        ? `RSVP CONFIRMED! Meeting link: ${res.data.meetingUrl ?? 'TBD'}`
        : 'Event full — placed on WAITLIST (private link stays hidden).',
    });
  }

  async function fetchIcs(eventId: string, eventTitle: string, download = false) {
    const res = await apiFetch<{ ics: string }>(`events/ics?eventId=${encodeURIComponent(eventId)}`);
    if (!res.ok) {
      setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) });
      return;
    }
    setIcsText(res.data.ics);
    setIcsEventTitle(eventTitle);
    if (download && typeof window !== 'undefined') {
      const blob = new Blob([res.data.ics], { type: 'text/calendar;charset=utf-8' });
      const blobUrl = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = blobUrl;
      a.download = `${eventTitle.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'event'}.ics`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(blobUrl);
    }
    setNotice({ tone: 'success', text: '.ics calendar invite (with child sessions) generated below.' });
  }

  async function saveSession(e: React.FormEvent) {
    e.preventDefault();
    if (!detail?.event) return;
    setBusy(true);
    setNotice(null);
    const speakerNames = sessSpeakers.split(',').map((s) => s.trim()).filter(Boolean);
    const speakerHandles = sessSpeakerHandles
      .split(',')
      .map((s) => s.trim().replace(/^@/, '').toLowerCase())
      .filter(Boolean);

    const res = await apiFetch('events/sessions/upsert', {
      method: 'POST',
      body: {
        eventId: detail.event.id,
        ...(editingSessionId ? { id: editingSessionId } : {}),
        parentSessionId: sessParentId || null,
        title: sessTitle.trim(),
        trackName: sessTrack.trim(),
        speakerNames,
        speakerHandles,
        startsAt: new Date(sessStartsAt).toISOString(),
        endsAt: new Date(sessEndsAt).toISOString(),
        streamUrl: sessStreamUrl.trim() || null,
        roomOrArea: sessRoom.trim(),
        description: sessDesc.trim(),
      },
    });
    setBusy(false);
    if (!res.ok) {
      setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) });
      return;
    }
    const wasEdit = Boolean(editingSessionId);
    resetSessionForm();
    await queryClient.invalidateQueries({ queryKey: ['events-detail', detail.event.id] });
    setNotice({ tone: 'success', text: wasEdit ? 'Session updated.' : 'Child session added to event schedule.' });
  }

  async function deleteSession(sessionId: string) {
    if (!detail?.event) return;
    setBusy(true);
    setNotice(null);
    const res = await apiFetch('events/sessions/delete', {
      method: 'POST',
      body: { eventId: detail.event.id, sessionId },
    });
    setBusy(false);
    if (!res.ok) {
      setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) });
      return;
    }
    if (editingSessionId === sessionId) resetSessionForm();
    await queryClient.invalidateQueries({ queryKey: ['events-detail', detail.event.id] });
    setNotice({ tone: 'success', text: 'Session removed from schedule.' });
  }

  async function saveAlert(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setNotice(null);
    const res = await apiFetch('events/alerts', {
      method: 'POST',
      body: { label: alertLabel, queryText: alertQuery, region: alertRegion },
    });
    setBusy(false);
    if (!res.ok) {
      setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) });
      return;
    }
    setAlertLabel('');
    setAlertQuery('');
    setNotice({ tone: 'success', text: 'Saved search alert created.' });
  }

  async function submitTakedown(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setNotice(null);
    const res = await apiFetch('events/takedown', {
      method: 'POST',
      body: { sourceKey: tdSource, reason: tdReason },
    });
    setBusy(false);
    if (!res.ok) {
      setNotice({ tone: 'danger', text: formatApiError(res.error, res.status) });
      return;
    }
    setTdReason('');
    setNotice({ tone: 'success', text: 'Attribution correction/takedown request filed.' });
  }

  function renderSessionNode(node: EventSessionNode, depth: number) {
    const safeStream = safeHttpsUrl(node.streamUrl);
    const sessionState = computeClientLiveState(node.startsAt, node.endsAt, detail?.event?.status, node.liveState);
    return (
      <div
        key={node.id}
        className="mf-card-subtle mf-stack-sm"
        data-testid={`event-session-${node.id}`}
        style={{
          marginLeft: depth > 0 ? `${Math.min(depth, 3) * 1}rem` : undefined,
          borderLeft: depth > 0 ? '3px solid var(--mf-primary)' : undefined,
        }}
      >
        <div className="mf-row-between" style={{ alignItems: 'flex-start' }}>
          <div style={{ minWidth: 0, flex: 1 }}>
            <div className="mf-row" style={{ gap: '0.4rem' }}>
              <strong>{node.title}</strong>
              <Badge tone={liveStateTone(sessionState)}>
                {sessionState === 'LIVE_NOW' && <Radio size={11} />}
                <span>{liveStateLabel(sessionState)}</span>
              </Badge>
              {node.trackName && <Badge tone="neutral">{node.trackName}</Badge>}
            </div>
            <div className="mf-hint" style={{ marginTop: '0.2rem' }}>
              {new Date(node.startsAt).toLocaleString()} – {new Date(node.endsAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
              {node.roomOrArea ? ` · ${node.roomOrArea}` : ''}
            </div>
            {(node.speakerNames.length > 0 || node.speakerHandles.length > 0) && (
              <div className="mf-muted" style={{ fontSize: '0.82rem', marginTop: '0.2rem' }}>
                <Users size={12} style={{ verticalAlign: '-2px', marginRight: 4 }} />
                {node.speakerNames.join(', ')}
                {node.speakerHandles.length > 0 && (
                  <span className="mf-mono" style={{ marginLeft: node.speakerNames.length > 0 ? '0.4rem' : 0 }}>
                    {node.speakerHandles.map((h) => `@${h}`).join(', ')}
                  </span>
                )}
              </div>
            )}
          </div>

          {detail?.isOrganizer && (
            <div className="mf-row" style={{ gap: '0.3rem' }}>
              <button
                type="button"
                className="mf-btn mf-btn-ghost mf-btn-sm"
                title="Add child session"
                aria-label={`Add child session under ${node.title}`}
                onClick={() => {
                  resetSessionForm();
                  setSessParentId(node.id);
                }}
              >
                <Plus size={13} />
              </button>
              <button
                type="button"
                className="mf-btn mf-btn-ghost mf-btn-sm"
                aria-label={`Edit session ${node.title}`}
                onClick={() => startEditSession(node)}
              >
                <Edit3 size={13} />
              </button>
              <button
                type="button"
                className="mf-btn mf-btn-ghost mf-btn-sm"
                aria-label={`Delete session ${node.title}`}
                data-testid={`delete-session-${node.id}`}
                onClick={() => void deleteSession(node.id)}
              >
                <Trash2 size={13} />
              </button>
            </div>
          )}
        </div>

        {node.description && <p className="mf-muted" style={{ margin: 0, fontSize: '0.84rem' }}>{node.description}</p>}

        {safeStream ? (
          <div>
            <a
              href={safeStream}
              target="_blank"
              rel="noopener noreferrer"
              className="mf-btn mf-btn-secondary mf-btn-sm"
              data-testid={`session-stream-link-${node.id}`}
            >
              <ExternalLink size={12} />
              <span>{c.joinSessionStream}</span>
            </a>
          </div>
        ) : (
          <div className="mf-hint">
            <Lock size={11} style={{ verticalAlign: '-1px', marginRight: 4 }} />
            {c.streamLockedHint}
          </div>
        )}

        {Array.isArray(node.children) && node.children.length > 0 && (
          <div className="mf-stack-sm">
            {node.children.map((child) => renderSessionNode(child, depth + 1))}
          </div>
        )}
      </div>
    );
  }

  return (
    <ErrorBoundary>
    <div className="mf-stack" data-testid="events-page">
      <div className="mf-page-head">
        <div>
          <p className="mf-eyebrow">{c.eyebrow}</p>
          <h1 className="mf-h1">{c.heading}</h1>
          <p className="mf-lead">{c.lead}</p>
        </div>
        <div className="mf-row" style={{ gap: '0.5rem' }}>
          <Link href="/podcasts" className="mf-btn mf-btn-secondary mf-btn-sm">
            {c.podcastsLink}
          </Link>
          <Badge tone="info"><Calendar size={12} /> {c.freeRsvpBadge}</Badge>
        </div>
      </div>

      {notice && <Alert tone={notice.tone}>{notice.text}</Alert>}

      <div className="mf-grid-2">
        {/* Left column: Upcoming Events + Event Detail / Session Tree + Create Event */}
        <div className="mf-stack">
          <section className="mf-card mf-stack-sm" aria-labelledby="events-list-heading" data-testid="events-list">
            <h2 id="events-list-heading" className="mf-h2">{c.eventsListHeading} ({events.length})</h2>
            {eventsBundleQuery.isLoading ? (
              <Skeleton count={3} label={t('loading')} />
            ) : events.length === 0 ? (
              <EmptyState
                title={c.emptyEvents}
                body={t('emptyBody')}
              />
            ) : (
              events.map((ev) => {
                const state = computeClientLiveState(ev.starts_at, ev.ends_at, ev.status, ev.liveState);
                const selected = selectedEventId === ev.id;
                return (
                  <div
                    key={ev.id}
                    className="mf-card-subtle mf-stack-sm"
                    data-testid={`event-card-${ev.id}`}
                    style={{
                      borderColor: selected ? 'var(--mf-primary)' : undefined,
                      background: selected ? 'var(--mf-primary-soft)' : undefined,
                    }}
                  >
                    <div className="mf-row-between" style={{ alignItems: 'flex-start' }}>
                      <div style={{ minWidth: 0, flex: 1 }}>
                        <div className="mf-row" style={{ gap: '0.4rem' }}>
                          <strong>{ev.title}</strong>
                          <Badge tone={liveStateTone(state)} data-testid={`event-live-badge-${ev.id}`}>
                            {state === 'LIVE_NOW' && <Radio size={11} />}
                            <span>{liveStateLabel(state)}</span>
                          </Badge>
                        </div>
                        <div className="mf-muted">
                          {new Date(ev.starts_at).toLocaleString()} · {ev.is_online ? c.online : ev.public_area}
                        </div>
                      </div>
                      <Badge tone="success">{c.cap} {ev.capacity}</Badge>
                    </div>
                    <div className="mf-row" style={{ gap: '0.4rem' }}>
                      <button
                        type="button"
                        className={`mf-btn mf-btn-sm ${selected ? 'mf-btn-primary' : 'mf-btn-secondary'}`}
                        data-testid={`event-detail-btn-${ev.id}`}
                        onClick={() => setSelectedEventId(ev.id)}
                      >
                        <GitBranch size={13} />
                        <span>{selected ? c.viewingSchedule : c.sessionsDetail}</span>
                      </button>
                      {account && (
                        <button
                          type="button"
                          className="mf-btn mf-btn-primary mf-btn-sm"
                          disabled={busy}
                          data-testid={`event-rsvp-btn-${ev.id}`}
                          onClick={() => void rsvp(ev.id)}
                        >
                          {c.rsvpWaitlist}
                        </button>
                      )}
                      <button
                        type="button"
                        className="mf-btn mf-btn-secondary mf-btn-sm"
                        data-testid={`event-ics-btn-${ev.id}`}
                        onClick={() => void fetchIcs(ev.id, ev.title, false)}
                      >
                        <Download size={13} />
                        <span>.ics</span>
                      </button>
                    </div>
                  </div>
                );
              })
            )}
            {icsText && (
              <div className="mf-stack-sm">
                <div className="mf-row-between">
                  <span className="mf-hint">{c.icsExportHeading} ({icsEventTitle || 'Event'})</span>
                  {selectedEventId && (
                    <button
                      type="button"
                      className="mf-btn mf-btn-secondary mf-btn-sm"
                      onClick={() => void fetchIcs(selectedEventId, detail?.event?.title || icsEventTitle || 'event', true)}
                    >
                      <Download size={13} />
                      <span>{c.downloadIcs}</span>
                    </button>
                  )}
                </div>
                <pre className="mf-card-subtle mf-mono" data-testid="events-ics-preview" style={{ fontSize: '0.72rem', overflowX: 'auto' }}>
                  {icsText}
                </pre>
              </div>
            )}
          </section>

          {detail?.event && (
            <section className="mf-card mf-stack-sm" aria-labelledby="event-detail-heading" data-testid="event-detail-panel">
              <div className="mf-row-between" style={{ alignItems: 'flex-start' }}>
                <div>
                  <div className="mf-row" style={{ gap: '0.4rem', marginBottom: '0.25rem' }}>
                    <Badge tone={liveStateTone(detail.event.liveState)}>
                      {detail.event.liveState === 'LIVE_NOW' && <Radio size={11} />}
                      <span>{liveStateLabel(detail.event.liveState)}</span>
                    </Badge>
                    {detail.rsvpStatus && <Badge tone="success">RSVP: {detail.rsvpStatus}</Badge>}
                    {detail.isOrganizer && <Badge tone="info">{c.organizer}</Badge>}
                  </div>
                  <h2 id="event-detail-heading" className="mf-h2">{detail.event.title}</h2>
                  <p className="mf-muted" style={{ margin: 0 }}>
                    {new Date(detail.event.startsAt).toLocaleString()} – {new Date(detail.event.endsAt).toLocaleString()}
                    {' · '}
                    {detail.event.isOnline ? c.online : detail.event.publicArea}
                  </p>
                </div>
                <button
                  type="button"
                  className="mf-btn mf-btn-secondary mf-btn-sm"
                  data-testid="event-detail-ics-download"
                  onClick={() => void fetchIcs(detail.event.id, detail.event.title, true)}
                >
                  <Download size={13} />
                  <span>{c.exportIcs}</span>
                </button>
              </div>

              {detail.event.description && <p style={{ margin: 0 }}>{detail.event.description}</p>}

              {detail.event.meetingUrl ? (
                <Alert tone="success">
                  {c.confirmedJoinLink}{' '}
                  <a
                    href={safeHttpsUrl(detail.event.meetingUrl) ?? '#'}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="mf-mono"
                  >
                    {detail.event.meetingUrl}
                  </a>
                </Alert>
              ) : (
                <p className="mf-hint" style={{ margin: 0 }}>
                  <Lock size={12} style={{ verticalAlign: '-2px', marginRight: 4 }} />
                  {c.privateUrlHidden}
                </p>
              )}

              <div className="mf-stack-sm" data-testid="event-session-tree">
                <h3 className="mf-h3">
                  <GitBranch size={15} style={{ verticalAlign: '-2px', marginRight: 5 }} />
                  {c.sessionScheduleHeading} ({detail.sessions.length})
                </h3>
                {detail.sessionTree.length === 0 ? (
                  <p className="mf-muted" style={{ margin: 0 }}>{c.emptySessions}</p>
                ) : (
                  detail.sessionTree.map((node) => renderSessionNode(node, 0))
                )}
              </div>

              {detail.isOrganizer && (
                <form
                  className="mf-card-subtle mf-stack-sm"
                  onSubmit={saveSession}
                  aria-labelledby="session-form-heading"
                  data-testid="event-session-form"
                >
                  <div className="mf-row-between">
                    <strong id="session-form-heading">
                      {editingSessionId ? c.editSessionHeading : c.addChildSessionHeading}
                    </strong>
                    {editingSessionId && (
                      <button type="button" className="mf-btn mf-btn-ghost mf-btn-sm" onClick={resetSessionForm}>
                        {t('cancel')}
                      </button>
                    )}
                  </div>

                  <Field htmlFor="sess-parent" label={c.parentSessionLabel}>
                    <select
                      id="sess-parent"
                      data-testid="session-parent-select"
                      className="mf-select"
                      value={sessParentId}
                      onChange={(e) => setSessParentId(e.target.value)}
                    >
                      <option value="">{c.noParentSession}</option>
                      {parentSessionOptions.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.title}{s.trackName ? ` (${s.trackName})` : ''}
                        </option>
                      ))}
                    </select>
                  </Field>

                  <div className="mf-grid-2">
                    <Field htmlFor="sess-title" label={c.sessionTitleLabel}>
                      <input
                        id="sess-title"
                        data-testid="session-title-input"
                        className="mf-input"
                        value={sessTitle}
                        onChange={(e) => setSessTitle(e.target.value)}
                        placeholder="Camera Movement Workshop"
                        required
                        minLength={2}
                        maxLength={140}
                      />
                    </Field>
                    <Field htmlFor="sess-track" label={c.trackNameLabel}>
                      <input
                        id="sess-track"
                        data-testid="session-track-input"
                        className="mf-input"
                        value={sessTrack}
                        onChange={(e) => setSessTrack(e.target.value)}
                        placeholder="Cinematography"
                        maxLength={80}
                      />
                    </Field>
                  </div>

                  <div className="mf-grid-2">
                    <Field htmlFor="sess-speakers" label={c.speakerNamesLabel}>
                      <input
                        id="sess-speakers"
                        data-testid="session-speakers-input"
                        className="mf-input"
                        value={sessSpeakers}
                        onChange={(e) => setSessSpeakers(e.target.value)}
                        placeholder="Asha Menon, Vikram Rao"
                      />
                    </Field>
                    <Field htmlFor="sess-handles" label={c.speakerHandlesLabel}>
                      <input
                        id="sess-handles"
                        data-testid="session-handles-input"
                        className="mf-input"
                        value={sessSpeakerHandles}
                        onChange={(e) => setSessSpeakerHandles(e.target.value)}
                        placeholder="@ashamenon"
                      />
                    </Field>
                  </div>

                  <div className="mf-grid-2">
                    <Field htmlFor="sess-starts" label={c.startsAtLabel}>
                      <input
                        id="sess-starts"
                        data-testid="session-starts-input"
                        type="datetime-local"
                        className="mf-input"
                        value={sessStartsAt}
                        onChange={(e) => setSessStartsAt(e.target.value)}
                        required
                      />
                    </Field>
                    <Field htmlFor="sess-ends" label={c.endsAtLabel}>
                      <input
                        id="sess-ends"
                        data-testid="session-ends-input"
                        type="datetime-local"
                        className="mf-input"
                        value={sessEndsAt}
                        onChange={(e) => setSessEndsAt(e.target.value)}
                        required
                      />
                    </Field>
                  </div>

                  <div className="mf-grid-2">
                    <Field htmlFor="sess-room" label={c.roomLabel}>
                      <input
                        id="sess-room"
                        data-testid="session-room-input"
                        className="mf-input"
                        value={sessRoom}
                        onChange={(e) => setSessRoom(e.target.value)}
                        placeholder="Stage A"
                        maxLength={120}
                      />
                    </Field>
                    <Field htmlFor="sess-stream" label={c.streamUrlLabel}>
                      <input
                        id="sess-stream"
                        data-testid="session-stream-input"
                        type="url"
                        className="mf-input"
                        value={sessStreamUrl}
                        onChange={(e) => setSessStreamUrl(e.target.value)}
                        placeholder="https://stream.example.com/stage-a"
                      />
                    </Field>
                  </div>

                  <Field htmlFor="sess-desc" label={c.descriptionLabel}>
                    <textarea
                      id="sess-desc"
                      className="mf-textarea"
                      rows={2}
                      value={sessDesc}
                      onChange={(e) => setSessDesc(e.target.value)}
                      maxLength={4000}
                    />
                  </Field>

                  <button type="submit" className="mf-btn mf-btn-primary mf-btn-sm" disabled={busy} data-testid="session-save-btn">
                    {editingSessionId ? c.saveSessionBtn : c.addSessionBtn}
                  </button>
                </form>
              )}
            </section>
          )}

          {account && (
            <form className="mf-card mf-stack-sm" onSubmit={createEvent} data-testid="event-create-form">
              <h2 className="mf-h2">{c.hostHeading}</h2>
              <Field htmlFor="ev-title" label={c.titleLabel}>
                <input id="ev-title" className="mf-input" value={title} onChange={(e) => setTitle(e.target.value)} required />
              </Field>
              <div className="mf-grid-2">
                <Field htmlFor="ev-s" label={c.startsLabel}>
                  <input id="ev-s" type="datetime-local" className="mf-input" value={startsAt} onChange={(e) => setStartsAt(e.target.value)} required />
                </Field>
                <Field htmlFor="ev-e" label={c.endsLabel}>
                  <input id="ev-e" type="datetime-local" className="mf-input" value={endsAt} onChange={(e) => setEndsAt(e.target.value)} required />
                </Field>
              </div>
              <div className="mf-grid-2">
                <Field htmlFor="ev-c" label={c.capacityLabel}>
                  <input id="ev-c" type="number" min={1} max={5000} className="mf-input" value={capacity} onChange={(e) => setCapacity(Number(e.target.value))} />
                </Field>
                <Field htmlFor="ev-a" label={c.publicAreaLabel}>
                  <input id="ev-a" className="mf-input" value={publicArea} onChange={(e) => setPublicArea(e.target.value)} />
                </Field>
              </div>
              <Field htmlFor="ev-m" label={c.meetingUrlLabel}>
                <input id="ev-m" className="mf-input" value={meetingUrl} onChange={(e) => setMeetingUrl(e.target.value)} />
              </Field>
              <button type="submit" className="mf-btn mf-btn-primary" disabled={busy}>{c.publishEventBtn}</button>
            </form>
          )}
        </div>

        {/* Right column: Saved Alerts + License Gates + MF-076 Ingest Runs + Takedown */}
        <div className="mf-stack">
          {account && (
            <form className="mf-card mf-stack-sm" onSubmit={saveAlert}>
              <h2 className="mf-h2"><Bell size={16} /> {c.alertsHeading}</h2>
              <Field htmlFor="alert-label" label={c.alertLabelField}>
                <input id="alert-label" className="mf-input" placeholder={c.alertLabelField} value={alertLabel} onChange={(e) => setAlertLabel(e.target.value)} required />
              </Field>
              <div className="mf-grid-2">
                <Field htmlFor="alert-query" label={c.alertQueryField}>
                  <input id="alert-query" className="mf-input" placeholder="e.g. cinematographer" value={alertQuery} onChange={(e) => setAlertQuery(e.target.value)} required />
                </Field>
                <Field htmlFor="alert-region" label={c.alertRegionField}>
                  <input id="alert-region" className="mf-input" placeholder={c.alertRegionField} value={alertRegion} onChange={(e) => setAlertRegion(e.target.value)} />
                </Field>
              </div>
              <button type="submit" className="mf-btn mf-btn-secondary mf-btn-sm" disabled={busy}>{c.saveAlertBtn}</button>
            </form>
          )}

          <section className="mf-card mf-stack-sm" aria-labelledby="catalog-gates-heading" data-testid="mf076-catalog-panel">
            <h2 id="catalog-gates-heading" className="mf-h2"><Lock size={16} /> {c.gatesHeading}</h2>
            <p className="mf-hint" style={{ margin: 0 }}>
              {c.gatesHintPrefix}<span className="mf-mono">SKIPPED_LICENSE_DISABLED</span>{c.gatesHintSuffix}
            </p>
            {gates.map((g) => (
              <div key={g.source_key} className="mf-card-subtle mf-row-between" data-testid={`catalog-gate-${g.source_key}`}>
                <span className="mf-mono" style={{ fontSize: '0.82rem' }}>{g.source_key}</span>
                <Badge tone={g.enabled ? 'success' : 'warning'}>{g.enabled ? c.activeBadge : g.entitlement_status}</Badge>
              </div>
            ))}

            <div className="mf-stack-sm" style={{ marginTop: '0.35rem' }} data-testid="catalog-ingest-runs">
              <h3 className="mf-h3">{c.ingestRunsHeading} ({ingestRuns.length})</h3>
              {ingestRuns.length === 0 ? (
                <p className="mf-muted" style={{ margin: 0 }}>{c.noIngestRuns}</p>
              ) : (
                ingestRuns.slice(0, 8).map((run) => (
                  <div key={run.id} className="mf-card-subtle mf-stack-sm" style={{ padding: '0.65rem 0.85rem' }}>
                    <div className="mf-row-between">
                      <span className="mf-mono" style={{ fontSize: '0.78rem' }}>{run.sourceKey}</span>
                      <Badge tone={run.status === 'SKIPPED_LICENSE_DISABLED' ? 'warning' : 'neutral'}>
                        {run.status}
                      </Badge>
                    </div>
                    <div className="mf-hint">
                      {run.note || c.gateClosed} · {c.budget} {run.rateBudgetRemaining} · {new Date(run.ranAt).toLocaleString()}
                    </div>
                  </div>
                ))
              )}
            </div>
          </section>

          {account && (
            <form className="mf-card mf-stack-sm" onSubmit={submitTakedown}>
              <h2 className="mf-h2"><Flag size={16} /> {c.takedownHeading}</h2>
              <Field htmlFor="td-source" label={c.catalogSourceLabel}>
                <select id="td-source" className="mf-select" value={tdSource} onChange={(e) => setTdSource(e.target.value)}>
                  {gates.map((g) => <option key={g.source_key} value={g.source_key}>{g.source_key}</option>)}
                </select>
              </Field>
              <Field htmlFor="td-reason" label={c.reasonLabel}>
                <input id="td-reason" className="mf-input" placeholder={c.reasonLabel} value={tdReason} onChange={(e) => setTdReason(e.target.value)} required minLength={10} />
              </Field>
              <button type="submit" className="mf-btn mf-btn-secondary mf-btn-sm" disabled={busy}>{c.submitTakedownBtn}</button>
            </form>
          )}
        </div>
      </div>
    </div>
    </ErrorBoundary>
  );
}

