import assert from 'node:assert/strict';
import test from 'node:test';
import {
  beginResumeRequest,
  beginTaxonomyRequest,
  captureFieldEditRevisions,
  computeResumeHydration,
  createHydrationGuardState,
  extractOnboardingErrorCode,
  markFieldDirty,
  markStepDirty,
  recordConfirmedSave,
  savedFieldsForOnboardingStep,
  shouldApplyResumeError,
  shouldApplyTaxonomyResponse,
  syncHydrationAccount,
  validateTaxonomyResponse,
} from './onboarding-hydration.ts';

test('J06: delayed resume does not overwrite dirty fields or step, and hydrates clean fields', () => {
  const guard = createHydrationGuardState('acct-a');
  const ticket1 = beginResumeRequest(guard);
  assert.ok(ticket1);

  // User edits languages while resume #1 is in flight.
  markFieldDirty(guard, 'languages');

  const plan = computeResumeHydration(guard, ticket1, {
    craftId: 'sound',
    languages: ['English'],
    goals: ['Features'],
    completedSteps: ['craft', 'languages'],
    skippedSteps: [],
  });

  assert.equal(plan.apply, true);
  if (plan.apply) {
    assert.equal(plan.applyStep, false);
    assert.equal(plan.nextStep, null);
    assert.equal(plan.languages, undefined);
    assert.equal(plan.craftId, 'sound');
    assert.equal(plan.goals, 'Features');
  }
});

test('J06: stale generation and aborted responses are dropped completely', () => {
  const guard = createHydrationGuardState('acct-a');
  const t1 = beginResumeRequest(guard);
  const t2 = beginResumeRequest(guard);
  assert.ok(t1 && t2);

  const stale = computeResumeHydration(guard, t1, {
    craftId: 'old',
    completedSteps: ['craft'],
  });
  assert.deepEqual(stale, { apply: false, reason: 'stale_generation' });
  assert.equal(shouldApplyResumeError(guard, t1, false), false);

  const aborted = computeResumeHydration(guard, t2, {
    craftId: 'new',
    completedSteps: ['craft'],
  }, { aborted: true });
  assert.deepEqual(aborted, { apply: false, reason: 'aborted' });
  assert.equal(shouldApplyResumeError(guard, t2, true), false);

  const fresh = computeResumeHydration(guard, t2, {
    craftId: 'new',
    completedSteps: ['craft'],
  });
  assert.equal(fresh.apply, true);
  if (fresh.apply) {
    assert.equal(fresh.applyStep, true);
    assert.equal(fresh.nextStep, 1);
    assert.equal(fresh.craftId, 'new');
  }
});

test('J06: manual step navigation blocks step overwrite until retry or confirmed save', () => {
  const guard = createHydrationGuardState('acct-a');
  const t1 = beginResumeRequest(guard);
  assert.ok(t1);

  markStepDirty(guard);
  const p1 = computeResumeHydration(guard, t1, {
    craftId: 'sound',
    completedSteps: ['craft', 'languages'],
  });
  assert.equal(p1.apply, true);
  if (p1.apply) {
    assert.equal(p1.applyStep, false);
    assert.equal(p1.nextStep, null);
  }

  // Confirmed save clears stepDirty and saved field dirty flag while invalidating older reads.
  markFieldDirty(guard, 'goals');
  const savedTicket = recordConfirmedSave(guard, savedFieldsForOnboardingStep('languages'));
  assert.ok(savedTicket);
  assert.deepEqual(
    computeResumeHydration(guard, t1, { craftId: 'sound' }),
    { apply: false, reason: 'stale_generation' },
  );

  const p2 = computeResumeHydration(
    guard,
    savedTicket,
    {
      craftId: 'sound',
      languages: ['Telugu'],
      goals: ['Server goal'],
      completedSteps: ['craft', 'languages'],
    },
    { authoritativeStep: true },
  );
  assert.equal(p2.apply, true);
  if (p2.apply) {
    assert.equal(p2.applyStep, true);
    assert.equal(p2.nextStep, 2);
    assert.equal(p2.languages, 'Telugu');
    // Unsaved dirty field on another step stays protected.
    assert.equal(p2.goals, undefined);
  }
});

