import { Router } from 'express';
import { body } from 'express-validator';
import pool from '../../db/pool.js';
import { appendEvent, withTransaction } from '../../ledger/ledger.js';
import { owns } from '../../lib/tenancy.js';
import { authenticate, authorize } from '../../middleware/auth.js';
import { validate } from '../../middleware/validate.js';
import { auditLog } from '../../middleware/auditLog.js';
import { can } from '../../auth/permissions.js';
import { gatherLot } from '../../compliance/gatherLot.js';
import { evaluateRelease, aggregateReleases } from '../../compliance/release.js';

async function lotRelease(lotId) {
  return evaluateRelease(await gatherLot(lotId), { stage: 'packing' });
}

async function consignmentRelease(consignmentId) {
  const { rows: lots } = await pool.query(
    `SELECT l.id, l.lot_code FROM consignment_lots cl JOIN lots l ON l.id = cl.lot_id WHERE cl.consignment_id=$1 ORDER BY l.lot_code`,
    [consignmentId]);
  const { rows: documents } = await pool.query('SELECT doc_type, status FROM export_documents WHERE consignment_id=$1', [consignmentId]);
  const results = [];
  for (const lot of lots) results.push({ lot, result: evaluateRelease(await gatherLot(lot.id), { stage: 'shipping', documents }) });
  return aggregateReleases(results);
}

const router = Router();
router.use(authenticate);

// ─── Lots ─────────────────────────────────────────────────────────────────────

router.get('/lots', async (req, res) => {
  const { rows } = await pool.query(
    `SELECT l.*,
       COUNT(lh.harvest_id) as harvest_count,
       SUM(hr.quantity_kg) as total_kg
     FROM lots l
     LEFT JOIN lot_harvests lh ON lh.lot_id = l.id
     LEFT JOIN harvest_records hr ON hr.id = lh.harvest_id
     WHERE l.org_id=$1
     GROUP BY l.id ORDER BY l.created_at DESC`,
    [req.user.org_id]
  );
  res.json(rows);
});

router.get('/lots/:id', owns('lot', 'id'), async (req, res) => {
  const { rows } = await pool.query(
    `SELECT l.*,
       json_agg(DISTINCT jsonb_build_object(
         'harvest_id', hr.id,
         'harvested_at', hr.harvested_at,
         'quantity_kg', hr.quantity_kg,
         'grade', hr.grade,
         'farmer_name', f.name,
         'farm_name', fm.name,
         'plot_name', p.name,
         'crop', cyc.crop
       )) FILTER (WHERE hr.id IS NOT NULL) as lineage
     FROM lots l
     LEFT JOIN lot_harvests lh ON lh.lot_id = l.id
     LEFT JOIN harvest_records hr ON hr.id = lh.harvest_id
     LEFT JOIN crop_cycles cyc ON cyc.id = hr.crop_cycle_id
     LEFT JOIN plots p ON p.id = cyc.plot_id
     LEFT JOIN farms fm ON fm.id = p.farm_id
     LEFT JOIN farmers f ON f.id = fm.farmer_id
     WHERE l.id=$1 AND l.org_id=$2
     GROUP BY l.id`,
    [req.params.id, req.user.org_id]
  );
  if (!rows[0]) return res.status(404).json({ error: 'Not found' });
  res.json({ ...rows[0], passport_url: `/v/${rows[0].passport_code}` });
});

router.post('/lots',
  authorize('admin','exporter_manager','packhouse'),
  body('lot_code').notEmpty(),
  body('crop').notEmpty(),
  body('destination').notEmpty(),
  body('destination_country').optional({ values: 'null' }).isISO31661Alpha2(),
  validate,
  auditLog('create', 'lot'),
  async (req, res) => {
    const { lot_code, crop, destination, quantity_kg } = req.body;
    const destination_country = req.body.destination_country?.toUpperCase() ?? null;
    const lot = await withTransaction(async (client) => {
      const { rows } = await client.query(
        `INSERT INTO lots (org_id, lot_code, crop, destination, destination_country, quantity_kg)
         VALUES ($1,$2,$3,$4,$5,$6) RETURNING *`,
        [req.user.org_id, lot_code, crop, destination, destination_country, quantity_kg]
      );
      await appendEvent(client, { orgId: req.user.org_id, type: 'lot.created', entity: 'lot', entityId: rows[0].id,
        payload: { lot_code, crop, destination, destination_country, quantity_kg }, actorId: req.user.id });
      return rows[0];
    });
    res.status(201).json(lot);
  }
);

