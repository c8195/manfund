export const MAX_RSS_BYTES: number;
export const MAX_RSS_ITEMS: number;
export const MAX_RSS_REDIRECTS: number;
export const DEFAULT_RSS_TIMEOUT_MS: number;

export class PodcastValidationError extends Error {
  status: number;
  code: string;
  extra: unknown;
  constructor(status: number, code: string, extra?: unknown);
}

export interface PodcastRssOptions {
  allowLoopbackHttp?: boolean;
  testLoopbackTransport?: unknown;
  dnsLookup?: (hostname: string, options?: unknown) => Promise<Array<{ address: string; family: number }>>;
  maxRedirects?: number;
  timeoutMs?: number;
  maxBytes?: number;
}

export interface ParsedPodcastShow {
  title: string;
  description: string;
  authorName: string;
  imageUrl: string | null;
  websiteUrl: string | null;
  language: string;
}

export interface ParsedPodcastEpisode {
  guid: string;
  title: string;
  description: string;
  audioUrl: string;
  websiteUrl: string | null;
  mimeType: string;
  byteSize: number | null;
  durationSeconds: number | null;
  episodeNumber: number | null;
  publishedAt: string;
}

export interface ParsedPodcastFeed {
  format: 'rss2' | 'atom1';
  show: ParsedPodcastShow;
  episodes: ParsedPodcastEpisode[];
}

export interface SafePodcastFetchResult {
  ok: boolean;
  blockedSsrf: boolean;
  statusCode: number;
  reason: string | null;
  finalUrl: string;
  body: string;
}

export function isSsrfErrorCode(code: unknown): boolean;
export function validatePodcastTargetUrl(rawUrl: string, opts?: PodcastRssOptions, codePrefix?: string): string;
export function sanitizeRssText(raw: unknown, maxLen?: number): string;
export function parseItunesDuration(raw: unknown): number | null;
export function parsePodcastFeedXml(xmlInput: string | Buffer, opts?: PodcastRssOptions): ParsedPodcastFeed;
export function deduplicatePodcastEpisodes<T extends { guid?: string; audioUrl?: string; audio_url?: string; title?: string }>(
  incomingEpisodes?: T[],
  existingEpisodes?: Array<{ guid?: string; audioUrl?: string; audio_url?: string; title?: string }>,
): { episodes: T[]; deduplicatedCount: number };
export function fetchSafePodcastFeed(feedUrl: string, opts?: PodcastRssOptions): Promise<SafePodcastFetchResult>;
