import { Router } from 'express';
import pool from '../../db/pool.js';
import { authenticate, authorize } from '../../middleware/auth.js';

const router = Router();
router.use(authenticate, authorize('admin','compliance_manager'));

// GET /api/antiFraud/anomalies — flag suspicious records
router.get('/anomalies', async (req, res) => {
  const anomalies = [];

  // 1. Applications with no geo-stamp
  const { rows: noGeo } = await pool.query(
    `SELECT ar.id, ar.applied_at, ar.crop_cycle_id, f.name as farmer_name
     FROM application_records ar
     JOIN crop_cycles cyc ON cyc.id = ar.crop_cycle_id
     JOIN plots p ON p.id = cyc.plot_id
     JOIN farms fm ON fm.id = p.farm_id
     JOIN farmers f ON f.id = fm.farmer_id
     WHERE fm.org_id=$1 AND ar.geo_lat IS NULL AND ar.geo_lng IS NULL`,
    [req.user.org_id]
  );
  noGeo.forEach(r => anomalies.push({ type: 'missing_geo', severity: 'medium', record: r }));

  // 2. Harvests with impossibly high yield (>10 tonnes/ha for beans)
  const { rows: highYield } = await pool.query(
    `SELECT hr.id, hr.harvested_at, hr.quantity_kg, p.area_ha, f.name as farmer_name,
       (hr.quantity_kg / NULLIF(p.area_ha, 0)) as kg_per_ha
     FROM harvest_records hr
     JOIN crop_cycles cyc ON cyc.id = hr.crop_cycle_id
     JOIN plots p ON p.id = cyc.plot_id
     JOIN farms fm ON fm.id = p.farm_id
     JOIN farmers f ON f.id = fm.farmer_id
     WHERE fm.org_id=$1
       AND p.area_ha IS NOT NULL
       AND (hr.quantity_kg / NULLIF(p.area_ha, 0)) > 10000`,
    [req.user.org_id]
  );
  highYield.forEach(r => anomalies.push({ type: 'impossible_yield', severity: 'high', record: r }));

  // 3. Duplicate application records (same cycle, same product, same day)
  const { rows: dupes } = await pool.query(
    `SELECT ar.crop_cycle_id, ar.input_id, DATE(ar.applied_at) as day,
       COUNT(*) as count, f.name as farmer_name
     FROM application_records ar
     JOIN crop_cycles cyc ON cyc.id = ar.crop_cycle_id
     JOIN plots p ON p.id = cyc.plot_id
     JOIN farms fm ON fm.id = p.farm_id
     JOIN farmers f ON f.id = fm.farmer_id
     WHERE fm.org_id=$1 AND ar.input_id IS NOT NULL
     GROUP BY ar.crop_cycle_id, ar.input_id, DATE(ar.applied_at), f.name
     HAVING COUNT(*) > 1`,
    [req.user.org_id]
  );
  dupes.forEach(r => anomalies.push({ type: 'duplicate_application', severity: 'medium', record: r }));

  res.json({ total: anomalies.length, anomalies });
});

