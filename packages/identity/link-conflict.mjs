/**
 * Race-safe external identity linker with serialized conflict protection (MF-018).
 * Only one mapping survives; losing requests enter recovery with zero owner disclosure.
 */
export function createConflictSafeLinker() {
  const mappings = new Map();
  const locks = new Map();

  async function withLock(key, fn) {
    const prev = locks.get(key) ?? Promise.resolve();
    let release;
    const gate = new Promise(resolve => {
      release = resolve;
    });
    const tail = prev.then(() => gate);
    locks.set(key, tail);
    await prev;
    try {
      return await fn();
    } finally {
      release();
      if (locks.get(key) === tail) locks.delete(key);
    }
  }

  return {
    async link({ accountId, issuer, subject }) {
      if (![accountId, issuer, subject].every(v => typeof v === 'string' && v.trim() && !v.includes('\0'))) throw new Error('INVALID_LINK_REQUEST');
      const key = `${issuer}\0${subject}`;
      return withLock(key, async () => {
        // Yield once to ensure concurrent callers truly contend on the lock
        await Promise.resolve();
        if (mappings.has(key)) {
          return {
            status: 'CONFLICT_RECOVERY_REQUIRED',
            recoveryRequired: true,
            message: 'Unable to link this external identity. Please start account recovery.',
          };
        }
        mappings.set(key, accountId);
        return {
          status: 'LINKED',
          accountId,
          issuer,
          subject,
        };
      });
    },

    ownerOf(issuer, subject) {
      return mappings.get(`${issuer}\0${subject}`) ?? null;
    },
  };
}
