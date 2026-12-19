const HANDLE_PATTERN = /^[a-z0-9](?:[a-z0-9_.-]{1,28}[a-z0-9])$/;
const RESERVED = new Set(['admin', 'support', 'staff', 'root', 'system', 'manfund', 'vault', 'trust', 'moderator']);

/**
 * Canonicalizes a username/handle and rejects reserved or ambiguous patterns (MF-008).
 */
export function normalizeHandle(raw) {
  if (typeof raw !== 'string') throw new Error('INVALID_HANDLE');
  const canonical = raw.trim().toLowerCase();
  if (!HANDLE_PATTERN.test(canonical) || /([._-])\1/.test(canonical)) {
    throw new Error('INVALID_HANDLE');
  }
  if (RESERVED.has(canonical)) throw new Error('RESERVED_HANDLE');
  return canonical;
}

/**
 * Race-safe canonical handle registry with configurable rename cooldown and retired aliases (MF-008).
 */
export function createHandleRegistry({ cooldownMs = 30 * 24 * 60 * 60 * 1000 } = {}) {
  const activeByHandle = new Map();
  const byAccount = new Map();
  const retired = new Set();
  const locks = new Map();

  async function withLock(key, fn) {
    const prev = locks.get(key) ?? Promise.resolve();
    let release;
    const gate = new Promise(resolve => {
      release = resolve;
    });
    locks.set(key, prev.then(() => gate));
    await prev;
    try {
      return await fn();
    } finally {
      release();
    }
  }

  return {
    async reserve({ accountId, handle, now = Date.now() }) {
      if (!accountId) throw new Error('ACCOUNT_REQUIRED');
      const canonical = normalizeHandle(handle);
      return withLock(canonical, async () => {
        await Promise.resolve();
        if (retired.has(canonical)) {
          return { status: 'HANDLE_RETIRED', handle: canonical };
        }
        if (activeByHandle.has(canonical)) {
          return { status: 'HANDLE_TAKEN', handle: canonical };
        }
        if (byAccount.has(accountId)) {
          throw new Error('ACCOUNT_ALREADY_HAS_HANDLE');
        }
        const record = { accountId, handle: canonical, lastRenamedAt: now };
        activeByHandle.set(canonical, record);
        byAccount.set(accountId, record);
        return { status: 'RESERVED', ...record };
      });
    },

    rename({ accountId, newHandle, now = Date.now() }) {
      const current = byAccount.get(accountId);
      if (!current) throw new Error('HANDLE_NOT_FOUND');
      const canonical = normalizeHandle(newHandle);
      if (canonical === current.handle) throw new Error('HANDLE_UNCHANGED');
      if (now - current.lastRenamedAt < cooldownMs) {
        throw new Error('RENAME_COOLDOWN_ACTIVE');
      }
      if (retired.has(canonical) || activeByHandle.has(canonical)) {
        throw new Error('HANDLE_UNAVAILABLE');
      }
      // Retire previous alias to prevent ambiguous impersonation
      activeByHandle.delete(current.handle);
      retired.add(current.handle);

      const updated = { accountId, handle: canonical, lastRenamedAt: now };
      activeByHandle.set(canonical, updated);
      byAccount.set(accountId, updated);
      return { ...updated };
    },

    ownerOf(handle) {
      return activeByHandle.get(normalizeHandle(handle))?.accountId ?? null;
    },
  };
}
