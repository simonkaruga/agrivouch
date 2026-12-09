import { Router } from 'express';
import { createHash, randomBytes } from 'crypto';
import pool from '../../db/pool.js';
import { owns } from '../../lib/tenancy.js';
import { can } from '../../auth/permissions.js';
import { authenticate } from '../../middleware/auth.js';

const r = Router();

// ── API key auth ───────────────────────────────────────────────────────────
export async function apiKeyAuth(req, res, next) {
  const key = req.headers['x-api-key'];
  if (!key) return res.status(401).json({ error: 'API key required' });
  const hash = createHash('sha256').update(key).digest('hex');
  const { rows } = await pool.query(
    `SELECT ak.*, o.name AS org_name FROM api_keys ak
     JOIN organisations o ON o.id = ak.org_id
     WHERE ak.key_hash=$1 AND ak.is_active=TRUE
       AND (ak.expires_at IS NULL OR ak.expires_at > NOW())`,
    [hash]
  );
  if (!rows[0]) return res.status(401).json({ error: 'Invalid or expired API key' });
  await pool.query(`UPDATE api_keys SET last_used_at=NOW() WHERE id=$1`, [rows[0].id]);
  req.apiKey = rows[0];
  req.user = { org_id: rows[0].org_id, role: 'api_partner' };
  next();
}

// ── Usage logging middleware ───────────────────────────────────────────────
function logUsage(req, res, next) {
  const start = Date.now();
  res.on('finish', () => {
    if (!req.apiKey) return;
    pool.query(
      `INSERT INTO api_usage_log (key_id, endpoint, method, status, duration_ms)
       VALUES ($1,$2,$3,$4,$5)`,
      [req.apiKey.id, req.path, req.method, res.statusCode, Date.now() - start]
    ).catch(() => {});
  });
  next();
}

// ── Scope guard ───────────────────────────────────────────────────────────
function requireScope(scope) {
  return (req, res, next) => {
    const scopes = req.apiKey?.scopes || [];
    if (!scopes.includes(scope) && !scopes.includes('admin')) {
      return res.status(403).json({ error: `Scope '${scope}' required` });
    }
    next();
  };
}

// ── Key management (JWT auth) ──────────────────────────────────────────────
r.use('/keys', authenticate);

r.get('/keys', async (req, res) => {
  const { rows } = await pool.query(
    `SELECT id, name, key_prefix, scopes, is_active, last_used_at, expires_at, created_at
     FROM api_keys WHERE org_id=$1 ORDER BY created_at DESC`,
    [req.user.org_id]
  );
  res.json(rows);
});

r.post('/keys', can('apikeys.manage'), async (req, res) => {
  const { name, scopes, expires_at } = req.body;
  const validScopes = ['read', 'write', 'finance', 'admin'];
  const requestedScopes = (scopes || ['read']).filter(s => validScopes.includes(s));
  const raw = `av_${randomBytes(24).toString('hex')}`;
  const key_hash = createHash('sha256').update(raw).digest('hex');
  const key_prefix = raw.slice(0, 10);
  const { rows } = await pool.query(
    `INSERT INTO api_keys (org_id, name, key_hash, key_prefix, scopes, expires_at)
     VALUES ($1,$2,$3,$4,$5::jsonb,$6) RETURNING id, name, key_prefix, scopes, expires_at, created_at`,
    [req.user.org_id, name, key_hash, key_prefix, JSON.stringify(requestedScopes), expires_at || null]
  );
  res.status(201).json({ ...rows[0], key: raw, warning: 'Store this key securely — it will not be shown again.' });
});

r.delete('/keys/:id', can('apikeys.manage'), owns('apiKey', 'id'), async (req, res) => {
  await pool.query(
    `UPDATE api_keys SET is_active=FALSE WHERE id=$1 AND org_id=$2`,
    [req.params.id, req.user.org_id]
  );
  res.json({ revoked: true });
});

