import { Router } from 'express';
import pool from '../../db/pool.js';
import { owns } from '../../lib/tenancy.js';
import { body } from 'express-validator';
import { validate } from '../../middleware/validate.js';
import { authenticate } from '../../middleware/auth.js';

const r = Router();
r.use(authenticate);

// ── Chat assistant ─────────────────────────────────────────────────────────
r.get('/conversations', async (req, res) => {
  const { rows } = await pool.query(
    `SELECT * FROM ai_conversations WHERE user_id=$1 ORDER BY updated_at DESC LIMIT 20`,
    [req.user.id]
  );
  res.json(rows);
});

r.post('/conversations', async (req, res) => {
  const { farmer_id, channel, language } = req.body;
  const { rows } = await pool.query(
    `INSERT INTO ai_conversations (user_id, farmer_id, channel, language, messages)
     VALUES ($1,$2,$3,$4,'[]') RETURNING *`,
    [req.user.id, farmer_id, channel || 'app', language || 'en']
  );
  res.status(201).json(rows[0]);
});

// Send a message — stub: echoes with a canned advisory response
r.post('/conversations/:id/message', owns('conversation', 'id'), body('text').isString().trim().notEmpty(), body('language').optional().isIn(['en', 'sw']), validate, async (req, res) => {
  const { text, language } = req.body;

  // Retrieve context from rule packs for a basic advisory
  const { rows: packs } = await pool.query(
    `SELECT rules FROM rule_packs WHERE effective_to IS NULL OR effective_to > CURRENT_DATE LIMIT 3`
  );

  // Simple keyword-based advisory (production would call an LLM)
  let reply = language === 'sw'
    ? 'Asante kwa swali lako. Tafadhali wasiliana na afisa wako wa shamba kwa ushauri zaidi.'
    : 'Thank you for your question. Please consult your field officer for detailed advice.';

  const lowerText = text.toLowerCase();
  if (lowerText.includes('spray') || lowerText.includes('dawa')) {
    reply = language === 'sw'
      ? 'Hakikisha unatumia dawa zilizoidhinishwa na PCPB tu. Angalia PHI kabla ya kuvuna.'
      : 'Only use PCPB-registered pesticides. Always observe the Pre-Harvest Interval (PHI) before harvesting.';
  } else if (lowerText.includes('mrl') || lowerText.includes('residue')) {
    reply = language === 'sw'
      ? 'MRL ni kiwango cha juu cha mabaki ya dawa kinachokubalika. Fuata maelekezo ya dawa.'
      : 'MRL is the Maximum Residue Level allowed. Follow label rates and PHI to stay compliant.';
  } else if (lowerText.includes('eudr') || lowerText.includes('deforestation')) {
    reply = 'EUDR requires proof that your farm plots are not on deforested land after Dec 2020. Ensure your plot boundaries are registered.';
  }

  // Append message + reply to conversation
  const { rows } = await pool.query(
    `UPDATE ai_conversations
     SET messages = messages || $1::jsonb, updated_at = NOW()
     WHERE id=$2 AND user_id=$3 RETURNING *`,
    [
      JSON.stringify([
        { role: 'user', text, ts: new Date().toISOString() },
        { role: 'assistant', text: reply, ts: new Date().toISOString() },
      ]),
      req.params.id, req.user.id,
    ]
  );
  if (!rows[0]) return res.status(404).json({ error: 'Not found' });
  res.json({ reply, conversation: rows[0] });
});

// ── Pest identification (stub — production would call image model API) ─────
r.get('/pest-ids', async (req, res) => {
  const { rows } = await pool.query(
    `SELECT pi.*, f.name AS farmer_name FROM pest_identifications pi
     JOIN farms fm ON fm.id = pi.farm_id
     LEFT JOIN farmers f ON f.id = pi.farmer_id
     WHERE fm.org_id = $1
     ORDER BY pi.created_at DESC LIMIT 50`,
    [req.user.org_id]
  );
  res.json(rows);
});