// GET /api/antiFraud/anomalies/advanced — location mismatch + volume vs capacity
router.get('/anomalies/advanced', async (req, res) => {
  const anomalies = [];

  // 1. Applications recorded far from the plot centroid (>50 km)
  const { rows: geoMismatch } = await pool.query(
    `SELECT ar.id, ar.applied_at, f.name AS farmer_name,
       ar.geo_lat, ar.geo_lng,
       p.centroid_lat AS plot_lat, p.centroid_lng AS plot_lng,
       ROUND((
         6371 * acos(
           cos(radians(p.centroid_lat)) * cos(radians(ar.geo_lat)) *
           cos(radians(ar.geo_lng) - radians(p.centroid_lng)) +
           sin(radians(p.centroid_lat)) * sin(radians(ar.geo_lat))
         )
       )::numeric, 1) AS distance_km
     FROM application_records ar
     JOIN crop_cycles cyc ON cyc.id = ar.crop_cycle_id
     JOIN plots p ON p.id = cyc.plot_id
     JOIN farms fm ON fm.id = p.farm_id
     JOIN farmers f ON f.id = fm.farmer_id
     WHERE fm.org_id=$1
       AND ar.geo_lat IS NOT NULL AND ar.geo_lng IS NOT NULL
       AND p.centroid_lat IS NOT NULL AND p.centroid_lng IS NOT NULL
       AND (
         6371 * acos(
           cos(radians(p.centroid_lat)) * cos(radians(ar.geo_lat)) *
           cos(radians(ar.geo_lng) - radians(p.centroid_lng)) +
           sin(radians(p.centroid_lat)) * sin(radians(ar.geo_lat))
         )
       ) > 50`,
    [req.user.org_id]
  );
  geoMismatch.forEach(r => anomalies.push({ type: 'location_mismatch', severity: 'high', record: r }));

  // 2. Lot quantity exceeds sum of linked harvests (mass balance breach)
  const { rows: massBalance } = await pool.query(
    `SELECT l.id, l.lot_code, l.quantity_kg AS lot_qty,
       SUM(hr.quantity_kg) AS harvest_total
     FROM lots l
     JOIN lot_harvests lh ON lh.lot_id = l.id
     JOIN harvest_records hr ON hr.id = lh.harvest_id
     WHERE l.org_id=$1
     GROUP BY l.id, l.lot_code, l.quantity_kg
     HAVING l.quantity_kg > SUM(hr.quantity_kg) * 1.05`,
    [req.user.org_id]
  );
  massBalance.forEach(r => anomalies.push({ type: 'mass_balance_breach', severity: 'high', record: r }));

  // 3. Same farmer delivering to multiple orgs on the same day
  const { rows: multiOrg } = await pool.query(
    `SELECT dr.farmer_id, f.name AS farmer_name,
       DATE(dr.delivered_at) AS day, COUNT(DISTINCT dr.org_id) AS org_count
     FROM delivery_receipts dr
     JOIN farmers f ON f.id = dr.farmer_id
     WHERE dr.org_id=$1
     GROUP BY dr.farmer_id, f.name, DATE(dr.delivered_at)
     HAVING COUNT(DISTINCT dr.org_id) > 1`,
    [req.user.org_id]
  );
  multiOrg.forEach(r => anomalies.push({ type: 'multi_org_same_day', severity: 'medium', record: r }));

  res.json({ total: anomalies.length, anomalies });
});

// POST /api/antiFraud/spot-checks — record a field spot-check
router.post('/spot-checks', async (req, res) => {
  const { farm_id, farmer_id, checked_by, findings, passed, notes } = req.body;
  const { rows } = await pool.query(
    `INSERT INTO spot_checks (org_id, farm_id, farmer_id, checked_by, findings, passed, notes)
     VALUES ($1,$2,$3,$4,$5::jsonb,$6,$7) RETURNING *`,
    [req.user.org_id, farm_id, farmer_id, checked_by, JSON.stringify(findings || []), passed, notes]
  );
  res.status(201).json(rows[0]);
});

router.get('/spot-checks', async (req, res) => {
  const { rows } = await pool.query(
    `SELECT sc.*, fm.name AS farm_name, f.name AS farmer_name
     FROM spot_checks sc
     LEFT JOIN farms fm ON fm.id = sc.farm_id
     LEFT JOIN farmers f ON f.id = sc.farmer_id
     WHERE sc.org_id=$1 ORDER BY sc.created_at DESC LIMIT 100`,
    [req.user.org_id]
  );
  res.json(rows);
});

// GET /api/antiFraud/audit-log
router.get('/audit-log', async (req, res) => {
  const { entity_id, action } = req.query;
  let q = `SELECT al.*, u.name as actor_name, u.role as actor_role_name
   FROM audit_log al
   JOIN users u ON u.id = al.actor_id
   WHERE u.org_id = $1`;
  const params = [req.user.org_id];
  if (entity_id) { q += ` AND al.entity_id=$${params.length+1}`; params.push(entity_id); }
  if (action) { q += ` AND al.action=$${params.length+1}`; params.push(action); }
  q += ` ORDER BY al.created_at DESC LIMIT 500`;
  const { rows } = await pool.query(q, params);
  res.json(rows);
});

export default router;
