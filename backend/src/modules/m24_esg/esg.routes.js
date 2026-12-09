import { Router } from 'express';
import pool from '../../db/pool.js';
import { owns } from '../../lib/tenancy.js';
import { authenticate } from '../../middleware/auth.js';

const r = Router();
r.use(authenticate);

// ── ESG Reports ────────────────────────────────────────────────────────────
r.get('/reports', async (req, res) => {
  const { rows } = await pool.query(
    `SELECT * FROM esg_reports WHERE org_id=$1 ORDER BY period_start DESC`,
    [req.user.org_id]
  );
  res.json(rows);
});

r.post('/reports', async (req, res) => {
  const { report_type, period_start, period_end, data } = req.body;
  const { rows } = await pool.query(
    `INSERT INTO esg_reports (org_id, report_type, period_start, period_end, data)
     VALUES ($1,$2,$3,$4,$5::jsonb) RETURNING *`,
    [req.user.org_id, report_type, period_start, period_end, JSON.stringify(data || {})]
  );
  res.status(201).json(rows[0]);
});

r.patch('/reports/:id/status', owns('esgReport', 'id'), async (req, res) => {
  const { status, verified_by } = req.body;
  const published_at = status === 'published' ? new Date() : null;
  const { rows } = await pool.query(
    `UPDATE esg_reports SET status=$1, verified_by=$2, published_at=COALESCE($3, published_at)
     WHERE id=$4 AND org_id=$5 RETURNING *`,
    [status, verified_by, published_at, req.params.id, req.user.org_id]
  );
  if (!rows[0]) return res.status(404).json({ error: 'Not found' });
  res.json(rows[0]);
});

// ── Carbon Records ─────────────────────────────────────────────────────────
r.get('/carbon', async (req, res) => {
  const { rows } = await pool.query(
    `SELECT cr.*, f.name AS farm_name FROM carbon_records cr
     LEFT JOIN farms f ON f.id = cr.farm_id
     WHERE cr.org_id=$1 ORDER BY cr.recorded_at DESC`,
    [req.user.org_id]
  );
  res.json(rows);
});

r.post('/carbon', async (req, res) => {
  const { farm_id, activity, quantity, unit, co2e_kg, recorded_at, notes } = req.body;
  const { rows } = await pool.query(
    `INSERT INTO carbon_records (org_id, farm_id, activity, quantity, unit, co2e_kg, recorded_at, notes)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,
    [req.user.org_id, farm_id, activity, quantity, unit, co2e_kg, recorded_at, notes]
  );
  res.status(201).json(rows[0]);
});

// ── Dashboard ──────────────────────────────────────────────────────────────
r.get('/dashboard', async (req, res) => {
  const [reports, carbon] = await Promise.all([
    pool.query(
      `SELECT
         COUNT(*) FILTER (WHERE status='draft') AS draft,
         COUNT(*) FILTER (WHERE status='submitted') AS submitted,
         COUNT(*) FILTER (WHERE status='verified') AS verified,
         COUNT(*) FILTER (WHERE status='published') AS published
       FROM esg_reports WHERE org_id=$1`, [req.user.org_id]
    ),
    pool.query(
      `SELECT
         ROUND(SUM(co2e_kg)::numeric, 2) AS total_co2e_kg,
         activity, COUNT(*) AS records
       FROM carbon_records WHERE org_id=$1
       GROUP BY activity ORDER BY total_co2e_kg DESC`,
      [req.user.org_id]
    ),
  ]);
  res.json({ reports: reports.rows[0], carbon_by_activity: carbon.rows });
});

export default r;
