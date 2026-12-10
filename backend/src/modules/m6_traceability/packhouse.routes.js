import { Router } from 'express';
import { track, notifyDeliveryReceipt } from '../../channels/notify.js';
import { body } from 'express-validator';
import { v4 as uuidv4 } from 'uuid';
import pool from '../../db/pool.js';
import { appendEvent, withTransaction } from '../../ledger/ledger.js';
import { can } from '../../auth/permissions.js';
import { owns, HttpError } from '../../lib/tenancy.js';
import { capKg } from '../../compliance/yieldCaps.js';
import { authenticate, authorize } from '../../middleware/auth.js';
import { validate } from '../../middleware/validate.js';
import { auditLog } from '../../middleware/auditLog.js';

const router = Router();
router.use(authenticate);

// ─── Packhouse Intake QC ──────────────────────────────────────────────────────

// POST /api/packhouse/intake
router.post('/intake',
  can('packhouse.write'),
  body('lot_id').isUUID(),
  body('gross_weight_kg').isNumeric(),
  validate,
  auditLog('create', 'packhouse_intake'),
  async (req, res) => {
    const {
      lot_id, received_at, gross_weight_kg, accepted_kg, rejected_kg,
      rejection_reason, dry_matter_pct, defect_pct, grade, notes
    } = req.body;

    // Avocado dry matter validation
    const warnings = [];
    if (dry_matter_pct !== undefined) {
      const { rows: lotRows } = await pool.query(
        `SELECT l.crop FROM lots l WHERE l.id=$1`, [lot_id]
      );
      if (lotRows[0]?.crop === 'avocado') {
        if (dry_matter_pct < 20 || dry_matter_pct > 24) {
          warnings.push(`Dry matter ${dry_matter_pct}% is outside the 20–24% range required for EU export.`);
        }
      }
    }

    const qc_status = rejected_kg && accepted_kg
      ? (parseFloat(rejected_kg) === 0 ? 'accepted'
        : parseFloat(accepted_kg) === 0 ? 'rejected'
        : 'partially_accepted')
      : 'pending';

    const intake = await withTransaction(async (client) => {
      const { rows } = await client.query(
        `INSERT INTO packhouse_intake
           (lot_id, org_id, received_by, received_at, gross_weight_kg, accepted_kg,
            rejected_kg, rejection_reason, dry_matter_pct, defect_pct, grade, qc_status, notes)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING *`,
        [lot_id, req.user.org_id, req.user.id,
         received_at ?? new Date().toISOString(),
         gross_weight_kg, accepted_kg, rejected_kg, rejection_reason,
         dry_matter_pct, defect_pct, grade, qc_status, notes]
      );
      if (qc_status === 'accepted' || qc_status === 'partially_accepted') {
        await client.query(`UPDATE lots SET status='packed' WHERE id=$1`, [lot_id]);
      } else if (qc_status === 'rejected') {
        await client.query(`UPDATE lots SET status='rejected' WHERE id=$1`, [lot_id]);
      }
      await appendEvent(client, { orgId: req.user.org_id, type: 'intake.recorded', entity: 'intake', entityId: rows[0].id,
        payload: { lot_id, gross_weight_kg, accepted_kg, rejected_kg, rejection_reason, dry_matter_pct, defect_pct, grade, qc_status },
        actorId: req.user.id });
      return rows[0];
    });

    res.status(201).json({ ...intake, warnings });
  }
);

// GET /api/packhouse/intake — list for org
router.get('/intake', async (req, res) => {
  const { rows } = await pool.query(
    `SELECT pi.*, l.lot_code, l.crop, l.destination,
       u.name as received_by_name
     FROM packhouse_intake pi
     JOIN lots l ON l.id = pi.lot_id
     LEFT JOIN users u ON u.id = pi.received_by
     WHERE pi.org_id=$1
     ORDER BY pi.received_at DESC`,
    [req.user.org_id]
  );
  res.json(rows);
});

// GET /api/packhouse/intake/:lotId — intake for a specific lot
router.get('/intake/:lotId', owns('lot', 'lotId'), async (req, res) => {
  const { rows } = await pool.query(
    `SELECT pi.*, l.lot_code, l.crop
     FROM packhouse_intake pi
     JOIN lots l ON l.id = pi.lot_id
     WHERE pi.lot_id=$1 AND pi.org_id=$2
     ORDER BY pi.received_at DESC`,
    [req.params.lotId, req.user.org_id]
  );
  res.json(rows);
});

