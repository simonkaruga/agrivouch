import { Router } from 'express';
import pool from '../../db/pool.js';
import { authenticate } from '../../middleware/auth.js';

const r = Router();
r.use(authenticate);

// ── Exporter dashboard ─────────────────────────────────────────────────────
r.get('/exporter', async (req, res) => {
  const org = req.user.org_id;
  const [overview, compliance, lots, incidents, training] = await Promise.all([
    pool.query(
      `SELECT
         (SELECT COUNT(*) FROM farmers WHERE org_id=$1) AS farmers,
         (SELECT COUNT(*) FROM farms WHERE org_id=$1) AS farms,
         (SELECT COUNT(*) FROM lots WHERE org_id=$1) AS lots,
         (SELECT COUNT(*) FROM consignments WHERE org_id=$1) AS consignments,
         (SELECT COUNT(*) FROM workers WHERE org_id=$1) AS workers`,
      [org]
    ),
    pool.query(
      `SELECT
         ROUND(AVG(cc.vouch_score)) AS avg_vouch_score,
         COUNT(*) FILTER (WHERE cc.status='pass') AS passed,
         COUNT(*) FILTER (WHERE cc.status='warn') AS warned,
         COUNT(*) FILTER (WHERE cc.status='fail') AS failed
       FROM compliance_checks cc
       JOIN application_records ar ON ar.id = cc.application_id
       JOIN crop_cycles cyc ON cyc.id = ar.crop_cycle_id
       JOIN plots p ON p.id = cyc.plot_id
       JOIN farms fm ON fm.id = p.farm_id
       WHERE fm.org_id=$1`, [org]
    ),
    pool.query(
      `SELECT status, COUNT(*) AS count FROM lots WHERE org_id=$1 GROUP BY status`, [org]
    ),
    pool.query(
      `SELECT COUNT(*) AS open_incidents FROM incidents WHERE org_id=$1 AND status != 'closed'`, [org]
    ),
    pool.query(
      `SELECT
         COUNT(DISTINCT tp.farmer_id) AS trained_farmers,
         COUNT(DISTINCT f.id) AS total_farmers
       FROM farmers f
       LEFT JOIN training_progress tp ON tp.farmer_id = f.id
       WHERE f.org_id=$1`, [org]
    ),
  ]);
  res.json({
    overview: overview.rows[0],
    compliance: compliance.rows[0],
    lots_by_status: lots.rows,
    incidents: incidents.rows[0],
    training: training.rows[0],
  });
});

// ── Compliance trend (last 12 months) ─────────────────────────────────────
r.get('/compliance-trend', async (req, res) => {
  const { rows } = await pool.query(
    `SELECT
       TO_CHAR(DATE_TRUNC('month', cc.checked_at), 'YYYY-MM') AS month,
       ROUND(AVG(cc.vouch_score)) AS avg_score,
       COUNT(*) FILTER (WHERE cc.status='pass') AS passed,
       COUNT(*) FILTER (WHERE cc.status='fail') AS failed
     FROM compliance_checks cc
     JOIN application_records ar ON ar.id = cc.application_id
     JOIN crop_cycles cyc ON cyc.id = ar.crop_cycle_id
     JOIN plots p ON p.id = cyc.plot_id
     JOIN farms fm ON fm.id = p.farm_id
     WHERE fm.org_id=$1 AND cc.checked_at > NOW() - INTERVAL '12 months'
     GROUP BY 1 ORDER BY 1`,
    [req.user.org_id]
  );
  res.json(rows);
});

// ── Top farms by vouch score ───────────────────────────────────────────────
r.get('/top-farms', async (req, res) => {
  const { rows } = await pool.query(
    `SELECT fm.id, fm.name, ROUND(AVG(cc.vouch_score)) AS avg_score, COUNT(cc.id) AS checks
     FROM farms fm
     JOIN plots p ON p.farm_id = fm.id
     JOIN crop_cycles cyc ON cyc.plot_id = p.id
     JOIN application_records ar ON ar.crop_cycle_id = cyc.id
     JOIN compliance_checks cc ON cc.application_id = ar.id
     WHERE fm.org_id=$1
     GROUP BY fm.id, fm.name
     ORDER BY avg_score DESC NULLS LAST LIMIT 10`,
    [req.user.org_id]
  );
  res.json(rows);
});

// ── Rejection trend ────────────────────────────────────────────────────────
r.get('/rejection-trend', async (req, res) => {
  const { rows } = await pool.query(
    `SELECT
       TO_CHAR(DATE_TRUNC('month', reported_at::TIMESTAMPTZ), 'YYYY-MM') AS month,
       incident_type, COUNT(*) AS count
     FROM incidents WHERE org_id=$1 AND reported_at > CURRENT_DATE - INTERVAL '12 months'
     GROUP BY 1, 2 ORDER BY 1`,
    [req.user.org_id]
  );
  res.json(rows);
});

