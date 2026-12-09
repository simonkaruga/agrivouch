import { Router } from 'express';
import pool from '../../db/pool.js';
import { owns } from '../../lib/tenancy.js';
import { authenticate } from '../../middleware/auth.js';

const r = Router();
r.use(authenticate);

// ── Plans ──────────────────────────────────────────────────────────────────
r.get('/', async (req, res) => {
  const { rows } = await pool.query(
    `SELECT pp.*, f.name AS farm_name FROM production_plans pp
     LEFT JOIN farms f ON f.id = pp.farm_id
     WHERE pp.org_id=$1 ORDER BY pp.created_at DESC`,
    [req.user.org_id]
  );
  res.json(rows);
});

r.post('/', async (req, res) => {
  const { farm_id, crop, season, target_area_ha, target_yield_kg, planned_inputs, planting_date, harvest_date, notes } = req.body;
  const { rows } = await pool.query(
    `INSERT INTO production_plans (org_id, farm_id, crop, season, target_area_ha, target_yield_kg, planned_inputs, planting_date, harvest_date, notes)
     VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb,$8,$9,$10) RETURNING *`,
    [req.user.org_id, farm_id, crop, season, target_area_ha, target_yield_kg,
     JSON.stringify(planned_inputs || []), planting_date, harvest_date, notes]
  );
  res.status(201).json(rows[0]);
});

r.patch('/:id/status', owns('plan', 'id'), async (req, res) => {
  const { status } = req.body;
  const { rows } = await pool.query(
    `UPDATE production_plans SET status=$1 WHERE id=$2 AND org_id=$3 RETURNING *`,
    [status, req.params.id, req.user.org_id]
  );
  if (!rows[0]) return res.status(404).json({ error: 'Not found' });
  res.json(rows[0]);
});

// ── Actuals ────────────────────────────────────────────────────────────────
r.get('/:id/actuals', owns('plan', 'id'), async (req, res) => {
  const { rows } = await pool.query(
    `SELECT * FROM plan_actuals WHERE plan_id=$1 ORDER BY recorded_at DESC`,
    [req.params.id]
  );
  res.json(rows);
});

r.post('/:id/actuals', owns('plan', 'id'), async (req, res) => {
  const { actual_area_ha, actual_yield_kg, notes } = req.body;
  const plan = await pool.query(`SELECT target_yield_kg FROM production_plans WHERE id=$1`, [req.params.id]);
  const target = plan.rows[0]?.target_yield_kg;
  const variance_pct = target && actual_yield_kg
    ? (((actual_yield_kg - target) / target) * 100).toFixed(2)
    : null;
  const { rows } = await pool.query(
    `INSERT INTO plan_actuals (plan_id, actual_area_ha, actual_yield_kg, variance_pct, notes)
     VALUES ($1,$2,$3,$4,$5) RETURNING *`,
    [req.params.id, actual_area_ha, actual_yield_kg, variance_pct, notes]
  );
  res.status(201).json(rows[0]);
});

// ── Dashboard ──────────────────────────────────────────────────────────────
r.get('/dashboard/summary', async (req, res) => {
  const { rows } = await pool.query(
    `SELECT
       COUNT(*) FILTER (WHERE status='active') AS active_plans,
       COUNT(*) FILTER (WHERE status='draft') AS draft_plans,
       COUNT(*) FILTER (WHERE status='completed') AS completed_plans,
       SUM(target_yield_kg) FILTER (WHERE status='active') AS planned_yield_kg,
       SUM(target_area_ha) FILTER (WHERE status='active') AS planned_area_ha
     FROM production_plans WHERE org_id=$1`, [req.user.org_id]
  );
  res.json(rows[0]);
});

export default r;
