import { Router } from 'express';
import { body } from 'express-validator';
import pool from '../../db/pool.js';
import { appendEvent, withTransaction } from '../../ledger/ledger.js';
import { can, canAny, hasPermission } from '../../auth/permissions.js';
import { owns, requireOwned, HttpError } from '../../lib/tenancy.js';
import { authenticate, authorize } from '../../middleware/auth.js';
import { validate } from '../../middleware/validate.js';
import { auditLog } from '../../middleware/auditLog.js';
import { runComplianceCheck } from '../m3_compliance/engine.js';
import { createReceipt, createIntake } from '../m6_traceability/packhouseOps.js';
import { track, notifyDeliveryReceipt } from '../../channels/notify.js';

const router = Router();
router.use(authenticate);

// ─── Crop Cycles ─────────────────────────────────────────────────────────────

router.get('/cycles', async (req, res) => {
  const { rows } = await pool.query(
    `SELECT cc.*, p.name as plot_name, fm.name as farm_name, f.name as farmer_name, fm.farmer_id
     FROM crop_cycles cc
     JOIN plots p ON p.id = cc.plot_id
     JOIN farms fm ON fm.id = p.farm_id
     JOIN farmers f ON f.id = fm.farmer_id
     WHERE fm.org_id=$1
     ORDER BY cc.created_at DESC`,
    [req.user.org_id]
  );
  res.json(rows);
});

router.get('/cycles/:id', owns('cycle', 'id'), async (req, res) => {
  const { rows } = await pool.query(
    `SELECT cc.*, p.name as plot_name, fm.name as farm_name, f.name as farmer_name,
       (SELECT json_agg(ar ORDER BY ar.applied_at DESC)
        FROM application_records ar WHERE ar.crop_cycle_id = cc.id) as applications,
       (SELECT json_agg(hr ORDER BY hr.harvested_at DESC)
        FROM harvest_records hr WHERE hr.crop_cycle_id = cc.id) as harvests
     FROM crop_cycles cc
     JOIN plots p ON p.id = cc.plot_id
     JOIN farms fm ON fm.id = p.farm_id
     JOIN farmers f ON f.id = fm.farmer_id
     WHERE cc.id=$1 AND fm.org_id=$2`,
    [req.params.id, req.user.org_id]
  );
  if (!rows[0]) return res.status(404).json({ error: 'Not found' });
  res.json(rows[0]);
});

router.post('/cycles',
  can('farmops.write'),
  body('plot_id').isUUID(),
  body('crop').notEmpty(),
  body('destination').notEmpty(),
  body('destination_country').optional({ values: 'null' }).isISO31661Alpha2(),
  validate,
  auditLog('create', 'crop_cycle'),
  async (req, res) => {
    const { plot_id, crop, variety, destination, planted_at, expected_harvest_at } = req.body;
    const destination_country = req.body.destination_country?.toUpperCase() ?? null;
    const { rows } = await pool.query(
      `INSERT INTO crop_cycles (plot_id, crop, variety, destination, destination_country, planted_at, expected_harvest_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *`,
      [plot_id, crop, variety, destination, destination_country, planted_at, expected_harvest_at]
    );
    res.status(201).json(rows[0]);
  }
);

// ─── Input Products ───────────────────────────────────────────────────────────

router.get('/inputs', async (req, res) => {
  const { rows } = await pool.query(`SELECT * FROM input_products ORDER BY trade_name`);
  res.json(rows);
});

router.post('/inputs',
  authorize('admin','exporter_manager'),
  body('trade_name').notEmpty(),
  body('active_ingredient').notEmpty(),
  validate,
  async (req, res) => {
    const { trade_name, active_ingredient, pcpb_reg_no, formulation } = req.body;
    const { rows } = await pool.query(
      `INSERT INTO input_products (trade_name, active_ingredient, pcpb_reg_no, formulation)
       VALUES ($1,$2,$3,$4) RETURNING *`,
      [trade_name, active_ingredient, pcpb_reg_no, formulation]
    );
    res.status(201).json(rows[0]);
  }
);

// ─── Application Records ──────────────────────────────────────────────────────

