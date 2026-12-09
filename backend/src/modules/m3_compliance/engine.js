import pool from '../../db/pool.js';
import { appendEvent, withTransaction } from '../../ledger/ledger.js';
import { evaluateSpray, farmDay } from '../../compliance/evaluateSpray.js';
import { normaliseAi } from '../../compliance/normalise.js';

const STATUS = { red: 'fail', amber: 'warn', green: 'pass' };
const SCORE = { red: 0, amber: 60, green: 100 };

/** Newest rule pack in force for crop → destination on the given day (default: today in Kenya). */
export async function findActivePack(crop, destination, onDate = farmDay(new Date()), db = pool) {
  const { rows } = await db.query(
    `SELECT * FROM rule_packs
     WHERE crop=$1 AND destination=$2 AND effective_from <= $3::date
       AND (effective_to IS NULL OR effective_to >= $3::date)
     ORDER BY effective_from DESC, created_at DESC LIMIT 1`,
    [crop, destination, onDate]
  );
  return rows[0] ?? null;
}

/** PCPB register rows for one active ingredient (stored normalised by the importer). */
export async function pcpbFor(activeIngredient, db = pool) {
  const { rows } = await db.query(
    `SELECT active_ingredient, crop, registered, reg_no, imported_at FROM pcpb_registrations WHERE active_ingredient=$1`,
    [normaliseAi(activeIngredient)]
  );
  return rows;
}

/** Evaluate a would-be spray on a crop cycle. Used by the guardrail and by recorded sprays. */
export async function evaluateForCycle(cycle, { activeIngredient, appliedAt, plannedHarvestAt }, db = pool) {
  const applied = appliedAt ?? new Date();
  const pack = await findActivePack(cycle.crop, cycle.destination, farmDay(applied), db);
  return evaluateSpray({
    activeIngredient, crop: cycle.crop, destination: cycle.destination, destinationCountry: cycle.destination_country,
    appliedAt: applied, plannedHarvestAt: plannedHarvestAt ?? cycle.expected_harvest_at,
    pack, pcpb: await pcpbFor(activeIngredient, db),
  });
}

/**
 * Evaluate a recorded application, store the verdict with the rule-pack version it was judged by,
 * ledger it, and raise farmer alerts for red verdicts. Returns the compliance_checks row.
 */
export async function runComplianceCheck(applicationId) {
  const { rows: [app] } = await pool.query(
    `SELECT ar.*, ip.active_ingredient, ip.trade_name, cc.crop, cc.destination, cc.destination_country,
       cc.expected_harvest_at, fm.org_id, f.id AS farmer_id, f.phone AS farmer_phone
     FROM application_records ar
     JOIN crop_cycles cc ON cc.id = ar.crop_cycle_id
     JOIN plots p ON p.id = cc.plot_id
     JOIN farms fm ON fm.id = p.farm_id
     JOIN farmers f ON f.id = fm.farmer_id
     LEFT JOIN input_products ip ON ip.id = ar.input_id
     WHERE ar.id=$1`,
    [applicationId]
  );
  if (!app) return null;

  const v = await evaluateForCycle(app, { activeIngredient: app.active_ingredient ?? app.trade_name ?? '', appliedAt: app.applied_at });
  return withTransaction(async (client) => {
    const { rows: [check] } = await client.query(
      `INSERT INTO compliance_checks (application_id, rule_pack_id, rule_pack_version, status, verdict, verified, violations, vouch_score)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
       ON CONFLICT (application_id) DO UPDATE SET rule_pack_id=$2, rule_pack_version=$3, status=$4, verdict=$5,
         verified=$6, violations=$7, vouch_score=$8, checked_at=NOW()
       RETURNING *`,
      [applicationId, v.rulePackId, v.rulePackVersion, STATUS[v.verdict], v.verdict, v.verified,
       JSON.stringify(v.reasons), SCORE[v.verdict]]
    );
    await appendEvent(client, { orgId: app.org_id, type: 'compliance.checked', entity: 'application', entityId: applicationId,
      payload: { verdict: v.verdict, rule_pack_id: v.rulePackId, rule_pack_version: v.rulePackVersion, verified: v.verified,
        codes: v.reasons.map((r) => r.code), earliest_safe_harvest: v.earliestSafeHarvest } });
    if (v.verdict === 'red') {
      for (const r of v.reasons.filter((x) => ['critical', 'high'].includes(x.severity))) {
        await client.query(
          `INSERT INTO alerts (farmer_id, type, message_en, message_sw, channel) VALUES ($1,$2,$3,$4,$5)`,
          [app.farmer_id, r.code === 'phi_violation' ? 'phi_violation' : r.code === 'banned' || r.code === 'country_suspension' ? 'banned_chemical' : 'general',
           r.message_en, r.message_sw, app.farmer_phone ? 'sms' : 'app']
        );
      }
    }
    return { ...check, earliest_safe_harvest: v.earliestSafeHarvest };
  });
}

/**
 * Calculate aggregate Vouch Score for a lot (average of its application checks).
 * Replaced by evaluateRelease(...).score in Round 2 Task 5.
 */
export async function calculateLotVouchScore(lotId) {
  const { rows } = await pool.query(
    `SELECT AVG(cc.vouch_score)::integer as score
     FROM lot_harvests lh
     JOIN harvest_records hr ON hr.id = lh.harvest_id
     JOIN crop_cycles cyc ON cyc.id = hr.crop_cycle_id
     JOIN application_records ar ON ar.crop_cycle_id = cyc.id
     JOIN compliance_checks cc ON cc.application_id = ar.id
     WHERE lh.lot_id=$1`,
    [lotId]
  );
  const score = rows[0]?.score ?? 100;
  await pool.query(`UPDATE lots SET vouch_score=$1 WHERE id=$2`, [score, lotId]);
  return score;
}
