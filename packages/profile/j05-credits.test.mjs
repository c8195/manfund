import assert from 'node:assert/strict';
import test from 'node:test';
import { createOnboardingWizard } from './onboarding.mjs';
import { getOnboardingStep, resolveRouteRedirect } from '../../apps/web/lib/onboarding-machine.ts';

test('J05: credits step persists explicit ADD_LATER or RECORDED decision with disjoint lists', () => {
  const wizard = createOnboardingWizard();
  wizard.saveStep({ accountId: 'j05_u1', step: 'craft', data: { craftId: 'cinematographer' } });
  wizard.saveStep({ accountId: 'j05_u1', step: 'languages', data: { languages: ['te', 'en'] } });
  wizard.saveStep({ accountId: 'j05_u1', step: 'goals', data: { goals: ['Features'] } });

  // Before any credits decision, resume points strictly to index 3 (credits).
  assert.equal(getOnboardingStep(wizard.resume({ accountId: 'j05_u1' })), 3);

  // Undecided saveStep fails closed and does not alter state.
  assert.throws(
    () => wizard.saveStep({ accountId: 'j05_u1', step: 'credits', data: {} }),
    /CREDITS_DECISION_REQUIRED/,
  );
  assert.throws(
    () => wizard.saveStep({ accountId: 'j05_u1', step: 'credits', data: { decision: 'RECORDED' } }),
    /CREDITS_DECISION_REQUIRED/,
  );
  assert.equal(getOnboardingStep(wizard.resume({ accountId: 'j05_u1' })), 3);

  // Branch 1: Add later (legacy skip call without explicit data)
  const later = wizard.skipStep({ accountId: 'j05_u1', step: 'credits' });
  assert.equal(later.creditsDecision, 'ADD_LATER');
  assert.equal(later.creditId, null);
  assert.ok(later.skippedSteps.includes('credits'));
  assert.ok(!later.completedSteps.includes('credits'));
  assert.equal(getOnboardingStep(later), 4);

  // Contradictory skip with decision=RECORDED rejected without wiping ADD_LATER
  assert.throws(
    () => wizard.skipStep({ accountId: 'j05_u1', step: 'credits', data: { decision: 'RECORDED' } }),
    /INVALID_STEP/,
  );
  assert.equal(wizard.resume({ accountId: 'j05_u1' }).creditsDecision, 'ADD_LATER');

  // Undecided saveStep still fails closed without deleting prior ADD_LATER
  assert.throws(
    () => wizard.saveStep({ accountId: 'j05_u1', step: 'credits', data: {} }),
    /CREDITS_DECISION_REQUIRED/,
  );
  assert.equal(wizard.resume({ accountId: 'j05_u1' }).creditsDecision, 'ADD_LATER');
  assert.equal(getOnboardingStep(wizard.resume({ accountId: 'j05_u1' })), 4);

  // Branch 2: Switch to RECORDED credit
  const creditId = '11111111-1111-4111-8111-111111111111';
  const recorded = wizard.saveStep({
    accountId: 'j05_u1',
    step: 'credits',
    data: { decision: 'RECORDED', creditId },
  });
  assert.equal(recorded.creditsDecision, 'RECORDED');
  assert.equal(recorded.creditId, creditId);
  assert.ok(recorded.completedSteps.includes('credits'));
  assert.ok(!recorded.skippedSteps.includes('credits'));
  assert.equal(getOnboardingStep(recorded), 4);

  // Branch 3: Switch back to ADD_LATER
  const backToLater = wizard.skipStep({
    accountId: 'j05_u1',
    step: 'credits',
    data: { decision: 'ADD_LATER' },
  });
  assert.equal(backToLater.creditsDecision, 'ADD_LATER');
  assert.equal(backToLater.creditId, null);
  assert.ok(backToLater.skippedSteps.includes('credits'));
  assert.ok(!backToLater.completedSteps.includes('credits'));
  assert.equal(getOnboardingStep(backToLater), 4);
});

test('J05: privilege escalation is denied on credits save/skip and optional skips remain disjoint', () => {
  const wizard = createOnboardingWizard();
  wizard.saveStep({ accountId: 'j05_u2', step: 'craft', data: { craftId: 'sound' } });
  wizard.skipStep({ accountId: 'j05_u2', step: 'languages' });
  const savedLangs = wizard.saveStep({ accountId: 'j05_u2', step: 'languages', data: { languages: ['Hindi'] } });
  assert.ok(savedLangs.completedSteps.includes('languages'));
  assert.ok(!savedLangs.skippedSteps.includes('languages'));

  assert.throws(
    () => wizard.saveStep({ accountId: 'j05_u2', step: 'credits', data: { decision: 'RECORDED', creditId: '11111111-1111-4111-8111-111111111111', isStaff: true } }),
    /PRIVILEGE_ESCALATION_DENIED/,
  );
  assert.throws(
    () => wizard.skipStep({ accountId: 'j05_u2', step: 'credits', data: { decision: 'ADD_LATER', role: 'ADMIN' } }),
    /PRIVILEGE_ESCALATION_DENIED/,
  );
  assert.deepEqual(wizard.resume({ accountId: 'j05_u2' }).capabilities, []);
  assert.equal(wizard.resume({ accountId: 'j05_u2' }).isStaff, false);
});

test('J05: completed users are never reopened into onboarding and enrichment routes stay accessible', () => {
  assert.equal(getOnboardingStep({ completedSteps: ['craft', 'languages', 'goals'], skippedSteps: [] }), 3);
  assert.equal(getOnboardingStep({ completedSteps: ['craft', 'languages', 'goals'], skippedSteps: ['credits'] }), 4);
  assert.equal(getOnboardingStep({ completedSteps: ['craft', 'languages', 'goals', 'credits'], skippedSteps: [] }), 4);

  assert.equal(resolveRouteRedirect('READY', '/onboarding'), '/');
  assert.equal(resolveRouteRedirect('READY', '/credits'), null);
  assert.equal(resolveRouteRedirect('READY', '/profile/edit'), null);
  assert.equal(resolveRouteRedirect('NEEDS_PROFILE', '/onboarding'), '/profile/edit');
  assert.equal(resolveRouteRedirect('NEEDS_ONBOARDING', '/credits'), '/onboarding');
});