router.get('/applications', async (req, res) => {
  const { crop_cycle_id } = req.query;
  let q = `SELECT ar.*, ip.trade_name, ip.active_ingredient,
     cc.crop, cc.destination,
     (SELECT row_to_json(ch) FROM compliance_checks ch
      WHERE ch.application_id = ar.id ORDER BY ch.checked_at DESC LIMIT 1) as compliance
   FROM application_records ar
   JOIN crop_cycles cc ON cc.id = ar.crop_cycle_id
   JOIN plots p ON p.id = cc.plot_id
   JOIN farms fm ON fm.id = p.farm_id
   LEFT JOIN input_products ip ON ip.id = ar.input_id
   WHERE fm.org_id=$1`;
  const params = [req.user.org_id];
  if (crop_cycle_id) { q += ` AND ar.crop_cycle_id=$2`; params.push(crop_cycle_id); }
  q += ` ORDER BY ar.applied_at DESC`;
  const { rows } = await pool.query(q, params);
  res.json(rows);
});

router.post('/applications',
  can('farmops.write'),
  body('crop_cycle_id').isUUID(),
  body('applied_at').isISO8601(),
  validate,
  auditLog('create', 'application_record'),
  async (req, res) => {
    const { crop_cycle_id, input_id, applied_at, rate_per_ha, unit, reason,
            geo_lat, geo_lng, photo_url } = req.body;

    const record = await withTransaction(async (client) => {
      const { rows } = await client.query(
        `INSERT INTO application_records
           (crop_cycle_id, input_id, applied_by, applied_at, rate_per_ha, unit, reason,
            geo_lat, geo_lng, photo_url, synced_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,NOW()) RETURNING *`,
        [crop_cycle_id, input_id, req.user.id, applied_at, rate_per_ha, unit, reason,
         geo_lat, geo_lng, photo_url]
      );
      await appendEvent(client, { orgId: req.user.org_id, type: 'spray.recorded', entity: 'application', entityId: rows[0].id,
        payload: { crop_cycle_id, input_id, applied_at, rate_per_ha, unit, reason, photo_url }, actorId: req.user.id, lat: req.body.geo_lat ?? req.body.lat, lng: req.body.geo_lng ?? req.body.lng, deviceId: req.get('x-device-id'), capturedAt: req.body.captured_at });
      return rows[0];
    });

    // Auto-run compliance check
    const check = await runComplianceCheck(record.id);
    res.status(201).json({ ...record, compliance: check });
  }
);

// ─── Harvest Records ──────────────────────────────────────────────────────────

router.get('/harvests', async (req, res) => {
  const { crop_cycle_id } = req.query;
  let q = `SELECT hr.*, cc.crop, cc.destination
   FROM harvest_records hr
   JOIN crop_cycles cc ON cc.id = hr.crop_cycle_id
   JOIN plots p ON p.id = cc.plot_id
   JOIN farms fm ON fm.id = p.farm_id
   WHERE fm.org_id=$1`;
  const params = [req.user.org_id];
  if (crop_cycle_id) { q += ` AND hr.crop_cycle_id=$2`; params.push(crop_cycle_id); }
  q += ` ORDER BY hr.harvested_at DESC`;
  const { rows } = await pool.query(q, params);
  res.json(rows);
});

router.post('/harvests',
  authorize('admin','exporter_manager','field_officer','packhouse'),
  body('crop_cycle_id').isUUID(),
  body('harvested_at').isISO8601(),
  body('quantity_kg').isNumeric(),
  validate,
  auditLog('create', 'harvest_record'),
  async (req, res) => {
    const { crop_cycle_id, harvested_at, quantity_kg, grade, geo_lat, geo_lng, photo_url } = req.body;
    const harvest = await withTransaction(async (client) => {
      const { rows } = await client.query(
        `INSERT INTO harvest_records
           (crop_cycle_id, harvested_by, harvested_at, quantity_kg, grade,
            geo_lat, geo_lng, photo_url, synced_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,NOW()) RETURNING *`,
        [crop_cycle_id, req.user.id, harvested_at, quantity_kg, grade, geo_lat, geo_lng, photo_url]
      );
      await appendEvent(client, { orgId: req.user.org_id, type: 'harvest.recorded', entity: 'harvest', entityId: rows[0].id,
        payload: { crop_cycle_id, harvested_at, quantity_kg, grade, photo_url }, actorId: req.user.id, lat: req.body.geo_lat ?? req.body.lat, lng: req.body.geo_lng ?? req.body.lng, deviceId: req.get('x-device-id'), capturedAt: req.body.captured_at });
      return rows[0];
    });
    res.status(201).json(harvest);
  }
);

