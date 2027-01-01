import { NextRequest, NextResponse } from 'next/server';
import { readBoundedProxyBody, resolveProxyMaxBodyBytes } from '@/lib/proxy-body';
import {
  isTrustedHttpsRequest,
  resolveTrustedRequestOrigin,
} from '../../../../../../packages/platform/http-middleware.mjs';
import { isSandboxEnabled } from '../../../../../../packages/platform/runtime-config.mjs';
import {
  isReleaseServiceMode,
  resolvePublicRealtimeOrigin,
  resolveServiceUrl,
} from '../../../../../../packages/platform/service-discovery.mjs';
import {
  createTraceContext,
  normalizeMetricRoute,
  sharedTracer,
} from '../../../../../../packages/platform/telemetry.mjs';

const SESSION_COOKIE = 'mf_session';
const DEVICE_GROUP_COOKIE = 'mf_device_group';
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const DENIED_CACHEABLE_REL_PREFIXES = [
  'engagements/',
  'hiring/',
  'prodops/',
  'auth/',
  'governance/',
  'pilot/',
  'moderation/',
  'superset/',
  'sandbox/',
  'media/',
];

const PUBLIC_CACHEABLE_REL_PREFIXES = [
  'profile/taxonomy',
  'profile/crafts/details',
  'profile/public',
  'opportunities/search',
  'opportunities/list',
  'discovery/starter-packs',
  'discovery/collections',
  'discovery/trends',
  'discovery/og-card',
  'discovery/oembed',
  'discovery/.well-known/',
  'articles/list',
  'articles/detail',
  'articles/feed.rss',
  'articles/feed.atom',
  'events/list',
  'events/detail',
  'events/podcasts',
  'marketplace/search',
  'credits/public',
  'credits/orgs/showcases',
  'community/feed/timeline',
];

const OPENAPI_REL_RE = /^[a-z0-9_-]+\/openapi\.json$/;

function isPublicCacheableProxyPath(rel: string): boolean {
  for (const denied of DENIED_CACHEABLE_REL_PREFIXES) {
    if (rel === denied.slice(0, -1) || rel.startsWith(denied)) {
      return false;
    }
  }
  if (OPENAPI_REL_RE.test(rel)) {
    return true;
  }
  return PUBLIC_CACHEABLE_REL_PREFIXES.some(prefix =>
    prefix.endsWith('/') ? rel.startsWith(prefix) : rel === prefix || rel.startsWith(`${prefix}/`),
  );
}

