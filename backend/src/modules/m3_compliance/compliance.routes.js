import { Router } from 'express';
import { body } from 'express-validator';
import pool from '../../db/pool.js';
import { can } from '../../auth/permissions.js';
import { owns } from '../../lib/tenancy.js';
import { authenticate, authorize } from '../../middleware/auth.js';
import { validate } from '../../middleware/validate.js';
import { runComplianceCheck, evaluateForCycle } from './engine.js';
import { appendEvent, withTransaction } from '../../ledger/ledger.js';
import { farmDay } from '../../compliance/evaluateSpray.js';

const router = Router();
router.use(authenticate);

// GET /api/compliance/rule-packs
router.get('/rule-packs', async (req, res) => {
  const { rows } = await pool.query(
    `SELECT id, crop, destination, version, effective_from, effective_to, verification_status, verified_at,
       rules->'destination_notes' as notes
     FROM rule_packs ORDER BY crop, destination, effective_from DESC`
  );
  res.json(rows);
});

// GET /api/compliance/rule-packs/active — packs in force today, for offline caching on field devices
router.get('/rule-packs/active', async (req, res) => {
  const { rows } = await pool.query(
    `SELECT DISTINCT ON (crop, destination) id, crop, destination, version, effective_from, verification_status, rules
     FROM rule_packs
     WHERE effective_from <= $1::date AND (effective_to IS NULL OR effective_to >= $1::date)
     ORDER BY crop, destination, effective_from DESC, created_at DESC`,
    [farmDay(new Date())]
  );
  res.json(rows);
});

// POST /api/compliance/guardrail — check a spray BEFORE it happens. Records nothing but a ledger event.
router.post('/guardrail',
  can('farmops.write'),
  body('crop_cycle_id').isUUID(),
  body('input_id').optional({ values: 'null' }).isUUID(),
  body('active_ingredient').optional({ values: 'null' }).isString().trim().notEmpty(),
  body('applied_at').optional({ values: 'null' }).isISO8601(),
  body('planned_harvest_at').optional({ values: 'null' }).isISO8601(),
  body().custom((b) => { if (!b.input_id && !b.active_ingredient) throw new Error('input_id or active_ingredient is required'); return true; }),
  validate,
  async (req, res) => {
    const { crop_cycle_id, input_id, applied_at, planned_harvest_at } = req.body;
    const { rows: [cycle] } = await pool.query('SELECT * FROM crop_cycles WHERE id=$1', [crop_cycle_id]);
    let ai = req.body.active_ingredient;
    let trade_name = null;
    if (input_id) {
      const { rows: [p] } = await pool.query('SELECT trade_name, active_ingredient FROM input_products WHERE id=$1', [input_id]);
      if (!p) return res.status(404).json({ error: 'Product not found' });
      ai = p.active_ingredient || p.trade_name;
      trade_name = p.trade_name;
    }
    const verdict = await evaluateForCycle(cycle, { activeIngredient: ai, appliedAt: applied_at, plannedHarvestAt: planned_harvest_at });
    await withTransaction((client) => appendEvent(client, {
      orgId: req.user.org_id, type: 'guardrail.checked', entity: 'crop_cycle', entityId: crop_cycle_id, actorId: req.user.id,
      deviceId: req.get('x-device-id'),
      payload: { active_ingredient: ai, input_id: input_id ?? null, trade_name, verdict: verdict.verdict,
        codes: verdict.reasons.map((r) => r.code), rule_pack_id: verdict.rulePackId, rule_pack_version: verdict.rulePackVersion },
    }));
    res.json(verdict);
  }
);

// GET /api/compliance/rule-packs/:id
router.get('/rule-packs/:id', async (req, res) => {
  const { rows } = await pool.query(`SELECT * FROM rule_packs WHERE id=$1`, [req.params.id]);
  if (!rows[0]) return res.status(404).json({ error: 'Not found' });
  res.json(rows[0]);
});

// POST /api/compliance/rule-packs — admin only
router.post('/rule-packs',
  can('reference.write'),
  body('crop').notEmpty(),
  body('destination').notEmpty(),
  body('version').notEmpty(),
  body('effective_from').isISO8601(),
  body('rules').isObject(),
  validate,
  async (req, res) => {
    const { crop, destination, version, effective_from, effective_to, rules } = req.body;
    const { rows } = await pool.query(
      `INSERT INTO rule_packs (crop, destination, version, effective_from, effective_to, rules)
       VALUES ($1,$2,$3,$4,$5,$6) RETURNING *`,
      [crop, destination, version, effective_from, effective_to ?? null, JSON.stringify(rules)]
    );
    res.status(201).json(rows[0]);
  }
);

// POST /api/compliance/rule-packs/:id/overlay — add/update a country overlay
router.post('/rule-packs/:id/overlay',
  can('reference.write'),
  async (req, res) => {
    const { country_code, suspended_substances, notes } = req.body;
    if (!country_code || !Array.isArray(suspended_substances)) {
      return res.status(400).json({ error: 'country_code and suspended_substances[] required' });
    }
    const { rows: existing } = await pool.query(`SELECT rules FROM rule_packs WHERE id=$1`, [req.params.id]);
    if (!existing[0]) return res.status(404).json({ error: 'Rule pack not found' });

    const rules = existing[0].rules;
    if (!rules.country_overlays) rules.country_overlays = {};
    const today = farmDay(new Date());
    rules.country_overlays[country_code] = {
      suspended_substances: suspended_substances.map((x) => ({ ...x, source: x.source || x.reason || 'Country overlay', effective_from: x.effective_from || today })),
      notes, updated_at: new Date().toISOString(),
    };

    const { rows } = await pool.query(
      `UPDATE rule_packs SET rules=$1 WHERE id=$2 RETURNING id, crop, destination, version, rules->'country_overlays' AS overlays`,
      [JSON.stringify(rules), req.params.id]
    );
    res.json(rows[0]);
  }
);

