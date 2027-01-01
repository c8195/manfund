/**
 * Pure domain helpers for Phase L5 + M9: Free Events, Multi-Session Hierarchy,
 * Live-Now State, RFC 5545 .ics Export, Podcasts & Licensed Catalog Gates.
 */
import { stripBidiChars } from '../platform/markdown-safe.mjs';
import { PodcastValidationError, validatePodcastTargetUrl } from './podcasts-rss.mjs';

const APPROVED_MEETING_RE = /^https:\/\/(meet\.google\.com|teams\.microsoft\.com|([a-z0-9-]+\.)?zoom\.us)\/[^@\s]+$/;
const STREAM_URL_RE = /^https:\/\/[^@\s]+$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PODCAST_SLUG_RE = /^[a-z0-9][a-z0-9_-]{1,64}$/;
const HANDLE_RE = /^[a-z0-9][a-z0-9_-]{2,29}$/;
const LANGUAGE_RE = /^[a-z]{2,3}(-[A-Za-z0-9]{2,8})?$/;

export function validateEventInput({ title, startsAt, endsAt, capacity, meetingUrl, ticketPrice }) {
  if (ticketPrice !== undefined && ticketPrice !== null && Number(ticketPrice) !== 0) {
    throw new Error('PAID_TICKETING_DISABLED_ADR012');
  }
  const t = stripBidiChars(String(title ?? '')).trim();
  const s = new Date(startsAt);
  const e = new Date(endsAt);
  const cap = Number(capacity);
  if (t.length < 3 || t.length > 140) throw new Error('INVALID_TITLE');
  if (Number.isNaN(s.getTime()) || Number.isNaN(e.getTime()) || e <= s) throw new Error('INVALID_EVENT_WINDOW');
  if (!Number.isInteger(cap) || cap < 1 || cap > 5000) throw new Error('INVALID_CAPACITY');
  const url = meetingUrl ? stripBidiChars(String(meetingUrl)).trim() : null;
  if (url && !APPROVED_MEETING_RE.test(url)) throw new Error('UNAPPROVED_MEETING_PROVIDER');
  return { title: t, startsIso: s.toISOString(), endsIso: e.toISOString(), capacity: cap, meetingUrl: url };
}

/**
 * Computes event or session live state ('UPCOMING' | 'LIVE_NOW' | 'ENDED' | 'CANCELLED').
 */
export function computeEventLiveState(eventOrSession = {}, nowMs = Date.now()) {
  const status = String(eventOrSession?.status ?? '').trim().toUpperCase();
  if (status === 'CANCELLED') {
    return 'CANCELLED';
  }
  const startRaw = eventOrSession?.startsAt ?? eventOrSession?.starts_at;
  const endRaw = eventOrSession?.endsAt ?? eventOrSession?.ends_at;
  const startMs = new Date(startRaw).getTime();
  const endMs = new Date(endRaw).getTime();
  const now = Number.isFinite(Number(nowMs)) ? Number(nowMs) : Date.now();
  if (Number.isNaN(startMs) || Number.isNaN(endMs)) {
    return 'UPCOMING';
  }
  if (now < startMs) return 'UPCOMING';
  if (now <= endMs) return 'LIVE_NOW';
  return 'ENDED';
}

/**
 * Validates and normalizes an event session payload (ADR-012 free-only, hierarchy & stream URL checks).
 */
