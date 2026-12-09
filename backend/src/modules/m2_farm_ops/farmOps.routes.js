import { Router } from 'express';
import { body } from 'express-validator';
import pool from '../../db/pool.js';
import { appendEvent, withTransaction } from '../../ledger/ledger.js';
import { can } from '../../auth/permissions.js';
import { owns } from '../../lib/tenancy.js';
import { authenticate, authorize } from '../../middleware/auth.js';
import { validate } from '../../middleware/validate.js';
import { auditLog } from '../../middleware/auditLog.js';
import { runComplianceCheck } from '../m3_compliance/engine.js';

const router = Router();
router.use(authenticate);

// ─── Crop Cycles ─────────────────────────────────────────────────────────────

router.get('/cycles', async (req, res) => {
  const { rows } = await pool.query(
    `SELECT cc.*, p.name as plot_name, fm.name as farm_name, f.name as farmer_name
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
  validate,
  auditLog('create', 'crop_cycle'),
  async (req, res) => {
    const { plot_id, crop, variety, destination, planted_at, expected_harvest_at } = req.body;
    const { rows } = await pool.query(
      `INSERT INTO crop_cycles (plot_id, crop, variety, destination, planted_at, expected_harvest_at)
       VALUES ($1,$2,$3,$4,$5,$6) RETURNING *`,
      [plot_id, crop, variety, destination, planted_at, expected_harvest_at]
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

// Offline sync — bulk upsert from mobile
router.post('/sync',
  authorize('field_officer','exporter_manager'),
  async (req, res) => {
    const { applications = [], harvests = [] } = req.body;
    const results = { applications: [], harvests: [], errors: [] };

    for (const app of applications) {
      try {
        const { rows } = await pool.query(
          `INSERT INTO application_records
             (id, crop_cycle_id, input_id, applied_by, applied_at, rate_per_ha, unit,
              reason, geo_lat, geo_lng, photo_url, synced_at)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,NOW())
           ON CONFLICT (id) DO UPDATE SET synced_at=NOW()
           RETURNING *`,
          [app.id, app.crop_cycle_id, app.input_id, req.user.id, app.applied_at,
           app.rate_per_ha, app.unit, app.reason, app.geo_lat, app.geo_lng, app.photo_url]
        );
        const check = await runComplianceCheck(rows[0].id);
        results.applications.push({ ...rows[0], compliance: check });
      } catch (e) {
        results.errors.push({ id: app.id, error: e.message });
      }
    }

    for (const h of harvests) {
      try {
        const { rows } = await pool.query(
          `INSERT INTO harvest_records
             (id, crop_cycle_id, harvested_by, harvested_at, quantity_kg, grade,
              geo_lat, geo_lng, photo_url, synced_at)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,NOW())
           ON CONFLICT (id) DO UPDATE SET synced_at=NOW()
           RETURNING *`,
          [h.id, h.crop_cycle_id, req.user.id, h.harvested_at, h.quantity_kg,
           h.grade, h.geo_lat, h.geo_lng, h.photo_url]
        );
        results.harvests.push(rows[0]);
      } catch (e) {
        results.errors.push({ id: h.id, error: e.message });
      }
    }

    res.json(results);
  }
);

export default router;