// ─── Delivery Receipts ────────────────────────────────────────────────────────

// POST /api/packhouse/receipts
router.post('/receipts',
  can('packhouse.write'),
  body('farmer_id').isUUID(),
  body('crop_cycle_id').isUUID(),
  body('delivered_at').isISO8601(),
  body('quantity_kg').isFloat({ gt: 0 }),
  validate,
  auditLog('create', 'delivery_receipt'),
  async (req, res) => {
    const { lot_id, farmer_id, crop_cycle_id, delivered_at, quantity_kg, grade, price_per_kg, total_amount, payment_due_at } = req.body;
    const receipt_code = `RCP-${Date.now().toString(36).toUpperCase()}-${uuidv4().slice(0, 4).toUpperCase()}`;
    const computed_total = total_amount ?? (price_per_kg && quantity_kg
      ? (parseFloat(price_per_kg) * parseFloat(quantity_kg)).toFixed(2)
      : null);

    const receipt = await withTransaction(async (client) => {
      // Lock the cycle so concurrent deliveries cannot both slip under the cap.
      const { rows: [cyc] } = await client.query(
        `SELECT cc.id, cc.crop, p.area_ha, fm.id AS farm_id, fm.farmer_id
         FROM crop_cycles cc JOIN plots p ON p.id = cc.plot_id JOIN farms fm ON fm.id = p.farm_id
         WHERE cc.id=$1 FOR UPDATE OF cc`, [crop_cycle_id]);
      if (!cyc || cyc.farmer_id !== farmer_id) throw new HttpError(422, 'Cycle does not belong to this farmer');

      const { rows: [{ prior }] } = await client.query(
        'SELECT COALESCE(SUM(quantity_kg),0)::float AS prior FROM delivery_receipts WHERE crop_cycle_id=$1', [crop_cycle_id]);
      const delivered_kg = Number(prior) + Number(quantity_kg);
      const cap_kg = capKg(cyc.crop, cyc.area_ha);
      const capacity_flag = cap_kg !== null && delivered_kg > cap_kg;
      const capacity_detail = cap_kg === null ? null
        : { delivered_kg, cap_kg, area_ha: Number(cyc.area_ha), crop: cyc.crop };

      const { rows: [r] } = await client.query(
        `INSERT INTO delivery_receipts
           (lot_id, farmer_id, crop_cycle_id, org_id, delivered_at, quantity_kg, grade, price_per_kg, total_amount,
            payment_due_at, receipt_code, capacity_flag, capacity_detail)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING *`,
        [lot_id ?? null, farmer_id, crop_cycle_id, req.user.org_id, delivered_at, quantity_kg, grade, price_per_kg,
         computed_total, payment_due_at, receipt_code, capacity_flag, capacity_detail && JSON.stringify(capacity_detail)]);

      if (capacity_flag) {
        await client.query(
          `INSERT INTO spot_checks (org_id, farm_id, farmer_id, reason, status, passed, notes)
           VALUES ($1,$2,$3,'capacity_exceeded','scheduled',false,$4)`,
          [req.user.org_id, cyc.farm_id, farmer_id,
           `Deliveries of ${delivered_kg} kg exceed the plausible ${cap_kg} kg for ${cyc.area_ha} ha of ${cyc.crop}. Verify the source before paying or packing.`]);
      }
      await appendEvent(client, { orgId: req.user.org_id, type: 'delivery.received', entity: 'delivery', entityId: r.id, actorId: req.user.id,
        payload: { receipt_code, farmer_id, crop_cycle_id, lot_id: lot_id ?? null, quantity_kg: Number(quantity_kg), capacity_flag, capacity_detail },
        deviceId: req.get('x-device-id'), capturedAt: req.body.captured_at });
      return r;
    });
    track(notifyDeliveryReceipt(receipt));
    res.status(201).json(receipt);
  }
);

// GET /api/packhouse/receipts
router.get('/receipts', async (req, res) => {
  const { farmer_id, payment_status } = req.query;
  let q = `SELECT dr.*, f.name as farmer_name, f.phone as farmer_phone,
     l.lot_code
   FROM delivery_receipts dr
   JOIN farmers f ON f.id = dr.farmer_id
   LEFT JOIN lots l ON l.id = dr.lot_id
   WHERE dr.org_id=$1`;
  const params = [req.user.org_id];
  if (farmer_id) { q += ` AND dr.farmer_id=$${params.length+1}`; params.push(farmer_id); }
  if (payment_status) { q += ` AND dr.payment_status=$${params.length+1}`; params.push(payment_status); }
  q += ` ORDER BY dr.delivered_at DESC`;
  const { rows } = await pool.query(q, params);
  res.json(rows);
});

