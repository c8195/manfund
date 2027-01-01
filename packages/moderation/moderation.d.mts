import type { KeyObject } from 'node:crypto';
import type { KeyRing } from '../platform/crypto-envelope.mjs';

export const M8_MODERATION_ROUTES: Set<string>;
export const NOTIFICATION_POLICY_VALUES: readonly ['accept', 'filter', 'drop'];
export const ALL_NOTIFICATION_EVENT_TYPES: readonly string[];
export const MANDATORY_M8_NOTIFICATION_EVENTS: Set<string>;
export const VALID_FLAG_TARGET_TYPES: readonly string[];
export const VALID_FLAG_REASONS: readonly string[];
export const VALID_WARNING_SEVERITIES: readonly string[];
export const VALID_DOMAIN_BLOCK_SEVERITIES: readonly string[];
export const VALID_COMPLIANCE_SCOPES: readonly string[];
export const VALID_COMPLIANCE_FORMATS: readonly string[];
export const VALID_RETENTION_SCOPES: readonly string[];

export class ModerationValidationError extends Error {
  status: number;
  code: string;
  extra?: Record<string, unknown>;
  constructor(status: number, code: string, extra?: Record<string, unknown>);
}

export type NotificationPolicyAxis = 'accept' | 'filter' | 'drop';

export interface NotificationPolicyV2 {
  forNotFollowing: NotificationPolicyAxis;
  forNotFollowers: NotificationPolicyAxis;
  forNewAccounts: NotificationPolicyAxis;
  forPrivateMentions: NotificationPolicyAxis;
  forLimitedAccounts: NotificationPolicyAxis;
  forBots: NotificationPolicyAxis;
}

export function isTestLoopbackAllowed(opts?: { testLoopbackTransport?: unknown }): boolean;
export function normalizeNotificationPolicyInput(body?: Record<string, unknown>): NotificationPolicyV2;
export function normalizeDomainBlockDomain(raw: string): string;
export function obfuscateDomain(domain: string): string;
export function validateDomainBlockInput(body?: Record<string, unknown>): {
  domain: string;
  severity: 'silence' | 'suspend' | 'noop';
  reason: string;
  rejectMedia: boolean;
  rejectReports: boolean;
  obfuscate: boolean;
  publicComment: string;
  privateComment: string;
};
export function validateTargetUrlWithLoopbackPolicy(
  rawUrl: string,
  options?: { allowLoopbackHttp?: boolean; codePrefix?: string },
): string;
export function validatePushSubscriptionInput(
  body?: Record<string, unknown>,
  options?: { allowLoopbackHttp?: boolean },
): { endpoint: string; p256dh: string; authSecret: string; userAgent: string };
export function validateWebhookInput(
  body?: Record<string, unknown>,
  options?: { allowLoopbackHttp?: boolean },
): { name: string; targetUrl: string; eventTypes: string[]; secret?: string; enabled: boolean };
export function createWebhookKeyRing(): KeyRing;
export function buildWebhookAad(webhookId: string, ownerId: string): string;
export function generateVapidKeyPair(): {
  publicKey: KeyObject;
  privateKey: KeyObject;
  publicKeyBase64Url: string;
};
export function getRuntimeVapidKeys(): {
  publicKey: KeyObject;
  privateKey: KeyObject;
  publicKeyBase64Url: string;
};
export function buildVapidJwt(options: {
  audience: string;
  subject?: string;
  privateKey?: KeyObject;
  expiresInSeconds?: number;
  nowSec?: number;
}): string;
export function verifyVapidJwt(
  jwt: string,
  publicKey: KeyObject,
): { ok: boolean; header?: Record<string, unknown>; payload?: Record<string, unknown>; reason?: string };
export function sanitizeContentDispositionFilename(filename: string, fallback?: string): string;

export interface PinnedPostResponse {
  ok: boolean;
  transient: boolean;
  blockedSsrf: boolean;
  statusCode: number;
  body?: string;
  reason: string | null;
}

export function executePinnedPostRequest(options: {
  url: string;
  body?: string | Buffer;
  headers?: Record<string, string>;
  dnsLookup?: (...args: unknown[]) => Promise<Array<{ address: string; family?: number }>>;
  testLoopbackTransport?: unknown;
  timeoutMs?: number;
  maxResponseBytes?: number;
}): Promise<PinnedPostResponse>;
