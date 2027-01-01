import { createHash, randomBytes, randomUUID } from 'node:crypto';

function hashRefreshToken(token) {
  return createHash('sha256').update(String(token), 'utf8').digest('hex');
}

function createInMemoryRefreshStore() {
  const families = new Map();
  const tokens = new Map();

  return {
    saveFamily(family) {
      families.set(family.familyId, { ...family });
    },
    getFamily(familyId) {
      const f = families.get(familyId);
      return f ? { ...f } : null;
    },
    saveToken(record) {
      tokens.set(record.tokenHash, { ...record });
    },
    getTokenByHash(tokenHash) {
      const r = tokens.get(tokenHash);
      return r ? { ...r } : null;
    },
    markTokenReplaced(tokenHash, replacedByHash) {
      const r = tokens.get(tokenHash);
      if (r) {
        r.replacedByHash = replacedByHash;
      }
    },
    updateFamilyGeneration(familyId, generation) {
      const f = families.get(familyId);
      if (f) {
        f.currentGeneration = generation;
      }
    },
    revokeFamily({ familyId, reason, now }) {
      const f = families.get(familyId);
      if (!f || f.revokedAt !== null) return false;
      f.revokedAt = now;
      f.revokedReason = reason;
      return true;
    },
    revokeAccountFamilies({ accountId, reason, now }) {
      let count = 0;
      for (const f of families.values()) {
        if (f.accountId === accountId && f.revokedAt === null) {
          f.revokedAt = now;
          f.revokedReason = reason;
          count += 1;
        }
      }
      return count;
    },
  };
}

/**
 * Rotating refresh-token family manager with SHA-256 token digests and
 * automatic family revocation on token reuse (#63).
 */
export function createRefreshTokenManager({
  store = createInMemoryRefreshStore(),
  refreshTtlMs = 7 * 24 * 60 * 60 * 1000,
  events,
} = {}) {
  if (!Number.isFinite(refreshTtlMs) || refreshTtlMs <= 0) {
    throw new Error('INVALID_REFRESH_TTL');
  }

  return {
    issueFamily({ accountId, deviceId, now = Date.now() }) {
      if (![accountId, deviceId].every(v => typeof v === 'string' && v.trim() && !v.includes('\0'))) {
        throw new Error('INVALID_REFRESH_BINDING');
      }
      if (!Number.isFinite(now)) {
        throw new Error('INVALID_REFRESH_TIME');
      }
      const familyId = randomUUID();
      const refreshToken = randomBytes(32).toString('base64url');
      const tokenHash = hashRefreshToken(refreshToken);
      const expiresAt = now + refreshTtlMs;

      store.saveFamily({
        familyId,
        accountId,
        deviceId,
        createdAt: now,
        revokedAt: null,
        revokedReason: null,
        currentGeneration: 1,
      });
      store.saveToken({
        tokenHash,
        familyId,
        accountId,
        deviceId,
        generation: 1,
        issuedAt: now,
        expiresAt,
        replacedByHash: null,
      });

      return {
        familyId,
        accountId,
        deviceId,
        refreshToken,
        generation: 1,
        expiresAt,
      };
    },

    rotate({ refreshToken, now = Date.now() }) {
      if (typeof refreshToken !== 'string' || !refreshToken.trim()) {
        throw new Error('REFRESH_TOKEN_INVALID');
      }
      const tokenHash = hashRefreshToken(refreshToken);
      const record = store.getTokenByHash(tokenHash);
      if (!record) {
        throw new Error('REFRESH_TOKEN_INVALID');
      }
      const family = store.getFamily(record.familyId);
      if (!family || family.revokedAt !== null) {
        throw new Error('REFRESH_FAMILY_REVOKED');
      }
      if (record.replacedByHash !== null) {
        store.revokeFamily({ familyId: family.familyId, reason: 'REUSE_DETECTED', now });
        events?.record({
          accountId: family.accountId,
          familyId: family.familyId,
          type: 'refresh_token.reuse_detected',
          now,
        });
        throw new Error('REFRESH_TOKEN_REUSED');
      }
      if (!Number.isFinite(now) || !Number.isFinite(record.expiresAt) || now >= record.expiresAt) {
        throw new Error('REFRESH_TOKEN_EXPIRED');
      }

      const nextToken = randomBytes(32).toString('base64url');
      const nextHash = hashRefreshToken(nextToken);
      const nextGeneration = record.generation + 1;
      const expiresAt = now + refreshTtlMs;

      store.markTokenReplaced(tokenHash, nextHash);
      store.updateFamilyGeneration?.(family.familyId, nextGeneration);
      store.saveToken({
        tokenHash: nextHash,
        familyId: family.familyId,
        accountId: family.accountId,
        deviceId: family.deviceId,
        generation: nextGeneration,
        issuedAt: now,
        expiresAt,
        replacedByHash: null,
      });

      return {
        familyId: family.familyId,
        accountId: family.accountId,
        deviceId: family.deviceId,
        generation: nextGeneration,
        refreshToken: nextToken,
        expiresAt,
      };
    },

    revokeFamily({ familyId, reason = 'REVOKED', now = Date.now() }) {
      if (typeof familyId !== 'string' || !familyId.trim()) {
        throw new Error('INVALID_REFRESH_FAMILY');
      }
      return store.revokeFamily({ familyId, reason, now });
    },

    revokeAccountFamilies({ accountId, reason = 'ACCOUNT_REVOKED', now = Date.now() }) {
      if (typeof accountId !== 'string' || !accountId.trim()) {
        throw new Error('INVALID_REFRESH_BINDING');
      }
      return store.revokeAccountFamilies({ accountId, reason, now });
    },

    getFamily(familyId) {
      return store.getFamily(familyId);
    },
  };
}