export function validateEventSessionInput(body = {}) {
  const ticketPrice = body.ticketPrice ?? body.ticket_price;
  const ticketPriceEnabled = Boolean(body.ticketPriceEnabled ?? body.ticket_price_enabled ?? false);
  if (ticketPriceEnabled || (ticketPrice !== undefined && ticketPrice !== null && Number(ticketPrice) !== 0)) {
    throw new Error('PAID_TICKETING_DISABLED_ADR012');
  }

  const rawId = body.id ?? body.sessionId ?? body.session_id;
  let id = null;
  if (rawId !== undefined && rawId !== null && String(rawId).trim() !== '') {
    const cleanId = String(rawId).trim();
    if (!UUID_RE.test(cleanId)) throw new Error('INVALID_SESSION_ID');
    id = cleanId;
  }

  const rawParent = body.parentSessionId ?? body.parent_session_id;
  let parentSessionId = null;
  if (rawParent !== undefined && rawParent !== null && String(rawParent).trim() !== '') {
    const cleanParent = String(rawParent).trim();
    if (!UUID_RE.test(cleanParent)) throw new Error('INVALID_PARENT_SESSION_ID');
    if (id && cleanParent.toLowerCase() === id.toLowerCase()) {
      throw new Error('SESSION_HIERARCHY_CYCLE');
    }
    parentSessionId = cleanParent;
  }

  const title = stripBidiChars(String(body.title ?? '')).trim();
  if (title.length < 2 || title.length > 140) {
    throw new Error('INVALID_SESSION_TITLE');
  }

  const starts = new Date(body.startsAt ?? body.starts_at);
  const ends = new Date(body.endsAt ?? body.ends_at);
  if (Number.isNaN(starts.getTime()) || Number.isNaN(ends.getTime()) || ends <= starts) {
    throw new Error('INVALID_SESSION_WINDOW');
  }

  const description = stripBidiChars(String(body.description ?? '')).trim().slice(0, 4000);
  const trackName = stripBidiChars(String(body.trackName ?? body.track_name ?? '')).trim().slice(0, 80);
  const roomOrArea = stripBidiChars(String(body.roomOrArea ?? body.room_or_area ?? '')).trim().slice(0, 120);

  const rawSpeakerNames = Array.isArray(body.speakerNames ?? body.speaker_names)
    ? (body.speakerNames ?? body.speaker_names)
    : [];
  const speakerNames = rawSpeakerNames
    .map(n => stripBidiChars(String(n ?? '')).trim().slice(0, 80))
    .filter(Boolean)
    .slice(0, 16);

  const rawSpeakerHandles = Array.isArray(body.speakerHandles ?? body.speaker_handles)
    ? (body.speakerHandles ?? body.speaker_handles)
    : [];
  const speakerHandles = [];
  for (const rawH of rawSpeakerHandles.slice(0, 16)) {
    const h = stripBidiChars(String(rawH ?? '')).trim().replace(/^@/, '').toLowerCase();
    if (!h) continue;
    if (!HANDLE_RE.test(h)) {
      throw new Error('INVALID_SPEAKER_HANDLE');
    }
    speakerHandles.push(h);
  }

  const rawStreamUrl = body.streamUrl ?? body.stream_url;
  let streamUrl = null;
  if (rawStreamUrl !== undefined && rawStreamUrl !== null && String(rawStreamUrl).trim() !== '') {
    const cleanUrl = stripBidiChars(String(rawStreamUrl)).trim();
    if (!STREAM_URL_RE.test(cleanUrl)) {
      throw new Error('INVALID_STREAM_URL');
    }
    try {
      const parsed = new URL(cleanUrl);
      if (parsed.protocol !== 'https:' || parsed.username || parsed.password) {
        throw new Error('INVALID_STREAM_URL');
      }
      streamUrl = parsed.toString();
    } catch {
      throw new Error('INVALID_STREAM_URL');
    }
  }

  const rawOrder = body.sortOrder ?? body.sort_order ?? 0;
  const sortOrder = Number(rawOrder);
  if (!Number.isInteger(sortOrder) || sortOrder < -10000 || sortOrder > 10000) {
    throw new Error('INVALID_SORT_ORDER');
  }

  return {
    id,
    parentSessionId,
    title,
    description,
    trackName,
    speakerNames,
    speakerHandles,
    streamUrl,
    roomOrArea,
    sortOrder,
    startsIso: starts.toISOString(),
    endsIso: ends.toISOString(),
  };
}

/**
 * Validates and normalizes a non-monetized podcast show payload (ADR-012 + SSRF policy).
 */
