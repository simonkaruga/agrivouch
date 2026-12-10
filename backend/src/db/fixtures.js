import { toV2 } from '../compliance/rulesV2.js';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { appendEvent } from '../ledger/ledger.js';

// Global reference data: rule packs. Every seeded pack is marked unverified until a
// compliance specialist confirms it against official sources.
export async function seedRulePacks(client) {
  const { rows } = await client.query('SELECT count(*)::int AS n FROM rule_packs');
  if (rows[0].n > 0) return;
    // French beans → EU rule pack
    const rules = {
      banned_chemicals: [
        { active_ingredient: 'chlorpyrifos', reason: 'EU banned from 2020', eu_mrl_mg_kg: 0.01 },
        { active_ingredient: 'dimethoate', reason: 'EU banned from 2019', eu_mrl_mg_kg: 0.01 },
        { active_ingredient: 'omethoate', reason: 'EU banned', eu_mrl_mg_kg: 0.01 },
        { active_ingredient: 'methamidophos', reason: 'EU banned', eu_mrl_mg_kg: 0.01 },
        { active_ingredient: 'acephate', reason: 'EU banned', eu_mrl_mg_kg: 0.01 }
      ],
      mrls: [
        { active_ingredient: 'lambda-cyhalothrin', eu_mrl_mg_kg: 0.1, phi_days: 7 },
        { active_ingredient: 'abamectin', eu_mrl_mg_kg: 0.02, phi_days: 3 },
        { active_ingredient: 'spinosad', eu_mrl_mg_kg: 0.5, phi_days: 3 },
        { active_ingredient: 'imidacloprid', eu_mrl_mg_kg: 0.5, phi_days: 14 },
        { active_ingredient: 'cypermethrin', eu_mrl_mg_kg: 0.5, phi_days: 7 },
        { active_ingredient: 'deltamethrin', eu_mrl_mg_kg: 0.05, phi_days: 7 },
        { active_ingredient: 'thiamethoxam', eu_mrl_mg_kg: 0.5, phi_days: 14 },
        { active_ingredient: 'azoxystrobin', eu_mrl_mg_kg: 3.0, phi_days: 3 },
        { active_ingredient: 'mancozeb', eu_mrl_mg_kg: 0.05, phi_days: 14 }
      ],
      min_phi_days_before_harvest: 3,
      destination_notes: 'EU Regulation (EC) No 396/2005. MRLs effective Jan 2025.'
    };

    // Add France overlay to french beans EU pack
    rules.country_overlays = {
      FR: {
        suspended_substances: [
          { active_ingredient: 'carbendazim', reason: 'France import suspension Jan 2026' },
          { active_ingredient: 'benomyl', reason: 'France import suspension Jan 2026' },
          { active_ingredient: 'glufosinate', reason: 'France import suspension Jan 2026' },
          { active_ingredient: 'thiophanate-methyl', reason: 'France import suspension Jan 2026' },
          { active_ingredient: 'mancozeb', reason: 'France import suspension Jan 2026' }
        ]
      }
    };

    await client.query(`
      INSERT INTO rule_packs (crop, destination, version, effective_from, rules)
      VALUES ('french_beans', 'EU', '2025.1', '2025-01-01', $1)
      ON CONFLICT DO NOTHING
    `, [JSON.stringify(toV2(rules, '2025-01-01'))]);

    // Snow peas → EU rule pack
    const snowRules = {
      banned_chemicals: [
        { active_ingredient: 'chlorpyrifos', reason: 'EU banned', eu_mrl_mg_kg: 0.01 },
        { active_ingredient: 'dimethoate', reason: 'EU banned', eu_mrl_mg_kg: 0.01 }
      ],
      mrls: [
        { active_ingredient: 'lambda-cyhalothrin', eu_mrl_mg_kg: 0.1, phi_days: 7 },
        { active_ingredient: 'abamectin', eu_mrl_mg_kg: 0.02, phi_days: 3 },
        { active_ingredient: 'spinosad', eu_mrl_mg_kg: 0.5, phi_days: 3 },
        { active_ingredient: 'imidacloprid', eu_mrl_mg_kg: 0.5, phi_days: 14 }
      ],
      min_phi_days_before_harvest: 3,
      destination_notes: 'EU Regulation (EC) No 396/2005.'
    };

    await client.query(`
      INSERT INTO rule_packs (crop, destination, version, effective_from, rules)
      VALUES ('snow_peas', 'EU', '2025.1', '2025-01-01', $1)
      ON CONFLICT DO NOTHING
    `, [JSON.stringify(toV2(snowRules, '2025-01-01'))]);

    // Avocado → EU rule pack
    const avocadoRules = {
      banned_chemicals: [
        { active_ingredient: 'chlorpyrifos', reason: 'EU banned from 2020', eu_mrl_mg_kg: 0.01 },
        { active_ingredient: 'dimethoate', reason: 'EU banned from 2019', eu_mrl_mg_kg: 0.01 }
      ],
      mrls: [
        { active_ingredient: 'lambda-cyhalothrin', eu_mrl_mg_kg: 0.05, phi_days: 14 },
        { active_ingredient: 'abamectin', eu_mrl_mg_kg: 0.01, phi_days: 7 },
        { active_ingredient: 'imidacloprid', eu_mrl_mg_kg: 0.05, phi_days: 21 },
        { active_ingredient: 'azoxystrobin', eu_mrl_mg_kg: 0.1, phi_days: 7 }
      ],
      maturity: {
        dry_matter_min_pct: 20,
        dry_matter_max_pct: 24,
        note: 'Dry matter requirement varies by variety. Hass minimum 21%. Check airport inspection requirements.'
      },
      destination_notes: 'EU Regulation (EC) No 396/2005. Avocado maturity check required at packhouse intake.'
    };

    await client.query(`
      INSERT INTO rule_packs (crop, destination, version, effective_from, rules)
      VALUES ('avocado', 'EU', '2025.1', '2025-01-01', $1)
      ON CONFLICT DO NOTHING
    `, [JSON.stringify(toV2(avocadoRules, '2025-01-01'))]);

    // Coffee → EU rule pack (EUDR applicable)
    const coffeeRules = {
      banned_chemicals: [
        { active_ingredient: 'chlorpyrifos', reason: 'EU banned', eu_mrl_mg_kg: 0.01 },
        { active_ingredient: 'endosulfan', reason: 'EU banned', eu_mrl_mg_kg: 0.005 }
      ],
      mrls: [
        { active_ingredient: 'lambda-cyhalothrin', eu_mrl_mg_kg: 0.05, phi_days: 14 },
        { active_ingredient: 'cypermethrin', eu_mrl_mg_kg: 0.05, phi_days: 14 },
        { active_ingredient: 'imidacloprid', eu_mrl_mg_kg: 0.05, phi_days: 21 }
      ],
      eudr_applicable: true,
      eudr_deadline_large: '2026-12-30',
      eudr_deadline_small: '2027-06-30',
      destination_notes: 'EUDR applies. Plot geolocation required: single point (<4ha) or polygon (>=4ha) with 6 decimal digit precision. Forest cover check against 31 Dec 2020 cut-off required.'
    };

    await client.query(`
      INSERT INTO rule_packs (crop, destination, version, effective_from, rules)
      VALUES ('coffee', 'EU', '2025.1', '2025-01-01', $1)
      ON CONFLICT DO NOTHING
    `, [JSON.stringify(toV2(coffeeRules, '2025-01-01'))]);

}

