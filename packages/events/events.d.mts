import type { PodcastRssOptions } from './podcasts-rss.mjs';

export type EventLiveState = 'UPCOMING' | 'LIVE_NOW' | 'ENDED' | 'CANCELLED';

export interface ValidatedEventInput {
  title: string;
  startsIso: string;
  endsIso: string;
  capacity: number;
  meetingUrl: string | null;
}

export interface ValidatedEventSessionInput {
  id: string | null;
  parentSessionId: string | null;
  title: string;
  description: string;
  trackName: string;
  speakerNames: string[];
  speakerHandles: string[];
  streamUrl: string | null;
  roomOrArea: string;
  sortOrder: number;
  startsIso: string;
  endsIso: string;
}

export interface ValidatedPodcastShowInput {
  slug: string;
  title: string;
  feedUrl: string;
  description: string;
  authorName: string;
  imageUrl: string | null;
  websiteUrl: string | null;
  language: string;
  published: boolean;
}

export interface EventSessionTreeNode {
  id: string;
  eventId: string;
  parentSessionId: string | null;
  title: string;
  description: string;
  trackName: string;
  speakerNames: string[];
  speakerHandles: string[];
  streamUrl: string | null;
  roomOrArea: string;
  sortOrder: number;
  startsAt: string | Date;
  endsAt: string | Date;
  liveState: EventLiveState;
  children: EventSessionTreeNode[];
}

export function validateEventInput(input: {
  title?: unknown;
  startsAt?: unknown;
  endsAt?: unknown;
  capacity?: unknown;
  meetingUrl?: unknown;
  ticketPrice?: unknown;
}): ValidatedEventInput;

export function computeEventLiveState(
  eventOrSession?: {
    startsAt?: string | Date;
    starts_at?: string | Date;
    endsAt?: string | Date;
    ends_at?: string | Date;
    status?: string;
  },
  nowMs?: number,
): EventLiveState;

export function validateEventSessionInput(body?: Record<string, unknown>): ValidatedEventSessionInput;

export function validatePodcastShowInput(
  body?: Record<string, unknown>,
  opts?: PodcastRssOptions,
): ValidatedPodcastShowInput;

export function buildEventSessionTree(sessions?: Array<Record<string, unknown>>): EventSessionTreeNode[];

export function buildIcsInvite(input: {
  id: string;
  title: string;
  startsAt: string | Date;
  endsAt: string | Date;
}): string;

export function buildEventWithSessionsIcs(input?: {
  event?: Record<string, unknown>;
  sessions?: Array<Record<string, unknown>>;
  includePrivateJoinInfo?: boolean;
}): string;