export function validatePodcastShowInput(body = {}, opts = {}) {
  const monetizationEnabled = Boolean(body.monetizationEnabled ?? body.monetization_enabled ?? false);
  if (monetizationEnabled) {
    throw new PodcastValidationError(403, 'ADR_012_DISABLED');
  }

  const slug = stripBidiChars(String(body.slug ?? '')).trim().toLowerCase();
  if (!PODCAST_SLUG_RE.test(slug)) {
    throw new PodcastValidationError(400, 'INVALID_PODCAST_SLUG');
  }

  const title = stripBidiChars(String(body.title ?? '')).trim();
  if (title.length < 2 || title.length > 140) {
    throw new PodcastValidationError(400, 'INVALID_PODCAST_TITLE');
  }

  const feedUrl = validatePodcastTargetUrl(body.feedUrl ?? body.feed_url, opts, 'FEED_URL');

  const rawImageUrl = body.imageUrl ?? body.image_url;
  const imageUrl = rawImageUrl !== undefined && rawImageUrl !== null && String(rawImageUrl).trim() !== ''
    ? validatePodcastTargetUrl(rawImageUrl, opts, 'IMAGE_URL')
    : null;

  const rawWebsiteUrl = body.websiteUrl ?? body.website_url;
  const websiteUrl = rawWebsiteUrl !== undefined && rawWebsiteUrl !== null && String(rawWebsiteUrl).trim() !== ''
    ? validatePodcastTargetUrl(rawWebsiteUrl, opts, 'WEBSITE_URL')
    : null;

  const description = stripBidiChars(String(body.description ?? '')).trim().slice(0, 2000);
  const authorName = stripBidiChars(String(body.authorName ?? body.author_name ?? '')).trim().slice(0, 140);
  const rawLang = stripBidiChars(String(body.language ?? 'en')).trim();
  const language = LANGUAGE_RE.test(rawLang) ? rawLang : 'en';
  const published = body.published !== undefined ? Boolean(body.published) : true;

  return {
    slug,
    title,
    feedUrl,
    description,
    authorName,
    imageUrl,
    websiteUrl,
    language,
    published,
  };
}

/**
 * Builds a cycle-safe hierarchical session tree from flat session rows.
 */
export function buildEventSessionTree(sessions = []) {
  const byId = new Map();
  const normalized = [];

  for (const row of Array.isArray(sessions) ? sessions : []) {
    if (!row || !row.id) continue;
    const node = {
      id: row.id,
      eventId: row.eventId ?? row.event_id,
      parentSessionId: row.parentSessionId ?? row.parent_session_id ?? null,
      title: row.title,
      description: row.description ?? '',
      trackName: row.trackName ?? row.track_name ?? '',
      speakerNames: Array.isArray(row.speakerNames ?? row.speaker_names) ? (row.speakerNames ?? row.speaker_names) : [],
      speakerHandles: Array.isArray(row.speakerHandles ?? row.speaker_handles) ? (row.speakerHandles ?? row.speaker_handles) : [],
      streamUrl: row.streamUrl ?? row.stream_url ?? null,
      roomOrArea: row.roomOrArea ?? row.room_or_area ?? '',
      sortOrder: Number(row.sortOrder ?? row.sort_order ?? 0),
      startsAt: row.startsAt ?? row.starts_at,
      endsAt: row.endsAt ?? row.ends_at,
      liveState: row.liveState ?? computeEventLiveState(row),
      children: [],
    };
    byId.set(node.id, node);
    normalized.push(node);
  }

  const roots = [];
  for (const node of normalized) {
    const pid = node.parentSessionId;
    if (pid && pid !== node.id && byId.has(pid)) {
      // Guard against accidental cycles in input
      let cursor = byId.get(pid);
      let depth = 0;
      let cyclic = false;
      while (cursor && depth < 32) {
        if (cursor.id === node.id) {
          cyclic = true;
          break;
        }
        cursor = cursor.parentSessionId ? byId.get(cursor.parentSessionId) : null;
        depth += 1;
      }
      if (!cyclic) {
        byId.get(pid).children.push(node);
        continue;
      }
    }
    roots.push(node);
  }

  return roots;
}

function formatIcsUtc(value) {
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '19700101T000000Z';
  return d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
}

function escapeIcsText(value) {
  return stripBidiChars(String(value ?? ''))
    .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, ' ')
    .replace(/\\/g, '\\\\')
    .replace(/\r\n|\r|\n/g, '\\n')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,');
}

function sanitizeIcsId(value) {
  return stripBidiChars(String(value ?? ''))
    .replace(/[^a-zA-Z0-9._-]/g, '')
    .slice(0, 128) || 'event';
}