// POST /api/traceability/lots/:id/harvests — link harvests to lot
router.post('/lots/:id/harvests', owns('lot', 'id'),
  authorize('admin','exporter_manager','packhouse'),
  body('harvest_ids').isArray({ min: 1 }),
  validate,
  async (req, res) => {
    const { harvest_ids } = req.body;
    await withTransaction(async (client) => {
      const linked = [];
      for (const hid of harvest_ids) {
        const r = await client.query(
          `INSERT INTO lot_harvests (lot_id, harvest_id) VALUES ($1,$2) ON CONFLICT DO NOTHING RETURNING harvest_id`,
          [req.params.id, hid]
        );
        if (r.rows[0]) linked.push(hid);
      }
      if (linked.length) {
        await appendEvent(client, { orgId: req.user.org_id, type: 'lot.harvest_linked', entity: 'lot', entityId: req.params.id,
          payload: { harvest_ids: linked }, actorId: req.user.id });
      }
    });
    const { score } = await lotRelease(req.params.id);
    await pool.query('UPDATE lots SET vouch_score=$1 WHERE id=$2', [score, req.params.id]);
    res.json({ message: 'Harvests linked', vouch_score: score });
  }
);

// GET /api/traceability/lots/:id/release — live, explainable release decision for packing
router.get('/lots/:id/release', owns('lot', 'id'), async (req, res) => {
  res.json(await lotRelease(req.params.id));
});

// POST /api/traceability/lots/:id/release — record the decision (with the rule-pack version it used)
router.post('/lots/:id/release', owns('lot', 'id'), can('compliance.manage'), async (req, res) => {
  const r = await lotRelease(req.params.id);
  const row = await withTransaction(async (client) => {
    const { rows: [d] } = await client.query(
      `INSERT INTO release_decisions (org_id, lot_id, stage, decision, score, components, blockers, rule_pack_version, decided_by)
       VALUES ($1,$2,'packing',$3,$4,$5,$6,$7,$8) RETURNING *`,
      [req.user.org_id, req.params.id, r.decision, r.score, JSON.stringify(r.components), JSON.stringify(r.blockers), r.rulePackVersion, req.user.id]);
    await client.query('UPDATE lots SET vouch_score=$1 WHERE id=$2', [r.score, req.params.id]);
    await appendEvent(client, { orgId: req.user.org_id, type: 'lot.release_decided', entity: 'lot', entityId: req.params.id, actorId: req.user.id,
      payload: { release_decision_id: d.id, stage: 'packing', decision: r.decision, score: r.score, blockers: r.blockers.map((b) => b.code),
        rule_pack_version: r.rulePackVersion, verified: r.verified } });
    return d;
  });
  res.status(201).json({ ...row, verified: r.verified, sprays: r.sprays });
});

// PATCH /api/traceability/lots/:id/status
router.patch('/lots/:id/status', owns('lot', 'id'),
  authorize('admin','exporter_manager','packhouse'),
  body('status').isIn(['open','packed','dispatched','delivered','rejected']),
  validate,
  auditLog('update_status', 'lot'),
  async (req, res) => {
    const { rows } = await pool.query(
      `UPDATE lots SET status=$1 WHERE id=$2 AND org_id=$3 RETURNING *`,
      [req.body.status, req.params.id, req.user.org_id]
    );
    if (!rows[0]) return res.status(404).json({ error: 'Not found' });
    res.json(rows[0]);
  }
);

// ─── Consignments ─────────────────────────────────────────────────────────────

router.get('/consignments', async (req, res) => {
  const { rows } = await pool.query(
    `SELECT c.*,
       COUNT(cl.lot_id) as lot_count,
       AVG(l.vouch_score)::integer as avg_vouch_score
     FROM consignments c
     LEFT JOIN consignment_lots cl ON cl.consignment_id = c.id
     LEFT JOIN lots l ON l.id = cl.lot_id
     WHERE c.org_id=$1
     GROUP BY c.id ORDER BY c.created_at DESC`,
    [req.user.org_id]
  );
  res.json(rows);
});

