import pool from '../../db/pool.js';

/**
 * Run a compliance check for a given application record.
 * Returns the saved compliance_check row.
 */
export async function runComplianceCheck(applicationId) {
  const { rows: appRows } = await pool.query(
    `SELECT ar.*, ip.active_ingredient, ip.trade_name,
       cc.crop, cc.destination, cc.planted_at, cc.expected_harvest_at
     FROM application_records ar
     JOIN crop_cycles cc ON cc.id = ar.crop_cycle_id
     LEFT JOIN input_products ip ON ip.id = ar.input_id
     WHERE ar.id=$1`,
    [applicationId]
  );
  const app = appRows[0];
  if (!app) return null;

  // Load active rule pack
  const { rows: packRows } = await pool.query(
    `SELECT * FROM rule_packs
     WHERE crop=$1 AND destination=$2
       AND effective_from <= CURRENT_DATE
       AND (effective_to IS NULL OR effective_to >= CURRENT_DATE)
     ORDER BY effective_from DESC LIMIT 1`,
    [app.crop, app.destination]
  );
  const pack = packRows[0];
  if (!pack) {
    return await saveCheck(applicationId, null, 'warn', [
      { type: 'no_rule_pack', message: `No rule pack found for ${app.crop} → ${app.destination}` }
    ], 50);
  }

  const rules = pack.rules;
  const violations = [];
  let score = 100;

  if (app.active_ingredient) {
    const ai = app.active_ingredient.toLowerCase().trim();

    // Check France overlay (destination_country = 'FR' within EU)
    if (pack.country_overlays?.FR && app.destination_country === 'FR') {
      const frSuspended = pack.country_overlays.FR.suspended_substances?.find(
        s => s.active_ingredient.toLowerCase() === ai
      );
      if (frSuspended) {
        violations.push({
          type: 'banned_chemical',
          severity: 'critical',
          active_ingredient: app.active_ingredient,
          country: 'FR',
          message: `FRANCE SUSPENSION: ${app.trade_name ?? ai} is suspended for import into France (Jan 2026). ${frSuspended.reason}`,
          message_sw: `UFARANSA KUSIMAMISHWA: ${app.trade_name ?? ai} imesimamishwa kuingizwa Ufaransa (Jan 2026).`
        });
        score -= 60;
      }
    }

    // Check banned chemicals
    const banned = rules.banned_chemicals?.find(
      b => b.active_ingredient.toLowerCase() === ai
    );
    if (banned) {
      violations.push({
        type: 'banned_chemical',
        severity: 'critical',
        active_ingredient: app.active_ingredient,
        message: `${app.trade_name ?? app.active_ingredient} is BANNED for ${app.destination} market. ${banned.reason}`,
        message_sw: `${app.trade_name ?? app.active_ingredient} IMEPIGWA MARUFUKU kwa soko la ${app.destination}. ${banned.reason}`
      });
      score -= 60;
    }

    // Check PHI
    const mrlRule = rules.mrls?.find(m => m.active_ingredient.toLowerCase() === ai);
    if (mrlRule && app.expected_harvest_at) {
      const appliedDate = new Date(app.applied_at);
      const harvestDate = new Date(app.expected_harvest_at);
      const daysDiff = Math.floor((harvestDate - appliedDate) / 86400000);
      if (daysDiff < mrlRule.phi_days) {
        violations.push({
          type: 'phi_violation',
          severity: 'high',
          active_ingredient: app.active_ingredient,
          phi_required: mrlRule.phi_days,
          days_available: daysDiff,
          message: `Pre-harvest interval violation: ${app.trade_name ?? ai} requires ${mrlRule.phi_days} days before harvest. Only ${daysDiff} days available.`,
          message_sw: `Ukiukaji wa muda wa kusubiri: ${app.trade_name ?? ai} inahitaji siku ${mrlRule.phi_days} kabla ya mavuno. Siku ${daysDiff} tu zinapatikana.`
        });
        score -= 30;
      }
    }

    // MRL risk warning (no residue data, flag for testing)
    if (mrlRule && !banned) {
      violations.push({
        type: 'mrl_advisory',
        severity: 'info',
        active_ingredient: app.active_ingredient,
        eu_mrl_mg_kg: mrlRule.eu_mrl_mg_kg,
        message: `EU MRL for ${ai} is ${mrlRule.eu_mrl_mg_kg} mg/kg. Ensure application rate is within label guidance.`,
        message_sw: `Kiwango cha EU cha ${ai} ni ${mrlRule.eu_mrl_mg_kg} mg/kg. Hakikisha kiwango cha matumizi kiko ndani ya mwongozo wa lebo.`
      });
    }
  }

  // Avocado dry matter advisory
  if (rules.maturity && app.crop === 'avocado') {
    violations.push({
      type: 'mrl_advisory',
      severity: 'info',
      message: `Avocado maturity check required at packhouse intake: dry matter ${rules.maturity.dry_matter_min_pct}–${rules.maturity.dry_matter_max_pct}% depending on variety. ${rules.maturity.note}`,
      message_sw: `Ukaguzi wa ukomavu wa avocado unahitajika: dry matter ${rules.maturity.dry_matter_min_pct}–${rules.maturity.dry_matter_max_pct}%.`
    });
  }

  // EUDR flag for coffee
  if (rules.eudr_applicable) {
    violations.push({
      type: 'general',
      severity: 'info',
      message: `EUDR applies to this crop. Ensure plot geolocation and deforestation-free evidence is complete. Deadline: 30 Dec 2026 (large/medium), 30 Jun 2027 (micro/small).`,
      message_sw: `EUDR inatumika kwa zao hili. Hakikisha data ya eneo la shamba na ushahidi wa kutokukata miti umekamilika.`
    });
  }

  score = Math.max(0, score);
  const status = violations.some(v => v.severity === 'critical') ? 'fail'
    : violations.some(v => v.severity === 'high') ? 'warn'
    : 'pass';

  return await saveCheck(applicationId, pack.id, status, violations, score);
}