function sanitizeIcsUrl(rawUrl) {
  const clean = stripBidiChars(String(rawUrl ?? '')).replace(/[\r\n\x00-\x1f\x7f]/g, '').trim();
  if (!clean) return null;
  try {
    const parsed = new URL(clean);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

export function buildIcsInvite({ id, title, startsAt, endsAt }) {
  return [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//MAN-FUND//Free Community Events//EN',
    'BEGIN:VEVENT',
    `UID:${sanitizeIcsId(id)}@manfund.synthetic.invalid`,
    `SUMMARY:${escapeIcsText(title)}`,
    `DTSTART:${formatIcsUtc(startsAt)}`,
    `DTEND:${formatIcsUtc(endsAt)}`,
    'END:VEVENT',
    'END:VCALENDAR',
  ].join('\r\n');
}

/**
 * Generates an RFC 5545 VCALENDAR export containing the parent event VEVENT
 * and child session VEVENTs, enforcing MF-065 join/stream URL redaction.
 */
export function buildEventWithSessionsIcs({
  event,
  sessions = [],
  includePrivateJoinInfo = false,
} = {}) {
  const eventId = sanitizeIcsId(event?.id);
  const parentUid = `${eventId}@manfund.synthetic.invalid`;
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//MAN-FUND//Free Community Events//EN',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
  ];

  const dtStamp = formatIcsUtc(event?.createdAt ?? event?.created_at ?? event?.startsAt ?? event?.starts_at ?? Date.now());
  const evStatus = String(event?.status ?? '').toUpperCase() === 'CANCELLED' ? 'CANCELLED' : 'CONFIRMED';
  const publicArea = String(event?.publicArea ?? event?.public_area ?? '').trim();
  const privateVenue = includePrivateJoinInfo
    ? String(event?.venuePrivate ?? event?.venue_private_until_rsvp ?? '').trim()
    : '';
  const eventLocation = [publicArea, privateVenue].filter(Boolean).join(' — ');
  const eventUrl = includePrivateJoinInfo
    ? sanitizeIcsUrl(event?.meetingUrl ?? event?.meeting_url)
    : null;

  lines.push(
    'BEGIN:VEVENT',
    `UID:${parentUid}`,
    `DTSTAMP:${dtStamp}`,
    `SUMMARY:${escapeIcsText(event?.title)}`,
    `DTSTART:${formatIcsUtc(event?.startsAt ?? event?.starts_at)}`,
    `DTEND:${formatIcsUtc(event?.endsAt ?? event?.ends_at)}`,
    `STATUS:${evStatus}`,
  );
  if (event?.description) {
    lines.push(`DESCRIPTION:${escapeIcsText(event.description)}`);
  }
  if (eventLocation) {
    lines.push(`LOCATION:${escapeIcsText(eventLocation)}`);
  }
  if (eventUrl) {
    lines.push(`URL:${eventUrl}`);
  }
  lines.push('END:VEVENT');

  for (const session of Array.isArray(sessions) ? sessions : []) {
    if (!session || !session.id) continue;
    const sessId = sanitizeIcsId(session.id);
    const parentSessId = session.parentSessionId ?? session.parent_session_id ?? null;
    const relatedUid = parentSessId
      ? `${sanitizeIcsId(parentSessId)}@manfund.synthetic.invalid`
      : parentUid;

    const track = String(session.trackName ?? session.track_name ?? '').trim();
    const room = String(session.roomOrArea ?? session.room_or_area ?? '').trim();
    const speakers = Array.isArray(session.speakerNames ?? session.speaker_names)
      ? (session.speakerNames ?? session.speaker_names).filter(Boolean)
      : [];
    const descParts = [];
    if (session.description) descParts.push(String(session.description).trim());
    if (speakers.length > 0) descParts.push(`Speakers: ${speakers.join(', ')}`);
    const sessUrl = includePrivateJoinInfo
      ? sanitizeIcsUrl(session.streamUrl ?? session.stream_url)
      : null;

    lines.push(
      'BEGIN:VEVENT',
      `UID:${sessId}@manfund.synthetic.invalid`,
      `DTSTAMP:${dtStamp}`,
      `RELATED-TO;RELTYPE=PARENT:${relatedUid}`,
      `SUMMARY:${escapeIcsText(session.title)}`,
      `DTSTART:${formatIcsUtc(session.startsAt ?? session.starts_at)}`,
      `DTEND:${formatIcsUtc(session.endsAt ?? session.ends_at)}`,
      `STATUS:${evStatus}`,
    );
    if (track) {
      lines.push(`CATEGORIES:${escapeIcsText(track)}`);
    }
    if (room) {
      lines.push(`LOCATION:${escapeIcsText(room)}`);
    }
    if (descParts.length > 0) {
      lines.push(`DESCRIPTION:${escapeIcsText(descParts.join('\n'))}`);
    }
    if (sessUrl) {
      lines.push(`URL:${sessUrl}`);
    }
    lines.push('END:VEVENT');
  }

  lines.push('END:VCALENDAR');
  return lines.join('\r\n');
}