router.get('/consignments/:id', owns('consignment', 'id'), async (req, res) => {
  const { rows } = await pool.query(
    `SELECT c.*,
       json_agg(DISTINCT jsonb_build_object(
         'lot_id', l.id, 'lot_code', l.lot_code, 'crop', l.crop,
         'quantity_kg', l.quantity_kg, 'status', l.status, 'vouch_score', l.vouch_score
       )) FILTER (WHERE l.id IS NOT NULL) as lots
     FROM consignments c
     LEFT JOIN consignment_lots cl ON cl.consignment_id = c.id
     LEFT JOIN lots l ON l.id = cl.lot_id
     WHERE c.id=$1 AND c.org_id=$2
     GROUP BY c.id`,
    [req.params.id, req.user.org_id]
  );
  if (!rows[0]) return res.status(404).json({ error: 'Not found' });
  res.json(rows[0]);
});

router.post('/consignments',
  authorize('admin','exporter_manager'),
  body('consignment_code').notEmpty(),
  body('destination').notEmpty(),
  body('destination_country').optional({ values: 'null' }).isISO31661Alpha2(),
  validate,
  auditLog('create', 'consignment'),
  async (req, res) => {
    const { consignment_code, destination, flight_ref, departure_at } = req.body;
    const destination_country = req.body.destination_country?.toUpperCase() ?? null;
    const { rows } = await pool.query(
      `INSERT INTO consignments (org_id, consignment_code, destination, destination_country, flight_ref, departure_at)
       VALUES ($1,$2,$3,$4,$5,$6) RETURNING *`,
      [req.user.org_id, consignment_code, destination, destination_country, flight_ref, departure_at]
    );
    res.status(201).json(rows[0]);
  }
);

// POST /api/traceability/consignments/:id/lots
router.post('/consignments/:id/lots', owns('consignment', 'id'),
  authorize('admin','exporter_manager'),
  body('lot_ids').isArray({ min: 1 }),
  validate,
  async (req, res) => {
    for (const lid of req.body.lot_ids) {
      await pool.query(
        `INSERT INTO consignment_lots (consignment_id, lot_id) VALUES ($1,$2) ON CONFLICT DO NOTHING`,
        [req.params.id, lid]
      );
    }
    res.json({ message: 'Lots linked to consignment' });
  }
);

// PATCH /api/traceability/consignments/:id/status
router.patch('/consignments/:id/status', owns('consignment', 'id'),
  authorize('admin','exporter_manager'),
  body('status').isIn(['preparing','documents_ready','cleared','in_transit','delivered','rejected']),
  validate,
  auditLog('update_status', 'consignment'),
  async (req, res) => {
    const { rows } = await pool.query(
      `UPDATE consignments SET status=$1 WHERE id=$2 AND org_id=$3 RETURNING *`,
      [req.body.status, req.params.id, req.user.org_id]
    );
    if (!rows[0]) return res.status(404).json({ error: 'Not found' });
    res.json(rows[0]);
  }
);

// POST /api/traceability/lots/:id/mock-recall — timed recall drill: back to farms, forward to consignments
router.post('/lots/:id/mock-recall', owns('lot', 'id'), can('compliance.manage'), async (req, res) => {
  const startedAt = new Date();
  const t0 = process.hrtime.bigint();
  const { rows: farms } = await pool.query(
    `SELECT fm.id AS farm_id, fm.name AS farm_name, fm.county, fm.village, f.id AS farmer_id, f.name AS farmer_name,
       f.phone AS farmer_phone, json_agg(json_build_object('plot', p.name, 'harvested_at', hr.harvested_at, 'quantity_kg', hr.quantity_kg)
         ORDER BY hr.harvested_at) AS harvests
     FROM lot_harvests lh
     JOIN harvest_records hr ON hr.id = lh.harvest_id
     JOIN crop_cycles cc ON cc.id = hr.crop_cycle_id
     JOIN plots p ON p.id = cc.plot_id
     JOIN farms fm ON fm.id = p.farm_id
     JOIN farmers f ON f.id = fm.farmer_id
     WHERE lh.lot_id=$1
     GROUP BY fm.id, f.id ORDER BY fm.name`, [req.params.id]);
  const { rows: consignments } = await pool.query(
    `SELECT c.id, c.consignment_code, c.destination, c.destination_country, c.flight_ref, c.departure_at, c.status
     FROM consignment_lots cl JOIN consignments c ON c.id = cl.consignment_id WHERE cl.lot_id=$1 ORDER BY c.consignment_code`,
    [req.params.id]);
  const elapsed_ms = Number((process.hrtime.bigint() - t0) / 1_000_000n);
  const result = { farms: farms.map(({ farmer_phone, ...f }) => f), consignments };
  const drill = await withTransaction(async (client) => {
    const { rows: [d] } = await client.query(
      `INSERT INTO recall_drills (org_id, lot_id, started_at, completed_at, elapsed_ms, farms_found, result, run_by)
       VALUES ($1,$2,$3,NOW(),$4,$5,$6,$7) RETURNING id`,
      [req.user.org_id, req.params.id, startedAt, elapsed_ms, farms.length, JSON.stringify(result), req.user.id]);
    await appendEvent(client, { orgId: req.user.org_id, type: 'recall.drill_completed', entity: 'lot', entityId: req.params.id,
      actorId: req.user.id, payload: { drill_id: d.id, elapsed_ms, farms_found: farms.length, consignments: consignments.length } });
    return d;
  });
  res.status(201).json({ drill_id: drill.id, elapsed_ms, farms, consignments });
});