// Offline sync — idempotent bulk insert from field devices. The client-generated record id is
// also the ledger event id, so a replayed batch neither duplicates rows nor ledger events.
const SYNC_KINDS = {
  applications: {
    table: 'application_records', type: 'spray.recorded', entity: 'application',
    insert: `INSERT INTO application_records
       (id, crop_cycle_id, input_id, applied_by, applied_at, rate_per_ha, unit, reason, geo_lat, geo_lng, photo_url, synced_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,NOW()) ON CONFLICT (id) DO NOTHING RETURNING *`,
    params: (r, uid) => [r.id, r.crop_cycle_id, r.input_id, uid, r.applied_at, r.rate_per_ha, r.unit, r.reason, r.geo_lat, r.geo_lng, r.photo_url],
    payload: (r) => ({ crop_cycle_id: r.crop_cycle_id, input_id: r.input_id, applied_at: r.applied_at, rate_per_ha: r.rate_per_ha, unit: r.unit, reason: r.reason, photo_url: r.photo_url }),
  },
  harvests: {
    table: 'harvest_records', type: 'harvest.recorded', entity: 'harvest',
    insert: `INSERT INTO harvest_records
       (id, crop_cycle_id, harvested_by, harvested_at, quantity_kg, grade, geo_lat, geo_lng, photo_url, synced_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,NOW()) ON CONFLICT (id) DO NOTHING RETURNING *`,
    params: (r, uid) => [r.id, r.crop_cycle_id, uid, r.harvested_at, r.quantity_kg, r.grade, r.geo_lat, r.geo_lng, r.photo_url],
    payload: (r) => ({ crop_cycle_id: r.crop_cycle_id, harvested_at: r.harvested_at, quantity_kg: r.quantity_kg, grade: r.grade, photo_url: r.photo_url }),
  },
  scouting: {
    table: 'scouting_records', type: 'scouting.recorded', entity: 'scouting',
    validate: (r) => {
      if (!String(r.pest_name ?? '').trim()) throw new HttpError(400, 'pest_name is required');
      if (!['low', 'medium', 'high'].includes(r.severity)) throw new HttpError(400, 'severity must be low, medium or high');
      if (Number.isNaN(Date.parse(r.observed_at))) throw new HttpError(400, 'observed_at must be a date');
    },
    insert: `INSERT INTO scouting_records
       (id, crop_cycle_id, recorded_by, pest_name, severity, notes, observed_at, geo_lat, geo_lng, photo_url)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) ON CONFLICT (id) DO NOTHING RETURNING *`,
    params: (r, uid) => [r.id, r.crop_cycle_id, uid, String(r.pest_name).trim(), r.severity, r.notes ?? null, r.observed_at, r.geo_lat ?? null, r.geo_lng ?? null, r.photo_url ?? null],
    payload: (r) => ({ crop_cycle_id: r.crop_cycle_id, pest_name: r.pest_name, severity: r.severity, notes: r.notes ?? null, observed_at: r.observed_at, photo_url: r.photo_url ?? null }),
  },
};