// DELETE /api/compliance/rule-packs/:id/overlay/:country_code
router.delete('/rule-packs/:id/overlay/:country_code',
  can('reference.write'),
  async (req, res) => {
    const { rows: existing } = await pool.query(`SELECT rules FROM rule_packs WHERE id=$1`, [req.params.id]);
    if (!existing[0]) return res.status(404).json({ error: 'Rule pack not found' });
    const rules = existing[0].rules;
    delete rules.country_overlays?.[req.params.country_code];
    await pool.query(`UPDATE rule_packs SET rules=$1 WHERE id=$2`, [JSON.stringify(rules), req.params.id]);
    res.json({ removed: req.params.country_code });
  }
);

// GET /api/compliance/checks — checks for org
router.get('/checks', async (req, res) => {
  const { status, crop_cycle_id } = req.query;
  let q = `SELECT cc.*, ar.applied_at, ar.geo_lat, ar.geo_lng,
     ip.trade_name, ip.active_ingredient,
     cyc.crop, cyc.destination,
     f.name as farmer_name, fm.name as farm_name
   FROM compliance_checks cc
   JOIN application_records ar ON ar.id = cc.application_id
   JOIN crop_cycles cyc ON cyc.id = ar.crop_cycle_id
   JOIN plots p ON p.id = cyc.plot_id
   JOIN farms fm ON fm.id = p.farm_id
   JOIN farmers f ON f.id = fm.farmer_id
   LEFT JOIN input_products ip ON ip.id = ar.input_id
   WHERE fm.org_id=$1`;
  const params = [req.user.org_id];
  if (status) { q += ` AND cc.status=$${params.length+1}`; params.push(status); }
  if (crop_cycle_id) { q += ` AND ar.crop_cycle_id=$${params.length+1}`; params.push(crop_cycle_id); }
  q += ` ORDER BY cc.checked_at DESC LIMIT 200`;
  const { rows } = await pool.query(q, params);
  res.json(rows);
});

// POST /api/compliance/check/:applicationId — re-run check
router.post('/check/:applicationId', owns('application', 'applicationId'),
  can('compliance.manage'),
  async (req, res) => {
    const check = await runComplianceCheck(req.params.applicationId);
    if (!check) return res.status(404).json({ error: 'Application record not found' });
    res.json(check);
  }
);

// GET /api/compliance/alerts
router.get('/alerts', async (req, res) => {
  const { status } = req.query;
  let q = `SELECT a.*, f.name as farmer_name, f.phone as farmer_phone
   FROM alerts a
   LEFT JOIN farmers f ON f.id = a.farmer_id
   WHERE (f.org_id=$1 OR a.user_id IN (
     SELECT id FROM users WHERE org_id=$1
   ))`;
  const params = [req.user.org_id];
  if (status) { q += ` AND a.status=$2`; params.push(status); }
  q += ` ORDER BY a.created_at DESC LIMIT 200`;
  const { rows } = await pool.query(q, params);
  res.json(rows);
});

// GET /api/compliance/vouch-score/farm/:farmId
router.get('/vouch-score/farm/:farmId', owns('farm', 'farmId'), async (req, res) => {
  const { rows } = await pool.query(
    `SELECT
       AVG(cc.vouch_score)::integer as avg_score,
       COUNT(cc.id) as total_checks,
       COUNT(CASE WHEN cc.status='fail' THEN 1 END) as failures,
       COUNT(CASE WHEN cc.status='warn' THEN 1 END) as warnings,
       COUNT(CASE WHEN cc.status='pass' THEN 1 END) as passes
     FROM compliance_checks cc
     JOIN application_records ar ON ar.id = cc.application_id
     JOIN crop_cycles cyc ON cyc.id = ar.crop_cycle_id
     JOIN plots p ON p.id = cyc.plot_id
     JOIN farms fm ON fm.id = p.farm_id
     WHERE fm.id=$1 AND fm.org_id=$2`,
    [req.params.farmId, req.user.org_id]
  );
  res.json(rows[0]);
});

// GET /api/compliance/dashboard — org-level summary
router.get('/dashboard', async (req, res) => {
  const { rows } = await pool.query(
    `SELECT
       COUNT(DISTINCT fm.id) as total_farms,
       COUNT(DISTINCT f.id) as total_farmers,
       COUNT(ar.id) as total_applications,
       COUNT(CASE WHEN cc.status='fail' THEN 1 END) as failed_checks,
       COUNT(CASE WHEN cc.status='warn' THEN 1 END) as warned_checks,
       COUNT(CASE WHEN cc.status='pass' THEN 1 END) as passed_checks,
       AVG(cc.vouch_score)::integer as avg_vouch_score,
       COUNT(CASE WHEN a.status='pending' THEN 1 END) as pending_alerts
     FROM farms fm
     JOIN farmers f ON f.id = fm.farmer_id
     LEFT JOIN plots p ON p.farm_id = fm.id
     LEFT JOIN crop_cycles cyc ON cyc.plot_id = p.id
     LEFT JOIN application_records ar ON ar.crop_cycle_id = cyc.id
     LEFT JOIN compliance_checks cc ON cc.application_id = ar.id
     LEFT JOIN alerts a ON a.farmer_id = f.id
     WHERE fm.org_id=$1`,
    [req.user.org_id]
  );
  res.json(rows[0]);
});

export default router;
