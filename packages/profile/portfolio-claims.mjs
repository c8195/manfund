import { randomUUID } from 'node:crypto';

/**
 * Portfolio items, city/work-mode availability search, and credential verification (MF-023..MF-025).
 */
export function createPortfolioAndClaims() {
  const items = new Map();
  const availabilities = new Map();
  const credentials = new Map();

  return {
    addPortfolioItem({ accountId, title, rightsDeclared = false, scanStatus = 'PENDING', previewAllowed = false }) {
      const item = {
        id: randomUUID(),
        accountId,
        title: String(title || ''),
        rightsDeclared: Boolean(rightsDeclared),
        scanStatus,
        previewAllowed: Boolean(previewAllowed),
      };
      items.set(item.id, item);
      return { ...item };
    },

    clearFlag({ itemId, reviewerId }) {
      if (!reviewerId) throw new Error('REVIEWER_REQUIRED');
      const item = items.get(itemId);
      if (!item) throw new Error('ITEM_NOT_FOUND');
      item.scanStatus = 'CLEAN';
      item.previewAllowed = true;
      return { ...item };
    },

    getReviewerPreviews(accountId) {
      return [...items.values()]
        .filter(i => i.accountId === accountId && i.rightsDeclared && i.scanStatus === 'CLEAN' && i.previewAllowed)
        .map(i => ({ ...i }));
    },

    isEligibleForApplication(accountId) {
      return this.getReviewerPreviews(accountId).length >= 1;
    },

    setAvailability({ accountId, city, workMode, timezone, intervals = [] }) {
      availabilities.set(accountId, {
        accountId,
        city: String(city || '').trim(),
        workMode,
        timezone: String(timezone || 'UTC'),
        intervals: intervals.map(iv => ({ start: iv.start, end: iv.end })),
      });
    },

    searchAvailability({ city, workMode, start, end }) {
      const out = [];
      for (const a of availabilities.values()) {
        if (city && a.city.toLowerCase() !== String(city).toLowerCase()) continue;
        if (workMode && a.workMode !== workMode) continue;
        const covers = a.intervals.some(iv => iv.start <= start && iv.end >= end);
        if (covers) {
          // Return match without leaking raw calendar intervals or home address
          out.push({ accountId: a.accountId, city: a.city, workMode: a.workMode });
        }
      }
      return out;
    },

    addCredential({ accountId, kind, label }) {
      const cred = {
        id: randomUUID(),
        accountId,
        kind: String(kind),
        label: String(label),
        tier: 'SELF_REPORTED',
        establishesIdentity: false,
        verifiedBy: null,
      };
      credentials.set(cred.id, cred);
      return { ...cred };
    },

    verifyCredential({ credentialId, officerId, establishesIdentity = false }) {
      if (!officerId) throw new Error('OFFICER_REQUIRED');
      const cred = credentials.get(credentialId);
      if (!cred) throw new Error('CREDENTIAL_NOT_FOUND');
      cred.tier = 'VERIFIED';
      cred.establishesIdentity = Boolean(establishesIdentity);
      cred.verifiedBy = officerId;
      return { ...cred };
    },

    satisfiesIdentityGate(accountId) {
      return [...credentials.values()].some(
        c => c.accountId === accountId && c.tier === 'VERIFIED' && c.establishesIdentity,
      );
    },
  };
}