// Packhouse records from the field app reuse the same code as the office forms.
const PACKHOUSE_KINDS = {
  deliveries: {
    table: 'delivery_receipts', perm: 'packhouse.write',
    validate: (r) => {
      if (!UUID_RE.test(String(r.farmer_id)) || !UUID_RE.test(String(r.crop_cycle_id))) throw new HttpError(400, 'farmer_id and crop_cycle_id are required');
      if (Number.isNaN(Date.parse(r.delivered_at))) throw new HttpError(400, 'delivered_at must be a date');
      if (!(Number(r.quantity_kg) > 0)) throw new HttpError(400, 'quantity_kg must be more than 0');
    },
    owned: (r) => [['farmer', r.farmer_id], ['cycle', r.crop_cycle_id], ...(r.lot_id ? [['lot', r.lot_id]] : [])],
    create: createReceipt,
    after: (row) => track(notifyDeliveryReceipt(row)),
  },
  intakes: {
    table: 'packhouse_intake', perm: 'packhouse.write',
    validate: (r) => {
      if (!UUID_RE.test(String(r.lot_id))) throw new HttpError(400, 'lot_id is required');
      if (!Number.isFinite(Number(r.gross_weight_kg))) throw new HttpError(400, 'gross_weight_kg must be a number');
    },
    owned: (r) => [['lot', r.lot_id]],
    create: createIntake,
  },
};
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function syncOne(kind, r, req) {
  if (!r || !UUID_RE.test(String(r.id))) throw new HttpError(400, 'Each record needs a valid id');
  if (!hasPermission(req.user.role, 'farmops.write')) throw new HttpError(403, 'Not allowed to record this');
  if (!UUID_RE.test(String(r.crop_cycle_id))) throw new HttpError(400, 'Invalid crop_cycle_id');
  kind.validate?.(r);
  return withTransaction(async (client) => {
    await requireOwned('cycle', r.crop_cycle_id, req.user.org_id, client);
    const { rows } = await client.query(kind.insert, kind.params(r, req.user.id));
    if (!rows[0]) {
      // Replay: accept only if the existing row is the same record in this org.
      const { rows: [existing] } = await client.query(`SELECT * FROM ${kind.table} WHERE id=$1`, [r.id]);
      if (!existing || existing.crop_cycle_id !== r.crop_cycle_id) throw new HttpError(409, 'Record id already in use');
      return { row: existing, replay: true };
    }
    await appendEvent(client, { id: r.id, orgId: req.user.org_id, type: kind.type, entity: kind.entity, entityId: r.id,
      payload: kind.payload(r), actorId: req.user.id, lat: r.geo_lat, lng: r.geo_lng,
      deviceId: req.get('x-device-id'), capturedAt: r.captured_at });
    return { row: rows[0], replay: false };
  });
}

async function syncPackhouse(kind, r, req) {
  if (!r || !UUID_RE.test(String(r.id))) throw new HttpError(400, 'Each record needs a valid id');
  if (!hasPermission(req.user.role, kind.perm)) throw new HttpError(403, 'Not allowed to record this');
  kind.validate(r);
  return withTransaction(async (client) => {
    for (const [entity, id] of kind.owned(r)) await requireOwned(entity, id, req.user.org_id, client);
    const { row, created } = await kind.create(client, r, { orgId: req.user.org_id, userId: req.user.id, deviceId: req.get('x-device-id') });
    if (created) return { row, replay: false };
    const { rows: [existing] } = await client.query(`SELECT * FROM ${kind.table} WHERE id=$1 AND org_id=$2`, [r.id, req.user.org_id]);
    if (!existing) throw new HttpError(409, 'Record id already in use');
    return { row: existing, replay: true };
  });
}

// Response: the stored rows per kind (as before) plus items[] with one status per record:
// created | duplicate (already synced: nothing written) | rejected (with the reason).
router.post('/sync',
  canAny('farmops.write', 'packhouse.write'),
  async (req, res) => {
    const results = { applications: [], harvests: [], scouting: [], deliveries: [], intakes: [], errors: [], items: [] };
    const all = [...Object.entries(SYNC_KINDS).map(([k, kind]) => [k, kind, syncOne]),
      ...Object.entries(PACKHOUSE_KINDS).map(([k, kind]) => [k, kind, syncPackhouse])];
    for (const [key, kind, run] of all) {
      const items = Array.isArray(req.body[key]) ? req.body[key] : [];
      for (const r of items) {
        try {
          const { row, replay } = await run(kind, r, req);
          const item = { kind: key, id: row.id, status: replay ? 'duplicate' : 'created' };
          if (key === 'applications') {
            // A replay returns the verdict already stored (re-checking would raise the same alerts twice).
            // The record is committed before the check runs: if the check fails, the record still counts as
            // created with no verdict yet, and the next replay of it runs the missing check.
            const stored = replay
              ? (await pool.query('SELECT * FROM compliance_checks WHERE application_id=$1', [row.id])).rows[0] ?? null
              : null;
            try {
              row.compliance = stored ?? await runComplianceCheck(row.id);
            } catch (e) {
              req.log?.error?.(e);
              row.compliance = null;
            }
            item.compliance = row.compliance;
          }
          if (!replay) kind.after?.(row);
          results[key].push(row);
          results.items.push(item);
        } catch (e) {
          const known = e.expose || (e.status && e.status < 500);
          if (!known) req.log?.error?.(e);
          const error = known ? e.message : 'Could not sync record';
          results.errors.push({ id: r?.id, error });
          results.items.push({ kind: key, id: r?.id ?? null, status: 'rejected', error });
        }
      }
    }
    res.json(results);
  }
);

export default router;