// GET /api/traceability/recall/:lotCode — mock recall trace
router.get('/recall/:lotCode', owns('lotCode', 'lotCode'), async (req, res) => {
  const { rows } = await pool.query(
    `SELECT l.lot_code, l.crop, l.destination, l.status, l.vouch_score,
       json_agg(DISTINCT jsonb_build_object(
         'farmer_name', f.name,
         'farmer_phone', f.phone,
         'farm_name', fm.name,
         'plot_name', p.name,
         'county', fm.county,
         'harvested_at', hr.harvested_at,
         'quantity_kg', hr.quantity_kg,
         'applications', (
           SELECT json_agg(jsonb_build_object(
             'applied_at', ar.applied_at,
             'trade_name', ip.trade_name,
             'active_ingredient', ip.active_ingredient,
             'compliance_status', cc.status,
             'vouch_score', cc.vouch_score
           ))
           FROM application_records ar
           LEFT JOIN input_products ip ON ip.id = ar.input_id
           LEFT JOIN compliance_checks cc ON cc.application_id = ar.id
           WHERE ar.crop_cycle_id = cyc.id
         )
       )) as trace
     FROM lots l
     JOIN lot_harvests lh ON lh.lot_id = l.id
     JOIN harvest_records hr ON hr.id = lh.harvest_id
     JOIN crop_cycles cyc ON cyc.id = hr.crop_cycle_id
     JOIN plots p ON p.id = cyc.plot_id
     JOIN farms fm ON fm.id = p.farm_id
     JOIN farmers f ON f.id = fm.farmer_id
     WHERE l.lot_code=$1 AND l.org_id=$2
     GROUP BY l.id`,
    [req.params.lotCode, req.user.org_id]
  );
  if (!rows[0]) return res.status(404).json({ error: 'Lot not found' });
  res.json(rows[0]);
});

// GET /api/traceability/consignments/:id/release — shipping-stage decision: worst lot wins, documents required
router.get('/consignments/:id/release', owns('consignment', 'id'), async (req, res) => {
  res.json(await consignmentRelease(req.params.id));
});

router.post('/consignments/:id/release', owns('consignment', 'id'), can('compliance.manage'), async (req, res) => {
  const r = await consignmentRelease(req.params.id);
  const row = await withTransaction(async (client) => {
    const { rows: [d] } = await client.query(
      `INSERT INTO release_decisions (org_id, consignment_id, stage, decision, score, components, blockers, rule_pack_version, decided_by)
       VALUES ($1,$2,'shipping',$3,$4,$5,$6,$7,$8) RETURNING *`,
      [req.user.org_id, req.params.id, r.decision, r.score, JSON.stringify({ lots: r.lots }), JSON.stringify(r.blockers), r.rulePackVersion, req.user.id]);
    await appendEvent(client, { orgId: req.user.org_id, type: 'consignment.release_decided', entity: 'consignment', entityId: req.params.id,
      actorId: req.user.id, payload: { release_decision_id: d.id, stage: 'shipping', decision: r.decision, score: r.score,
        blockers: r.blockers.map((b) => b.code), lots: r.lots } });
    return d;
  });
  res.status(201).json(row);
});

export default router;
