import assert from 'node:assert/strict';
import test from 'node:test';
import { createActor } from 'xstate';
import {
  getStageStepMeta,
  getStageTargetUrl,
  isProtectedRoutePath,
  onboardingMachine,
  resolveAccountStage,
  resolveRouteRedirect,
  sanitizeNextPath,
} from './onboarding-machine.ts';

test('XState onboarding machine transitions strictly through server-authoritative stages', () => {
  const actor = createActor(onboardingMachine).start();
  assert.equal(actor.getSnapshot().value, 'CHECKING');

  actor.send({ type: 'SYNC_ACCOUNT', account: null });
  assert.equal(actor.getSnapshot().value, 'UNAUTHENTICATED');

  actor.send({
    type: 'SYNC_ACCOUNT',
    account: { accountId: 'a1', status: 'INCOMPLETE_EMAIL_REQUIRED', ageEligible: false },
  });
  assert.equal(actor.getSnapshot().value, 'NEEDS_EMAIL_VERIFY');
  assert.equal(getStageTargetUrl('NEEDS_EMAIL_VERIFY'), '/signup?step=email');
  assert.equal(getStageStepMeta('NEEDS_EMAIL_VERIFY')?.stepNumber, 1);

  actor.send({
    type: 'SYNC_ACCOUNT',
    account: { accountId: 'a1', status: 'INCOMPLETE_PHONE_REQUIRED', ageEligible: false },
  });
  assert.equal(actor.getSnapshot().value, 'NEEDS_PHONE_OTP');
  assert.equal(getStageTargetUrl('NEEDS_PHONE_OTP'), '/signup?step=otp');

  actor.send({
    type: 'SYNC_ACCOUNT',
    account: { accountId: 'a1', status: 'CONTACTS_VERIFIED', ageEligible: false },
  });
  assert.equal(actor.getSnapshot().value, 'NEEDS_CONSENT');
  assert.equal(getStageTargetUrl('NEEDS_CONSENT'), '/signup?step=consent');

  actor.send({
    type: 'SYNC_ACCOUNT',
    account: { accountId: 'a1', status: 'CONTACTS_VERIFIED', ageEligible: true, hasHandle: false, hasProfile: false },
  });
  assert.equal(actor.getSnapshot().value, 'NEEDS_ONBOARDING');

  actor.send({
    type: 'SYNC_ACCOUNT',
    account: { accountId: 'a1', status: 'CONTACTS_VERIFIED', ageEligible: true, handle: 'priyadp', hasHandle: true, hasProfile: false },
  });
  assert.equal(actor.getSnapshot().value, 'NEEDS_PROFILE');
  assert.equal(actor.getSnapshot().context.handle, 'priyadp');

  actor.send({
    type: 'SYNC_ACCOUNT',
    account: { accountId: 'a1', status: 'CONTACTS_VERIFIED', ageEligible: true, handle: 'priyadp', hasHandle: true, hasProfile: true, stage: 'READY' },
  });
  assert.equal(actor.getSnapshot().value, 'READY');
  assert.equal(actor.getSnapshot().context.hasProfile, true);

  actor.send({ type: 'SIGN_OUT' });
  assert.equal(actor.getSnapshot().value, 'UNAUTHENTICATED');
  assert.equal(actor.getSnapshot().context.handle, null);
  actor.stop();
});

