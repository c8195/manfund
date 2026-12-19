import test from 'node:test';
import assert from 'node:assert/strict';
import { actorTypes, authorizeResource } from './authz-matrix.mjs';

test('AT-MF-177 swapping tenant, project, or object ID denies across all actor types without mutation', () => {
  const resource = {
    tenantId: 't_1', projectId: 'p_1', objectId: 'obj_1',
    ownerActorId: 'u_app', visibility: 'project', kind: 'application',
  };
  let mutated = 0;
  const attempt = (actor, action, target) => {
    const allowed = authorizeResource({ actor, action, resource: target });
    if (allowed && action === 'mutate') mutated += 1;
    return allowed;
  };

  const actors = [
    { type: 'public', id: 'anon', tenantId: 't_1', projectId: 'p_1' },
    { type: 'owner', id: 'u_owner', tenantId: 't_1', projectId: 'p_1', allowedObjectIds: ['obj_1'] },
    { type: 'applicant', id: 'u_app', tenantId: 't_1', projectId: 'p_1', allowedObjectIds: ['obj_1'] },
    { type: 'peer', id: 'u_peer', tenantId: 't_1', projectId: 'p_1', allowedObjectIds: ['obj_1'] },
    { type: 'other_project', id: 'u_other', tenantId: 't_1', projectId: 'p_2', allowedObjectIds: ['obj_1'] },
    { type: 'expired_member', id: 'u_exp', tenantId: 't_1', projectId: 'p_1', expired: true, allowedObjectIds: ['obj_1'] },
    { type: 'officer', id: 'u_off', tenantId: 't_1', projectId: 'p_1', assignedCaseId: 'case_9' },
    { type: 'worker', id: 'u_wrk', tenantId: 't_1', projectId: 'p_1' },
  ];
  assert.deepEqual(actors.map(a => a.type), actorTypes);

  // Valid owner mutation works once
  assert.equal(attempt(actors[1], 'mutate', resource), true);
  assert.equal(mutated, 1);

  // Independent tenant / project / object swaps ALL deny on read and mutate
  for (const actor of actors) {
    for (const swap of [
      { ...resource, tenantId: 't_OTHER' },
      { ...resource, projectId: 'p_OTHER' },
      { ...resource, objectId: 'obj_OTHER' },
    ]) {
      assert.equal(attempt(actor, 'read', swap), false);
      assert.equal(attempt(actor, 'mutate', swap), false);
    }
  }
  assert.equal(mutated, 1);
  // Worker cannot mutate business state; applicant cannot mutate; officer cannot read non-evidence
  assert.equal(attempt(actors[7], 'mutate', resource), false);
  assert.equal(attempt(actors[2], 'mutate', resource), false);
  assert.equal(attempt(actors[6], 'read', resource), false);
});
