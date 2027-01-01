export interface SafeLinkInspection {
  allowed: boolean;
  risk: 'SAFE' | 'WARN' | 'BLOCKED';
  reasons: string[];
  interstitialRequired?: boolean;
  url?: string;
  hostname?: string;
}

export interface SafeLinkInspectOptions {
  strictSsrf?: boolean;
}

export type SafeLinkRulePattern = 'domain' | 'url' | 'subdomain';
export type SafeLinkRuleAction = 'allow' | 'warn' | 'block' | 'whitelist';
export type SafeLinkRuleEventType = 'addRule' | 'removeRule';

export interface SafeLinkRuleRecord {
  id?: number;
  eventType?: SafeLinkRuleEventType;
  event_type?: SafeLinkRuleEventType;
  url: string;
  pattern: SafeLinkRulePattern;
  action: SafeLinkRuleAction;
  reason?: string;
}

export interface SafeLinkRuleEvaluation {
  action: SafeLinkRuleAction | 'none';
  matchedPattern: SafeLinkRulePattern | null;
  reason: string | null;
}

export interface FeedItemInput {
  id?: string;
  guid?: string;
  title?: string;
  link?: string;
  summary?: string;
  contentHtml?: string;
  bodyHtml?: string;
  author?: string;
  creator?: string;
  publishedAt?: Date | string | number | null;
  updatedAt?: Date | string | number | null;
  tags?: string[];
}

export function normalizeSafeLinkHost(rawUrlOrHost: unknown): string;
export function isPrivateOrReservedHost(hostInput: unknown): boolean;
export function inspectSafeLink(rawUrl: unknown, options?: SafeLinkInspectOptions): SafeLinkInspection;
export function inspectDiscoverySafeLink(rawUrl: unknown): SafeLinkInspection;
export function normalizeSafeLinkRuleUrl(pattern: SafeLinkRulePattern, rawUrl: unknown): string;
export function evaluateSafeLinkRules(rawUrl: unknown, rules?: SafeLinkRuleRecord[]): SafeLinkRuleEvaluation;
export function sanitizeXmlText(value: unknown): string;
export function escapeXml(value: unknown): string;
export function escapeXmlAttribute(value: unknown): string;
export function sanitizeFeedHtml(html: unknown): string;
export function formatRfc822Utc(dateInput?: Date | string | number | null): string;
export function formatRfc3339Utc(dateInput?: Date | string | number | null): string;

export function buildRssFeed(input: {
  title?: string;
  link?: string;
  description?: string;
  selfUrl?: string;
  language?: string;
  items?: FeedItemInput[];
}): string;

export function buildAtomFeed(input: {
  id?: string;
  title?: string;
  link?: string;
  selfUrl?: string;
  updated?: Date | string | number | null;
  items?: FeedItemInput[];
}): string;
