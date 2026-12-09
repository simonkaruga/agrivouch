import { Router } from 'express';
import { body } from 'express-validator';
import pool from '../../db/pool.js';
import { owns } from '../../lib/tenancy.js';
import { authenticate, authorize } from '../../middleware/auth.js';
import { validate } from '../../middleware/validate.js';
import { auditLog } from '../../middleware/auditLog.js';

const router = Router();
router.use(authenticate);

router.get('/workers', async (req, res) => {
  const { farm_id } = req.query;
  let q = `SELECT w.*, fm.name as farm_name
   FROM workers w
   LEFT JOIN farms fm ON fm.id = w.farm_id
   WHERE w.org_id=$1`;
  const params = [req.user.org_id];
  if (farm_id) { q += ` AND w.farm_id=$${params.length + 1}`; params.push(farm_id); }
  q += ` ORDER BY w.name`;
  const { rows } = await pool.query(q, params);
  res.json(rows);
});

router.post('/workers',
  authorize('admin', 'exporter_manager', 'compliance_manager', 'field_officer'),
  body('name').notEmpty(),
  validate,
  auditLog('create', 'worker'),
  async (req, res) => {
    const { farm_id, name, role, contract_type, start_date, wage_per_day, trained_at, ppe_issued } = req.body;
    const { rows } = await pool.query(
      `INSERT INTO workers (org_id, farm_id, name, role, contract_type, start_date, wage_per_day, trained_at, ppe_issued)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *`,
      [req.user.org_id, farm_id, name, role, contract_type, start_date, wage_per_day, trained_at, ppe_issued ?? false]
    );
    res.status(201).json(rows[0]);
  }
);

router.patch('/workers/:id', owns('worker', 'id'),
  authorize('admin', 'exporter_manager', 'compliance_manager'),
  auditLog('update', 'worker'),
  async (req, res) => {
    const { role, contract_type, wage_per_day, trained_at, ppe_issued } = req.body;
    const { rows } = await pool.query(
      `UPDATE workers
       SET role=COALESCE($1, role),
           contract_type=COALESCE($2, contract_type),
           wage_per_day=COALESCE($3, wage_per_day),
           trained_at=COALESCE($4, trained_at),
           ppe_issued=COALESCE($5, ppe_issued)
       WHERE id=$6 AND org_id=$7 RETURNING *`,
      [role, contract_type, wage_per_day, trained_at, ppe_issued, req.params.id, req.user.org_id]
    );
    if (!rows[0]) return res.status(404).json({ error: 'Not found' });
    res.json(rows[0]);
  }
);

router.get('/dashboard', async (req, res) => {
  const { rows } = await pool.query(
    `SELECT
       COUNT(*) as total_workers,
       COUNT(CASE WHEN contract_type='permanent' THEN 1 END) as permanent,
       COUNT(CASE WHEN contract_type='casual' THEN 1 END) as casual,
       COUNT(CASE WHEN ppe_issued=true THEN 1 END) as ppe_issued,
       COUNT(CASE WHEN trained_at IS NOT NULL THEN 1 END) as trained
     FROM workers WHERE org_id=$1`,
    [req.user.org_id]
  );
  res.json(rows[0]);
});

export default router;
