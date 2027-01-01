import { createHash, randomBytes, randomUUID } from 'node:crypto';

function hashToken(token) {
  return createHash('sha256').update(String(token), 'utf8').digest('hex');
}

/**
 * Session rotation, per-device revocation, and account revocation epoch manager (MF-006).
 * Raw session tokens are never stored; only SHA-256 digests are retained.
 */
export function createSessionManager({ mfa, events } = {}) {
  const sessions = new Map();
  const inactive = new Set();
  const epochs = new Map();
  const revokedDevices = new Map();

  function epochOf(accountId) {
    return epochs.get(accountId) ?? 1;
  }

  function deviceKey(accountId, deviceId) {
    return `${accountId}\0${deviceId}`;
  }

  function createSession({ accountId, deviceId, elevated = false, proof, ttlMs = 60 * 60 * 1000, now = Date.now() }) {
    if (![accountId, deviceId].every(v => typeof v === 'string' && v.trim() && !v.includes('\0'))) throw new Error('INVALID_SESSION_BINDING');
    if (inactive.has(accountId)) throw new Error('ACCOUNT_INACTIVE');
    if (revokedDevices.has(deviceKey(accountId, deviceId))) throw new Error('DEVICE_REVOKED');
    if (!Number.isFinite(now + ttlMs) || ttlMs <= 0) throw new Error('INVALID_SESSION_TIME');
    const token = randomBytes(24).toString('base64url');
    const record = {
      sessionId: randomUUID(),
      accountId,
      deviceId,
      elevated,
      epoch: epochOf(accountId),
      proof,
      tokenHash: hashToken(token),
      expiresAt: now + ttlMs,
      rotatedAt: null,
      revokedAt: null,
    };
    for (const prior of sessions.values()) {
      if (prior.accountId === accountId && prior.deviceId === deviceId && prior.rotatedAt === null &&
          prior.epoch === record.epoch && prior.revokedAt === null) prior.rotatedAt = now;
    }
    sessions.set(record.tokenHash, record);
    return {
      sessionId: record.sessionId,
      token,
      accountId,
      deviceId,
      elevated,
      epoch: record.epoch,
      expiresAt: record.expiresAt,
    };
  }

  return {
    rotateDevice({ token, deviceId, now = Date.now() }) {
      const { accountId } = this.authorize({ token, now });
      const session = this.signIn({ accountId, deviceId, now });
      sessions.get(hashToken(token)).rotatedAt = now;
      return session;
    },

    setActive(accountId, active) {
      if (active) inactive.delete(accountId);
      else {
        inactive.add(accountId);
        epochs.set(accountId, epochOf(accountId) + 1);
      }
    },

    signIn({ accountId, deviceId, ttlMs = 60 * 60 * 1000, now = Date.now() }) {
      const session = createSession({ accountId, deviceId, elevated: false, ttlMs, now });
      events?.record({ accountId, type: 'login.succeeded', now });
      return session;
    },

    authorize({ token, now = Date.now() }) {
      const record = sessions.get(hashToken(token));
      if (!record || record.rotatedAt !== null) throw new Error('SESSION_ROTATED_OR_INVALID');
      if (record.epoch < epochOf(record.accountId)) throw new Error('SESSION_EPOCH_REVOKED');
      if (record.revokedAt !== null || revokedDevices.has(deviceKey(record.accountId, record.deviceId))) {
        throw new Error('DEVICE_REVOKED');
      }
      if (record.proof) mfa.requireElevated({ ...record.proof, now });
      if (!Number.isFinite(now) || !Number.isFinite(record.expiresAt) || now >= record.expiresAt) throw new Error('SESSION_EXPIRED');
      return {
        sessionId: record.sessionId,
        accountId: record.accountId,
        deviceId: record.deviceId,
        elevated: record.elevated,
        epoch: record.epoch,
      };
    },

    elevate({ token, assertionId, ttlMs = 15 * 60 * 1000, now = Date.now() }) {
      const current = this.authorize({ token, now });
      if (!mfa || !assertionId) throw new Error('MFA_REQUIRED');
      const proof = { accountId: current.accountId, sessionId: current.sessionId, assertionId, action: 'privilege.change' };
      mfa.requireElevated({ ...proof, now });
      return createSession({
        accountId: current.accountId,
        deviceId: current.deviceId,
        elevated: true, proof,
        ttlMs,
        now,
      });
    },

    revokeSession({ accountId, sessionId, now = Date.now() }) {
      events?.record({ accountId, type: 'session.revoked', now });
      for (const record of sessions.values()) {
        if (record.accountId === accountId && record.sessionId === sessionId && record.revokedAt === null) {
          record.revokedAt = now;
        }
      }
    },

    revokeDevice({ accountId, deviceId, now = Date.now() }) {
      events?.record({ accountId, type: 'session.revoked', now });
      revokedDevices.set(deviceKey(accountId, deviceId), now);
      for (const record of sessions.values()) {
        if (record.accountId === accountId && record.deviceId === deviceId && record.revokedAt === null) {
          record.revokedAt = now;
        }
      }
    },

    recoverAccount({ accountId, deviceId, ttlMs = 60 * 60 * 1000, now = Date.now() }) {
      if (inactive.has(accountId)) throw new Error('ACCOUNT_INACTIVE');
      if (!accountId || !deviceId || !Number.isFinite(now + ttlMs) || ttlMs <= 0) throw new Error('INVALID_SESSION_BINDING');
      events?.record({ accountId, type: 'account.recovered', now });
      const nextEpoch = epochOf(accountId) + 1;
      epochs.set(accountId, nextEpoch);
      for (const record of sessions.values()) {
        if (record.accountId === accountId && record.revokedAt === null) {
          record.revokedAt = now;
        }
      }
      revokedDevices.delete(deviceKey(accountId, deviceId));
      const session = createSession({ accountId, deviceId, elevated: false, ttlMs, now });
      events?.record({ accountId, type: 'login.succeeded', now });
      return session;
    },
  };
}
