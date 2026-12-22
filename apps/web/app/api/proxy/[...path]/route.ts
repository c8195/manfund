import { NextRequest, NextResponse } from 'next/server';

const SESSION_COOKIE = 'mf_session';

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
  'prodops/attendance',
  'prodops/lookbook',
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
  'community/openapi.json',
  'events/list',
  'events/catalog-gates',
  'events/ics',
  'events/create',
  'events/rsvp',
  'events/alerts',
  'events/takedown',
  'events/openapi.json',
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
  const isHttps = req.nextUrl.protocol === 'https:' || req.headers.get('x-forwarded-proto') === 'https';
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
  if (!ALLOWED_PATHS.has(rel)) {
    return NextResponse.json({ error: 'ROUTE_NOT_ALLOWED' }, { status: 404 });
  }
  const rawPort = Number(process.env.API_PORT ?? '3001');
  if (!Number.isInteger(rawPort) || rawPort < 1 || rawPort > 65535) {
    return NextResponse.json({ error: 'INVALID_API_PORT' }, { status: 500 });
  }

  const explicitAuth = req.headers.get('authorization');
  const cookieToken = req.cookies.get(SESSION_COOKIE)?.value;
  const isPost = req.method === 'POST';

  // Enforce same-origin CSRF check on cookie-authenticated state mutations
  if (isPost && !explicitAuth && cookieToken && !isSameOriginPost(req)) {
    return NextResponse.json({ error: 'CSRF_DENIED' }, { status: 403 });
  }

  const target = new URL(`http://127.0.0.1:${rawPort}/api/v1/${rel}`);
  req.nextUrl.searchParams.forEach((value, key) => target.searchParams.set(key, value));

  const headers: Record<string, string> = {};
  if (explicitAuth) {
    headers.authorization = explicitAuth;
  } else if (cookieToken && /^[A-Za-z0-9_-]{16,128}$/.test(cookieToken)) {
    headers.authorization = `Bearer ${cookieToken}`;
  }
  const ct = req.headers.get('content-type');
  if (ct) headers['content-type'] = ct;
  // Never forward spoofable client privilege headers (x-mf-privileged-session, x-client) — MF-123!
  for (const fwd of ['if-match', 'idempotency-key', 'x-safeexambrowser-requesthash', 'x-mf-lockdown-hash']) {
    const val = req.headers.get(fwd);
    if (val) headers[fwd] = val;
  }

  try {
    const payload = isPost ? await req.text() : undefined;
    const upstream = await fetch(target.href, {
      redirect: 'error',
      method: req.method,
      headers,
      body: payload,
      cache: 'no-store',
      signal: AbortSignal.timeout(5000),
    });
    const text = await upstream.text();
    const res = new NextResponse(text, {
      status: upstream.status,
      headers: {
        'content-type': upstream.headers.get('content-type') || 'application/json; charset=utf-8',
        'cache-control': 'no-store',
        'x-content-type-options': 'nosniff',
      },
    });

    if (upstream.status === 401 && !explicitAuth && cookieToken) {
      res.cookies.set(SESSION_COOKIE, '', cookieOptions(req, 0));
    }

    if (upstream.ok && (rel === 'auth/register' || rel === 'auth/session/signin')) {
      try {
        const parsed = JSON.parse(text) as { session?: { token?: string }; token?: string };
        const issued = rel === 'auth/register' ? parsed.session?.token : parsed.token;
        if (issued && /^[A-Za-z0-9_-]{16,128}$/.test(issued)) {
          res.cookies.set(SESSION_COOKIE, issued, cookieOptions(req, 3600));
        }
      } catch {
        // Leave cookie unchanged if upstream JSON is unexpected
      }
    }

    if (upstream.ok && rel === 'auth/session/revoke' && req.headers.get('x-mf-current-device') !== '0') {
      res.cookies.set(SESSION_COOKIE, '', cookieOptions(req, 0));
    }

    return res;
  } catch (error) {
    console.error('Local API proxy failure', error instanceof Error ? error.name : 'unknown');
    return NextResponse.json({ error: 'API_UNAVAILABLE' }, { status: 503 });
  }
}

export const GET = forward;
export const POST = forward;