// Global reference data: training lessons and audit checklist templates.
export async function seedReferenceData(client) {
  const { rows } = await client.query('SELECT count(*)::int AS n FROM training_lessons');
  if (rows[0].n > 0) return;
    // Training lessons
    const lessons = [
      { title_en: 'Which chemicals are banned for EU?', title_sw: 'Kemikali zipi zimepigwa marufuku EU?', content_en: 'Chlorpyrifos, dimethoate, omethoate and methamidophos are banned in the EU. Never use them on crops destined for Europe.', content_sw: 'Chlorpyrifos, dimethoate, omethoate na methamidophos zimepigwa marufuku EU. Usizitumie kwenye mazao yanayokwenda Ulaya.', category: 'mrl_compliance', channel: 'sms' },
      { title_en: 'Pre-harvest interval (PHI)', title_sw: 'Muda wa kusubiri kabla ya mavuno', content_en: 'After spraying, you must wait the required number of days before harvesting. Check the label or ask your field officer.', content_sw: 'Baada ya kunyunyizia, lazima usubiri idadi inayohitajika ya siku kabla ya kuvuna. Angalia lebo au uliza afisa wako wa shamba.', category: 'spray_safety', channel: 'whatsapp' },
      { title_en: 'How to keep spray records', title_sw: 'Jinsi ya kuweka rekodi za kunyunyizia', content_en: 'Record every spray: date, product name, rate, and reason. Your field officer can help you log it in the app.', content_sw: 'Rekodi kila kunyunyizia: tarehe, jina la bidhaa, kiwango, na sababu. Afisa wako wa shamba anaweza kukusaidia kuiingiza kwenye programu.', category: 'record_keeping', channel: 'app' },
      { title_en: 'Avocado dry matter check', title_sw: 'Ukaguzi wa dry matter ya avocado', content_en: 'Avocados must have 20-24% dry matter before export. Immature fruit will be rejected at the airport.', content_sw: 'Avocado lazima iwe na dry matter ya 20-24% kabla ya kusafirishwa. Matunda yasiyokomaa yatakataliwa uwanja wa ndege.', category: 'harvest_quality', channel: 'sms' },
      { title_en: 'EUDR: What coffee farmers need to know', title_sw: 'EUDR: Wakulima wa kahawa wanahitaji kujua nini', content_en: 'EU deforestation rules require your plot location to be recorded. Plots under 4ha need one GPS point. Plots over 4ha need a boundary map.', content_sw: 'Sheria za EU za ukataji miti zinahitaji eneo la shamba lako lirekodiwe. Mashamba chini ya hekta 4 yanahitaji nukta moja ya GPS.', category: 'eudr', channel: 'whatsapp' },
      { title_en: 'Food safety: clean water for spraying', title_sw: 'Usalama wa chakula: maji safi ya kunyunyizia', content_en: 'Always use clean water for mixing pesticides. Contaminated water can cause residue failures. Test your water source every season.', content_sw: 'Daima tumia maji safi kuchanganya dawa za wadudu. Maji yaliyochafuliwa yanaweza kusababisha kushindwa kwa mabaki.', category: 'food_safety', channel: 'app' }
    ];
    for (const l of lessons) {
      await client.query(
        `INSERT INTO training_lessons (title_en, title_sw, content_en, content_sw, category, channel)
         VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT DO NOTHING`,
        [l.title_en, l.title_sw, l.content_en, l.content_sw, l.category, l.channel]
      );
    }

    // GlobalG.A.P. IFA v6 checklist (key items)
    const ggapItems = [
      { id: 'AF1', section: 'All Farm Base', requirement: 'Farm risk assessment completed', level: 'major_must' },
      { id: 'AF2', section: 'All Farm Base', requirement: 'Site history and management records available', level: 'major_must' },
      { id: 'AF3', section: 'All Farm Base', requirement: 'Workers trained on food safety and hygiene', level: 'major_must' },
      { id: 'CB1', section: 'Crop Base', requirement: 'Spray records complete with product, rate, date and PHI', level: 'major_must' },
      { id: 'CB2', section: 'Crop Base', requirement: 'Only registered and approved products used', level: 'major_must' },
      { id: 'CB3', section: 'Crop Base', requirement: 'Pre-harvest intervals observed', level: 'major_must' },
      { id: 'CB4', section: 'Crop Base', requirement: 'Residue testing plan in place', level: 'minor_must' },
      { id: 'FV1', section: 'Fruit & Veg', requirement: 'Harvest hygiene procedures documented', level: 'major_must' },
      { id: 'FV2', section: 'Fruit & Veg', requirement: 'Water used for post-harvest tested', level: 'major_must' },
      { id: 'FV3', section: 'Fruit & Veg', requirement: 'Packhouse hygiene records maintained', level: 'minor_must' },
      { id: 'WK1', section: 'Workers Health', requirement: 'Worker health and safety policy in place', level: 'major_must' },
      { id: 'WK2', section: 'Workers Health', requirement: 'PPE provided and used correctly', level: 'major_must' },
      { id: 'WK3', section: 'Workers Health', requirement: 'Grievance mechanism available to workers', level: 'minor_must' }
    ];
    await client.query(
      `INSERT INTO audit_checklists (name, standard, crop, version, items)
       VALUES ($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING`,
      ['GlobalG.A.P. IFA v6 — Fruit & Vegetables', 'globalgap_ifa_v6', 'french_beans', '6.0', JSON.stringify(ggapItems)]
    );
    await client.query(
      `INSERT INTO audit_checklists (name, standard, crop, version, items)
       VALUES ($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING`,
      ['GlobalG.A.P. PFA v6 — Entry Level', 'globalgap_pfa_v6', null, '6.0', JSON.stringify(ggapItems.slice(0, 6))]
    );

}

