import assert from 'node:assert/strict';
import test from 'node:test';
import { createActor } from 'xstate';
import {
  canAccessInterviews,
  hiringStepMachine,
  resolveApplicationStep,
  resolveApplyWizardStep,
  resolveOpportunitiesStep,
  resolveVaultStep,
} from './workflow-machine.ts';

test('opportunities step guard blocks creating role calls before any project exists', () => {
  const locked = resolveOpportunitiesStep('draft', { projectCount: 0, opportunityCount: 0 });
  assert.equal(locked.redirectUrl, '/projects?reason=create_project_first');

  const draftOnly = resolveOpportunitiesStep('manage', { projectCount: 1, opportunityCount: 0 });
  assert.equal(draftOnly.step, 'draft');
  assert.equal(draftOnly.redirectUrl, '/opportunities?step=draft');

  const manageOk = resolveOpportunitiesStep('manage', { projectCount: 1, opportunityCount: 2 });
  assert.equal(manageOk.step, 'manage');
  assert.equal(manageOk.redirectUrl, null);
});

test('XState hiringStepMachine blocks skipping straight to interviews before shortlisting', () => {
  const locked = createActor(hiringStepMachine, {
    input: undefined,
  }).start();
  locked.send({ type: 'GO_INTERVIEWS' });
  assert.equal(locked.getSnapshot().value, 'review');
  locked.stop();

  assert.equal(canAccessInterviews('SUBMITTED'), false);
  assert.equal(canAccessInterviews('UNDER_REVIEW'), false);
  assert.equal(canAccessInterviews('WITHDRAWN'), false);
  assert.equal(canAccessInterviews('REJECTED'), false);
  assert.equal(canAccessInterviews('SHORTLISTED'), true);
  assert.equal(canAccessInterviews('INTERVIEWING'), true);
});

test('resolveApplicationStep redirects URL shortcuts safely back to current allowed step', () => {
  assert.deepEqual(resolveApplicationStep('interviews', null, 'candidate'), {
    step: 'list',
    redirectUrl: '/applications?tab=candidate',
  });
  assert.deepEqual(resolveApplicationStep('interviews', { id: 'app-1', status: 'SUBMITTED' }, 'owner'), {
    step: 'review',
    redirectUrl: '/applications?tab=owner&app=app-1&step=review',
  });
  assert.deepEqual(resolveApplicationStep('interviews', { id: 'app-1', status: 'SHORTLISTED' }, 'owner'), {
    step: 'interviews',
    redirectUrl: null,
  });
  assert.deepEqual(resolveApplicationStep('messages', { id: 'app-1', status: 'SUBMITTED' }, 'candidate'), {
    step: 'messages',
    redirectUrl: null,
  });
});

test('resolveVaultStep blocks grants URL before creating an owned Vault', () => {
  assert.deepEqual(
    resolveVaultStep('grants', { verifiedProjectCount: 0, ownedVaultCount: 0, grantedVaultCount: 0 }),
    { step: 'locked', redirectUrl: '/vault' },
  );
  assert.deepEqual(
    resolveVaultStep('grants', { verifiedProjectCount: 1, ownedVaultCount: 0, grantedVaultCount: 0 }),
    { step: 'create', redirectUrl: '/vault?step=create' },
  );
  assert.deepEqual(
    resolveVaultStep('grants', { verifiedProjectCount: 1, ownedVaultCount: 1, grantedVaultCount: 0 }),
    { step: 'grants', redirectUrl: null },
  );
});

test('resolveApplyWizardStep enforces draft -> consent -> submitted progression', () => {
  assert.equal(resolveApplyWizardStep(false, false, 'consent'), 'draft');
  assert.equal(resolveApplyWizardStep(true, false, 'consent'), 'consent');
  assert.equal(resolveApplyWizardStep(true, true, 'draft'), 'submitted');
});

test('provisioning owners can manage but cannot enter grants', () => {
  const counts = { verifiedProjectCount: 1, ownedVaultCount: 1, readyOwnedCount: 0, grantedVaultCount: 0 };
  assert.equal(resolveVaultStep('manage', counts).step, 'manage');
  assert.equal(resolveVaultStep('grants', counts).redirectUrl, '/vault?step=create');
});
