import jwt from 'jsonwebtoken';
import { requireOwned } from '../lib/tenancy.js';

// Body fields that reference org-owned records. On every write, each referenced id must
// belong to the caller's organisation, so one org can never attach data to another's records.
const BODY_REFS = {
  farm_id: 'farm', farmer_id: 'farmer', plot_id: 'plot', crop_cycle_id: 'cycle',
  lot_id: 'lot', lot_ids: 'lot', harvest_id: 'harvest', harvest_ids: 'harvest',
  consignment_id: 'consignment', shipment_id: 'shipment', application_id: 'application',
  assessment_id: 'assessment', delivery_id: 'receipt', consent_id: 'consent',
  worker_id: 'worker', contract_id: 'contract', plan_id: 'plan',
};
const WRITE = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

async function checkBodyRefs(req) {
  if (!WRITE.has(req.method) || !req.body || typeof req.body !== 'object') return;
  for (const [field, entity] of Object.entries(BODY_REFS)) {
    const v = req.body[field];
    if (v === undefined || v === null || v === '') continue;
    for (const id of Array.isArray(v) ? v : [v]) await requireOwned(entity, id, req.user.org_id);
  }
}

export async function authenticate(req, res, next) {
  const header = req.headers.authorization;
  if (!header?.startsWith('Bearer ')) {
    return res.status(401).json({ error: 'No token provided' });
  }
  try {
    req.user = jwt.verify(header.slice(7), process.env.JWT_SECRET);
  } catch {
    return res.status(401).json({ error: 'Invalid or expired token' });
  }
  await checkBodyRefs(req);
  next();
}

export function authorize(...roles) {
  return (req, res, next) => {
    if (!roles.includes(req.user.role)) {
      return res.status(403).json({ error: 'Insufficient permissions' });
    }
    next();
  };
}
