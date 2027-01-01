/**
 * Clean-room 23-bit RBAC permission bitmask & non-escalation validator.
 * Mirrors Mastodon UserRole bitmask semantics without copying any Ruby code.
 */

export const PERMISSION_FLAGS = Object.freeze({
  administrator: 1 << 0,
  view_devops: 1 << 1,
  view_audit_log: 1 << 2,
  view_dashboard: 1 << 3,
  manage_reports: 1 << 4,
  manage_federation: 1 << 5,
  manage_settings: 1 << 6,
  manage_blocks: 1 << 7,
  manage_taxonomies: 1 << 8,
  manage_appeals: 1 << 9,
  manage_users: 1 << 10,
  manage_invites: 1 << 11,
  manage_rules: 1 << 12,
  manage_announcements: 1 << 13,
  manage_custom_emojis: 1 << 14,
  manage_webhooks: 1 << 15,
  invite_users: 1 << 16,
  manage_roles: 1 << 17,
  manage_user_access: 1 << 18,
  delete_user_data: 1 << 19,
  view_feeds: 1 << 20,
  invite_bypass_approval: 1 << 21,
  manage_email_subscriptions: 1 << 22,
});

export const PERMISSION_KEYS = Object.freeze(Object.keys(PERMISSION_FLAGS));

export const ALL_23_FLAGS = Object.values(PERMISSION_FLAGS).reduce((acc, bit) => acc | bit, 0);

export const SAFE_CREATOR_DEFAULT_MASK =
  PERMISSION_FLAGS.invite_users | PERMISSION_FLAGS.invite_bypass_approval;

export const MAX_POSITION = 2147483647;
export const NOBODY_POSITION = -1;

export const PERMISSION_CATEGORIES = Object.freeze({
  invites: Object.freeze(['invite_users', 'invite_bypass_approval']),
  email: Object.freeze(['manage_email_subscriptions']),
  moderation: Object.freeze([
    'view_dashboard',
    'view_audit_log',
    'manage_users',
    'manage_user_access',
    'delete_user_data',
    'manage_reports',
    'manage_appeals',
    'manage_federation',
    'manage_blocks',
    'manage_taxonomies',
    'manage_invites',
    'view_feeds',
  ]),
  administration: Object.freeze([
    'manage_settings',
    'manage_rules',
    'manage_roles',
    'manage_webhooks',
    'manage_custom_emojis',
    'manage_announcements',
  ]),
  devops: Object.freeze(['view_devops']),
  special: Object.freeze(['administrator']),
});

export function normalizePermissionsMask(mask) {
  if (typeof mask === 'bigint') {
    if (mask < 0n || mask > BigInt(ALL_23_FLAGS)) {
      throw new Error('INVALID_PERMISSION_MASK');
    }
    return Number(mask);
  }
  if (typeof mask === 'string') {
    if (!/^\d+$/.test(mask)) throw new Error('INVALID_PERMISSION_MASK');
    const parsed = Number(mask);
    if (!Number.isSafeInteger(parsed) || parsed < 0 || parsed > ALL_23_FLAGS) {
      throw new Error('INVALID_PERMISSION_MASK');
    }
    return parsed;
  }
  if (typeof mask === 'number') {
    if (!Number.isInteger(mask) || mask < 0 || mask > ALL_23_FLAGS) {
      throw new Error('INVALID_PERMISSION_MASK');
    }
    return mask;
  }
  throw new Error('INVALID_PERMISSION_MASK');
}

export function encodePermissionsMask(keys) {
  if (!Array.isArray(keys)) throw new Error('INVALID_PERMISSION_KEYS');
  let mask = 0;
  for (const key of keys) {
    if (typeof key !== 'string' || !Object.hasOwn(PERMISSION_FLAGS, key)) {
      throw new Error(`UNKNOWN_PERMISSION_FLAG:${String(key)}`);
    }
    mask |= PERMISSION_FLAGS[key];
  }
  return mask;
}

export function decodePermissionsMask(mask) {
  const normalized = normalizePermissionsMask(mask);
  const keys = [];
  for (const key of PERMISSION_KEYS) {
    const bit = PERMISSION_FLAGS[key];
    if ((normalized & bit) === bit) {
      keys.push(key);
    }
  }
  return keys;
}

export function hasPermission(mask, key) {
  if (typeof key !== 'string' || !Object.hasOwn(PERMISSION_FLAGS, key)) {
    throw new Error(`UNKNOWN_PERMISSION_FLAG:${String(key)}`);
  }
  const normalized = normalizePermissionsMask(mask);
  if ((normalized & PERMISSION_FLAGS.administrator) === PERMISSION_FLAGS.administrator) {
    return true;
  }
  const bit = PERMISSION_FLAGS[key];
  return (normalized & bit) === bit;
}

export function mergeRoleMasks(masks, baseMask = 0) {
  let merged = normalizePermissionsMask(baseMask);
  if (Array.isArray(masks)) {
    for (const m of masks) {
      merged |= normalizePermissionsMask(m);
    }
  }
  if ((merged & PERMISSION_FLAGS.administrator) === PERMISSION_FLAGS.administrator) {
    return ALL_23_FLAGS;
  }
  return merged & ALL_23_FLAGS;
}

