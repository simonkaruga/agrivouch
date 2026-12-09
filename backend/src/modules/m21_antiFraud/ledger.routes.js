import { Router } from 'express';
import pool from '../../db/pool.js';
import { authenticate } from '../../middleware/auth.js';
import { can } from '../../auth/permissions.js';
import { verifyChain } from '../../ledger/ledger.js';

const router = Router();
router.use(authenticate);

// GET /api/ledger/verify — re-walk this organisation's chain
router.get('/verify', can('ledger.verify'), async (req, res) => {
  res.json(await verifyChain(req.user.org_id));
});

// GET /api/ledger/events?entity=&entity_id=&limit=
router.get('/events', async (req, res) => {
  const params = [req.user.org_id];
  let q = 'SELECT * FROM events WHERE org_id=$1';
  if (req.query.entity) { params.push(req.query.entity); q += ` AND entity=$${params.length}`; }
  if (req.query.entity_id) { params.push(req.query.entity_id); q += ` AND entity_id=$${params.length}`; }
  params.push(Math.min(Number(req.query.limit) || 200, 1000));
  q += ` ORDER BY seq DESC LIMIT $${params.length}`;
  const { rows } = await pool.query(q, params);
  res.json(rows);
});

export default router;
