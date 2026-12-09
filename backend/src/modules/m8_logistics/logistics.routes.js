import { Router } from 'express';
import pool from '../../db/pool.js';
import { owns } from '../../lib/tenancy.js';
import { authenticate } from '../../middleware/auth.js';

const r = Router();
r.use(authenticate);

// List shipments
r.get('/', async (req, res) => {
  const { rows } = await pool.query(
    `SELECT s.*, c.consignment_code FROM shipments s
     LEFT JOIN consignments c ON c.id = s.consignment_id
     WHERE s.org_id = $1 ORDER BY s.created_at DESC`,
    [req.user.org_id]
  );
  res.json(rows);
});

// Create shipment
r.post('/', async (req, res) => {
  const { consignment_id, carrier, flight_ref, booking_ref, dest_port, etd, eta } = req.body;
  const { rows } = await pool.query(
    `INSERT INTO shipments (org_id, consignment_id, carrier, flight_ref, booking_ref, dest_port, etd, eta)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,
    [req.user.org_id, consignment_id, carrier, flight_ref, booking_ref, dest_port || 'AMS', etd, eta]
  );
  res.status(201).json(rows[0]);
});

// Update shipment status
r.patch('/:id/status', owns('shipment', 'id'), async (req, res) => {
  const { status, delay_reason, actual_departure, actual_arrival } = req.body;
  const { rows } = await pool.query(
    `UPDATE shipments SET status=$1, delay_reason=$2, actual_departure=$3, actual_arrival=$4
     WHERE id=$5 AND org_id=$6 RETURNING *`,
    [status, delay_reason, actual_departure, actual_arrival, req.params.id, req.user.org_id]
  );
  if (!rows[0]) return res.status(404).json({ error: 'Not found' });
  res.json(rows[0]);
});

// Cold chain readings for a shipment
r.get('/:id/cold-chain', owns('shipment', 'id'), async (req, res) => {
  const { rows } = await pool.query(
    `SELECT * FROM cold_chain_readings WHERE shipment_id=$1 ORDER BY recorded_at DESC LIMIT 100`,
    [req.params.id]
  );
  res.json(rows);
});

// Log cold chain reading
r.post('/:id/cold-chain', owns('shipment', 'id'), async (req, res) => {
  const { sensor_id, temp_c, humidity_pct, lat, lng } = req.body;
  const { rows } = await pool.query(
    `INSERT INTO cold_chain_readings (shipment_id, sensor_id, temp_c, humidity_pct, lat, lng)
     VALUES ($1,$2,$3,$4,$5,$6) RETURNING *`,
    [req.params.id, sensor_id, temp_c, humidity_pct, lat, lng]
  );
  res.status(201).json(rows[0]);
});

// Dashboard
r.get('/dashboard/summary', async (req, res) => {
  const { rows } = await pool.query(
    `SELECT
       COUNT(*) FILTER (WHERE status='in_transit') AS in_transit,
       COUNT(*) FILTER (WHERE status='delayed') AS delayed,
       COUNT(*) FILTER (WHERE status='delivered') AS delivered,
       COUNT(*) FILTER (WHERE status='booked' OR status='confirmed') AS upcoming
     FROM shipments WHERE org_id=$1`,
    [req.user.org_id]
  );
  res.json(rows[0]);
});

export default r;
