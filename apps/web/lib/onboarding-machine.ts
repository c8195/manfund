import { assign, setup } from 'xstate';

export type AccountStage =
  | 'CHECKING'
  | 'UNAUTHENTICATED'
  | 'NEEDS_EMAIL_VERIFY'
  | 'NEEDS_PHONE_OTP'
  | 'NEEDS_CONSENT'
  | 'NEEDS_ONBOARDING'
  | 'NEEDS_PROFILE'
  | 'READY';

export interface ServerAccountSnapshot {
  accountId: string;
  status: 'INCOMPLETE_EMAIL_REQUIRED' | 'INCOMPLETE_PHONE_REQUIRED' | 'CONTACTS_VERIFIED';
  ageEligible: boolean;
  hasHandle?: boolean;
  handle?: string | null;
  hasProfile?: boolean;
  stage?: Exclude<AccountStage, 'CHECKING' | 'UNAUTHENTICATED'>;
}

export interface OnboardingMachineContext {
  accountId: string | null;
  handle: string | null;
  hasHandle: boolean;
  hasProfile: boolean;
  nextPath: string | null;
}

export type OnboardingMachineEvent =
  | { type: 'SYNC_ACCOUNT'; account: ServerAccountSnapshot | null }
  | { type: 'SIGN_OUT' }
  | { type: 'SET_NEXT'; nextPath: string | null };

/**
 * Pure stage resolver from server-authoritative PostgreSQL auth/me state.
 * Never trusts client-only flags; always falls back conservatively to the earliest incomplete gate.
 */
export function resolveAccountStage(account: ServerAccountSnapshot | null): Exclude<AccountStage, 'CHECKING'> {
  if (!account) return 'UNAUTHENTICATED';
  if (account.status === 'INCOMPLETE_EMAIL_REQUIRED') return 'NEEDS_EMAIL_VERIFY';
  if (account.status === 'INCOMPLETE_PHONE_REQUIRED') return 'NEEDS_PHONE_OTP';
  if (!account.ageEligible) return 'NEEDS_CONSENT';
  if (account.stage === 'READY' || (account.hasHandle && account.hasProfile)) return 'READY';
  if (account.stage === 'NEEDS_PROFILE' || account.hasHandle || Boolean(account.handle)) return 'NEEDS_PROFILE';
  return 'NEEDS_ONBOARDING';
}

/**
 * XState v5 state machine (R40, MIT) modeling progressive authentication and onboarding gates.
 * PostgreSQL RLS and server-side API guards remain the authoritative enforcement boundary.
 */
export const onboardingMachine = setup({
  types: {
    context: {} as OnboardingMachineContext,
    events: {} as OnboardingMachineEvent,
  },
  guards: {
    isUnauthenticated: ({ event }) => event.type === 'SYNC_ACCOUNT' && resolveAccountStage(event.account) === 'UNAUTHENTICATED',
    needsEmailVerify: ({ event }) => event.type === 'SYNC_ACCOUNT' && resolveAccountStage(event.account) === 'NEEDS_EMAIL_VERIFY',
    needsPhoneOtp: ({ event }) => event.type === 'SYNC_ACCOUNT' && resolveAccountStage(event.account) === 'NEEDS_PHONE_OTP',
    needsConsent: ({ event }) => event.type === 'SYNC_ACCOUNT' && resolveAccountStage(event.account) === 'NEEDS_CONSENT',
    needsOnboarding: ({ event }) => event.type === 'SYNC_ACCOUNT' && resolveAccountStage(event.account) === 'NEEDS_ONBOARDING',
    needsProfile: ({ event }) => event.type === 'SYNC_ACCOUNT' && resolveAccountStage(event.account) === 'NEEDS_PROFILE',
    isReady: ({ event }) => event.type === 'SYNC_ACCOUNT' && resolveAccountStage(event.account) === 'READY',
  },
  actions: {
    applySnapshot: assign(({ event }) => {
      if (event.type !== 'SYNC_ACCOUNT' || !event.account) {
        return { accountId: null, handle: null, hasHandle: false, hasProfile: false };
      }
      return {
        accountId: event.account.accountId,
        handle: event.account.handle ?? null,
        hasHandle: Boolean(event.account.hasHandle || event.account.handle),
        hasProfile: Boolean(event.account.hasProfile || event.account.stage === 'READY'),
      };
    }),
    clearAccount: assign({
      accountId: null,
      handle: null,
      hasHandle: false,
      hasProfile: false,
    }),
    setNextPath: assign(({ event }) => ({
      nextPath: event.type === 'SET_NEXT' ? sanitizeNextPath(event.nextPath) : null,
    })),
  },
}).createMachine({
  id: 'manfundOnboarding',
  initial: 'CHECKING',
  context: {
    accountId: null,
    handle: null,
    hasHandle: false,
    hasProfile: false,
    nextPath: null,
  },
  on: {
    SET_NEXT: { actions: 'setNextPath' },
    SIGN_OUT: { target: '.UNAUTHENTICATED', actions: 'clearAccount' },
    SYNC_ACCOUNT: [
      { guard: 'isUnauthenticated', target: '.UNAUTHENTICATED', actions: 'applySnapshot' },
      { guard: 'needsEmailVerify', target: '.NEEDS_EMAIL_VERIFY', actions: 'applySnapshot' },
      { guard: 'needsPhoneOtp', target: '.NEEDS_PHONE_OTP', actions: 'applySnapshot' },
      { guard: 'needsConsent', target: '.NEEDS_CONSENT', actions: 'applySnapshot' },
      { guard: 'needsOnboarding', target: '.NEEDS_ONBOARDING', actions: 'applySnapshot' },
      { guard: 'needsProfile', target: '.NEEDS_PROFILE', actions: 'applySnapshot' },
      { guard: 'isReady', target: '.READY', actions: 'applySnapshot' },
    ],
  },
  states: {
    CHECKING: {},
    UNAUTHENTICATED: {},
    NEEDS_EMAIL_VERIFY: {},
    NEEDS_PHONE_OTP: {},
    NEEDS_CONSENT: {},
    NEEDS_ONBOARDING: {},
    NEEDS_PROFILE: {},
    READY: {},
  },
});