// PATCH /api/packhouse/receipts/:id/payment
router.patch('/receipts/:id/payment', owns('receipt', 'id'),
  authorize('admin','exporter_manager'),
  body('payment_status').isIn(['pending','paid','partial']),
  validate,
  auditLog('update_payment', 'delivery_receipt'),
  async (req, res) => {
    const { rows } = await pool.query(
      `UPDATE delivery_receipts SET payment_status=$1 WHERE id=$2 AND org_id=$3 RETURNING *`,
      [req.body.payment_status, req.params.id, req.user.org_id]
    );
    if (!rows[0]) return res.status(404).json({ error: 'Not found' });
    res.json(rows[0]);
  }
);

// ─── EUDR Plot Check ──────────────────────────────────────────────────────────

// POST /api/packhouse/eudr-check/:plotId
router.post('/eudr-check/:plotId', owns('plot', 'plotId'),
  can('compliance.manage'),
  async (req, res) => {
    // Get plot and its crop cycles
    const { rows: plotRows } = await pool.query(
      `SELECT p.*, fm.org_id,
         json_agg(DISTINCT cyc.crop) FILTER (WHERE cyc.id IS NOT NULL) as crops
       FROM plots p
       JOIN farms fm ON fm.id = p.farm_id
       LEFT JOIN crop_cycles cyc ON cyc.plot_id = p.id
       WHERE p.id=$1 AND fm.org_id=$2
       GROUP BY p.id, fm.org_id`,
      [req.params.plotId, req.user.org_id]
    );
    const plot = plotRows[0];
    if (!plot) return res.status(404).json({ error: 'Plot not found' });

    const crops = plot.crops ?? [];
    const eudrCrops = ['coffee']; // Only coffee in scope for EUDR currently
    const isEudrCrop = crops.some(c => eudrCrops.includes(c));

    if (!isEudrCrop) {
      const { rows } = await pool.query(
        `INSERT INTO eudr_checks (plot_id, has_boundary, area_ha, needs_polygon, status, notes)
         VALUES ($1, false, $2, false, 'not_applicable', $3) RETURNING *`,
        [plot.id, plot.area_ha, `Crops on this plot (${crops.join(', ')}) are not in EUDR scope. EUDR applies to coffee only.`]
      );
      return res.json(rows[0]);
    }

    // EUDR rules: <4ha needs 1 coordinate, >=4ha needs polygon
    const area = parseFloat(plot.area_ha ?? 0);
    const needs_polygon = area >= 4;
    const has_boundary = !!(plot.boundary_geojson || plot.centroid_lat);

    let polygon_valid = null;
    let status = 'warn';
    const notes = [];

    if (needs_polygon && !plot.boundary_geojson) {
      notes.push(`Plot is ${area}ha (≥4ha): a boundary polygon with 6 decimal digit coordinates is required for EUDR.`);
      status = 'fail';
    } else if (!needs_polygon && !has_boundary) {
      notes.push(`Plot is ${area}ha (<4ha): a single coordinate point with 6 decimal digits is required for EUDR.`);
      status = 'fail';
    } else {
      polygon_valid = true;
      status = 'pass';
      notes.push(`Plot geometry present. Forest cover check against 31 Dec 2020 cut-off requires satellite verification (not yet automated).`);
    }

    const { rows } = await pool.query(
      `INSERT INTO eudr_checks
         (plot_id, has_boundary, area_ha, needs_polygon, polygon_valid, status, notes)
       VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *`,
      [plot.id, has_boundary, area, needs_polygon, polygon_valid, status, notes.join(' ')]
    );
    res.json(rows[0]);
  }
);

// GET /api/packhouse/eudr-checks — all EUDR checks for org
router.get('/eudr-checks', async (req, res) => {
  const { rows } = await pool.query(
    `SELECT ec.*, p.name as plot_name, fm.name as farm_name, f.name as farmer_name
     FROM eudr_checks ec
     JOIN plots p ON p.id = ec.plot_id
     JOIN farms fm ON fm.id = p.farm_id
     JOIN farmers f ON f.id = fm.farmer_id
     WHERE fm.org_id=$1
     ORDER BY ec.checked_at DESC`,
    [req.user.org_id]
  );
  res.json(rows);
});

export default router;
