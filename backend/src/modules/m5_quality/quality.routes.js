import { Router } from 'express';
import { body } from 'express-validator';
import pool from '../../db/pool.js';
import { owns } from '../../lib/tenancy.js';
import { authenticate, authorize } from '../../middleware/auth.js';
import { validate } from '../../middleware/validate.js';
import { auditLog } from '../../middleware/auditLog.js';

const router = Router();
router.use(authenticate);

router.get('/samples', async (req, res) => {
  const { status, farm_id } = req.query;
  let q = `SELECT ls.*, fm.name as farm_name, l.lot_code
   FROM lab_samples ls
   LEFT JOIN farms fm ON fm.id = ls.farm_id
   LEFT JOIN lots l ON l.id = ls.lot_id
   WHERE ls.org_id=$1`;
  const params = [req.user.org_id];
  if (status) { q += ` AND ls.status=$${params.length + 1}`; params.push(status); }
  if (farm_id) { q += ` AND ls.farm_id=$${params.length + 1}`; params.push(farm_id); }
  q += ` ORDER BY ls.sampled_at DESC`;
  const { rows } = await pool.query(q, params);
  res.json(rows);
});

router.post('/samples',
  authorize('admin', 'compliance_manager', 'exporter_manager'),
  body('crop').notEmpty(),
  body('sample_ref').notEmpty(),
  body('sampled_at').isISO8601(),
  validate,
  auditLog('create', 'lab_sample'),
  async (req, res) => {
    const { lot_id, farm_id, crop, sample_ref, sampled_at, lab_name } = req.body;
    const { rows } = await pool.query(
      `INSERT INTO lab_samples (org_id, lot_id, farm_id, crop, sample_ref, sampled_at, lab_name)
       VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *`,
      [req.user.org_id, lot_id, farm_id, crop, sample_ref, sampled_at, lab_name]
    );
    res.status(201).json(rows[0]);
  }
);

// PATCH /api/quality/samples/:id/results — record lab results
router.patch('/samples/:id/results', owns('sample', 'id'),
  authorize('admin', 'compliance_manager', 'exporter_manager'),
  body('results').isObject(),
  validate,
  auditLog('update_results', 'lab_sample'),
  async (req, res) => {
    const { results, report_url } = req.body;
    // Auto-determine pass/fail: fail if any residue exceeds its MRL
    const residues = results.residues ?? [];
    const hasFail = residues.some(r => r.detected_mg_kg > r.mrl_mg_kg);
    const status = hasFail ? 'failed' : 'passed';

    const { rows } = await pool.query(
      `UPDATE lab_samples SET results=$1::jsonb, report_url=$2, status=$3
       WHERE id=$4 AND org_id=$5 RETURNING *`,
      [JSON.stringify(results), report_url, status, req.params.id, req.user.org_id]
    );
    if (!rows[0]) return res.status(404).json({ error: 'Not found' });
    res.json(rows[0]);
  }
);

// GET /api/quality/residue-trends — residue trend by active ingredient
router.get('/residue-trends', async (req, res) => {
  const { rows } = await pool.query(
    `SELECT ls.crop, ls.sampled_at, ls.results
     FROM lab_samples ls
     WHERE ls.org_id=$1 AND ls.results IS NOT NULL
     ORDER BY ls.sampled_at DESC LIMIT 200`,
    [req.user.org_id]
  );
  // Flatten residue results into trend data
  const trends = {};
  for (const s of rows) {
    for (const r of (s.results?.residues ?? [])) {
      const key = r.active_ingredient;
      if (!trends[key]) trends[key] = [];
      trends[key].push({
        sampled_at: s.sampled_at,
        crop: s.crop,
        detected_mg_kg: r.detected_mg_kg,
        mrl_mg_kg: r.mrl_mg_kg,
        exceeded: r.detected_mg_kg > r.mrl_mg_kg
      });
    }
  }
  res.json(trends);
});

router.get('/dashboard', async (req, res) => {
  const { rows } = await pool.query(
    `SELECT
       COUNT(*) as total_samples,
       COUNT(CASE WHEN status='passed' THEN 1 END) as passed,
       COUNT(CASE WHEN status='failed' THEN 1 END) as failed,
       COUNT(CASE WHEN status='pending' THEN 1 END) as pending
     FROM lab_samples WHERE org_id=$1`,
    [req.user.org_id]
  );
  res.json(rows[0]);
});

export default router;
