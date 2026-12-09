import { Router } from 'express';
import { body } from 'express-validator';
import pool from '../../db/pool.js';
import { owns } from '../../lib/tenancy.js';
import { authenticate, authorize } from '../../middleware/auth.js';
import { validate } from '../../middleware/validate.js';
import { auditLog } from '../../middleware/auditLog.js';

const router = Router();
router.use(authenticate);

// ─── Checklists ───────────────────────────────────────────────────────────────

router.get('/checklists', async (req, res) => {
  const { rows } = await pool.query(
    `SELECT * FROM audit_checklists WHERE org_id=$1 OR org_id IS NULL ORDER BY standard, name`,
    [req.user.org_id]
  );
  res.json(rows);
});

router.post('/checklists',
  authorize('admin', 'compliance_manager'),
  body('name').notEmpty(),
  body('standard').isIn(['globalgap_ifa_v6', 'globalgap_pfa_v6', 'grasp_v2', 'ks1758', 'buyer_scheme']),
  body('items').isArray(),
  validate,
  async (req, res) => {
    const { name, standard, crop, version = '1.0', items } = req.body;
    const { rows } = await pool.query(
      `INSERT INTO audit_checklists (org_id, name, standard, crop, version, items)
       VALUES ($1,$2,$3,$4,$5,$6) RETURNING *`,
      [req.user.org_id, name, standard, crop, version, JSON.stringify(items)]
    );
    res.status(201).json(rows[0]);
  }
);

// ─── Assessments ──────────────────────────────────────────────────────────────

router.get('/assessments', async (req, res) => {
  const { farm_id, status } = req.query;
  let q = `SELECT aa.*, ac.name as checklist_name, ac.standard,
     fm.name as farm_name, u.name as assessor_name
   FROM audit_assessments aa
   JOIN audit_checklists ac ON ac.id = aa.checklist_id
   LEFT JOIN farms fm ON fm.id = aa.farm_id
   LEFT JOIN users u ON u.id = aa.assessor_id
   WHERE aa.org_id=$1`;
  const params = [req.user.org_id];
  if (farm_id) { q += ` AND aa.farm_id=$${params.length + 1}`; params.push(farm_id); }
  if (status) { q += ` AND aa.status=$${params.length + 1}`; params.push(status); }
  q += ` ORDER BY aa.created_at DESC`;
  const { rows } = await pool.query(q, params);
  res.json(rows);
});

router.get('/assessments/:id', owns('assessment', 'id'), async (req, res) => {
  const { rows } = await pool.query(
    `SELECT aa.*, ac.name as checklist_name, ac.standard, ac.items as checklist_items,
       fm.name as farm_name, u.name as assessor_name
     FROM audit_assessments aa
     JOIN audit_checklists ac ON ac.id = aa.checklist_id
     LEFT JOIN farms fm ON fm.id = aa.farm_id
     LEFT JOIN users u ON u.id = aa.assessor_id
     WHERE aa.id=$1 AND aa.org_id=$2`,
    [req.params.id, req.user.org_id]
  );
  if (!rows[0]) return res.status(404).json({ error: 'Not found' });
  res.json(rows[0]);
});

router.post('/assessments',
  authorize('admin', 'compliance_manager', 'auditor'),
  body('checklist_id').isUUID(),
  body('farm_id').isUUID(),
  validate,
  auditLog('create', 'audit_assessment'),
  async (req, res) => {
    const { checklist_id, farm_id, assessed_at, valid_until, notes } = req.body;
    const { rows } = await pool.query(
      `INSERT INTO audit_assessments (org_id, checklist_id, farm_id, assessor_id, assessed_at, valid_until, notes)
       VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *`,
      [req.user.org_id, checklist_id, farm_id, req.user.id, assessed_at, valid_until, notes]
    );
    res.status(201).json(rows[0]);
  }
);