const ALLOWED_PATHS = new Set([
  'auth/register',
  'auth/me',
  'auth/email/verify',
  'auth/email/change',
  'auth/otp/issue',
  'auth/otp/verify',
  'auth/consent',
  'auth/session/signin',
  'auth/session/revoke',
  'auth/session/revoke-all',
  'auth/security-events',
  'auth/openapi.json',
  'profile/handles/reserve',
  'profile/handles/rename',
  'profile/taxonomy',
  'profile/taxonomy/admin',
  'profile/portfolio/reel',
  'profile/portfolio/review',
  'profile/badge/review',
  'profile/crafts/details',
  'profile/create',
  'profile/onboarding/step',
  'profile/onboarding/resume',
  'profile/help/case',
  'profile/safety/report',
  'profile/portfolio',
  'profile/availability',
  'profile/skills',
  'profile/block',
  'profile/credential',
  'profile/badge',
  'profile/public',
  'profile/me',
  'profile/openapi.json',
  'opportunities/projects',
  'opportunities/projects/episodes',
  'opportunities/list',
  'opportunities/create',
  'opportunities/transition',
  'opportunities/search',
  'opportunities/assessments/tasks',
  'opportunities/assessments/room-invite',
  'opportunities/assessments/room-open',
  'opportunities/assessments/attempt',
  'opportunities/assessments/evaluate',
  'opportunities/assessments/appeal',
  'opportunities/assessments/appeal/decide',
  'opportunities/assessments/watermark',
  'opportunities/detail',
  'opportunities/drafts',
  'opportunities/drafts/submit',
  'opportunities/admin/review',
  'opportunities/openapi.json',
  'hiring/delegates',
  'hiring/delegates/grant',
  'hiring/delegates/revoke',
  'hiring/availability',
  'hiring/applications',
  'hiring/applications/submit',
  'hiring/applications/consent',
  'hiring/applications/withdraw',
  'hiring/applications/decide',
  'hiring/interviews',
  'hiring/plans',
  'hiring/plans/agreement',
  'hiring/plans/migrate',
  'hiring/qualifications',
  'hiring/qualifications/claim',
  'hiring/qualifications/review',
  'hiring/interviews/revisions',
  'hiring/interviews/schedule',
  'hiring/interviews/cancel',
  'hiring/interviews/reschedule',
  'hiring/messages',
  'hiring/messages/send',
  'hiring/messages/read',
  'hiring/notifications',
  'hiring/notifications/open',
  'hiring/notifications/preferences',
  'hiring/notifications/read',
  'hiring/vault',
  'hiring/vault/create',
  'hiring/vault/grant',
  'hiring/vault/revoke',
  'hiring/openapi.json',
  'engagements/capability-matrix',
  'engagements/vacancies/headcount',
  'engagements/vacancies/detail',
  'engagements/offers',
  'engagements/offers/detail',
  'engagements/offers/draft',
  'engagements/offers/issue',
  'engagements/offers/accept',
  'engagements/engagements',
  'engagements/engagements/detail',
  'engagements/engagements/steps',
  'engagements/engagements/deadline',
  'engagements/members/authorize',
  'engagements/members/revoke',
  'engagements/members',
  'engagements/docs',
  'engagements/docs/folder',
  'engagements/docs/create',
  'engagements/docs/version',
  'engagements/docs/versions',
  'engagements/docs/move',
  'engagements/docs/preview-token',
  'engagements/docs/preview-page',
  'engagements/docs/watermark-pdf',
  'engagements/docs/reveal-trace',
  'engagements/seb/config',
  'engagements/seb/handoff',
  'engagements/seb/handoff/consume',
  'engagements/vault/policy',
  'engagements/vault/policy/consent',
  'engagements/vault/sessions',
  'engagements/vault/sessions/start',
  'engagements/vault/sessions/heartbeat',
  'engagements/vault/sessions/revoke',
  'engagements/vault/assets',
  'engagements/vault/assets/upload',
  'engagements/vault/assets/preview',
  'engagements/vault/nsfw-incidents',
  'engagements/vault/nsfw-incidents/decide',
  'engagements/vault/board',
  'engagements/vault/board/nodes',
  'engagements/vault/board/nodes/delete',
  'engagements/vault/board/edges',
  'engagements/vault/workflow/templates',
  'engagements/vault/workflow',
  'engagements/vault/workflow/init',
  'engagements/vault/workflow/step',
  'engagements/vault/search',
  'engagements/vault/analytics',
  'engagements/vault/hiring-advisory',
  'engagements/vault/daily-digest',
  'engagements/tasks',
  'engagements/tasks/list',
  'engagements/tasks/status',
  'engagements/tasks/dependency',
  'engagements/roster',
  'engagements/dashboard',
  'engagements/audit',
  'engagements/openapi.json',
  'governance/transparency',
  'governance/rate-limit/check',
  'governance/privacy/requests',
  'governance/privacy/export/complete',
  'governance/privacy/retention',
  'governance/whistleblower/report',
  'governance/whistleblower/lookup',
  'governance/whistleblower/queue',
  'governance/moderation/hide',
  'governance/moderation/appeal',
  'governance/moderation/appeal/decide',
  'governance/moderation/cases',
  'governance/incidents',
  'governance/incidents/leak',
  'governance/incidents/resolve',
  'governance/capabilities',
  'governance/budget',
  'governance/release/check',
  'governance/release/gate',
  'governance/release/approve',
  'governance/release/revoke',
  'governance/openapi.json',
  'pilot/kill-switch',
  'pilot/overview',
  'pilot/cohorts',
  'pilot/cohorts/enroll',
  'pilot/cohorts/freeze',
  'pilot/cohorts/reversal',
  'pilot/cohorts/score',
  'pilot/recovery-checks',
  'pilot/costs',
  'pilot/openapi.json',
  'credits/public',
  'credits/orgs',
  'credits/fan-profile',
  'credits/orgs/role-group',
  'credits/orgs/members/invite',
  'credits/orgs/members/respond',
  'credits/credits',
  'credits/credits/corroborate',
  'credits/credits/dispute',
  'credits/transfers',
  'credits/transfers/accept',
  'credits/transfers/finalize',
  'credits/passkeys',
  'credits/orgs/showcases',
  'credits/orgs/showcases/detail',
  'credits/orgs/showcases/upsert',
  'credits/orgs/showcases/delete',
  'credits/orgs/leads/submit',
  'credits/orgs/leads/inbox',
  'credits/orgs/leads/status',
  'credits/openapi.json',
  'marketplace/search',
  'marketplace/listings',
  'marketplace/listings/transition',
  'marketplace/holds',
  'marketplace/enquiries',
  'marketplace/enquiries/respond',
  'marketplace/disputes',
  'marketplace/openapi.json',
  'prodops/baseline',
  'prodops/autosave',
  'prodops/budgets',
  'prodops/expenses',
  'prodops/expenses/approve',
  'prodops/expenses/receipt',
  'prodops/expenses/receipt/view',
  'prodops/attendance',
  'prodops/lookbook',
  'prodops/doc-approvals',
  'prodops/doc-approvals/decide',
  'prodops/epk',
  'prodops/graph',
  'prodops/openapi.json',
  'community/feed',
  'community/posts',
  'community/follow',
  'community/comments',
  'community/comments/accept',
  'community/dm/request',
  'community/dm/respond',
  'community/dm/send',
  'community/polls',
  'community/polls/vote',
  'community/newsletter',
  'community/channels',
  'community/channels/create',
  'community/channels/update',
  'community/channels/dm',
  'community/channels/members',
  'community/channels/members/invite',
  'community/channels/members/kick',
  'community/channels/members/role',
  'community/channels/read',
  'community/channels/typing',
  'community/categories',
  'community/categories/upsert',
  'community/categories/order',
  'community/categories/delete',
  'community/join-requests',
  'community/join-requests/create',
  'community/join-requests/decide',
  'community/join-requests/withdraw',
  'community/bookmarks',
  'community/bookmarks/upsert',
  'community/bookmarks/reorder',
  'community/bookmarks/delete',
  'community/channels/posts',
  'community/channels/posts/create',
  'community/channels/posts/edit',
  'community/channels/posts/revisions',
  'community/channels/posts/restore',
  'community/channels/posts/pin',
  'community/channels/posts/priority',
  'community/channels/posts/acknowledge',
  'community/channels/posts/reveal',
  'community/channels/posts/burn',
  'community/channels/posts/burn-audit',
  'community/emojis',
  'community/emojis/create',
  'community/emojis/delete',
  'community/reactions/toggle',
  'community/drafts',
  'community/drafts/upsert',
  'community/drafts/delete',
  'community/scheduled-posts',
  'community/scheduled-posts/create',
  'community/scheduled-posts/cancel',
  'community/reminders',
  'community/reminders/create',
  'community/reminders/complete',
  'community/feed/timeline',
  'community/feed/post',
  'community/feed/posts/create',
  'community/feed/posts/edit',
  'community/feed/posts/revisions',
  'community/feed/posts/delete',
  'community/feed/threadgate',
  'community/feed/quotes',
  'community/feed/quotes/detach',
  'community/feed/quotes/approve',
  'community/feed/likes/toggle',
  'community/feed/reposts/toggle',
  'community/feed/bookmarks',
  'community/feed/bookmarks/toggle',
  'community/feed/polls',
  'community/feed/polls/create',
  'community/feed/polls/vote',
  'community/feed/polls/skip',
  'community/feed/surveys',
  'community/feed/surveys/create',
  'community/feed/surveys/respond',
  'community/spaces',
  'community/spaces/detail',
  'community/spaces/upsert',
  'community/spaces/join',
  'community/spaces/leave',
  'community/spaces/members/manage',
  'community/bots',
  'community/bots/create',
  'community/bots/toggle',
  'community/bots/rotate-token',
  'community/bots/post',
  'community/commands',
  'community/commands/upsert',
  'community/commands/delete',
  'community/commands/execute',
  'community/oauth/apps',
  'community/oauth/apps/upsert',
  'community/oauth/consent/info',
  'community/oauth/authorize',
  'community/oauth/token',
  'community/oauth/userinfo',
  'community/oauth/revoke',
  'community/openapi.json',
  'articles/openapi.json',
  'articles/list',
  'articles/detail',
  'articles/create',
  'articles/update',
  'articles/delete',
  'articles/preview',
  'articles/series',
  'articles/series/upsert',
  'articles/coauthors/invite',
  'articles/coauthors/respond',
  'articles/coauthors/remove',
  'articles/context-notes',
  'articles/context-notes/create',
  'articles/context-notes/moderate',
  'articles/orgs',
  'articles/feed.rss',
  'articles/feed.atom',
  'events/list',
  'events/detail',
  'events/catalog-gates',
  'events/catalog-ingest-runs',
  'events/ics',
  'events/create',
  'events/rsvp',
  'events/alerts',
  'events/takedown',
  'events/sessions/upsert',
  'events/sessions/delete',
  'events/podcasts',
  'events/podcasts/detail',
  'events/podcasts/upsert',
  'events/podcasts/ingest',
  'events/openapi.json',
  'superset/passkeys',
  'superset/passkeys/challenge',
  'superset/passkeys/register',
  'superset/passkeys/assert',
  'superset/passkeys/revoke',
  'superset/passkeys/login/challenge',
  'superset/passkeys/login/verify',
  'superset/sessions/accounts',
  'superset/sessions/link',
  'superset/sessions/switch',
  'superset/sessions/unlink',
  'superset/oauth/pkce/clients',
  'superset/oauth/pkce/authorize',
  'superset/oauth/pkce/token',
  'superset/rbac/schemes',
  'superset/rbac/assign',
  'superset/groups',
  'superset/groups/members',
  'superset/groups/delete',
  'superset/abac/evaluate',
  'superset/abac/policies',
  'superset/abac/policies/delete',
  'superset/abac/policies/assign',
  'superset/abac/policies/unassign',
  'superset/abac/policies/simulate',
  'superset/decisions/actions/search',
  'superset/cidr/rules',
  'superset/cidr/rules/delete',
  'superset/guests',
  'superset/guests/grant',
  'superset/guests/revoke',
  'superset/guests/verify-access',
  'superset/age-assurance',
  'superset/age-assurance/regions',
  'superset/age-assurance/override',
  'superset/properties',
  'superset/properties/groups',
  'superset/properties/fields',
  'superset/properties/values',
  'superset/links',
  'superset/links/verify',
  'superset/links/revoke',
  'superset/pins',
  'superset/pins/delete',
  'superset/accounts/lookup',
  'superset/resources/lookup',
  'superset/channels',
  'superset/channels/posts',
  'superset/channels/burn',
  'superset/articles',
  'superset/safelink/inspect',
  'superset/filters',
  'superset/federation/gates',
  'superset/metrics',
  'superset/podcasts',
  'superset/future-ports/probe',
  'superset/realtime/ticket',
  'superset/presence',
  'superset/openapi.json',
  'sandbox/overview',
  'sandbox/openapi.json',
  'sandbox/adr012/escrow/hold',
  'sandbox/adr012/escrow/transition',
  'sandbox/adr012/tickets/purchase',
  'sandbox/adr012/tickets/refund',
  'sandbox/adr012/invoices/create',
  'sandbox/adr012/invoices/pay',
  'sandbox/adr012/sponsors/create',
  'sandbox/adr012/investments/create',
  'sandbox/adr019/attendance/issue',
  'sandbox/adr019/attendance/checkin',
  'sandbox/adr020/videos/create',
  'sandbox/adr020/videos/transcode',
  'sandbox/federation/activity/publish',
  'sandbox/federation/activity/withdraw',
  'sandbox/federation/fasp/register',
  'sandbox/catalog/ingest',
  'sandbox/catalog/takedown',
  'sandbox/pilot/config',
  'sandbox/pilot/requests/create',
  'sandbox/pilot/requests/decide',
  'discovery/openapi.json',
  'discovery/starter-packs',
  'discovery/starter-packs/detail',
  'discovery/starter-packs/qr',
  'discovery/starter-packs/upsert',
  'discovery/starter-packs/delete',
  'discovery/starter-packs/bulk-follow',
  'discovery/collections',
  'discovery/collections/detail',
  'discovery/collections/upsert',
  'discovery/collections/items',
  'discovery/collections/delete',
  'discovery/feeds/configs',
  'discovery/feeds/configs/upsert',
  'discovery/feeds/configs/delete',
  'discovery/feeds/run',
  'discovery/search',
  'discovery/trends',
  'discovery/safelink/check',
  'discovery/safelink/rules',
  'discovery/links/create',
  'discovery/links/resolve',
  'discovery/og-card',
  'discovery/og-card/self-sensitivity',
  'discovery/og-card/labels',
  'discovery/oembed',
  'discovery/.well-known/apple-app-site-association',
  'discovery/.well-known/assetlinks.json',
  'discovery/.well-known/atproto-did',
  'media/openapi.json',
  'media/list',
  'media/detail',
  'media/preview',
  'media/uploads/status',
  'media/uploads/init',
  'media/uploads/chunk',
  'media/uploads/assemble',
  'media/uploads/abort',
  'media/metadata/update',
  'media/delete',
  'moderation/openapi.json',
  'moderation/metrics',
  'moderation/filters',
  'moderation/filters/upsert',
  'moderation/filters/delete',
  'moderation/labelers',
  'moderation/labelers/subscribe',
  'moderation/labelers/unsubscribe',
  'moderation/mod-lists',
  'moderation/mod-lists/upsert',
  'moderation/mod-lists/delete',
  'moderation/thread-mutes',
  'moderation/thread-mutes/toggle',
  'moderation/notifications/policy',
  'moderation/notifications/requests',
  'moderation/notifications/requests/accept',
  'moderation/notifications/requests/dismiss',
  'moderation/notifications/inbox',
  'moderation/notifications/deliver',
  'moderation/notifications/read',
  'moderation/push/subscriptions',
  'moderation/push/subscribe',
  'moderation/push/unsubscribe',
  'moderation/push/test',
  'moderation/email/unsubscribe',
  'moderation/classify',
  'moderation/flags',
  'moderation/flags/create',
  'moderation/flags/decide',
  'moderation/warnings',
  'moderation/warnings/issue',
  'moderation/warnings/appeal',
  'moderation/warnings/appeal/decide',
  'moderation/domain-blocks',
  'moderation/domain-blocks/upsert',
  'moderation/domain-blocks/delete',
  'moderation/domain-blocks/export.csv',
  'moderation/domain-blocks/import.csv',
  'moderation/retention',
  'moderation/retention/upsert',
  'moderation/compliance/jobs',
  'moderation/compliance/jobs/create',
  'moderation/compliance/jobs/download',
  'moderation/webhooks',
  'moderation/webhooks/upsert',
  'moderation/webhooks/delete',
  'moderation/webhooks/test',
  'moderation/worker/health',
  'moderation/worker/dlq',
  'moderation/worker/dlq/replay',
  'moderation/worker/dlq/discard',
]);

