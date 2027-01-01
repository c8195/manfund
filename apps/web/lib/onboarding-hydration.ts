import { getOnboardingStep } from './onboarding-machine.ts';

export type OnboardingFieldKey =
  | 'craftId'
  | 'languages'
  | 'goals'
  | 'creditsMode'
  | 'creditProjectTitle'
  | 'creditRoleTitle'
  | 'creditDepartment'
  | 'creditYear'
  | 'handle';

export const CREDIT_INPUT_FIELDS: readonly OnboardingFieldKey[] = [
  'creditProjectTitle',
  'creditRoleTitle',
  'creditDepartment',
  'creditYear',
];

export const ALL_CREDIT_FIELDS: readonly OnboardingFieldKey[] = [
  'creditsMode',
  ...CREDIT_INPUT_FIELDS,
];

export interface ResumeHydrationCredit {
  id: string;
  projectTitle: string;
  roleTitle: string;
  department: string;
  creditYear: number | null;
  status: string;
}

export interface ResumeHydrationInput {
  craftId?: string | null;
  languages?: string[];
  goals?: string[];
  skippedSteps?: string[];
  completedSteps?: string[];
  creditsDecision?: 'ADD_LATER' | 'RECORDED' | null;
  creditId?: string | null;
  credit?: ResumeHydrationCredit | null;
  reservedHandle?: string | null;
}

export interface OnboardingHydrationGuardState {
  accountId: string | null;
  resumeGeneration: number;
  taxonomyGeneration: number;
  mutationRevision: number;
  editRevision: number;
  stepDirty: boolean;
  dirtyFields: Set<OnboardingFieldKey>;
  fieldEditRevisions: Partial<Record<OnboardingFieldKey, number>>;
}

export interface ResumeRequestTicket {
  accountId: string;
  generation: number;
  mutationRevision: number;
  editRevision: number;
}

export type ResumeDropReason =
  | 'aborted'
  | 'wrong_account'
  | 'stale_generation'
  | 'stale_mutation';

export interface ResumeHydrationPlan {
  apply: true;
  applyStep: boolean;
  nextStep: number | null;
  craftId?: string;
  languages?: string;
  goals?: string;
  applyCreditsMeta: boolean;
  persistedCreditsDecision: 'ADD_LATER' | 'RECORDED' | null;
  savedCredit: ResumeHydrationCredit | null;
  creditsMode?: 'ADD_LATER' | 'RECORDED';
  creditFields?: {
    projectTitle: string;
    roleTitle: string;
    department: string;
    creditYear: string;
    credit: ResumeHydrationCredit;
  };
  applyReservedHandle: boolean;
  reservedHandle: string | null;
}

export type ResumeHydrationResult =
  | { apply: false; reason: ResumeDropReason }
  | ResumeHydrationPlan;

export function createHydrationGuardState(
  accountId: string | null = null,
): OnboardingHydrationGuardState {
  return {
    accountId,
    resumeGeneration: 0,
    taxonomyGeneration: 0,
    mutationRevision: 0,
    editRevision: 0,
    stepDirty: false,
    dirtyFields: new Set<OnboardingFieldKey>(),
    fieldEditRevisions: {},
  };
}

/**
 * Transitions the guard to a new account ID.
 * Returns true if the account changed (caller must reset form state and abort active reads).
 */
export function syncHydrationAccount(
  state: OnboardingHydrationGuardState,
  nextAccountId: string | null,
): boolean {
  const normalized = nextAccountId && nextAccountId.trim().length > 0 ? nextAccountId : null;
  if (state.accountId === normalized) return false;
  state.accountId = normalized;
  state.resumeGeneration += 1;
  state.mutationRevision += 1;
  state.editRevision += 1;
  state.stepDirty = false;
  state.dirtyFields.clear();
  state.fieldEditRevisions = {};
  return true;
}

export function beginResumeRequest(
  state: OnboardingHydrationGuardState,
): ResumeRequestTicket | null {
  if (!state.accountId) return null;
  state.resumeGeneration += 1;
  return {
    accountId: state.accountId,
    generation: state.resumeGeneration,
    mutationRevision: state.mutationRevision,
    editRevision: state.editRevision,
  };
}

export function invalidateResumeRequests(state: OnboardingHydrationGuardState): void {
  state.resumeGeneration += 1;
}

