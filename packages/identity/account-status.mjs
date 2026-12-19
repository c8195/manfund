/**
 * Account lifecycle state policy separating user pause from trust suspension (MF-014).
 * Reinstatement from trust suspension requires an explicit recorded decision.
 */
export function createAccountStatusPolicy({ sessions } = {}) {
  const accounts = new Map();

  function requireAccount(accountId) {
    const account = accounts.get(accountId);
    if (!account) throw new Error('ACCOUNT_NOT_FOUND');
    return account;
  }

  return {
    registerPublisher({ accountId, listingIds = [] }) {
      if (!accountId || accounts.has(accountId)) throw new Error('ACCOUNT_EXISTS');
      const account = {
        accountId,
        status: 'ACTIVE',
        sessionsAllowed: true,
        appealCaseId: null,
        listingIds: [...listingIds],
        decisions: [],
      };
      accounts.set(accountId, account);
      return structuredClone(account);
    },

    suspend({ accountId, reason, appealCaseId, now = Date.now() }) {
      const account = requireAccount(accountId);
      account.status = 'TRUST_SUSPENDED';
      sessions?.setActive(accountId, false);
      account.sessionsAllowed = false;
      account.appealCaseId = appealCaseId ? String(appealCaseId) : null;
      account.decisions.push({ action: 'SUSPEND', reason: String(reason ?? 'trust_review'), at: now });
      return structuredClone(account);
    },

    pauseByUser({ accountId, now = Date.now() }) {
      const account = requireAccount(accountId);
      if (account.status === 'TRUST_SUSPENDED') throw new Error('CANNOT_SELF_PAUSE_SUSPENDED');
      account.status = 'USER_PAUSED';
      sessions?.setActive(accountId, false);
      account.sessionsAllowed = false;
      account.appealCaseId = null;
      account.decisions.push({ action: 'USER_PAUSE', at: now });
      return structuredClone(account);
    },

    reinstate({ accountId, decisionId, reviewerId, now = Date.now() }) {
      const account = requireAccount(accountId);
      if (!decisionId || !reviewerId) throw new Error('DECISION_REQUIRED');
      account.status = 'ACTIVE';
      sessions?.setActive(accountId, true);
      account.sessionsAllowed = true;
      account.appealCaseId = null;
      account.decisions.push({ action: 'REINSTATE', decisionId, reviewerId, at: now });
      return structuredClone(account);
    },

    getVisibleListings() {
      const visible = [];
      for (const account of accounts.values()) {
        if (account.status === 'ACTIVE') visible.push(...account.listingIds);
      }
      return visible;
    },

    assertCanPublish(accountId) {
      const account = requireAccount(accountId);
      if (account.status === 'TRUST_SUSPENDED') throw new Error('ACCOUNT_SUSPENDED');
      if (account.status !== 'ACTIVE') throw new Error('ACCOUNT_NOT_ACTIVE');
      return true;
    },
  };
}
