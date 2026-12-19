import { randomUUID } from 'node:crypto';

/**
 * Server-side interrupted draft store with owner scope and approved same-origin return paths (MF-007).
 * Never auto-replays submit actions after reauthentication.
 */
export function createDraftResumeStore({ sessions, clock = Date.now, allowedReturnPaths = [] } = {}) {
  if (typeof sessions?.authorize !== 'function') throw new Error('SESSION_MANAGER_REQUIRED');
  const allowed = new Set(allowedReturnPaths);
  const drafts = new Map();

  function assertSafeReturnPath(returnPath) {
    if (
      typeof returnPath !== 'string' ||
      !returnPath.startsWith('/') ||
      returnPath.startsWith('//') ||
      returnPath.includes('\\') ||
      !allowed.has(returnPath)
    ) {
      throw new Error('INVALID_RETURN_PATH');
    }
    return returnPath;
  }

  return {
    saveDraft({ draftId, token, step, title, payload, returnPath, pendingAction = null }) {
      const now = clock();
      const { accountId: ownerId } = sessions.authorize({ token, now });
      if (!ownerId || !step) throw new Error('INVALID_DRAFT');
      const safePath = assertSafeReturnPath(returnPath);
      const id = draftId || randomUUID();
      const existing = drafts.get(id);
      if (existing && existing.ownerId !== ownerId) throw new Error('DRAFT_NOT_FOUND');

      const record = {
        draftId: id,
        ownerId,
        step: String(step),
        title: String(title ?? ''),
        payload: structuredClone(payload ?? {}),
        returnPath: safePath,
        pendingAction,
        revision: existing ? existing.revision + 1 : 1,
        updatedAt: now,
      };
      drafts.set(id, record);
      return {
        draftId: record.draftId,
        ownerId: record.ownerId,
        step: record.step,
        revision: record.revision,
        returnPath: record.returnPath,
      };
    },

    resumeDraft({ token, draftId }) {
      const { accountId: requesterId } = sessions.authorize({ token, now: clock() });
      const record = drafts.get(draftId);
      if (!record || record.ownerId !== requesterId) {
        // Deliberately hide existence and title from non-owners
        throw new Error('DRAFT_NOT_FOUND');
      }
      return {
        draftId: record.draftId,
        step: record.step,
        title: record.title,
        payload: structuredClone(record.payload),
        returnPath: record.returnPath,
        revision: record.revision,
        autoReplaySubmit: false,
        requiresExplicitSubmit: record.pendingAction === 'submit',
      };
    },
  };
}
