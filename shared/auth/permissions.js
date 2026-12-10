// Roles and permissions, shared by the API and the browser (the browser uses them only to hide what the API would refuse).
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
export const PLATFORM_ONLY = new Set(['admin.platform', 'reference.write']);

/** Role check without the request plumbing (platform-only permissions are not covered). */
export function hasPermission(role, permission) {
  return (PERMISSIONS[permission] ?? []).includes(role) && !PLATFORM_ONLY.has(permission);
}
