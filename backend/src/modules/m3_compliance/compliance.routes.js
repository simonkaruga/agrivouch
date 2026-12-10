import { Router } from 'express';
import { body } from 'express-validator';
import pool from '../../db/pool.js';
import { can, canAny } from '../../auth/permissions.js';
import { owns } from '../../lib/tenancy.js';
import { authenticate, authorize } from '../../middleware/auth.js';
import { validate } from '../../middleware/validate.js';
import { runComplianceCheck, evaluateForCycle } from './engine.js';
import { appendEvent, withTransaction } from '../../ledger/ledger.js';
import { farmDay } from '../../compliance/evaluateSpray.js';
import { parseMrlCsv, parsePcpbCsv } from '../../compliance/importers.js';
import { HttpError } from '../../lib/tenancy.js';

const csvBody = (req) => (typeof req.body === 'string' ? req.body : req.body?.csv);
const stamp = () => new Date().toISOString().replace(/\D/g, '').slice(0, 14); // yyyymmddHHMMss (UTC)
const dayBefore = (day) => new Date(Date.parse(`${day}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);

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

// GET /api/compliance/field-cache — everything the field app needs to run the guardrail offline.
router.get('/field-cache', canAny('farmops.write', 'packhouse.write'), async (req, res) => {
  const day = farmDay(new Date());
  const [packs, pcpb, products, cycles, lots] = await Promise.all([
    pool.query(
      `SELECT DISTINCT ON (crop, destination) id, crop, destination, version, effective_from, verification_status, rules
       FROM rule_packs WHERE effective_from <= $1::date AND (effective_to IS NULL OR effective_to >= $1::date)
       ORDER BY crop, destination, effective_from DESC, created_at DESC`, [day]),
    pool.query('SELECT active_ingredient, crop, registered, reg_no, imported_at FROM pcpb_registrations'),
    pool.query('SELECT id, trade_name, active_ingredient, pcpb_reg_no FROM input_products ORDER BY trade_name'),
    pool.query(
      `SELECT cc.id, cc.crop, cc.destination, cc.destination_country, cc.expected_harvest_at, cc.planted_at,
         p.id AS plot_id, p.name AS plot_name, fm.id AS farm_id, fm.name AS farm_name, f.id AS farmer_id, f.name AS farmer_name
       FROM crop_cycles cc JOIN plots p ON p.id = cc.plot_id JOIN farms fm ON fm.id = p.farm_id JOIN farmers f ON f.id = fm.farmer_id
       WHERE fm.org_id = $1 ORDER BY cc.created_at DESC`, [req.user.org_id]),
    pool.query(
      `SELECT id, lot_code, passport_code, crop, destination, status, created_at FROM lots
       WHERE org_id = $1 AND status NOT IN ('delivered','rejected') ORDER BY created_at DESC LIMIT 500`, [req.user.org_id]),
  ]);
  res.json({ generated_at: new Date().toISOString(), day, packs: packs.rows, pcpb: pcpb.rows, products: products.rows,
    cycles: cycles.rows, lots: lots.rows });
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

// POST /api/compliance/rule-packs/:id/import — new unverified version with substances replaced
router.post('/rule-packs/:id/import', can('reference.write'), async (req, res) => {
  const { substances } = parseMrlCsv(csvBody(req)); // throws ImportError → 422 before anything is written
  const today = farmDay(new Date());
  const created = await withTransaction(async (client) => {
    const { rows: [old] } = await client.query('SELECT * FROM rule_packs WHERE id=$1 FOR UPDATE', [req.params.id]);
    if (!old) throw new HttpError(404, 'Rule pack not found');
    const baseVersion = old.version.split('+import.')[0];
    let version = `${baseVersion}+import.${stamp()}`;
    const { rows: [{ n }] } = await client.query(
      `SELECT count(*)::int n FROM rule_packs WHERE crop=$1 AND destination=$2 AND (version=$3 OR version LIKE $3 || '.%')`,
      [old.crop, old.destination, version]);
    if (n) version += `.${n + 1}`;
    const { rows: [pack] } = await client.query(
      `INSERT INTO rule_packs (crop, destination, version, effective_from, rules, verification_status, source_url)
       VALUES ($1,$2,$3,$4,$5,'unverified',$6) RETURNING *`,
      [old.crop, old.destination, version, today,
       JSON.stringify({ ...old.rules, substances }), old.source_url]
    );
    await client.query(`UPDATE rule_packs SET effective_to = GREATEST(effective_from, $1::date) WHERE id=$2`, [dayBefore(today), old.id]);
    await appendEvent(client, { orgId: req.user.org_id, type: 'rulepack.imported', entity: 'rule_pack', entityId: pack.id, actorId: req.user.id,
      payload: { replaces: old.id, version: pack.version, substances: substances.length } });
    return pack;
  });
  res.status(201).json(created);
});

// POST /api/compliance/rule-packs/:id/verify — a compliance specialist signs off the pack
router.post('/rule-packs/:id/verify', can('reference.write'), async (req, res) => {
  const pack = await withTransaction(async (client) => {
    const { rows: [p] } = await client.query(
      `UPDATE rule_packs SET verification_status='verified', verified_by=$1, verified_at=NOW() WHERE id=$2 RETURNING *`,
      [req.user.id, req.params.id]);
    if (!p) throw new HttpError(404, 'Rule pack not found');
    await appendEvent(client, { orgId: req.user.org_id, type: 'rulepack.verified', entity: 'rule_pack', entityId: p.id, actorId: req.user.id,
      payload: { version: p.version, crop: p.crop, destination: p.destination } });
    return p;
  });
  res.json(pack);
});

// POST /api/compliance/pcpb/import — upsert PCPB registrations (all rows or none)
router.post('/pcpb/import', can('reference.write'), async (req, res) => {
  const rows = parsePcpbCsv(csvBody(req));
  await withTransaction(async (client) => {
    for (const r of rows) {
      await client.query(
        `INSERT INTO pcpb_registrations (active_ingredient, crop, registered, reg_no, trade_name, source)
         VALUES ($1,$2,$3,$4,$5,'PCPB CSV import')
         ON CONFLICT (active_ingredient, crop, reg_no) DO UPDATE
           SET registered=EXCLUDED.registered, trade_name=EXCLUDED.trade_name, imported_at=NOW()`,
        [r.active_ingredient, r.crop, r.registered, r.reg_no, r.trade_name]);
    }
    await appendEvent(client, { orgId: req.user.org_id, type: 'pcpb.imported', entity: 'pcpb_register', actorId: req.user.id,
      payload: { rows: rows.length } });
  });
  res.json({ imported: rows.length });
});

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