r.post('/pest-ids', async (req, res) => {
  const { farmer_id, farm_id, photo_url } = req.body;

  // Stub identification
  const stubs = [
    { pest_name: 'Thrips (Frankliniella occidentalis)', confidence: 78, advice_en: 'Apply spinosad-based insecticide. Observe 3-day PHI.', advice_sw: 'Tumia dawa ya spinosad. Subiri siku 3 kabla ya kuvuna.' },
    { pest_name: 'Leaf miner (Liriomyza huidobrensis)', confidence: 82, advice_en: 'Use yellow sticky traps. Apply abamectin if threshold exceeded.', advice_sw: 'Tumia mitego ya njano. Tumia abamectin ikiwa kiwango kimezidi.' },
    { pest_name: 'Aphids (Aphis fabae)', confidence: 71, advice_en: 'Spray with imidacloprid. Check MRL for destination market.', advice_sw: 'Nyunyiza imidacloprid. Angalia MRL ya soko la nje.' },
  ];
  const stub = stubs[Math.floor(Math.random() * stubs.length)];

  const { rows } = await pool.query(
    `INSERT INTO pest_identifications (farmer_id, farm_id, photo_url, pest_name, confidence, advice_en, advice_sw)
     VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *`,
    [farmer_id, farm_id, photo_url, stub.pest_name, stub.confidence, stub.advice_en, stub.advice_sw]
  );
  res.status(201).json(rows[0]);
});

// ── Lot rejection risk prediction ────────────────────────────────────────
r.get('/risk/:lot_id', owns('lot', 'lot_id'), async (req, res) => {
  const { lot_id } = req.params;
  const [lot, checks, lab, incidents] = await Promise.all([
    pool.query(`SELECT * FROM lots WHERE id=$1`, [lot_id]),
    pool.query(
      `SELECT AVG(cc.vouch_score) AS avg_score,
              COUNT(*) FILTER (WHERE cc.status='fail') AS fails,
              COUNT(*) FILTER (WHERE cc.status='warn') AS warns,
              jsonb_agg(cc.violations) FILTER (WHERE cc.violations IS NOT NULL) AS all_violations
       FROM compliance_checks cc
       JOIN application_records ar ON ar.id = cc.application_id
       JOIN crop_cycles cyc ON cyc.id = ar.crop_cycle_id
       JOIN plots p ON p.id = cyc.plot_id
       JOIN lot_harvests lh ON lh.harvest_id IN (SELECT id FROM harvest_records WHERE crop_cycle_id=cyc.id)
       WHERE lh.lot_id=$1`, [lot_id]
    ),
    pool.query(`SELECT status FROM lab_samples WHERE lot_id=$1`, [lot_id]),
    pool.query(`SELECT COUNT(*) AS count FROM incidents WHERE lot_id=$1`, [lot_id]),
  ]);
  if (!lot.rows[0]) return res.status(404).json({ error: 'Lot not found' });

  const score = Number(checks.rows[0]?.avg_score || 100);
  const fails = Number(checks.rows[0]?.fails || 0);
  const warns = Number(checks.rows[0]?.warns || 0);
  const labFailed = lab.rows.some(r => r.status === 'failed');
  const hasIncident = Number(incidents.rows[0]?.count || 0) > 0;

  // Simple deterministic risk model
  let risk = 'low';
  const factors = [];
  if (fails > 0) { risk = 'high'; factors.push(`${fails} compliance failure(s)`); }
  if (labFailed) { risk = 'high'; factors.push('lab residue failure'); }
  if (warns > 0 && risk !== 'high') { risk = 'medium'; factors.push(`${warns} compliance warning(s)`); }
  if (score < 60 && risk !== 'high') { risk = 'medium'; factors.push(`low avg vouch score (${Math.round(score)})`); }
  if (hasIncident) { if (risk === 'low') risk = 'medium'; factors.push('linked incident on record'); }

  res.json({
    lot_id,
    lot_code: lot.rows[0].lot_code,
    risk_level: risk,
    avg_vouch_score: Math.round(score),
    factors,
    recommendation: risk === 'high'
      ? 'Hold lot. Investigate compliance failures before dispatch.'
      : risk === 'medium'
      ? 'Review warnings and lab results before dispatch.'
      : 'Lot appears compliant. Proceed with normal checks.',
  });
});

// ── Document checker (stub) ────────────────────────────────────────────────
r.post('/check-document', async (req, res) => {
  const { doc_type, consignment_id } = req.body;
  // In production: parse uploaded doc, validate against rule pack requirements
  res.json({
    doc_type,
    consignment_id,
    status: 'stub',
    message: 'Document checker stub — production would validate document content against destination requirements.',
    issues: [],
  });
});

export default r;
