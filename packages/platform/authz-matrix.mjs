/**
 * Multi-tenant deny-by-default authorization matrix policy (MF-177).
 * Covers: public, owner, applicant, peer, other_project, expired_member, officer, worker.
 */
export const actorTypes = [
  'public', 'owner', 'applicant', 'peer', 'other_project', 'expired_member', 'officer', 'worker',
];

export function authorizeResource({ actor, action, resource }) {
  if (!actor || !resource || !action) return false;
  if (actor.type === 'public' || actor.type === 'other_project' || actor.type === 'expired_member') {
    return false;
  }
  if (actor.expired === true) return false;
  if (actor.tenantId !== resource.tenantId) return false;
  if (actor.projectId !== resource.projectId) return false;
  if (actor.allowedObjectIds && !actor.allowedObjectIds.includes(resource.objectId)) return false;

  if (actor.type === 'owner') return action === 'read' || action === 'mutate';
  if (actor.type === 'applicant') return action === 'read' && resource.ownerActorId === actor.id;
  if (actor.type === 'peer') return action === 'read' && resource.visibility === 'project';
  if (actor.type === 'officer') return action === 'read' && resource.kind === 'evidence' && actor.assignedCaseId === resource.objectId;
  if (actor.type === 'worker') return action === 'read' && resource.kind === 'outbox_job';
  return false;
}
