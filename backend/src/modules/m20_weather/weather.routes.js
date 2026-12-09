import { Router } from 'express';
import pool from '../../db/pool.js';
import { owns } from '../../lib/tenancy.js';
import { authenticate } from '../../middleware/auth.js';

const r = Router();
r.use(authenticate);

// ── Alerts ─────────────────────────────────────────────────────────────────
r.get('/alerts', async (req, res) => {
  const { county, status } = req.query;
  const params = [req.user.org_id];
  const conditions = ['org_id = $1'];
  if (county) { params.push(county); conditions.push(`county = $${params.length}`); }
  if (status) { params.push(status); conditions.push(`status = $${params.length}`); }
  const where = `WHERE ${conditions.join(' AND ')}`;
  const { rows } = await pool.query(
    `SELECT * FROM weather_alerts ${where} ORDER BY valid_from DESC LIMIT 50`, params
  );
  res.json(rows);
});

r.post('/alerts', async (req, res) => {
  const { county, alert_type, severity, title, description, valid_from, valid_to, source } = req.body;
  const { rows } = await pool.query(
    `INSERT INTO weather_alerts (org_id, county, alert_type, severity, title, description, valid_from, valid_to, source)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *`,
    [req.user.org_id, county, alert_type, severity, title, description, valid_from, valid_to, source || 'KMD']
  );
  res.status(201).json(rows[0]);
});

r.patch('/alerts/:id/status', owns('weatherAlert', 'id'), async (req, res) => {
  const { status } = req.body;
  const { rows } = await pool.query(
    `UPDATE weather_alerts SET status=$1 WHERE id=$2 AND org_id=$3 RETURNING *`,
    [status, req.params.id, req.user.org_id]
  );
  if (!rows[0]) return res.status(404).json({ error: 'Not found' });
  res.json(rows[0]);
});

// ── Readings ───────────────────────────────────────────────────────────────
r.get('/readings', async (req, res) => {
  const { farm_id } = req.query;
  const { rows } = await pool.query(
    `SELECT wr.*, f.name AS farm_name FROM weather_readings wr
     JOIN farms f ON f.id = wr.farm_id
     WHERE f.org_id = $2 AND ($1::uuid IS NULL OR wr.farm_id = $1)
     ORDER BY wr.recorded_at DESC LIMIT 100`,
    [farm_id || null, req.user.org_id]
  );
  res.json(rows);
});

r.post('/readings', async (req, res) => {
  const { farm_id, recorded_at, temp_c, humidity_pct, rainfall_mm, wind_kmh, source } = req.body;
  const { rows } = await pool.query(
    `INSERT INTO weather_readings (farm_id, recorded_at, temp_c, humidity_pct, rainfall_mm, wind_kmh, source)
     VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *`,
    [farm_id, recorded_at, temp_c, humidity_pct, rainfall_mm, wind_kmh, source || 'manual']
  );
  res.status(201).json(rows[0]);
});

// ── Dashboard ──────────────────────────────────────────────────────────────
r.get('/dashboard', async (req, res) => {
  const [alerts, recent] = await Promise.all([
    pool.query(
      `SELECT
         COUNT(*) FILTER (WHERE status='active') AS active_alerts,
         COUNT(*) FILTER (WHERE severity='warning' AND status='active') AS warnings,
         COUNT(*) FILTER (WHERE severity='advisory' AND status='active') AS advisories
       FROM weather_alerts WHERE org_id=$1`, [req.user.org_id]
    ),
    pool.query(
      `SELECT wr.*, f.name AS farm_name FROM weather_readings wr
       LEFT JOIN farms f ON f.id = wr.farm_id
       JOIN farms fm ON fm.id = wr.farm_id WHERE fm.org_id=$1
       ORDER BY wr.recorded_at DESC LIMIT 5`, [req.user.org_id]
    ),
  ]);
  res.json({ ...alerts.rows[0], recent_readings: recent.rows });
});

export default r;
