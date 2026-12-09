import { Router } from 'express';
import pool from '../../db/pool.js';
import { can } from '../../auth/permissions.js';
import { owns } from '../../lib/tenancy.js';
import { authenticate } from '../../middleware/auth.js';

const r = Router();
r.use(authenticate);

// ── Contracts ──────────────────────────────────────────────────────────────
r.get('/contracts', async (req, res) => {
  const { rows } = await pool.query(
    `SELECT * FROM contracts WHERE org_id=$1 ORDER BY created_at DESC`,
    [req.user.org_id]
  );
  res.json(rows);
});

r.post('/contracts', async (req, res) => {
  const { buyer_name, buyer_country, crop, grade, price_per_kg, currency, quantity_kg, delivery_start, delivery_end, terms } = req.body;
  const { rows } = await pool.query(
    `INSERT INTO contracts (org_id, buyer_name, buyer_country, crop, grade, price_per_kg, currency, quantity_kg, delivery_start, delivery_end, terms)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING *`,
    [req.user.org_id, buyer_name, buyer_country, crop, grade, price_per_kg, currency || 'USD', quantity_kg, delivery_start, delivery_end, terms]
  );
  res.status(201).json(rows[0]);
});

r.patch('/contracts/:id/status', owns('contract', 'id'), async (req, res) => {
  const { status } = req.body;
  const { rows } = await pool.query(
    `UPDATE contracts SET status=$1 WHERE id=$2 AND org_id=$3 RETURNING *`,
    [status, req.params.id, req.user.org_id]
  );
  if (!rows[0]) return res.status(404).json({ error: 'Not found' });
  res.json(rows[0]);
});

// ── Payments ───────────────────────────────────────────────────────────────
r.get('/payments', async (req, res) => {
  const { rows } = await pool.query(
    `SELECT p.*, f.name AS farmer_name FROM payments p
     LEFT JOIN farmers f ON f.id = p.farmer_id
     WHERE p.org_id=$1 ORDER BY p.created_at DESC`,
    [req.user.org_id]
  );
  res.json(rows);
});

r.post('/payments', async (req, res) => {
  const { farmer_id, delivery_id, amount, currency, method, mpesa_ref } = req.body;
  const { rows } = await pool.query(
    `INSERT INTO payments (org_id, farmer_id, delivery_id, amount, currency, method, mpesa_ref)
     VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *`,
    [req.user.org_id, farmer_id, delivery_id, amount, currency || 'KES', method, mpesa_ref]
  );
  res.status(201).json(rows[0]);
});

r.patch('/payments/:id/status', owns('payment', 'id'), async (req, res) => {
  const { status, mpesa_ref } = req.body;
  const paid_at = status === 'completed' ? new Date() : null;
  const { rows } = await pool.query(
    `UPDATE payments SET status=$1, mpesa_ref=COALESCE($2, mpesa_ref), paid_at=$3
     WHERE id=$4 AND org_id=$5 RETURNING *`,
    [status, mpesa_ref, paid_at, req.params.id, req.user.org_id]
  );
  if (!rows[0]) return res.status(404).json({ error: 'Not found' });
  res.json(rows[0]);
});

// ── Price indices ──────────────────────────────────────────────────────────
r.get('/prices', async (req, res) => {
  const { crop } = req.query;
  const { rows } = await pool.query(
    `SELECT * FROM price_indices ${crop ? 'WHERE crop=$1' : ''} ORDER BY recorded_at DESC LIMIT 60`,
    crop ? [crop] : []
  );
  res.json(rows);
});

r.post('/prices', can('reference.write'), async (req, res) => {
  const { crop, market, price_usd, recorded_at, source } = req.body;
  const { rows } = await pool.query(
    `INSERT INTO price_indices (crop, market, price_usd, recorded_at, source) VALUES ($1,$2,$3,$4,$5) RETURNING *`,
    [crop, market, price_usd, recorded_at, source]
  );
  res.status(201).json(rows[0]);
});

// ── Dashboard ──────────────────────────────────────────────────────────────
r.get('/dashboard', async (req, res) => {
  const [contracts, payments] = await Promise.all([
    pool.query(
      `SELECT COUNT(*) FILTER (WHERE status='active') AS active_contracts,
              SUM(quantity_kg) FILTER (WHERE status='active') AS contracted_kg
       FROM contracts WHERE org_id=$1`, [req.user.org_id]
    ),
    pool.query(
      `SELECT COUNT(*) FILTER (WHERE status='pending') AS pending_payments,
              SUM(amount) FILTER (WHERE status='pending') AS pending_amount,
              SUM(amount) FILTER (WHERE status='completed') AS paid_amount
       FROM payments WHERE org_id=$1`, [req.user.org_id]
    ),
  ]);
  res.json({ ...contracts.rows[0], ...payments.rows[0] });
});

export default r;
