import { Router } from 'express';
import { body } from 'express-validator';
import pool from '../../db/pool.js';
import { owns } from '../../lib/tenancy.js';
import { authenticate, authorize } from '../../middleware/auth.js';
import { validate } from '../../middleware/validate.js';
import { auditLog } from '../../middleware/auditLog.js';

const router = Router();
router.use(authenticate);

// GET /api/farmers
router.get('/', async (req, res) => {
  const { rows } = await pool.query(
    `SELECT f.*, COUNT(fm.id) as farm_count
     FROM farmers f
     LEFT JOIN farms fm ON fm.farmer_id = f.id
     WHERE f.org_id=$1
     GROUP BY f.id ORDER BY f.name`,
    [req.user.org_id]
  );
  res.json(rows);
});

// GET /api/farmers/:id
router.get('/:id', owns('farmer', 'id'), async (req, res) => {
  const { rows } = await pool.query(
    `SELECT f.*, json_agg(json_build_object(
       'id', fm.id, 'name', fm.name, 'village', fm.village, 'county', fm.county
     )) FILTER (WHERE fm.id IS NOT NULL) as farms
     FROM farmers f
     LEFT JOIN farms fm ON fm.farmer_id = f.id
     WHERE f.id=$1 AND f.org_id=$2
     GROUP BY f.id`,
    [req.params.id, req.user.org_id]
  );
  if (!rows[0]) return res.status(404).json({ error: 'Not found' });
  res.json(rows[0]);
});

// POST /api/farmers
router.post('/',
  authorize('admin','exporter_manager','field_officer'),
  body('name').notEmpty(),
  body('phone').optional().isMobilePhone(),
  body('language').optional().isIn(['en','sw']),
  validate,
  auditLog('create', 'farmer'),
  async (req, res) => {
    const { name, phone, national_id, language = 'sw', location_name } = req.body;
    const { rows } = await pool.query(
      `INSERT INTO farmers (org_id, name, phone, national_id, language, location_name)
       VALUES ($1,$2,$3,$4,$5,$6) RETURNING *`,
      [req.user.org_id, name, phone, national_id, language, location_name]
    );
    res.status(201).json(rows[0]);
  }
);

// PUT /api/farmers/:id
router.put('/:id', owns('farmer', 'id'),
  authorize('admin','exporter_manager','field_officer'),
  auditLog('update', 'farmer'),
  async (req, res) => {
    const { name, phone, national_id, language, location_name } = req.body;
    const { rows } = await pool.query(
      `UPDATE farmers SET name=COALESCE($1,name), phone=COALESCE($2,phone),
       national_id=COALESCE($3,national_id), language=COALESCE($4,language),
       location_name=COALESCE($5,location_name)
       WHERE id=$6 AND org_id=$7 RETURNING *`,
      [name, phone, national_id, language, location_name, req.params.id, req.user.org_id]
    );
    if (!rows[0]) return res.status(404).json({ error: 'Not found' });
    res.json(rows[0]);
  }
);

// POST /api/farmers/:id/consent
router.post('/:id/consent', owns('farmer', 'id'),
  authorize('admin','exporter_manager','field_officer'),
  body('scope').notEmpty(),
  validate,
  auditLog('grant_consent', 'consent'),
  async (req, res) => {
    const { scope, granted_to } = req.body;
    const { rows } = await pool.query(
      `INSERT INTO consents (farmer_id, granted_to, scope)
       VALUES ($1,$2,$3) RETURNING *`,
      [req.params.id, granted_to ?? req.user.org_id, scope]
    );
    res.status(201).json(rows[0]);
  }
);

// DELETE /api/farmers/:id/consent/:consentId — revoke
router.delete('/:id/consent/:consentId', owns('farmer', 'id'), owns('consent', 'consentId'),
  auditLog('revoke_consent', 'consent'),
  async (req, res) => {
    await pool.query(
      `UPDATE consents SET is_active=false, revoked_at=NOW()
       WHERE id=$1 AND farmer_id=$2`,
      [req.params.consentId, req.params.id]
    );
    res.json({ message: 'Consent revoked' });
  }
);

export default router;
