import assert from 'node:assert/strict';
import test from 'node:test';
import { createOnboardingWizard } from './onboarding.mjs';

test('AT-MF-011 sound trainee skips credits, resumes on phone with craft persisted, and gains zero staff capabilities', () => {
  const wizard = createOnboardingWizard();
  wizard.saveStep({ accountId: 'trainee_1', step: 'craft', data: { craftId: 'sound-recordist' } });
  wizard.saveStep({ accountId: 'trainee_1', step: 'languages', data: { languages: ['te', 'en'] } });
  wizard.skipStep({ accountId: 'trainee_1', step: 'credits' });

  const resumed = wizard.resume({ accountId: 'trainee_1', device: 'phone' });
  assert.equal(resumed.craftId, 'sound-recordist');
  assert.deepEqual(resumed.languages, ['te', 'en']);
  assert.ok(resumed.skippedSteps.includes('credits'));
  assert.deepEqual(resumed.capabilities, []);
  assert.equal(resumed.isStaff, false);

  // Attempting to inject staff capability in step payload is ignored/denied
  assert.throws(
    () => wizard.saveStep({ accountId: 'trainee_1', step: 'goals', data: { goals: ['assistant'], isStaff: true, role: 'ADMIN' } }),
    /PRIVILEGE_ESCALATION_DENIED/,
  );
});

test('optional language and goal skips survive resume without granting authority',()=>{
 const wizard=createOnboardingWizard();
 wizard.saveStep({accountId:'optional-fixture',step:'craft',data:{craftId:'sound'}});
 wizard.skipStep({accountId:'optional-fixture',step:'languages'});
 wizard.skipStep({accountId:'optional-fixture',step:'goals'});
 const resumed=wizard.resume({accountId:'optional-fixture'});
 assert.deepEqual(resumed.skippedSteps,['languages','goals']);
 assert.deepEqual(resumed.languages,[]);
 assert.deepEqual(resumed.capabilities,[]);
 assert.throws(()=>wizard.skipStep({accountId:'optional-fixture',step:'craft'}),/STEP_NOT_SKIPPABLE/);
});