r.get('/keys/:id/usage', authenticate, owns('apiKey', 'id'), async (req, res) => {
  const { rows } = await pool.query(
    `SELECT endpoint, method, status, duration_ms, created_at
     FROM api_usage_log WHERE key_id=$1 ORDER BY created_at DESC LIMIT 100`,
    [req.params.id]
  );
  res.json(rows);
});

// ── Partner read endpoints ─────────────────────────────────────────────────
r.get('/v1/farmers', apiKeyAuth, logUsage, requireScope('read'), async (req, res) => {
  const { rows } = await pool.query(
    `SELECT id, name, location_name, language, created_at FROM farmers WHERE org_id=$1`,
    [req.user.org_id]
  );
  res.json({ data: rows, count: rows.length });
});

r.get('/v1/lots', apiKeyAuth, logUsage, requireScope('read'), async (req, res) => {
  const { rows } = await pool.query(
    `SELECT id, lot_code, crop, destination, quantity_kg, status, vouch_score, created_at
     FROM lots WHERE org_id=$1`,
    [req.user.org_id]
  );
  res.json({ data: rows, count: rows.length });
});

r.get('/v1/consignments', apiKeyAuth, logUsage, requireScope('read'), async (req, res) => {
  const { rows } = await pool.query(
    `SELECT id, consignment_code, destination, status, flight_ref, departure_at, created_at
     FROM consignments WHERE org_id=$1`,
    [req.user.org_id]
  );
  res.json({ data: rows, count: rows.length });
});

r.get('/v1/compliance/:lot_id', apiKeyAuth, logUsage, requireScope('read'), owns('lot', 'lot_id'), async (req, res) => {
  const { rows } = await pool.query(
    `SELECT cc.status, cc.vouch_score, cc.violations, cc.checked_at
     FROM compliance_checks cc
     JOIN application_records ar ON ar.id = cc.application_id
     JOIN crop_cycles cyc ON cyc.id = ar.crop_cycle_id
     JOIN plots p ON p.id = cyc.plot_id
     JOIN lot_harvests lh ON lh.harvest_id IN (
       SELECT id FROM harvest_records WHERE crop_cycle_id = cyc.id
     )
     WHERE lh.lot_id=$1
     ORDER BY cc.checked_at DESC`,
    [req.params.lot_id]
  );
  res.json({ data: rows, count: rows.length });
});

// Finance packages — consent-gated, requires 'finance' scope
r.get('/v1/finance-packages', apiKeyAuth, logUsage, requireScope('finance'), async (req, res) => {
  const { rows } = await pool.query(
    `SELECT fp.id, fp.package_type, fp.status, fp.data_snapshot, fp.valid_until,
            f.name AS farmer_name, f.location_name
     FROM finance_packages fp
     JOIN farmers f ON f.id = fp.farmer_id
     WHERE fp.org_id=$1 AND fp.status IN ('shared','under_review','approved')`,
    [req.user.org_id]
  );
  res.json({ data: rows, count: rows.length });
});

// ESG summary for buyers / donors
r.get('/v1/esg-summary', apiKeyAuth, logUsage, requireScope('read'), async (req, res) => {
  const [reports, carbon] = await Promise.all([
    pool.query(
      `SELECT report_type, status, period_start, period_end
       FROM esg_reports WHERE org_id=$1 AND status='published' ORDER BY period_start DESC LIMIT 10`,
      [req.user.org_id]
    ),
    pool.query(
      `SELECT activity, ROUND(SUM(co2e_kg)::numeric, 2) AS total_co2e_kg
       FROM carbon_records WHERE org_id=$1 GROUP BY activity`,
      [req.user.org_id]
    ),
  ]);
  res.json({ published_reports: reports.rows, carbon_by_activity: carbon.rows });
});

