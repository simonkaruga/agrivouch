import pool from '../db/pool.js';

import { ROLES, PERMISSIONS, PLATFORM_ONLY, hasPermission } from '../../../shared/auth/permissions.js';

export { ROLES, PERMISSIONS, hasPermission };

async function isPlatformOrg(orgId) {
  const { rows } = await pool.query('SELECT type FROM organisations WHERE id=$1', [orgId]);
  return rows[0]?.type === 'agrivouch';
}

/** Passes when the role holds any of the given (non-platform) permissions; routes check each record further. */
export function canAny(...permissions) {
  for (const p of permissions) if (!PERMISSIONS[p] || PLATFORM_ONLY.has(p)) throw new Error(`canAny: unsupported permission ${p}`);
  return (req, res, next) => (permissions.some((p) => hasPermission(req.user?.role, p))
    ? next() : res.status(403).json({ error: 'Insufficient permissions' }));
}

export function can(permission) {
  const roles = PERMISSIONS[permission];
  if (!roles) throw new Error(`Unknown permission: ${permission}`);
  return async (req, res, next) => {
    if (!roles.includes(req.user?.role)) return res.status(403).json({ error: 'Insufficient permissions' });
    if (PLATFORM_ONLY.has(permission) && !(await isPlatformOrg(req.user.org_id))) {
      return res.status(403).json({ error: 'Insufficient permissions' });
    }
    next();
  };
}
