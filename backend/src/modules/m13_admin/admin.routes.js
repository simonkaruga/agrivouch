import { Router } from 'express';
import { body } from 'express-validator';
import bcrypt from 'bcryptjs';
import pool from '../../db/pool.js';
import { owns } from '../../lib/tenancy.js';
import { authenticate, authorize } from '../../middleware/auth.js';
import { validate } from '../../middleware/validate.js';

const router = Router();
router.use(authenticate, authorize('admin'));

// GET /api/admin/users
router.get('/users', async (req, res) => {
  const { rows } = await pool.query(
    `SELECT u.id, u.name, u.email, u.phone, u.role, u.is_active, u.created_at,
       o.name as org_name
     FROM users u JOIN organisations o ON o.id = u.org_id
     WHERE u.org_id=$1 ORDER BY u.name`,
    [req.user.org_id]
  );
  res.json(rows);
});

// POST /api/admin/users
router.post('/users',
  body('name').notEmpty(),
  body('email').isEmail(),
  body('password').isLength({ min: 8 }),
  body('role').isIn(['admin','exporter_manager','compliance_manager','field_officer','packhouse','auditor','buyer']),
  validate,
  async (req, res) => {
    const { name, email, phone, password, role } = req.body;
    const hash = await bcrypt.hash(password, 10);
    const { rows } = await pool.query(
      `INSERT INTO users (org_id, name, email, phone, password_hash, role)
       VALUES ($1,$2,$3,$4,$5,$6)
       RETURNING id, name, email, phone, role, is_active, created_at`,
      [req.user.org_id, name, email, phone, hash, role]
    );
    res.status(201).json(rows[0]);
  }
);

// PATCH /api/admin/users/:id/deactivate
router.patch('/users/:id/deactivate', owns('user', 'id'), async (req, res) => {
  await pool.query(
    `UPDATE users SET is_active=false WHERE id=$1 AND org_id=$2`,
    [req.params.id, req.user.org_id]
  );
  res.json({ message: 'User deactivated' });
});

// GET /api/admin/audit-log
router.get('/audit-log', async (req, res) => {
  const { entity, limit = 100 } = req.query;
  let q = `SELECT al.*, u.name as actor_name
   FROM audit_log al
   LEFT JOIN users u ON u.id = al.actor_id
   WHERE u.org_id=$1 OR al.actor_id IN (SELECT id FROM users WHERE org_id=$1)`;
  const params = [req.user.org_id];
  if (entity) { q += ` AND al.entity=$${params.length+1}`; params.push(entity); }
  q += ` ORDER BY al.created_at DESC LIMIT $${params.length+1}`;
  params.push(parseInt(limit));
  const { rows } = await pool.query(q, params);
  res.json(rows);
});

// POST /api/admin/alerts/dispatch — manually send pending alerts
router.post('/alerts/dispatch', async (req, res) => {
  const { rows } = await pool.query(
    `SELECT a.*, f.phone, f.language FROM alerts a
     LEFT JOIN farmers f ON f.id = a.farmer_id
     WHERE a.status='pending' LIMIT 50`
  );

  let sent = 0;
  for (const alert of rows) {
    // In production: call Africa's Talking or WhatsApp API here
    // For now: mark as sent (integration stub)
    await pool.query(
      `UPDATE alerts SET status='sent', sent_at=NOW() WHERE id=$1`,
      [alert.id]
    );
    sent++;
  }
  res.json({ dispatched: sent });
});

// GET /api/admin/stats
router.get('/stats', async (req, res) => {
  const { rows } = await pool.query(
    `SELECT
       (SELECT COUNT(*) FROM farmers WHERE org_id=$1) as farmers,
       (SELECT COUNT(*) FROM farms WHERE org_id=$1) as farms,
       (SELECT COUNT(*) FROM lots WHERE org_id=$1) as lots,
       (SELECT COUNT(*) FROM consignments WHERE org_id=$1) as consignments,
       (SELECT COUNT(*) FROM alerts a
        JOIN farmers f ON f.id=a.farmer_id
        WHERE f.org_id=$1 AND a.status='pending') as pending_alerts`,
    [req.user.org_id]
  );
  res.json(rows[0]);
});

export default router;