export function beginTaxonomyRequest(state: OnboardingHydrationGuardState): number {
  state.taxonomyGeneration += 1;
  return state.taxonomyGeneration;
}

export function invalidateTaxonomyRequests(state: OnboardingHydrationGuardState): void {
  state.taxonomyGeneration += 1;
}

export function markFieldDirty(
  state: OnboardingHydrationGuardState,
  field: OnboardingFieldKey,
): void {
  state.dirtyFields.add(field);
  state.editRevision += 1;
  state.fieldEditRevisions[field] = state.editRevision;
}

export function captureFieldEditRevisions(
  state: OnboardingHydrationGuardState,
  fields: readonly OnboardingFieldKey[],
): Partial<Record<OnboardingFieldKey, number>> {
  const snapshot: Partial<Record<OnboardingFieldKey, number>> = {};
  for (const field of fields) {
    snapshot[field] = state.fieldEditRevisions[field] ?? 0;
  }
  return snapshot;
}

export function markStepDirty(state: OnboardingHydrationGuardState): void {
  state.stepDirty = true;
  state.editRevision += 1;
}

export function savedFieldsForOnboardingStep(step: string): OnboardingFieldKey[] {
  if (step === 'craft') return ['craftId'];
  if (step === 'languages') return ['languages'];
  if (step === 'goals') return ['goals'];
  if (step === 'credits') return [...ALL_CREDIT_FIELDS];
  return [];
}

/**
 * Marks a confirmed server mutation so any older in-flight GET resume response is rejected.
 * Clears dirty flags only for saved fields that were not edited again while the save was in flight.
 */
export function recordConfirmedSave(
  state: OnboardingHydrationGuardState,
  savedFields: readonly OnboardingFieldKey[],
  expectedFieldRevisions?: Partial<Record<OnboardingFieldKey, number>>,
): ResumeRequestTicket | null {
  state.resumeGeneration += 1;
  state.mutationRevision += 1;
  state.editRevision += 1;
  state.stepDirty = false;
  for (const field of savedFields) {
    if (
      expectedFieldRevisions &&
      (state.fieldEditRevisions[field] ?? 0) !== (expectedFieldRevisions[field] ?? 0)
    ) {
      continue;
    }
    state.dirtyFields.delete(field);
    delete state.fieldEditRevisions[field];
  }
  if (!state.accountId) return null;
  return {
    accountId: state.accountId,
    generation: state.resumeGeneration,
    mutationRevision: state.mutationRevision,
    editRevision: state.editRevision,
  };
}

export function extractOnboardingErrorCode(
  data: { code?: unknown; status?: unknown; error?: unknown } | null | undefined,
  fallbackError?: string,
): string | undefined {
  if (typeof data?.code === 'string' && data.code.trim().length > 0) return data.code;
  if (typeof data?.status === 'string' && data.status.trim().length > 0) return data.status;
  if (typeof data?.error === 'string' && data.error.trim().length > 0) return data.error;
  return fallbackError;
}

export function shouldApplyTaxonomyResponse(
  state: OnboardingHydrationGuardState,
  generation: number,
  aborted: boolean,
): boolean {
  if (aborted) return false;
  return state.taxonomyGeneration === generation;
}

export function shouldApplyResumeError(
  state: OnboardingHydrationGuardState,
  ticket: ResumeRequestTicket,
  aborted: boolean,
): boolean {
  if (aborted) return false;
  if (ticket.accountId !== state.accountId) return false;
  if (ticket.generation !== state.resumeGeneration) return false;
  if (ticket.mutationRevision !== state.mutationRevision) return false;
  return true;
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

function isValidDepartmentEntry(value: unknown): boolean {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value) && isNonEmptyString((value as { id?: unknown }).id));
}

function isValidCraftEntry(value: unknown): boolean {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const craft = value as {
    id?: unknown;
    department?: unknown;
    label?: unknown;
    aliases?: unknown;
    localizedLabels?: unknown;
  };
  return (
    isNonEmptyString(craft.id) &&
    isNonEmptyString(craft.department) &&
    isNonEmptyString(craft.label) &&
    Array.isArray(craft.aliases) &&
    Boolean(craft.localizedLabels && typeof craft.localizedLabels === 'object' && !Array.isArray(craft.localizedLabels))
  );
}

