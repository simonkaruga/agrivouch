import { Router } from 'express';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { body } from 'express-validator';
import pool from '../../db/pool.js';
import { validate } from '../../middleware/validate.js';

const router = Router();

// POST /api/auth/register — create org + first admin user
router.post('/register',
  body('org_name').notEmpty(),
  body('org_type').isIn(['exporter','cooperative','association','large_farm']),
  body('name').notEmpty(),
  body('email').isEmail(),
  body('password').isLength({ min: 8 }),
  validate,
  async (req, res) => {
    const { org_name, org_type, name, email, password } = req.body;
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const orgRes = await client.query(
        `INSERT INTO organisations (name, type) VALUES ($1,$2) RETURNING id`,
        [org_name, org_type]
      );
      const orgId = orgRes.rows[0].id;
      const hash = await bcrypt.hash(password, 10);
      const userRes = await client.query(
        `INSERT INTO users (org_id, name, email, password_hash, role)
         VALUES ($1,$2,$3,$4,'exporter_manager') RETURNING id, name, email, role`,
        [orgId, name, email, hash]
      );
      await client.query('COMMIT');
      const token = jwt.sign(
        { id: userRes.rows[0].id, org_id: orgId, role: userRes.rows[0].role },
        process.env.JWT_SECRET,
        { expiresIn: process.env.JWT_EXPIRES_IN }
      );
      res.status(201).json({ token, user: userRes.rows[0] });
    } catch (err) {
      await client.query('ROLLBACK');
      if (err.code === '23505') return res.status(409).json({ error: 'Email already registered' });
      res.status(500).json({ error: err.message });
    } finally {
      client.release();
    }
  }
);

// POST /api/auth/login
router.post('/login',
  body('email').isEmail(),
  body('password').notEmpty(),
  validate,
  async (req, res) => {
    const { email, password } = req.body;
    const { rows } = await pool.query(
      `SELECT u.*, o.name as org_name FROM users u
       JOIN organisations o ON o.id = u.org_id
       WHERE u.email=$1 AND u.is_active=true`, [email]
    );
    const user = rows[0];
    if (!user || !(await bcrypt.compare(password, user.password_hash))) {
      return res.status(401).json({ error: 'Invalid credentials' });
    }
    const token = jwt.sign(
      { id: user.id, org_id: user.org_id, role: user.role },
      process.env.JWT_SECRET,
      { expiresIn: process.env.JWT_EXPIRES_IN }
    );
    const { password_hash, ...safe } = user;
    res.json({ token, user: safe });
  }
);

export default router;