test('J06: account switch clears dirty state and rejects late responses from previous account', () => {
  const guard = createHydrationGuardState('acct-a');
  const oldTicket = beginResumeRequest(guard);
  assert.ok(oldTicket);
  markFieldDirty(guard, 'craftId');
  markStepDirty(guard);

  assert.equal(syncHydrationAccount(guard, 'acct-a'), false);
  assert.equal(guard.dirtyFields.size, 1);

  assert.equal(syncHydrationAccount(guard, 'acct-b'), true);
  assert.equal(guard.dirtyFields.size, 0);
  assert.equal(guard.stepDirty, false);

  assert.deepEqual(
    computeResumeHydration(guard, oldTicket, { craftId: 'sound', reservedHandle: 'alice' }),
    { apply: false, reason: 'wrong_account' },
  );
  assert.equal(shouldApplyResumeError(guard, oldTicket, false), false);
});

test('J06: credits dirty fields stay protected while server saved badge updates', () => {
  const guard = createHydrationGuardState('acct-a');
  const t1 = beginResumeRequest(guard);
  assert.ok(t1);
  markFieldDirty(guard, 'creditProjectTitle');

  const plan = computeResumeHydration(guard, t1, {
    creditsDecision: 'RECORDED',
    creditId: '11111111-1111-4111-8111-111111111111',
    completedSteps: ['craft', 'languages', 'goals', 'credits'],
    credit: {
      id: '11111111-1111-4111-8111-111111111111',
      projectTitle: 'Old Server Film',
      roleTitle: 'Editor',
      department: 'EDITING',
      creditYear: 2024,
      status: 'SELF_REPORTED',
    },
  });

  assert.equal(plan.apply, true);
  if (plan.apply) {
    assert.equal(plan.applyStep, false);
    assert.equal(plan.persistedCreditsDecision, 'RECORDED');
    assert.equal(plan.creditFields, undefined);
    assert.equal(plan.savedCredit?.projectTitle, 'Old Server Film');
  }
});

test('J06: reserved handle restores on retry even with dirty handle field and targets step 4', () => {
  const guard = createHydrationGuardState('acct-a');
  markFieldDirty(guard, 'handle');
  const retryTicket = beginResumeRequest(guard);
  assert.ok(retryTicket);

  const plan = computeResumeHydration(guard, retryTicket, {
    craftId: 'sound',
    completedSteps: ['craft', 'languages', 'goals'],
    skippedSteps: ['credits'],
    reservedHandle: 'CinemaCraft',
  });

  assert.equal(plan.apply, true);
  if (plan.apply) {
    assert.equal(plan.applyReservedHandle, true);
    assert.equal(plan.reservedHandle, 'cinemacraft');
    assert.equal(plan.applyStep, true);
    assert.equal(plan.nextStep, 4);
  }
});

test('J06: taxonomy generation guard and response validation reject missing/failed payloads', () => {
  const guard = createHydrationGuardState('acct-a');
  const g1 = beginTaxonomyRequest(guard);
  const g2 = beginTaxonomyRequest(guard);

  assert.equal(shouldApplyTaxonomyResponse(guard, g1, false), false);
  assert.equal(shouldApplyTaxonomyResponse(guard, g2, true), false);
  assert.equal(shouldApplyTaxonomyResponse(guard, g2, false), true);

  assert.deepEqual(validateTaxonomyResponse({ ok: false, data: {} }), { ok: false, kind: 'api' });
  assert.deepEqual(validateTaxonomyResponse({ ok: true, data: {} }), { ok: false, kind: 'missing' });
  assert.deepEqual(
    validateTaxonomyResponse({ ok: true, data: { departments: [], crafts: [] } }),
    { ok: false, kind: 'missing' },
  );
  assert.deepEqual(
    validateTaxonomyResponse({
      ok: true,
      data: {
        departments: [],
        crafts: [{ id: 'director', department: 'DIRECTION', label: 'Director', localizedLabels: { en: 'Director' }, aliases: [] }],
      },
    }),
    { ok: false, kind: 'missing' },
  );
  assert.deepEqual(
    validateTaxonomyResponse({
      ok: true,
      data: {
        departments: [{ id: 'DIRECTION' }],
        crafts: [{ id: 'director', department: 'DIRECTION', label: 'Director' }],
      },
    }),
    { ok: false, kind: 'missing' },
  );
  assert.deepEqual(
    validateTaxonomyResponse({
      ok: true,
      data: {
        departments: [{ id: 'DIRECTION' }],
        crafts: [null],
      },
    }),
    { ok: false, kind: 'missing' },
  );
  const ok = validateTaxonomyResponse({
    ok: true,
    data: {
      departments: [{ id: 'DIRECTION' }],
      crafts: [{ id: 'director', department: 'DIRECTION', label: 'Director', localizedLabels: { en: 'Director' }, aliases: ['dir'] }],
    },
  });
  assert.equal(ok.ok, true);
});

