import { randomUUID } from 'node:crypto';

const BADGE_DISCLOSURES = {
  PERSONAL_IDENTITY: 'Establishes identity check only. Not an endorsement or financial promise.',
  ORG_REPRESENTATION: 'Establishes time-bounded organizational authority only. Not an endorsement or financial promise.',
};

/**
 * Badge tiers, coordinator delegation, personal safety blocks, and versioned taxonomy (MF-028, 030, 038, 040).
 */
export function createBadgesAndTaxonomy() {
  const claims = [];
  const coordinators = new Map();
  const blocks = new Set();
  const nodes = new Map();
  const successorMap = new Map();
  const historicalApps = new Map();

  function blockKey(a, b) {
    return `${a}\0${b}`;
  }

  function resolveSuccessor(nodeId) {
    let cur = nodeId;
    const seen = new Set();
    while (successorMap.has(cur) && !seen.has(cur)) {
      seen.add(cur);
      cur = successorMap.get(cur);
    }
    return cur;
  }

  return {
    grantClaim({ accountId, tier, issuer, scope, expiresAt }) {
      const claim = {
        id: randomUUID(),
        accountId,
        tier,
        issuer,
        scope,
        expiresAt,
        disclosure: BADGE_DISCLOSURES[tier] ?? 'Verified claim only.',
      };
      claims.push(claim);
      return claim;
    },

    getBadges(accountId, now = Date.now()) {
      return claims
        .filter(c => c.accountId === accountId && c.expiresAt > now)
        .map(c => ({ tier: c.tier, issuer: c.issuer, scope: c.scope, disclosure: c.disclosure }));
    },

    assignCoordinator({ accountId, projectId, hasCertificate = false }) {
      coordinators.set(`${accountId}\0${projectId}`, { accountId, projectId, hasCertificate: Boolean(hasCertificate) });
    },

    draftRoleCall({ accountId, projectId }) {
      if (!coordinators.has(`${accountId}\0${projectId}`)) throw new Error('NOT_ASSIGNED_COORDINATOR');
      return { status: 'DRAFT', projectId };
    },

    publishRoleCall({ accountId, projectId, ownerApproved = false, projectVerified = false }) {
      if (!coordinators.has(`${accountId}\0${projectId}`)) throw new Error('NOT_ASSIGNED_COORDINATOR');
      if (!ownerApproved) throw new Error('OWNER_APPROVAL_REQUIRED');
      if (!projectVerified) throw new Error('PROJECT_VERIFICATION_REQUIRED');
      return { status: 'PUBLISHED', projectId };
    },

    blockAccount({ blockerId, blockedId }) {
      blocks.add(blockKey(blockerId, blockedId));
    },

    assertCanRevealContact({ ownerId, requesterId }) {
      if (blocks.has(blockKey(ownerId, requesterId)) || blocks.has(blockKey(requesterId, ownerId))) {
        throw new Error('CONTACT_BLOCKED');
      }
      return true;
    },

    assertCanSendInvite({ fromId, toId }) {
      if (blocks.has(blockKey(toId, fromId)) || blocks.has(blockKey(fromId, toId))) {
        throw new Error('USER_BLOCKED');
      }
      return true;
    },

    fileSafetyReport({ reporterId, reportedId, reason }) {
      // Safety reports remain available even when a block exists
      return {
        id: randomUUID(),
        reporterId,
        reportedId,
        reason: String(reason || 'safety_concern'),
        accepted: true,
        route: '/safety/reports',
      };
    },

    addTaxonomyNode({ id, label, revision = 1 }) {
      nodes.set(id, { id, label: String(label), revision, retired: false });
    },

    recordHistoricalApplication({ appId, nodeId, revision }) {
      const node = nodes.get(nodeId);
      if (!node) throw new Error('NODE_NOT_FOUND');
      historicalApps.set(appId, { appId, nodeId, originalLabel: node.label, revision });
    },

    mergeTaxonomyNode({ fromId, intoId, revision }) {
      const from = nodes.get(fromId);
      const into = nodes.get(intoId);
      if (!from || !into) throw new Error('NODE_NOT_FOUND');
      from.retired = true;
      from.revision = revision;
      successorMap.set(fromId, intoId);
    },

    getHistoricalApplication(appId) {
      return historicalApps.get(appId) ?? null;
    },

    filterApplicationsByNode(nodeId) {
      const target = resolveSuccessor(nodeId);
      const matched = [];
      for (const app of historicalApps.values()) {
        if (resolveSuccessor(app.nodeId) === target) matched.push(app.appId);
      }
      return matched;
    },
  };
}