async function saveCheck(applicationId, packId, status, violations, score) {
  const { rows } = await pool.query(
    `INSERT INTO compliance_checks (application_id, rule_pack_id, status, violations, vouch_score)
     VALUES ($1,$2,$3,$4,$5)
     ON CONFLICT (application_id) DO UPDATE
       SET status=$3, violations=$4, vouch_score=$5, checked_at=NOW()
     RETURNING *`,
    [applicationId, packId, status, JSON.stringify(violations), score]
  );

  // Dispatch alerts for critical/high violations
  if (violations.some(v => ['critical','high'].includes(v.severity))) {
    await dispatchAlerts(applicationId, violations);
  }

  return rows[0];
}

async function dispatchAlerts(applicationId, violations) {
  const { rows } = await pool.query(
    `SELECT ar.*, f.id as farmer_id, f.phone as farmer_phone, f.language
     FROM application_records ar
     JOIN crop_cycles cc ON cc.id = ar.crop_cycle_id
     JOIN plots p ON p.id = cc.plot_id
     JOIN farms fm ON fm.id = p.farm_id
     JOIN farmers f ON f.id = fm.farmer_id
     WHERE ar.id=$1`,
    [applicationId]
  );
  const rec = rows[0];
  if (!rec) return;

  for (const v of violations.filter(v => ['critical','high'].includes(v.severity))) {
    await pool.query(
      `INSERT INTO alerts (farmer_id, type, message_en, message_sw, channel)
       VALUES ($1,$2,$3,$4,$5)`,
      [
        rec.farmer_id,
        v.type === 'banned_chemical' ? 'banned_chemical' : 'phi_violation',
        v.message,
        v.message_sw ?? v.message,
        rec.farmer_phone ? 'sms' : 'app'
      ]
    );
  }
}

/**
 * Calculate aggregate Vouch Score for a lot (average of its application checks).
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
