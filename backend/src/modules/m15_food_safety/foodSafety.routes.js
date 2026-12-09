import { Router } from 'express';
import { body } from 'express-validator';
import pool from '../../db/pool.js';
import { authenticate, authorize } from '../../middleware/auth.js';
import { validate } from '../../middleware/validate.js';
import { auditLog } from '../../middleware/auditLog.js';

const router = Router();
router.use(authenticate);

// ─── Water Records ────────────────────────────────────────────────────────────

router.get('/water', async (req, res) => {
  const { rows } = await pool.query(
    `SELECT wr.*, fm.name as farm_name
     FROM water_records wr
     LEFT JOIN farms fm ON fm.id = wr.farm_id
     WHERE wr.org_id=$1 ORDER BY wr.tested_at DESC`,
    [req.user.org_id]
  );
  res.json(rows);
});

router.post('/water',
  authorize('admin', 'compliance_manager', 'field_officer'),
  body('farm_id').isUUID(),
  body('source_type').isIn(['borehole', 'river', 'dam', 'municipal', 'rainwater']),
  body('tested_at').isISO8601(),
  validate,
  auditLog('create', 'water_record'),
  async (req, res) => {
    const { farm_id, source_type, tested_at, test_result, parameters, notes } = req.body;
    const { rows } = await pool.query(
      `INSERT INTO water_records (org_id, farm_id, source_type, tested_at, test_result, parameters, notes)
       VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *`,
      [req.user.org_id, farm_id, source_type, tested_at, test_result,
       parameters ? JSON.stringify(parameters) : null, notes]
    );
    res.status(201).json(rows[0]);
  }
);

// ─── Pest Surveillance ────────────────────────────────────────────────────────

router.get('/pest-surveillance', async (req, res) => {
  const { rows } = await pool.query(
    `SELECT ps.*, fm.name as farm_name
     FROM pest_surveillance ps
     LEFT JOIN farms fm ON fm.id = ps.farm_id
     WHERE ps.org_id=$1 ORDER BY ps.observed_at DESC`,
    [req.user.org_id]
  );
  res.json(rows);
});

router.post('/pest-surveillance',
  authorize('admin', 'compliance_manager', 'field_officer'),
  body('farm_id').isUUID(),
  body('pest_name').notEmpty(),
  body('observed_at').isISO8601(),
  validate,
  auditLog('create', 'pest_surveillance'),
  async (req, res) => {
    const { farm_id, pest_name, trap_count, observed_at, action_taken, alert_raised } = req.body;
    const { rows } = await pool.query(
      `INSERT INTO pest_surveillance (org_id, farm_id, pest_name, trap_count, observed_at, action_taken, alert_raised)
       VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *`,
      [req.user.org_id, farm_id, pest_name, trap_count, observed_at, action_taken, alert_raised ?? false]
    );
    res.status(201).json(rows[0]);
  }
);

router.get('/dashboard', async (req, res) => {
  const { rows } = await pool.query(
    `SELECT
       (SELECT COUNT(*) FROM water_records WHERE org_id=$1) as water_tests,
       (SELECT COUNT(*) FROM water_records WHERE org_id=$1 AND test_result='fail') as water_failures,
       (SELECT COUNT(*) FROM pest_surveillance WHERE org_id=$1) as pest_records,
       (SELECT COUNT(*) FROM pest_surveillance WHERE org_id=$1 AND alert_raised=true) as pest_alerts`,
    [req.user.org_id]
  );
  res.json(rows[0]);
});

export default router;
