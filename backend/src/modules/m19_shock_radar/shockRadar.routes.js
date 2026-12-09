import { Router } from 'express';
import pool from '../../db/pool.js';
import { can } from '../../auth/permissions.js';
import { authenticate } from '../../middleware/auth.js';

const r = Router();
r.use(authenticate);

// List shock events
r.get('/', async (req, res) => {
  const { status } = req.query;
  const { rows } = await pool.query(
    `SELECT * FROM shock_events ${status ? 'WHERE status=$1' : ''} ORDER BY created_at DESC`,
    status ? [status] : []
  );
  res.json(rows);
});

// Create shock event
r.post('/', can('reference.write'), async (req, res) => {
  const { event_type, title, description, affected_crops, affected_markets, severity, source, effective_from, effective_to } = req.body;
  const { rows } = await pool.query(
    `INSERT INTO shock_events (event_type, title, description, affected_crops, affected_markets, severity, source, effective_from, effective_to)
     VALUES ($1,$2,$3,$4::jsonb,$5::jsonb,$6,$7,$8,$9) RETURNING *`,
    [event_type, title, description,
      affected_crops ? JSON.stringify(affected_crops) : null,
      affected_markets ? JSON.stringify(affected_markets) : null,
      severity, source, effective_from, effective_to]
  );
  res.status(201).json(rows[0]);
});

// Update status
r.patch('/:id/status', can('reference.write'), async (req, res) => {
  const { status } = req.body;
  const { rows } = await pool.query(
    `UPDATE shock_events SET status=$1 WHERE id=$2 RETURNING *`,
    [status, req.params.id]
  );
  if (!rows[0]) return res.status(404).json({ error: 'Not found' });
  res.json(rows[0]);
});

// Flag affected consignments for a shock event
r.post('/:id/flag-consignments', async (req, res) => {
  const { id } = req.params;
  const event = await pool.query(`SELECT * FROM shock_events WHERE id=$1`, [id]);
  if (!event.rows[0]) return res.status(404).json({ error: 'Not found' });

  const { affected_crops, affected_markets } = event.rows[0];

  // Find consignments matching affected crops/markets
  const { rows: consignments } = await pool.query(
    `SELECT DISTINCT c.id FROM consignments c
     JOIN consignment_lots cl ON cl.consignment_id = c.id
     JOIN lots l ON l.id = cl.lot_id
     WHERE c.org_id=$1
       AND ($2::jsonb IS NULL OR l.crop = ANY(SELECT jsonb_array_elements_text($2::jsonb)))
       AND ($3::jsonb IS NULL OR c.destination = ANY(SELECT jsonb_array_elements_text($3::jsonb)))
       AND c.status NOT IN ('delivered','rejected')`,
    [req.user.org_id, affected_crops ? JSON.stringify(affected_crops) : null, affected_markets ? JSON.stringify(affected_markets) : null]
  );

  let flagged = 0;
  for (const c of consignments) {
    await pool.query(
      `INSERT INTO shock_consignment_flags (shock_id, consignment_id, reason)
       VALUES ($1,$2,$3) ON CONFLICT DO NOTHING`,
      [id, c.id, `Auto-flagged: ${event.rows[0].title}`]
    );
    flagged++;
  }
  res.json({ flagged, consignment_ids: consignments.map(c => c.id) });
});

// Get flagged consignments for a shock event
r.get('/:id/flagged', async (req, res) => {
  const { rows } = await pool.query(
    `SELECT scf.*, c.consignment_code, c.destination, c.status AS consignment_status
     FROM shock_consignment_flags scf
     JOIN consignments c ON c.id = scf.consignment_id
     WHERE scf.shock_id=$1`,
    [req.params.id]
  );
  res.json(rows);
});

// Dashboard summary
r.get('/dashboard/summary', async (req, res) => {
  const { rows } = await pool.query(
    `SELECT
       COUNT(*) FILTER (WHERE status='active') AS active_events,
       COUNT(*) FILTER (WHERE severity='critical' AND status='active') AS critical_events,
       COUNT(*) FILTER (WHERE status='monitoring') AS monitoring_events,
       COUNT(*) FILTER (WHERE status='resolved') AS resolved_events
     FROM shock_events`
  );
  res.json(rows[0]);
});

export default r;
