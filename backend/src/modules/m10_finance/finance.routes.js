import { Router } from 'express';
import pool from '../../db/pool.js';
import { owns } from '../../lib/tenancy.js';
import { authenticate } from '../../middleware/auth.js';

const r = Router();
r.use(authenticate);

// List packages for org
r.get('/', async (req, res) => {
  const { rows } = await pool.query(
    `SELECT fp.*, f.name AS farmer_name FROM finance_packages fp
     LEFT JOIN farmers f ON f.id = fp.farmer_id
     WHERE fp.org_id=$1 ORDER BY fp.created_at DESC`,
    [req.user.org_id]
  );
  res.json(rows);
});

// Build a finance package for a farmer (snapshot of their compliance + delivery data)
r.post('/', async (req, res) => {
  const { farmer_id, package_type, shared_with, consent_id, valid_until } = req.body;

  // Gather data snapshot
  const [deliveries, compliance, training] = await Promise.all([
    pool.query(
      `SELECT COUNT(*) AS deliveries, SUM(quantity_kg) AS total_kg, SUM(total_amount) AS total_value
       FROM delivery_receipts WHERE farmer_id=$1`, [farmer_id]
    ),
    pool.query(
      `SELECT AVG(cc.vouch_score) AS avg_vouch_score,
              COUNT(*) FILTER (WHERE cc.status='pass') AS passed,
              COUNT(*) FILTER (WHERE cc.status='fail') AS failed
       FROM compliance_checks cc
       JOIN application_records ar ON ar.id = cc.application_id
       JOIN crop_cycles cyc ON cyc.id = ar.crop_cycle_id
       JOIN plots p ON p.id = cyc.plot_id
       JOIN farms fm ON fm.id = p.farm_id
       WHERE fm.farmer_id=$1`, [farmer_id]
    ),
    pool.query(
      `SELECT COUNT(*) AS lessons_completed FROM training_progress WHERE farmer_id=$1`, [farmer_id]
    ),
  ]);

  const data_snapshot = {
    deliveries: deliveries.rows[0],
    compliance: compliance.rows[0],
    training: training.rows[0],
    generated_at: new Date().toISOString(),
  };

  const { rows } = await pool.query(
    `INSERT INTO finance_packages (farmer_id, org_id, package_type, shared_with, consent_id, data_snapshot, valid_until)
     VALUES ($1,$2,$3,$4,$5,$6::jsonb,$7) RETURNING *`,
    [farmer_id, req.user.org_id, package_type, shared_with, consent_id, JSON.stringify(data_snapshot), valid_until]
  );
  res.status(201).json(rows[0]);
});

// Update status (share / approve / decline)
r.patch('/:id/status', owns('financePackage', 'id'), async (req, res) => {
  const { status } = req.body;
  const { rows } = await pool.query(
    `UPDATE finance_packages SET status=$1 WHERE id=$2 AND org_id=$3 RETURNING *`,
    [status, req.params.id, req.user.org_id]
  );
  if (!rows[0]) return res.status(404).json({ error: 'Not found' });
  res.json(rows[0]);
});

// Farmer financial passport (public summary, consent-gated in production)
r.get('/passport/:farmer_id', owns('farmer', 'farmer_id'), async (req, res) => {
  const { farmer_id } = req.params;
  const [farmer, deliveries, compliance, training] = await Promise.all([
    pool.query(`SELECT name, phone, location_name FROM farmers WHERE id=$1`, [farmer_id]),
    pool.query(
      `SELECT COUNT(*) AS deliveries, SUM(quantity_kg) AS total_kg, SUM(total_amount) AS total_value,
              AVG(price_per_kg) AS avg_price_per_kg
       FROM delivery_receipts WHERE farmer_id=$1`, [farmer_id]
    ),
    pool.query(
      `SELECT ROUND(AVG(vouch_score)) AS avg_vouch_score FROM compliance_checks cc
       JOIN application_records ar ON ar.id = cc.application_id
       JOIN crop_cycles cyc ON cyc.id = ar.crop_cycle_id
       JOIN plots p ON p.id = cyc.plot_id
       JOIN farms fm ON fm.id = p.farm_id
       WHERE fm.farmer_id=$1`, [farmer_id]
    ),
    pool.query(`SELECT COUNT(*) AS lessons_completed FROM training_progress WHERE farmer_id=$1`, [farmer_id]),
  ]);
  if (!farmer.rows[0]) return res.status(404).json({ error: 'Farmer not found' });
  res.json({
    farmer: farmer.rows[0],
    deliveries: deliveries.rows[0],
    compliance: compliance.rows[0],
    training: training.rows[0],
  });
});

// Consent-gated package data export (for lenders)
r.get('/:id/export', owns('financePackage', 'id'), async (req, res) => {
  const { rows } = await pool.query(
    `SELECT fp.*, f.name AS farmer_name, f.phone, f.location_name
     FROM finance_packages fp
     JOIN farmers f ON f.id = fp.farmer_id
     WHERE fp.id=$1 AND fp.org_id=$2 AND fp.status IN ('shared','under_review','approved')`,
    [req.params.id, req.user.org_id]
  );
  if (!rows[0]) return res.status(404).json({ error: 'Package not found or not yet shared' });
  res.json({
    package_id: rows[0].id,
    package_type: rows[0].package_type,
    farmer: { name: rows[0].farmer_name, phone: rows[0].phone, location: rows[0].location_name },
    data: rows[0].data_snapshot,
    valid_until: rows[0].valid_until,
    exported_at: new Date().toISOString(),
    notice: 'This data is shared under farmer consent. Use only for the stated purpose.',
  });
});

export default r;
