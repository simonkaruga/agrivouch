import { Router } from 'express';
import { body } from 'express-validator';
import pool from '../../db/pool.js';
import { owns } from '../../lib/tenancy.js';
import { authenticate, authorize } from '../../middleware/auth.js';
import { validate } from '../../middleware/validate.js';
import { auditLog } from '../../middleware/auditLog.js';

const router = Router();
router.use(authenticate);

router.get('/incidents', async (req, res) => {
  const { status, incident_type } = req.query;
  let q = `SELECT i.*, c.consignment_code, l.lot_code
   FROM incidents i
   LEFT JOIN consignments c ON c.id = i.consignment_id
   LEFT JOIN lots l ON l.id = i.lot_id
   WHERE i.org_id=$1`;
  const params = [req.user.org_id];
  if (status) { q += ` AND i.status=$${params.length + 1}`; params.push(status); }
  if (incident_type) { q += ` AND i.incident_type=$${params.length + 1}`; params.push(incident_type); }
  q += ` ORDER BY i.reported_at DESC`;
  const { rows } = await pool.query(q, params);
  res.json(rows);
});

router.get('/incidents/:id', owns('incident', 'id'), async (req, res) => {
  const { rows } = await pool.query(
    `SELECT i.*, c.consignment_code, l.lot_code
     FROM incidents i
     LEFT JOIN consignments c ON c.id = i.consignment_id
     LEFT JOIN lots l ON l.id = i.lot_id
     WHERE i.id=$1 AND i.org_id=$2`,
    [req.params.id, req.user.org_id]
  );
  if (!rows[0]) return res.status(404).json({ error: 'Not found' });
  res.json(rows[0]);
});

router.post('/incidents',
  authorize('admin', 'exporter_manager', 'compliance_manager'),
  body('incident_type').isIn(['rejection', 'interception', 'complaint', 'near_miss']),
  body('description').notEmpty(),
  validate,
  auditLog('create', 'incident'),
  async (req, res) => {
    const { consignment_id, lot_id, incident_type, description, root_cause, affected_farms, reported_at } = req.body;
    const { rows } = await pool.query(
      `INSERT INTO incidents (org_id, consignment_id, lot_id, incident_type, description, root_cause, affected_farms, reported_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,
      [req.user.org_id, consignment_id, lot_id, incident_type, description, root_cause,
       affected_farms ? JSON.stringify(affected_farms) : null,
       reported_at ?? new Date().toISOString().split('T')[0]]
    );
    res.status(201).json(rows[0]);
  }
);

router.patch('/incidents/:id', owns('incident', 'id'),
  authorize('admin', 'exporter_manager', 'compliance_manager'),
  auditLog('update', 'incident'),
  async (req, res) => {
    const { status, root_cause, corrective_actions } = req.body;
    const closed_at = status === 'closed' ? new Date().toISOString() : null;
    const { rows } = await pool.query(
      `UPDATE incidents
       SET status=COALESCE($1, status),
           root_cause=COALESCE($2, root_cause),
           corrective_actions=COALESCE($3::jsonb, corrective_actions),
           closed_at=COALESCE($4::timestamptz, closed_at)
       WHERE id=$5 AND org_id=$6 RETURNING *`,
      [status, root_cause,
       corrective_actions ? JSON.stringify(corrective_actions) : null,
       closed_at, req.params.id, req.user.org_id]
    );
    if (!rows[0]) return res.status(404).json({ error: 'Not found' });
    res.json(rows[0]);
  }
);

// ── Season-over-season learning report ─────────────────────────────────────
router.get('/learning-report', async (req, res) => {
  const org = req.user.org_id;

  // Incidents by year-month
  const { rows: byMonth } = await pool.query(
    `SELECT
       TO_CHAR(DATE_TRUNC('month', reported_at::TIMESTAMPTZ), 'YYYY-MM') AS month,
       incident_type,
       COUNT(*) AS count
     FROM incidents WHERE org_id=$1
     GROUP BY 1, 2 ORDER BY 1`, [org]
  );

  // Root causes frequency
  const { rows: rootCauses } = await pool.query(
    `SELECT root_cause, COUNT(*) AS count
     FROM incidents
     WHERE org_id=$1 AND root_cause IS NOT NULL AND root_cause != ''
     GROUP BY root_cause ORDER BY count DESC LIMIT 10`, [org]
  );

  // Compliance trend by season (calendar year)
  const { rows: complianceByYear } = await pool.query(
    `SELECT
       EXTRACT(YEAR FROM cc.checked_at)::int AS year,
       ROUND(AVG(cc.vouch_score)) AS avg_vouch_score,
       COUNT(*) FILTER (WHERE cc.status='fail') AS failures,
       COUNT(*) FILTER (WHERE cc.status='pass') AS passes,
       COUNT(*) AS total_checks
     FROM compliance_checks cc
     JOIN application_records ar ON ar.id = cc.application_id
     JOIN crop_cycles cyc ON cyc.id = ar.crop_cycle_id
     JOIN plots p ON p.id = cyc.plot_id
     JOIN farms fm ON fm.id = p.farm_id
     WHERE fm.org_id=$1
     GROUP BY 1 ORDER BY 1`, [org]
  );

  // Most-failed active ingredients
  const { rows: topChemicals } = await pool.query(
    `SELECT ip.active_ingredient, COUNT(*) AS failures
     FROM compliance_checks cc
     JOIN application_records ar ON ar.id = cc.application_id
     LEFT JOIN input_products ip ON ip.id = ar.input_id
     JOIN crop_cycles cyc ON cyc.id = ar.crop_cycle_id
     JOIN plots p ON p.id = cyc.plot_id
     JOIN farms fm ON fm.id = p.farm_id
     WHERE fm.org_id=$1 AND cc.status='fail' AND ip.active_ingredient IS NOT NULL
     GROUP BY ip.active_ingredient ORDER BY failures DESC LIMIT 10`, [org]
  );

  // Farms with repeat incidents
  const { rows: repeatFarms } = await pool.query(
    `SELECT fm.name AS farm_name, f.name AS farmer_name, COUNT(i.id) AS incident_count
     FROM incidents i
     JOIN lots l ON l.id = i.lot_id
     JOIN lot_harvests lh ON lh.lot_id = l.id
     JOIN harvest_records hr ON hr.id = lh.harvest_id
     JOIN crop_cycles cyc ON cyc.id = hr.crop_cycle_id
     JOIN plots p ON p.id = cyc.plot_id
     JOIN farms fm ON fm.id = p.farm_id
     JOIN farmers f ON f.id = fm.farmer_id
     WHERE i.org_id=$1
     GROUP BY fm.name, f.name
     HAVING COUNT(i.id) > 1
     ORDER BY incident_count DESC LIMIT 10`, [org]
  );

  res.json({
    incidents_by_month: byMonth,
    top_root_causes: rootCauses,
    compliance_by_year: complianceByYear,
    top_failed_chemicals: topChemicals,
    repeat_incident_farms: repeatFarms,
  });
});

router.get('/dashboard', async (req, res) => {
  const { rows } = await pool.query(
    `SELECT
       COUNT(*) as total,
       COUNT(CASE WHEN incident_type='rejection' THEN 1 END) as rejections,
       COUNT(CASE WHEN incident_type='interception' THEN 1 END) as interceptions,
       COUNT(CASE WHEN status='open' THEN 1 END) as open,
       COUNT(CASE WHEN status='closed' THEN 1 END) as closed
     FROM incidents WHERE org_id=$1`,
    [req.user.org_id]
  );
  res.json(rows[0]);
});

export default router;
