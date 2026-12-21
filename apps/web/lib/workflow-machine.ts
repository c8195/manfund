import { setup } from 'xstate';

export type OpportunityStep = 'draft' | 'manage';
export type ApplicationStep = 'list' | 'review' | 'interviews' | 'messages';
export type VaultStep = 'locked' | 'create' | 'manage' | 'grants';
export type ApplyWizardStep = 'draft' | 'consent' | 'submitted';

export function canAccessInterviews(status?: string | null): boolean {
  return status === 'SHORTLISTED' || status === 'INTERVIEWING';
}

/**
 * XState v5 step-gating machine for B06 hiring workflow (R40, MIT).
 * Enforces one focused task per URL `?step=` and blocks skipping to interviews
 * before a human reviewer moves the application to SHORTLISTED or INTERVIEWING.
 */
export const hiringStepMachine = setup({
  types: {
    context: {} as { applicationStatus: string | null },
    events: {} as
      | { type: 'GO_LIST' }
      | { type: 'GO_REVIEW' }
      | { type: 'GO_INTERVIEWS' }
      | { type: 'GO_MESSAGES' },
  },
  guards: {
    interviewsUnlocked: ({ context }) => canAccessInterviews(context.applicationStatus),
  },
}).createMachine({
  id: 'hiringStep',
  initial: 'list',
  context: { applicationStatus: null },
  on: {
    GO_LIST: { target: '.list' },
    GO_REVIEW: { target: '.review' },
    GO_MESSAGES: { target: '.messages' },
    GO_INTERVIEWS: [
      { guard: 'interviewsUnlocked', target: '.interviews' },
      { target: '.review' },
    ],
  },
  states: {
    list: {},
    review: {},
    interviews: {},
    messages: {},
  },
});

/**
 * Resolves the authoritative `/opportunities` step from persisted project count.
 * Users with 0 projects cannot bypass Step 1 (`/projects`) by typing `/opportunities`.
 */
export function resolveOpportunitiesStep(
  rawStep: string | null | undefined,
  opts: { projectCount: number; opportunityCount: number },
): { step: OpportunityStep; redirectUrl: string | null } {
  if (opts.projectCount <= 0) {
    return { step: 'draft', redirectUrl: '/projects?reason=create_project_first' };
  }
  if (rawStep === 'manage' && opts.opportunityCount > 0) {
    return { step: 'manage', redirectUrl: null };
  }
  if (rawStep === 'draft') {
    return { step: 'draft', redirectUrl: null };
  }
  if (rawStep === 'manage' && opts.opportunityCount === 0) {
    return { step: 'draft', redirectUrl: '/opportunities?step=draft' };
  }
  const defaultStep: OpportunityStep = opts.opportunityCount > 0 ? 'manage' : 'draft';
  return { step: defaultStep, redirectUrl: null };
}

/**
 * Resolves the authoritative `/applications` step for a specific application ID.
 * Prevents jumping to `?step=interviews` before shortlisting or viewing details with no app selected.
 */
export function resolveApplicationStep(
  rawStep: string | null | undefined,
  app: { id: string; status: string } | null,
  tab: 'candidate' | 'owner',
): { step: ApplicationStep; redirectUrl: string | null } {
  if (!app) {
    if (rawStep && rawStep !== 'list') {
      return { step: 'list', redirectUrl: `/applications?tab=${tab}` };
    }
    return { step: 'list', redirectUrl: null };
  }
  if (rawStep === 'list') {
    return { step: 'list', redirectUrl: null };
  }
  if (rawStep === 'interviews') {
    if (!canAccessInterviews(app.status)) {
      return {
        step: 'review',
        redirectUrl: `/applications?tab=${tab}&app=${encodeURIComponent(app.id)}&step=review`,
      };
    }
    return { step: 'interviews', redirectUrl: null };
  }
  if (rawStep === 'messages') {
    return { step: 'messages', redirectUrl: null };
  }
  if (rawStep === 'review') {
    return { step: 'review', redirectUrl: null };
  }
  return { step: 'review', redirectUrl: null };
}

/**
 * Resolves the authoritative `/vault` step from verified projects and existing vaults.
 * Users cannot skip to `?step=grants` before owning a Studio Vault.
 */
export function resolveVaultStep(
  rawStep: string | null | undefined,
  opts: { verifiedProjectCount: number; ownedVaultCount: number; readyOwnedCount?: number; grantedVaultCount: number },
): { step: VaultStep; redirectUrl: string | null } {
  const hasAnyAccess = opts.verifiedProjectCount > 0 || opts.ownedVaultCount > 0 || opts.grantedVaultCount > 0;
  if (!hasAnyAccess) {
    return {
      step: 'locked',
      redirectUrl: rawStep && rawStep !== 'locked' ? '/vault' : null,
    };
  }
  if (rawStep === 'grants') {
    if ((opts.readyOwnedCount ?? opts.ownedVaultCount) <= 0) {
      return { step: 'create', redirectUrl: '/vault?step=create' };
    }
    return { step: 'grants', redirectUrl: null };
  }
  if (rawStep === 'manage') {
    if (opts.ownedVaultCount + opts.grantedVaultCount <= 0) {
      return { step: 'create', redirectUrl: '/vault?step=create' };
    }
    return { step: 'manage', redirectUrl: null };
  }
  if (rawStep === 'create') {
    return { step: 'create', redirectUrl: null };
  }
  const defaultStep: VaultStep = opts.ownedVaultCount + opts.grantedVaultCount > 0 ? 'manage' : 'create';
  return { step: defaultStep, redirectUrl: null };
}

/**
 * Resolves the authoritative 2-step progressive Apply wizard on `/opportunities/[id]`.
 */
export function resolveApplyWizardStep(
  hasDraft: boolean,
  hasFormalApplication: boolean,
  requestedStep?: 'draft' | 'consent',
): ApplyWizardStep {
  if (hasFormalApplication) return 'submitted';
  if (requestedStep === 'consent' && hasDraft) return 'consent';
  return 'draft';
}

/**
 * XState v5 step-gating guard for B07 8-step Studio Vault onboarding (MF-094).
 * Prevents jumping to Step N+1 before Step N is persisted on the server.
 */
export const engagementStepMachine = setup({
  types: {
    context: {} as { currentStep: number; state: string },
    events: {} as { type: 'REQUEST_STEP'; step: number },
  },
  guards: {
    isStepAllowed: ({ context, event }) =>
      context.state === 'PENDING_ONBOARDING' &&
      event.step >= 1 &&
      event.step <= 8 &&
      event.step <= context.currentStep + 1,
  },
}).createMachine({
  id: 'engagementStep',
  initial: 'active',
  context: { currentStep: 0, state: 'PENDING_ONBOARDING' },
  states: {
    active: {
      on: {
        REQUEST_STEP: { guard: 'isStepAllowed', target: 'active' },
      },
    },
  },
});

export function resolveEngagementStep(
  rawStep: string | null | undefined,
  opts: { currentStep: number; state: string },
): { step: number; redirectUrl: string | null } {
  const maxUnlocked = Math.min(8, Math.max(1, opts.currentStep + 1));
  if (opts.state !== 'PENDING_ONBOARDING') {
    return { step: Math.max(1, Math.min(8, opts.currentStep || 1)), redirectUrl: null };
  }
  const parsed = rawStep ? Number(rawStep) : maxUnlocked;
  if (!Number.isInteger(parsed) || parsed < 1 || parsed > maxUnlocked) {
    return { step: maxUnlocked, redirectUrl: `?step=${maxUnlocked}` };
  }
  return { step: parsed, redirectUrl: null };
}