export function validateTaxonomyResponse<D, C>(res: {
  ok: boolean;
  data?: { departments?: unknown; crafts?: unknown } | null;
}): { ok: true; departments: D[]; crafts: C[] } | { ok: false; kind: 'api' | 'missing' } {
  if (!res.ok) return { ok: false, kind: 'api' };
  const departments = res.data?.departments;
  const crafts = res.data?.crafts;
  if (
    !Array.isArray(departments) ||
    departments.length === 0 ||
    !Array.isArray(crafts) ||
    crafts.length === 0 ||
    !departments.every(isValidDepartmentEntry) ||
    !crafts.every(isValidCraftEntry)
  ) {
    return { ok: false, kind: 'missing' };
  }
  return {
    ok: true,
    departments: departments as D[],
    crafts: crafts as C[],
  };
}

/**
 * Pure decision function for applying an onboarding/resume payload without
 * overwriting dirty fields, regressing step during active edits, or accepting
 * obsolete responses across retries, mutations, or account switches.
 */
export function computeResumeHydration(
  state: OnboardingHydrationGuardState,
  ticket: ResumeRequestTicket,
  data: ResumeHydrationInput,
  options: { aborted?: boolean; authoritativeStep?: boolean } = {},
): ResumeHydrationResult {
  if (options.aborted) return { apply: false, reason: 'aborted' };
  if (ticket.accountId !== state.accountId) return { apply: false, reason: 'wrong_account' };
  if (ticket.generation !== state.resumeGeneration) return { apply: false, reason: 'stale_generation' };
  if (ticket.mutationRevision !== state.mutationRevision) return { apply: false, reason: 'stale_mutation' };

  const normalizedHandle =
    typeof data.reservedHandle === 'string' && data.reservedHandle.trim().length > 0
      ? data.reservedHandle.trim().toLowerCase()
      : null;

  const isFreshEdit = ticket.editRevision === state.editRevision;
  const hasAnyDirty = state.dirtyFields.size > 0;
  const applyStep = normalizedHandle !== null
    ? true
    : options.authoritativeStep === true
      ? true
      : isFreshEdit && !state.stepDirty && !hasAnyDirty;

  const nextStep = applyStep
    ? normalizedHandle !== null
      ? 4
      : getOnboardingStep(data)
    : null;

  const hasRecorded = data.creditsDecision === 'RECORDED' && Boolean(data.creditId);
  const hasSkipped =
    data.creditsDecision === 'ADD_LATER' || Boolean(data.skippedSteps?.includes('credits'));
  const isCreditInputDirty = CREDIT_INPUT_FIELDS.some((field) => state.dirtyFields.has(field));

  const plan: ResumeHydrationPlan = {
    apply: true,
    applyStep,
    nextStep,
    applyCreditsMeta: isFreshEdit || options.authoritativeStep === true || hasRecorded,
    persistedCreditsDecision: null,
    savedCredit: null,
    applyReservedHandle: normalizedHandle !== null,
    reservedHandle: normalizedHandle,
  };

  if (data.craftId && !state.dirtyFields.has('craftId')) {
    plan.craftId = data.craftId;
  }
  if (data.languages?.length && !state.dirtyFields.has('languages')) {
    plan.languages = data.languages.join(', ');
  }
  if (data.goals?.length && !state.dirtyFields.has('goals')) {
    plan.goals = data.goals.join(', ');
  }

  if (hasRecorded) {
    plan.persistedCreditsDecision = 'RECORDED';
    plan.savedCredit = data.credit ?? null;
    if (!state.dirtyFields.has('creditsMode')) {
      plan.creditsMode = 'RECORDED';
    }
    if (data.credit && !isCreditInputDirty) {
      plan.creditFields = {
        projectTitle: data.credit.projectTitle,
        roleTitle: data.credit.roleTitle,
        department: data.credit.department || 'DIRECTION',
        creditYear: data.credit.creditYear != null ? String(data.credit.creditYear) : '',
        credit: data.credit,
      };
    }
  } else if (hasSkipped) {
    plan.persistedCreditsDecision = 'ADD_LATER';
    plan.savedCredit = null;
    if (!state.dirtyFields.has('creditsMode')) {
      plan.creditsMode = 'ADD_LATER';
    }
  } else {
    plan.persistedCreditsDecision = null;
    plan.savedCredit = null;
    if (!state.dirtyFields.has('creditsMode')) {
      plan.creditsMode = 'ADD_LATER';
    }
  }

  return plan;
}