// ── Farmer data portability (JWT auth — farmer owns their data) ───────────
r.get('/v1/my-data/:farmer_id', authenticate, owns('farmer', 'farmer_id'), async (req, res) => {
  const { farmer_id } = req.params;
  const [farmer, farms, applications, harvests, deliveries, training] = await Promise.all([
    pool.query(`SELECT id, name, phone, location_name, language, created_at FROM farmers WHERE id=$1`, [farmer_id]),
    pool.query(`SELECT id, name, village, county FROM farms WHERE farmer_id=$1`, [farmer_id]),
    pool.query(
      `SELECT ar.applied_at, ar.rate_per_ha, ar.unit, ar.reason,
              ip.trade_name, ip.active_ingredient, cyc.crop, cyc.destination
       FROM application_records ar
       JOIN crop_cycles cyc ON cyc.id = ar.crop_cycle_id
       JOIN plots p ON p.id = cyc.plot_id
       JOIN farms fm ON fm.id = p.farm_id
       LEFT JOIN input_products ip ON ip.id = ar.input_id
       WHERE fm.farmer_id=$1 ORDER BY ar.applied_at DESC`, [farmer_id]
    ),
    pool.query(
      `SELECT hr.harvested_at, hr.quantity_kg, hr.grade, cyc.crop
       FROM harvest_records hr
       JOIN crop_cycles cyc ON cyc.id = hr.crop_cycle_id
       JOIN plots p ON p.id = cyc.plot_id
       JOIN farms fm ON fm.id = p.farm_id
       WHERE fm.farmer_id=$1 ORDER BY hr.harvested_at DESC`, [farmer_id]
    ),
    pool.query(
      `SELECT receipt_code, delivered_at, quantity_kg, price_per_kg, total_amount, payment_status
       FROM delivery_receipts WHERE farmer_id=$1 ORDER BY delivered_at DESC`, [farmer_id]
    ),
    pool.query(
      `SELECT tl.title_en, tl.category, tp.completed_at, tp.channel
       FROM training_progress tp
       JOIN training_lessons tl ON tl.id = tp.lesson_id
       WHERE tp.farmer_id=$1 ORDER BY tp.completed_at DESC`, [farmer_id]
    ),
  ]);
  if (!farmer.rows[0]) return res.status(404).json({ error: 'Farmer not found' });
  res.json({
    exported_at: new Date().toISOString(),
    farmer: farmer.rows[0],
    farms: farms.rows,
    spray_records: applications.rows,
    harvests: harvests.rows,
    deliveries: deliveries.rows,
    training: training.rows,
  });
});

// ── API docs ───────────────────────────────────────────────────────────────
r.get('/docs', (req, res) => {
  res.json({
    version: '2.0',
    base_url: '/api/open',
    auth: 'Pass your API key in the X-Api-Key header',
    scopes: {
      read: 'Farmers, lots, consignments, compliance, ESG',
      finance: 'Consent-gated finance packages',
      write: 'Reserved for future write endpoints',
      admin: 'All scopes',
    },
    endpoints: [
      { method: 'GET', path: '/api/open/v1/farmers',            scope: 'read',    description: 'List farmers' },
      { method: 'GET', path: '/api/open/v1/lots',               scope: 'read',    description: 'List lots with vouch scores' },
      { method: 'GET', path: '/api/open/v1/consignments',       scope: 'read',    description: 'List consignments' },
      { method: 'GET', path: '/api/open/v1/compliance/:lot_id', scope: 'read',    description: 'Compliance checks for a lot' },
      { method: 'GET', path: '/api/open/v1/finance-packages',   scope: 'finance', description: 'Consent-gated finance packages' },
      { method: 'GET', path: '/api/open/v1/esg-summary',        scope: 'read',    description: 'Published ESG and carbon summary' },
      { method: 'GET', path: '/api/open/v1/my-data/:farmer_id', scope: 'jwt',     description: 'Full data export for a farmer' },
    ],
  });
});

export default r;