router.patch('/assessments/:id', owns('assessment', 'id'),
  authorize('admin', 'compliance_manager', 'auditor'),
  auditLog('update', 'audit_assessment'),
  async (req, res) => {
    const { responses, status, score_pct, notes, valid_until } = req.body;
    const { rows } = await pool.query(
      `UPDATE audit_assessments
       SET responses=COALESCE($1::jsonb, responses),
           status=COALESCE($2, status),
           score_pct=COALESCE($3, score_pct),
           notes=COALESCE($4, notes),
           valid_until=COALESCE($5, valid_until)
       WHERE id=$6 AND org_id=$7 RETURNING *`,
      [responses ? JSON.stringify(responses) : null, status, score_pct, notes, valid_until,
       req.params.id, req.user.org_id]
    );
    if (!rows[0]) return res.status(404).json({ error: 'Not found' });
    res.json(rows[0]);
  }
);

// ─── Non-Conformances ─────────────────────────────────────────────────────────

router.get('/non-conformances', async (req, res) => {
  const { status, farm_id } = req.query;
  let q = `SELECT nc.*, fm.name as farm_name
   FROM non_conformances nc
   LEFT JOIN farms fm ON fm.id = nc.farm_id
   WHERE nc.org_id=$1`;
  const params = [req.user.org_id];
  if (status) { q += ` AND nc.status=$${params.length + 1}`; params.push(status); }
  if (farm_id) { q += ` AND nc.farm_id=$${params.length + 1}`; params.push(farm_id); }
  q += ` ORDER BY nc.created_at DESC`;
  const { rows } = await pool.query(q, params);
  res.json(rows);
});

router.post('/non-conformances',
  authorize('admin', 'compliance_manager', 'auditor'),
  body('checklist_item').notEmpty(),
  body('severity').isIn(['minor', 'major', 'critical']),
  body('description').notEmpty(),
  validate,
  auditLog('create', 'non_conformance'),
  async (req, res) => {
    const { assessment_id, farm_id, checklist_item, severity, description, corrective_action, due_date } = req.body;
    const { rows } = await pool.query(
      `INSERT INTO non_conformances (org_id, assessment_id, farm_id, checklist_item, severity, description, corrective_action, due_date)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,
      [req.user.org_id, assessment_id, farm_id, checklist_item, severity, description, corrective_action, due_date]
    );
    res.status(201).json(rows[0]);
  }
);

router.patch('/non-conformances/:id', owns('nonConformance', 'id'),
  authorize('admin', 'compliance_manager', 'auditor'),
  auditLog('update', 'non_conformance'),
  async (req, res) => {
    const { status, corrective_action, due_date } = req.body;
    const closed_at = (status === 'closed' || status === 'verified') ? new Date().toISOString() : null;
    const { rows } = await pool.query(
      `UPDATE non_conformances
       SET status=COALESCE($1, status),
           corrective_action=COALESCE($2, corrective_action),
           due_date=COALESCE($3, due_date),
           closed_at=COALESCE($4::timestamptz, closed_at)
       WHERE id=$5 AND org_id=$6 RETURNING *`,
      [status, corrective_action, due_date, closed_at, req.params.id, req.user.org_id]
    );
    if (!rows[0]) return res.status(404).json({ error: 'Not found' });
    res.json(rows[0]);
  }
);

router.get('/dashboard', async (req, res) => {
  const { rows } = await pool.query(
    `SELECT
       (SELECT COUNT(*) FROM audit_assessments WHERE org_id=$1) as total_assessments,
       (SELECT COUNT(*) FROM audit_assessments WHERE org_id=$1 AND status='passed') as passed,
       (SELECT COUNT(*) FROM audit_assessments WHERE org_id=$1 AND status='failed') as failed,
       (SELECT COUNT(*) FROM non_conformances WHERE org_id=$1 AND status='open') as open_ncs,
       (SELECT COUNT(*) FROM non_conformances WHERE org_id=$1 AND severity='critical' AND status != 'closed') as critical_ncs`,
    [req.user.org_id]
  );
  res.json(rows[0]);
});

export default router;