// ── Regulator / donor dashboard (anonymised, org-scoped) ─────────────────
r.get('/regulator', async (req, res) => {
  const org = req.user.org_id;
  const [sector, compliance, rejections, training, eudr] = await Promise.all([
    pool.query(
      `SELECT
         COUNT(DISTINCT f.id) AS farms,
         COUNT(DISTINCT fa.id) AS farmers,
         SUM(p.area_ha) AS total_ha,
         COUNT(DISTINCT cyc.id) AS crop_cycles
       FROM farms f
       JOIN farmers fa ON fa.id = f.farmer_id
       JOIN plots p ON p.farm_id = f.id
       LEFT JOIN crop_cycles cyc ON cyc.plot_id = p.id
       WHERE f.org_id=$1`, [org]
    ),
    pool.query(
      `SELECT
         ROUND(AVG(cc.vouch_score)) AS avg_vouch_score,
         COUNT(*) FILTER (WHERE cc.status='pass') AS passed,
         COUNT(*) FILTER (WHERE cc.status='fail') AS failed,
         COUNT(DISTINCT fm.county) AS counties_covered
       FROM compliance_checks cc
       JOIN application_records ar ON ar.id = cc.application_id
       JOIN crop_cycles cyc ON cyc.id = ar.crop_cycle_id
       JOIN plots p ON p.id = cyc.plot_id
       JOIN farms fm ON fm.id = p.farm_id
       WHERE fm.org_id=$1`, [org]
    ),
    pool.query(
      `SELECT incident_type, COUNT(*) AS count,
         TO_CHAR(DATE_TRUNC('month', reported_at::TIMESTAMPTZ), 'YYYY-MM') AS month
       FROM incidents WHERE org_id=$1
       GROUP BY incident_type, month ORDER BY month DESC LIMIT 24`, [org]
    ),
    pool.query(
      `SELECT
         COUNT(DISTINCT tp.farmer_id) AS trained_farmers,
         COUNT(DISTINCT tl.id) AS lessons_available,
         COUNT(tp.id) AS completions
       FROM training_lessons tl
       LEFT JOIN training_progress tp ON tp.lesson_id = tl.id
       LEFT JOIN farmers f ON f.id = tp.farmer_id AND f.org_id=$1`, [org]
    ),
    pool.query(
      `SELECT status, COUNT(*) AS count FROM eudr_checks ec
       JOIN plots p ON p.id = ec.plot_id
       JOIN farms fm ON fm.id = p.farm_id
       WHERE fm.org_id=$1 GROUP BY status`, [org]
    ),
  ]);
  res.json({
    sector: sector.rows[0],
    compliance: compliance.rows[0],
    rejections_by_month: rejections.rows,
    training: training.rows[0],
    eudr_by_status: eudr.rows,
  });
});

// ── Early-warning map data (farms with risk flags) ─────────────────────────
r.get('/early-warning', async (req, res) => {
  const org = req.user.org_id;
  const { rows } = await pool.query(
    `SELECT
       fm.id AS farm_id, fm.name AS farm_name, fm.county,
       fa.name AS farmer_name,
       ROUND(AVG(cc.vouch_score)) AS avg_vouch_score,
       COUNT(*) FILTER (WHERE cc.status='fail') AS failed_checks,
       COUNT(*) FILTER (WHERE cc.status='warn') AS warned_checks,
       MAX(cc.checked_at) AS last_check,
       COALESCE(
         (SELECT centroid_lat FROM plots WHERE farm_id=fm.id LIMIT 1),
         NULL
       ) AS lat,
       COALESCE(
         (SELECT centroid_lng FROM plots WHERE farm_id=fm.id LIMIT 1),
         NULL
       ) AS lng
     FROM farms fm
     JOIN farmers fa ON fa.id = fm.farmer_id
     LEFT JOIN plots p ON p.farm_id = fm.id
     LEFT JOIN crop_cycles cyc ON cyc.plot_id = p.id
     LEFT JOIN application_records ar ON ar.crop_cycle_id = cyc.id
     LEFT JOIN compliance_checks cc ON cc.application_id = ar.id
     WHERE fm.org_id=$1
     GROUP BY fm.id, fm.name, fm.county, fa.name
     ORDER BY failed_checks DESC, avg_vouch_score ASC`,
    [org]
  );
  // Risk tier: high = any fail, medium = any warn, low = all pass
  const features = rows.map(r => ({
    farm_id: r.farm_id,
    farm_name: r.farm_name,
    farmer_name: r.farmer_name,
    county: r.county,
    lat: r.lat,
    lng: r.lng,
    avg_vouch_score: r.avg_vouch_score,
    risk_tier: r.failed_checks > 0 ? 'high' : r.warned_checks > 0 ? 'medium' : 'low',
    failed_checks: r.failed_checks,
    warned_checks: r.warned_checks,
    last_check: r.last_check,
  }));
  res.json({ features, total: features.length });
});

// ── Save snapshot ──────────────────────────────────────────────────────────
r.post('/snapshots', async (req, res) => {
  const { snapshot_type, period_start, period_end, data } = req.body;
  const { rows } = await pool.query(
    `INSERT INTO analytics_snapshots (org_id, snapshot_type, period_start, period_end, data)
     VALUES ($1,$2,$3,$4,$5) RETURNING *`,
    [req.user.org_id, snapshot_type, period_start, period_end, data]
  );
  res.status(201).json(rows[0]);
});

r.get('/snapshots', async (req, res) => {
  const { rows } = await pool.query(
    `SELECT * FROM analytics_snapshots WHERE org_id=$1 ORDER BY period_start DESC LIMIT 20`,
    [req.user.org_id]
  );
  res.json(rows);
});

export default r;
