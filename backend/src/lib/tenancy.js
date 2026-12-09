import pool from '../db/pool.js';

export class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
    this.expose = true;
  }
}

// How to find the owning organisation of each entity. Each query takes the entity id as $1
// and returns a row with org_id.
const OWNER_SQL = {
  farmer: `SELECT org_id FROM farmers WHERE id=$1`,
  farm: `SELECT org_id FROM farms WHERE id=$1`,
  plot: `SELECT f.org_id FROM plots p JOIN farms f ON f.id=p.farm_id WHERE p.id=$1`,
  consent: `SELECT fr.org_id FROM consents c JOIN farmers fr ON fr.id=c.farmer_id WHERE c.id=$1`,
  cycle: `SELECT f.org_id FROM crop_cycles c JOIN plots p ON p.id=c.plot_id JOIN farms f ON f.id=p.farm_id WHERE c.id=$1`,
  application: `SELECT f.org_id FROM application_records a JOIN crop_cycles c ON c.id=a.crop_cycle_id
                JOIN plots p ON p.id=c.plot_id JOIN farms f ON f.id=p.farm_id WHERE a.id=$1`,
  harvest: `SELECT f.org_id FROM harvest_records h JOIN crop_cycles c ON c.id=h.crop_cycle_id
            JOIN plots p ON p.id=c.plot_id JOIN farms f ON f.id=p.farm_id WHERE h.id=$1`,
  lot: `SELECT org_id FROM lots WHERE id=$1`,
  lotCode: `SELECT org_id FROM lots WHERE lot_code=$1`,
  consignment: `SELECT org_id FROM consignments WHERE id=$1`,
  shipment: `SELECT org_id FROM shipments WHERE id=$1`,
  plan: `SELECT org_id FROM production_plans WHERE id=$1`,
  apiKey: `SELECT org_id FROM api_keys WHERE id=$1`,
  user: `SELECT org_id FROM users WHERE id=$1`,
  sample: `SELECT org_id FROM lab_samples WHERE id=$1`,
  document: `SELECT org_id FROM export_documents WHERE id=$1`,
  incident: `SELECT org_id FROM incidents WHERE id=$1`,
  nhtsSubmission: `SELECT org_id FROM nhts_submissions WHERE id=$1`,
  worker: `SELECT org_id FROM workers WHERE id=$1`,
  contract: `SELECT org_id FROM contracts WHERE id=$1`,
  payment: `SELECT org_id FROM payments WHERE id=$1`,
  financePackage: `SELECT org_id FROM finance_packages WHERE id=$1`,
  receipt: `SELECT org_id FROM delivery_receipts WHERE id=$1`,
  assessment: `SELECT org_id FROM audit_assessments WHERE id=$1`,
  nonConformance: `SELECT org_id FROM non_conformances WHERE id=$1`,
  weatherAlert: `SELECT org_id FROM weather_alerts WHERE id=$1`,
  esgReport: `SELECT org_id FROM esg_reports WHERE id=$1`,
  agrovetOrder: `SELECT org_id FROM agrovet_orders WHERE id=$1`,
  conversation: `SELECT u.org_id FROM ai_conversations c JOIN users u ON u.id=c.user_id WHERE c.id=$1`,
  org: `SELECT id AS org_id FROM organisations WHERE id=$1`,
};

/** Throws 404 unless the entity exists and belongs to orgId. */
export async function requireOwned(entity, id, orgId, db = pool) {
  const sql = OWNER_SQL[entity];
  if (!sql) throw new Error(`Unknown entity for ownership check: ${entity}`);
  if (id === undefined || id === null || id === '') throw new HttpError(404, 'Not found');
  const { rows } = await db.query(sql, [id]);
  if (!rows[0] || rows[0].org_id !== orgId) throw new HttpError(404, 'Not found');
}

/** Route middleware: 404 unless req.params[param] (or req.body[param] with from:'body') is owned by the caller. */
export function owns(entity, param = 'id', { from = 'params' } = {}) {
  return async (req, _res, next) => {
    const value = from === 'body' ? req.body?.[param] : req.params[param];
    if (from === 'body' && (value === undefined || value === null)) return next();
    const values = Array.isArray(value) ? value : [value];
    for (const v of values) await requireOwned(entity, v, req.user.org_id);
    next();
  };
}
