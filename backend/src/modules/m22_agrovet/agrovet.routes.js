import { evaluateForCycle } from '../m3_compliance/engine.js';
import { Router } from 'express';
import pool from '../../db/pool.js';
import { can } from '../../auth/permissions.js';
import { owns } from '../../lib/tenancy.js';
import { authenticate } from '../../middleware/auth.js';

const r = Router();
r.use(authenticate);

// ── Products catalogue ─────────────────────────────────────────────────────
r.get('/products', async (req, res) => {
  const { category, county, search } = req.query;
  const conditions = ['in_stock = TRUE'];
  const params = [];
  if (category) { params.push(category); conditions.push(`category = $${params.length}`); }
  if (county)   { params.push(county);   conditions.push(`county = $${params.length}`); }
  if (search)   { params.push(`%${search}%`); conditions.push(`(trade_name ILIKE $${params.length} OR active_ingredient ILIKE $${params.length})`); }
  const { rows } = await pool.query(
    `SELECT * FROM agrovet_products WHERE ${conditions.join(' AND ')} ORDER BY trade_name`, params
  );
  res.json(rows);
});

r.post('/products', can('reference.write'), async (req, res) => {
  const { supplier_name, trade_name, active_ingredient, category, pcpb_reg_no, price_kes, unit, county } = req.body;
  const { rows } = await pool.query(
    `INSERT INTO agrovet_products (supplier_name, trade_name, active_ingredient, category, pcpb_reg_no, price_kes, unit, county)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,
    [supplier_name, trade_name, active_ingredient, category, pcpb_reg_no, price_kes, unit, county]
  );
  res.status(201).json(rows[0]);
});

r.patch('/products/:id', can('reference.write'), async (req, res) => {
  const { price_kes, in_stock } = req.body;
  const { rows } = await pool.query(
    `UPDATE agrovet_products SET price_kes=COALESCE($1,price_kes), in_stock=COALESCE($2,in_stock)
     WHERE id=$3 RETURNING *`,
    [price_kes, in_stock, req.params.id]
  );
  if (!rows[0]) return res.status(404).json({ error: 'Not found' });
  res.json(rows[0]);
});

// ── Orders ─────────────────────────────────────────────────────────────────
r.get('/orders', async (req, res) => {
  const { rows } = await pool.query(
    `SELECT ao.*, ap.trade_name, ap.supplier_name, f.name AS farmer_name
     FROM agrovet_orders ao
     JOIN agrovet_products ap ON ap.id = ao.product_id
     LEFT JOIN farmers f ON f.id = ao.farmer_id
     WHERE ao.org_id=$1 ORDER BY ao.created_at DESC`,
    [req.user.org_id]
  );
  res.json(rows);
});

r.post('/orders', async (req, res) => {
  const { farmer_id, product_id, quantity, unit, notes } = req.body;
  const product = await pool.query(`SELECT price_kes FROM agrovet_products WHERE id=$1`, [product_id]);
  const price = product.rows[0]?.price_kes;
  const total_kes = price ? price * quantity : null;
  const { rows } = await pool.query(
    `INSERT INTO agrovet_orders (org_id, farmer_id, product_id, quantity, unit, total_kes, notes)
     VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *`,
    [req.user.org_id, farmer_id, product_id, quantity, unit, total_kes, notes]
  );
  res.status(201).json(rows[0]);
});

r.patch('/orders/:id/status', owns('agrovetOrder', 'id'), async (req, res) => {
  const { status } = req.body;
  const { rows } = await pool.query(
    `UPDATE agrovet_orders SET status=$1 WHERE id=$2 AND org_id=$3 RETURNING *`,
    [status, req.params.id, req.user.org_id]
  );
  if (!rows[0]) return res.status(404).json({ error: 'Not found' });
  res.json(rows[0]);
});

// ── Pre-spray product scan (green/red gate) ───────────────────────────────
// POST /api/agrovet/scan
// Body: { farmer_id, product_id (or pcpb_reg_no), crop_cycle_id }
// Returns: { allowed: bool, colour: 'green'|'red'|'amber', reasons[] }
r.post('/scan', async (req, res) => {
  const { farmer_id, product_id, pcpb_reg_no, crop_cycle_id } = req.body;

  // Resolve product
  let product = null;
  if (product_id) {
    const { rows } = await pool.query(`SELECT * FROM agrovet_products WHERE id=$1`, [product_id]);
    product = rows[0];
  } else if (pcpb_reg_no) {
    // Check both agrovet_products and input_products
    const { rows } = await pool.query(
      `SELECT trade_name, active_ingredient, pcpb_reg_no FROM agrovet_products WHERE pcpb_reg_no=$1
       UNION
       SELECT trade_name, active_ingredient, pcpb_reg_no FROM input_products WHERE pcpb_reg_no=$1
       LIMIT 1`,
      [pcpb_reg_no]
    );
    product = rows[0];
  }
  if (!product) return res.status(404).json({ error: 'Product not found. Check PCPB registration number.' });

  // Resolve crop cycle → crop, destination, expected_harvest_at
  let crop = null, destination = null, destination_country = null, expected_harvest_at = null;
  if (crop_cycle_id) {
    const { rows } = await pool.query(
      `SELECT crop, destination, destination_country, expected_harvest_at FROM crop_cycles WHERE id=$1`, [crop_cycle_id]
    );
    if (rows[0]) ({ crop, destination, destination_country, expected_harvest_at } = rows[0]);
  }

  const reasons = [];
  let colour = 'green';

  // 1. PCPB registration check
  if (!product.pcpb_reg_no) {
    reasons.push({ severity: 'high', message_en: 'Product has no PCPB registration number. Do not use.', message_sw: 'Bidhaa haina nambari ya usajili wa PCPB. Usitumie.' });
    colour = 'red';
  }

  // 2. Rule-pack guardrail (same deterministic evaluator as the field guardrail)
  if (crop && destination && product.active_ingredient) {
    const v = await evaluateForCycle({ crop, destination, destination_country, expected_harvest_at },
      { activeIngredient: product.active_ingredient, appliedAt: new Date() });
    for (const x of v.reasons) reasons.push({ code: x.code, severity: x.severity, message_en: x.message_en, message_sw: x.message_sw, source: x.source, effective_from: x.effective_from });
    if (v.verdict === 'red') colour = 'red';
    else if (v.verdict === 'amber' && colour === 'green') colour = 'amber';
  }

  if (colour === 'green') {
    reasons.push({ severity: 'info', message_en: 'Product cleared for use. Follow label rates and PHI.', message_sw: 'Bidhaa imeidhinishwa. Fuata kiwango cha lebo na PHI.' });
  }

  res.json({
    allowed: colour !== 'red',
    colour,
    product: { trade_name: product.trade_name, active_ingredient: product.active_ingredient, pcpb_reg_no: product.pcpb_reg_no },
    crop, destination,
    reasons,
  });
});

// ── Dashboard ──────────────────────────────────────────────────────────────
r.get('/dashboard', async (req, res) => {
  const { rows } = await pool.query(
    `SELECT
       COUNT(*) FILTER (WHERE status='pending') AS pending_orders,
       COUNT(*) FILTER (WHERE status='confirmed') AS confirmed_orders,
       COUNT(*) FILTER (WHERE status='delivered') AS delivered_orders,
       SUM(total_kes) FILTER (WHERE status != 'cancelled') AS total_spend_kes
     FROM agrovet_orders WHERE org_id=$1`, [req.user.org_id]
  );
  res.json(rows[0]);
});

export default r;