/**
 * Validates role creation/update against privilege escalation, creator_default safeguards,
 * own-role edition locks, governance root bootstrap authority, and require_2fa enforcement.
 */
export function validateRoleMutation({
  actorMask = 0,
  actorPosition = NOBODY_POSITION,
  actorRoleId = null,
  actorSlug = null,
  actorHas2fa = false,
  actorRequires2fa = false,
  isGovernanceRoot = false,
  targetRole,
  existingTargetRole = null,
} = {}) {
  if (!targetRole || typeof targetRole !== 'object') {
    return { ok: false, reason: 'INVALID_TARGET_ROLE' };
  }

  let targetMask;
  try {
    if (Array.isArray(targetRole.permissions)) {
      targetMask = encodePermissionsMask(targetRole.permissions);
    } else if (targetRole.permissionMask !== undefined || targetRole.permission_mask !== undefined) {
      targetMask = normalizePermissionsMask(targetRole.permissionMask ?? targetRole.permission_mask);
    } else if (targetRole.mask !== undefined) {
      targetMask = normalizePermissionsMask(targetRole.mask);
    } else if (existingTargetRole) {
      targetMask = normalizePermissionsMask(
        existingTargetRole.permissionMask ?? existingTargetRole.permission_mask ?? existingTargetRole.mask ?? 0,
      );
    } else {
      targetMask = 0;
    }
  } catch (err) {
    return { ok: false, reason: err?.message || 'INVALID_PERMISSION_MASK' };
  }

  const rawPos = targetRole.position ?? existingTargetRole?.position ?? 0;
  if (!Number.isInteger(rawPos) || rawPos < NOBODY_POSITION || rawPos > MAX_POSITION) {
    return { ok: false, reason: 'INVALID_ROLE_POSITION' };
  }

  const targetRequire2fa = Boolean(
    targetRole.require2fa ?? targetRole.require_2fa ?? existingTargetRole?.require2fa ?? existingTargetRole?.require_2fa ?? false,
  );
  const existingRequire2fa = Boolean(existingTargetRole?.require2fa ?? existingTargetRole?.require_2fa ?? false);

  // Enforce 2FA when actor's role or target role (current or requested) mandates 2FA
  if ((actorRequires2fa || targetRequire2fa || existingRequire2fa) && !actorHas2fa) {
    return { ok: false, reason: 'MFA_REQUIRED' };
  }

  const slug = targetRole.slug ?? existingTargetRole?.slug ?? '';
  const isCreatorDefault = slug === 'creator_default' || targetRole.isCreatorDefault === true;

  if (isCreatorDefault) {
    if ((targetMask & SAFE_CREATOR_DEFAULT_MASK) !== targetMask) {
      return { ok: false, reason: 'DANGEROUS_DEFAULT_PERMISSIONS' };
    }
    if (rawPos > NOBODY_POSITION && rawPos !== 0) {
      return { ok: false, reason: 'CREATOR_DEFAULT_POSITION_LOCKED' };
    }
  }

  let effectiveActorMask;
  let effectiveActorPosition;
  if (isGovernanceRoot) {
    effectiveActorMask = ALL_23_FLAGS;
    effectiveActorPosition = MAX_POSITION;
  } else {
    try {
      const normalizedActor = normalizePermissionsMask(actorMask);
      effectiveActorMask = hasPermission(normalizedActor, 'administrator') ? ALL_23_FLAGS : normalizedActor;
    } catch {
      return { ok: false, reason: 'INVALID_ACTOR_MASK' };
    }
    effectiveActorPosition = actorPosition;
  }

  const editingOwnRole =
    !isGovernanceRoot &&
    ((actorRoleId != null && targetRole.id != null && targetRole.id === actorRoleId) ||
      (actorSlug != null && slug !== '' && slug === actorSlug));

  if (editingOwnRole) {
    const existingMask = existingTargetRole
      ? normalizePermissionsMask(
          existingTargetRole.permissionMask ?? existingTargetRole.permission_mask ?? existingTargetRole.mask ?? 0,
        )
      : null;
    if (existingMask === null || targetMask !== existingMask) {
      return { ok: false, reason: 'OWN_ROLE_MODIFICATION_FORBIDDEN' };
    }
    const existingPos = existingTargetRole?.position;
    if (existingPos === undefined || rawPos !== existingPos) {
      return { ok: false, reason: 'OWN_ROLE_MODIFICATION_FORBIDDEN' };
    }
    if (targetRequire2fa !== existingRequire2fa && !hasPermission(effectiveActorMask, 'administrator')) {
      return { ok: false, reason: 'OWN_ROLE_MODIFICATION_FORBIDDEN' };
    }
  }

  if (!isGovernanceRoot) {
    if ((effectiveActorMask & targetMask) !== targetMask) {
      return { ok: false, reason: 'PERMISSION_ESCALATION_DENIED' };
    }
    if (rawPos > effectiveActorPosition) {
      return { ok: false, reason: 'POSITION_ESCALATION_DENIED' };
    }
  }

  return {
    ok: true,
    mask: targetMask,
    position: rawPos,
    require2fa: targetRequire2fa,
    permissions: decodePermissionsMask(targetMask),
  };
}
