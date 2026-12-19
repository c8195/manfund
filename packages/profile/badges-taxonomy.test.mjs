import assert from 'node:assert/strict';
import test from 'node:test';
import { createBadgesAndTaxonomy } from './badges-taxonomy.mjs';

const T0 = Date.parse('2026-12-19T05:00:00Z');
const ONE_DAY = 24 * 60 * 60 * 1000;

test('AT-MF-028 expiring org authority removes only representation badge while keeping personal proof, with zero payment guarantee', () => {
  const sys = createBadgesAndTaxonomy();
  sys.grantClaim({ accountId: 'u1', tier: 'PERSONAL_IDENTITY', issuer: 'idp_1', scope: 'self', expiresAt: T0 + 10 * ONE_DAY });
  sys.grantClaim({ accountId: 'u1', tier: 'ORG_REPRESENTATION', issuer: 'studio_1', scope: 'prod_A', expiresAt: T0 + ONE_DAY });

  const active = sys.getBadges('u1', T0 + 1000);
  assert.equal(active.length, 2);
  assert.ok(active.every(b => !/payment\s+guarantee/i.test(b.disclosure)));

  const afterOrgExpiry = sys.getBadges('u1', T0 + 2 * ONE_DAY);
  assert.deepEqual(afterOrgExpiry.map(b => b.tier), ['PERSONAL_IDENTITY']);
});

test('AT-MF-030 coordinator with course certificate can draft for assigned team, cannot publish without owner and project checks', () => {
  const sys = createBadgesAndTaxonomy();
  sys.assignCoordinator({ accountId: 'coord_1', projectId: 'proj_1', hasCertificate: true });
  assert.doesNotThrow(() => sys.draftRoleCall({ accountId: 'coord_1', projectId: 'proj_1' }));
  assert.throws(
    () => sys.publishRoleCall({ accountId: 'coord_1', projectId: 'proj_1', ownerApproved: false, projectVerified: true }),
    /OWNER_APPROVAL_REQUIRED/,
  );
  assert.throws(
    () => sys.publishRoleCall({ accountId: 'coord_1', projectId: 'proj_1', ownerApproved: true, projectVerified: false }),
    /PROJECT_VERIFICATION_REQUIRED/,
  );
  assert.doesNotThrow(() => sys.publishRoleCall({ accountId: 'coord_1', projectId: 'proj_1', ownerApproved: true, projectVerified: true }));
});

test('AT-MF-038 blocking a requester stops new contact reveals while preserving safety reporting route', () => {
  const sys = createBadgesAndTaxonomy();
  sys.blockAccount({ blockerId: 'creator_1', blockedId: 'req_1' });
  assert.throws(
    () => sys.assertCanRevealContact({ ownerId: 'creator_1', requesterId: 'req_1' }),
    /CONTACT_BLOCKED/,
  );
  assert.throws(
    () => sys.assertCanSendInvite({ fromId: 'req_1', toId: 'creator_1' }),
    /USER_BLOCKED/,
  );
  const report = sys.fileSafetyReport({ reporterId: 'creator_1', reportedId: 'req_1', reason: 'unwanted_contact' });
  assert.equal(report.accepted, true);
  assert.equal(report.route, '/safety/reports');
});

test('AT-MF-040 merging two sound specialties preserves historical application labels while mapping new filters', () => {
  const sys = createBadgesAndTaxonomy();
  sys.addTaxonomyNode({ id: 'sound_boom', label: 'Boom Operator', revision: 1 });
  sys.addTaxonomyNode({ id: 'sound_mixer', label: 'Production Sound Mixer', revision: 1 });
  sys.recordHistoricalApplication({ appId: 'app_1', nodeId: 'sound_boom', revision: 1 });

  sys.mergeTaxonomyNode({ fromId: 'sound_boom', intoId: 'sound_mixer', revision: 2 });

  // Historical submission still displays its original label
  assert.equal(sys.getHistoricalApplication('app_1').originalLabel, 'Boom Operator');
  // New filter by successor finds the mapped historical record
  assert.deepEqual(sys.filterApplicationsByNode('sound_mixer'), ['app_1']);
});