export function sanitizeNextPath(raw: string | null | undefined): string | null {
  if (!raw || typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (/[\u0000-\u001f\u007f]/.test(trimmed)) return null;
  if (!trimmed.startsWith('/') || trimmed.startsWith('//') || trimmed.includes('\\')) return null;
  if (/^\/%(?:2f|5c)/i.test(trimmed)) return null;
  let parsed: URL;
  try {
    parsed = new URL(trimmed, 'https://manfund.invalid');
  } catch {
    return null;
  }
  if (parsed.origin !== 'https://manfund.invalid') return null;
  if (/^\/%(?:2f|5c)/i.test(parsed.pathname)) return null;
  let decodedPath = parsed.pathname;
  try {
    decodedPath = decodeURIComponent(parsed.pathname);
  } catch {
    return null;
  }
  if (/[\u0000-\u001f\u007f\\]/.test(decodedPath) || decodedPath.startsWith('//')) return null;
  const lowerPath = parsed.pathname.toLowerCase();
  const lowerDecoded = decodedPath.toLowerCase();
  if (
    /^\/(?:login|signup|api)(?:\/|$)/.test(lowerPath) ||
    /^\/(?:login|signup|api)(?:\/|$)/.test(lowerDecoded)
  ) {
    return null;
  }
  return `${parsed.pathname}${parsed.search}${parsed.hash}`;
}

export function getStageTargetUrl(stage: AccountStage): string {
  switch (stage) {
    case 'UNAUTHENTICATED':
      return '/login';
    case 'NEEDS_EMAIL_VERIFY':
      return '/signup?step=email';
    case 'NEEDS_PHONE_OTP':
      return '/signup?step=otp';
    case 'NEEDS_CONSENT':
      return '/signup?step=consent';
    case 'NEEDS_ONBOARDING':
      return '/onboarding';
    case 'NEEDS_PROFILE':
      return '/profile/edit';
    case 'READY':
      return '/';
    case 'CHECKING':
    default:
      return '/';
  }
}

export function getStageStepMeta(stage: AccountStage): { stepNumber: number; totalSteps: number; label: string } | null {
  switch (stage) {
    case 'NEEDS_EMAIL_VERIFY':
      return { stepNumber: 1, totalSteps: 5, label: 'Verify email' };
    case 'NEEDS_PHONE_OTP':
      return { stepNumber: 2, totalSteps: 5, label: 'Verify phone' };
    case 'NEEDS_CONSENT':
      return { stepNumber: 3, totalSteps: 5, label: 'Age & consent' };
    case 'NEEDS_ONBOARDING':
      return { stepNumber: 4, totalSteps: 5, label: 'Choose craft & handle' };
    case 'NEEDS_PROFILE':
      return { stepNumber: 5, totalSteps: 5, label: 'Create profile' };
    default:
      return null;
  }
}

function matchesPrefix(pathname: string, prefixes: string[]): boolean {
  return prefixes.some((p) => pathname === p || pathname.startsWith(`${p}/`));
}

// Always accessible regardless of onboarding stage (public cards, support, safety, dev hub, public L2/L4/L5/M6/M9 discovery browse, public post threads, articles, spaces, podcasts, org showcases, SafeLink interstitials & embeds).
const ALWAYS_ALLOWED_PREFIXES = [
  '/u',
  '/help',
  '/safety',
  '/transparency',
  '/studio',
  '/marketplace',
  '/community',
  '/post',
  '/events',
  '/articles',
  '/discover',
  '/starter-packs',
  '/collections',
  '/spaces',
  '/podcasts',
  '/orgs',
  '/l',
  '/embed',
];

// Strictly requires a completed session + verified contacts + 18+ consent + handle + profile.
const PROTECTED_WORKSPACE_PREFIXES = [
  '/search',
  '/projects',
  '/opportunities',
  '/assessments',
  '/applications',
  '/offers',
  '/engagements',
  '/vault',
  '/portfolio',
  '/credits',
  '/prodops',
  '/sandbox',
  '/channels',
  '/messages',
  '/bookmarks',
  '/media',
  '/moderation',
  '/articles/new',
  '/bots',
  '/oauth',
  '/admin',
  '/reviews',
];

const ALL_AUTH_REQUIRED_PREFIXES = [
  ...PROTECTED_WORKSPACE_PREFIXES,
  '/onboarding',
  '/profile',
  '/settings',
];

export function resolveRouteRedirect(
  stage: AccountStage,
  pathname: string,
  search: string = '',
): string | null {
  if (stage === 'CHECKING') return null;
  // Check protected workspace prefixes (e.g. /articles/new) BEFORE ALWAYS_ALLOWED_PREFIXES matches /articles
  if (!matchesPrefix(pathname, ALL_AUTH_REQUIRED_PREFIXES) && matchesPrefix(pathname, ALWAYS_ALLOWED_PREFIXES)) {
    return null;
  }

  const currentFull = `${pathname}${search || ''}`;

  if (stage === 'UNAUTHENTICATED') {
    if (pathname === '/' || pathname === '/login' || pathname === '/signup') return null;
    if (matchesPrefix(pathname, ALL_AUTH_REQUIRED_PREFIXES)) {
      return `/login?next=${encodeURIComponent(currentFull)}`;
    }
    return null;
  }

  if (stage === 'NEEDS_EMAIL_VERIFY' || stage === 'NEEDS_PHONE_OTP' || stage === 'NEEDS_CONSENT') {
    const target = getStageTargetUrl(stage);
    const expectedStep = target.split('step=')[1];
    if (pathname === '/signup') {
      const params = new URLSearchParams(search.startsWith('?') ? search.slice(1) : search);
      if (params.get('step') === expectedStep) return null;
      return target;
    }
    return target;
  }

  if (stage === 'NEEDS_ONBOARDING') {
    if (pathname === '/onboarding' || matchesPrefix(pathname, ['/settings'])) return null;
    return '/onboarding';
  }

  if (stage === 'NEEDS_PROFILE') {
    if (pathname === '/profile/edit' || matchesPrefix(pathname, ['/settings'])) return null;
    return '/profile/edit';
  }

  // READY: unlock the full product and bounce away from auth screens.
  if (pathname === '/onboarding') return '/';
  if (pathname === '/login' || pathname === '/signup') {
    const params = new URLSearchParams(search.startsWith('?') ? search.slice(1) : search);
    if (pathname === '/login' && params.get('stay') === '1') return null;
    const safeNext = sanitizeNextPath(params.get('next'));
    if (!safeNext) return '/';
    const safePath = safeNext.split(/[?#]/)[0]?.toLowerCase();
    return safePath === '/onboarding' ? '/' : safeNext;
  }

  return null;
}

export function getOnboardingStep(progress: { completedSteps?: string[]; skippedSteps?: string[] }): number {
  const completed = new Set(progress.completedSteps ?? []);
  for (const step of progress.skippedSteps ?? []) if (['languages','goals','credits'].includes(step)) completed.add(step);
  const index = ['craft','languages','goals','credits'].findIndex(step => !completed.has(step));
  return index < 0 ? 4 : index;
}

export function isProtectedRoutePath(pathname: string): boolean {
  return matchesPrefix(pathname, ALL_AUTH_REQUIRED_PREFIXES);
}