// OpenAPI paths intentionally served directly (health, docs, realtime gateway, internal cases/claim) rather than via /api/proxy/*
const NON_PROXY_OPENAPI_PATHS = new Set([
  'auth/cases/claim',
  'docs',
  'health/live',
  'health/ready',
  'realtime/health',
  'realtime/stream',
  'realtime/ticket',
  'realtime/ws',
]);

function isSameOriginPost(req: NextRequest): boolean {
  const secFetchSite = req.headers.get('sec-fetch-site');
  if (secFetchSite && secFetchSite !== 'same-origin' && secFetchSite !== 'none') {
    return false;
  }
  const origin = req.headers.get('origin');
  const host = req.headers.get('host');
  // Never let x-mf-csrf bypass a mismatched Origin header (DEF-006).
  if (origin) {
    if (!host) return false;
    try {
      return new URL(origin).host === host;
    } catch {
      return false;
    }
  }
  return req.headers.get('x-mf-csrf') === '1';
}

function cookieOptions(req: NextRequest, maxAge: number) {
  const isHttps = isTrustedHttpsRequest(req, { nextUrlProtocol: req.nextUrl.protocol });
  return {
    httpOnly: true,
    sameSite: 'lax' as const,
    secure: isHttps,
    path: '/',
    maxAge,
  };
}

