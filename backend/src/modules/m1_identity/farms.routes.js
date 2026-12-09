import { Router } from 'express';
import { body } from 'express-validator';
import pool from '../../db/pool.js';
import { owns } from '../../lib/tenancy.js';
import { authenticate, authorize } from '../../middleware/auth.js';
import { validate } from '../../middleware/validate.js';
import { auditLog } from '../../middleware/auditLog.js';

const router = Router();
router.use(authenticate);

// ─── Farms ───────────────────────────────────────────────────────────────────

// GET /api/farms
router.get('/', async (req, res) => {
  const { rows } = await pool.query(
    `SELECT fm.*, f.name as farmer_name, f.phone as farmer_phone,
       COUNT(p.id) as plot_count
     FROM farms fm
     JOIN farmers f ON f.id = fm.farmer_id
     LEFT JOIN plots p ON p.farm_id = fm.id
     WHERE fm.org_id=$1
     GROUP BY fm.id, f.name, f.phone
     ORDER BY fm.name`,
    [req.user.org_id]
  );
  res.json(rows);
});

// GET /api/farms/:id
router.get('/:id', owns('farm', 'id'), async (req, res) => {
  const { rows } = await pool.query(
    `SELECT fm.*, f.name as farmer_name,
       json_agg(json_build_object(
         'id', p.id, 'name', p.name, 'area_ha', p.area_ha,
         'land_evidence', p.land_evidence, 'trust_level', p.trust_level
       )) FILTER (WHERE p.id IS NOT NULL) as plots
     FROM farms fm
     JOIN farmers f ON f.id = fm.farmer_id
     LEFT JOIN plots p ON p.farm_id = fm.id
     WHERE fm.id=$1 AND fm.org_id=$2
     GROUP BY fm.id, f.name`,
    [req.params.id, req.user.org_id]
  );
  if (!rows[0]) return res.status(404).json({ error: 'Not found' });
  res.json(rows[0]);
});

// POST /api/farms
router.post('/',
  authorize('admin','exporter_manager','field_officer'),
  body('farmer_id').isUUID(),
  body('name').notEmpty(),
  validate,
  auditLog('create', 'farm'),
  async (req, res) => {
    const { farmer_id, name, village, county } = req.body;
    const { rows } = await pool.query(
      `INSERT INTO farms (farmer_id, org_id, name, village, county)
       VALUES ($1,$2,$3,$4,$5) RETURNING *`,
      [farmer_id, req.user.org_id, name, village, county]
    );
    res.status(201).json(rows[0]);
  }
);

// ─── Plots ───────────────────────────────────────────────────────────────────

// GET /api/farms/:farmId/plots
router.get('/:farmId/plots', owns('farm', 'farmId'), async (req, res) => {
  const { rows } = await pool.query(
    `SELECT p.*
     FROM plots p
     JOIN farms fm ON fm.id = p.farm_id
     WHERE p.farm_id=$1 AND fm.org_id=$2`,
    [req.params.farmId, req.user.org_id]
  );
  res.json(rows);
});

// POST /api/farms/:farmId/plots
router.post('/:farmId/plots', owns('farm', 'farmId'),
  authorize('admin','exporter_manager','field_officer'),
  body('name').notEmpty(),
  validate,
  auditLog('create', 'plot'),
  async (req, res) => {
    const { name, area_ha, land_evidence, trust_level = 1, lat, lng, boundary_geojson } = req.body;

    const { rows } = await pool.query(
      `INSERT INTO plots (farm_id, name, area_ha, land_evidence, trust_level,
         centroid_lat, centroid_lng, boundary_geojson)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
       RETURNING *`,
      [req.params.farmId, name, area_ha, land_evidence, trust_level,
       lat ?? null, lng ?? null,
       boundary_geojson ? JSON.stringify(boundary_geojson) : null]
    );
    res.status(201).json(rows[0]);
  }
);

export default router;