let counter = 0;
const uniq = () => `${Date.now().toString(36)}${(++counter).toString(36)}`;

/**
 * Creates one organisation with one row of every org-owned entity.
 * Returns { orgId, adminId, adminToken, ids } where ids maps entity name -> uuid.
 */
export async function seedOrg(client, { name, adminEmail, password, type = 'exporter' }) {
  const q = async (sql, params) => (await client.query(sql, params)).rows[0]?.id;
  const ids = {};
  const u = uniq();

  const orgId = await q(`INSERT INTO organisations (name, type) VALUES ($1,$2) RETURNING id`, [name, type]);
  const hash = await bcrypt.hash(password, 10);
  const adminId = await q(
    `INSERT INTO users (org_id, name, email, password_hash, role) VALUES ($1,$2,$3,$4,'admin') RETURNING id`,
    [orgId, `${name} Admin`, adminEmail, hash]
  );
  ids.user = adminId;

  ids.farmer = await q(`INSERT INTO farmers (org_id, name, phone, language, location_name) VALUES ($1,'John Kamau','+254711000001','sw','Kirinyaga') RETURNING id`, [orgId]);
  ids.farm = await q(`INSERT INTO farms (farmer_id, org_id, name, village, county) VALUES ($1,$2,'Kamau Farm','Kerugoya','Kirinyaga') RETURNING id`, [ids.farmer, orgId]);
  ids.plot = await q(`INSERT INTO plots (farm_id, name, area_ha, land_evidence, trust_level, centroid_lat, centroid_lng) VALUES ($1,'Plot A',0.5,'chiefs_letter',3,-0.4833,37.2833) RETURNING id`, [ids.farm]);
  ids.consent = await q(`INSERT INTO consents (farmer_id, granted_to, scope) VALUES ($1,$2,'records') RETURNING id`, [ids.farmer, orgId]);
  ids.cycle = await q(`INSERT INTO crop_cycles (plot_id, crop, destination) VALUES ($1,'french_beans','EU') RETURNING id`, [ids.plot]);
  ids.input = await q(`INSERT INTO input_products (trade_name, active_ingredient) VALUES ($1,'abamectin') RETURNING id`, [`Fixture ${u}`]);
  ids.application = await q(`INSERT INTO application_records (crop_cycle_id, input_id, applied_at, applied_by) VALUES ($1,$2,NOW() - interval '10 days',$3) RETURNING id`, [ids.cycle, ids.input, adminId]);
  ids.harvest = await q(`INSERT INTO harvest_records (crop_cycle_id, harvested_at, quantity_kg, harvested_by) VALUES ($1,NOW(),100,$2) RETURNING id`, [ids.cycle, adminId]);
  ids.lot = await q(`INSERT INTO lots (org_id, lot_code, crop, destination) VALUES ($1,$2,'french_beans','EU') RETURNING id`, [orgId, `LOT-${u}`]);
  await client.query(`INSERT INTO lot_harvests (lot_id, harvest_id) VALUES ($1,$2)`, [ids.lot, ids.harvest]);
  ids.consignment = await q(`INSERT INTO consignments (org_id, consignment_code, destination) VALUES ($1,$2,'EU') RETURNING id`, [orgId, `CON-${u}`]);
  await client.query(`INSERT INTO consignment_lots (consignment_id, lot_id) VALUES ($1,$2)`, [ids.consignment, ids.lot]);
  ids.intake = await q(`INSERT INTO packhouse_intake (org_id, lot_id, gross_weight_kg, received_by) VALUES ($1,$2,100,$3) RETURNING id`, [orgId, ids.lot, adminId]);
  ids.receipt = await q(`INSERT INTO delivery_receipts (org_id, farmer_id, lot_id, delivered_at, quantity_kg, receipt_code) VALUES ($1,$2,$3,NOW(),100,$4) RETURNING id`, [orgId, ids.farmer, ids.lot, `RCP-${u}`]);
  ids.eudrCheck = await q(`INSERT INTO eudr_checks (plot_id, status) VALUES ($1,'not_applicable') RETURNING id`, [ids.plot]);
  ids.checklist = await q(`INSERT INTO audit_checklists (org_id, name, standard, items) VALUES ($1,'Org checklist','buyer_scheme','[]') RETURNING id`, [orgId]);
  ids.assessment = await q(`INSERT INTO audit_assessments (org_id, checklist_id, farm_id, assessor_id) VALUES ($1,$2,$3,$4) RETURNING id`, [orgId, ids.checklist, ids.farm, adminId]);
  ids.nonConformance = await q(`INSERT INTO non_conformances (org_id, assessment_id, farm_id, checklist_item, severity, description) VALUES ($1,$2,$3,'CB1','minor','Missing record') RETURNING id`, [orgId, ids.assessment, ids.farm]);
  ids.sample = await q(`INSERT INTO lab_samples (org_id, lot_id, farm_id, crop, sample_ref, sampled_at) VALUES ($1,$2,$3,'french_beans',$4,CURRENT_DATE) RETURNING id`, [orgId, ids.lot, ids.farm, `S-${u}`]);
  ids.document = await q(`INSERT INTO export_documents (org_id, consignment_id, doc_type) VALUES ($1,$2,'phytosanitary') RETURNING id`, [orgId, ids.consignment]);
  ids.incident = await q(`INSERT INTO incidents (org_id, lot_id, consignment_id, incident_type, description) VALUES ($1,$2,$3,'interception','Fixture incident') RETURNING id`, [orgId, ids.lot, ids.consignment]);
  ids.water = await q(`INSERT INTO water_records (org_id, farm_id, source_type, tested_at) VALUES ($1,$2,'borehole',CURRENT_DATE) RETURNING id`, [orgId, ids.farm]);
  ids.pest = await q(`INSERT INTO pest_surveillance (org_id, farm_id, pest_name, observed_at) VALUES ($1,$2,'thrips',CURRENT_DATE) RETURNING id`, [orgId, ids.farm]);
  ids.worker = await q(`INSERT INTO workers (org_id, farm_id, name) VALUES ($1,$2,'Mary Wanjiku') RETURNING id`, [orgId, ids.farm]);
  ids.weatherAlert = await q(`INSERT INTO weather_alerts (org_id, county, alert_type, severity, title, valid_from) VALUES ($1,'Kirinyaga','heavy_rain','advisory','Rain',NOW()) RETURNING id`, [orgId]);
  ids.weatherReading = await q(`INSERT INTO weather_readings (farm_id, recorded_at, temp_c) VALUES ($1,NOW(),22) RETURNING id`, [ids.farm]);
  ids.esgReport = await q(`INSERT INTO esg_reports (org_id, report_type, period_start, period_end) VALUES ($1,'carbon','2026-01-01','2026-06-30') RETURNING id`, [orgId]);
  ids.carbon = await q(`INSERT INTO carbon_records (org_id, farm_id, activity, quantity, unit, recorded_at) VALUES ($1,$2,'fuel',10,'litres',CURRENT_DATE) RETURNING id`, [orgId, ids.farm]);
  ids.agrovetProduct = await q(`INSERT INTO agrovet_products (supplier_name, trade_name, category) VALUES ('Fixture Agrovet',$1,'pesticide') RETURNING id`, [`Product ${u}`]);
  ids.agrovetOrder = await q(`INSERT INTO agrovet_orders (org_id, product_id, farmer_id, quantity) VALUES ($1,$2,$3,2) RETURNING id`, [orgId, ids.agrovetProduct, ids.farmer]);
  ids.plan = await q(`INSERT INTO production_plans (org_id, farm_id, crop, season) VALUES ($1,$2,'french_beans','2027-long-rains') RETURNING id`, [orgId, ids.farm]);
  ids.planActual = await q(`INSERT INTO plan_actuals (plan_id) VALUES ($1) RETURNING id`, [ids.plan]);
  ids.apiKey = await q(`INSERT INTO api_keys (org_id, name, key_hash, key_prefix) VALUES ($1,'Fixture key',$2,'av_fx') RETURNING id`, [orgId, `hash-${u}`]);
  ids.shipment = await q(`INSERT INTO shipments (org_id, consignment_id, dest_port) VALUES ($1,$2,'AMS') RETURNING id`, [orgId, ids.consignment]);
  ids.coldChain = await q(`INSERT INTO cold_chain_readings (shipment_id, sensor_id, temp_c) VALUES ($1,'S1',4) RETURNING id`, [ids.shipment]);
  ids.contract = await q(`INSERT INTO contracts (org_id, buyer_name, crop, price_per_kg) VALUES ($1,'Fixture Buyer','french_beans',1.2) RETURNING id`, [orgId]);
  ids.payment = await q(`INSERT INTO payments (org_id, farmer_id, delivery_id, amount, method) VALUES ($1,$2,$3,1000,'mpesa') RETURNING id`, [orgId, ids.farmer, ids.receipt]);
  await q(`INSERT INTO messages (org_id, farmer_id, channel, direction, to_addr, body, status) VALUES ($1,$2,'sms','out','+254700000001','Fixture message','logged') RETURNING id`, [orgId, ids.farmer]);
  ids.photo = (await client.query(`INSERT INTO photos (org_id, sha256, bytes, mime) VALUES ($1, encode(sha256($2::bytea),'hex'), 1, 'image/jpeg') RETURNING sha256`, [orgId, `fixture-${u}`])).rows[0].sha256;
  ids.financePackage = await q(`INSERT INTO finance_packages (org_id, farmer_id, consent_id, package_type) VALUES ($1,$2,$3,'credit_score') RETURNING id`, [orgId, ids.farmer, ids.consent]);
  ids.snapshot = await q(`INSERT INTO analytics_snapshots (org_id, snapshot_type, period_start, period_end, data) VALUES ($1,'weekly','2026-12-01','2026-12-07','{}') RETURNING id`, [orgId]);
  ids.spotCheck = await q(`INSERT INTO spot_checks (org_id, farm_id, farmer_id, checked_by) VALUES ($1,$2,$3,$4) RETURNING id`, [orgId, ids.farm, ids.farmer, adminId]);
  ids.pestId = await q(`INSERT INTO pest_identifications (farm_id, farmer_id, photo_url) VALUES ($1,$2,'/uploads/fixture.jpg') RETURNING id`, [ids.farm, ids.farmer]);
  ids.releaseDecision = await q(`INSERT INTO release_decisions (org_id, lot_id, stage, decision, score) VALUES ($1,$2,'packing','TEST_FIRST',70) RETURNING id`, [orgId, ids.lot]);
  ids.recallDrill = await q(`INSERT INTO recall_drills (org_id, lot_id, started_at, completed_at, elapsed_ms, farms_found) VALUES ($1,$2,NOW(),NOW(),12,1) RETURNING id`, [orgId, ids.lot]);
  ids.nhtsSubmission = await q(`INSERT INTO nhts_submissions (org_id, period_from, period_to, file_sha256) VALUES ($1,'2026-11-01','2026-11-30',$2) RETURNING id`, [orgId, '0'.repeat(64)]);
  ids.conversation = await q(`INSERT INTO ai_conversations (user_id, farmer_id, channel) VALUES ($1,$2,'app') RETURNING id`, [adminId, ids.farmer]);

  const conn = typeof client.release === 'function' ? client : await client.connect();
  try {
    await conn.query('BEGIN');
    await appendEvent(conn, { orgId, type: 'org.created', entity: 'organisation', entityId: orgId, payload: { name, type }, actorId: adminId });
    await conn.query('COMMIT');
  } catch (err) {
    await conn.query('ROLLBACK');
    throw err;
  } finally {
    if (conn !== client) conn.release();
  }

  const adminToken = jwt.sign({ id: adminId, org_id: orgId, role: 'admin' }, process.env.JWT_SECRET || 'test-secret', { expiresIn: '1h' });
  return { orgId, adminId, adminToken, ids };
}