async function forward(req: NextRequest, context: { params: Promise<{ path: string[] }> }) {
  const { path } = await context.params;
  const rel = (path || []).join('/');
  if (!ALLOWED_PATHS.has(rel) || (rel.startsWith('sandbox/') && !isSandboxEnabled(process.env))) {
    return NextResponse.json(
      NON_PROXY_OPENAPI_PATHS.has(rel)
        ? { error: 'ROUTE_NOT_ALLOWED', directOnly: true }
        : { error: 'ROUTE_NOT_ALLOWED' },
      { status: 404 },
    );
  }
  let targetBaseUrl: string;
  try {
    targetBaseUrl = resolveServiceUrl('api', { path: `/api/v1/${rel}` });
  } catch {
    return NextResponse.json({ error: 'INVALID_API_PORT' }, { status: 500 });
  }

  const explicitAuth = req.headers.get('authorization');
  const explicitBotToken = rel === 'community/bots/post' ? req.headers.get('x-bot-token')?.trim() || null : null;
  const isNonSessionAuthRoute =
    rel === 'community/bots/post' ||
    rel === 'community/oauth/userinfo' ||
    rel === 'community/oauth/token';
  const cookieToken = req.cookies.get(SESSION_COOKIE)?.value;
  const deviceGroupCookie = req.cookies.get(DEVICE_GROUP_COOKIE)?.value;
  const isPost = req.method === 'POST';
  const ct = req.headers.get('content-type');
  const isOctetStream = isPost && Boolean(ct?.toLowerCase().startsWith('application/octet-stream'));
  let rawBodyText: string | undefined;
  let rawBodyBytes: Uint8Array<ArrayBuffer> | undefined;
  if (isPost) {
    const maxBodyBytes = resolveProxyMaxBodyBytes(rel, ct);
    const bounded = await readBoundedProxyBody(req, maxBodyBytes, isOctetStream ? 'bytes' : 'text');
    if (!bounded.ok) {
      return NextResponse.json(
        { error: bounded.error },
        {
          status: 413,
          headers: {
            'cache-control': 'no-store',
            'x-content-type-options': 'nosniff',
          },
        },
      );
    }
    if (isOctetStream) {
      rawBodyBytes = new Uint8Array(bounded.body as Uint8Array);
    } else {
      rawBodyText = bounded.body as string;
    }
  }

  let isRfc8058TokenPost = false;
  if (isPost && (rel === 'moderation/email/unsubscribe' || rel === 'moderation/push/unsubscribe')) {
    const queryToken = req.nextUrl.searchParams.get('token');
    const ctLower = String(ct || '').toLowerCase();
    if (typeof queryToken === 'string' && queryToken.trim().length > 0) {
      isRfc8058TokenPost = true;
    } else if (ctLower.includes('application/x-www-form-urlencoded') && rawBodyText) {
      const formParams = new URLSearchParams(rawBodyText);
      const formToken = formParams.get('token');
      if (typeof formToken === 'string' && formToken.trim().length > 0) {
        isRfc8058TokenPost = true;
      }
    } else if (ctLower.includes('application/json') && rawBodyText) {
      try {
        const parsedBody = JSON.parse(rawBodyText) as { token?: unknown };
        if (typeof parsedBody?.token === 'string' && parsedBody.token.trim().length > 0) {
          isRfc8058TokenPost = true;
        }
      } catch {
        // Let upstream reject malformed JSON
      }
    }
  }

  // Enforce same-origin CSRF check on cookie-authenticated mutations and unauthenticated passkey login verify
  // RFC 8058 one-click unsubscribe POSTs carry a signed/opaque token and are intentionally cross-origin capable.
  if (
    isPost &&
    !isRfc8058TokenPost &&
    ((!explicitAuth && !explicitBotToken && !isNonSessionAuthRoute && cookieToken) || rel === 'superset/passkeys/login/verify') &&
    !isSameOriginPost(req)
  ) {
    return NextResponse.json({ error: 'CSRF_DENIED' }, { status: 403 });
  }

  const releaseMode = isReleaseServiceMode();
  let publicOrigin = '';
  let publicOriginInvalid = false;
  try {
    publicOrigin = resolvePublicRealtimeOrigin({ env: process.env }) || '';
  } catch {
    publicOrigin = '';
    publicOriginInvalid = true;
  }
  const rtPortRaw = process.env.REALTIME_PORT?.trim() || '';
  const rtPort = rtPortRaw ? Number(rtPortRaw) : NaN;
  const hasPort = !releaseMode && Number.isInteger(rtPort) && rtPort >= 1 && rtPort <= 65535;

  if (rel === 'superset/realtime/ticket' && !publicOrigin && !hasPort) {
    if (!explicitAuth && !cookieToken) {
      return NextResponse.json(
        { error: 'AUTH_REQUIRED' },
        { status: 401, headers: { 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' } },
      );
    }
    if (releaseMode || publicOriginInvalid) {
      return NextResponse.json(
        { status: 503, code: 'REALTIME_MISCONFIGURED', error: 'REALTIME_MISCONFIGURED' },
        { status: 503, headers: { 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' } },
      );
    }
    return NextResponse.json(
      { enabled: false, wsUrl: null, sseUrl: null },
      { status: 200, headers: { 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' } },
    );
  }

  const target = new URL(targetBaseUrl);
  req.nextUrl.searchParams.forEach((value, key) => target.searchParams.set(key, value));

  const isPublicXmlFeed =
    !isPost &&
    (rel === 'articles/feed.rss' ||
      rel === 'articles/feed.atom' ||
      rel === 'discovery/oembed' ||
      rel.startsWith('discovery/.well-known/'));
  const isUnauthenticatedPublicGet =
    !isPost &&
    !explicitAuth &&
    !explicitBotToken &&
    !cookieToken &&
    isPublicCacheableProxyPath(rel);
  const headers: Record<string, string> = {};
  if (!isPublicXmlFeed) {
    if (explicitAuth) {
      headers.authorization = explicitAuth;
    } else if (!isNonSessionAuthRoute && cookieToken && /^[A-Za-z0-9_-]{16,128}$/.test(cookieToken)) {
      headers.authorization = `Bearer ${cookieToken}`;
    }
    if (explicitBotToken) {
      headers['x-bot-token'] = explicitBotToken;
    }
  }
  if (isUnauthenticatedPublicGet) {
    const ifNoneMatch = req.headers.get('if-none-match');
    if (ifNoneMatch) headers['if-none-match'] = ifNoneMatch;
  }
  // Strip client-supplied x-mf-device-group; forward only validated HttpOnly cookie UUID
  if (deviceGroupCookie && UUID_RE.test(deviceGroupCookie)) {
    headers['x-mf-device-group'] = deviceGroupCookie;
  }
  if (ct) headers['content-type'] = ct;
  // Never forward spoofable client privilege headers (x-mf-privileged-session, x-client, x-mf-device-group) — MF-123!
  for (const fwd of ['if-match', 'idempotency-key', 'x-mf-connection-id', 'x-safeexambrowser-configkeyhash', 'x-safeexambrowser-browserexamkey', 'x-safeexambrowser-requesthash', 'x-mf-lockdown-hash', 'range']) {
    const val = req.headers.get(fwd);
    if (val) headers[fwd] = val;
  }
  if (rel.startsWith('engagements/')) {
    const trustedOrigin = resolveTrustedRequestOrigin(req, { nextUrlProtocol: req.nextUrl.protocol });
    const proxyOrigin = req.headers.get('host') ? trustedOrigin.origin : req.nextUrl.origin;
    headers['x-mf-proxy-request-url'] = `${proxyOrigin}${req.nextUrl.pathname}${req.nextUrl.search}`;
  }
  if (rel === 'superset/realtime/ticket') {
    const trustedOrigin = resolveTrustedRequestOrigin(req, { nextUrlProtocol: req.nextUrl.protocol });
    const fallbackOrigin = req.headers.get('host') ? trustedOrigin.origin : req.nextUrl.origin;
    headers['x-mf-realtime-origin'] = req.headers.get('origin') || fallbackOrigin;
  }

  // Propagate W3C trace context across proxy -> API with redacted span attributes (J27)
  const traceCtx = createTraceContext(req.headers);
  headers.traceparent = traceCtx.traceparent;
  const proxySpan = sharedTracer.startSpan('proxy.forward', {
    traceContext: traceCtx,
    kind: 3,
    attributes: {
      'http.method': req.method,
      'http.route': normalizeMetricRoute(`/api/v1/${rel}`),
      'service.name': 'manfund-web-proxy',
      authorization: headers.authorization ? '[present]' : '[absent]',
    },
  });

  try {
    const payload: BodyInit | undefined = isPost
      ? isOctetStream
        ? rawBodyBytes
        : rawBodyText
      : undefined;
    const upstream = await fetch(target.href, {
      redirect: 'error',
      method: req.method,
      headers,
      body: payload,
      cache: 'no-store',
      signal: AbortSignal.timeout(rel.startsWith('media/uploads/') ? 15000 : 5000),
    });
    proxySpan.end({ code: upstream.status >= 500 ? 2 : 1, message: upstream.status >= 500 ? `HTTP_${upstream.status}` : '' });

    const allowPublicCacheHeaders =
      isUnauthenticatedPublicGet &&
      !upstream.headers.has('set-cookie');
    const upstreamCacheControl = upstream.headers.get('cache-control');
    const safeCacheControl =
      allowPublicCacheHeaders &&
      upstreamCacheControl &&
      !/no-store|private/i.test(upstreamCacheControl)
        ? upstreamCacheControl
        : 'no-store';

    const responseHeaders: Record<string, string> = {
      'cache-control': safeCacheControl,
      'x-content-type-options': 'nosniff',
      traceparent: upstream.headers.get('traceparent') || traceCtx.traceparent,
    };
    if (allowPublicCacheHeaders) {
      const etag = upstream.headers.get('etag');
      if (etag) responseHeaders.etag = etag;
      const vary = upstream.headers.get('vary');
      if (vary) responseHeaders.vary = vary;
    }

    if (upstream.status === 204 || upstream.status === 205 || upstream.status === 304) {
      const res = new NextResponse(null, {
        status: upstream.status,
        headers: responseHeaders,
      });
      if (upstream.ok && rel === 'auth/session/revoke' && req.headers.get('x-mf-current-device') !== '0') {
        res.cookies.set(SESSION_COOKIE, '', cookieOptions(req, 0));
      }
      if (upstream.ok && rel === 'auth/session/revoke-all') {
        res.cookies.set(SESSION_COOKIE, '', cookieOptions(req, 0));
        res.cookies.set(DEVICE_GROUP_COOKIE, '', cookieOptions(req, 0));
      }
      return res;
    }

    const upstreamCt = upstream.headers.get('content-type') || 'application/json; charset=utf-8';
    const upstreamCtLower = upstreamCt.toLowerCase();
    const isBinary =
      upstreamCtLower.startsWith('image/') ||
      upstreamCtLower.startsWith('video/') ||
      upstreamCtLower.startsWith('application/pdf') ||
      upstreamCtLower.startsWith('application/xml') ||
      upstreamCtLower.startsWith('application/octet-stream');

    responseHeaders['content-type'] = upstreamCt;
    for (const passHdr of ['retry-after', 'x-mf-hidden-avatars', 'content-range', 'accept-ranges', 'x-mf-watermark-alias', 'x-mf-derivative-sha256', 'x-mf-seb-config-key']) {
      const val = upstream.headers.get(passHdr);
      if (val !== null) {
        responseHeaders[passHdr] = val;
      }
    }
    const contentDisposition = upstream.headers.get('content-disposition');
    if (
      contentDisposition &&
      (rel === 'moderation/compliance/jobs/download' || rel === 'moderation/domain-blocks/export.csv' || rel === 'events/ics' || rel === 'engagements/seb/config')
    ) {
      const safeDisposition = contentDisposition.replace(/[\r\n\0]/g, '').trim();
      if (safeDisposition) {
        responseHeaders['content-disposition'] = safeDisposition;
      }
    }

    if (isBinary) {
      const buf = Buffer.from(await upstream.arrayBuffer());
      const res = new NextResponse(buf, {
        status: upstream.status,
        headers: responseHeaders,
      });
      if (upstream.status === 401 && !explicitAuth && !isNonSessionAuthRoute && cookieToken) {
        res.cookies.set(SESSION_COOKIE, '', cookieOptions(req, 0));
      }
      return res;
    }

    const text = await upstream.text();
    let responseBody = text;
    if (upstream.ok && rel === 'superset/realtime/ticket') {
      try {
        const parsed = JSON.parse(text) as Record<string, unknown> & { wsPath?: string; ssePath?: string };
        let wsBase = '';
        let sseBase = '';
        if (publicOrigin) {
          const parsedPublic = new URL(publicOrigin);
          sseBase = parsedPublic.origin;
          wsBase = `${parsedPublic.protocol === 'https:' ? 'wss:' : 'ws:'}//${parsedPublic.host}`;
        } else if (hasPort) {
          const hostHeader = req.headers.get('host') || '';
          const hostOnly = hostHeader.split(':')[0];
          const hostName = hostOnly === 'localhost' || req.nextUrl.hostname === 'localhost' ? 'localhost' : '127.0.0.1';
          const isHttps = isTrustedHttpsRequest(req, { nextUrlProtocol: req.nextUrl.protocol });
          sseBase = `${isHttps ? 'https' : 'http'}://${hostName}:${rtPort}`;
          wsBase = `${isHttps ? 'wss' : 'ws'}://${hostName}:${rtPort}`;
        }
        const wsPath = typeof parsed.wsPath === 'string' && parsed.wsPath ? parsed.wsPath : '/api/v1/realtime/ws';
        const ssePath = typeof parsed.ssePath === 'string' && parsed.ssePath ? parsed.ssePath : '/api/v1/realtime/stream';
        if (!wsBase || !sseBase) {
          if (releaseMode) {
            return NextResponse.json(
              { status: 503, code: 'REALTIME_MISCONFIGURED', error: 'REALTIME_MISCONFIGURED' },
              { status: 503, headers: { 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' } },
            );
          }
          responseBody = JSON.stringify({ ...parsed, enabled: false, wsUrl: null, sseUrl: null });
        } else {
          responseBody = JSON.stringify({ ...parsed, enabled: true, wsUrl: `${wsBase}${wsPath}`, sseUrl: `${sseBase}${ssePath}` });
        }
      } catch {
        // Leave upstream JSON intact if unexpected
      }
    }
    const res = new NextResponse(responseBody, {
      status: upstream.status,
      headers: responseHeaders,
    });

    if (upstream.status === 401 && !explicitAuth && !isNonSessionAuthRoute && cookieToken) {
      res.cookies.set(SESSION_COOKIE, '', cookieOptions(req, 0));
    }

    if (
      upstream.ok &&
      (rel === 'auth/register' ||
        rel === 'auth/session/signin' ||
        rel === 'superset/passkeys/login/verify' ||
        rel === 'superset/sessions/switch')
    ) {
      try {
        const parsed = JSON.parse(text) as { session?: { token?: string; expiresAt?: number }; token?: string; expiresAt?: number };
        const issued =
          rel === 'auth/session/signin' ? parsed.token : (parsed.session?.token ?? parsed.token);
        if (issued && /^[A-Za-z0-9_-]{16,128}$/.test(issued)) {
          const rawExp = rel === 'auth/session/signin' ? parsed.expiresAt : (parsed.session?.expiresAt ?? parsed.expiresAt);
          const cookieMaxAge = typeof rawExp === 'number' && Number.isFinite(rawExp) && rawExp > Date.now()
            ? Math.max(60, Math.min(86400, Math.floor((rawExp - Date.now()) / 1000)))
            : 3600;
          res.cookies.set(SESSION_COOKIE, issued, cookieOptions(req, cookieMaxAge));
        }
      } catch {
        // Leave cookie unchanged if upstream JSON is unexpected
      }
    }

    if (upstream.ok && rel === 'superset/sessions/link') {
      try {
        const parsed = JSON.parse(text) as { deviceGroupId?: string };
        if (parsed.deviceGroupId && UUID_RE.test(parsed.deviceGroupId)) {
          res.cookies.set(DEVICE_GROUP_COOKIE, parsed.deviceGroupId, cookieOptions(req, 30 * 24 * 3600));
        }
      } catch {
        // Leave cookie unchanged if upstream JSON is unexpected
      }
    }

    if (upstream.ok && rel === 'auth/session/revoke' && req.headers.get('x-mf-current-device') !== '0') {
      res.cookies.set(SESSION_COOKIE, '', cookieOptions(req, 0));
    }

    if (upstream.ok && rel === 'auth/session/revoke-all') {
      res.cookies.set(SESSION_COOKIE, '', cookieOptions(req, 0));
      res.cookies.set(DEVICE_GROUP_COOKIE, '', cookieOptions(req, 0));
    }

    if (upstream.ok && rel === 'superset/sessions/unlink') {
      try {
        const parsed = JSON.parse(text) as { remainingCount?: number };
        if (parsed.remainingCount === 0) {
          res.cookies.set(DEVICE_GROUP_COOKIE, '', cookieOptions(req, 0));
        }
      } catch {
        // Leave cookie unchanged if upstream JSON is unexpected
      }
    }

    return res;
  } catch (error) {
    proxySpan.end({ code: 2, message: error instanceof Error ? error.name : 'API_UNAVAILABLE' });
    console.error('Local API proxy failure', error instanceof Error ? error.name : 'unknown');
    return NextResponse.json(
      { error: 'API_UNAVAILABLE' },
      { status: 503, headers: { traceparent: traceCtx.traceparent } },
    );
  }
}

export const GET = forward;
export const POST = forward;
