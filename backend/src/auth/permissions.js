import pool from '../db/pool.js';

export const ROLES = [
  'admin', 'exporter_manager', 'compliance_manager', 'field_officer', 'packhouse', 'farmer',
  'auditor', 'buyer', 'aggregator', 'spray_provider', 'agrovet', 'lab', 'regulator_viewer',
];

export const PERMISSIONS = {
  'registry.write': ['admin', 'exporter_manager', 'field_officer'],
  'farmops.write': ['admin', 'exporter_manager', 'field_officer', 'spray_provider'],
  'packhouse.write': ['admin', 'exporter_manager', 'packhouse'],
  'compliance.manage': ['admin', 'exporter_manager', 'compliance_manager'],
  'ledger.verify': ['admin', 'exporter_manager', 'compliance_manager', 'auditor'],
  'apikeys.manage': ['admin', 'exporter_manager'],
  'admin.platform': ['admin'],
  'reference.write': ['admin'],
};

// Permissions that also require the caller to belong to the Agrivouch platform organisation.
// Rule packs, shock events, lessons, catalogues and price indices are shared by every client.
const PLATFORM_ONLY = new Set(['admin.platform', 'reference.write']);

async function isPlatformOrg(orgId) {
  const { rows } = await pool.query('SELECT type FROM organisations WHERE id=$1', [orgId]);
  return rows[0]?.type === 'agrivouch';
}

/** Role check without the request plumbing (platform-only permissions are not covered). */
export function hasPermission(role, permission) {
  return (PERMISSIONS[permission] ?? []).includes(role) && !PLATFORM_ONLY.has(permission);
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