test('resolveRouteRedirect enforces every progressive gate and blocks skipping ahead', () => {
  // Unauthenticated
  assert.equal(resolveRouteRedirect('UNAUTHENTICATED', '/'), null);
  assert.equal(resolveRouteRedirect('UNAUTHENTICATED', '/login'), null);
  assert.equal(resolveRouteRedirect('UNAUTHENTICATED', '/signup'), null);
  assert.equal(resolveRouteRedirect('UNAUTHENTICATED', '/u/priyadp'), null);
  assert.equal(resolveRouteRedirect('UNAUTHENTICATED', '/help'), null);
  assert.equal(resolveRouteRedirect('UNAUTHENTICATED', '/safety'), null);
  assert.equal(resolveRouteRedirect('UNAUTHENTICATED', '/projects'), '/login?next=%2Fprojects');
  assert.equal(resolveRouteRedirect('UNAUTHENTICATED', '/onboarding'), '/login?next=%2Fonboarding');
  assert.equal(resolveRouteRedirect('UNAUTHENTICATED', '/profile/edit'), '/login?next=%2Fprofile%2Fedit');
  assert.equal(resolveRouteRedirect('UNAUTHENTICATED', '/portfolio'), '/login?next=%2Fportfolio');
  assert.equal(resolveRouteRedirect('UNAUTHENTICATED', '/channels'), '/login?next=%2Fchannels');
  assert.equal(resolveRouteRedirect('UNAUTHENTICATED', '/messages'), '/login?next=%2Fmessages');
  assert.equal(resolveRouteRedirect('UNAUTHENTICATED', '/search', '?q=dp'), '/login?next=%2Fsearch%3Fq%3Ddp');

  // Email unverified
  assert.equal(resolveRouteRedirect('NEEDS_EMAIL_VERIFY', '/signup', '?step=email'), null);
  assert.equal(resolveRouteRedirect('NEEDS_EMAIL_VERIFY', '/signup'), '/signup?step=email');
  assert.equal(resolveRouteRedirect('NEEDS_EMAIL_VERIFY', '/projects'), '/signup?step=email');
  assert.equal(resolveRouteRedirect('NEEDS_EMAIL_VERIFY', '/onboarding'), '/signup?step=email');

  // Phone unverified
  assert.equal(resolveRouteRedirect('NEEDS_PHONE_OTP', '/signup', '?step=otp'), null);
  assert.equal(resolveRouteRedirect('NEEDS_PHONE_OTP', '/signup', '?step=email'), '/signup?step=otp');
  assert.equal(resolveRouteRedirect('NEEDS_PHONE_OTP', '/profile/edit'), '/signup?step=otp');

  // Consent missing
  assert.equal(resolveRouteRedirect('NEEDS_CONSENT', '/signup', '?step=consent'), null);
  assert.equal(resolveRouteRedirect('NEEDS_CONSENT', '/portfolio'), '/signup?step=consent');

  // Verified, no handle yet
  assert.equal(resolveRouteRedirect('NEEDS_ONBOARDING', '/onboarding'), null);
  assert.equal(resolveRouteRedirect('NEEDS_ONBOARDING', '/projects'), '/onboarding');
  assert.equal(resolveRouteRedirect('NEEDS_ONBOARDING', '/profile/edit'), '/onboarding');
  assert.equal(resolveRouteRedirect('NEEDS_ONBOARDING', '/signup'), '/onboarding');
  assert.equal(resolveRouteRedirect('NEEDS_ONBOARDING', '/'), '/onboarding');

  // Handle reserved, no profile yet
  assert.equal(resolveRouteRedirect('NEEDS_PROFILE', '/profile/edit'), null);
  assert.equal(resolveRouteRedirect('NEEDS_PROFILE', '/onboarding'), '/profile/edit');
  assert.equal(resolveRouteRedirect('NEEDS_PROFILE', '/portfolio'), '/profile/edit');
  assert.equal(resolveRouteRedirect('NEEDS_PROFILE', '/projects'), '/profile/edit');

  // Ready
  assert.equal(resolveRouteRedirect('READY', '/'), null);
  assert.equal(resolveRouteRedirect('READY', '/projects'), null);
  assert.equal(resolveRouteRedirect('READY', '/search'), null);
  assert.equal(resolveRouteRedirect('READY', '/login'), '/');
  assert.equal(resolveRouteRedirect('READY', '/login', '?next=%2Fprojects'), '/projects');
  assert.equal(resolveRouteRedirect('READY', '/login', '?next=https://evil.example'), '/');
  assert.equal(resolveRouteRedirect('READY', '/login', '?next=//evil.example'), '/');
  assert.equal(resolveRouteRedirect('READY', '/login', '?stay=1'), null);
  assert.equal(resolveRouteRedirect('READY', '/signup'), '/');
});

test('reserved handle advances to profile and cannot reopen handle reservation', () => {
  assert.equal(resolveRouteRedirect('UNAUTHENTICATED','/reviews'),'/login?next=%2Freviews');
  assert.equal(resolveRouteRedirect('NEEDS_PROFILE','/onboarding'),'/profile/edit');
  assert.equal(resolveRouteRedirect('NEEDS_PROFILE','/onboarding','?step=handle'),'/profile/edit');
});

test('completed returning users leave setup URLs for home while profile editing remains available',()=>{
  assert.equal(resolveRouteRedirect('READY','/onboarding'),'/');
  assert.equal(resolveRouteRedirect('READY','/login','?next=%2Fonboarding'),'/');
  assert.equal(resolveRouteRedirect('READY','/profile/edit'),null);
});

test('sanitizeNextPath prevents open redirects and auth loops', () => {
  assert.equal(sanitizeNextPath('/projects?tab=mine'), '/projects?tab=mine');
  assert.equal(sanitizeNextPath('https://evil.example'), null);
  assert.equal(sanitizeNextPath('//evil.example/x'), null);
  assert.equal(sanitizeNextPath('/\\evil.example'), null);
  assert.equal(sanitizeNextPath('/login'), null);
  assert.equal(sanitizeNextPath('/signup?step=email'), null);
  assert.equal(resolveAccountStage(null), 'UNAUTHENTICATED');
  assert.equal(isProtectedRoutePath('/projects'), true);
  assert.equal(isProtectedRoutePath('/opportunities/123'), true);
  assert.equal(isProtectedRoutePath('/applications'), true);
  assert.equal(isProtectedRoutePath('/vault'), true);
  assert.equal(isProtectedRoutePath('/u/priyadp'), false);
  assert.equal(isProtectedRoutePath('/'), false);
});

 test('wizard resume uses persisted completion and permits only optional skips', async()=>{
 const {getOnboardingStep}=await import('./onboarding-machine.ts');
 assert.equal(getOnboardingStep({}),0);
 assert.equal(getOnboardingStep({completedSteps:['craft'],skippedSteps:['languages']}),2);
 assert.equal(getOnboardingStep({completedSteps:['craft','languages','goals'],skippedSteps:['credits']}),4);
 assert.equal(getOnboardingStep({skippedSteps:['craft']}),0);
 });