test('J06: confirmed save keeps newer edits made while the save request was in flight', () => {
  const guard = createHydrationGuardState('acct-a');
  markFieldDirty(guard, 'languages');
  markFieldDirty(guard, 'goals');

  const snapshot = captureFieldEditRevisions(guard, savedFieldsForOnboardingStep('languages'));
  // User edits languages again while POST /onboarding/step is in flight.
  markFieldDirty(guard, 'languages');

  const savedTicket = recordConfirmedSave(guard, savedFieldsForOnboardingStep('languages'), snapshot);
  assert.ok(savedTicket);
  assert.equal(guard.dirtyFields.has('languages'), true);
  assert.equal(guard.dirtyFields.has('goals'), true);

  const plan = computeResumeHydration(
    guard,
    savedTicket,
    { languages: ['Old Server Value'], goals: ['Server Goal'], completedSteps: ['craft', 'languages'] },
    { authoritativeStep: true },
  );
  assert.equal(plan.apply, true);
  if (plan.apply) {
    assert.equal(plan.applyStep, true);
    assert.equal(plan.nextStep, 2);
    assert.equal(plan.languages, undefined);
    assert.equal(plan.goals, undefined);
  }

  // Saving again with no concurrent edit clears the dirty flag cleanly.
  const snapshot2 = captureFieldEditRevisions(guard, savedFieldsForOnboardingStep('languages'));
  const savedTicket2 = recordConfirmedSave(guard, savedFieldsForOnboardingStep('languages'), snapshot2);
  assert.ok(savedTicket2);
  assert.equal(guard.dirtyFields.has('languages'), false);
  const plan2 = computeResumeHydration(
    guard,
    savedTicket2,
    { languages: ['Telugu', 'Tamil'], completedSteps: ['craft', 'languages'] },
    { authoritativeStep: true },
  );
  assert.equal(plan2.apply, true);
  if (plan2.apply) {
    assert.equal(plan2.languages, 'Telugu, Tamil');
  }
});

test('J06: stale pre-edit resume with ADD_LATER does not wipe credits metadata', () => {
  const guard = createHydrationGuardState('acct-a');
  const staleTicket = beginResumeRequest(guard);
  assert.ok(staleTicket);
  markFieldDirty(guard, 'creditProjectTitle');

  const stalePlan = computeResumeHydration(guard, staleTicket, {
    creditsDecision: 'ADD_LATER',
    skippedSteps: ['credits'],
  });
  assert.equal(stalePlan.apply, true);
  if (stalePlan.apply) {
    assert.equal(stalePlan.applyStep, false);
    assert.equal(stalePlan.applyCreditsMeta, false);
  }

  const retryTicket = beginResumeRequest(guard);
  assert.ok(retryTicket);
  const freshPlan = computeResumeHydration(guard, retryTicket, {
    creditsDecision: 'ADD_LATER',
    skippedSteps: ['credits'],
  });
  assert.equal(freshPlan.apply, true);
  if (freshPlan.apply) {
    assert.equal(freshPlan.applyCreditsMeta, true);
    assert.equal(freshPlan.persistedCreditsDecision, 'ADD_LATER');
  }
});

test('J06: extractOnboardingErrorCode handles RFC 9457 numeric status without losing error code', () => {
  assert.equal(
    extractOnboardingErrorCode(
      { status: 409, code: 'ACCOUNT_ALREADY_HAS_HANDLE', error: 'ACCOUNT_ALREADY_HAS_HANDLE' },
      'REQUEST_FAILED',
    ),
    'ACCOUNT_ALREADY_HAS_HANDLE',
  );
  assert.equal(
    extractOnboardingErrorCode({ status: 409, error: 'HANDLE_RETIRED' }, 'REQUEST_FAILED'),
    'HANDLE_RETIRED',
  );
  assert.equal(
    extractOnboardingErrorCode({ status: 'HANDLE_TAKEN' }, 'REQUEST_FAILED'),
    'HANDLE_TAKEN',
  );
  assert.equal(extractOnboardingErrorCode({ status: 409 }, 'HANDLE_TAKEN'), 'HANDLE_TAKEN');
  assert.equal(extractOnboardingErrorCode(null, 'API_UNAVAILABLE'), 'API_UNAVAILABLE');
});
