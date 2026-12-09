import { Router } from 'express';
import { body } from 'express-validator';
import pool from '../../db/pool.js';
import { can } from '../../auth/permissions.js';
import { owns } from '../../lib/tenancy.js';
import { authenticate, authorize } from '../../middleware/auth.js';
import { validate } from '../../middleware/validate.js';

const router = Router();
router.use(authenticate);

router.get('/lessons', async (req, res) => {
  const { category, channel } = req.query;
  let q = `SELECT * FROM training_lessons WHERE 1=1`;
  const params = [];
  if (category) { q += ` AND category=$${params.length + 1}`; params.push(category); }
  if (channel) { q += ` AND channel=$${params.length + 1}`; params.push(channel); }
  q += ` ORDER BY category, title_en`;
  const { rows } = await pool.query(q, params);
  res.json(rows);
});

router.post('/lessons',
  can('reference.write'),
  body('title_en').notEmpty(),
  body('content_en').notEmpty(),
  body('category').isIn(['spray_safety', 'mrl_compliance', 'harvest_quality', 'food_safety', 'record_keeping', 'eudr', 'general']),
  body('channel').isIn(['app', 'sms', 'whatsapp', 'voice']),
  validate,
  async (req, res) => {
    const { title_en, title_sw, content_en, content_sw, category, channel } = req.body;
    const { rows } = await pool.query(
      `INSERT INTO training_lessons (title_en, title_sw, content_en, content_sw, category, channel)
       VALUES ($1,$2,$3,$4,$5,$6) RETURNING *`,
      [title_en, title_sw, content_en, content_sw, category, channel]
    );
    res.status(201).json(rows[0]);
  }
);

// POST /api/training/progress — mark lesson complete for a farmer
router.post('/progress',
  authorize('admin', 'field_officer', 'exporter_manager'),
  body('farmer_id').isUUID(),
  body('lesson_id').isUUID(),
  validate,
  async (req, res) => {
    const { farmer_id, lesson_id, channel } = req.body;
    const { rows } = await pool.query(
      `INSERT INTO training_progress (farmer_id, lesson_id, channel)
       VALUES ($1,$2,$3)
       ON CONFLICT (farmer_id, lesson_id) DO UPDATE SET completed_at=NOW()
       RETURNING *`,
      [farmer_id, lesson_id, channel]
    );
    res.status(201).json(rows[0]);
  }
);

// GET /api/training/progress/:farmerId
router.get('/progress/:farmerId', owns('farmer', 'farmerId'), async (req, res) => {
  const { rows } = await pool.query(
    `SELECT tp.*, tl.title_en, tl.category, tl.channel
     FROM training_progress tp
     JOIN training_lessons tl ON tl.id = tp.lesson_id
     WHERE tp.farmer_id=$1
     ORDER BY tp.completed_at DESC`,
    [req.params.farmerId]
  );
  res.json(rows);
});

// GET /api/training/farm-scores — compliance score per farm based on training + vouch score
router.get('/farm-scores', async (req, res) => {
  const { rows } = await pool.query(
    `SELECT
       fm.id as farm_id, fm.name as farm_name,
       f.name as farmer_name,
       COALESCE(AVG(cc.vouch_score)::integer, 0) as avg_vouch_score,
       COUNT(DISTINCT tp.lesson_id) as lessons_completed,
       COUNT(DISTINCT ar.id) as spray_records,
       COUNT(DISTINCT hr.id) as harvest_records
     FROM farms fm
     JOIN farmers f ON f.id = fm.farmer_id
     LEFT JOIN plots p ON p.farm_id = fm.id
     LEFT JOIN crop_cycles cyc ON cyc.plot_id = p.id
     LEFT JOIN application_records ar ON ar.crop_cycle_id = cyc.id
     LEFT JOIN compliance_checks cc ON cc.application_id = ar.id
     LEFT JOIN harvest_records hr ON hr.crop_cycle_id = cyc.id
     LEFT JOIN training_progress tp ON tp.farmer_id = f.id
     WHERE fm.org_id=$1
     GROUP BY fm.id, fm.name, f.name
     ORDER BY avg_vouch_score DESC`,
    [req.user.org_id]
  );
  res.json(rows);
});

export default router;
